import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { analyzeMedia, transcribeAudio } from "@/lib/ai/vision";
import { runTechAgent } from "@/lib/ai/tech-agent-loop";
import {
  getTechMemories,
  addTechMemory,
  deleteTechMemory,
  detectMemorySaveIntent,
  getTechPersonality,
  saveTechPersonality,
  getTechThread,
  saveTechThread,
  clearTechThread,
  executeTechCaseAction,
  type TechAppliedAction,
  type TechResource,
} from "@/lib/tech-assistant-agent";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface TechMessage {
  role: "user" | "assistant";
  content: string;
  time: string;
  mediaUrl?: string;
  mediaType?: string;
  fileName?: string;
  resources?: TechResource[];
}

const SYSTEM_CLOSURE_NOISE_RE =
  /cerrad[oa]\s+por\s+falta\s+de\s+respuesta|procedemos\s+a\s+cerrar\s+este\s+caso|calificar[ií]a\s+la\s+atenci[oó]n|encuesta\s+de\s+satisfacci[oó]n|conversaci[oó]n\s+ha\s+sido\s+cerrada/i;
const BOGUS_VISION_RE =
  /\b(?:zapatilla\s+deportiva|zapatillas?\b|zapatos?\b|calzado|tenis\b|prenda\s+de\s+vestir)\b|no\s+parece\s+ser\s+un\s+equipo\s+de\s+seguridad/i;

async function authenticateTechUser() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) {
    return { error: NextResponse.json({ error: "No autenticado" }, { status: 401 }) };
  }
  const { data: agent } = await supabase
    .from("sek_agent_config")
    .select("email")
    .ilike("email", user.email)
    .maybeSingle();
  if (!agent) {
    return { error: NextResponse.json({ error: "Acceso denegado" }, { status: 403 }) };
  }
  const serviceClient = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
  return { user, serviceClient };
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateTechUser();
    if ("error" in auth) return auth.error;
    const { user, serviceClient } = auth;

    const caseIdParam = new URL(req.url).searchParams.get("case_id") || "general";
    const [thread, memories, personality] = await Promise.all([
      getTechThread(serviceClient, user.email!, caseIdParam),
      getTechMemories(serviceClient),
      getTechPersonality(serviceClient),
    ]);

    return NextResponse.json({ ok: true, thread, memories, personality });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Error inesperado" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await authenticateTechUser();
    if ("error" in auth) return auth.error;
    const { user, serviceClient } = auth;

    const body = await req.json();
    if (body.kind === "memory_add") {
      return NextResponse.json(
        await addTechMemory(serviceClient, {
          text: body.text,
          category: body.category,
          author: user.email!,
        })
      );
    }
    if (body.kind === "memory_delete") {
      return NextResponse.json(await deleteTechMemory(serviceClient, String(body.id || "")));
    }
    if (body.kind === "personality") {
      return NextResponse.json(
        await saveTechPersonality(serviceClient, {
          customInstructions: body.customInstructions,
          tone: body.tone,
          updatedBy: user.email!,
        })
      );
    }
    return NextResponse.json({ error: "Operación no soportada" }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Error inesperado" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await authenticateTechUser();
    if ("error" in auth) return auth.error;
    const { user, serviceClient } = auth;

    const caseIdParam = new URL(req.url).searchParams.get("case_id") || undefined;
    await clearTechThread(serviceClient, user.email!, caseIdParam);
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Error inesperado" }, { status: 500 });
  }
}

