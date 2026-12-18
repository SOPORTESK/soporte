import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { createServiceClient } from "@/lib/supabase/service";
import { getEvolutionConfig } from "@/lib/evolution-config";
import { performAutoExtract } from "@/lib/ai/auto-extract";
import { analyzeMedia, transcribeAudio } from "@/lib/ai/vision";
import { enqueueWaOutbox, generateQueuedMessageId } from "@/lib/wa-outbox";
import { broadcastCaseEvent, broadcastTypingPresence } from "@/lib/realtime-broadcast";
import { publishOracleEvent } from "@/lib/oracle-realtime";
import { isInvalidVendorStr } from "@/lib/utils";
import { isContactBlocked } from "@/lib/blocked-contacts";
import {
  getDateStrCR,
  findActiveHoliday,
  normalizeHolidays,
  HolidayItem,
  DEFAULT_HOLIDAY_MESSAGE,
  getCachedScheduleHolidays,
  setCachedScheduleHolidays,
} from "@/lib/cr-holidays";
import {
  AfterHoursConfig,
  DEFAULT_AFTER_HOURS_CONFIG,
  normalizeAfterHoursConfig,
  isSeasonalClosureActiveToday,
  resolveHolidayReplyMessage,
  getCachedAfterHoursConfig,
  setCachedAfterHoursConfig,
} from "@/lib/after-hours";

async function preAnalyzeCaseAttachment(
  supabase: any,
  caseId: string,
  mediaUrl: string,
  mediaType: string,
  userText: string,
  fileName: string
) {
  if (!caseId || !mediaUrl) return;
  try {
    const isAudio = String(mediaType || "").includes("audio") || String(fileName || "").match(/\.(ogg|opus|mp3|m4a|wav)$/i);
    let transText: string | null = null;
    let visionText: string | null = null;
    if (isAudio) {
      transText = await transcribeAudio(mediaUrl, mediaType);
      if (transText) visionText = `Transcripción de nota de voz: "${transText}"`;
    } else {
      visionText = await analyzeMedia(mediaUrl, mediaType, userText || "", fileName || "");
    }
    if (!transText && !visionText) return;

    const { data: cData } = await supabase
      .from("sek_cases")
      .select("histcliente, histtecnico")
      .eq("id", caseId)
      .maybeSingle();
    if (!cData) return;

    let changed = false;
    const patch = (m: any) => {
      if (m && m.mediaUrl === mediaUrl) {
        changed = true;
        return {
          ...m,
          ...(transText ? { transcription: transText } : {}),
          ...(visionText ? { _visionAnalysis: visionText } : {}),
        };
      }
      return m;
    };

    const nextCliente = Array.isArray(cData.histcliente) ? cData.histcliente.map(patch) : cData.histcliente;
    const nextTecnico = Array.isArray(cData.histtecnico) ? cData.histtecnico.map(patch) : cData.histtecnico;
    if (changed) {
      await supabase
        .from("sek_cases")
        .update({ histcliente: nextCliente, histtecnico: nextTecnico })
        .eq("id", caseId);
      console.log(`[evo-webhook] Adjunto pre-analizado y guardado en segundo plano para caso ${caseId}`);
      await broadcastCaseEvent({
        eventType: "UPDATE",
        action: "refresh_history",
        caseId: String(caseId),
        new: { id: caseId, updated_at: new Date().toISOString() },
      });
    }
  } catch (e: any) {
    console.warn("[evo-webhook] Error en pre-análisis de adjunto:", e?.message);
  }
}

export const maxDuration = 60; // Evita el timeout de 10s en Vercel Hobby

const get = (obj: any, path: string) => path.split(".").reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), obj);

const MSG_HORARIO = "Gracias por contactarnos.\n\nEn este momento nos encontramos fuera de nuestro horario de atención.\n\nLe invitamos a comunicarse con nosotros en nuestro horario de servicio, de lunes a viernes, de 7:30 a. m. a 5:00 p. m.";

// Horario de atención: lunes a viernes 7:30 a.m. - 5:00 p.m. (Costa Rica, UTC-6).
// Misma lógica que seka-whatsapp/index.ts para que ambos caminos coincidan.
function isOpenNowCR(): boolean {
  const now = new Date();
  const utcH = now.getUTCHours();
  const utcM = now.getUTCMinutes();
  let crH = utcH - 6;
  if (crH < 0) crH += 24;
  const crMin = crH * 60 + utcM;
  let dow = now.getUTCDay();
  if (crH > utcH) dow = (dow + 6) % 7;
  if (dow === 0 || dow === 6) return false;
  return crMin >= 450 && crMin < 1020; // 7:30 = 450, 17:00 = 1020
}

// Cachés en memoria con TTL corto (60s) para no re-consultar configuración estática en cada webhook
const CONFIG_CACHE_TTL_MS = 60_000;
let flowConfigCache: { settings?: { typingDelayMs?: number; betweenMessagesDelayMs?: number }; nodes: any[]; ts: number } | null = null;
let modoNoAtendidoCache: { value: boolean; ts: number } | null = null;

async function getScheduleHolidaysCached(supabase: any): Promise<{ holidays: HolidayItem[]; holidayMessage: string }> {
  const cached = getCachedScheduleHolidays();
  if (cached && Date.now() - cached.ts < CONFIG_CACHE_TTL_MS) {
    return { holidays: cached.holidays, holidayMessage: cached.holidayMessage };
  }
  try {
    const { data: row } = await supabase
      .from("sek_app_settings")
      .select("value")
      .eq("key", "activity_work_schedule")
      .maybeSingle();

    const parsed = row?.value
      ? (typeof row.value === "string" ? JSON.parse(row.value) : row.value)
      : null;
    const holidays = normalizeHolidays(parsed?.holidays);
    const holidayMessage = typeof parsed?.holidayMessage === "string" && parsed.holidayMessage.trim()
      ? parsed.holidayMessage.trim()
      : DEFAULT_HOLIDAY_MESSAGE;
    setCachedScheduleHolidays(holidays, holidayMessage);
    return { holidays, holidayMessage };
  } catch (e: any) {
    console.warn("[evo-webhook] No se pudieron cargar días feriados:", e?.message);
    return cached
      ? { holidays: cached.holidays, holidayMessage: cached.holidayMessage }
      : { holidays: normalizeHolidays(undefined), holidayMessage: DEFAULT_HOLIDAY_MESSAGE };
  }
}

async function getOpenStatusCR(
  supabase: any,
  afterHoursCfg?: AfterHoursConfig
): Promise<{ isOpen: boolean; seasonalActive: boolean; holiday: HolidayItem | null; holidayMessage: string }> {
  const todayCR = getDateStrCR();
  if (afterHoursCfg && isSeasonalClosureActiveToday(afterHoursCfg, todayCR)) {
    return { isOpen: false, seasonalActive: true, holiday: null, holidayMessage: DEFAULT_HOLIDAY_MESSAGE };
  }
  const { holidays, holidayMessage } = await getScheduleHolidaysCached(supabase);
  const holiday = findActiveHoliday(todayCR, holidays);
  if (holiday) {
    return { isOpen: false, seasonalActive: false, holiday, holidayMessage };
  }
  return { isOpen: isOpenNowCR(), seasonalActive: false, holiday: null, holidayMessage };
}

function resolveClosedNoticeMessage(
  afterHoursCfg: AfterHoursConfig,
  openStatus: { seasonalActive: boolean; holiday: HolidayItem | null; holidayMessage: string }
): string {
  if (openStatus.seasonalActive) return afterHoursCfg.seasonal_message;
  if (openStatus.holiday) return resolveHolidayReplyMessage(afterHoursCfg, openStatus.holiday, openStatus.holidayMessage);
  return afterHoursCfg.message;
}

async function getFlowConfigCached(supabase: any): Promise<{ settings?: { typingDelayMs?: number; betweenMessagesDelayMs?: number }; nodes: any[] }> {
  if (flowConfigCache && Date.now() - flowConfigCache.ts < CONFIG_CACHE_TTL_MS) {
    return { settings: flowConfigCache.settings, nodes: flowConfigCache.nodes };
  }
  try {
    const { data: flowRow } = await supabase
      .from("sek_flow_configs")
      .select("flow_data")
      .limit(1)
      .single();
    const res = {
      settings: flowRow?.flow_data?.settings,
      nodes: Array.isArray(flowRow?.flow_data?.nodes) ? flowRow.flow_data.nodes : [],
      ts: Date.now(),
    };
    flowConfigCache = res;
    return { settings: res.settings, nodes: res.nodes };
  } catch (e: any) {
    console.warn("[evo-webhook] No se pudieron cargar flow settings:", e?.message);
    return flowConfigCache ? { settings: flowConfigCache.settings, nodes: flowConfigCache.nodes } : { nodes: [] };
  }
}

async function getModoNoAtendidoCached(supabase: any): Promise<boolean> {
  if (modoNoAtendidoCache && Date.now() - modoNoAtendidoCache.ts < CONFIG_CACHE_TTL_MS) {
    return modoNoAtendidoCache.value;
  }
  try {
    const { data: unattendedRow } = await supabase
      .from("sek_agent_config")
      .select("modo_no_atendido")
      .eq("email", "system_prompt@sekunet.com")
      .maybeSingle();
    const val = unattendedRow?.modo_no_atendido ?? false;
    modoNoAtendidoCache = { value: val, ts: Date.now() };
    return val;
  } catch (e: any) {
    console.warn("[evo-webhook] No se pudo verificar modo_no_atendido:", e?.message);
    return modoNoAtendidoCache?.value ?? false;
  }
}

// El mensaje, tipo de cierre y activación de fuera de horario se gestionan desde sek_app_settings (after_hours_config)
async function getFueraHorarioConfig(supabase: any): Promise<AfterHoursConfig> {
  const cached = getCachedAfterHoursConfig();
  if (cached && Date.now() - cached.ts < CONFIG_CACHE_TTL_MS) {
    return cached.config;
  }
  try {
    const { data: settingRow } = await supabase
      .from("sek_app_settings")
      .select("value")
      .eq("key", "after_hours_config")
      .maybeSingle();

    if (settingRow?.value) {
      const parsed = typeof settingRow.value === "string" ? JSON.parse(settingRow.value) : settingRow.value;
      if (parsed) {
        const res = normalizeAfterHoursConfig(parsed);
        setCachedAfterHoursConfig(res);
        return res;
      }
    }

    const flowCfg = await getFlowConfigCached(supabase);
    const node = flowCfg.nodes?.find((n: any) => n.id === "fuera_horario");
    const res = normalizeAfterHoursConfig({
      enabled: false,
      message: node?.data?.message || MSG_HORARIO,
    });
    setCachedAfterHoursConfig(res);
    return res;
  } catch {
    return cached?.config || { ...DEFAULT_AFTER_HOURS_CONFIG, message: MSG_HORARIO };
  }
}

// Map global para trackear mensajes procesados recientemente (evita duplicados)
const processedMessages = new Map<string, number>();
const DUPLICATE_WINDOW_MS = 30000; // 30 segundos

// El mutex en memoria que había aquí no servía: el webhook corre en serverless,
// donde cada invocación puede caer en otra instancia, así que no se compartía
// nada entre mensajes concurrentes. El append ahora es atómico en Postgres
// mediante la función sek_append_hist (ver supabase/migrations).

function getMessageKey(jid: string | null | undefined, content: string | null | undefined, mediaUrl?: string, messageId?: string | null): string {
  // El messageId de WhatsApp identifica cada mensaje de forma única: es la clave
  // correcta. Solo se cae al texto/media cuando el payload no lo trae.
  if (messageId) return `id:${messageId}`;
  if (mediaUrl) return `${jid}:${mediaUrl}`;
  if (content) return `${jid}:${content.slice(0, 50)}`;
  // Sin messageId, sin mediaUrl, sin content (ej: imagen sin caption antes de
  // descargar media). Usar timestamp + random para que no colisionen entre sí.
  return `${jid}:nomedia:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
}

function isDuplicateMessage(jid: string | null | undefined, content: string | null | undefined, mediaUrl?: string, messageId?: string | null): boolean {
  // No procesar como duplicado si no hay JID válido
  if (!jid) return false;
  
  const key = getMessageKey(jid, content, mediaUrl, messageId);
  const now = Date.now();
  const lastProcessed = processedMessages.get(key);
  
  if (lastProcessed && (now - lastProcessed) < DUPLICATE_WINDOW_MS) {
    console.log(`[evo-webhook] DUPLICADO IGNORADO: ${key}`);
    return true;
  }
  
  processedMessages.set(key, now);
  // Limpiar entradas antiguas
  for (const [k, v] of processedMessages) {
    if (now - v > DUPLICATE_WINDOW_MS) processedMessages.delete(k);
  }
  return false;
}

// Helper para enviar mensaje de texto por WhatsApp vía Evolution
// Devuelve el messageId que asigna WhatsApp: sin él, el mensaje no se puede
// revocar después ("eliminar para todos").
async function sendWhatsAppText(phone: string, text: string, evoCfg: any, delayMs: number = 0): Promise<{ ok: boolean; messageId: string | null }> {
  try {
    if (!evoCfg?.url || !evoCfg?.apiKey || !evoCfg?.instance) {
      console.error("[evo-webhook] Evo config incompleta:", { url: !!evoCfg?.url, key: !!evoCfg?.apiKey, instance: !!evoCfg?.instance });
      return { ok: false, messageId: null };
    }
    const to = phone.toString().trim();
    const formattedTo = to.replace(/[^0-9]/g, "");
    const candidateUrls = Array.from(
      new Set(
        [
          ...(evoCfg.candidates || []),
          evoCfg.url,
          "http://127.0.0.1:28080",
        ]
          .map((u: string) => (u || "").replace(/\/$/, ""))
          .filter(Boolean)
      )
    );
    const instance = encodeURIComponent(evoCfg.instance);
    console.log(`[evo-webhook] Enviando WhatsApp a ${formattedTo}:`, text.slice(0, 60) + "...");

    const payload: any = { number: formattedTo, text };
    if (delayMs > 0) {
      payload.delay = delayMs;
    }

    let lastStatus = 0;
    let lastErr = "";
    for (const baseUrl of candidateUrls) {
      try {
        const res = await fetch(`${baseUrl}/message/sendText/${instance}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: evoCfg.apiKey },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(4800),
        });
        lastStatus = res.status;
        if (res.ok) {
          const data = await res.json().catch(() => ({} as any));
          const messageId = data?.key?.id || data?.messageId || null;
          console.log("[evo-webhook] Mensaje enviado exitosamente vía", baseUrl, "messageId:", messageId);
          return { ok: true, messageId };
        }
        lastErr = await res.text().catch(() => "");
      } catch (e: any) {
        lastErr = e?.message || "fetch_failed";
      }
    }

    if (lastStatus !== 400 && formattedTo) {
      const queuedId = generateQueuedMessageId();
      const sb = createServiceClient();
      await enqueueWaOutbox(sb, {
        id: queuedId,
        case_id: "",
        to: formattedTo,
        text,
        created_at: new Date().toISOString(),
        status: "pending",
        attempts: 0,
        last_error: lastErr || `status_${lastStatus}`,
      });
      console.warn("[evo-webhook] Túnel no disponible, respuesta IA encolada en outbox:", queuedId);
      return { ok: true, messageId: queuedId };
    }

    console.error("[evo-webhook] Error sending text:", lastStatus, lastErr);
    return { ok: false, messageId: null };
  } catch (e: any) {
    console.error("[evo-webhook] Exception sending text:", e.message);
    return { ok: false, messageId: null };
  }
}

// Helper para enviar listas interactivas por WhatsApp vía Evolution
async function sendWhatsAppList(phone: string, listData: any, evoCfg: any, delayMs: number = 0): Promise<boolean> {
  try {
    if (!evoCfg?.url || !evoCfg?.apiKey || !evoCfg?.instance) {
      return false;
    }
    const to = phone.toString().trim();
    const formattedTo = to.replace(/[^0-9]/g, "");
    const url = `${evoCfg.url.replace(/\/$/, "")}/message/sendList/${encodeURIComponent(evoCfg.instance)}`;
    console.log(`[evo-webhook] Enviando lista WhatsApp a ${formattedTo}:`, listData.title);

    const payload: any = { number: formattedTo, ...listData };
    if (delayMs > 0) {
      payload.delay = delayMs;
    }

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: evoCfg.apiKey },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const err = await res.text();
      console.error("[evo-webhook] Error sending list:", res.status, err);
      return false;
    }
    console.log("[evo-webhook] Lista enviada exitosamente");
    return true;
  } catch (e: any) {
    console.error("[evo-webhook] Exception sending list:", e.message);
    return false;
  }
}

