const dns = require("dns");
if (dns && dns.setDefaultResultOrder) {
  try {
    dns.setDefaultResultOrder("ipv4first");
  } catch {}
}
const { createClient } = require("@supabase/supabase-js");
const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.join(__dirname, "..", ".env.local") });

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

let EVO_URL = (process.env.EVOLUTION_API_URL || "").includes("onrender.com")
  ? "http://129.146.7.74"
  : (process.env.EVOLUTION_API_URL || "http://129.146.7.74");
let EVO_KEY = process.env.EVOLUTION_API_KEY || "";
let EVO_INSTANCE = process.env.EVOLUTION_INSTANCE || "";

async function sendWhatsApp(phone, text) {
  if (!EVO_URL || EVO_URL.includes("onrender.com") || !EVO_KEY || !EVO_INSTANCE || !phone) return null;
  let to = String(phone).trim();
  if (!to.includes("@")) to = `${to.replace(/[^0-9]/g, "")}@s.whatsapp.net`;
  const endpoint = `${EVO_URL.replace(/\/$/, "")}/message/sendText/${encodeURIComponent(EVO_INSTANCE)}`;
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: EVO_KEY },
      body: JSON.stringify({ number: to, text }),
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      return data?.key?.id || "sent";
    }
  } catch (e) {
    console.error("[auto-close] Error enviando WhatsApp:", e.message);
  }
  return null;
}