async function resolveTargetCase(serviceClient: any, rawCaseId?: string | null): Promise<any | null> {
  if (!rawCaseId) return null;
  let cleanId = String(rawCaseId).trim();
  while (cleanId.startsWith("case:")) {
    cleanId = cleanId.substring(5).trim();
  }
  if (!cleanId || cleanId === "general") return null;

  const selectCols =
    "id, estado, created_at, canal, customer_phone, cliente, histcliente, histtecnico, title, marca, modelo, problema, resolucion";

  const isPhoneTarget = cleanId.startsWith("tel:") || /^\+?\d{8,15}$/.test(cleanId);
  if (isPhoneTarget) {
    const phone = cleanId.startsWith("tel:") ? cleanId.substring(4).trim() : cleanId;
    const { data: casesForPhone } = await serviceClient
      .from("sek_cases")
      .select(selectCols)
      .ilike("customer_phone", `%${phone}%`)
      .order("created_at", { ascending: false })
      .limit(10);

    if (!Array.isArray(casesForPhone) || casesForPhone.length === 0) return null;
    const openCase = casesForPhone.find((c) =>
      ["abierto", "escalado", "ia_atendiendo", "calificacion_pendiente"].includes(String(c.estado || "").toLowerCase())
    );
    if (openCase) return openCase;
    return (
      casesForPhone.find((c) => {
        const hc = Array.isArray(c.histcliente) ? c.histcliente : [];
        const ht = Array.isArray(c.histtecnico) ? c.histtecnico : [];
        return hc.some((m: any) => m.mediaUrl) || ht.some((m: any) => m.mediaUrl) || hc.length > 1;
      }) || casesForPhone[0]
    );
  }

  const { data: caseData } = await serviceClient
    .from("sek_cases")
    .select(selectCols)
    .eq("id", cleanId)
    .maybeSingle();

  if (!caseData) return null;

  const currentEstado = String(caseData.estado || "").toLowerCase();
  const isCurrentClosed = currentEstado === "cerrado" || currentEstado === "resuelto";
  const histLen =
    (Array.isArray(caseData.histcliente) ? caseData.histcliente.length : 0) +
    (Array.isArray(caseData.histtecnico) ? caseData.histtecnico.length : 0);

  if ((isCurrentClosed || histLen <= 2) && caseData.customer_phone) {
    const cleanPhone = String(caseData.customer_phone).replace(/[^0-9]/g, "");
    if (cleanPhone.length >= 8) {
      const { data: siblingCases } = await serviceClient
        .from("sek_cases")
        .select(selectCols)
        .ilike("customer_phone", `%${cleanPhone}%`)
        .order("created_at", { ascending: false })
        .limit(10);

      if (Array.isArray(siblingCases) && siblingCases.length > 0) {
        const openSibling = siblingCases.find((c) =>
          ["abierto", "escalado", "ia_atendiendo", "calificacion_pendiente"].includes(String(c.estado || "").toLowerCase())
        );
        if (openSibling) return openSibling;
        if (histLen <= 2) {
          const richer = siblingCases.find((c) => {
            const count =
              (Array.isArray(c.histcliente) ? c.histcliente.length : 0) +
              (Array.isArray(c.histtecnico) ? c.histtecnico.length : 0);
            return count > histLen;
          });
          if (richer) return richer;
        }
      }
    }
  }

  return caseData;
}

