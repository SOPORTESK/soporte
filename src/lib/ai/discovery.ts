import { AiRole, splitApiKeys } from "./config";

export interface ProviderRow {
  id: string;
  nombre: string;
  api_key: string | null;
  base_url: string | null;
  activo: boolean;
}

export interface KeyTestResult {
  status: "valid" | "invalid" | "no-key" | "unknown";
  latencyMs: number;
  modelsAvailable?: number;
  modelList?: string[];
  error?: string;
}

export interface RankedCandidate {
  provider_id: string;
  modelo: string;
  proposito: string;
  roles: AiRole[];
  priorityScore: number;
  isWhisperAudioOnly?: boolean;
  isSearchOnly?: boolean;
}

const LIST_ENDPOINTS: Record<string, string> = {
  groq: "https://api.groq.com/openai/v1/models",
  openrouter: "https://openrouter.ai/api/v1/models",
  nvidia: "https://integrate.api.nvidia.com/v1/models",
  openai: "https://api.openai.com/v1/models",
};

function normalizeModelId(providerId: string, raw: any): string {
  const id = String(raw?.id || raw?.name || raw || "").trim();
  if (!id) return "";
  if (providerId === "google") return id.replace(/^models\//i, "");
  return id;
}

export async function testProviderKeyAndListModels(p: ProviderRow): Promise<KeyTestResult> {
  const keys = splitApiKeys(p.api_key);
  if (keys.length === 0) {
    return { status: "no-key", latencyMs: 0, error: "API key no configurada" };
  }

  const testSingleKey = async (apiKey: string): Promise<KeyTestResult> => {
    const start = Date.now();
    const isSerper = p.id === "serper" || (p.base_url || "").includes("serper.dev");
    const isCloudflare = p.id === "cloudflare" || (p.base_url || "").includes("api.cloudflare.com");

    try {
      let res: Response;
      if (isSerper) {
        const base = (p.base_url || "https://google.serper.dev").replace(/\/+$/, "");
        res = await fetch(`${base}/search`, {
          method: "POST",
          headers: { "X-API-KEY": apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({ q: "Hikvision", num: 1 }),
          signal: AbortSignal.timeout(10000),
        });
      } else if (p.id === "google") {
        const base = (p.base_url || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
        res = await fetch(`${base}/models?key=${apiKey}`, { signal: AbortSignal.timeout(12000) });
      } else if (isCloudflare) {
        if (!p.base_url) {
          return { status: "unknown", latencyMs: 0, error: "base_url no configurada para Cloudflare." };
        }
        if (p.base_url.includes("{ACCOUNT_ID}")) {
          return { status: "unknown", latencyMs: 0, error: "La base_url todavía tiene {ACCOUNT_ID}." };
        }
        const base = p.base_url.replace(/\/ai\/v1\/?$/, "").replace(/\/+$/, "");
        res = await fetch(`${base}/ai/models/search?task=Text%20Generation`, {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(12000),
        });
      } else {
        const base = (p.base_url || "").replace(/\/+$/, "");
        const url = LIST_ENDPOINTS[p.id] || (base ? `${base}/models` : "");
        if (!url) {
          return { status: "unknown", latencyMs: 0, error: "base_url no configurada para este proveedor" };
        }
        res = await fetch(url, {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(12000),
        });
      }

      const latencyMs = Date.now() - start;
      if (res.ok) {
        if (isSerper) {
          return {
            status: "valid",
            latencyMs,
            modelsAvailable: 1,
            modelList: ["google-search (serper.dev)"],
          };
        }
        const data = await res.json().catch(() => ({} as any));
        const raw = data?.models ?? data?.data ?? data?.result ?? [];
        const modelList: string[] = Array.isArray(raw)
          ? Array.from(
              new Set(
                raw
                  .map((m: any) =>
                    isCloudflare
                      ? String(m?.name || m?.id || m || "").trim()
                      : normalizeModelId(p.id, m)
                  )
                  .filter((s: string) => s.length > 0)
              )
            ).sort()
          : [];
        return {
          status: "valid",
          latencyMs,
          modelsAvailable: modelList.length,
          modelList,
        };
      }

      const data = await res.json().catch(() => ({} as any));
      const msg = data?.message || data?.error?.message || data?.error || `HTTP ${res.status}`;
      return { status: "invalid", latencyMs, error: String(msg).slice(0, 200) };
    } catch (e: any) {
      return {
        status: "invalid",
        latencyMs: Date.now() - start,
        error: (e?.message || "Timeout").slice(0, 200),
      };
    }
  };

  const results = await Promise.all(keys.map((k) => testSingleKey(k)));
  const unknownRes = results.find((r) => r.status === "unknown");
  if (unknownRes) return unknownRes;

  const validResults = results.filter((r) => r.status === "valid");
  if (validResults.length > 0) {
    const best = validResults[0];
    return {
      ...best,
      ...(keys.length > 1 && validResults.length < keys.length
        ? {
            error: `Activas ${validResults.length} de ${keys.length} llaves (${results.find((r) => r.error)?.error || "alguna falló"})`,
          }
        : {}),
    };
  }

  return {
    status: "invalid",
    latencyMs: results[0]?.latencyMs ?? 0,
    error: results
      .map((r, i) => (keys.length > 1 ? `#${i + 1}: ${r.error}` : r.error))
      .join(" | ")
      .slice(0, 200),
  };
}

const EXCLUDE_MODEL_RE =
  /embed|embedding|tts|imagen|veo|lyria|bison|gecko|aqa|safety|guard|moderation|realtime|computer-use|robotics|decision-|nano-banana|-image|audio-only|:batch|\(batch\)|transcribe-diarize|research/i;

function isCandidateAllowed(providerId: string, modelId: string): boolean {
  if (!modelId) return false;
  if (providerId === "serper") return true;
  if (/whisper/i.test(modelId)) return true;
  if (EXCLUDE_MODEL_RE.test(modelId)) return false;
  if (providerId === "google" && !/^gemini-/i.test(modelId)) return false;
  // OpenRouter: priorizar variantes gratuitas para no consumir saldo pagado accidentalmente
  if (providerId === "openrouter" && !/:free$/i.test(modelId)) return false;
  return true;
}

function scoreModelPower(providerId: string, modelId: string): {
  power: number;
  isFastTier: boolean;
  hasVision: boolean;
  hasAudio: boolean;
  hasWeb: boolean;
  summaryTag: string;
} {
  const m = modelId.toLowerCase();

  // Whisper / audio puro
  if (/whisper/.test(m)) {
    return {
      power: providerId === "groq" ? 95 : 85,
      isFastTier: true,
      hasVision: false,
      hasAudio: true,
      hasWeb: false,
      summaryTag: "Transcripción de audio",
    };
  }

  // Serper Search
  if (providerId === "serper") {
    return {
      power: 90,
      isFastTier: true,
      hasVision: false,
      hasAudio: false,
      hasWeb: true,
      summaryTag: "Búsqueda web en vivo",
    };
  }

  let power = 40;
  let isFastTier = /lite|mini|8b|20b|small|flash-lite|nano|bolt|e4b/i.test(m);

  // Versión / escala del modelo
  if (providerId === "google") {
    if (m === "gemini-3.5-transcribe") {
      return {
        power: 94,
        isFastTier: true,
        hasVision: false,
        hasAudio: true,
        hasWeb: false,
        summaryTag: "Transcripción dedicada Gemini",
      };
    }
    if (m === "gemini-3.8-flash") power = 99;
    else if (m === "gemini-3.7-flash") power = 98;
    else if (m === "gemini-3.6-flash") power = 97;
    else if (m === "gemini-3.5-flash") power = 96;
    else if (m === "gemini-3-flash-preview") power = 95;
    else if (m === "gemini-3.1-pro-preview") power = 94;
    else if (m === "gemini-2.5-pro") power = 92;
    else if (m === "gemini-2.5-flash") power = 90;
    else if (m === "gemini-3.5-flash-lite") { power = 89; isFastTier = true; }
    else if (m === "gemini-3.1-flash-lite") { power = 86; isFastTier = true; }
    else if (m === "gemini-2.5-flash-lite") { power = 84; isFastTier = true; }
    else if (/3\.\d|3-/.test(m)) power = 88;
    else if (/2\.5/.test(m)) power = 82;
    else power = 65;

    if (/customtools|exp|001|002|latest/i.test(m)) power -= 5;
  } else {
    if (/550b|405b|ultra/.test(m)) power += 45;
    else if (/120b|109b/.test(m)) power += 42;
    else if (/70b|72b/.test(m)) power += 36;
    else if (/deepseek-v4|deepseek-r1|deepseek-pro/i.test(m)) power += 38;
    else if (/gpt-4o(?!-mini)|gpt-4\.1(?!-mini)|o3|o4/.test(m)) power += 40;
    else if (/32b|30b|27b|24b/.test(m)) power += 28;
    else if (/17b|20b/.test(m)) power += 24;
    else if (/8b|7b|mini/.test(m)) { power += 15; isFastTier = true; }

    if (providerId === "groq") power += 10; // Ultra baja latencia
    if (providerId === "67d3697263e070f885c00bb2aff07a0c") power += 6; // Cloudflare rápido y estable
    if (/-vl|vision|scout|maverick|omni/.test(m)) power += 4;
  }

  const hasVision =
    providerId === "google" ||
    /-vl|vision|pixtral|llama-4|mistral-small-3\.1|gpt-4o|gpt-4\.1|omni/i.test(m);
  const hasAudio = providerId === "google";
  const hasWeb = providerId === "google";

  const summaryTag = isFastTier
    ? "Rápido para tareas en segundo plano"
    : hasVision
      ? "Alta potencia + visión multimodal"
      : "Alta potencia para razonamiento";

  return { power, isFastTier, hasVision, hasAudio, hasWeb, summaryTag };
}

/**
 * Clasifica y selecciona automáticamente los modelos más potentes y adecuados de un proveedor.
 */
export function selectTopModelsForProvider(
  providerId: string,
  modelList: string[]
): RankedCandidate[] {
  const candidates = modelList
    .filter((id) => isCandidateAllowed(providerId, id))
    .map((id) => ({ id, meta: scoreModelPower(providerId, id) }))
    .sort((a, b) => b.meta.power - a.meta.power);

  if (candidates.length === 0) return [];

  const chosen = new Map<string, RankedCandidate>();

  const register = (c: { id: string; meta: ReturnType<typeof scoreModelPower> }, roles: AiRole[], label: string) => {
    const prev = chosen.get(c.id);
    if (prev) {
      prev.roles = Array.from(new Set([...prev.roles, ...roles]));
      prev.priorityScore = Math.max(prev.priorityScore, c.meta.power);
    } else {
      chosen.set(c.id, {
        provider_id: providerId,
        modelo: c.id,
        proposito: `${label} · ${c.meta.summaryTag}`,
        roles,
        priorityScore: c.meta.power,
        isWhisperAudioOnly: /whisper|transcribe/i.test(c.id),
        isSearchOnly: providerId === "serper",
      });
    }
  };

  if (providerId === "serper") {
    register(candidates[0], ["web_search"], "Serper Search");
    return Array.from(chosen.values());
  }

  // 1. Top flagships para chat + meta_chat (+ vision/web_search si aplica)
  // Evaluar hasta 4 candidatos no-fast por si un preview/nuevo da timeout o cuota agotada
  const chatCandidates = candidates.filter((c) => !/whisper|transcribe/i.test(c.id));
  const flagshipPool = chatCandidates.filter((c) => !c.meta.isFastTier).slice(0, 4);
  const topFlagship = flagshipPool[0] || chatCandidates[0];
  flagshipPool.forEach((cand, idx) => {
    const roles: AiRole[] = ["chat", "meta_chat"];
    if (cand.meta.hasVision) roles.push("vision");
    if (cand.meta.hasWeb) roles.push("web_search");
    if (cand.meta.hasAudio && idx < 2) roles.push("transcribe");
    register(cand, roles, idx === 0 ? "Principal potente" : "Respaldo potente");
  });

  // 2. Mejor modelo multimodal específico para visión si no entró en flagshipPool
  const visionTop = chatCandidates.find((c) => c.meta.hasVision && !chosen.has(c.id));
  if (visionTop && !flagshipPool.some((c) => c.meta.hasVision)) {
    register(visionTop, ["vision", "chat"], "Visión multimodal");
  }

  // 3. Modelos rápidos / ligeros (top 2) para background (learn, auto_close, extract, activity)
  const fastPool = chatCandidates.filter((c) => c.meta.isFastTier).slice(0, 2);
  if (fastPool.length === 0 && topFlagship) fastPool.push(topFlagship);
  for (const fastCand of fastPool) {
    const fastRoles: AiRole[] = ["learn", "auto_close", "extract", "activity"];
    if (fastCand.meta.hasAudio) fastRoles.push("transcribe");
    if (fastCand.meta.hasVision) fastRoles.push("vision");
    if (fastCand.meta.hasWeb) fastRoles.push("web_search");
    register(fastCand, fastRoles, "Tareas rápidas");
  }

  // 4. Audio / Transcripción dedicada (Whisper o Gemini transcribe)
  const audioTop = candidates.find((c) => /whisper|transcribe/i.test(c.id));
  if (audioTop) {
    register(audioTop, ["transcribe"], "Audio / Transcripción");
  }

  // 5. Asistente Técnico / Copiloto (solo proveedores OpenAI-compatible con tool calling estable)
  if (providerId !== "google") {
    const toolPool = chatCandidates
      .filter((c) => !/gemma|llava|deepseek-r1|qwq|lfm-/i.test(c.id))
      .slice(0, 2);
    for (const toolCand of toolPool) {
      register(
        toolCand,
        ["tech_assistant"],
        toolCand.meta.isFastTier ? "Asistente Técnico ágil" : "Asistente Técnico · Herramientas"
      );
    }
  }

  return Array.from(chosen.values()).sort((a, b) => b.priorityScore - a.priorityScore);
}