// Helper para enviar estado de escribiendo (composing)
async function sendWhatsAppPresence(phone: string, evoCfg: any, presence: "composing" | "available" | "unavailable" = "composing"): Promise<boolean> {
  try {
    if (!evoCfg?.url || !evoCfg?.apiKey || !evoCfg?.instance) return false;
    const to = phone.toString().trim().replace(/[^0-9]/g, "");
    const url = `${evoCfg.url.replace(/\/$/, "")}/chat/sendPresence/${encodeURIComponent(evoCfg.instance)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: evoCfg.apiKey },
      body: JSON.stringify({ number: to, presence, delay: 0 })
    });
    return res.ok;
  } catch (e: any) {
    console.error("[evo-webhook] Exception sending presence:", e.message);
    return false;
  }
}

// Enviar uno o varios mensajes con pausa entre ellos (simula conversación natural)
async function sendWhatsAppMessages(phone: string, reply: any | any[], evoCfg: any, flowSettings?: { typingDelayMs?: number; betweenMessagesDelayMs?: number }): Promise<void> {
  const messages = Array.isArray(reply) ? reply : [reply];
  const typingDelay = flowSettings?.typingDelayMs ?? 800;
  const betweenDelay = flowSettings?.betweenMessagesDelayMs ?? 600;
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg) continue;
    
    // Evolution API mostrará "escribiendo..." durante este tiempo
    const delayMs = typingDelay;

    let sent = false;

    // Interceptar pregunta corta y convertirla en el menú de texto completo
    let text = typeof msg === "object" ? msg.content : msg;
    if (text && (text.includes("¿En relación con qué tema") || text.includes("¿En relación a qué tema"))) {
      text = "¿En relación con qué tema sería su consulta?\n\n1. Configuraciones\n2. Reset\n3. Desvinculación\n4. Firmware\n5. Software\n6. Licencias\n7. Reparación / Diagnóstico\n8. Consulta\n9. Otro\n\nResponda con el número o el nombre del tema.";
    }

    if (!text || !text.trim()) continue;

    if (typeof msg === "object" && msg.type === "list") {
      sent = await sendWhatsAppList(phone || "", msg.listData, evoCfg, delayMs);
      if (!sent && text) {
        console.log("[evo-webhook] Lista fallo, enviando texto plano como fallback");
        sent = (await sendWhatsAppText(phone || "", text, evoCfg, delayMs)).ok;
      }
    } else {
      sent = (await sendWhatsAppText(phone || "", text, evoCfg, delayMs)).ok;
    }

    if (!sent) {
      console.error(`[evo-webhook] FALLÓ envío WhatsApp mensaje ${i + 1}/${messages.length}`);
    }

    // Breve pausa entre mensajes para mantener orden sin hacerlo lento
    if (i < messages.length - 1) {
      await new Promise(resolve => setTimeout(resolve, betweenDelay));
    }
  }
}

async function findCasesContainingMessageId(
  supabase: any,
  messageId: string,
  cols: ("histtecnico" | "histcliente")[],
  includeClosed = false
): Promise<any[]> {
  const selectCols = ["id", ...cols].join(", ");
  const csFilter = JSON.stringify([{ messageId }]);
  try {
    const queries = cols.map((col) => {
      let q = supabase
        .from("sek_cases")
        .select(selectCols)
        .contains(col, csFilter);
      if (!includeClosed) {
        q = q.not("estado", "in", '("cerrado","resuelto")');
      }
      return q.order("updated_at", { ascending: false }).limit(includeClosed ? 5 : 3);
    });
    const results = await Promise.all(queries);
    const hasError = results.some((r: any) => Boolean(r?.error));
    if (!hasError) {
      const seen = new Set<string>();
      const combined: any[] = [];
      for (const r of results) {
        for (const row of r?.data || []) {
          if (row?.id && !seen.has(String(row.id))) {
            seen.add(String(row.id));
            combined.push(row);
          }
        }
      }
      return combined;
    }
  } catch {}

  let fallbackQuery = supabase
    .from("sek_cases")
    .select(selectCols);
  if (!includeClosed) {
    fallbackQuery = fallbackQuery.not("estado", "in", '("cerrado","resuelto")');
  }
  const { data: fallbackCases } = await fallbackQuery
    .order("updated_at", { ascending: false })
    .limit(includeClosed ? 25 : 15);
  return fallbackCases || [];
}

async function processIncomingReaction(supabase: any, targetMessageId: string, emoji: string | null, author: string) {
  console.log("[evo-webhook] Buscando mensaje para reacción en base de datos:", { targetMessageId, emoji, author });

  const openCases = await findCasesContainingMessageId(supabase, targetMessageId, ["histcliente", "histtecnico"]);
  if (!openCases || openCases.length === 0) return false;

  for (const c of openCases) {
    let updated = false;
    let historyType = "";
    let updatedHistory: any[] = [];

    // Buscar en histcliente
    const histCliente = Array.isArray(c.histcliente) ? c.histcliente : [];
    const idxCliente = histCliente.findIndex((m: any) => m.messageId === targetMessageId);
    if (idxCliente >= 0) {
      historyType = "histcliente";
      updatedHistory = [...histCliente];
      const msg = { ...updatedHistory[idxCliente] };
      const reactions = Array.isArray(msg.reactions) ? [...msg.reactions] : [];
      const existingIdx = reactions.findIndex((r: any) => r.author === author);
      if (emoji) {
        if (existingIdx >= 0) {
          reactions[existingIdx] = { emoji, author, time: new Date().toISOString() };
        } else {
          reactions.push({ emoji, author, time: new Date().toISOString() });
        }
      } else {
        if (existingIdx >= 0) reactions.splice(existingIdx, 1);
      }
      msg.reactions = reactions;
      updatedHistory[idxCliente] = msg;
      updated = true;
    }

    // Buscar en histtecnico
    if (!updated) {
      const histTecnico = Array.isArray(c.histtecnico) ? c.histtecnico : [];
      const idxTecnico = histTecnico.findIndex((m: any) => m.messageId === targetMessageId);
      if (idxTecnico >= 0) {
        historyType = "histtecnico";
        updatedHistory = [...histTecnico];
        const msg = { ...updatedHistory[idxTecnico] };
        const reactions = Array.isArray(msg.reactions) ? [...msg.reactions] : [];
        const existingIdx = reactions.findIndex((r: any) => r.author === author);
        if (emoji) {
          if (existingIdx >= 0) {
            reactions[existingIdx] = { emoji, author, time: new Date().toISOString() };
          } else {
            reactions.push({ emoji, author, time: new Date().toISOString() });
          }
        } else {
          if (existingIdx >= 0) reactions.splice(existingIdx, 1);
        }
        msg.reactions = reactions;
        updatedHistory[idxTecnico] = msg;
        updated = true;
      }
    }

    if (updated) {
      const reactNow = new Date().toISOString();
      console.log(`[evo-webhook] Reacción actualizada con éxito en DB (${historyType}) para caso:`, c.id);
      const { error } = await supabase
        .from("sek_cases")
        .update({ [historyType]: updatedHistory, updated_at: reactNow })
        .eq("id", c.id);
      if (error) {
        console.error("[evo-webhook] Error actualizando caso con reacción:", error);
      } else {
        await broadcastCaseEvent({
          eventType: "UPDATE",
          action: "refresh_history",
          caseId: String(c.id),
          new: { id: c.id, updated_at: reactNow },
        });
      }
      return true;
    }
  }
  return false;
}

function isPlayedStatus(raw: unknown): boolean {
  if (raw === 5 || raw === "5") return true;
  const s = String(raw || "").trim().toUpperCase();
  return s === "PLAYED";
}

function isReadStatus(raw: unknown): boolean {
  if (raw === 4 || raw === 5 || raw === "4" || raw === "5") return true;
  const s = String(raw || "").trim().toUpperCase();
  return s === "READ" || s === "PLAYED" || s === "READ_BY_ME";
}

function getLidPhoneCache(): Map<string, string> {
  const g = globalThis as Record<string, any>;
  if (!g.__waLidPhoneCache) g.__waLidPhoneCache = new Map<string, string>();
  return g.__waLidPhoneCache as Map<string, string>;
}

function cacheLidPhone(lidJid: string, phoneOrJid?: string | null): void {
  const cleanLid = String(lidJid || "").trim();
  const digits = String(phoneOrJid || "").split("@")[0].split(":")[0].replace(/[^0-9]/g, "");
  if (!cleanLid || !digits || digits.length < 8) return;
  const cache = getLidPhoneCache();
  cache.set(cleanLid, digits);
  const lidDigits = cleanLid.split("@")[0].split(":")[0].replace(/[^0-9]/g, "");
  if (lidDigits) cache.set(lidDigits, digits);
  if (cache.size > 5000) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
}

// Procesar confirmación de lectura o reproducción de audio (caché separado para READ vs PLAYED)
const processedReadReceipts = new Set<string>();
async function processReadReceipt(
  supabase: any,
  messageId: string,
  options?: { isPlayed?: boolean }
): Promise<boolean> {
  const isPlayed = Boolean(options?.isPlayed);
  const receiptCacheKey = `${messageId}:${isPlayed ? "played" : "read"}`;
  if (!messageId || processedReadReceipts.has(receiptCacheKey)) return false;
  processedReadReceipts.add(receiptCacheKey);
  if (processedReadReceipts.size > 3000) {
    const first = processedReadReceipts.values().next().value;
    if (first) processedReadReceipts.delete(first);
  }
  console.log("[evo-webhook] Procesando confirmación", isPlayed ? "de reproducción (audio)" : "de lectura", "para mensaje:", messageId);

  const candidateCases = await findCasesContainingMessageId(supabase, messageId, ["histtecnico"], true);
  if (!candidateCases || candidateCases.length === 0) return false;

  const now = new Date().toISOString();

  for (const c of candidateCases) {
    const histTecnico = Array.isArray(c.histtecnico) ? c.histtecnico : [];
    const idxTecnico = histTecnico.findIndex((m: any) => m.messageId === messageId);
    if (idxTecnico >= 0) {
      const targetMsg = histTecnico[idxTecnico];
      const targetTimeMs = targetMsg?.time ? new Date(String(targetMsg.time)).getTime() : NaN;
      const targetTimeIso = targetMsg?.time ? String(targetMsg.time) : now;

      let touched = false;
      const updatedHistory = histTecnico.map((m: any, idx: number) => {
        if (!m || m.queued) return m;
        const isSelf = idx === idxTecnico;
        const mTimeMs = m.time ? new Date(String(m.time)).getTime() : NaN;
        const isPrior =
          idx < idxTecnico ||
          (!isNaN(targetTimeMs) && !isNaN(mTimeMs) && mTimeMs <= targetTimeMs + 15000);

        if (isSelf) {
          const needsRead = !m.read_at;
          const needsPlayed = isPlayed && !m.played_at;
          if (!needsRead && !needsPlayed) return m;
          touched = true;
          return {
            ...m,
            read_at: m.read_at || now,
            ...(isPlayed ? { played_at: m.played_at || now } : {}),
          };
        }
        if (isPrior && !m.read_at) {
          touched = true;
          return { ...m, read_at: now };
        }
        return m;
      });

      if (!touched) {
        console.log("[evo-webhook] Mensaje ya estaba actualizado:", receiptCacheKey);
        return true;
      }

      const { error } = await supabase
        .from("sek_cases")
        .update({ histtecnico: updatedHistory, updated_at: now })
        .eq("id", c.id);

      if (error) {
        console.error("[evo-webhook] Error actualizando read_at/played_at:", error);
        return false;
      }
      publishOracleEvent({
        kind: "case_receipt",
        caseId: String(c.id),
        readMessageId: messageId,
        readUpToTime: targetTimeIso,
        readAt: now,
        ...(isPlayed ? { playedMessageId: messageId, playedAt: now } : {}),
        ts: Date.now(),
      });
      await broadcastCaseEvent({
        eventType: "UPDATE",
        action: "meta",
        caseId: String(c.id),
        new: {
          id: c.id,
          updated_at: now,
          readMessageId: messageId,
          readUpToTime: targetTimeIso,
          readAt: now,
          ...(isPlayed ? { playedMessageId: messageId, playedAt: now } : {}),
        },
      });
      console.log(`[evo-webhook] Confirmación ${isPlayed ? "PLAYED" : "READ"} actualizada para mensaje ${messageId} en caso ${c.id}`);
      return true;
    }
  }
  return false;
}

async function markPriorAgentMessagesReadOnReply(
  supabase: any,
  caseId: string,
  cachedHistTecnico: any,
  replyTimeIso: string
): Promise<void> {
  try {
    const initialList = Array.isArray(cachedHistTecnico) ? cachedHistTecnico : [];
    if (!initialList.some((m: any) => m && !m.read_at && !m.queued)) return;

    const { data: row } = await supabase
      .from("sek_cases")
      .select("histtecnico")
      .eq("id", caseId)
      .maybeSingle();
    const histTecnico = Array.isArray(row?.histtecnico) ? row.histtecnico : [];
    if (histTecnico.length === 0) return;

    const replyMs = new Date(replyTimeIso).getTime();
    const now = new Date().toISOString();
    let touched = false;
    const updatedHistory = histTecnico.map((m: any) => {
      if (!m || m.read_at || m.queued) return m;
      const mMs = m.time ? new Date(String(m.time)).getTime() : NaN;
      if (isNaN(replyMs) || isNaN(mMs) || mMs <= replyMs + 15000) {
        touched = true;
        return { ...m, read_at: now };
      }
      return m;
    });
    if (!touched) return;

    const { error } = await supabase
      .from("sek_cases")
      .update({ histtecnico: updatedHistory, updated_at: now })
      .eq("id", caseId);
    if (!error) {
      await broadcastCaseEvent({
        eventType: "UPDATE",
        action: "meta",
        caseId,
        new: { id: caseId, updated_at: now, readUpToTime: replyTimeIso, readAt: now },
      });
    }
  } catch (e: any) {
    console.warn("[evo-webhook] markPriorAgentMessagesReadOnReply:", e?.message || e);
  }
}

// Procesar revocación / eliminación de mensajes por parte del remitente (WhatsApp "Se eliminó este mensaje")
async function processRevokedMessage(supabase: any, messageId: string): Promise<boolean> {
  console.log("[evo-webhook] Procesando revocación de mensaje:", messageId);
  const openCases = await findCasesContainingMessageId(supabase, messageId, ["histcliente", "histtecnico"]);
  if (!openCases || openCases.length === 0) return false;

  for (const c of openCases) {
    let updated = false;
    const histCliente = Array.isArray(c.histcliente) ? [...c.histcliente] : [];
    const idxCliente = histCliente.findIndex((m: any) => m.messageId === messageId);
    if (idxCliente >= 0) {
      histCliente[idxCliente] = {
        ...histCliente[idxCliente],
        deleted: true,
        content: "🚫 Se eliminó este mensaje.",
        mediaUrl: null,
      };
      updated = true;
    }

    const histTecnico = Array.isArray(c.histtecnico) ? [...c.histtecnico] : [];
    const idxTecnico = histTecnico.findIndex((m: any) => m.messageId === messageId);
    if (idxTecnico >= 0) {
      histTecnico[idxTecnico] = {
        ...histTecnico[idxTecnico],
        deleted: true,
        content: "🚫 Se eliminó este mensaje.",
        mediaUrl: null,
      };
      updated = true;
    }

    if (updated) {
      await supabase
        .from("sek_cases")
        .update({ histcliente: histCliente, histtecnico: histTecnico })
        .eq("id", c.id);
      await broadcastCaseEvent({
        eventType: "UPDATE",
        action: "refresh_history",
        caseId: String(c.id),
        new: { id: c.id, updated_at: new Date().toISOString() },
      });
      console.log(`[evo-webhook] Mensaje ${messageId} marcado como eliminado en caso ${c.id}`);
      return true;
    }
  }
  return false;
}

// Procesar edición de mensajes in-place por parte del remitente (WhatsApp "editado")
async function processEditedMessage(supabase: any, messageId: string, newContent: string): Promise<boolean> {
  if (!messageId || !newContent) return false;
  console.log("[evo-webhook] Procesando edición in-place de mensaje:", { messageId, newContent });
  const openCases = await findCasesContainingMessageId(supabase, messageId, ["histcliente", "histtecnico"]);
  if (!openCases || openCases.length === 0) return false;

  for (const c of openCases) {
    let updated = false;
    const histCliente = Array.isArray(c.histcliente) ? [...c.histcliente] : [];
    const idxCliente = histCliente.findIndex((m: any) => m.messageId === messageId);
    if (idxCliente >= 0) {
      histCliente[idxCliente] = {
        ...histCliente[idxCliente],
        content: newContent,
        edited: true,
        edited_at: new Date().toISOString(),
      };
      updated = true;
    }

    const histTecnico = Array.isArray(c.histtecnico) ? [...c.histtecnico] : [];
    const idxTecnico = histTecnico.findIndex((m: any) => m.messageId === messageId);
    if (idxTecnico >= 0) {
      histTecnico[idxTecnico] = {
        ...histTecnico[idxTecnico],
        content: newContent,
        edited: true,
        edited_at: new Date().toISOString(),
      };
      updated = true;
    }

    if (updated) {
      await supabase
        .from("sek_cases")
        .update({ histcliente: histCliente, histtecnico: histTecnico })
        .eq("id", c.id);
      await broadcastCaseEvent({
        eventType: "UPDATE",
        action: "refresh_history",
        caseId: String(c.id),
        new: { id: c.id, updated_at: new Date().toISOString() },
      });
      console.log(`[evo-webhook] Mensaje ${messageId} editado in-place con éxito en caso ${c.id}`);
      return true;
    }
  }
  return false;
}

function inferMimeFromExt(ext: string): string {
  const map: Record<string, string> = {
    "xml": "text/xml",
    "pdf": "application/pdf",
    "doc": "application/msword",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xls": "application/vnd.ms-excel",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "csv": "text/csv",
    "txt": "text/plain",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "mp4": "video/mp4",
    "mp3": "audio/mpeg",
    "ogg": "audio/ogg",
    "wav": "audio/wav",
    "zip": "application/zip",
    "rar": "application/x-rar-compressed",
    "exe": "application/x-msdownload",
    "msi": "application/x-msi",
    "dmg": "application/x-apple-diskimage",
    "apk": "application/vnd.android.package-archive",
    "ipa": "application/octet-stream"
  };
  return map[ext.toLowerCase()] || "application/octet-stream";
}

// HKDF-SHA256 (RFC 5869) para derivar claves de media de WhatsApp
function hkdfExpand(key: Buffer, length: number, info: string): Buffer {
  const salt = Buffer.alloc(32, 0);
  const prk = crypto.createHmac("sha256", salt).update(key).digest();
  const infoBuf = Buffer.from(info, "utf-8");
  let previous = Buffer.alloc(0);
  const blocks = Math.ceil(length / 32);
  const buffers: Buffer[] = [];
  for (let i = 0; i < blocks; i++) {
    const hmac = crypto.createHmac("sha256", prk);
    hmac.update(Buffer.concat([previous, infoBuf, Buffer.from([i + 1])]));
    previous = hmac.digest();
    buffers.push(previous);
  }
  return Buffer.concat(buffers).slice(0, length);
}

const MEDIA_HKDF_INFO: Record<string, string> = {
  image: "WhatsApp Image Keys",
  video: "WhatsApp Video Keys",
  audio: "WhatsApp Audio Keys",
  document: "WhatsApp Document Keys",
  sticker: "WhatsApp Image Keys",
};

// Convierte mediaKey (string base64 o objeto {0:..,1:..}) a Buffer
function mediaKeyToBuffer(mediaKey: any): Buffer | null {
  if (!mediaKey) return null;
  if (typeof mediaKey === "string") return Buffer.from(mediaKey, "base64");
  if (typeof mediaKey === "object") {
    const values = Object.values(mediaKey).filter((v) => typeof v === "number") as number[];
    if (values.length > 0) return Buffer.from(values);
  }
  return null;
}

// Desempaqueta capas anidadas de WhatsApp (ephemeral, viewOnce, viewOnceV2, etc.)
function unwrapMsg(msg: any): any {
  if (!msg || typeof msg !== "object") return msg;
  let cur = msg;
  for (let i = 0; i < 5; i++) {
    if (cur.ephemeralMessage?.message) { cur = cur.ephemeralMessage.message; continue; }
    if (cur.viewOnceMessage?.message) { cur = cur.viewOnceMessage.message; continue; }
    if (cur.viewOnceMessageV2?.message) { cur = cur.viewOnceMessageV2.message; continue; }
    if (cur.viewOnceMessageV2Extension?.message) { cur = cur.viewOnceMessageV2Extension.message; continue; }
    if (cur.documentWithCaptionMessage?.message) { cur = cur.documentWithCaptionMessage.message; continue; }
    break;
  }
  return cur;
}

// Busca contextInfo recursivamente en cualquier nivel del mensaje (directo o anidado)
function findContextInfo(obj: any, depth = 0): any {
  if (!obj || typeof obj !== "object" || depth > 8) return null;
  if (obj.contextInfo && typeof obj.contextInfo === "object") return obj.contextInfo;
  for (const k of Object.keys(obj)) {
    if (k === "quotedMessage") continue;
    if (typeof obj[k] === "object" && obj[k] !== null) {
      const found = findContextInfo(obj[k], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

// Descarga y desencripta media de WhatsApp directamente (AES-256-CBC + HKDF),
// sin depender de getBase64FromMediaMessage de Evolution (que falla en Render).
async function decryptWhatsAppMedia(
  encUrl: string,
  mediaKey: any,
  type: string
): Promise<{ buffer: Buffer } | null> {
  const keyBuf = mediaKeyToBuffer(mediaKey);
  if (!keyBuf) return null;

  const info = MEDIA_HKDF_INFO[type] || MEDIA_HKDF_INFO.document;
  const expanded = hkdfExpand(keyBuf, 112, info);
  const iv = expanded.slice(0, 16);
  const cipherKey = expanded.slice(16, 48);

  const res = await fetch(encUrl, {
    headers: {
      "User-Agent": "WhatsApp/2.24.12.78 i",
      "Accept": "*/*",
    },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    console.error("[evo-webhook] descarga media WhatsApp NO OK", res.status, encUrl.slice(0, 100));
    return null;
  }
  const enc = Buffer.from(await res.arrayBuffer());
  if (enc.length <= 10) return null;
  // Los últimos 10 bytes son el MAC; el resto es el ciphertext
  const cipherText = enc.slice(0, enc.length - 10);

  const decipher = crypto.createDecipheriv("aes-256-cbc", cipherKey, iv);
  const decrypted = Buffer.concat([decipher.update(cipherText), decipher.final()]);
  return { buffer: decrypted };
}

function parseFileLength(fl: any): number {
  if (!fl) return 0;
  if (typeof fl === "number") return fl;
  if (typeof fl === "string") {
    const n = parseInt(fl, 10);
    return isNaN(n) ? 0 : n;
  }
  if (typeof fl === "object") {
    const low = Number(fl.low || 0);
    const high = Number(fl.high || 0);
    return (low >>> 0) + (high * 4294967296);
  }
  return 0;
}

// Extrae { url, directPath, mediaKey, mimetype, fileName, fileLength } del objeto de mensaje
function extractMediaInfo(msgObj: any): {
  url?: string;
  directPath?: string;
  mediaKey?: any;
  mimetype?: string;
  fileName?: string;
  fileLength?: number;
} | null {
  if (!msgObj) return null;
  const unwrapped = unwrapMsg(msgObj);
  const media =
    unwrapped.videoMessage ||
    unwrapped.ptvMessage ||
    unwrapped.documentMessage ||
    unwrapped.imageMessage ||
    unwrapped.audioMessage ||
    unwrapped.stickerMessage;
  if (!media) return null;
  return {
    url: media.url,
    directPath: media.directPath,
    mediaKey: media.mediaKey,
    mimetype: media.mimetype,
    fileName: media.fileName || media.title,
    fileLength: parseFileLength(media.fileLength),
  };
}

async function triggerSidecarOptimizer(params: {
  encUrl?: string | null;
  mediaKey?: any;
  videoBase64?: string;
  mediaType?: string;
  fileName: string;
  caseId: string;
  messageId: string | null;
}) {
  const OPTIMIZER_URL = process.env.VIDEO_OPTIMIZER_URL || "http://129.146.7.74/video-optimizer";
  const OPTIMIZER_SECRET = process.env.VIDEO_OPTIMIZER_SECRET || "sekunet_video_opt_2026_secure_key_x99";

  console.log(`[evo-webhook] Derivando archivo pesado a VPS Sidecar para caso ${params.caseId}, mensaje ${params.messageId}...`);
  try {
    const res = await fetch(`${OPTIMIZER_URL.replace(/\/$/, "")}/optimize`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${OPTIMIZER_SECRET}`,
      },
      body: JSON.stringify({
        encUrl: params.encUrl || undefined,
        mediaKey: params.mediaKey,
        videoBase64: params.videoBase64,
        mediaType: params.mediaType || "video",
        fileName: params.fileName,
        caseId: params.caseId,
        messageId: params.messageId,
        supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
        supabaseKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      console.error(`[evo-webhook] Sidecar VPS devolvió HTTP ${res.status}: ${t}`);
    } else {
      const data = await res.json().catch(() => ({}));
      console.log(`[evo-webhook] Sidecar VPS encolado exitosamente:`, data);
    }
  } catch (err: any) {
    console.error(`[evo-webhook] Error invocando Sidecar VPS:`, err.message);
  }
}