async function buildCaseTranscript(serviceClient: any, targetCase: any): Promise<string> {
  const histCliente: any[] = Array.isArray(targetCase.histcliente) ? [...targetCase.histcliente] : [];
  const histTecnico: any[] = Array.isArray(targetCase.histtecnico) ? [...targetCase.histtecnico] : [];
  const allMsgs = [...histCliente, ...histTecnico];
  const attachments = allMsgs.filter((m) => m?.mediaUrl && typeof m.mediaUrl === "string");

  if (attachments.length > 0) {
    let changed = false;
    const contextHint = [
      targetCase.marca,
      targetCase.modelo,
      ...histCliente.map((m) => m.content || m.transcription || ""),
    ]
      .filter(Boolean)
      .join(" ")
      .slice(0, 350);

    const pending = attachments
      .filter(
        (m) =>
          !m.transcription &&
          (!m._visionAnalysis ||
            String(m._visionAnalysis).includes("[ANÁLISIS DE ADJUNTO NO DISPONIBLE") ||
            BOGUS_VISION_RE.test(String(m._visionAnalysis)))
      )
      .slice(-6);

    await Promise.allSettled(
      pending.map(async (att) => {
        const isAudio =
          String(att.mediaType || "").includes("audio") ||
          /\.(ogg|opus|mp3|m4a|wav)$/i.test(String(att.fileName || ""));
        if (isAudio) {
          const trans = await transcribeAudio(att.mediaUrl, att.mediaType);
          if (trans) {
            const analysis = `Transcripción de nota de voz: "${trans}"`;
            const patch = (m: any) =>
              m.mediaUrl === att.mediaUrl ? { ...m, transcription: trans, _visionAnalysis: analysis } : m;
            for (let i = 0; i < histCliente.length; i++) histCliente[i] = patch(histCliente[i]);
            for (let i = 0; i < histTecnico.length; i++) histTecnico[i] = patch(histTecnico[i]);
            changed = true;
          }
        } else {
          const hint = [att.content || "", contextHint].filter(Boolean).join(" — ").slice(0, 400);
          const result = await Promise.race([
            analyzeMedia(att.mediaUrl, att.mediaType, hint, att.fileName || "", 22_000),
            new Promise<null>((r) => setTimeout(() => r(null), 26_000)),
          ]);
          if (result && !BOGUS_VISION_RE.test(result)) {
            const patch = (m: any) => (m.mediaUrl === att.mediaUrl ? { ...m, _visionAnalysis: result } : m);
            for (let i = 0; i < histCliente.length; i++) histCliente[i] = patch(histCliente[i]);
            for (let i = 0; i < histTecnico.length; i++) histTecnico[i] = patch(histTecnico[i]);
            changed = true;
          }
        }
      })
    );

    if (changed && targetCase.id) {
      try {
        await serviceClient
          .from("sek_cases")
          .update({ histcliente: histCliente, histtecnico: histTecnico })
          .eq("id", targetCase.id);
      } catch {
        /* ignore */
      }
    }
  }

  const allEvents = [
    ...histCliente.map((m, idx) => ({
      ...m,
      speaker: "Cliente",
      _ts: m.time ? new Date(m.time).getTime() || 0 : 0,
      _seq: typeof m.seq === "number" ? m.seq : idx,
    })),
    ...histTecnico.map((m, idx) => ({
      ...m,
      speaker: m.role === "ia" ? "Asistente Virtual" : m.author ? `Técnico (${m.author})` : "Técnico",
      _ts: m.time ? new Date(m.time).getTime() || 0 : 0,
      _seq: typeof m.seq === "number" ? m.seq : 10000 + idx,
    })),
  ].sort((a, b) => {
    if (a._ts > 0 && b._ts > 0 && Math.abs(a._ts - b._ts) >= 120_000) return a._ts - b._ts;
    if (typeof a.seq === "number" && typeof b.seq === "number") return a.seq - b.seq;
    if (a._ts !== b._ts) return a._ts - b._ts;
    return a._seq - b._seq;
  });

  const lines: string[] = [];
  for (const m of allEvents) {
    const rawText = String(m.content || m.text || "").trim();
    if (!m.mediaUrl && SYSTEM_CLOSURE_NOISE_RE.test(rawText)) continue;

    let timeStr = "";
    if (m.time) {
      const d = new Date(m.time);
      if (!isNaN(d.getTime())) {
        timeStr = d.toLocaleTimeString("es-CR", { timeZone: "America/Costa_Rica", hour: "2-digit", minute: "2-digit", hour12: true });
      }
    }

    let entry = `[${timeStr}] ${m.speaker}: ${rawText}`.trim();
    if (m.mediaUrl) {
      const kind = m.mediaType?.startsWith("audio/")
        ? "Audio"
        : m.mediaType?.startsWith("image/")
          ? "Imagen"
          : m.mediaType?.startsWith("video/")
            ? "Video"
            : m.fileName || "Archivo";
      entry += `\n   [ADJUNTO: ${kind}]`;
      if (m.transcription) {
        entry += `\n   -> TRANSCRIPCIÓN: "${m.transcription}"`;
      } else if (m._visionAnalysis && !String(m._visionAnalysis).includes("[ANÁLISIS DE ADJUNTO NO DISPONIBLE")) {
        entry += `\n   -> ANÁLISIS ADJUNTO: ${String(m._visionAnalysis).replace(/\*{1,3}/g, "").slice(0, 1200)}`;
      }
    }
    if (entry) lines.push(entry);
  }

  return lines.slice(-36).join("\n\n").slice(-9000);
}