async function broadcastCaseEvent(payload) {
  const baseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!baseUrl || !key) return;
  try {
    await fetch(`${baseUrl}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: [{ topic: "sek_cases_live", event: "case_event", payload: { ts: Date.now(), ...payload } }],
      }),
      signal: AbortSignal.timeout(2500),
    });
  } catch (e) {
    console.warn("[auto-close] Broadcast warning:", e?.message || e);
  }
}

const SETTINGS_TTL_MS = 60_000;
const PRE_WARNING_LEAD_MS = 2 * 60 * 1000;
const DEFAULT_PRE_WARNING_MESSAGE =
  "Estimado cliente, si no recibimos respuesta de su parte durante los próximos 2 minutos, daremos por finalizada esta conversación.\n\nRecuerde que puede contactarnos nuevamente cuando lo necesite. Con gusto le atenderemos.";
let settingsCache = null;
let offlineUntilMs = 0;
let offlineBackoffMs = 15_000;
let lastOfflineLogAt = 0;
const evalSkipCache = new Map();

function recordOffline(label, errMsg) {
  const now = Date.now();
  offlineUntilMs = now + offlineBackoffMs;
  if (now - lastOfflineLogAt > 300_000) {
    lastOfflineLogAt = now;
    console.warn(`[auto-close] ${label} offline (${errMsg || "network"}), reintento con backoff (${Math.round(offlineBackoffMs / 1000)}s).`);
  }
  offlineBackoffMs = Math.min(offlineBackoffMs * 2, 180_000);
}

function resetOffline() {
  offlineUntilMs = 0;
  offlineBackoffMs = 15_000;
}

async function getAutoCloseSettings() {
  if (settingsCache && Date.now() - settingsCache.ts < SETTINGS_TTL_MS) {
    return settingsCache;
  }

  const { data: settingsRows, error } = await supabase
    .from("sek_app_settings")
    .select("key, value")
    .in("key", ["auto_close_config", "daily_close_config", "evolution_api_config"]);

  if (error) {
    throw new Error(error.message || "Error consultando settings");
  }

  const config = {
    enabled: false,
    inactivity_minutes: 20,
    close_message: "Al no haber recibido respuesta, procederemos a cerrar esta conversación. Si necesita asistencia adicional, puede contactarnos nuevamente y con gusto le atenderemos. ¡Que tenga un excelente día!",
    pre_warning_enabled: true,
    pre_warning_message: DEFAULT_PRE_WARNING_MESSAGE,
  };

  const dailyClose = {
    enabled: false,
    close_time: "17:15",
    message: "Estimado cliente, nuestra jornada de atención ha finalizado por hoy. Procedemos al cierre de esta sesión."
  };

  if (settingsRows && settingsRows.length > 0) {
    for (const row of settingsRows) {
      if (!row.value) continue;
      try {
        const parsed = typeof row.value === "string" ? JSON.parse(row.value) : row.value;
        if (row.key === "auto_close_config" && parsed) {
          config.enabled = parsed.local_enabled !== undefined ? Boolean(parsed.local_enabled) : Boolean(parsed.enabled);
          config.inactivity_minutes = Number(parsed.inactivity_minutes) || 20;
          config.close_message = parsed.close_message || config.close_message;
          config.pre_warning_enabled =
            parsed.pre_warning_enabled !== undefined ? Boolean(parsed.pre_warning_enabled) : true;
          config.pre_warning_message =
            typeof parsed.pre_warning_message === "string" && parsed.pre_warning_message.trim()
              ? parsed.pre_warning_message.trim()
              : DEFAULT_PRE_WARNING_MESSAGE;
        } else if (row.key === "daily_close_config" && parsed) {
          dailyClose.enabled = parsed.local_enabled !== undefined ? Boolean(parsed.local_enabled) : Boolean(parsed.enabled);
          dailyClose.close_time = parsed.close_time || "17:15";
          dailyClose.message = parsed.message || dailyClose.message;
        } else if (row.key === "evolution_api_config" && parsed) {
          if (parsed.url && !String(parsed.url).includes("onrender.com")) EVO_URL = String(parsed.url).trim();
          if (parsed.apiKey) EVO_KEY = String(parsed.apiKey).trim();
          if (parsed.instance) EVO_INSTANCE = String(parsed.instance).trim();
        }
      } catch {}
    }
  }

  settingsCache = { config, dailyClose, ts: Date.now() };
  return settingsCache;
}

async function runAutoClose() {
  if (Date.now() < offlineUntilMs) return;

  try {
    // 1. Leer configuración oficial desde sek_app_settings (cacheada 3 min para minimizar egresos)
    const { config, dailyClose } = await getAutoCloseSettings();
    resetOffline();

    // Si ambas funciones están desactivadas en el panel de gestión, no hacer nada
    if (!config.enabled && !dailyClose.enabled) return;

    const nowObj = new Date();

    // Evaluar horario de oficina en Costa Rica (UTC-6)
    // El cierre de fin de jornada solo aplica a partir de la hora de corte (ej. 17:15) o para casos rezagados de días anteriores.
    // NUNCA debe cerrar casos nuevos entrantes antes de las 07:30 a. m. con mensaje de fin de jornada.
    const crDateParts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Costa_Rica",
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "numeric",
      minute: "numeric",
      hour12: false,
    }).formatToParts(nowObj);

    const getPart = (type) => crDateParts.find(p => p.type === type)?.value || "";
    const crWeekday = getPart("weekday"); // "Mon", "Tue", ..., "Sat", "Sun"
    const crTodayDateStr = `${getPart("year")}-${getPart("month")}-${getPart("day")}`;
    const crHour = Number(getPart("hour")) || 0;
    const crMinute = Number(getPart("minute")) || 0;
    const currentCrMin = crHour * 60 + crMinute;

    const isWeekend = crWeekday === "Sat" || crWeekday === "Sun";
    const [dcH, dcM] = (dailyClose.close_time || "17:15").split(":").map(Number);
    const dcMin = (dcH || 17) * 60 + (dcM || 15);

    // Fin de jornada del día actual: únicamente cuando ya llegó/pasó la hora de corte (17:15) en día entre semana
    const isAfterDailyCutoff = !isWeekend && currentCrMin >= dcMin;

    // 2. Primero consultar ÚNICAMENTE metadatos escalares (sin histcliente/histtecnico)
    const { data: casos, error } = await supabase
      .from("sek_cases")
      .select("id, canal, estado, created_at, last_message_at, accepted_at, updated_at, assigned_to, customer_phone, cliente, auto_close_paused, tags")
      .in("estado", ["abierto", "ia_atendiendo"])
      .neq("canal", "simulator")
      .neq("es_test", true)
      .limit(50);

    if (error) {
      recordOffline("Consulta sek_cases", error.message);
      return;
    }
    resetOffline();
    if (!casos || casos.length === 0) return;

    const now = Date.now();
    const thresholdMs = config.inactivity_minutes * 60 * 1000;
    const earlyThresholdMs =
      config.pre_warning_enabled && thresholdMs > PRE_WARNING_LEAD_MS
        ? thresholdMs - PRE_WARNING_LEAD_MS
        : thresholdMs;

    // Filtrar qué casos realmente requieren descargar histcliente/histtecnico
    const prepared = [];
    const candidateIds = [];

    for (const caso of casos) {
      const clienteObj = typeof caso.cliente === "object" ? caso.cliente : {};
      const realPhone = clienteObj?.telefono_real || clienteObj?.telefono || caso.customer_phone || "";
      const tags = Array.isArray(caso.tags) ? caso.tags : [];
      const isReopen = tags.some(t => String(t).toLowerCase() === "re-open");
      const isSaliente = tags.some(t => String(t).toLowerCase() === "saliente");

      const lastMsgDate = new Date(caso.last_message_at || caso.created_at);
      const caseDateParts = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Costa_Rica",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(lastMsgDate);
      const getCasePart = (type) => caseDateParts.find(p => p.type === type)?.value || "";
      const caseDayDateStr = `${getCasePart("year")}-${getCasePart("month")}-${getCasePart("day")}`;
      const isFromPreviousDay = caseDayDateStr < crTodayDateStr;
      const shouldCloseByDayEnd = dailyClose.enabled && (isAfterDailyCutoff || isFromPreviousDay);

      if (!shouldCloseByDayEnd) {
        if (caso.auto_close_paused || isSaliente || !config.enabled) continue;

        // Optimización egress: si last_message_at reciente ni siquiera se acerca al umbral de aviso/cierre, omitir descarga de historial
        // Si lo último guardado fue el propio pre-aviso, medir contra pre_close_warning_ref_ms para no retrasar el cierre final
        const lmMs = caso.last_message_at ? new Date(caso.last_message_at).getTime() : 0;
        const accMs = caso.accepted_at ? new Date(caso.accepted_at).getTime() : 0;
        const warnAtMs = clienteObj?.pre_close_warning_at ? new Date(clienteObj.pre_close_warning_at).getTime() : 0;
        const warnRefMs = Number(clienteObj?.pre_close_warning_ref_ms || 0);
        const hasActivityAfterWarn = warnAtMs > 0 && lmMs > warnAtMs + 5000;
        const effectiveLmMs = warnAtMs > 0 && !hasActivityAfterWarn && warnRefMs > 0 ? warnRefMs : lmMs;
        const recentActivityMs = Math.max(isNaN(effectiveLmMs) ? 0 : effectiveLmMs, isNaN(accMs) ? 0 : accMs);
        if (recentActivityMs > 0 && (now - recentActivityMs) < Math.max(0, earlyThresholdMs - 45_000)) {
          continue;
        }

        // Si el estado y updated_at no han cambiado desde que verificamos que el cliente está esperando al agente, omitir
        const skipKey = `${caso.updated_at || ""}|${caso.last_message_at || ""}|${caso.estado}|${thresholdMs}|${config.pre_warning_enabled}|${isReopen}`;
        const cachedSkip = evalSkipCache.get(String(caso.id));
        if (cachedSkip && cachedSkip.key === skipKey && (now - cachedSkip.ts) < 15 * 60 * 1000) {
          continue;
        }
      }

      prepared.push({
        caso,
        realPhone,
        isReopen,
        isSaliente,
        getCasePart,
        isFromPreviousDay,
        shouldCloseByDayEnd,
      });
      candidateIds.push(caso.id);
    }

    if (candidateIds.length === 0) return;

    // 3. Descargar histcliente y histtecnico SOLO para los casos candidatos filtrados
    const histMap = new Map();
    const { data: histRows, error: histErr } = await supabase
      .from("sek_cases")
      .select("id, histcliente, histtecnico")
      .in("id", candidateIds.slice(0, 30));

    if (histErr) {
      recordOffline("Consulta historiales", histErr.message);
      return;
    }
    for (const hr of histRows || []) {
      histMap.set(String(hr.id), hr);
    }

    // Limpiar entradas antiguas del caché en memoria
    if (evalSkipCache.size > 200) {
      for (const [k, v] of evalSkipCache) {
        if (now - v.ts > 30 * 60 * 1000) evalSkipCache.delete(k);
      }
    }

    for (const item of prepared) {
      const histRow = histMap.get(String(item.caso.id));
      if (!histRow) continue;
      const caso = { ...item.caso, histcliente: histRow.histcliente, histtecnico: histRow.histtecnico };
      const canalLower = String(caso.canal || "").toLowerCase().trim();
      const { realPhone, isReopen, isSaliente, getCasePart, isFromPreviousDay, shouldCloseByDayEnd } = item;

      // 1. CIERRE POR FIN DE JORNADA (Solo al llegar a la hora de corte 17:15 o para casos rezagados de días anteriores)
      if (shouldCloseByDayEnd) {
        let effectiveClosedAt = new Date().toISOString();
        if (isFromPreviousDay) {
          // Imputar el cierre a la hora de corte de la jornada real del caso para no penalizar métricas ni SLAs con horas inhábiles/fines de semana
          const [cH, cM] = (dailyClose.close_time || "17:15").split(":").map(Number);
          const targetUtcMs = Date.UTC(
            Number(getCasePart("year")),
            Number(getCasePart("month")) - 1,
            Number(getCasePart("day")),
            (cH || 17) + 6,
            (cM || 15),
            0
          );
          effectiveClosedAt = new Date(targetUtcMs).toISOString();
        }

        const msg = dailyClose.message;
        const entry = { role: "tecnico", content: msg, time: effectiveClosedAt, author: "Soporte Sekunet" };
        const newHist = [...(caso.histtecnico || []), entry];
        const { data: updated } = await supabase
          .from("sek_cases")
          .update({
            estado: "cerrado",
            closed_at: effectiveClosedAt,
            histtecnico: newHist,
            last_message_at: effectiveClosedAt,
            last_message_preview: msg.slice(0, 200)
          })
          .eq("id", caso.id)
          .eq("estado", caso.estado)
          .select("id");

        if (updated && updated.length > 0) {
          evalSkipCache.delete(String(caso.id));
          const reason = isFromPreviousDay ? "día anterior rezagado" : `fin de jornada (${dailyClose.close_time})`;
          console.log(`[auto-close] Caso ${caso.id} cerrado automáticamente por ${reason}.`);
          await broadcastCaseEvent({
            eventType: "UPDATE",
            action: "deltaEntry",
            caseId: String(caso.id),
            new: {
              id: caso.id,
              estado: "cerrado",
              closed_at: effectiveClosedAt,
              last_message_at: effectiveClosedAt,
              last_message_preview: msg.slice(0, 200),
              updated_at: effectiveClosedAt,
            },
            old: { estado: caso.estado },
            delta: { col: "histtecnico", entry },
          });
          // Solo enviar mensaje de fin de jornada por WhatsApp cuando se cierra en la ventana real de fin de jornada del mismo día,
          // nunca en la mañana siguiente por un caso rezagado del día anterior.
          if (!isFromPreviousDay && isAfterDailyCutoff && canalLower === "whatsapp" && realPhone) {
            await sendWhatsApp(realPhone, msg);
          }
          fetch(`http://localhost:3100/api/cases/${caso.id}/auto-extract`, { method: "POST" })
            .catch(err => console.warn(`[auto-close] Auto-extract error en ${caso.id}:`, err?.message));
        }
        continue;
      }

      // 2. PROTECCIÓN DURANTE JORNADA LABORAL
      if (caso.auto_close_paused) continue;
      if (isSaliente) continue;

      // 3. CIERRE POR INACTIVIDAD Y AVISO PREVIO (2 MIN ANTES) SEGÚN TIEMPO CONFIGURADO EN EL PANEL
      if (!config.enabled) continue;

      const skipKey = `${caso.updated_at || ""}|${caso.last_message_at || ""}|${caso.estado}|${thresholdMs}|${config.pre_warning_enabled}|${isReopen}`;

      const clientMsgs = (caso.histcliente || []).filter(m => m?.time && m?.role === "user");
      const agentMsgs = (caso.histtecnico || []).filter(m => m?.time && m?.role !== "nota");

      // Si el agente nunca respondió, no cerrar por inactividad de cliente
      if (agentMsgs.length === 0) {
        evalSkipCache.set(String(caso.id), { key: skipKey, ts: now });
        continue;
      }

      // Unir y ordenar todos los mensajes conversacionales con el mismo criterio cronológico del chat (time + seq)
      const allMsgs = [
        ...clientMsgs.map(m => ({ ...m, isClient: true })),
        ...agentMsgs.map(m => ({ ...m, isClient: false }))
      ];

      allMsgs.sort((a, b) => {
        const ta = new Date(a.time).getTime();
        const tb = new Date(b.time).getTime();
        const va = isNaN(ta) ? 0 : ta;
        const vb = isNaN(tb) ? 0 : tb;
        const sa = typeof a.seq === "number" ? a.seq : undefined;
        const sb = typeof b.seq === "number" ? b.seq : undefined;
        if (sa !== undefined && sb !== undefined && Math.abs(va - vb) < 120000) {
          return sa - sb;
        }
        return va - vb;
      });

      const lastMsg = allMsgs[allMsgs.length - 1];
      if (!lastMsg || lastMsg.isClient) {
        evalSkipCache.set(String(caso.id), { key: skipKey, ts: now });
        continue;
      }

      // Debe haber al menos una respuesta del agente humano (no solo IA de bienvenida ni aviso previo)
      const hasHumanAgent = agentMsgs.some(
        m => m.role === "tecnico" && m.author !== "Soporte Sekunet" && !m.is_pre_close_warning
      );
      if (!hasHumanAgent && caso.estado !== "ia_atendiendo") {
        evalSkipCache.set(String(caso.id), { key: skipKey, ts: now });
        continue;
      }

      // Calcular tiempo desde el último mensaje REAL del agente (ignorando avisos previos automáticos)
      const nonWarningMsgs = allMsgs.filter(m => !m.is_pre_close_warning);
      const lastRealMsg = nonWarningMsgs[nonWarningMsgs.length - 1];
      if (!lastRealMsg || lastRealMsg.isClient) {
        evalSkipCache.set(String(caso.id), { key: skipKey, ts: now });
        continue;
      }

      const lastRealAgentTime = new Date(lastRealMsg.time).getTime();
      const acceptedAtMs = caso.accepted_at ? new Date(caso.accepted_at).getTime() : 0;
      const effectiveLastTime = Math.max(
        isNaN(lastRealAgentTime) ? 0 : lastRealAgentTime,
        isNaN(acceptedAtMs) ? 0 : acceptedAtMs
      );
      if (effectiveLastTime <= 0) continue;

      const elapsed = now - effectiveLastTime;
      const activeThresholdMs = isReopen ? Math.max(thresholdMs * 2, 60 * 60 * 1000) : thresholdMs;
      const activeWarningThresholdMs =
        config.pre_warning_enabled && activeThresholdMs > PRE_WARNING_LEAD_MS
          ? activeThresholdMs - PRE_WARNING_LEAD_MS
          : null;

      const warningSentInCurrentTurn = allMsgs.some((m) => {
        if (!m.is_pre_close_warning) return false;
        const t = new Date(m.time).getTime();
        return !isNaN(t) && t >= lastRealAgentTime;
      });

      // 3A. AVISO AUTOMÁTICO 2 MINUTOS ANTES DEL AUTO-CIERRE (sin reiniciar el reloj)
      if (
        activeWarningThresholdMs !== null &&
        elapsed >= activeWarningThresholdMs &&
        elapsed < activeThresholdMs &&
        !warningSentInCurrentTurn
      ) {
        const warnIso = new Date().toISOString();
        const warnMsg = config.pre_warning_message;
        const warnEntry = {
          role: "tecnico",
          content: warnMsg,
          time: warnIso,
          author: "Soporte Sekunet",
          is_pre_close_warning: true,
        };
        const newHist = [...(caso.histtecnico || []), warnEntry];
        const nextCliente = {
          ...(typeof caso.cliente === "object" && caso.cliente ? caso.cliente : {}),
          pre_close_warning_at: warnIso,
          pre_close_warning_ref_ms: effectiveLastTime,
        };

        const { data: warned } = await supabase
          .from("sek_cases")
          .update({
            histtecnico: newHist,
            cliente: nextCliente,
            last_message_at: warnIso,
            last_message_preview: warnMsg.slice(0, 200),
          })
          .eq("id", caso.id)
          .eq("estado", caso.estado)
          .select("id");

        if (warned && warned.length > 0) {
          evalSkipCache.delete(String(caso.id));
          console.log(`[auto-close] Aviso previo (2m antes) enviado al caso ${caso.id} (${Math.round(elapsed / 60000)}/${Math.round(activeThresholdMs / 60000)} min).`);
          await broadcastCaseEvent({
            eventType: "UPDATE",
            action: "deltaEntry",
            caseId: String(caso.id),
            new: {
              id: caso.id,
              cliente: nextCliente,
              last_message_at: warnIso,
              last_message_preview: warnMsg.slice(0, 200),
              updated_at: warnIso,
            },
            delta: { col: "histtecnico", entry: warnEntry },
          });
          if (canalLower === "whatsapp" && realPhone) {
            await sendWhatsApp(realPhone, warnMsg);
          }
        }
        continue;
      }

      // 3B. EJECUCIÓN DE AUTO-CIERRE AL CUMPLIRSE EL PLAZO COMPLETO
      if (elapsed < activeThresholdMs) continue;

      const msg = config.close_message;
      const closeIso = new Date().toISOString();
      const entry = { role: "tecnico", content: msg, time: closeIso, author: "Soporte Sekunet" };
      const newHist = [...(caso.histtecnico || []), entry];

      const { data: updated } = await supabase
        .from("sek_cases")
        .update({
          estado: "cerrado",
          closed_at: closeIso,
          histtecnico: newHist,
          last_message_at: closeIso,
          last_message_preview: msg.slice(0, 200),
        })
        .eq("id", caso.id)
        .eq("estado", caso.estado)
        .select("id");

      if (updated && updated.length > 0) {
        evalSkipCache.delete(String(caso.id));
        const labelTipo = isReopen ? "Caso reabierto" : "Caso";
        console.log(`[auto-close] ${labelTipo} ${caso.id} cerrado por inactividad (${Math.round(elapsed / 60000)} min >= ${Math.round(activeThresholdMs / 60000)} min). Mensaje de cierre enviado.`);
        await broadcastCaseEvent({
          eventType: "UPDATE",
          action: "deltaEntry",
          caseId: String(caso.id),
          new: {
            id: caso.id,
            estado: "cerrado",
            closed_at: entry.time,
            last_message_at: entry.time,
            last_message_preview: msg.slice(0, 200),
            updated_at: entry.time,
          },
          old: { estado: caso.estado },
          delta: { col: "histtecnico", entry },
        });
        if (canalLower === "whatsapp" && realPhone) {
          await sendWhatsApp(realPhone, msg);
        }
        fetch(`http://localhost:3100/api/cases/${caso.id}/auto-extract`, { method: "POST" })
          .catch(err => console.warn(`[auto-close] Auto-extract error en ${caso.id}:`, err?.message));
      }
    }
  } catch (err) {
    recordOffline("Ciclo general", err?.message);
  }
}

module.exports = { runAutoClose };
