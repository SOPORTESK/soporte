import { generateToolTurn, type ChatMessage } from "@/lib/ai/config";
import {
  executeAgentTool,
  normalizeUrlKey,
  RunEvidenceCollector,
  TECH_AGENT_TOOLS,
  type ToolExecutionContext,
} from "@/lib/ai/tech-agent-tools";
import type {
  TechAppliedAction,
  TechMemoryEntry,
  TechPersonalityConfig,
  TechResource,
} from "@/lib/tech-assistant-agent";

export interface TechAgentRunInput {
  serviceClient: any;
  agentEmail: string;
  userMessage: string;
  action?: "draft_client_reply" | "find_resources" | null;
  caseContext?: {
    caseId: string;
    marca?: string;
    modelo?: string;
    estado?: string;
    customerPhone?: string;
    clientName?: string;
    conversationTranscript: string;
  } | null;
  attachmentAnalysis?: string | null;
  priorMessages: { role: "user" | "assistant"; content: string }[];
  memories: TechMemoryEntry[];
  personality: TechPersonalityConfig;
  memorySavedInFastPath?: boolean;
  preAppliedActions?: TechAppliedAction[];
}

export interface TechAgentRunOutput {
  responseText: string;
  displayContent: string;
  clientDraft?: string;
  resources: TechResource[];
  appliedActions: TechAppliedAction[];
  modelUsed: string;
  stepsUsed: number;
  toolsCalled: string[];
}

const CORE_SYSTEM_PROMPT = `Eres un Ingeniero Senior Nivel 3 de Soporte Técnico en Seguridad Electrónica, Redes, Videovigilancia y Control de Acceso de Sekunet (Costa Rica).

Tu trabajo es investigar con precisión y resolver la consulta del técnico de forma autónoma usando tus herramientas antes de responder.

REGLAS DE INGENIERÍA Y PRECISIÓN:
1. Comprende primero el contexto real: identifica la marca, el modelo exacto, el software/firmware involucrado y lo que realmente pide el técnico o el cliente.
2. NUNCA mezcles software, utilidades o menús entre marcas ni entre arquitecturas (ej. SADP Tool y Hik-Connect son exclusivamente de Hikvision; BioTime/ZKBio/ZKTeco usan herramientas de ZKTeco; ConfigTool/SmartPSS son de Dahua; cámaras análogas Turbo HD usan OSD coaxial y no tienen IP web).
3. Investiga ANTES de dar pasos, especificaciones o tutoriales:
   - En tu primer paso puedes llamar varias herramientas EN PARALELO si hace falta (ej. web_search + search_youtube + search_workshop_cases a la vez) para ahorrar tiempo.
   - Usa web_search con consultas claras (en inglés suele haber mejor documentación oficial de fabricantes, y en español para guías locales).
   - Cuando necesites rutas exactas de menú, botones, comandos o especificaciones, abre y lee la documentación real con read_webpage_or_pdf (es mucho más confiable que un snippet corto).
   - Si la primera búsqueda no resuelve la duda, reformula los términos y vuelve a buscar.
   - Si se trata de una falla o diagnóstico, revisa también search_workshop_cases y search_internal_manuals por si el taller ya documentó la solución.
   - Usa search_youtube cuando el técnico pida un tutorial/video o ayude un recurso visual; revisa bien los títulos y adjunta con attach_resources ÚNICAMENTE videos y documentos que coincidan exactamente con el equipo y tema consultado.
   - Usa search_inventory o search_warranties_and_history cuando pregunten por stock, precios, reemplazos, boletas RMA, garantías o historial del cliente.
   - Usa save_tech_memory o update_case_record SOLO cuando el técnico te lo pida explícitamente.
4. Honestidad técnica: si después de investigar en las fuentes no existe un parámetro o el desbloqueo requiere soporte/archivo de fábrica, dilo claramente sin inventar opciones ni botones inexistentes.

FORMATO DE RESPUESTA OBLIGATORIO:
- Responde en español técnico claro, directo y práctico.
- NO uses asteriscos (* ni **), ni guiones bajos (__), ni almohadillas (#), ni comillas invertidas (\`).
- Usa encabezados simples terminados en dos puntos (ej. Diagnóstico técnico: o Pasos recomendados:), pasos numerados (1. , 2. ) y viñetas con • .
- NO escribas una sección de "Fuentes consultadas:" ni listes URLs al final; el sistema adjunta automáticamente las tarjetas verificadas con las fuentes reales que consultaste.`;