async function extractDirectAttachment(
  mediaUrl: string,
  mediaType?: string,
  fileName?: string,
  userHint?: string
): Promise<string> {
  const lowerName = String(fileName || "").toLowerCase();
  const lowerType = String(mediaType || "").toLowerCase();

  if (lowerType.startsWith("audio/") || /\.(ogg|opus|mp3|m4a|wav)$/i.test(lowerName)) {
    const trans = await transcribeAudio(mediaUrl, mediaType);
    return trans ? `Transcripción del audio adjunto (${fileName || "audio"}): "${trans}"` : "";
  }

  if (lowerType.includes("pdf") || lowerName.endsWith(".pdf")) {
    try {
      const res = await fetch(mediaUrl, { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        // @ts-ignore pdf-parse ships untyped JS
        const pdfMod: any = await import("pdf-parse/lib/pdf-parse.js").catch(() => import("pdf-parse"));
        const pdfParse = pdfMod.default || pdfMod;
        const parsed = await pdfParse(buf);
        const text = String(parsed?.text || "").trim();
        if (text) return `Texto extraído del PDF (${fileName || "documento.pdf"}):\n${text.slice(0, 4000)}`;
      }
    } catch {
      /* fallback a mensaje */
    }
    return "";
  }

  if (lowerName.endsWith(".docx") || lowerType.includes("wordprocessingml")) {
    try {
      const res = await fetch(mediaUrl, { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        const mammoth = await import("mammoth");
        const parsed = await mammoth.extractRawText({ buffer: buf });
        const text = String(parsed?.value || "").trim();
        if (text) return `Texto extraído de Word (${fileName || "documento.docx"}):\n${text.slice(0, 4000)}`;
      }
    } catch {
      /* ignore */
    }
    return "";
  }

  if (lowerType.startsWith("text/") || /\.(txt|csv|log|xml|json)$/i.test(lowerName)) {
    try {
      const res = await fetch(mediaUrl, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const txt = await res.text();
        if (txt.trim()) return `Contenido del archivo (${fileName || "archivo"}):\n${txt.slice(0, 4000)}`;
      }
    } catch {
      /* ignore */
    }
    return "";
  }

  const vision = await Promise.race([
    analyzeMedia(mediaUrl, mediaType, userHint, fileName, 22_000),
    new Promise<null>((r) => setTimeout(() => r(null), 26_000)),
  ]);
  return vision ? vision.replace(/\*{1,3}/g, "") : "";
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { message, case_id, messages: clientMessages, mediaUrl, mediaType, fileName, action, displayMessage, executeAction } = body;

    if (
      !executeAction &&
      (!message || typeof message !== "string" || !message.trim()) &&
      (!mediaUrl || typeof mediaUrl !== "string") &&
      action !== "draft_client_reply" &&
      action !== "find_resources"
    ) {
      return NextResponse.json({ error: "Mensaje o adjunto requerido" }, { status: 400 });
    }

    const auth = await authenticateTechUser();
    if ("error" in auth) return auth.error;
    const { user, serviceClient } = auth;

    if (executeAction && typeof executeAction === "object") {
      const targetId = typeof case_id === "string" ? case_id.replace(/^case:/i, "").trim() : "";
      const applied = await executeTechCaseAction(serviceClient, {
        caseId: targetId,
        agentEmail: user.email!,
        action: executeAction.type,
        noteText: executeAction.noteText,
        marca: executeAction.marca,
        modelo: executeAction.modelo,
      });
      return NextResponse.json({ ok: applied.ok, appliedAction: applied });
    }

    const messages: TechMessage[] = Array.isArray(clientMessages) ? clientMessages : [];
    const targetCase = await resolveTargetCase(serviceClient, case_id);
    const validCaseId: string | null = targetCase?.id || null;

    const [transcript, directAttachmentText, memories, personality] = await Promise.all([
      targetCase ? buildCaseTranscript(serviceClient, targetCase) : Promise.resolve(""),
      mediaUrl ? extractDirectAttachment(mediaUrl, mediaType, fileName, message) : Promise.resolve(""),
      getTechMemories(serviceClient),
      getTechPersonality(serviceClient),
    ]);

    const isDraftAction =
      action === "draft_client_reply" ||
      (typeof message === "string" &&
        message.includes("Instrucciones de atención al cliente") &&
        message.includes("Redacte la respuesta"));
    const isFindResourcesAction = action === "find_resources";
    const resolvedAction = isDraftAction ? "draft_client_reply" : isFindResourcesAction ? "find_resources" : null;

    const displayMsg =
      displayMessage ||
      (isDraftAction
        ? "Redactar propuesta de respuesta para el cliente basada en el caso abierto"
        : isFindResourcesAction
          ? "Buscar tutoriales, manuales, fichas técnicas, videos y foros para este caso"
          : String(message || "").trim());

    const effectivePrompt = isFindResourcesAction
      ? "Busque tutoriales, manuales oficiales, fichas técnicas PDF, videos de YouTube y foros técnicos útiles para este caso abierto."
      : displayMsg;

    const preAppliedActions: TechAppliedAction[] = [];
    let memorySavedInFastPath = false;
    if (!resolvedAction && effectivePrompt) {
      const memToSave = detectMemorySaveIntent(effectivePrompt);
      if (memToSave) {
        const memRes = await addTechMemory(serviceClient, {
          text: memToSave,
          category: "instruccion",
          author: user.email!,
        });
        memorySavedInFastPath = memRes.ok;
        preAppliedActions.push({
          type: "save_memory",
          summary: memRes.ok ? `Memoria guardada: "${memToSave.slice(0, 80)}"` : "Error guardando regla en memoria",
          ok: memRes.ok,
        });
      }
    }

    const clienteObj = typeof targetCase?.cliente === "object" && targetCase?.cliente ? targetCase.cliente : {};
    const clientName = clienteObj?.nombre || targetCase?.title || null;

    const agentResult = await runTechAgent({
      serviceClient,
      agentEmail: user.email!,
      userMessage: effectivePrompt || (mediaUrl ? `Analice el adjunto: ${fileName || mediaType || "archivo"}` : ""),
      action: resolvedAction,
      caseContext: targetCase
        ? {
            caseId: targetCase.id,
            marca: targetCase.marca || undefined,
            modelo: targetCase.modelo || undefined,
            estado: targetCase.estado || undefined,
            customerPhone: targetCase.customer_phone || undefined,
            clientName: clientName || undefined,
            conversationTranscript: transcript,
          }
        : null,
      attachmentAnalysis:
        directAttachmentText ||
        (mediaUrl
          ? `[El técnico adjuntó "${fileName || mediaType || "archivo"}", pero no se pudo extraer su contenido automáticamente.]`
          : null),
      priorMessages: messages.map((m) => ({ role: m.role, content: m.content })),
      memories,
      personality,
      memorySavedInFastPath,
      preAppliedActions,
    });

    const userMsg: TechMessage = {
      role: "user",
      content: displayMsg || (mediaUrl ? `Adjunto: ${fileName || mediaType || "imagen"}` : ""),
      time: new Date().toISOString(),
      mediaUrl: mediaUrl || undefined,
      mediaType: mediaType || undefined,
      fileName: fileName || undefined,
    };

    const assistantMsg: TechMessage = {
      role: "assistant",
      content: agentResult.displayContent,
      time: new Date().toISOString(),
      ...(!isDraftAction && agentResult.resources.length > 0 ? { resources: agentResult.resources } : {}),
    };

    const finalMessages = [...messages, userMsg, assistantMsg];
    await saveTechThread(serviceClient, user.email!, validCaseId || "general", finalMessages).catch(() => {});

    return NextResponse.json({
      ok: true,
      response: agentResult.responseText,
      clientDraft: agentResult.clientDraft,
      messages: finalMessages,
      resources: !isDraftAction ? agentResult.resources : [],
      case_id: validCaseId,
      appliedActions: agentResult.appliedActions,
    });
  } catch (e: any) {
    console.error("[tech-assistant] error general:", e?.message || e);
    return NextResponse.json({ error: e?.message || "Error inesperado" }, { status: 500 });
  }
}
