import { createClient } from "@supabase/supabase-js";

/**
 * Resolución de modelos y API keys desde la base de datos.
 *
 * El administrador configura en /admin/agente-ia qué modelo cumple cada rol y
 * con qué API key. Este módulo lee esa configuración con un cache corto para no
 * consultar la base en cada mensaje.
 *
 * Si la base no responde o no hay nada configurado para un rol se usa
 * FALLBACK_CHAINS, de modo que el sistema nunca quede sin atender.
 */

export type AiRole =
  | "chat" | "web_search" | "vision" | "transcribe"
  | "meta_chat" | "learn" | "auto_close" | "extract" | "activity"
  | "tech_assistant";

export interface ResolvedModel {
  provider: string;
  modelo: string;
  apiKey: string;
  baseUrl: string;
  keyIdx?: number;
}

export function splitApiKeys(raw?: string | null): string[] {
  if (!raw || typeof raw !== "string") return [];
  const parts = raw
    .split(/[,\n;]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return Array.from(new Set(parts));
}

const DEFAULT_BASE: Record<string, string> = {
  google: "https://generativelanguage.googleapis.com/v1beta",
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  nvidia: "https://integrate.api.nvidia.com/v1",
  openai: "https://api.openai.com/v1",
  serper: "https://google.serper.dev",
  "67d3697263e070f885c00bb2aff07a0c": "https://api.cloudflare.com/client/v4/accounts/67d3697263e070f885c00bb2aff07a0c/ai/v1",
};

const TOOL_CALLING_CANDIDATES: { provider: string; modelo: string }[] = [
  { provider: "groq", modelo: "openai/gpt-oss-120b" },
  { provider: "nvidia", modelo: "nvidia/nemotron-3.5-super-vl-120b-a12b" },
  { provider: "67d3697263e070f885c00bb2aff07a0c", modelo: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
  { provider: "cloudflare", modelo: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
  { provider: "groq", modelo: "qwen/qwen3.8-27b" },
  { provider: "67d3697263e070f885c00bb2aff07a0c", modelo: "@cf/mistralai/mistral-small-3.1-24b-instruct" },
  { provider: "cloudflare", modelo: "@cf/mistralai/mistral-small-3.1-24b-instruct" },
];

/** Red de seguridad si la BD no tiene configuración para un rol. */
const FALLBACK_CHAINS: Record<AiRole, { provider: string; modelo: string }[]> = {
  chat: [
    { provider: "google", modelo: "gemini-3.5-flash-lite" },
    { provider: "google", modelo: "gemini-3.8-flash" },
    { provider: "groq", modelo: "openai/gpt-oss-120b" },
    { provider: "groq", modelo: "qwen/qwen3.8-27b" },
    { provider: "67d3697263e070f885c00bb2aff07a0c", modelo: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
    { provider: "67d3697263e070f885c00bb2aff07a0c", modelo: "@cf/mistralai/mistral-small-3.1-24b-instruct" },
    { provider: "openrouter", modelo: "nvidia/nemotron-3.5-super-vl:free" },
  ],
  web_search: [
    { provider: "google", modelo: "gemini-3.5-flash-lite" },
    { provider: "google", modelo: "gemini-3.8-flash" },
  ],
  vision: [
    { provider: "google", modelo: "gemini-3.5-flash-lite" },
    { provider: "google", modelo: "gemini-3.8-flash" },
    { provider: "67d3697263e070f885c00bb2aff07a0c", modelo: "@cf/mistralai/mistral-small-3.1-24b-instruct" },
    { provider: "67d3697263e070f885c00bb2aff07a0c", modelo: "@cf/meta/llama-4-scout-17b-16e-instruct" },
  ],
  transcribe: [{ provider: "google", modelo: "gemini-3.5-flash-lite" }],
  meta_chat: [
    { provider: "google", modelo: "gemini-3.5-flash-lite" },
    { provider: "groq", modelo: "openai/gpt-oss-120b" },
    { provider: "67d3697263e070f885c00bb2aff07a0c", modelo: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" },
  ],
  learn: [{ provider: "google", modelo: "gemini-3.5-flash-lite" }, { provider: "groq", modelo: "openai/gpt-oss-120b" }],
  auto_close: [{ provider: "google", modelo: "gemini-3.5-flash-lite" }, { provider: "groq", modelo: "openai/gpt-oss-120b" }],
  extract: [{ provider: "google", modelo: "gemini-3.5-flash-lite" }, { provider: "groq", modelo: "openai/gpt-oss-20b" }],
  activity: [{ provider: "google", modelo: "gemini-3.5-flash-lite" }, { provider: "groq", modelo: "openai/gpt-oss-120b" }],
  tech_assistant: TOOL_CALLING_CANDIDATES,
};

function envKey(provider: string): string | undefined {
  switch (provider) {
    case "google": return process.env.GEMINI_API_KEY;
    case "groq": return process.env.GROQ_API_KEY;
    case "openrouter": return process.env.OPENROUTER_API_KEY;
    case "nvidia": return process.env.NIM_API_KEY || process.env.OPENROUTER_API_KEY;
    case "openai": return process.env.OPENAI_API_KEY;
    case "serper": return process.env.SERPER_API_KEY;
    default: return undefined;
  }
}

interface ConfigCache {
  at: number;
  providers: Map<string, { apiKey: string | null; baseUrl: string | null; activo: boolean }>;
  byRole: Map<string, { provider: string; modelo: string; orden: number }[]>;
}

let cache: ConfigCache | null = null;
const TTL_MS = 45_000;

async function loadConfig(): Promise<ConfigCache> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;

  const providers = new Map<string, { apiKey: string | null; baseUrl: string | null; activo: boolean }>();
  const byRole = new Map<string, { provider: string; modelo: string; orden: number }[]>();

  try {
    const db = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } }
    );

    const [{ data: provs }, { data: models }] = await Promise.all([
      db.from("sek_ai_providers").select("id, api_key, base_url, activo"),
      db.from("sek_ai_models").select("provider_id, modelo, roles, orden").eq("activo", true).order("orden"),
    ]);

    (provs ?? []).forEach(p => {
      providers.set(p.id, { apiKey: p.api_key, baseUrl: p.base_url, activo: p.activo });
    });

    (models ?? []).forEach(m => {
      if (!providers.get(m.provider_id)?.activo) return;
      ((m.roles as string[] | null) ?? []).forEach(role => {
        const list = byRole.get(role) ?? [];
        list.push({ provider: m.provider_id, modelo: m.modelo, orden: m.orden ?? 99 });
        byRole.set(role, list);
      });
    });

    byRole.forEach(list => list.sort((a, b) => a.orden - b.orden));
  } catch (e) {
    console.warn("[ai-config] no se pudo leer la configuración, se usa fallback:", e);
  }

  cache = { at: Date.now(), providers, byRole };
  return cache;
}

/** Invalida el cache. Se llama al guardar cambios en el panel. */
export function invalidateAiConfigCache() {
  cache = null;
}

function keysFor(cfg: ConfigCache, provider: string): string[] {
  const dbKeys = splitApiKeys(cfg.providers.get(provider)?.apiKey);
  const envKeys = splitApiKeys(envKey(provider));
  return Array.from(new Set([...dbKeys, ...envKeys]));
}

function keyFor(cfg: ConfigCache, provider: string): string {
  return keysFor(cfg, provider)[0] || "";
}

function baseFor(cfg: ConfigCache, provider: string): string {
  return cfg.providers.get(provider)?.baseUrl || DEFAULT_BASE[provider] || "";
}

export async function getProviderConfigs(): Promise<
  Map<string, { keys: string[]; baseUrl: string; activo: boolean }>
> {
  const cfg = await loadConfig();
  const out = new Map<string, { keys: string[]; baseUrl: string; activo: boolean }>();
  const allIds = new Set([...Array.from(cfg.providers.keys()), ...Object.keys(DEFAULT_BASE)]);
  allIds.forEach((id) => {
    const p = cfg.providers.get(id);
    const activo = p ? p.activo : true;
    const keys = keysFor(cfg, id);
    const baseUrl = baseFor(cfg, id);
    if (activo && keys.length > 0) {
      out.set(id, { keys, baseUrl, activo });
    }
  });
  return out;
}

/**
 * Cadena de modelos configurada para un rol, en orden de intento.
 * Expande todas las API keys configuradas para rotación automática si una llega al límite.
 */
export async function getChain(role: AiRole): Promise<ResolvedModel[]> {
  const cfg = await loadConfig();
  const configured = cfg.byRole.get(role) ?? [];
  const rawSource = configured.length > 0 ? configured : FALLBACK_CHAINS[role];
  const source =
    role === "chat" || role === "meta_chat"
      ? rawSource.filter((m) => !/\bmistral-7b\b|\bllama-2-|\bgemma-7b\b/i.test(m.modelo))
      : rawSource;

  const expanded: ResolvedModel[] = [];
  for (const m of source) {
    const keys = keysFor(cfg, m.provider);
    const baseUrl = baseFor(cfg, m.provider);
    keys.forEach((apiKey, keyIdx) => {
      expanded.push({
        provider: m.provider,
        modelo: m.modelo,
        apiKey,
        baseUrl,
        keyIdx,
      });
    });
  }
  return expanded;
}

/** Primer modelo disponible para un rol, o null si ninguno tiene key. */
export async function getModel(role: AiRole): Promise<ResolvedModel | null> {
  return (await getChain(role))[0] ?? null;
}

/** API key de un proveedor: BD primero, variable de entorno como respaldo. */
export async function getProviderKey(provider: string): Promise<string> {
  const cfg = await loadConfig();
  return keyFor(cfg, provider);
}

export interface GenerateOptions {
  system?: string;
  messages: { role: "user" | "assistant"; content: string }[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Tools de Gemini, por ejemplo [{ google_search: {} }] */
  tools?: unknown[];
}

/**
 * Circuit Breaker compartido en memoria para recordar modelos/llaves con cuota agotada o caídos,
 * evitando perder segundos reintentando un proveedor que acaba de fallar.
 */
const modelCooldownUntil = new Map<string, number>();
const COOLDOWN_DEAD_MS = 30 * 60_000;  // 30 minutos para 401 / 402 / 403 / 404 / 410 (sin saldo, key inválida o modelo retirado)
const COOLDOWN_RATE_MS = 20_000;       // 20 segundos para 429 (los límites por minuto RPM/TPM en Groq se liberan en segundos)
const COOLDOWN_ERROR_MS = 45_000;      // 45 segundos para 5xx / timeout / red

export function isModelCooledDown(key: string): boolean {
  const now = Date.now();
  if ((modelCooldownUntil.get(key) ?? 0) > now) return true;
  const slashIdx = key.indexOf("/");
  if (slashIdx > 0) {
    const provKey = key.slice(0, slashIdx);
    if ((modelCooldownUntil.get(`${provKey}/*`) ?? 0) > now) return true;
  }
  return false;
}

export function markModelFailure(key: string, status?: number): void {
  const isAuthDead = status === 401 || status === 402 || status === 403;
  const ms =
    isAuthDead || status === 404 || status === 410
      ? COOLDOWN_DEAD_MS
      : status === 429
        ? COOLDOWN_RATE_MS
        : COOLDOWN_ERROR_MS;
  const until = Date.now() + ms;
  modelCooldownUntil.set(key, until);
  if (isAuthDead) {
    const slashIdx = key.indexOf("/");
    if (slashIdx > 0) {
      const provKey = key.slice(0, slashIdx);
      modelCooldownUntil.set(`${provKey}/*`, until);
    }
  }
}

export function markModelSuccess(key: string): void {
  modelCooldownUntil.delete(key);
}

const DISCOVERY_TTL_MS = 60 * 60_000;
const discoveryCache = new Map<string, { at: number; models: string[] }>();

const GOOGLE_PRIORITY = [
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.1-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
  "gemma-4-31b-it",
  "gemma-4-26b-a4b-it",
  "gemini-3-flash-preview",
];

/**
 * Autodescubre modelos activos directamente desde la API del proveedor con caché de 1 hora.
 */
export async function discoverProviderModels(
  provider: string,
  apiKey: string,
  baseUrl: string,
  capability: "chat" | "vision"
): Promise<string[]> {
  const isCloudflare = provider === "cloudflare" || baseUrl.includes("api.cloudflare.com");
  const cacheKey = `${isCloudflare ? "cloudflare" : provider}:${capability}`;
  const hit = discoveryCache.get(cacheKey);
  if (hit && Date.now() - hit.at < DISCOVERY_TTL_MS) return hit.models;

  let models: string[] = [];
  try {
    if (isCloudflare) {
      models =
        capability === "vision"
          ? [
              "@cf/mistralai/mistral-small-3.1-24b-instruct",
              "@cf/meta/llama-4-scout-17b-16e-instruct",
              "@cf/qwen/qwen3.8-27b",
            ]
          : [
              "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
              "@cf/mistralai/mistral-small-3.1-24b-instruct",
              "@cf/qwen/qwen3.8-27b",
              "@cf/meta/llama-3.1-70b-instruct",
            ];
    } else if (provider === "google") {
      const base = (baseUrl || DEFAULT_BASE.google).replace(/\/+$/, "");
      const res = await fetch(`${base}/models?key=${apiKey}`, { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        const raw: string[] = (Array.isArray(json?.models) ? json.models : [])
          .filter(
            (m: any) =>
              Array.isArray(m?.supportedGenerationMethods) &&
              m.supportedGenerationMethods.includes("generateContent")
          )
          .map((m: any) => String(m.name || "").replace(/^models\//, ""))
          .filter(
            (id: string) =>
              /^(?:gemini|gemma-4)/i.test(id) &&
              !/(tts|image|embedding|aqa|robotics|computer-use|transcribe|nano-banana)/i.test(id)
          );
        const rank = (id: string) => {
          const i = GOOGLE_PRIORITY.indexOf(id);
          if (i !== -1) return i;
          if (id.includes("flash")) return 100;
          if (id.includes("gemma-4")) return 150;
          return 200;
        };
        models = Array.from(new Set(raw)).sort((a, b) => rank(a) - rank(b));
      }
    } else if (provider === "openrouter") {
      const res = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(6000) });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        const list = Array.isArray(json?.data) ? json.data : [];
        const free = list.filter((m: any) => typeof m?.id === "string" && m.id.includes(":free"));
        if (capability === "vision") {
          models = free
            .filter(
              (m: any) =>
                m?.architecture?.input_modalities?.includes("image") ||
                String(m?.architecture?.modality || "").includes("image")
            )
            .map((m: any) => m.id);
        } else {
          const familyRank = (id: string) => {
            if (/nvidia\/nemotron/i.test(id)) return 1;
            if (/google\/gemma/i.test(id)) return 2;
            if (/meta-llama/i.test(id)) return 3;
            if (/qwen/i.test(id)) return 4;
            if (/deepseek/i.test(id)) return 5;
            if (/mistral/i.test(id)) return 6;
            return 10;
          };
          models = free.map((m: any) => m.id).sort((a: string, b: string) => familyRank(a) - familyRank(b));
        }
      }
    } else if (provider === "groq") {
      const base = (baseUrl || DEFAULT_BASE.groq).replace(/\/+$/, "");
      const res = await fetch(`${base}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        const raw: string[] = (Array.isArray(json?.data) ? json.data : [])
          .map((m: any) => String(m?.id || ""))
          .filter((id: string) => id && !/(whisper|guard|orpheus|allam|tts)/i.test(id));
        const groqPref = ["qwen/qwen3.8-27b", "openai/gpt-oss-120b", "openai/gpt-oss-20b"];
        models = raw.sort((a, b) => {
          const ia = groqPref.indexOf(a);
          const ib = groqPref.indexOf(b);
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
      }
    } else if (provider === "nvidia") {
      const base = (baseUrl || DEFAULT_BASE.nvidia).replace(/\/+$/, "");
      const res = await fetch(`${base}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        const raw: string[] = (Array.isArray(json?.data) ? json.data : [])
          .map((m: any) => String(m?.id || ""))
          .filter((id: string) => id && !/(embed|rerank|guard|reward|nvclip|parse|ocr)/i.test(id));
        if (capability === "vision") {
          const vl = raw.filter((id) => /(?:-vl\b|vision)/i.test(id));
          models = vl.sort((a, b) =>
            a === "nvidia/nemotron-3.5-super-vl-120b-a12b" ? -1 : b === "nvidia/nemotron-3.5-super-vl-120b-a12b" ? 1 : 0
          );
        } else {
          models = raw.filter((id) => /(instruct|nemotron|qwen|llama-3\.3)/i.test(id));
        }
      }
    }
  } catch {
    // Mantener lista vacía si falla la consulta
  }

  if (models.length > 0) {
    discoveryCache.set(cacheKey, { at: Date.now(), models });
  }
  return models;
}

function compressSystemPrompt(sys: string | undefined, maxChars = 10_000): string | undefined {
  if (!sys || sys.length <= maxChars) return sys;

  const startMarker = "<<<CONVERSACION_CASO_ACTUAL>>>";
  const endMarker = "<<<FIN_CONVERSACION_CASO_ACTUAL>>>";
  const startIdx = sys.indexOf(startMarker);
  const endIdx = sys.indexOf(endMarker);

  if (startIdx !== -1 && endIdx > startIdx) {
    const prefix = sys.substring(0, startIdx);
    const convAndTail = sys.substring(startIdx);
    const notice = "\n\n[...Referencias secundarias resumidas para preservar íntegramente el chat del caso...]\n\n";
    const prefixBudget = maxChars - convAndTail.length - notice.length;

    if (prefixBudget >= 900) {
      return `${prefix.substring(0, prefixBudget).trimEnd()}${notice}${convAndTail}`;
    }

    const minHeader = Math.min(prefix.length, Math.min(1200, Math.floor(maxChars * 0.15)));
    const convBudget = Math.max(1500, maxChars - minHeader - notice.length);
    return `${prefix.substring(0, minHeader).trimEnd()}${notice}${convAndTail.substring(Math.max(0, convAndTail.length - convBudget))}`;
  }

  // Fallback si no hay marcadores: 35% cabecera y 65% tramo final
  const head = Math.floor(maxChars * 0.35);
  const tail = maxChars - head;
  return `${sys.substring(0, head)}\n\n[...Contexto histórico intermedio resumido para optimizar ventana...]\n\n${sys.substring(sys.length - tail)}`;
}

/**
 * Genera texto probando la cadena del rol hasta que un modelo responda.
 * Devuelve el texto junto al modelo que respondió, o null si falló toda la cadena.
 */
export async function generateText(
  role: AiRole,
  opts: GenerateOptions
): Promise<{ text: string; modelo: string; provider: string } | null> {
  const rawChain = await getChain(role);
  const { system, messages, temperature = 0.3, maxTokens = 2048, timeoutMs = 25_000, tools } = opts;

  const deadline = Date.now() + timeoutMs;
  const safeMaxTokens = Math.min(maxTokens, 4096);
  const triedKeys = new Set<string>();

  const cooldownKeyFor = (m: ResolvedModel) => `${m.provider}#${m.keyIdx ?? 0}/${m.modelo}`;

  const invokeModel = async (
    m: ResolvedModel,
    timeoutPerModel: number
  ): Promise<{ text: string; modelo: string; provider: string } | null> => {
    const modelKey = cooldownKeyFor(m);
    const t0 = Date.now();
    try {
      console.log(`[ai-fallback] Intentando con ${modelKey} (timeout: ${timeoutPerModel}ms)...`);
      let text = "";

      if (m.provider === "google") {
        const effectiveSystem = compressSystemPrompt(system, 40_000);
        const body: Record<string, unknown> = {
          contents: messages.map((x) => ({
            role: x.role === "assistant" ? "model" : "user",
            parts: [{ text: x.content }],
          })),
          generationConfig: { temperature, maxOutputTokens: safeMaxTokens },
        };
        if (effectiveSystem) body.system_instruction = { parts: [{ text: effectiveSystem }] };
        if (tools) body.tools = tools;

        const res = await fetch(`${m.baseUrl}/models/${m.modelo}:generateContent?key=${m.apiKey}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutPerModel),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          markModelFailure(modelKey, res.status);
          console.warn(`[ai-fallback] ❌ ${modelKey} falló con status ${res.status} (${Date.now() - t0}ms): ${errBody.substring(0, 100)} -> Saltando al siguiente...`);
          return null;
        }
        const data = await res.json();
        text =
          data.candidates?.[0]?.content?.parts
            ?.filter((p: any) => !p?.thought)
            .map((p: any) => p.text)
            .filter(Boolean)
            .join("") ?? "";
      } else {
        const isCloudflare =
          m.provider === "67d3697263e070f885c00bb2aff07a0c" ||
          m.provider === "cloudflare" ||
          m.baseUrl.includes("api.cloudflare.com");
        const sysLimit = isCloudflare ? 22_000 : m.modelo.includes("qwen3.8") ? 16_000 : 32_000;
        const effectiveSystem = compressSystemPrompt(system, sysLimit);
        const msgs = effectiveSystem ? [{ role: "system", content: effectiveSystem }, ...messages] : messages;
        const res = await fetch(`${m.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${m.apiKey}` },
          body: JSON.stringify({ model: m.modelo, messages: msgs, temperature, max_tokens: safeMaxTokens }),
          signal: AbortSignal.timeout(timeoutPerModel),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          markModelFailure(modelKey, res.status);
          console.warn(`[ai-fallback] ❌ ${modelKey} falló con status ${res.status} (${Date.now() - t0}ms): ${errBody.substring(0, 100)} -> Saltando al siguiente...`);
          return null;
        }
        const data = await res.json();
        const choice = data.choices?.[0];
        text = String(choice?.message?.content || "");
        if (text) {
          text = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
        }
      }

      if (text.trim()) {
        markModelSuccess(modelKey);
        console.log(`[ai-fallback] ✅ Éxito con ${modelKey} en ${Date.now() - t0}ms`);
        return { text: text.trim(), modelo: m.modelo, provider: m.provider };
      }
      markModelFailure(modelKey);
      return null;
    } catch (e: any) {
      markModelFailure(modelKey);
      console.warn(`[ai-fallback] ⚠️ Excepción/Timeout en ${modelKey} (${Date.now() - t0}ms): ${e?.message} -> Saltando al siguiente...`);
      return null;
    }
  };

  // 1. Probar cadena configurada (sanos primero, luego enfriados como respaldo)
  const chain = [
    ...rawChain.filter((m) => !isModelCooledDown(cooldownKeyFor(m))),
    ...rawChain.filter((m) => isModelCooledDown(cooldownKeyFor(m))),
  ];

  for (const m of chain) {
    const remainingTime = deadline - Date.now();
    if (remainingTime < 2000) {
      console.warn(`[ai-fallback] ⏱️ Tiempo agotado en cadena principal (${timeoutMs}ms).`);
      break;
    }
    triedKeys.add(cooldownKeyFor(m));
    const hit = await invokeModel(m, Math.min(remainingTime, 12_000));
    if (hit) return hit;
  }

  // 2. Auto-reparación de emergencia: autodescubrir modelos activos en proveedores activos si la cadena falló
  const rescueDeadline = Math.max(deadline, Date.now() + 12_000);
  try {
    const provs = await getProviderConfigs();
    const order = ["google", "67d3697263e070f885c00bb2aff07a0c", "cloudflare", "groq", "openrouter", "nvidia"];
    const discoveredCandidates: ResolvedModel[] = [];

    for (const pid of order) {
      const cfg = provs.get(pid);
      if (!cfg || cfg.keys.length === 0) continue;
      const list = await discoverProviderModels(pid, cfg.keys[0], cfg.baseUrl, "chat");
      for (const modelo of list.slice(0, 4)) {
        cfg.keys.forEach((apiKey, keyIdx) => {
          const candidate: ResolvedModel = { provider: pid, modelo, apiKey, baseUrl: cfg.baseUrl, keyIdx };
          const ck = cooldownKeyFor(candidate);
          if (!triedKeys.has(ck) && !isModelCooledDown(ck)) {
            discoveredCandidates.push(candidate);
          }
        });
      }
    }

    for (const candidate of discoveredCandidates.slice(0, 6)) {
      const rem = rescueDeadline - Date.now();
      if (rem < 2000) break;
      const hit = await invokeModel(candidate, Math.min(rem, 9_000));
      if (hit) return hit;
    }
  } catch (e: any) {
    console.warn("[ai-fallback] Error en autodescubrimiento de emergencia:", e?.message);
  }

  return null;
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

export interface ToolTurnOptions {
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  toolChoice?: "auto" | "none";
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  preferredModelKey?: string;
}

export interface ToolTurnResult {
  content: string;
  toolCalls: ToolCall[];
  modelo: string;
  provider: string;
  modelKey: string;
  finishReason?: string;
}

export async function getToolCallingChain(): Promise<ResolvedModel[]> {
  const [provs, configured] = await Promise.all([
    getProviderConfigs(),
    getChain("tech_assistant"),
  ]);
  const expanded: ResolvedModel[] = [];
  const seen = new Set<string>();

  // Priorizar modelos activos configurados en BD para tech_assistant (solo endpoints /chat/completions)
  for (const m of configured) {
    if (m.provider === "google" || m.provider === "serper") continue;
    if (!provs.has(m.provider)) continue;
    const dedupKey = `${m.provider}#${m.keyIdx ?? 0}/${m.modelo}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    expanded.push(m);
  }

  for (const cand of TOOL_CALLING_CANDIDATES) {
    const cfg = provs.get(cand.provider);
    if (!cfg || !cfg.activo || cfg.keys.length === 0) continue;
    cfg.keys.forEach((apiKey, keyIdx) => {
      const dedupKey = `${cand.provider}#${keyIdx}/${cand.modelo}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);
      expanded.push({
        provider: cand.provider,
        modelo: cand.modelo,
        apiKey,
        baseUrl: cfg.baseUrl,
        keyIdx,
      });
    });
  }

  return expanded;
}

function measureMessagesChars(messages: ChatMessage[]): number {
  let total = 0;
  for (const m of messages) {
    total += typeof m.content === "string" ? m.content.length : 0;
    if (m.role === "assistant" && Array.isArray(m.tool_calls)) {
      total += JSON.stringify(m.tool_calls).length;
    }
  }
  return total;
}

function toNineCharAlnumId(rawId: string, idxFallback: number): string {
  const alnum = String(rawId || "").replace(/[^a-zA-Z0-9]/g, "");
  if (alnum.length === 9) return alnum;
  let hash = 5381 + idxFallback;
  for (let i = 0; i < rawId.length; i++) {
    hash = ((hash << 5) + hash + rawId.charCodeAt(i)) >>> 0;
  }
  const base36 = hash.toString(36).replace(/[^a-z0-9]/gi, "");
  return `${alnum}${base36}call00000`.slice(0, 9);
}

function flattenToolHistoryForSynthesis(messages: ChatMessage[]): ChatMessage[] {
  const hasToolHistory = messages.some((m) => m.role === "tool" || (m.role === "assistant" && m.tool_calls?.length));
  if (!hasToolHistory) return messages;

  const out: ChatMessage[] = [];
  const toolBlocks: string[] = [];

  for (const m of messages) {
    if (m.role === "system" || m.role === "user") {
      if (toolBlocks.length > 0) {
        out.push({
          role: "user",
          content: `[EVIDENCIA RECOPILADA POR LAS HERRAMIENTAS]:\n\n${toolBlocks.join("\n\n---\n\n")}`,
        });
        toolBlocks.length = 0;
      }
      out.push(m);
    } else if (m.role === "assistant") {
      if (m.tool_calls && m.tool_calls.length > 0) {
        continue;
      }
      if (m.content) out.push({ role: "assistant", content: m.content });
    } else if (m.role === "tool") {
      toolBlocks.push(`[Resultado ${m.name}]:\n${m.content}`);
    }
  }

  if (toolBlocks.length > 0) {
    out.push({
      role: "user",
      content: `[EVIDENCIA RECOPILADA POR LAS HERRAMIENTAS]:\n\n${toolBlocks.join("\n\n---\n\n")}\n\nCon base en esta evidencia verificada, redacta ahora la respuesta técnica final para el técnico. NO emitas llamadas a herramientas ni etiquetas XML.`,
    });
  }

  return out;
}

export function trimMessagesForProvider(
  messages: ChatMessage[],
  maxChars: number,
  forSynthesis = false
): ChatMessage[] {
  const source = forSynthesis ? flattenToolHistoryForSynthesis(messages) : messages;
  const idMap = new Map<string, string>();
  let idSeq = 0;
  const mapId = (raw: string) => {
    if (!idMap.has(raw)) idMap.set(raw, toNineCharAlnumId(raw, ++idSeq));
    return idMap.get(raw)!;
  };

  const clone: ChatMessage[] = source.map((m) => {
    if (m.role === "assistant") {
      return {
        role: "assistant",
        content: typeof m.content === "string" ? m.content : "",
        ...(Array.isArray(m.tool_calls) && m.tool_calls.length > 0
          ? {
              tool_calls: m.tool_calls.map((tc) => ({
                ...tc,
                id: mapId(tc.id),
                function: { ...tc.function },
              })),
            }
          : {}),
      };
    }
    if (m.role === "tool") {
      return {
        ...m,
        tool_call_id: mapId(m.tool_call_id),
      };
    }
    return { ...m };
  });

  if (measureMessagesChars(clone) <= maxChars) return clone;

  // Compact older tool results first (keep the newest 2 tool messages intact)
  const toolIndices: number[] = [];
  clone.forEach((m, i) => {
    if (m.role === "tool") toolIndices.push(i);
  });
  for (const idx of toolIndices.slice(0, Math.max(0, toolIndices.length - 2))) {
    const msg = clone[idx];
    if (msg.role === "tool" && msg.content.length > 700) {
      msg.content = `${msg.content.slice(0, 700).trimEnd()}\n[...resultado previo compactado...]`;
    }
  }
  if (measureMessagesChars(clone) <= maxChars) return clone;

  // Compress system prompt while preserving header + tail (case transcript)
  const sysIdx = clone.findIndex((m) => m.role === "system");
  if (sysIdx !== -1) {
    const sys = clone[sysIdx];
    if (sys.role === "system" && typeof sys.content === "string") {
      const overflow = measureMessagesChars(clone) - maxChars;
      const targetSys = Math.max(2500, sys.content.length - overflow - 300);
      if (sys.content.length > targetSys) {
        sys.content = compressSystemPrompt(sys.content, targetSys) || sys.content.slice(0, targetSys);
      }
    }
  }
  if (measureMessagesChars(clone) <= maxChars) return clone;

  // Drop oldest middle turns (never drop system or the latest user/tool tail)
  const lastUserIdx = (() => {
    for (let i = clone.length - 1; i >= 0; i--) {
      if (clone[i].role === "user") return i;
    }
    return clone.length - 1;
  })();

  const pruned: ChatMessage[] = [];
  for (let i = 0; i < clone.length; i++) {
    if (i === sysIdx || i >= lastUserIdx) {
      pruned.push(clone[i]);
    }
  }
  return pruned;
}

function parseXmlToolCallsFromText(text: string): { calls: ToolCall[]; remainingText: string } {
  const calls: ToolCall[] = [];
  const xmlRe = /<tool_call>\s*<function=([a-zA-Z0-9_]+)>([\s\S]*?)<\/function>\s*<\/tool_call>/gi;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = xmlRe.exec(text)) !== null) {
    const fnName = m[1].trim();
    const inner = m[2];
    const params: Record<string, unknown> = {};
    const paramRe = /<parameter=([a-zA-Z0-9_]+)>([\s\S]*?)<\/parameter>/gi;
    let pm: RegExpExecArray | null;
    while ((pm = paramRe.exec(inner)) !== null) {
      const k = pm[1].trim();
      const vRaw = pm[2].trim();
      try {
        params[k] = vRaw.startsWith("[") || vRaw.startsWith("{") ? JSON.parse(vRaw) : vRaw;
      } catch {
        params[k] = vRaw;
      }
    }
    calls.push({
      id: toNineCharAlnumId(`xml_${Date.now()}_${++idx}`, idx),
      type: "function",
      function: { name: fnName, arguments: JSON.stringify(params) },
    });
  }
  const remainingText = text
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, "")
    .replace(/<tool_call>[\s\S]*$/gi, "")
    .trim();
  return { calls, remainingText };
}

function normalizeToolCalls(rawCalls: any): ToolCall[] {
  if (!Array.isArray(rawCalls)) return [];
  const valid: ToolCall[] = [];
  for (let i = 0; i < rawCalls.length; i++) {
    const tc = rawCalls[i];
    const name = String(tc?.function?.name || tc?.name || "").trim();
    if (!name) continue;
    const rawArgs = tc?.function?.arguments ?? tc?.arguments ?? "{}";
    const argsStr =
      typeof rawArgs === "string"
        ? rawArgs.trim() || "{}"
        : JSON.stringify(rawArgs || {});
    valid.push({
      id: toNineCharAlnumId(String(tc?.id || `call_${Date.now()}_${i}`), i),
      type: "function",
      function: {
        name,
        arguments: argsStr,
      },
    });
  }
  return valid;
}

/**
 * Ejecuta un turno nativo con Tool Calling sobre proveedores gratuitos compatibles con OpenAI.
 */
export async function generateToolTurn(opts: ToolTurnOptions): Promise<ToolTurnResult | null> {
  const rawChain = await getToolCallingChain();
  if (rawChain.length === 0) return null;

  const {
    messages,
    tools = [],
    toolChoice = "auto",
    temperature = 0.25,
    maxTokens = 2600,
    timeoutMs = 24_000,
    preferredModelKey,
  } = opts;

  const cooldownKeyFor = (m: ResolvedModel) => `${m.provider}#${m.keyIdx ?? 0}/${m.modelo}`;
  const healthy = rawChain.filter((m) => !isModelCooledDown(cooldownKeyFor(m)));
  const cooled = rawChain.filter((m) => isModelCooledDown(cooldownKeyFor(m)));

  let ordered = [...healthy, ...cooled];
  if (preferredModelKey) {
    const prefIdx = ordered.findIndex((m) => cooldownKeyFor(m) === preferredModelKey);
    if (prefIdx > 0 && !isModelCooledDown(preferredModelKey)) {
      const [pref] = ordered.splice(prefIdx, 1);
      ordered = [pref, ...ordered];
    }
  }

  const deadline = Date.now() + timeoutMs;
  const safeMaxTokens = Math.min(Math.max(256, maxTokens), 4096);
  const forSynthesis = toolChoice === "none" || tools.length === 0;

  for (const m of ordered) {
    const remaining = deadline - Date.now();
    if (remaining < 2200) break;

    const modelKey = cooldownKeyFor(m);
    const isCloudflare =
      m.provider === "67d3697263e070f885c00bb2aff07a0c" ||
      m.provider === "cloudflare" ||
      m.baseUrl.includes("api.cloudflare.com");
    const charLimit = m.provider === "groq" ? 18_500 : isCloudflare ? 22_000 : 28_000;
    const preparedMessages = trimMessagesForProvider(messages, charLimit, forSynthesis);

    const payload: Record<string, unknown> = {
      model: m.modelo,
      messages: preparedMessages,
      temperature,
      max_tokens: safeMaxTokens,
    };
    if (tools.length > 0 && toolChoice !== "none") {
      payload.tools = tools;
      payload.tool_choice = "auto";
    }
    if (m.provider === "nvidia") {
      payload.chat_template_kwargs = { enable_thinking: false };
    }

    const t0 = Date.now();
    try {
      const res = await fetch(`${m.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${m.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(Math.min(remaining, 13_000)),
      });

      if (!res.ok) {
        const errTxt = await res.text().catch(() => "");
        if (res.status !== 413) {
          markModelFailure(modelKey, res.status);
        }
        console.warn(
          `[ai-tools] ${modelKey} status ${res.status} (${Date.now() - t0}ms): ${errTxt.slice(0, 140)}`
        );
        continue;
      }

      const data = await res.json();
      const choice = data?.choices?.[0];
      const msg = choice?.message;
      const rawContent = typeof msg?.content === "string" ? msg.content : "";
      const noThink = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
      let toolCalls = normalizeToolCalls(msg?.tool_calls);
      let cleanContent = noThink;

      if (noThink.includes("<tool_call>")) {
        const parsedXml = parseXmlToolCallsFromText(noThink);
        cleanContent = parsedXml.remainingText;
        if (!forSynthesis && toolCalls.length === 0 && parsedXml.calls.length > 0) {
          toolCalls = parsedXml.calls;
        }
      }

      if (toolCalls.length === 0 && !cleanContent) {
        markModelFailure(modelKey);
        console.warn(`[ai-tools] ${modelKey} devolvió respuesta vacía -> siguiente`);
        continue;
      }

      markModelSuccess(modelKey);
      return {
        content: cleanContent,
        toolCalls,
        modelo: m.modelo,
        provider: m.provider,
        modelKey,
        finishReason: choice?.finish_reason,
      };
    } catch (e: any) {
      markModelFailure(modelKey);
      console.warn(`[ai-tools] Excepción en ${modelKey} (${Date.now() - t0}ms): ${e?.message}`);
    }
  }

  return null;
}