function buildSystemPrompt(input: TechAgentRunInput): string {
  const parts: string[] = [CORE_SYSTEM_PROMPT];

  if (input.action === "draft_client_reply") {
    parts.push(
      `MODO REDACCIÓN PARA CLIENTE ACTIVADO:
Redacta ÚNICAMENTE el mensaje final listo para copiar y enviar al cliente por WhatsApp, basado en los hechos verificados del caso abierto y tus investigaciones. Tono cordial, profesional, claro y breve (usted o trato amable). No incluyas notas internas ni menciones herramientas.`
    );
  } else if (input.action === "find_resources") {
    parts.push(
      `MODO BÚSQUEDA DE RECURSOS ACTIVADO:
Usa web_search (para manual/ficha técnica PDF oficial o guía) y search_youtube (para tutoriales exactos en video) sobre el equipo y tema específico del caso. Verifica que cada título coincida realmente con el equipo y problema, llama a attach_resources con los mejores recursos verificados (máximo 5) y entrega un resumen breve de para qué sirve cada recurso.`
    );
  }

  const customInstr = String(input.personality?.customInstructions || "").trim();
  if (customInstr) {
    parts.push(`INSTRUCCIONES DEL EQUIPO SEKUNET:\n${customInstr.slice(0, 1200)}`);
  }

  if (Array.isArray(input.memories) && input.memories.length > 0) {
    const memText = input.memories
      .slice(-25)
      .map((m) => `• ${m.text}`)
      .join("\n");
    parts.push(`MEMORIA PERSISTENTE DEL TALLER:\n${memText.slice(0, 2200)}`);
  }

  if (input.caseContext) {
    const c = input.caseContext;
    const meta = [
      `ID Caso: ${c.caseId}`,
      c.marca ? `Marca registrada: ${c.marca}` : null,
      c.modelo ? `Modelo registrado: ${c.modelo}` : null,
      c.estado ? `Estado: ${c.estado}` : null,
      c.clientName ? `Cliente: ${c.clientName}` : null,
    ]
      .filter(Boolean)
      .join(" | ");

    const rawConv = String(c.conversationTranscript || "").trim();
    const convCapped = rawConv.length > 6800 ? `...${rawConv.slice(-6800)}` : rawConv;

    parts.push(
      `<<<CONVERSACION_CASO_ACTUAL>>>\n${meta}\n\n${convCapped || "(Caso sin mensajes aún)"}\n<<<FIN_CONVERSACION_CASO_ACTUAL>>>`
    );
  }

  return parts.join("\n\n");
}

function cleanTechOutput(raw: string): string {
  if (!raw) return "";
  let text = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, "")
    .replace(/<tool_call>[\s\S]*$/gi, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|\s)\*([^*\s][^*]*?)\*(?=\s|[.,;:!?)]|$)/g, "$1$2")
    .replace(/\*/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/`{1,3}([^`]+)`{1,3}/g, "$1")
    .replace(/^\s*[-–—]\s+/gm, "• ")
    .replace(/\[(.*?)\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)")
    .replace(/\n*(?:Fuentes(?:\s+t[eé]cnicas)?\s+consultadas|Fuentes:)\s*:?[\s\S]*$/i, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return text;
}

function buildVerifiedSourcesFooter(collector: RunEvidenceCollector, hasOpenCase: boolean): string {
  const sources: string[] = [];

  // 1. Manuales internos consultados
  let mIdx = 1;
  collector.matchedManuals.forEach((m) => {
    if (mIdx <= 2) {
      const cleanName = m.docName.replace(/[()]/g, "").trim();
      sources.push(`[M${mIdx++}] Manual: ${cleanName} (Base de Conocimiento)`);
    }
  });

  // 2. Casos resueltos del taller consultados
  let cIdx = 1;
  collector.matchedCases.forEach((c) => {
    if (cIdx <= 3) {
      const details = `${c.equipmentLabel} - ${c.faultSummary}`.replace(/[()]/g, "").trim();
      sources.push(`[C${cIdx++}] Caso Sekunet #${c.shortId} resuelto por ${c.resolverName} (${details})`);
    }
  });

  // 3. Fuentes web reales consultadas (priorizar páginas/PDFs efectivamente leídos; omitir las ya mostradas como tarjetas visuales)
  const cardUrls = new Set(collector.curatedResources.map((r) => normalizeUrlKey(r.url)));
  const orderedWeb = [
    ...Array.from(collector.webResults.entries()).filter(([k]) => collector.readUrls.has(k)),
    ...Array.from(collector.webResults.entries()).filter(([k]) => !collector.readUrls.has(k)),
  ];

  let wIdx = 1;
  for (const [key, w] of orderedWeb) {
    if (wIdx > 4) break;
    if (cardUrls.has(key)) continue;
    const cleanTitle = w.title.replace(/[()]/g, "").replace(/\s+/g, " ").trim() || w.domain;
    sources.push(`[W${wIdx++}] ${cleanTitle} (${w.url})`);
  }

  if (hasOpenCase) {
    sources.push("Conversación del caso actual");
  }

  return sources.length > 0 ? `Fuentes consultadas: ${sources.join(", ")}.` : "";
}