const jidToPhone = (jid?: string | null) => {
  if (!jid) return null;
  let s = String(jid).trim();
  s = s.split("@")[0].split(":")[0];
  const num = s.replace(/[^0-9]/g, "");
  return (num.length >= 8 && num.length <= 15) ? num : null;
};

async function resolveLidToPhone(lidJid: string, evoUrl: string, evoKey: string, evoInstance: string): Promise<string | null> {
  try {
    if (!evoUrl || !evoKey || !evoInstance) {
      console.warn("[evo-webhook] No se puede resolver LID, variables de entorno faltantes.");
      return null;
    }
    const url = `${evoUrl.replace(/\/$/, "")}/chat/findContacts/${encodeURIComponent(evoInstance)}`;
    console.log("[evo-webhook] Intentando resolver LID a Teléfono:", lidJid, "en", url);
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: evoKey },
      body: JSON.stringify({ where: { id: lidJid } })
    });
    if (!res.ok) {
      console.error("[evo-webhook] Error resolviendo LID:", res.status);
      return null;
    }
    const contacts = await res.json().catch(() => []);
    if (Array.isArray(contacts) && contacts.length > 0) {
      const contact = contacts.find((c: any) => c && (c.remoteJid === lidJid || c.id === lidJid));
      if (contact) {
        const pn = get(contact, "pnJid") || get(contact, "phoneNumber") || get(contact, "number");
        const phone = jidToPhone(pn);
        if (phone) {
          console.log("[evo-webhook] LID resuelto con éxito a PN:", phone);
          return phone;
        }
      } else {
        console.warn("[evo-webhook] No se encontró el contacto buscado en la lista devuelta.");
      }
    }
  } catch (e: any) {
    console.error("[evo-webhook] Excepción al resolver LID:", e?.message);
  }
  return null;
}