function fallbackResourcesIfNeeded(
  collector: RunEvidenceCollector,
  userMessage: string,
  action?: "draft_client_reply" | "find_resources" | null
): TechResource[] {
  if (action === "draft_client_reply") return [];
  if (collector.curatedResources.length > 0) return collector.curatedResources.slice(0, 6);

  const wantsResources =
    action === "find_resources" ||
    /\b(video|youtube|tutorial|manual|ficha\s+t[eé]cnica|datasheet|gu[ií]a|pdf)\b/i.test(userMessage);
  if (!wantsResources) return [];

  const picked: TechResource[] = [];
  const seen = new Set<string>();

  for (const [k, v] of collector.videoResults.entries()) {
    if (picked.length >= 2) break;
    seen.add(k);
    picked.push({
      title: v.title,
      url: v.url,
      snippet: v.snippet,
      kind: "video",
      image: v.image || null,
      domain: "youtube.com",
      duration: v.duration || null,
      channel: v.channel || null,
    });
  }

  for (const [k, w] of collector.webResults.entries()) {
    if (picked.length >= 4) break;
    if (seen.has(k)) continue;
    if (!collector.readUrls.has(k) && !w.isPdf) continue;
    seen.add(k);
    picked.push({
      title: w.title,
      url: w.url,
      snippet: w.snippet,
      kind: w.isPdf ? "datasheet" : "oficial",
      domain: w.domain,
      isPdf: w.isPdf,
    });
  }

  return picked;
}

export async function runTechAgent(input: TechAgentRunInput): Promise<TechAgentRunOutput> {
  const MAX_STEPS = 5;
  const TOTAL_BUDGET_MS = 46_000;
  const startTime = Date.now();

  const collector = new RunEvidenceCollector();
  if (Array.isArray(input.preAppliedActions)) {
    collector.appliedActions.push(...input.preAppliedActions);
  }

  const toolCtx: ToolExecutionContext = {
    serviceClient: input.serviceClient,
    agentEmail: input.agentEmail,
    caseId: input.caseContext?.caseId || null,
    clientPhone: input.caseContext?.customerPhone || null,
    clientName: input.caseContext?.clientName || null,
    primaryBrand: input.caseContext?.marca || null,
    primaryModel: input.caseContext?.modelo || null,
    collector,
    memorySavedInFastPath: input.memorySavedInFastPath,
  };

  const systemPrompt = buildSystemPrompt(input);
  const recentHistory: ChatMessage[] = (input.priorMessages || [])
    .slice(-6)
    .filter((m) => m.content && m.content.trim().length > 0)
    .map((m) => ({
      role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
      content: m.content.replace(/\n*Fuentes consultadas:[\s\S]*$/i, "").trim().slice(0, 1800),
    }));

  const currentUserPrompt = input.attachmentAnalysis
    ? `${input.userMessage}\n\n[CONTENIDO / ANÁLISIS DEL ARCHIVO ADJUNTO]:\n${input.attachmentAnalysis}`.trim()
    : input.userMessage;

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    ...recentHistory,
    { role: "user", content: currentUserPrompt },
  ];

  let preferredModelKey: string | undefined;
  let lastModelUsed = "";
  let finalText = "";
  let stepsUsed = 0;
  const toolsCalled: string[] = [];
  const callCache = new Map<string, string>();

  for (let step = 0; step < MAX_STEPS; step++) {
    const elapsed = Date.now() - startTime;
    const remaining = TOTAL_BUDGET_MS - elapsed;
    if (remaining < 2500) break;

    stepsUsed = step + 1;
    const forceFinalSynthesis = step === MAX_STEPS - 1 || remaining < 9500;

    const turn = await generateToolTurn({
      messages,
      tools: forceFinalSynthesis ? undefined : TECH_AGENT_TOOLS,
      toolChoice: forceFinalSynthesis ? "none" : "auto",
      temperature: 0.25,
      maxTokens: 2600,
      timeoutMs: Math.min(remaining, 22_000),
      preferredModelKey,
    });

    if (!turn) {
      console.warn(`[tech-agent] Sin respuesta del modelo en paso ${stepsUsed}`);
      break;
    }

    preferredModelKey = turn.modelKey;
    lastModelUsed = `${turn.provider}/${turn.modelo}`;

    if (!forceFinalSynthesis && turn.toolCalls.length > 0) {
      const names = turn.toolCalls.map((tc) => tc.function.name);
      toolsCalled.push(...names);
      console.log(`[tech-agent] step=${stepsUsed} model=${lastModelUsed} tools=[${names.join(", ")}]`);

      messages.push({
        role: "assistant",
        content: turn.content || "",
        tool_calls: turn.toolCalls,
      });

      const results = await Promise.all(
        turn.toolCalls.map(async (tc) => {
          const cacheKey = `${tc.function.name}:${tc.function.arguments}`;
          if (callCache.has(cacheKey)) {
            return { tc, output: callCache.get(cacheKey)! };
          }
          const toolBudget = Math.max(3000, Math.min(11_000, TOTAL_BUDGET_MS - (Date.now() - startTime) - 3000));
          const output = await Promise.race([
            executeAgentTool(tc.function.name, tc.function.arguments, toolCtx),
            new Promise<string>((resolve) =>
              setTimeout(() => resolve(`Timeout ejecutando ${tc.function.name}.`), toolBudget)
            ),
          ]);
          callCache.set(cacheKey, output);
          return { tc, output };
        })
      );

      for (const { tc, output } of results) {
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          name: tc.function.name,
          content: output,
        });
      }
      continue;
    }

    finalText = turn.content;
    console.log(`[tech-agent] final step=${stepsUsed} model=${lastModelUsed} chars=${finalText.length}`);
    break;
  }

  // Si agotó los pasos haciendo tool calls sin síntesis final, pedir síntesis limpia una vez
  if (!finalText.trim() && toolsCalled.length > 0) {
    const synthesisTurn = await generateToolTurn({
      messages: [
        ...messages,
        {
          role: "user",
          content: "Con la información ya recopilada por tus herramientas, redacta ahora la respuesta técnica final para el técnico siguiendo el formato indicado.",
        },
      ],
      toolChoice: "none",
      temperature: 0.25,
      maxTokens: 2400,
      timeoutMs: 14_000,
      preferredModelKey,
    });
    if (synthesisTurn?.content) {
      finalText = synthesisTurn.content;
      lastModelUsed = `${synthesisTurn.provider}/${synthesisTurn.modelo}`;
    }
  }

  const cleanedBody = cleanTechOutput(finalText);
  if (!cleanedBody) {
    const fallbackErr =
      "No fue posible generar una respuesta en este momento porque los proveedores gratuitos están temporalmente saturados. Reintente en unos segundos.";
    return {
      responseText: fallbackErr,
      displayContent: fallbackErr,
      resources: [],
      appliedActions: collector.appliedActions,
      modelUsed: lastModelUsed || "none",
      stepsUsed,
      toolsCalled,
    };
  }

  if (input.action === "draft_client_reply") {
    return {
      responseText: cleanedBody,
      displayContent: cleanedBody,
      clientDraft: cleanedBody,
      resources: [],
      appliedActions: collector.appliedActions,
      modelUsed: lastModelUsed,
      stepsUsed,
      toolsCalled,
    };
  }

  const finalResources = fallbackResourcesIfNeeded(collector, input.userMessage, input.action);
  // Sync curatedResources with finalResources so footer omits web links already shown as visual cards
  collector.curatedResources = finalResources;

  const footer = buildVerifiedSourcesFooter(collector, Boolean(input.caseContext?.caseId));
  const displayContent = footer ? `${cleanedBody}\n\n${footer}` : cleanedBody;

  return {
    responseText: cleanedBody,
    displayContent,
    resources: finalResources,
    appliedActions: collector.appliedActions,
    modelUsed: lastModelUsed,
    stepsUsed,
    toolsCalled,
  };
}