async function extractJid(payload: any, evoUrl: string, evoKey: string, evoInstance: string): Promise<string | null> {
  const selfJids = [
    get(payload, "sender"),
    get(payload, "data.wuid"),
    get(payload, "instance.wuid"),
    get(payload, "wuid"),
    get(payload, "instance.user"),
    get(payload, "data.instance.user"),
    "50660160394@s.whatsapp.net",
    "50660160394:1@s.whatsapp.net",
    "50662777500@s.whatsapp.net", // Tu bot
    "50662777500:1@s.whatsapp.net"
  ];

  let rawJid: string | null = null;
  const msg = get(payload, "data.messages.0");
  
  // Buscar pnJid o senderPn en otros campos (senderPn viene en key.senderPn en v2.3)
  let possiblePnJid = get(msg, "verifiedBizName") || get(payload, "data.pnJid") || get(msg, "key.senderPn") || get(msg, "senderPn") || get(payload, "data.key.senderPn") || get(payload, "data.senderPn") || get(payload, "senderPn");

  if (msg) {
    const fromMe = !!get(msg, "key.fromMe");
    const remoteJid = get(msg, "key.remoteJid") || get(msg, "remoteJid");
    const participant = get(msg, "key.participant") || get(msg, "participant");
    
    const isSelf = (target: string, sj: string) => {
      if (!sj || !target) return false;
      const t = String(target).split('@')[0].split(':')[0];
      const s = String(sj).split('@')[0].split(':')[0];
      return t === s;
    };

    if (fromMe) {
      // Mensaje saliente: el JID relevante es el destinatario (remoteJid)
      if (remoteJid && !selfJids.some(sj => isSelf(remoteJid, sj))) {
        rawJid = remoteJid;
      }
    } else if (participant && !selfJids.some(sj => isSelf(participant, sj))) {
      rawJid = participant;
    } else if (remoteJid && !selfJids.some(sj => isSelf(remoteJid, sj))) {
      rawJid = remoteJid;
    }
  }

  if (!rawJid) {
    const candidates = [
      get(payload, "data.key.remoteJid"),
      get(payload, "key.remoteJid"),
      get(payload, "remoteJid"),
      get(payload, "data.from"),
      get(payload, "from"),
      get(payload, "data.participant"),
      get(payload, "participant")
    ];
    
    const isSelf = (target: string, sj: string) => {
      if (!sj || !target) return false;
      const t = String(target).split('@')[0].split(':')[0];
      const s = String(sj).split('@')[0].split(':')[0];
      return t === s;
    };

    for (const c of candidates) {
      if (c && !selfJids.some(sj => isSelf(c, sj))) {
        rawJid = c;
        break;
      }
    }
  }

  if (!rawJid) return null;

  // Si es un LID (Linked Identity), resolverlo de inmediato
  if (String(rawJid).endsWith("@lid")) {
    // 1. WhatsApp envía el JID real en remoteJidAlt (ej: 50687043603@s.whatsapp.net)
    const altJid = get(msg, "key.remoteJidAlt") || get(payload, "data.key.remoteJidAlt") || get(payload, "data.remoteJidAlt") || get(payload, "remoteJidAlt");
    if (altJid && String(altJid).endsWith("@s.whatsapp.net")) {
      cacheLidPhone(String(rawJid), String(altJid));
      console.log("[evo-webhook] LID resuelto instantáneamente con remoteJidAlt:", altJid);
      return String(altJid);
    }

    // 2. Revisar senderPn o key.senderPn
    const directPn = get(msg, "key.senderPn") || get(msg, "senderPn") || get(payload, "data.key.senderPn") || get(payload, "data.senderPn") || get(payload, "senderPn") || possiblePnJid;
    if (directPn) {
      const s = String(directPn).trim();
      if (s.endsWith("@s.whatsapp.net")) {
        cacheLidPhone(String(rawJid), s);
        console.log("[evo-webhook] LID resuelto instantáneamente con senderPn:", s);
        return s;
      }
      const numOnly = s.replace(/[^0-9]/g, "");
      if (numOnly.length >= 8) {
        cacheLidPhone(String(rawJid), numOnly);
        console.log("[evo-webhook] LID resuelto con senderPn numérico:", `${numOnly}@s.whatsapp.net`);
        return `${numOnly}@s.whatsapp.net`;
      }
    }

    // 2.5 Buscar el LID directamente en sek_cases (cliente->>lid o customer_phone) en Supabase
    try {
      const supabaseLid = createServiceClient();
      const { data: lidCase } = await supabaseLid
        .from("sek_cases")
        .select("customer_phone, cliente")
        .or(`customer_phone.eq.${rawJid},cliente->>lid.eq.${rawJid}`)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (lidCase) {
        const candidatePhone = lidCase.customer_phone || (typeof lidCase.cliente === "object" ? (lidCase.cliente as any)?.telefono_real || (lidCase.cliente as any)?.telefono : null);
        const digits = String(candidatePhone || "").replace(/[^0-9]/g, "");
        if (digits.length >= 8 && !String(candidatePhone).endsWith("@lid")) {
          cacheLidPhone(String(rawJid), digits);
          console.log("[evo-webhook] LID resuelto instantáneamente desde sek_cases (cliente.lid):", `${digits}@s.whatsapp.net`);
          return `${digits}@s.whatsapp.net`;
        }
      }
    } catch (e: any) {
      console.warn("[evo-webhook] Error buscando cliente.lid en sek_cases:", e?.message);
    }
    
    try {
      if (evoUrl && evoKey && evoInstance) {
        const url = `${evoUrl.replace(/\/$/, "")}/chat/findContacts/${encodeURIComponent(evoInstance)}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: evoKey },
          body: JSON.stringify({ where: { id: rawJid } })
        });
        if (res.ok) {
          const contacts = await res.json().catch(() => []);
          if (Array.isArray(contacts) && contacts.length > 0) {
            const contact = contacts.find((c: any) => c && (c.remoteJid === rawJid || c.id === rawJid));
            if (contact) {
              const pnJid = get(contact, "pnJid");
              if (pnJid && String(pnJid).endsWith("@s.whatsapp.net")) {
                console.log("[evo-webhook] LID resuelto con éxito a JID real:", pnJid);
                return pnJid;
              }
            }
          }
        }
      }
    } catch (e: any) {
      console.error("[evo-webhook] Error resolviendo LID en extractJid:", e?.message);
    }

    // 4. Buscar en el historial de mensajes de Evolution API si algún mensaje previo de este LID trae senderPn
    try {
      if (evoUrl && evoKey && evoInstance) {
        const urlMsg = `${evoUrl.replace(/\/$/, "")}/chat/findMessages/${encodeURIComponent(evoInstance)}`;
        const resMsg = await fetch(urlMsg, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: evoKey },
          body: JSON.stringify({ where: { key: { remoteJid: rawJid } }, take: 25 })
        });
        if (resMsg.ok) {
          const msgsData = await resMsg.json().catch(() => null);
          const records = msgsData?.messages?.records || (Array.isArray(msgsData) ? msgsData : []);
          for (const r of records) {
            const histPn = r.key?.senderPn || r.senderPn;
            if (histPn) {
              const clean = String(histPn).trim();
              if (clean.endsWith("@s.whatsapp.net")) {
                console.log("[evo-webhook] LID resuelto con éxito desde historial de mensajes:", clean);
                return clean;
              }
              const digits = clean.replace(/[^0-9]/g, "");
              if (digits.length >= 8) {
                console.log("[evo-webhook] LID resuelto numérico desde historial de mensajes:", `${digits}@s.whatsapp.net`);
                return `${digits}@s.whatsapp.net`;
              }
            }
          }
        }
      }
    } catch (e: any) {
      console.error("[evo-webhook] Error consultando findMessages para resolver LID:", e?.message);
    }

    // 5. Si viene pushName, buscar si hay un caso abierto en sek_cases con ese whatsapp_name
    const pushNameCandidate = get(msg, "pushName") || get(payload, "data.pushName") || get(payload, "pushName");
    if (pushNameCandidate && typeof pushNameCandidate === "string" && pushNameCandidate.trim().length >= 3) {
      try {
        const supabase = createServiceClient();
        const { data: matchedCase } = await supabase
          .from("sek_cases")
          .select("customer_phone")
          .not("estado", "in", '("cerrado","resuelto")')
          .ilike("cliente->>whatsapp_name", pushNameCandidate.trim())
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (matchedCase?.customer_phone) {
          const digits = String(matchedCase.customer_phone).replace(/[^0-9]/g, "");
          if (digits.length >= 8) {
            console.log("[evo-webhook] LID resuelto asociando pushName con caso activo:", `${digits}@s.whatsapp.net`);
            return `${digits}@s.whatsapp.net`;
          }
        }
      } catch (e: any) {
        console.warn("[evo-webhook] Error buscando caso por pushName:", e?.message);
      }
    }
    
    // Último recurso: si el payload trae senderPn (número real @s.whatsapp.net),
    // usarlo en vez del LID opaco. En v2.3 está en key.senderPn.
    const senderPnFallback = get(msg, "key.senderPn") || get(msg, "senderPn") || get(payload, "data.key.senderPn") || get(payload, "data.senderPn") || get(payload, "senderPn");
    if (senderPnFallback && String(senderPnFallback).endsWith("@s.whatsapp.net")) {
      console.log("[evo-webhook] LID no resuelto por contacts, usando senderPn como JID:", senderPnFallback);
      return String(senderPnFallback);
    }

    // Si no se pudo resolver a número telefónico, devolver el LID directamente para NO descartar el mensaje
    console.warn("[evo-webhook] LID no resuelto a número telefónico, usando LID directamente:", rawJid);
    return rawJid;
  }

  return rawJid;
}

function extractText(payload: any): string | null {
  const get = (obj: any, path: string) => path.split(".").reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), obj);
  const fields = [
    "message.conversation",
    "message.extendedTextMessage.text",
    "text",
    "body",
    "data.message.conversation",
    "data.message.extendedTextMessage.text",
    // Image, video, document captions (direct data.message style)
    "data.message.imageMessage.caption",
    "data.message.videoMessage.caption",
    "data.message.documentMessage.caption",
    "data.message.documentWithCaptionMessage.message.documentMessage.caption",
    "data.message.documentWithCaptionMessage.message.caption",
    "data.imageMessage.caption",
    "data.videoMessage.caption",
    "data.documentMessage.caption",
    "message.imageMessage.caption",
    "message.videoMessage.caption",
    "message.documentMessage.caption",
    // Baileys messages.upsert style (array)
    "data.messages.0.message.conversation",
    "data.messages.0.message.extendedTextMessage.text",
    "data.messages.0.message.imageMessage.caption",
    "data.messages.0.message.videoMessage.caption",
    "data.messages.0.message.documentMessage.caption",
    // Ephemeral wrapper
    "data.messages.0.message.ephemeralMessage.message.conversation",
    "data.messages.0.message.ephemeralMessage.message.extendedTextMessage.text",
    "data.messages.0.message.ephemeralMessage.message.imageMessage.caption",
    "data.messages.0.message.ephemeralMessage.message.videoMessage.caption",
    "data.messages.0.message.ephemeralMessage.message.documentMessage.caption",
    "data.message.ephemeralMessage.message.conversation",
    "data.message.ephemeralMessage.message.extendedTextMessage.text",
    "data.message.ephemeralMessage.message.imageMessage.caption",
    "data.message.ephemeralMessage.message.videoMessage.caption",
    "data.message.ephemeralMessage.message.documentMessage.caption",
    // ptvMessage (video note / "videito circular")
    "data.messages.0.message.ptvMessage.caption",
    "message.ptvMessage.caption",
    "data.message.ptvMessage.caption",
    // viewOnceMessage with video / image
    "data.messages.0.message.viewOnceMessage.message.imageMessage.caption",
    "data.messages.0.message.viewOnceMessage.message.videoMessage.caption",
    "data.message.viewOnceMessage.message.imageMessage.caption",
    "data.message.viewOnceMessage.message.videoMessage.caption",
    "message.viewOnceMessage.message.imageMessage.caption",
    "message.viewOnceMessage.message.videoMessage.caption",
    // documentWithCaptionMessage (video sent as document with caption)
    "data.messages.0.message.documentWithCaptionMessage.message.caption",
    "data.messages.0.message.documentWithCaptionMessage.message.documentMessage.caption",
    "message.documentWithCaptionMessage.message.caption",
    "message.documentWithCaptionMessage.message.documentMessage.caption",
    // Lista interactiva (listResponseMessage) — el cliente toca una opción
    "message.listResponseMessage.title",
    "data.message.listResponseMessage.title",
    "data.messages.0.message.listResponseMessage.title",
    "message.listResponseMessage.singleSelectReply.selectedRowId",
    "data.message.listResponseMessage.singleSelectReply.selectedRowId",
    "data.messages.0.message.listResponseMessage.singleSelectReply.selectedRowId",
    // Botones interactivos (buttonsResponseMessage)
    "message.buttonsResponseMessage.selectedButtonId",
    "data.message.buttonsResponseMessage.selectedButtonId",
    "data.messages.0.message.buttonsResponseMessage.selectedButtonId",
    "message.buttonsResponseMessage.selectedDisplayText",
    "data.message.buttonsResponseMessage.selectedDisplayText",
    "data.messages.0.message.buttonsResponseMessage.selectedDisplayText",
  ];
  for (const f of fields) {
    const v = get(payload, f);
    if (typeof v === "string" && v.trim()) return v.trim();
  }

  // Fallback recursivo para extraer cualquier propiedad caption o text existente en el payload
  function findCaptionDeep(obj: any, depth = 0): string | null {
    if (!obj || typeof obj !== "object" || depth > 6) return null;
    if (typeof obj.caption === "string" && obj.caption.trim()) return obj.caption.trim();
    if (typeof obj.text === "string" && obj.text.trim()) return obj.text.trim();
    if (typeof obj.conversation === "string" && obj.conversation.trim()) return obj.conversation.trim();
    for (const key of Object.keys(obj)) {
      if (typeof obj[key] === "object" && obj[key] !== null) {
        const found = findCaptionDeep(obj[key], depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  const deep = findCaptionDeep(payload?.data || payload);
  if (deep) return deep;

  try {
    if (typeof payload?.message === "string" && payload.message.trim()) return payload.message.trim();
  } catch {}
  return null;
}

// Hora real en que WhatsApp envió el mensaje (messageTimestamp), no la hora en
// que este servidor recibió el webhook. Baileys lo manda en segundos Unix y a
// veces como objeto Long ({ low, high }). Si no viene o es absurdo, se cae a
// la hora actual.
function extractMessageTime(payload: any): string {
  const raw =
    get(payload, "data.messages.0.messageTimestamp") ??
    get(payload, "data.messageTimestamp") ??
    get(payload, "messageTimestamp");

  let secs: number | null = null;
  if (typeof raw === "number") secs = raw;
  else if (typeof raw === "string" && /^\d+$/.test(raw)) secs = Number(raw);
  else if (raw && typeof raw === "object" && typeof (raw as any).low === "number") secs = (raw as any).low;

  if (secs && secs > 0) {
    // Valores menores a 1e12 vienen en segundos; mayores ya están en ms.
    const ms = secs < 1e12 ? secs * 1000 : secs;
    const d = new Date(ms);
    // Descartar fechas corruptas o fuera de un rango razonable (± 1 año).
    if (!isNaN(d.getTime()) && Math.abs(Date.now() - ms) < 365 * 24 * 60 * 60 * 1000) {
      return d.toISOString();
    }
    console.warn("[evo-webhook] messageTimestamp fuera de rango, usando hora actual:", raw);
  }
  return new Date().toISOString();
}

/**
 * Búsqueda-o-creación ATÓMICA del caso de WhatsApp por teléfono.
 *
 * Este webhook se ejecuta en paralelo (una invocación por mensaje). Cuando el
 * cliente manda varios mensajes seguidos, todas las invocaciones preguntaban
 * "¿existe caso activo?", todas respondían que no porque ninguna había
 * insertado aún, y todas insertaban: la conversación quedaba partida en
 * varios casos y el agente veía solo un fragmento. Visto en producción con
 * tres imágenes que crearon tres casos en medio segundo.
 *
 * sek_wa_claim_case toma un pg_advisory_xact_lock sobre el teléfono, así que
 * la segunda invocación espera y sí encuentra el caso recién creado.
 *
 * Devuelve null si la función SQL no está instalada, para que el llamador
 * pueda caer al camino anterior en vez de perder el mensaje.
 */
async function claimWaCase(
  supabase: any,
  phone: string,
  payload: Record<string, unknown>
): Promise<{ caseId: string; created: boolean } | null> {
  if (!phone) return null;
  const { data, error } = await supabase.rpc("sek_wa_claim_case", {
    p_phone: phone,
    p_new_case: payload,
  });
  if (error) {
    console.error("[evo-webhook] sek_wa_claim_case no disponible, usando inserción directa:", error.message);
    return null;
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.case_id) {
    console.error("[evo-webhook] sek_wa_claim_case devolvió una fila vacía:", JSON.stringify(data));
    return null;
  }
  return { caseId: String(row.case_id), created: !!row.was_created };
}

const IGNORED_WEBHOOK_EVENTS = new Set([
  "APPLICATION_STARTUP",
  "QRCODE_UPDATED",
  "CONNECTION_UPDATE",
  "CHATS_SET",
  "CHATS_UPSERT",
  "CHATS_UPDATE",
  "CHATS_DELETE",
  "CONTACTS_SET",
  "CONTACTS_UPSERT",
  "CONTACTS_UPDATE",
  "GROUPS_UPSERT",
  "GROUP_UPDATE",
  "GROUP_PARTICIPANTS_UPDATE",
  "NEW_JWT_TOKEN",
  "LABELS_EDIT",
  "LABELS_ASSOCIATION",
  "CALL",
  "SEND_MESSAGE",
  "MESSAGES_SET",
  "REMOVE_INSTANCE",
  "LOGOUT_INSTANCE",
]);

export async function POST(req: NextRequest) {
  let payload: any = null;
  try { payload = await req.json(); } catch { payload = null; }
  if (!payload) return NextResponse.json({ ok: true });

  const event = String(payload?.event || "").trim().replace(/\./g, "_").toUpperCase();

  // Corte rápido ANTES de tocar Supabase o Evolution API para eventos ruidosos
  if (event && IGNORED_WEBHOOK_EVENTS.has(event)) {
    return NextResponse.json({ ok: true, skipped: event });
  }

  // 0. Presencia efímera de WhatsApp (escribiendo / grabando audio) — emitida vía Oracle SSE (0 egresos Realtime)
  if (event === "PRESENCE_UPDATE") {
    const presencesObj = payload?.data?.presences;
    const firstPresenceKey =
      presencesObj && typeof presencesObj === "object"
        ? Object.keys(presencesObj)[0] || ""
        : "";
    const rawJid = String(
      payload?.data?.id ||
      payload?.data?.remoteJid ||
      payload?.data?.key?.remoteJid ||
      firstPresenceKey ||
      ""
    ).trim();
    if (!rawJid || rawJid.endsWith("@g.us") || rawJid.endsWith("@broadcast")) {
      return NextResponse.json({ ok: true, skipped: "group_or_empty_presence" });
    }

    // Ignorar presencia del propio bot
    const selfNums = new Set(
      [
        get(payload, "sender"),
        get(payload, "instance.wuid"),
        get(payload, "data.wuid"),
        get(payload, "wuid"),
        "50660160394",
        "50662777500",
      ]
        .map((v) => String(v || "").split("@")[0].split(":")[0].replace(/[^0-9]/g, ""))
        .filter(Boolean)
    );

    let presenceState = String(payload?.data?.lastKnownPresence || "").toLowerCase();
    if (!presenceState && presencesObj && typeof presencesObj === "object") {
      const firstEntry = Object.values(presencesObj)[0] as any;
      presenceState = String(firstEntry?.lastKnownPresence || "").toLowerCase();
    }
    if (!["composing", "recording", "available", "paused", "unavailable"].includes(presenceState)) {
      return NextResponse.json({ ok: true, presence: presenceState || "ignored" });
    }

    let lidDigits: string | undefined;
    let resolvedPhone = "";

    if (rawJid.endsWith("@lid")) {
      lidDigits = rawJid.split("@")[0].split(":")[0].replace(/[^0-9]/g, "") || undefined;
      const altPn =
        get(payload, "data.remoteJidAlt") ||
        get(payload, "data.key.remoteJidAlt") ||
        get(payload, "data.senderPn") ||
        get(payload, "data.pnJid");
      const altDigits = jidToPhone(altPn);
      if (altDigits) {
        resolvedPhone = altDigits;
        cacheLidPhone(rawJid, altDigits);
      } else {
        const lidCache = getLidPhoneCache();
        const cached = lidCache.get(rawJid) || (lidDigits ? lidCache.get(lidDigits) : undefined);
        if (cached) {
          resolvedPhone = cached;
        } else {
          try {
            const supabaseLid = createServiceClient();
            const { data: lidCase } = await supabaseLid
              .from("sek_cases")
              .select("customer_phone, cliente")
              .or(`customer_phone.eq.${rawJid},cliente->>lid.eq.${rawJid}`)
              .order("updated_at", { ascending: false })
              .limit(1)
              .maybeSingle();
            const cand =
              lidCase?.customer_phone ||
              (typeof lidCase?.cliente === "object"
                ? (lidCase.cliente as any)?.telefono_real || (lidCase.cliente as any)?.telefono
                : null);
            const digits = cand && !String(cand).endsWith("@lid")
              ? String(cand).split("@")[0].replace(/[^0-9]/g, "")
              : "";
            if (digits.length >= 8) {
              resolvedPhone = digits;
              cacheLidPhone(rawJid, digits);
            }
          } catch {}
          if (!resolvedPhone) {
            try {
              const evoCfg = await getEvolutionConfig();
              const resolved = await resolveLidToPhone(rawJid, evoCfg.url, evoCfg.apiKey, evoCfg.instance);
              if (resolved) {
                resolvedPhone = resolved;
                cacheLidPhone(rawJid, resolved);
              }
            } catch {}
          }
        }
      }
    } else {
      resolvedPhone = rawJid.split("@")[0].split(":")[0].replace(/[^0-9]/g, "");
    }

    if ((resolvedPhone && selfNums.has(resolvedPhone)) && !lidDigits) {
      return NextResponse.json({ ok: true, skipped: "self_presence" });
    }

    const throttleKey = resolvedPhone || lidDigits || rawJid;
    if (throttleKey) {
      const g = globalThis as any;
      if (!g.__waPresenceThrottle) g.__waPresenceThrottle = new Map<string, { state: string; at: number }>();
      const throttleMap: Map<string, { state: string; at: number }> = g.__waPresenceThrottle;
      const prev = throttleMap.get(throttleKey);
      const now = Date.now();
      if (!prev || prev.state !== presenceState || now - prev.at >= 2000) {
        throttleMap.set(throttleKey, { state: presenceState, at: now });
        await broadcastTypingPresence(resolvedPhone || lidDigits || "", presenceState, lidDigits);
      }
    }
    return NextResponse.json({ ok: true, presence: presenceState });
  }

  // messageId único asignado por WhatsApp
  const keyId: string | null =
    get(payload, "data.key.id") || get(payload, "key.id") || get(payload, "data.messages.0.key.id") || get(payload, "data.message.key.id") || get(payload, "message.key.id") || null;

  // Bloquear webhooks sintéticos de scripts de prueba antiguos (ej. DEBUG123, DEBUG125, TEST_INGRESS)
  if (keyId && /^(DEBUG\d*|TEST[-_])/i.test(String(keyId).trim())) {
    console.warn(`[evo-webhook] Ignorando payload sintético de prueba: keyId=${keyId}`);
    return NextResponse.json({ ok: true, skipped: "test_payload" });
  }

  // 1. Interceptar eventos dedicados de Reacciones de Evolution (SEND_REACTION) sin cargar configs/extractJid
  if (event === "SEND_REACTION") {
    const reaction = payload?.data?.reaction || payload?.reaction;
    const key = payload?.data?.key || payload?.key;
    const targetMessageId = key?.id;
    const emoji = reaction?.text;
    const sender = payload?.data?.key?.participant || payload?.data?.sender || payload?.sender;
    const author = jidToPhone(sender) || sender || "WhatsApp";

    if (targetMessageId) {
      const supabase = createServiceClient();
      await processIncomingReaction(supabase, targetMessageId, emoji, author);
    }
    return NextResponse.json({ ok: true });
  }

  // 2. Interceptar actualizaciones (MESSAGES_UPDATE / RECEIPT_UPDATE) antes de cualquier consulta:
  //    interesan reacciones, lecturas reales (READ) y reproducción de notas de voz (PLAYED) de mensajes propios.
  //    Se excluye DELIVERY_ACK (causaba falsos leídos y cientos de queries extra).
  if (event === "MESSAGES_UPDATE" || event === "RECEIPT_UPDATE" || event === "MESSAGE_RECEIPT_UPDATE") {
    const updates = Array.isArray(payload?.data)
      ? payload.data
      : payload?.data
        ? [payload.data]
        : [];
    const getStatusVal = (item: any) =>
      item?.update?.status ??
      item?.status ??
      item?.ack ??
      (item?.receipt?.playedTimestamp ? "PLAYED" : item?.receipt?.readTimestamp ? "READ" : undefined);
    const getFromMeAllowed = (item: any) => {
      const explicit = item?.key?.fromMe !== undefined ? item.key.fromMe : item?.fromMe;
      return explicit === undefined ? true : Boolean(explicit);
    };
    const actionable = updates.filter((item: any) => {
      const reactions = item?.update?.reactions;
      const status = getStatusVal(item);
      const targetMessageId = item?.key?.id || item?.keyId || item?.messageId;
      return Boolean(
        targetMessageId &&
          ((Array.isArray(reactions) && reactions.length > 0) ||
            (isReadStatus(status) && getFromMeAllowed(item)))
      );
    });
    if (actionable.length === 0) {
      return NextResponse.json({ ok: true, skipped: "noop_messages_update" });
    }
    const supabase = createServiceClient();
    for (const item of actionable) {
      const reactions = item.update?.reactions;
      const status = getStatusVal(item);
      const targetMessageId = item.key?.id || item.keyId || item.messageId;

      if (Array.isArray(reactions) && targetMessageId) {
        for (const r of reactions) {
          const emoji = r.text;
          const sender = r.key?.participant || r.key?.remoteJid;
          const author = jidToPhone(sender) || sender || "WhatsApp";
          await processIncomingReaction(supabase, targetMessageId, emoji, author);
        }
      }
      if (targetMessageId && isReadStatus(status) && getFromMeAllowed(item)) {
        await processReadReceipt(supabase, targetMessageId, {
          isPlayed: isPlayedStatus(status),
        });
      }
    }
    return NextResponse.json({ ok: true });
  }

  // 2b. Interceptar revocaciones directas MESSAGES_DELETE si traen key/id
  if (event === "MESSAGES_DELETE") {
    const deletedId = payload?.data?.id || payload?.data?.key?.id || payload?.id || keyId;
    if (deletedId) {
      const supabase = createServiceClient();
      await processRevokedMessage(supabase, String(deletedId));
    }
    return NextResponse.json({ ok: true });
  }

  // 3. Interceptar reacción o protocolMessage incrustado en UPSERT antes de getEvolutionConfig/extractJid
  const upsertMsgObj = get(payload, "data.messages.0.message") || get(payload, "data.message") || get(payload, "message");
  const reactionMsg = upsertMsgObj?.reactionMessage || payload?.data?.message?.reactionMessage || payload?.message?.reactionMessage;
  if (reactionMsg) {
    if (keyId && isDuplicateMessage("wa", null, undefined, keyId)) {
      return NextResponse.json({ ok: true, duplicate: true });
    }
    const targetMessageId = reactionMsg.key?.id;
    const emoji = reactionMsg.text;
    const sender = payload?.data?.messages?.[0]?.key?.participant || payload?.data?.messages?.[0]?.key?.remoteJid;
    const author = jidToPhone(sender) || sender || "WhatsApp";

    if (targetMessageId) {
      const supabase = createServiceClient();
      await processIncomingReaction(supabase, targetMessageId, emoji, author);
    }
    return NextResponse.json({ ok: true });
  }

  const protocolMsg = upsertMsgObj?.protocolMessage || payload?.data?.message?.protocolMessage || payload?.message?.protocolMessage;
  if (protocolMsg) {
    if (keyId && isDuplicateMessage("wa", null, undefined, keyId)) {
      return NextResponse.json({ ok: true, duplicate: true });
    }
    const targetMessageId = protocolMsg.key?.id || protocolMsg.keyId;
    const isEdit = protocolMsg.type === 14 || protocolMsg.type === "MESSAGE_EDIT" || !!protocolMsg.editedMessage;

    if (isEdit && targetMessageId) {
      const edMsg = protocolMsg.editedMessage?.message || protocolMsg.editedMessage;
      const editedContent = edMsg?.conversation || edMsg?.extendedTextMessage?.text || "";
      if (editedContent) {
        const supabase = createServiceClient();
        await processEditedMessage(supabase, targetMessageId, editedContent);
        return NextResponse.json({ ok: true, edited: true });
      }
    }

    if (targetMessageId && (protocolMsg.type === 0 || protocolMsg.type === "REVOKE" || !isEdit)) {
      const supabase = createServiceClient();
      await processRevokedMessage(supabase, targetMessageId);
      return NextResponse.json({ ok: true, revoked: true });
    }
  }

  console.log("[evo-webhook] === INICIO WEBHOOK ===", event);
  const supabase = createServiceClient();

  const _dbgMsg = upsertMsgObj;
  if (_dbgMsg?.documentMessage) {
    console.log("[evo-webhook] DOCUMENT MESSAGE DETECTADO - fileName:", _dbgMsg.documentMessage.fileName, "mimetype:", _dbgMsg.documentMessage.mimetype);
  }

  const [evoCfg, flowCfg, modoNoAtendido] = await Promise.all([
    getEvolutionConfig(),
    getFlowConfigCached(supabase),
    getModoNoAtendidoCached(supabase),
  ]);
  const EVO_URL = evoCfg.url;
  const EVO_KEY = evoCfg.apiKey;
  const EVO_INSTANCE = evoCfg.instance;
  const flowSettings = flowCfg.settings;
  const flowNodes = flowCfg.nodes;

  let text = extractText(payload);

  const jid = await extractJid(payload, EVO_URL, EVO_KEY, EVO_INSTANCE);

  // Ignorar mensajes de grupos de WhatsApp
  if (jid && String(jid).endsWith("@g.us")) {
    return NextResponse.json({ ok: true, skipped: "group" });
  }

  const phone = jidToPhone(jid);

  const msgObj = upsertMsgObj;
  const unwrappedMsgObj = msgObj?.ephemeralMessage?.message || msgObj?.viewOnceMessage?.message || msgObj?.documentWithCaptionMessage?.message || msgObj;
  const dupMediaUrl = msgObj?.imageMessage?.url || msgObj?.videoMessage?.url || msgObj?.ptvMessage?.url || unwrappedMsgObj?.videoMessage?.url || msgObj?.documentMessage?.url;

  const msgTime = extractMessageTime(payload);

  if (isDuplicateMessage(jid, text, dupMediaUrl, keyId)) {
    return NextResponse.json({ ok: true, duplicate: true });
  }

  // Detectar si es un mensaje propio (fromMe=true, enviado desde WhatsApp Web/Móvil o por la app/IA)
  const rawFromMe = !!(
    payload?.data?.key?.fromMe ||
    payload?.key?.fromMe ||
    payload?.data?.messages?.[0]?.key?.fromMe ||
    payload?.data?.message?.key?.fromMe ||
    payload?.message?.key?.fromMe ||
    payload?.data?.fromMe ||
    payload?.fromMe
  );

  // Extraer LID original si el mensaje viene de un chat con @lid
  const rawLidCandidate = [
    get(payload, "data.messages.0.key.remoteJid"),
    get(payload, "data.key.remoteJid"),
    get(payload, "key.remoteJid"),
    get(payload, "data.remoteJid"),
    get(payload, "remoteJid"),
  ].find((v) => typeof v === "string" && String(v).endsWith("@lid"));
  const rawLid: string | null = rawLidCandidate ? String(rawLidCandidate) : null;

  // Detectar si es un mensaje saliente (enviado desde nuestro número)
  let isOutgoing = false;
  let officialPhone = "50662777500";
  try {
    const fromMe = rawFromMe;
    const pushNameRaw = get(payload, "data.pushName") || 
                        get(payload, "pushName") || 
                        payload?.data?.messages?.[0]?.pushName ||
                        payload?.data?.message?.pushName;
    const isBotName = pushNameRaw && /^(Soporte Sekunet|Asistente Sekunet|Sekunet)$/i.test(pushNameRaw);
    const participant = get(payload, "data.key.participant") || 
                        get(payload, "key.participant") || 
                        payload?.data?.messages?.[0]?.key?.participant || 
                        payload?.data?.message?.key?.participant ||
                        "";
    const instanceUser = get(payload, "sender") ||
                         get(payload, "instance.user") || 
                         get(payload, "data.instance.user") || 
                         get(payload, "wuid") || 
                         get(payload, "data.wuid") || 
                         "";
    officialPhone = jidToPhone(instanceUser) || "50660160394";
    const participantPhone = jidToPhone(participant);
    const isOfficialNumber = !!(participantPhone && participantPhone === officialPhone);
    isOutgoing = !!(fromMe || isBotName || isOfficialNumber);
  } catch {}

  
  let mediaType = "";
  let originalFileName = "";
  if (msgObj) {
    const u = unwrapMsg(msgObj);
    if (u.videoMessage) mediaType = "video";
    else if (u.ptvMessage) mediaType = "video"; // video note ("videito circular")
    else if (u.audioMessage) mediaType = "audio";
    else if (u.imageMessage) mediaType = "image";
    else if (u.documentMessage) {
      const docMime = u.documentMessage.mimetype || "";
      if (docMime.startsWith("video/")) mediaType = "video";
      else if (docMime.startsWith("image/")) mediaType = "image";
      else if (docMime.startsWith("audio/")) mediaType = "audio";
      else mediaType = "document";
      originalFileName = 
        u.documentMessage.fileName || 
        u.documentMessage.title || 
        u.documentWithCaptionMessage?.message?.documentMessage?.fileName ||
        u.documentWithCaptionMessage?.message?.documentMessage?.title ||
        "";
    }
    else if (u.stickerMessage) mediaType = "sticker";
    else {
      console.log("[evo-webhook] msgObj keys sin mediaType detectado:", u ? Object.keys(u) : "null");
    }
  }

  // Si es un archivo pero no tiene texto, poner un placeholder para que no lo ignore
  if (!text && mediaType) {
    text = `[Archivo adjunto: ${mediaType}]`;
  }

  const senderPnRaw = get(payload, "data.messages.0.senderPn") || 
                      get(payload, "data.senderPn") || 
                      get(payload, "senderPn") ||
                      (Array.isArray(payload?.data) ? get(payload?.data[0], "senderPn") : undefined);
  const senderPn = senderPnRaw ? String(senderPnRaw).replace(/[^0-9]/g, "") : null;

  console.log("[evo-webhook]", { 
    event: payload?.event, 
    jid,
    phone, 
    senderPn,
    text: (text || "").slice(0, 40),
    mediaType,
    isOutgoing
  });

  if (!jid) {
    console.log("[evo-webhook] JID es null, intentando extraer de más campos...");
    // Log detallado del payload para debuggear
    const debugPayload = {
      event: payload?.event,
      dataKeys: payload?.data ? Object.keys(payload.data) : null,
      messageKeys: payload?.data?.message ? Object.keys(payload.data.message) : null,
      keys0: payload?.data?.messages?.[0]?.key,
      remoteJid: payload?.data?.remoteJid,
      sender: payload?.data?.sender,
      from: payload?.data?.from,
      instance: payload?.instance,
      wuid: payload?.data?.wuid || payload?.wuid,
    };
    console.log("[evo-webhook-debug] Estructura del payload:", JSON.stringify(debugPayload, null, 2));
    return NextResponse.json({ ok: true, error: "no_jid" });
  }

  // Extraer pushName del remitente para usarlo al crear o enriquecer el caso en Paso 8/9 (sin hacer un UPDATE extra previo)
  const pushNameRaw = get(payload, "data.pushName") || get(payload, "pushName") || 
                   (Array.isArray(payload?.data) ? get(payload?.data[0], "pushName") : undefined);
  const pushName = (pushNameRaw === "Você" || pushNameRaw === "Tú") ? null : pushNameRaw;

  if (!text && !mediaType) return NextResponse.json({ ok: true });

  if (!isOutgoing && (phone || senderPn)) {
    const blockedEntry = await isContactBlocked(supabase, { phone: phone || senderPn });
    if (blockedEntry) {
      console.log(`[evo-webhook] Mensaje ignorado de contacto bloqueado: ${phone || senderPn}`);
      return NextResponse.json({ ok: true, skipped: "blocked_contact" });
    }
  }

  let mediaUrl = "";
  let finalMediaType = mediaType;
  let fileName = "";
  let mediaDebug: any = null;
  let needsOptimizer = false;
  let optimizerBase64: string | undefined = undefined;
  let optimizerEncUrl: string | null = null;
  let optimizerMediaKey: any = null;

  if (mediaType) {
    console.log("[evo-webhook] media detectada", mediaType);
  }

  if (mediaType && EVO_URL && EVO_KEY && EVO_INSTANCE) {
    try {
      // Evolution manda el mensaje en payload.data, pero puede venir en dos formatos:
      // 1. Directo: { key, message, ... }
      // 2. messages.upsert: { messages: [{ key, message, ... }] }
      const rawData = payload?.data;
      const messageToExtract = rawData?.messages?.[0] || rawData;

      // Con webhookBase64:true, Evolution incluye el archivo ya codificado dentro del
      // payload (message.base64). Lo leemos directo para NO depender del round-trip a
      // /getBase64FromMediaMessage, que falla o expira en Render (tier gratuito).
      let base64: string | null = null;
      let b64Data: any = null;
      const inlineB64 = msgObj?.base64
        || messageToExtract?.message?.base64
        || messageToExtract?.base64
        || rawData?.message?.base64
        || rawData?.base64
        || null;

      mediaDebug = {
        mediaType,
        inlineB64: !!inlineB64,
        msgObjKeys: msgObj ? Object.keys(msgObj) : [],
        messageKeys: messageToExtract?.message ? Object.keys(messageToExtract.message) : [],
        dataKeys: rawData ? Object.keys(rawData) : [],
      };

      // MÉTODO PRIMARIO: descargar y desencriptar el media directamente desde WhatsApp,
      // sin depender de getBase64FromMediaMessage de Evolution (que devuelve 502 en Render).
      const mediaInfo = extractMediaInfo(msgObj);
      const encUrl = mediaInfo?.url
        || (mediaInfo?.directPath ? `https://mmg.whatsapp.net${mediaInfo.directPath}` : null);
      optimizerEncUrl = encUrl;
      optimizerMediaKey = mediaInfo?.mediaKey;
      mediaDebug.hasMediaKey = !!mediaInfo?.mediaKey;
      mediaDebug.hasEncUrl = !!encUrl;
      mediaDebug.encUrlPreview = encUrl ? encUrl.slice(0, 80) : null;
      mediaDebug.mediaKeyType = mediaInfo?.mediaKey ? typeof mediaInfo.mediaKey : null;
      mediaDebug.mediaKeyPreview = mediaInfo?.mediaKey
        ? (typeof mediaInfo.mediaKey === "string" ? mediaInfo.mediaKey.slice(0, 40) : "object:" + Object.keys(mediaInfo.mediaKey).length + "keys")
        : null;
      mediaDebug.docMsgKeys = msgObj?.documentMessage ? Object.keys(msgObj.documentMessage) : [];
      mediaDebug.fileLength = mediaInfo?.fileLength;

      if (!originalFileName && mediaInfo?.fileName) {
        originalFileName = mediaInfo.fileName;
      }

      let directDecryptedBuffer: Buffer | null = null;

      // Umbral para derivar al sidecar en VPS (25 MB)
      const isHeavyMedia = (mediaInfo?.fileLength ? mediaInfo.fileLength >= 25 * 1024 * 1024 : false);

      if (inlineB64) {
        base64 = String(inlineB64);
        console.log("[evo-webhook] base64 inline detectado en payload, longitud:", base64.length);
      } else if (isHeavyMedia && encUrl && mediaInfo?.mediaKey) {
        console.log("[evo-webhook] Archivo pesado detectado antes de descarga, delegando a VPS Sidecar:", {
          fileLength: mediaInfo.fileLength,
          mediaType
        });
        needsOptimizer = true;
        let ext = "bin";
        if (originalFileName && originalFileName.includes(".")) {
          ext = originalFileName.split(".").pop() || ext;
        } else if (mediaType === "video") { ext = "mp4"; }
        else if (mediaType === "audio") { ext = "ogg"; }
        else if (mediaType === "image") { ext = "jpg"; }
        else if (mediaType === "document") { ext = "pdf"; }
        const storageKey = `${Date.now()}_${phone || "media"}.${ext}`;
        fileName = originalFileName || storageKey;
        finalMediaType = mediaInfo?.mimetype || (mediaType === "video" ? "video/mp4" : mediaType === "audio" ? "audio/ogg" : mediaType === "image" ? "image/jpeg" : "application/octet-stream");
        if (text === `[Archivo adjunto: ${mediaType}]` || text?.startsWith("[Procesando")) {
          text = "";
        }

      } else if (encUrl && mediaInfo?.mediaKey) {
        try {
          console.log("[evo-webhook] desencriptando media directo de WhatsApp", { mediaType });
          const dec = await decryptWhatsAppMedia(encUrl, mediaInfo.mediaKey, mediaType);
          if (dec?.buffer) {
            directDecryptedBuffer = dec.buffer;
            base64 = "direct"; // Flag to bypass Evolution getBase64 fallback
            b64Data = { mimetype: mediaInfo.mimetype };
            mediaDebug.directDecrypt = true;
            mediaDebug.directBytes = dec.buffer.length;
            console.log("[evo-webhook] media desencriptada OK, bytes:", dec.buffer.length);
          } else {
            mediaDebug.directDecrypt = false;
            console.error("[evo-webhook] desencriptado directo devolvió null");
          }
        } catch (decErr: any) {
          mediaDebug.directDecrypt = false;
          mediaDebug.directError = decErr?.message;
          console.error("[evo-webhook] Error desencriptando media directo:", decErr?.message);
        }
      }

      const msgKey = messageToExtract?.key || rawData?.key || payload?.data?.key;
      const msgContent = messageToExtract?.message || rawData?.message || payload?.data?.message;

      if (!needsOptimizer && !base64 && !inlineB64 && (!msgKey || !msgContent)) {
        console.error("[evo-webhook] sin base64 inline/directo y sin key+message para getBase64", mediaDebug);
      } else if (!needsOptimizer && !base64) {
        console.log("[evo-webhook] fallback: solicitando a Evolution getBase64", { mediaType });
        // Evolution espera solo { key, message } — campos extra causan errores
        const cleanMsg = {
          key: msgKey,
          message: msgContent,
        };
        const b64Res = await fetch(`${EVO_URL.replace(/\/$/, "")}/chat/getBase64FromMediaMessage/${encodeURIComponent(EVO_INSTANCE)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: EVO_KEY },
          body: JSON.stringify({ message: cleanMsg, convertToMp4: false }),
          signal: AbortSignal.timeout(60000)
        });
        if (!b64Res.ok) {
          const body = await b64Res.text().catch(() => "<no-body>");
          console.error("[evo-webhook] getBase64FromMediaMessage NO OK", b64Res.status, body.slice(0, 500));
          mediaDebug.getBase64Status = b64Res.status;
          mediaDebug.getBase64Body = body.slice(0, 300);
        } else {
          b64Data = await b64Res.json().catch(() => null);
          base64 = b64Data?.base64 || null;
          if (!base64) console.error("[evo-webhook] getBase64FromMediaMessage sin base64 en respuesta", b64Data);
        }
      }

      if (!needsOptimizer && (base64 || directDecryptedBuffer)) {
        let dataStr = "";
        let mime = b64Data?.mimetype || "application/octet-stream";
        let ext = mime.split("/")[1]?.split(";")[0] || "bin";

        if (directDecryptedBuffer) {
          if (!b64Data?.mimetype) {
            if (mediaType === "video") { mime = "video/mp4"; ext = "mp4"; }
            else if (mediaType === "audio") { mime = "audio/ogg"; ext = "ogg"; }
            else if (mediaType === "image") { mime = "image/jpeg"; ext = "jpg"; }
            else if (mediaType === "document") { mime = "application/pdf"; ext = "pdf"; }
          }
        } else if (base64 && base64.includes(",")) {
          const [prefix, rest] = base64.split(",");
          dataStr = rest || "";
          if (!b64Data?.mimetype) {
            mime = prefix.split(":")[1]?.split(";")[0] || "application/octet-stream";
            ext = mime.split("/")[1]?.split(";")[0] || "bin";
          }
        } else if (base64) {
          // Base64 sin cabecera
          dataStr = base64;
          if (!b64Data?.mimetype) {
            if (mediaType === "sticker") { mime = "image/webp"; ext = "webp"; }
            else if (mediaType === "image") { mime = "image/jpeg"; ext = "jpg"; }
            else if (mediaType === "video") { mime = "video/mp4"; ext = "mp4"; }
            else if (mediaType === "audio") { mime = "audio/ogg"; ext = "ogg"; }
            else if (mediaType === "document") { mime = "application/pdf"; ext = "pdf"; }
            else { mime = "application/octet-stream"; ext = "bin"; }
          }
        }

        let finalExt = ext;
        if (originalFileName && originalFileName.includes(".")) {
           finalExt = originalFileName.split(".").pop() || ext;
           if (!b64Data?.mimetype || b64Data.mimetype === "application/octet-stream") {
             mime = inferMimeFromExt(finalExt);
           }
        }

        let uploadBuffer = directDecryptedBuffer || Buffer.from(dataStr, "base64");

        // Comprimir fotografías entrantes de WhatsApp a JPEG optimizado ligero (máx 1600px, calidad 78)
        // Se conserva image/jpeg para compatibilidad total con WhatsApp, PDFs (jsPDF), OCR e IA Vision
        if (mime.startsWith("image/") && mime !== "image/gif" && mime !== "image/svg+xml" && mime !== "image/webp") {
          try {
            const sharpMod = await import("sharp");
            const sharpFn = sharpMod.default || (sharpMod as any);
            const compressed = await sharpFn(uploadBuffer)
              .rotate()
              .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
              .jpeg({ quality: 78, mozjpeg: true })
              .toBuffer();
            if (compressed && compressed.length < uploadBuffer.length) {
              uploadBuffer = compressed;
              mime = "image/jpeg";
              finalExt = "jpg";
            }
          } catch {
            // Fallback seguro al buffer original si sharp no está disponible
          }
        }

        const storageKey = `${Date.now()}_${phone || "media"}.${finalExt}`;
        fileName = originalFileName
          ? (finalExt === "jpg" ? originalFileName.replace(/\.[^.]+$/, ".jpg") : originalFileName)
          : storageKey;

        // Si el buffer supera 25MB, delegarlo al sidecar de la VPS para no saturar Supabase ni Vercel
        if (uploadBuffer.length >= 25 * 1024 * 1024) {
          console.log("[evo-webhook] Buffer pesado detectado (" + uploadBuffer.length + " bytes), delegando a VPS Sidecar...");
          needsOptimizer = true;
          optimizerBase64 = uploadBuffer.toString("base64");
          finalMediaType = mime;
          if (text === `[Archivo adjunto: ${mediaType}]` || text?.startsWith("[Procesando")) {
            text = "";
          }
        } else {
          // Archivo estándar (< 25MB): subida directa a Supabase Storage con storageKey único
          const { data: uploadData, error: uploadErr } = await supabase.storage
            .from("attachments")
            .upload(`cases/evolution/${storageKey}`, uploadBuffer, { contentType: mime, upsert: true, cacheControl: "31536000" });

          if (uploadErr) {
            console.error("[evo-webhook] Error subiendo media a Supabase", uploadErr.message || uploadErr);
          }
          if (!uploadErr && uploadData) {
            const { data: urlData } = supabase.storage.from("attachments").getPublicUrl(`cases/evolution/${storageKey}`);
            mediaUrl = urlData.publicUrl;
            finalMediaType = mime;
            if (text === `[Archivo adjunto: ${mediaType}]`) text = ""; // Limpiar el placeholder si se subió con éxito
            console.log("[evo-webhook] media subida OK a Supabase", { mediaUrl, mime, fileName, storageKey });
          }
        }
      }
    } catch (e: any) {
      console.error("[evo-webhook] Error fetching/uploading base64 media:", e.message);
      try {
        await supabase.from("sek_app_settings").upsert({
          key: "debug_base64_error",
          value: JSON.stringify({ mediaType, error: e.message, time: new Date().toISOString() }),
          updated_at: new Date().toISOString(),
        });
      } catch {}
    }
  } else if (mediaType) {
    console.error("[evo-webhook] media detectada pero faltan envs EVO_URL/EVO_KEY/EVO_INSTANCE");
  }

  const now = new Date().toISOString();
  // time = hora de WhatsApp (msgTime), no la de recepción, para que el orden
  // en el chat coincida con el de la app.
  // Extraer cita (reply) del mensaje de WhatsApp si existe
  let replyTo: { content: string; author: string; messageId?: string; fromMe?: boolean } | null = null;
  let quotedStanzaId: string | null = null;
  try {
    const rawData = payload?.data;
    const rawMsgObj =
      get(payload, "data.messages.0.message") ||
      (Array.isArray(rawData) ? rawData[0]?.message : undefined) ||
      (Array.isArray(rawData?.messages) ? rawData.messages[0]?.message : undefined) ||
      get(payload, "data.message") ||
      get(payload, "message") ||
      (Array.isArray(rawData) ? rawData[0] : undefined) ||
      rawData ||
      {};

    const ctx = findContextInfo(rawMsgObj) || findContextInfo(payload?.data) || findContextInfo(payload);
    if (ctx) {
      if (ctx.stanzaId) quotedStanzaId = String(ctx.stanzaId);

      let qm = ctx.quotedMessage;
      if (qm) {
        qm = unwrapMsg(qm);
        let quotedText = qm?.conversation
          || qm?.extendedTextMessage?.text
          || qm?.imageMessage?.caption
          || qm?.videoMessage?.caption
          || qm?.documentMessage?.caption
          || qm?.documentMessage?.fileName
          || qm?.documentMessage?.title
          || "";

        if (!quotedText) {
          try {
            const extracted = extractText({ message: qm });
            if (extracted) quotedText = extracted;
          } catch {}
        }

        if (!quotedText) {
          if (qm?.imageMessage) quotedText = "📷 Imagen";
          else if (qm?.audioMessage) quotedText = "🎵 Nota de voz";
          else if (qm?.videoMessage || qm?.ptvMessage) quotedText = "📹 Video";
          else if (qm?.documentMessage) quotedText = "📎 Documento";
          else if (qm?.stickerMessage) quotedText = "👾 Sticker";
          else if (qm?.contactMessage) quotedText = "👤 Contacto";
          else if (qm?.locationMessage) quotedText = "📍 Ubicación";
        }

        const rawPart = ctx.participant || "";
        const phonePart = jidToPhone(rawPart);
        const isOfficial = Boolean(phonePart && officialPhone && phonePart === officialPhone) || rawPart.includes("@lid");

        let author = isOutgoing ? "Cliente" : "Soporte Sekunet";
        if (phonePart && phone && phonePart === phone) {
          author = "Cliente";
        } else if (isOfficial || !isOutgoing) {
          author = "Soporte Sekunet";
        }

        if (quotedText || quotedStanzaId) {
          replyTo = {
            content: (quotedText || "Mensaje").slice(0, 200),
            author,
            ...(quotedStanzaId ? { messageId: quotedStanzaId } : {}),
            fromMe: author === "Soporte Sekunet",
          };
        }
      }
    }
  } catch (err: any) {
    console.warn("[evo-webhook] Error extrayendo contextInfo de cita:", err?.message);
    replyTo = null;
  }

  if (text?.startsWith("[Archivo adjunto:") || text?.startsWith("[Procesando") || text === "[Video en optimización...]") {
    text = "";
  }
  const previewText = text || (mediaType === "video" ? "📹 Video" : mediaType === "image" ? "📷 Imagen" : mediaType === "audio" ? "🎵 Audio" : mediaType ? "📎 Archivo" : "");

  const entry = isOutgoing
    ? { role: "tecnico", time: msgTime, content: text || "", author: "Soporte Sekunet", mediaUrl, mediaType: finalMediaType, fileName, messageId: keyId, fromMe: true, ...(replyTo ? { replyTo } : {}) } as any
    : { role: "user", time: msgTime, content: text || "", mediaUrl, mediaType: finalMediaType, fileName, messageId: keyId, fromMe: false, ...(replyTo ? { replyTo } : {}) } as any;

  console.log("[evo-webhook] Paso 6: buscando caso activo por teléfono (directo antes de escaneo)...");
  try {
    const ACTIVE_STATES_LIST = ["ia_atendiendo", "pendiente", "escalado", "abierto", "calificacion_pendiente"];
    const CASE_MATCH_COLS = "id, estado, customer_phone, cliente, title, created_at, updated_at, last_message_at, accepted_at, escalado_at, tags, assigned_to, marca, modelo, problema";
    const phoneCandidates = Array.from(new Set([jid, phone, rawLid, senderPn].filter(Boolean))) as string[];

    let openCases: any[] | null = null;
    if (phoneCandidates.length > 0) {
      const { data: directMatches } = await supabase
        .from("sek_cases")
        .select(CASE_MATCH_COLS)
        .eq("canal", "whatsapp")
        .in("estado", ACTIVE_STATES_LIST)
        .in("customer_phone", phoneCandidates)
        .order("updated_at", { ascending: false })
        .limit(10);
      if (directMatches && directMatches.length > 0) {
        openCases = directMatches;
      }
    }

    // Fallback solo si no coincidió customer_phone directo (ej. match por cliente.lid o pushName)
    if (!openCases || openCases.length === 0) {
      const { data: fallbackCases } = await supabase
        .from("sek_cases")
        .select(CASE_MATCH_COLS)
        .eq("canal", "whatsapp")
        .in("estado", ACTIVE_STATES_LIST)
        .order("updated_at", { ascending: false })
        .limit(200);
      openCases = fallbackCases || [];
    }
    console.log("[evo-webhook] Paso 6 OK - casos candidatos:", openCases?.length || 0);

    let existing = null;
    const reopenClosedCase = false;
    if (openCases) {
      const matchesPhone = (c: any) => {
        if (c.customer_phone === jid) return true;
        if (phone && c.customer_phone === phone) return true;
        const t = typeof c.cliente === "object" ? c.cliente?.telefono : null;
        const tReal = typeof c.cliente === "object" ? c.cliente?.telefono_real : null;
        const cLid = typeof c.cliente === "object" ? c.cliente?.lid : null;
        if (rawLid && (cLid === rawLid || c.customer_phone === rawLid || t === rawLid)) return true;
        if (cLid && cLid === jid) return true;
        if (phone && (t === phone || tReal === phone || t === jid || tReal === jid)) return true;
        if (senderPn && (t === senderPn || tReal === senderPn || c.customer_phone === senderPn)) return true;
        if (!isOutgoing && pushName && typeof c.cliente === "object" && c.cliente?.whatsapp_name && String(c.cliente.whatsapp_name).trim().toLowerCase() === String(pushName).trim().toLowerCase()) return true;
        return false;
      };

      // 1. Buscar primero un caso ACTIVO (no cerrado/resuelto)
      const ACTIVE_STATES = ["ia_atendiendo", "pendiente", "escalado", "abierto", "calificacion_pendiente"];
      existing = openCases.find((c: any) => ACTIVE_STATES.includes(c.estado) && matchesPhone(c)) || null;

      // 2. Si el caso activo lleva más de 24 horas de INACTIVIDAD y el cliente escribe,
      //    se cierra automáticamente el caso viejo para iniciar un caso nuevo y fresco.
      if (existing && !isOutgoing) {
        const lastActivityStr = (existing as any).last_message_at || (existing as any).updated_at || existing.created_at;
        const inactiveHours = (Date.now() - new Date(lastActivityStr).getTime()) / (1000 * 60 * 60);
        if (inactiveHours > 24) {
          console.log(`[evo-webhook] Caso ${existing.id} lleva ${inactiveHours.toFixed(1)}h sin actividad. Cerrando automáticamente para abrir caso nuevo fresco.`);
          const staleClosedAt = new Date().toISOString();
          await supabase
            .from("sek_cases")
            .update({ estado: "cerrado", closed_at: staleClosedAt })
            .eq("id", existing.id);
          await broadcastCaseEvent({
            eventType: "UPDATE",
            action: "meta",
            caseId: String(existing.id),
            new: { id: existing.id, estado: "cerrado", closed_at: staleClosedAt, updated_at: staleClosedAt },
            old: { estado: existing.estado },
          });
          existing = null;
        }
      }

      // 3. Si no hay caso activo, NO reabrir el cerrado — se crea un caso nuevo.
      //    Solo un humano puede reabrir un caso cerrado (desde la UI).
      //    La re-apertura automatica causaba: historial viejo confundiendo a la IA,
      //    datos corruptos persistiendo, y la IA sin saludar al continuar el flujo.
    }

    // Si la cita tenía un messageId / stanzaId, enriquecer consultando SOLO el caso relevante
    try {
      if (quotedStanzaId) {
        let candidateRows: any[] = [];
        if (existing?.id) {
          const { data: exHist } = await supabase
            .from("sek_cases")
            .select("id, histtecnico, histcliente")
            .eq("id", existing.id)
            .maybeSingle();
          if (exHist) candidateRows = [exHist];
        }

        const resolveFromRows = (rows: any[]) => {
          for (const oc of rows) {
            const allMsgs = [
              ...(Array.isArray(oc.histtecnico) ? oc.histtecnico : []),
              ...(Array.isArray(oc.histcliente) ? oc.histcliente : []),
            ];
            const found = allMsgs.find((m: any) => m && m.messageId === quotedStanzaId);
            if (found) {
              const authorResolved = found.author || (found.role === "tecnico" || found.fromMe ? "Soporte Sekunet" : "Cliente");
              const textResolved = (found.content && !found.content.startsWith("[Procesando") && !found.content.startsWith("[Archivo"))
                ? found.content
                : (found.fileName ? `📎 ${found.fileName}` : (found.mediaType ? `[${found.mediaType}]` : "Mensaje"));

              if (!replyTo) {
                replyTo = { content: textResolved.slice(0, 200), author: authorResolved, messageId: quotedStanzaId, fromMe: found.fromMe ?? false };
              } else {
                replyTo.author = authorResolved;
                if (!replyTo.content || replyTo.content.startsWith("📷") || replyTo.content.startsWith("🎵") || replyTo.content.startsWith("📹") || replyTo.content === "Mensaje") {
                  replyTo.content = textResolved.slice(0, 200);
                }
              }
              if (entry) {
                entry.replyTo = replyTo;
              }
              console.log("[evo-webhook] Cita vinculada con mensaje previo en BD:", { quotedStanzaId, author: authorResolved, text: textResolved.slice(0, 40) });
              return true;
            }
          }
          return false;
        };

        let resolvedQuote = resolveFromRows(candidateRows);
        if (!resolvedQuote) {
          const matchedRows = await findCasesContainingMessageId(supabase, quotedStanzaId, ["histtecnico", "histcliente"]);
          resolvedQuote = resolveFromRows(matchedRows);
        }
      }
    } catch (err: any) {
      console.warn("[evo-webhook] Error enriqueciendo cita con historial:", err?.message);
    }
    console.log("[evo-webhook] Paso 7: caso existente:", existing ? existing.id : "ninguno");

    if (existing) {
      console.log("[evo-webhook] Paso 8: procesando caso existente, isOutgoing:", isOutgoing);
      if (isOutgoing) {
        // Mensaje saliente: esperar 1.5s para dar tiempo a que /api/evolution/send,
        // bienvenida o IA terminen de guardar el mensaje en histtecnico antes de verificar duplicados.
        await new Promise((resolve) => setTimeout(resolve, 1500));

        // Re-leer histtecnico fresco desde BD para evitar race condition con el append
        // que la UI o el bot pudo haber hecho justo antes de este webhook.
        const { data: freshRow } = await supabase
          .from("sek_cases")
          .select("histtecnico")
          .eq("id", existing.id)
          .maybeSingle();
        const hist = Array.isArray(freshRow?.histtecnico) ? freshRow.histtecnico : [];

        // Anti-duplicación: evitar que el webhook guarde el mensaje si la UI o el bot ya lo guardó.
        let duplicateIndex = -1;
        const isDuplicate = hist.some((m: any, idx: number) => {
          // Si tiene el mismo messageId de WhatsApp, es duplicado
          if (m.messageId && keyId && m.messageId === keyId) {
            duplicateIndex = idx;
            return true;
          }
          const hasSyntheticOrMissingId = !m.messageId || String(m.messageId).includes("-");
          // Si tiene texto idéntico y fue guardado con UUID sintético o dentro de los últimos 2 minutos
          if (m.content && text && m.content.trim() === text.trim()) {
            const mTimeMs = m.time ? new Date(m.time).getTime() : 0;
            const echoTimeMs = msgTime ? new Date(msgTime).getTime() : Date.now();
            if (hasSyntheticOrMissingId || Math.abs(echoTimeMs - mTimeMs) < 120000) {
              duplicateIndex = idx;
              return true;
            }
          }
          // Dedup fuzzy: comparar por prefijo (primeros 30 chars) y ventana de 2 minutos
          if (m.content && text && hasSyntheticOrMissingId) {
            const prefix1 = m.content.trim().slice(0, 30).toLowerCase();
            const prefix2 = text.trim().slice(0, 30).toLowerCase();
            if (prefix1 && prefix2 && prefix1 === prefix2) {
              const mTimeMs = m.time ? new Date(m.time).getTime() : 0;
              const echoTimeMs = msgTime ? new Date(msgTime).getTime() : Date.now();
              const diff = Math.abs(echoTimeMs - mTimeMs);
              if (diff < 120000) {
                duplicateIndex = idx;
                return true;
              }
            }
          }
          // Si es un archivo, comparamos por mediaUrl, fileName o mediaType reciente
          if (mediaUrl && m.mediaUrl) {
            const url1 = mediaUrl.split('/').pop()?.split('?')[0];
            const url2 = m.mediaUrl.split('/').pop()?.split('?')[0];
            if (url1 && url2 && url1 === url2) {
              duplicateIndex = idx;
              return true;
            }
          }
          if (fileName && (m.fileName === fileName || (m.content && m.content.trim() === fileName.trim()))) {
            const mTimeMs = m.time ? new Date(m.time).getTime() : 0;
            const echoTimeMs = msgTime ? new Date(msgTime).getTime() : Date.now();
            if (hasSyntheticOrMissingId || Math.abs(echoTimeMs - mTimeMs) < 180000) {
              duplicateIndex = idx;
              return true;
            }
          }
          if (mediaUrl && m.mediaUrl && hasSyntheticOrMissingId) {
            const mTimeMs = m.time ? new Date(m.time).getTime() : 0;
            const echoTimeMs = msgTime ? new Date(msgTime).getTime() : Date.now();
            if (Math.abs(echoTimeMs - mTimeMs) < 90000) {
              duplicateIndex = idx;
              return true;
            }
          }
          return false;
        });

        if (isDuplicate && duplicateIndex >= 0) {
          console.log("[evo-webhook] Ignorando mensaje saliente duplicado, actualizando con messageId:", keyId);
          const updatedHist = [...hist];
          // NO pisar el time: el mensaje ya tiene un timestamp válido puesto por la UI
          // (new Date().toISOString()). Pisarlo con messageTimestamp de WhatsApp causa
          // desorden en el chat porque los relojes de WhatsApp y del servidor no coinciden.
          updatedHist[duplicateIndex] = {
            ...updatedHist[duplicateIndex],
            messageId: keyId,
            fromMe: true,
          };
          await supabase
            .from("sek_cases")
            .update({ histtecnico: updatedHist })
            .eq("id", existing.id);
          await broadcastCaseEvent({
            eventType: "UPDATE",
            action: "refresh_history",
            caseId: String(existing.id),
            new: { id: existing.id, updated_at: new Date().toISOString() },
          });
          return NextResponse.json({ ok: true, duplicate: true, updatedId: true });
        }

        // Append atómico en Postgres (un solo UPDATE con jsonb || bajo bloqueo de
        // fila), en lugar de leer y reescribir el array completo desde aquí.
        const { error: appendOutErr } = await supabase.rpc("sek_append_hist", {
          p_case_id: String(existing.id),
          p_entry: entry,
          p_col: "histtecnico",
          p_preview: previewText.slice(0, 200),
          p_customer_phone: phone || jid,
        });
        if (appendOutErr) {
          console.error("[evo-webhook] Error en sek_append_hist (histtecnico):", appendOutErr);
        } else {
          await broadcastCaseEvent({
            eventType: "UPDATE",
            action: "deltaEntry",
            caseId: String(existing.id),
            new: {
              id: existing.id,
              last_message_at: msgTime,
              last_message_preview: previewText.slice(0, 200),
              customer_phone: phone || jid,
            },
            old: { estado: existing.estado },
            delta: { col: "histtecnico", entry },
          });
        }
      } else {
        // Mensaje entrante: guardar en histcliente
        console.log("[evo-webhook] Paso 9: guardando mensaje entrante en histcliente de forma atómica...");
        
        // Append atómico en Postgres. Antes se leía histcliente, se concatenaba en
        // JS y se reescribía el array completo; dos mensajes concurrentes leían la
        // misma base y el segundo pisaba al primero, perdiendo el mensaje.
        const { data: appended, error: appendErr } = await supabase.rpc("sek_append_hist", {
          p_case_id: String(existing.id),
          p_entry: entry,
          p_col: "histcliente",
          p_preview: previewText.slice(0, 200),
          p_customer_phone: phone || jid,
        });
        if (appendErr) {
          console.error("[evo-webhook] Error en sek_append_hist (histcliente):", appendErr);
        } else if (appended === false) {
          console.log("[evo-webhook] Mensaje ya estaba en el historial, no se duplica:", keyId);
        } else {
          await broadcastCaseEvent({
            eventType: "UPDATE",
            action: "deltaEntry",
            caseId: String(existing.id),
            new: {
              id: existing.id,
              last_message_at: msgTime,
              last_message_preview: previewText.slice(0, 200),
              customer_phone: phone || jid,
            },
            old: { estado: existing.estado },
            delta: { col: "histcliente", entry },
          });
        }

        // Metadatos del caso: solo ejecutar UPDATE si realmente cambió algún campo de metadatos
        // para no disparar broadcasts duplicados de Realtime en cada mensaje entrante.
        const currentCliente = (existing?.cliente && typeof existing.cliente === "object") ? existing.cliente as Record<string, unknown> : {};
        const needWaName = Boolean(pushName && currentCliente.whatsapp_name !== pushName);
        const needTelReal = Boolean(senderPn && currentCliente.telefono_real !== senderPn);
        const needLid = Boolean(rawLid && currentCliente.lid !== rawLid);
        const existingTitle = String(existing?.title || "");
        const needTitle = Boolean(pushName && (!existingTitle || existingTitle === `WhatsApp — ${jid}` || existingTitle === `WhatsApp — ${phone}`));

        if (needWaName || needTelReal || needLid || needTitle || reopenClosedCase) {
          const { data: latestCase } = await supabase.from("sek_cases").select("title, cliente").eq("id", existing.id).maybeSingle();
          const freshCli = (latestCase?.cliente && typeof latestCase.cliente === "object") ? latestCase.cliente as Record<string, unknown> : currentCliente;
          const metaUpdate: Record<string, unknown> = {
            cliente: {
              ...freshCli,
              whatsapp_name: pushName || freshCli.whatsapp_name,
              telefono_real: senderPn || freshCli.telefono_real,
              ...(rawLid ? { lid: rawLid } : {}),
            },
            ...(needTitle ? { title: `WhatsApp — ${pushName}` } : {}),
            ...(reopenClosedCase ? { estado: "ia_atendiendo" } : {}),
          };
          await supabase.from("sek_cases").update(metaUpdate).eq("id", existing.id);
          await broadcastCaseEvent({
            eventType: "UPDATE",
            action: "meta",
            caseId: String(existing.id),
            new: {
              id: existing.id,
              ...metaUpdate,
              updated_at: new Date().toISOString(),
            },
            old: { estado: existing.estado },
          });
        }
        
        console.log("[evo-webhook] Paso 9 OK - mensaje guardado en histcliente");

        // Si el cliente respondió después de mensajes enviados por el agente, marcarlos como leídos
        // (respaldo indispensable cuando el cliente tiene desactivadas las confirmaciones de lectura en WhatsApp)
        if (existing?.id) {
          await markPriorAgentMessagesReadOnReply(supabase, String(existing.id), existing.histtecnico, msgTime);
        }

        // Pre-analizar imagen o transcribir nota de voz en segundo plano inmediatamente al recibirla
        if (mediaUrl && existing?.id) {
          preAnalyzeCaseAttachment(supabase, String(existing.id), mediaUrl, finalMediaType || "", text || "", fileName || "").catch(e =>
            console.warn("[evo-webhook] pre-analyze background:", e?.message)
          );
        }

        // Enriquecer caso con marca/modelo/cliente/vendedor si aún no los tiene (con cooldown interno en performAutoExtract)
        const exCli = (existing as any)?.cliente || {};
        const missingClientData = !exCli.nombre || !(existing as any)?.marca || !(existing as any)?.problema;
        if ((existing as any)?.id && missingClientData) {
          performAutoExtract(String((existing as any).id)).catch(e =>
            console.warn("[evo-webhook] auto-extract background:", e?.message)
          );
        }
      }

      if (needsOptimizer && existing?.id) {
        await triggerSidecarOptimizer({
          encUrl: optimizerEncUrl,
          mediaKey: optimizerMediaKey,
          videoBase64: optimizerBase64,
          mediaType: mediaType || "video",
          fileName,
          caseId: String(existing.id),
          messageId: keyId,
        });
        await broadcastCaseEvent({
          eventType: "UPDATE",
          action: "refresh_history",
          caseId: String(existing.id),
        });
      }

      // ── Si hay fuera de horario, temporada festiva o feriado activo, cerrar caso activo no tomado por agente y responder plantilla ──
      if (!isOutgoing) {
        const afterHoursCfgEx = await getFueraHorarioConfig(supabase);
        const openStatusEx = await getOpenStatusCR(supabase, afterHoursCfgEx);
        if ((afterHoursCfgEx.enabled || modoNoAtendido) && !openStatusEx.isOpen) {
          const { data: freshCaseEx } = await supabase
            .from("sek_cases")
            .select("estado, assigned_to, histtecnico")
            .eq("id", existing.id)
            .maybeSingle();
          const currentEstadoEx = reopenClosedCase ? "ia_atendiendo" : (freshCaseEx?.estado || existing.estado);
          const currentAssignedToEx = freshCaseEx?.assigned_to ?? existing.assigned_to;

          if (currentEstadoEx !== "calificacion_pendiente" && !(currentEstadoEx === "abierto" && currentAssignedToEx)) {
            const msgHorarioEx = resolveClosedNoticeMessage(afterHoursCfgEx, openStatusEx);
            const exTech = Array.isArray(freshCaseEx?.histtecnico) ? freshCaseEx.histtecnico : [];
            const nowMsEx = Date.now();
            const alreadySentSameNotice = exTech.some((m: any) => {
              if (!m || String(m.content || "").trim() !== msgHorarioEx.trim()) return false;
              const tMs = m.time ? new Date(String(m.time)).getTime() : NaN;
              return !isNaN(tMs) && nowMsEx - tMs < 30 * 60 * 1000;
            });
            const nowCloseIso = new Date().toISOString();

            if (!alreadySentSameNotice) {
              const horarioSent = await sendWhatsAppText(phone || jid || "", msgHorarioEx, evoCfg, 500);
              const clientTimeMs = new Date(msgTime).getTime();
              const noticeEntry = {
                role: "ia",
                author: "Asistente Sekunet",
                time: isNaN(clientTimeMs) ? nowCloseIso : new Date(clientTimeMs + 1).toISOString(),
                content: msgHorarioEx,
                fromMe: true,
                ...(horarioSent.messageId ? { messageId: horarioSent.messageId } : {}),
              };
              await supabase.rpc("sek_append_hist", {
                p_case_id: String(existing.id),
                p_entry: noticeEntry,
                p_col: "histtecnico",
                p_preview: msgHorarioEx.slice(0, 200),
                p_customer_phone: phone || jid,
              });
              await supabase
                .from("sek_cases")
                .update({ estado: "cerrado", closed_at: nowCloseIso })
                .eq("id", existing.id);
              await broadcastCaseEvent({
                eventType: "UPDATE",
                action: "deltaEntry",
                caseId: String(existing.id),
                new: {
                  id: existing.id,
                  estado: "cerrado",
                  closed_at: nowCloseIso,
                  last_message_preview: msgHorarioEx.slice(0, 200),
                  updated_at: nowCloseIso,
                },
                old: { estado: currentEstadoEx },
                delta: { col: "histtecnico", entry: noticeEntry },
              });
            } else {
              await supabase
                .from("sek_cases")
                .update({ estado: "cerrado", closed_at: nowCloseIso })
                .eq("id", existing.id);
              await broadcastCaseEvent({
                eventType: "UPDATE",
                action: "meta",
                caseId: String(existing.id),
                new: {
                  id: existing.id,
                  estado: "cerrado",
                  closed_at: nowCloseIso,
                  updated_at: nowCloseIso,
                },
                old: { estado: currentEstadoEx },
              });
            }
            console.log(`[evo-webhook] Caso existente ${existing.id} cerrado por fuera de horario / feriado / temporada festiva`);
            return NextResponse.json({ ok: true, unattended: true, fueraHorario: true, existingClosed: true });
          }
        }
      }

      // ── Modo No Atendido: mensaje guardado, no procesar nada más ──
      if (modoNoAtendido) {
        console.log(`[evo-webhook] Modo No Atendido — mensaje guardado en caso ${existing.id}, sin procesamiento adicional`);
        return NextResponse.json({ ok: true, unattended: true });
      }

      if (!isOutgoing) {
        console.log("[evo-webhook] Paso 10: preparando envío de respuesta...");
        const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
        const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
        if (SUPABASE_URL && SERVICE_KEY) {
          // Re-fetch del estado REAL del caso en este momento (evita race condition
          // donde el caso fue aceptado por un humano mientras procesábamos el mensaje)
          const { data: freshCase } = await supabase.from("sek_cases").select("estado").eq("id", existing.id).single();
          let currentEstado = reopenClosedCase ? "ia_atendiendo" : (freshCase?.estado || existing.estado);

          if (currentEstado === "pendiente") {
            const { error: updErr } = await supabase.from("sek_cases").update({ estado: "ia_atendiendo" }).eq("id", existing.id);
            if (!updErr) {
              currentEstado = "ia_atendiendo";
              console.log(`[evo-webhook] Caso ${existing.id} actualizado a ia_atendiendo`);
              await broadcastCaseEvent({
                eventType: "UPDATE",
                action: "meta",
                caseId: String(existing.id),
                new: {
                  id: existing.id,
                  estado: "ia_atendiendo",
                  updated_at: new Date().toISOString(),
                },
                old: { estado: "pendiente" },
              });
            } else {
              console.error(`[evo-webhook] Error actualizando estado del caso ${existing.id}:`, updErr);
            }
          }
          // ── ENCUESTA: interceptar respuestas de calificación antes de IA ──
          if (currentEstado === "calificacion_pendiente") {
            console.log(`[evo-webhook] Caso ${existing.id} en calificacion_pendiente — interceptando respuesta de encuesta`);
            const findFlowMsg = (nodeId: string, fallback: string) => {
              const node = flowNodes.find((n: any) => n.id === nodeId);
              return node?.data?.message || fallback;
            };

            const rawText = (text || "").trim();
            const ratingMatch = rawText.match(/\b([1-5])\b/);
            const rating = ratingMatch ? parseInt(ratingMatch[1]) : NaN;
            console.log(`[evo-webhook] Encuesta — text="${rawText}", rating=${rating}`);
            let reply: string;
            let newEstado: string;

            if (rating >= 1 && rating <= 5) {
              reply = findFlowMsg("agradecer_calificacion", "Gracias por su calificación. Que tenga un excelente día.");
              newEstado = "cerrado";
            } else {
              reply = "Esta conversación ha sido finalizada. Si requiere asistencia más adelante, puede comunicarse con nosotros nuevamente. Con gusto le atenderemos.";
              newEstado = "cerrado";
            }

            // Enviar respuesta por WhatsApp
            const replySent = await sendWhatsAppText(phone || jid || "", reply, evoCfg, 800);

            // Guardar respuesta en histtecnico (atómico). El messageId queda
            // registrado para poder revocar el mensaje más adelante.
            const replyEntry = {
              role: "ia",
              author: "Asistente Sekunet",
              time: new Date().toISOString(),
              content: reply,
              fromMe: true,
              ...(replySent.messageId ? { messageId: replySent.messageId } : {}),
            };
            await supabase.rpc("sek_append_hist", {
              p_case_id: String(existing.id),
              p_entry: replyEntry,
              p_col: "histtecnico",
              p_preview: (reply || "").slice(0, 200),
              p_customer_phone: phone || jid,
            });

            // Actualizar estado + calificación
            const stateUpdates: Record<string, unknown> = {
              estado: newEstado,
              last_message_at: now,
            };

            if (newEstado === "cerrado") {
              // Re-fetch cliente to avoid overwriting metadata updated earlier in this webhook
              const { data: freshCliente } = await supabase.from("sek_cases").select("cliente").eq("id", existing.id).maybeSingle();
              const currentCliente = (freshCliente?.cliente && typeof freshCliente.cliente === "object") ? freshCliente.cliente as Record<string, unknown> : {};
              stateUpdates.cliente = {
                ...currentCliente,
                calificacion_cliente: rating,
                fecha_calificacion_cliente: new Date().toISOString(),
              };
            }

            await supabase.from("sek_cases").update(stateUpdates).eq("id", existing.id);
            await broadcastCaseEvent({
              eventType: "UPDATE",
              action: "deltaEntry",
              caseId: String(existing.id),
              new: {
                id: existing.id,
                ...stateUpdates,
                last_message_preview: (reply || "").slice(0, 200),
                updated_at: new Date().toISOString(),
              },
              old: { estado: currentEstado },
              delta: { col: "histtecnico", entry: replyEntry },
            });

            console.log(`[evo-webhook] Encuesta procesada: caso ${existing.id}, rating=${rating}, estado=${newEstado}`);

            if (newEstado === "cerrado") {
              try {
                await fetch(`${SUPABASE_URL}/functions/v1/learn-case`, {
                  method: "POST",
                  headers: { "Authorization": `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
                  body: JSON.stringify({ case_id: existing.id }),
                });
              } catch {}
              try {
                await fetch(`${SUPABASE_URL}/functions/v1/send-transcript`, {
                  method: "POST",
                  headers: { "Authorization": `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
                  body: JSON.stringify({ case_id: existing.id }),
                });
              } catch {}
            }

            return NextResponse.json({ ok: true, survey: true, rating: rating >= 1 && rating <= 5 ? rating : null });
          }

          // Estados donde la IA NUNCA debe actuar: escalado, ya tomado por humano, o cerrado
          const skipIAStates = ["escalado", "abierto", "cerrado", "resuelto", "calificacion_pendiente"];
          if (skipIAStates.includes(currentEstado)) {
            console.log(`[evo-webhook] Caso ${existing.id} en estado "${currentEstado}" — no se invoca IA, esperando agente humano.`);
          }
          // Solo invocar la IA si el caso está siendo atendido por ella — NUNCA interferir con agentes humanos
          if (currentEstado === "ia_atendiendo") {
            
            // INDICADOR DE ESCRIBIENDO Y DEBOUNCING (Evita llamar a la IA en ráfaga)
            await sendWhatsAppPresence(phone || jid || "", evoCfg, "composing");
            console.log(`[evo-webhook] Pausa de 1s para agrupar mensajes concurrentes...`);
            await new Promise(resolve => setTimeout(resolve, 1000));
            
            const { data: checkCase } = await supabase.from("sek_cases").select("last_message_at").eq("id", existing.id).single();
            if (checkCase) {
              const nowMs = new Date(now).getTime();
              const lastMsgMs = new Date(checkCase.last_message_at).getTime();
              // Solo abortar si llegó un mensaje del usuario con timestamp significativamente posterior (>500ms)
              // Ignorar actualizaciones mínimas (ACKs, presence) que tienen la misma marca de tiempo
              if (lastMsgMs > nowMs + 500) {
                console.log(`[evo-webhook] Abortando IA para caso ${existing.id}, llegó un mensaje más reciente (${lastMsgMs - nowMs}ms después).`);
                return NextResponse.json({ ok: true, skipped: "newer_message" });
              }
            }

            console.log(`[evo-webhook] Invocando seka-whatsapp para caso existente ${existing.id}, estado: ${currentEstado}`);
            try {
              const iaRes = await fetch(`${SUPABASE_URL}/functions/v1/seka-whatsapp`, {
                method: "POST",
                headers: {
                  "Authorization": `Bearer ${SERVICE_KEY}`,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ case_id: existing.id, force_estado: currentEstado }),
              });
              console.log(`[evo-webhook] seka-whatsapp status:`, iaRes.status);
              const iaData = await iaRes.json().catch((e) => {
                console.error(`[evo-webhook] Error parseando respuesta JSON:`, e);
                return {};
              });
              console.log(`[evo-webhook] seka-whatsapp reply:`, iaData.reply ? (Array.isArray(iaData.reply) ? `${iaData.reply.length} mensajes` : "1 mensaje") : "ausente", "error:", iaData.error || "ninguno");
              if (iaData.reply) {
                await sendWhatsAppMessages(phone || jid || "", iaData.reply, evoCfg, flowSettings);
              } else {
                console.warn(`[evo-webhook] seka-whatsapp no devolvió reply para caso ${existing.id}:`, iaData);
              }
              if (iaRes.ok && !iaData.skipped) {
                await broadcastCaseEvent({
                  eventType: "UPDATE",
                  action: "refresh_history",
                  caseId: String(existing.id),
                });
              }
            } catch (err: any) {
              console.error(`[evo-webhook] Error invocando seka-whatsapp para caso ${existing.id}:`, err?.message || err);
            }
          }
        }
      }
      console.log("[evo-webhook] === FIN CASO EXISTENTE - retornando ok ===");
      return NextResponse.json({ ok: true });
    }

    console.log("[evo-webhook] Paso 11: creando nuevo caso...");
    const contactPhone = phone || senderPn || jid;

    // ── AUTO-RELLENO: buscar casos previos del mismo teléfono para reutilizar ÚNICAMENTE datos de contacto ──
    let knownClient: Record<string, unknown> = {};
    let recentAfterHoursCaseId: string | null = null;
    const msgTimeMs = new Date(msgTime).getTime();
    const isHistoricalSync = !isNaN(msgTimeMs) && (Date.now() - msgTimeMs > 30 * 60 * 1000);
    if (!isOutgoing && contactPhone) {
      const cleanPhone = contactPhone.replace(/[^0-9]/g, "");
      const { data: prevCases } = await supabase
        .from("sek_cases")
        .select("id, estado, assigned_to, cliente, created_at")
        .or(`customer_phone.eq.${cleanPhone},customer_phone.eq.${cleanPhone}@s.whatsapp.net,customer_phone.eq.+${cleanPhone},customer_phone.eq.+${cleanPhone}@s.whatsapp.net`)
        .order("created_at", { ascending: false })
        .limit(20);

      if (prevCases && prevCases.length > 0) {
        for (const pc of prevCases) {
          const pcCreatedMs = new Date(String(pc.created_at || "")).getTime();
          if (
            !recentAfterHoursCaseId &&
            pc.estado === "cerrado" &&
            !pc.assigned_to &&
            !isNaN(pcCreatedMs) &&
            Date.now() - pcCreatedMs < 30 * 60 * 1000
          ) {
            recentAfterHoursCaseId = String(pc.id);
          }
        }
        // Buscar el caso más reciente que tenga datos de perfil del cliente (nombre, correo o cuenta)
        for (const pc of prevCases) {
          const pcCliente = (pc.cliente && typeof pc.cliente === "object") ? pc.cliente as Record<string, unknown> : {};
          if (pcCliente.nombre || pcCliente.correo || pcCliente.cuenta || pcCliente.cedula || pcCliente.vendedor) {
            let rawNombre = pcCliente.nombre ? String(pcCliente.nombre).trim() : null;
            let rawCuenta = pcCliente.cuenta ? String(pcCliente.cuenta).trim() : null;

            // Si cuenta es idéntica al nombre personal o al pushName de WhatsApp, descartarla (no es empresa)
            if (rawCuenta && rawNombre && rawCuenta.toLowerCase() === rawNombre.toLowerCase()) {
              rawCuenta = null;
            }
            if (rawCuenta && pushName && rawCuenta.toLowerCase() === pushName.trim().toLowerCase()) {
              rawCuenta = null;
            }

            const rawVendedorCand = (pcCliente.vendedor || (pcCliente as any).vendedor_asignado)
              ? String(pcCliente.vendedor || (pcCliente as any).vendedor_asignado).trim()
              : null;
            const rawVendedor = (rawVendedorCand && !isInvalidVendorStr(rawVendedorCand)) ? rawVendedorCand : null;

            // Si el nombre guardado en casos anteriores es idéntico al vendedor, no arrastrarlo como nombre del cliente
            if (rawNombre && rawVendedor && rawNombre.toLowerCase() === rawVendedor.toLowerCase()) {
              rawNombre = null;
            }

            knownClient = {
              nombre: rawNombre,
              correo: pcCliente.correo ? String(pcCliente.correo).trim() : null,
              cuenta: rawCuenta,
              cedula: pcCliente.cedula ? String(pcCliente.cedula).trim() : null,
              vendedor: rawVendedor,
            };
            console.log(`[evo-webhook] Auto-relleno de perfil de contacto para ${cleanPhone} — nombre: ${knownClient.nombre || "N/A"}, correo: ${knownClient.correo || "N/A"}, cuenta: ${knownClient.cuenta || "N/A"}, vendedor: ${knownClient.vendedor || "N/A"}`);
            break;
          }
        }

        // Si la cuenta es conocida pero no se tenía vendedor en este teléfono, buscar si la cuenta ya tiene vendedor en otros contactos
        if (knownClient.cuenta && !knownClient.vendedor && !/^(sin\s+cuenta|no\s+tengo|ninguna|cliente\s+final)$/i.test(String(knownClient.cuenta))) {
          try {
            const { data: acCase } = await supabase
              .from("sek_cases")
              .select("cliente")
              .filter("cliente->>cuenta", "ilike", String(knownClient.cuenta).trim())
              .not("cliente->>vendedor", "is", null)
              .limit(1)
              .maybeSingle();
            if (acCase?.cliente && typeof acCase.cliente === "object") {
              const acVendedor = (acCase.cliente as any).vendedor;
              if (acVendedor && typeof acVendedor === "string" && acVendedor.trim() && !isInvalidVendorStr(acVendedor.trim())) {
                knownClient.vendedor = acVendedor.trim();
                console.log(`[evo-webhook] Vendedor recuperado automáticamente para la cuenta (${knownClient.cuenta}): ${knownClient.vendedor}`);
              }
            }
          } catch (e) {
            console.warn("[evo-webhook] Error buscando vendedor de la cuenta:", e);
          }
        }
      } else {
        console.log(`[evo-webhook] Auto-relleno: sin casos previos para ${cleanPhone}`);
      }
    }

    if (isOutgoing) {
      // No abrir casos nuevos automáticamente por ecos de mensajes salientes (ej. mensajes de cierre
      // cuando el caso acaba de pasar a estado "cerrado").
      console.log("[evo-webhook] Mensaje saliente (fromMe=true) sin caso activo abierto — ignorado para no reabrir/crear caso fantasma.");
      return NextResponse.json({ ok: true, skipped: "outgoing_no_active_case" });
    } else {
      const clienteData: Record<string, unknown> = {
        telefono: contactPhone,
        nombre: knownClient.nombre || null,
        correo: knownClient.correo || null,
        cuenta: knownClient.cuenta || null,
        whatsapp_name: pushName || null,
        telefono_real: senderPn || null,
        ...(rawLid ? { lid: rawLid } : {}),
        ...(knownClient.cedula ? { cedula: knownClient.cedula } : {}),
        ...(knownClient.vendedor ? { vendedor: knownClient.vendedor } : {}),
        ...(mediaType && !mediaUrl && mediaDebug ? { debug_media: mediaDebug } : {}),
      };

      const hasKnownData = !!(knownClient.nombre || knownClient.correo || knownClient.cuenta);

      // ── Fuera de horario, temporada festiva o día feriado activo: configurable desde panel admin ──
      const afterHoursCfg = await getFueraHorarioConfig(supabase);
      const openStatus = await getOpenStatusCR(supabase, afterHoursCfg);
      if ((afterHoursCfg.enabled || modoNoAtendido) && (!openStatus.isOpen || isHistoricalSync)) {
        const msgHorario = resolveClosedNoticeMessage(afterHoursCfg, openStatus);
        if (openStatus.seasonalActive) {
          console.log("[evo-webhook] Cierre por temporada festiva activo — aplicando plantilla festiva");
        } else if (openStatus.holiday) {
          console.log(`[evo-webhook] Día feriado activo (${openStatus.holiday.name} - ${openStatus.holiday.date}) — aplicando respuesta fuera de horario`);
        }
        if (recentAfterHoursCaseId) {
          await supabase.rpc("sek_append_hist", {
            p_case_id: recentAfterHoursCaseId,
            p_entry: entry,
            p_col: "histcliente",
            p_preview: previewText.slice(0, 200),
            p_customer_phone: phone || jid,
          });
          await broadcastCaseEvent({
            eventType: "UPDATE",
            action: "deltaEntry",
            caseId: String(recentAfterHoursCaseId),
            new: {
              id: recentAfterHoursCaseId,
              last_message_at: msgTime,
              last_message_preview: previewText.slice(0, 200),
              customer_phone: phone || jid,
              updated_at: new Date().toISOString(),
            },
            delta: { col: "histcliente", entry },
          });
          if (!isHistoricalSync) {
            const { data: recentRow } = await supabase
              .from("sek_cases")
              .select("histtecnico")
              .eq("id", recentAfterHoursCaseId)
              .maybeSingle();
            const recentTech = Array.isArray(recentRow?.histtecnico) ? recentRow.histtecnico : [];
            const alreadyRepliedSameNotice = recentTech.some(
              (m: any) => m && String(m.content || "").trim() === msgHorario.trim()
            );
            if (!alreadyRepliedSameNotice) {
              const horarioSent = await sendWhatsAppText(phone || jid || "", msgHorario, evoCfg, 500);
              const clientTimeMs = new Date(msgTime).getTime();
              const noticeEntry = {
                role: "ia",
                author: "Asistente Sekunet",
                time: isNaN(clientTimeMs) ? new Date().toISOString() : new Date(clientTimeMs + 1).toISOString(),
                content: msgHorario,
                fromMe: true,
                ...(horarioSent.messageId ? { messageId: horarioSent.messageId } : {}),
              };
              await supabase.rpc("sek_append_hist", {
                p_case_id: recentAfterHoursCaseId,
                p_entry: noticeEntry,
                p_col: "histtecnico",
                p_preview: msgHorario.slice(0, 200),
              });
              await broadcastCaseEvent({
                eventType: "UPDATE",
                action: "deltaEntry",
                caseId: String(recentAfterHoursCaseId),
                new: {
                  id: recentAfterHoursCaseId,
                  last_message_at: noticeEntry.time,
                  last_message_preview: msgHorario.slice(0, 200),
                  updated_at: new Date().toISOString(),
                },
                delta: { col: "histtecnico", entry: noticeEntry },
              });
            }
          }
          console.log(`[evo-webhook] Fuera de horario / sync histórico — mensaje agregado al caso cerrado reciente ${recentAfterHoursCaseId}, sin crear duplicado`);
          if (needsOptimizer) {
            await triggerSidecarOptimizer({
              encUrl: optimizerEncUrl,
              mediaKey: optimizerMediaKey,
              videoBase64: optimizerBase64,
              mediaType: mediaType || "video",
              fileName,
              caseId: String(recentAfterHoursCaseId),
              messageId: keyId,
            });
            await broadcastCaseEvent({
              eventType: "UPDATE",
              action: "refresh_history",
              caseId: String(recentAfterHoursCaseId),
            });
          }
          return NextResponse.json({ ok: true, unattended: true, fueraHorario: true, reused: true });
        }

        const nowIso = new Date().toISOString();
        const horarioTitle = pushName ? `WhatsApp — ${pushName}` : (knownClient.nombre ? `WhatsApp — ${knownClient.nombre}` : `WhatsApp — ${contactPhone}`);
        const horarioPayload = {
          estado: "cerrado",
          prioridad: "media",
          customer_phone: contactPhone,
          cliente: clienteData,
          histcliente: [entry],
          closed_at: nowIso,
          title: horarioTitle,
          last_message_at: msgTime,
          last_message_preview: previewText.slice(0, 200),
        };

        const claimed = await claimWaCase(supabase, contactPhone, horarioPayload);
        if (claimed) {
          if (!claimed.created) {
            // Ganó otra invocación: agregar el mensaje al caso existente y
            // NO repetir el aviso de horario.
            await supabase.rpc("sek_append_hist", {
              p_case_id: claimed.caseId,
              p_entry: entry,
              p_col: "histcliente",
              p_preview: previewText.slice(0, 200),
              p_customer_phone: phone || jid,
            });
            await broadcastCaseEvent({
              eventType: "UPDATE",
              action: "deltaEntry",
              caseId: String(claimed.caseId),
              new: {
                id: claimed.caseId,
                last_message_at: msgTime,
                last_message_preview: previewText.slice(0, 200),
                customer_phone: phone || jid,
                updated_at: new Date().toISOString(),
              },
              delta: { col: "histcliente", entry },
            });
            console.log(`[evo-webhook] Fuera de horario — mensaje agregado al caso existente ${claimed.caseId}, sin repetir aviso`);
            if (needsOptimizer && claimed?.caseId) {
              await triggerSidecarOptimizer({
                encUrl: optimizerEncUrl,
                mediaKey: optimizerMediaKey,
                videoBase64: optimizerBase64,
                mediaType: mediaType || "video",
                fileName,
                caseId: String(claimed.caseId),
                messageId: keyId,
              });
              await broadcastCaseEvent({
                eventType: "UPDATE",
                action: "refresh_history",
                caseId: String(claimed.caseId),
              });
            }
            return NextResponse.json({ ok: true, unattended: true, fueraHorario: true, reused: true });
          }
          if (!isHistoricalSync) {
            const horarioSent = await sendWhatsAppText(phone || jid || "", msgHorario, evoCfg, 500);
            const clientTimeMs = new Date(msgTime).getTime();
            await supabase.rpc("sek_append_hist", {
              p_case_id: claimed.caseId,
              p_entry: {
                role: "ia",
                author: "Asistente Sekunet",
                time: isNaN(clientTimeMs) ? new Date().toISOString() : new Date(clientTimeMs + 1).toISOString(),
                content: msgHorario,
                fromMe: true,
                ...(horarioSent.messageId ? { messageId: horarioSent.messageId } : {}),
              },
              p_col: "histtecnico",
              p_preview: msgHorario.slice(0, 200),
            });
          }
          console.log(`[evo-webhook] Modo No Atendido + fuera de horario — caso ${claimed.caseId} creado cerrado`);
          if (needsOptimizer && claimed?.caseId) {
            await triggerSidecarOptimizer({
              encUrl: optimizerEncUrl,
              mediaKey: optimizerMediaKey,
              videoBase64: optimizerBase64,
              mediaType: mediaType || "video",
              fileName,
              caseId: String(claimed.caseId),
              messageId: keyId,
            });
          }
          await broadcastCaseEvent({
            eventType: "INSERT",
            action: "insert",
            caseId: String(claimed.caseId),
            new: { id: claimed.caseId, canal: "whatsapp", created_at: new Date().toISOString(), ...horarioPayload },
          });
          return NextResponse.json({ ok: true, unattended: true, fueraHorario: true });
        }

        // Respaldo: función SQL no instalada.
        const horarioSent = await sendWhatsAppText(phone || jid || "", msgHorario, evoCfg, 500);
        const clientTimeMs = new Date(msgTime).getTime();
        const horarioEntry = {
          role: "ia",
          author: "Asistente Sekunet",
          time: isNaN(clientTimeMs) ? new Date().toISOString() : new Date(clientTimeMs + 1).toISOString(),
          content: msgHorario,
          fromMe: true,
          ...(horarioSent.messageId ? { messageId: horarioSent.messageId } : {}),
        };
        const { data: newCase } = await supabase.from("sek_cases").insert({
          canal: "whatsapp",
          ...horarioPayload,
          histtecnico: [horarioEntry],
        }).select("id").single();

        console.log(`[evo-webhook] Modo No Atendido + fuera de horario — caso ${newCase?.id} creado cerrado (respaldo)`);
        if (needsOptimizer && newCase?.id) {
          await triggerSidecarOptimizer({
            encUrl: optimizerEncUrl,
            mediaKey: optimizerMediaKey,
            videoBase64: optimizerBase64,
            mediaType: mediaType || "video",
            fileName,
            caseId: String(newCase.id),
            messageId: keyId,
          });
        }
        if (newCase?.id) {
          await broadcastCaseEvent({
            eventType: "INSERT",
            action: "insert",
            caseId: String(newCase.id),
            new: { id: newCase.id, canal: "whatsapp", created_at: new Date().toISOString(), ...horarioPayload },
          });
        }
        return NextResponse.json({ ok: true, unattended: true, fueraHorario: true });
      }

      // ── Modo No Atendido: crear como escalado, mandar bienvenida, sin IA ──
      if (modoNoAtendido) {
        const WELCOME_MSG = "Hola\n\nBienvenido al soporte técnico de Sekunet.\n\nAgradecemos su preferencia. En un momento será atendido por uno de nuestros agentes.";
        const unattPayload = {
          estado: "escalado",
          prioridad: "media",
          customer_phone: contactPhone,
          cliente: clienteData,
          histcliente: [entry],
          escalado_at: new Date().toISOString(),
          title: pushName ? `WhatsApp — ${pushName}` : (knownClient.nombre ? `WhatsApp — ${knownClient.nombre}` : `WhatsApp — ${contactPhone}`),
          last_message_at: msgTime,
          last_message_preview: previewText.slice(0, 200),
        };

        const claimed = await claimWaCase(supabase, contactPhone, unattPayload);
        if (claimed) {
          if (!claimed.created) {
            // Ganó otra invocación: agregar el mensaje al caso que ya existe
            // y NO repetir la bienvenida.
            await supabase.rpc("sek_append_hist", {
              p_case_id: claimed.caseId,
              p_entry: entry,
              p_col: "histcliente",
              p_preview: previewText.slice(0, 200),
              p_customer_phone: phone || jid,
            });
            await broadcastCaseEvent({
              eventType: "UPDATE",
              action: "deltaEntry",
              caseId: String(claimed.caseId),
              new: {
                id: claimed.caseId,
                last_message_at: msgTime,
                last_message_preview: previewText.slice(0, 200),
                customer_phone: phone || jid,
              },
              old: { estado: "escalado" },
              delta: { col: "histcliente", entry },
            });
            console.log(`[evo-webhook] Modo No Atendido — mensaje agregado al caso existente ${claimed.caseId}, sin repetir bienvenida`);
            if (needsOptimizer && claimed?.caseId) {
              await triggerSidecarOptimizer({
                encUrl: optimizerEncUrl,
                mediaKey: optimizerMediaKey,
                videoBase64: optimizerBase64,
                mediaType: mediaType || "video",
                fileName,
                caseId: String(claimed.caseId),
                messageId: keyId,
              });
              await broadcastCaseEvent({
                eventType: "UPDATE",
                action: "refresh_history",
                caseId: String(claimed.caseId),
              });
            }
            return NextResponse.json({ ok: true, unattended: true, reused: true });
          }
          const welcomeSent = await sendWhatsAppText(phone || jid || "", WELCOME_MSG, evoCfg, 500);
          const clientTimeMs = new Date(msgTime).getTime();
          await supabase.rpc("sek_append_hist", {
            p_case_id: claimed.caseId,
            p_entry: {
              role: "ia",
              author: "Asistente Sekunet",
              time: isNaN(clientTimeMs) ? new Date().toISOString() : new Date(clientTimeMs + 1).toISOString(),
              content: WELCOME_MSG,
              fromMe: true,
              ...(welcomeSent.messageId ? { messageId: welcomeSent.messageId } : {}),
            },
            p_col: "histtecnico",
            p_preview: WELCOME_MSG.slice(0, 200),
          });
          console.log(`[evo-webhook] Modo No Atendido — caso ${claimed.caseId} creado como escalado, bienvenida enviada`);
          if (needsOptimizer && claimed?.caseId) {
            await triggerSidecarOptimizer({
              encUrl: optimizerEncUrl,
              mediaKey: optimizerMediaKey,
              videoBase64: optimizerBase64,
              mediaType: mediaType || "video",
              fileName,
              caseId: String(claimed.caseId),
              messageId: keyId,
            });
          }
          await broadcastCaseEvent({
            eventType: "INSERT",
            action: "insert",
            caseId: String(claimed.caseId),
            new: { id: claimed.caseId, canal: "whatsapp", created_at: new Date().toISOString(), unread_count: 1, ...unattPayload },
          });
          return NextResponse.json({ ok: true, unattended: true });
        }

        // Respaldo: función SQL no instalada.
        const welcomeSent = await sendWhatsAppText(phone || jid || "", WELCOME_MSG, evoCfg, 500);
        const clientTimeMs = new Date(msgTime).getTime();
        const welcomeEntry = {
          role: "ia",
          author: "Asistente Sekunet",
          time: isNaN(clientTimeMs) ? new Date().toISOString() : new Date(clientTimeMs + 1).toISOString(),
          content: WELCOME_MSG,
          fromMe: true,
          ...(welcomeSent.messageId ? { messageId: welcomeSent.messageId } : {}),
        };
        const { data: newCase } = await supabase.from("sek_cases").insert({
          canal: "whatsapp",
          ...unattPayload,
          histtecnico: [welcomeEntry],
        }).select("id").single();

        console.log(`[evo-webhook] Modo No Atendido — caso ${newCase?.id} creado como escalado (respaldo)`);
        if (needsOptimizer && newCase?.id) {
          await triggerSidecarOptimizer({
            encUrl: optimizerEncUrl,
            mediaKey: optimizerMediaKey,
            videoBase64: optimizerBase64,
            mediaType: mediaType || "video",
            fileName,
            caseId: String(newCase.id),
            messageId: keyId,
          });
        }
        if (newCase?.id) {
          await broadcastCaseEvent({
            eventType: "INSERT",
            action: "insert",
            caseId: String(newCase.id),
            new: { id: newCase.id, canal: "whatsapp", created_at: new Date().toISOString(), unread_count: 1, ...unattPayload },
          });
        }
        return NextResponse.json({ ok: true, unattended: true });
      }

      const iaPayload = {
        estado: "ia_atendiendo",
        prioridad: "media",
        customer_phone: contactPhone,
        cliente: clienteData,
        histcliente: [entry],
        histtecnico: [],
        title: pushName ? `WhatsApp — ${pushName}` : (knownClient.nombre ? `WhatsApp — ${knownClient.nombre}` : `WhatsApp — ${contactPhone}`),
        last_message_at: msgTime,
        last_message_preview: previewText.slice(0, 200),
      };

      let nuevoCaseId: string | null = null;
      let seCreo = true;
      const claimed = await claimWaCase(supabase, contactPhone, iaPayload);
      if (claimed) {
        nuevoCaseId = claimed.caseId;
        seCreo = claimed.created;
        if (!seCreo) {
          // Ganó otra invocación: agregar el mensaje al caso existente. No se
          // vuelve a disparar la IA; la invocación que creó el caso ya lo hizo.
          await supabase.rpc("sek_append_hist", {
            p_case_id: nuevoCaseId,
            p_entry: entry,
            p_col: "histcliente",
            p_preview: previewText.slice(0, 200),
            p_customer_phone: phone || jid,
          });
          await broadcastCaseEvent({
            eventType: "UPDATE",
            action: "deltaEntry",
            caseId: String(nuevoCaseId),
            new: {
              id: nuevoCaseId,
              last_message_at: msgTime,
              last_message_preview: previewText.slice(0, 200),
              customer_phone: phone || jid,
            },
            old: { estado: "ia_atendiendo" },
            delta: { col: "histcliente", entry },
          });
          console.log(`[evo-webhook] Mensaje agregado al caso existente ${nuevoCaseId}, sin disparar IA de nuevo`);
        }
      } else {
        const { data: newCase } = await supabase.from("sek_cases").insert({
          canal: "whatsapp",
          ...iaPayload,
        }).select("id").single();
        nuevoCaseId = newCase?.id ? String(newCase.id) : null;
      }

      if (needsOptimizer && nuevoCaseId) {
        await triggerSidecarOptimizer({
          encUrl: optimizerEncUrl,
          mediaKey: optimizerMediaKey,
          videoBase64: optimizerBase64,
          mediaType: mediaType || "video",
          fileName,
          caseId: String(nuevoCaseId),
          messageId: keyId,
        });
        if (!seCreo) {
          await broadcastCaseEvent({
            eventType: "UPDATE",
            action: "refresh_history",
            caseId: String(nuevoCaseId),
          });
        }
      }

      if (nuevoCaseId && seCreo) {
        await broadcastCaseEvent({
          eventType: "INSERT",
          action: "insert",
          caseId: String(nuevoCaseId),
          new: { id: nuevoCaseId, canal: "whatsapp", created_at: new Date().toISOString(), unread_count: 1, ...iaPayload },
        });
      }

      if (hasKnownData) {
        console.log(`[evo-webhook] Caso ${nuevoCaseId} creado con perfil de contacto: nombre=${knownClient.nombre || "N/A"}, correo=${knownClient.correo || "N/A"}, cuenta=${knownClient.cuenta || "N/A"}`);
      }

      // Disparar ia-agent para nuevo caso entrante
      const SUPABASE_URL2 = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
      const SERVICE_KEY2 = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
      console.log(`[evo-webhook] Env vars check: SUPABASE_URL=${SUPABASE_URL2 ? "present" : "missing"}, SERVICE_KEY=${SERVICE_KEY2 ? "present" : "missing"}, caseId=${nuevoCaseId}`);
      if (SUPABASE_URL2 && SERVICE_KEY2 && nuevoCaseId && seCreo) {
        console.log(`[evo-webhook] Invocando seka-whatsapp para NUEVO caso ${nuevoCaseId}`);
        try {
          const iaRes = await fetch(`${SUPABASE_URL2}/functions/v1/seka-whatsapp`, {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${SERVICE_KEY2}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ case_id: nuevoCaseId, force_estado: "ia_atendiendo" }),
          });
          console.log(`[evo-webhook] seka-whatsapp status (nuevo caso):`, iaRes.status);
          const iaData = await iaRes.json().catch((e) => {
            console.error(`[evo-webhook] Error parseando respuesta JSON (nuevo caso):`, e);
            return {};
          });
          console.log(`[evo-webhook] seka-whatsapp reply (nuevo caso):`, iaData.reply ? (Array.isArray(iaData.reply) ? `${iaData.reply.length} mensajes` : "1 mensaje") : "ausente", "error:", iaData.error || "ninguno");
          if (iaData.reply) {
            await sendWhatsAppMessages(phone || jid || "", iaData.reply, evoCfg, flowSettings);
          } else {
            console.warn(`[evo-webhook] seka-whatsapp no devolvió reply para nuevo caso ${nuevoCaseId}:`, iaData);
          }
          if (iaRes.ok && !iaData.skipped) {
            await broadcastCaseEvent({
              eventType: "UPDATE",
              action: "refresh_history",
              caseId: String(nuevoCaseId),
            });
          }
        } catch (err: any) {
          console.error(`[evo-webhook] Error invocando seka-whatsapp para nuevo caso ${nuevoCaseId}:`, err?.message || err);
        }
      }
    }
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || "error" }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ ok: true });
}
