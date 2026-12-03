import { getProviderKey, type ToolDefinition } from "@/lib/ai/config";
import {
  addTechMemory,
  executeTechCaseAction,
  getClientPriorCasesSummary,
  queryInventoryForAssistant,
  queryWarrantiesAndClientHistory,
  type TechAppliedAction,
  type TechResource,
  type TechResourceKind,
} from "@/lib/tech-assistant-agent";

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  domain: string;
  isPdf: boolean;
}

export interface VideoSearchResult {
  title: string;
  url: string;
  channel?: string | null;
  duration?: string | null;
  snippet?: string;
  image?: string | null;
}

export interface MatchedCaseRecord {
  id: string;
  shortId: string;
  resolverName: string;
  equipmentLabel: string;
  faultSummary: string;
}

export interface MatchedManualRecord {
  docName: string;
}

export class RunEvidenceCollector {
  webResults = new Map<string, WebSearchResult>();
  videoResults = new Map<string, VideoSearchResult>();
  readUrls = new Set<string>();
  curatedResources: TechResource[] = [];
  matchedCases = new Map<string, MatchedCaseRecord>();
  matchedManuals = new Map<string, MatchedManualRecord>();
  appliedActions: TechAppliedAction[] = [];
  toolCallCount = 0;

  registerWebResult(item: WebSearchResult): void {
    const key = normalizeUrlKey(item.url);
    if (!key) return;
    if (!this.webResults.has(key)) {
      this.webResults.set(key, item);
    }
  }

  registerVideoResult(item: VideoSearchResult): void {
    const key = normalizeUrlKey(item.url);
    if (!key) return;
    if (!this.videoResults.has(key)) {
      this.videoResults.set(key, item);
    }
  }
}

export interface ToolExecutionContext {
  serviceClient: any;
  agentEmail: string;
  caseId?: string | null;
  clientPhone?: string | null;
  clientName?: string | null;
  primaryBrand?: string | null;
  primaryModel?: string | null;
  collector: RunEvidenceCollector;
  memorySavedInFastPath?: boolean;
}

export function normalizeUrlKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    u.hash = "";
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const pathname = u.pathname.replace(/\/+$/, "") || "/";
    return `${u.protocol}//${host}${pathname}${u.search}`;
  } catch {
    return String(rawUrl || "").trim().replace(/[#?].*$/, "").replace(/\/+$/, "").toLowerCase();
  }
}

function getDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "web";
  }
}

const JUNK_DOMAINS = [
  "scribd.com",
  "studocu.com",
  "coursehero.com",
  "slideshare.net",
  "issuu.com",
  "calameo.com",
  "pinterest.",
  "temu.com",
  "aliexpress.",
  "alibaba.",
  "mercadolibre.",
  "amazon.",
  "ebay.",
  "walmart.",
  "tiktok.com",
  "facebook.com",
  "instagram.com",
  "x.com",
  "twitter.com",
];

function isJunkUrl(rawUrl: string): boolean {
  const dom = getDomain(rawUrl);
  return JUNK_DOMAINS.some((j) => dom.includes(j));
}

function extractYoutubeId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (host.includes("youtu.be")) {
      return u.pathname.replace(/^\/+/, "").split("/")[0] || null;
    }
    if (host.includes("youtube.com")) {
      const v = u.searchParams.get("v");
      if (v) return v;
      const parts = u.pathname.split("/").filter(Boolean);
      if ((parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") && parts[1]) {
        return parts[1];
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}

function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host || host === "localhost" || host === "0.0.0.0" || host === "::1" || host.endsWith(".local") || host.endsWith(".internal")) {
      return false;
    }
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const a = Number(ipv4[1]);
      const b = Number(ipv4[2]);
      if (a === 127 || a === 10 || a === 0) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
    }
    if (host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) return false;
    return true;
  } catch {
    return false;
  }
}

// ── Cache de páginas web y PDFs leídos (30 min, máx 60 entradas) ──
const docReadCache = new Map<string, { at: number; title: string; text: string; isPdf: boolean }>();
const DOC_CACHE_TTL_MS = 30 * 60_000;
const DOC_CACHE_MAX = 60;

function stripHtmlToText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle = titleMatch ? titleMatch[1] : "";
  const decode = (s: string) =>
    s
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n) || 32));

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<(?:nav|footer|aside)[^>]*>[\s\S]*?<\/(?:nav|footer|aside)>/gi, " ")
    .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article|br)\s*>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const lines = decode(cleaned)
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length >= 3);

  return {
    title: decode(rawTitle).replace(/\s+/g, " ").trim().slice(0, 140),
    text: lines.join("\n"),
  };
}

function selectRelevantPassages(fullText: string, searchTerms: string[], maxChars = 3400): string {
  const lines = fullText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length >= 3);

  if (lines.length === 0) return "";
  const cleanTerms = searchTerms
    .map((t) => t.toLowerCase().trim())
    .filter((t) => t.length >= 2);

  if (cleanTerms.length === 0) {
    return lines.join("\n").slice(0, maxChars).trim();
  }

  // Score chunks of 4 lines together so multi-step instructions stay intact
  const scoredIndices: { idx: number; score: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const lower = lines[i].toLowerCase();
    let score = 0;
    for (const term of cleanTerms) {
      if (lower.includes(term)) score += term.length >= 5 ? 3 : 2;
    }
    if (/^\d+[.)]\s|paso\s+\d+|step\s+\d+/i.test(lines[i])) score += 0.5;
    if (score > 0) scoredIndices.push({ idx: i, score });
  }

  if (scoredIndices.length === 0) {
    return `[Los términos exactos (${cleanTerms.join(", ")}) no aparecieron literalmente en este documento. Extracto inicial:]\n${lines
      .join("\n")
      .slice(0, maxChars - 140)}`;
  }

  scoredIndices.sort((a, b) => b.score - a.score || a.idx - b.idx);
  const picked = new Set<number>();
  // Keep first 3 lines as document header
  for (let h = 0; h < Math.min(3, lines.length); h++) picked.add(h);

  for (const hit of scoredIndices.slice(0, 12)) {
    for (let offset = -1; offset <= 3; offset++) {
      const k = hit.idx + offset;
      if (k >= 0 && k < lines.length) picked.add(k);
    }
  }

  const ordered = Array.from(picked).sort((a, b) => a - b);
  const out: string[] = [];
  let len = 0;
  let prev = -1;
  for (const idx of ordered) {
    if (prev !== -1 && idx > prev + 1) {
      out.push("...");
      len += 4;
    }
    const ln = lines[idx];
    if (len + ln.length + 1 > maxChars) break;
    out.push(ln);
    len += ln.length + 1;
    prev = idx;
  }

  return out.join("\n").trim();
}

// ── Caché ligero de casos resueltos del taller y manuales internos (2h en RAM para minimizar Egress) ──
interface IndexedCase {
  id: string;
  shortId: string;
  resolverName: string;
  marca: string;
  modelo: string;
  equipmentLabel: string;
  title: string;
  problema: string;
  resolucion: string;
  techSteps: string;
  techLoaded?: boolean;
  abandoned?: boolean;
  corpus: string;
}

interface IndexedDocChunk {
  docName: string;
  content: string;
  corpus: string;
}

const WORKSHOP_CACHE_TTL_MS = 2 * 60 * 60_000;
let workshopIndexCache: { at: number; cases: IndexedCase[]; chunks: IndexedDocChunk[] } | null = null;
const ABANDONMENT_RE = /cerrad[oa]\s+por\s+(?:inactividad|falta\s+de\s+respuesta)|no\s+se\s+recibi[oó]\s+respuesta/i;

async function getWorkshopIndex(serviceClient: any): Promise<{ cases: IndexedCase[]; chunks: IndexedDocChunk[] }> {
  if (workshopIndexCache && Date.now() - workshopIndexCache.at < WORKSHOP_CACHE_TTL_MS) {
    return workshopIndexCache;
  }

  // Solo columnas ligeras (~0.60 MB total en vez de ~12.18 MB con histcliente/histtecnico completos)
  const selectCols = "id, title, marca, modelo, problema, resolucion, assigned_to, es_test";
  const [c1, c2, agentsRes, d1] = await Promise.all([
    serviceClient
      .from("sek_cases")
      .select(selectCols)
      .in("estado", ["cerrado", "resuelto"])
      .order("closed_at", { ascending: false })
      .range(0, 999),
    serviceClient
      .from("sek_cases")
      .select(selectCols)
      .in("estado", ["cerrado", "resuelto"])
      .order("closed_at", { ascending: false })
      .range(1000, 1999),
    serviceClient.from("sek_agent_config").select("email, nombre, apellido"),
    serviceClient.from("sek_doc_chunks").select("doc_name, content").range(0, 499),
  ]);

  let rawChunks: any[] = Array.isArray(d1.data) ? [...d1.data] : [];
  if (rawChunks.length === 500) {
    for (let offset = 500; offset < 2500; offset += 500) {
      const { data: extra } = await serviceClient
        .from("sek_doc_chunks")
        .select("doc_name, content")
        .range(offset, offset + 499);
      if (!Array.isArray(extra) || extra.length === 0) break;
      rawChunks.push(...extra);
      if (extra.length < 500) break;
    }
  }

  const agentMap = new Map<string, string>();
  for (const ag of agentsRes.data || []) {
    const full = [ag.nombre, ag.apellido].filter(Boolean).join(" ").trim();
    if (ag.email && full) agentMap.set(String(ag.email).toLowerCase().trim(), full);
  }

  const cases: IndexedCase[] = [];
  const seenIds = new Set<string>();
  const allRows = [...(c1.data || []), ...(c2.data || [])];

  for (const row of allRows) {
    if (!row?.id || seenIds.has(row.id) || row.es_test) continue;
    seenIds.add(row.id);

    const resolucion = String(row.resolucion || "").trim();
    const problemaRaw = String(row.problema || row.title || "").replace(/\s+/g, " ").trim();
    if (!resolucion && !problemaRaw && !row.marca && !row.modelo) continue;

    const resolverEmail = String(row.assigned_to || "").toLowerCase().trim();
    const resolverName = agentMap.get(resolverEmail) || (row.assigned_to ? String(row.assigned_to).split("@")[0] : "Taller Sekunet");
    const marca = String(row.marca || "").trim();
    const modelo = String(row.modelo || "").trim();
    const equipmentLabel = [marca, modelo].filter(Boolean).join(" ") || String(row.title || "Equipo").slice(0, 60);
    const problema = problemaRaw.slice(0, 220);

    cases.push({
      id: row.id,
      shortId: String(row.id).slice(0, 8),
      resolverName,
      marca,
      modelo,
      equipmentLabel,
      title: String(row.title || ""),
      problema,
      resolucion: resolucion.replace(/\s+/g, " ").slice(0, 320),
      techSteps: "",
      techLoaded: Boolean(resolucion),
      abandoned: false,
      corpus: `${marca} ${modelo} ${row.title || ""} ${problema} ${resolucion}`.toLowerCase(),
    });
  }

  const chunks: IndexedDocChunk[] = rawChunks
    .filter((d) => d?.doc_name && d?.content)
    .map((d) => ({
      docName: String(d.doc_name).trim(),
      content: String(d.content).trim(),
      corpus: `${d.doc_name} ${d.content}`.toLowerCase(),
    }));

  workshopIndexCache = { at: Date.now(), cases, chunks };
  return workshopIndexCache;
}

async function hydrateMatchedWorkshopCases(serviceClient: any, items: IndexedCase[]): Promise<IndexedCase[]> {
  const needIds = items.filter((c) => !c.techLoaded).map((c) => c.id);
  if (needIds.length > 0) {
    const { data: rows } = await serviceClient
      .from("sek_cases")
      .select("id, histtecnico")
      .in("id", needIds);

    const byId = new Map<string, any>((rows || []).map((r: any) => [String(r.id), r]));
    for (const c of items) {
      if (c.techLoaded) continue;
      const row = byId.get(String(c.id));
      const ht: any[] = Array.isArray(row?.histtecnico) ? row.histtecnico : [];
      const lastTexts = ht.slice(-2).map((m) => String(m?.content || m?.text || ""));
      c.abandoned = lastTexts.some((t) => ABANDONMENT_RE.test(t));
      const substantiveTech = ht
        .filter((m) => m && m.role !== "ia" && typeof (m.content || m.text) === "string")
        .map((m) => String(m.content || m.text).trim())
        .filter((t) => t.length >= 25 && !/bienvenido al soporte|ha sido un placer|algo m[aá]s en lo que/i.test(t));
      c.techSteps = substantiveTech.slice(-3).join(" | ").replace(/\s+/g, " ").slice(0, 420);
      if (c.techSteps) c.corpus = `${c.corpus} ${c.techSteps.toLowerCase()}`;
      c.techLoaded = true;
    }
  }
  return items.filter((c) => !c.abandoned && Boolean(c.resolucion || c.techSteps));
}

function tokenizeQuery(q: string): string[] {
  const stop = new Set([
    "como", "para", "este", "esta", "pero", "tiene", "tienen", "sobre", "caso",
    "cuando", "donde", "cual", "porque", "quiero", "hacer", "equipo", "favor",
    "with", "from", "that", "this", "what", "how", "the", "and", "for",
  ]);
  return Array.from(
    new Set(
      String(q || "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\-_.\s]/gu, " ")
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && !stop.has(t))
    )
  ).slice(0, 10);
}

// ── Definición pública de herramientas para el LLM ──
export const TECH_AGENT_TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Busca documentación oficial, manuales, fichas técnicas PDF, artículos de soporte y soluciones en Google. Usa consultas precisas en inglés para documentación técnica oficial de fabricantes (ej. Hikvision, ZKTeco, Dahua, Huawei, Ubiquiti) o en español si aplica.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Consulta de búsqueda limpia (ej. 'ZKTeco SpeedFace V5L clear admin privilege without menu' o 'iVMS-4200 auto-switch view tutorial').",
          },
          site_domain: {
            type: "string",
            description: "Opcional: dominio específico para restringir la búsqueda (ej. 'hikvision.com', 'zkteco.com', 'support.huawei.com').",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_webpage_or_pdf",
      description:
        "Descarga y lee el contenido real de una página web oficial, artículo KB o manual/ficha técnica en PDF encontrada en web_search. Úsala siempre antes de dar pasos exactos de menú, parámetros o especificaciones.",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "URL http/https completa obtenida de web_search.",
          },
          search_terms: {
            type: "array",
            items: { type: "string" },
            description: "Opcional: palabras clave para extraer los pasajes exactos del documento (ej. ['auto-switch', 'view', 'carousel']).",
          },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_youtube",
      description:
        "Busca videos tutoriales específicos en YouTube. Devuelve título, canal, duración, URL y descripción para que verifiques cuáles videos corresponden realmente al equipo y tema pedido.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Búsqueda específica para YouTube (ej. 'Hikvision iVMS 4200 auto switch view configuration' o 'ZKTeco SpeedFace V5L unlock admin').",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "attach_resources",
      description:
        "Adjunta tarjetas visuales verificadas (videos, PDFs, manuales o tutoriales) al panel de Recursos del técnico. SOLO pasa URLs exactas obtenidas en web_search o search_youtube que hayas verificado que sí coinciden con la consulta.",
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            description: "Lista de hasta 5 recursos verificados y 100% relevantes al tema.",
            items: {
              type: "object",
              properties: {
                url: { type: "string" },
                kind: {
                  type: "string",
                  enum: ["video", "datasheet", "manual", "tutorial", "foro", "oficial"],
                },
                title: { type: "string", description: "Título claro del recurso." },
              },
              required: ["url", "kind"],
            },
          },
        },
        required: ["items"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_workshop_cases",
      description:
        "Busca casos reales ya resueltos en el taller Sekunet para ver cómo otros técnicos solucionaron una falla o equipo similar.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Palabras clave de la falla o equipo." },
          brand: { type: "string", description: "Marca opcional." },
          model: { type: "string", description: "Modelo opcional." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_internal_manuals",
      description:
        "Busca en la base interna de manuales y documentos cargados por Sekunet.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Modelo o término técnico a buscar en manuales internos." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_inventory",
      description:
        "Consulta stock disponible, precios y modelos sustitutos en el inventario de Sekunet.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Producto, modelo o palabra clave." },
          brand: { type: "string" },
          model: { type: "string" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_warranties_and_history",
      description:
        "Consulta garantías/boletas RMA registradas y casos anteriores del mismo cliente.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Nombre, boleta RMA, serie o modelo." },
          brand_or_model: { type: "string" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "save_tech_memory",
      description:
        "Guarda una regla o aprendizaje permanente en la memoria del equipo SOLO cuando el técnico lo pida explícitamente.",
      parameters: {
        type: "object",
        properties: {
          rule: { type: "string", description: "Texto claro de la regla o procedimiento a recordar." },
          category: { type: "string" },
        },
        required: ["rule"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_case_record",
      description:
        "Agrega una nota interna o actualiza marca/modelo en el caso abierto en pantalla SOLO cuando el técnico lo solicite.",
      parameters: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["add_note", "update_equipment"] },
          note_text: { type: "string" },
          marca: { type: "string" },
          modelo: { type: "string" },
        },
        required: ["action"],
      },
    },
  },
];

// ── Ejecutor de herramientas ──
export async function executeAgentTool(
  toolName: string,
  rawArgs: string,
  ctx: ToolExecutionContext
): Promise<string> {
  let args: any = {};
  try {
    args = rawArgs ? JSON.parse(rawArgs) : {};
  } catch {
    args = {};
  }

  ctx.collector.toolCallCount++;

  switch (toolName) {
    case "web_search": {
      const serperKey = await getProviderKey("serper");
      if (!serperKey) return "Error: No hay API key de Serper configurada para búsqueda web.";

      const queryRaw = String(args.query || "").trim();
      if (!queryRaw) return "Error: Falta el parámetro 'query'.";
      const siteDomain = String(args.site_domain || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
      const finalQuery = siteDomain && !queryRaw.toLowerCase().includes("site:") ? `site:${siteDomain} ${queryRaw}` : queryRaw;

      try {
        const res = await fetch("https://google.serper.dev/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-API-KEY": serperKey },
          body: JSON.stringify({ q: finalQuery, num: 8 }),
          signal: AbortSignal.timeout(7000),
        });
        if (!res.ok) return `Búsqueda fallida (HTTP ${res.status}). Prueba reformular o usar otra herramienta.`;
        const data = await res.json();
        const organic: any[] = Array.isArray(data?.organic) ? data.organic : [];
        const clean = organic.filter((o) => o?.link && !isJunkUrl(String(o.link))).slice(0, 6);

        if (clean.length === 0) {
          return `Sin resultados limpios para "${finalQuery}". Reformula la búsqueda con otros términos o quita site_domain.`;
        }

        const lines: string[] = [];
        clean.forEach((item, idx) => {
          const url = String(item.link);
          const title = String(item.title || url).replace(/\s+/g, " ").trim();
          const snippet = String(item.snippet || "").replace(/\s+/g, " ").trim().slice(0, 220);
          const domain = getDomain(url);
          const isPdf = /\.pdf($|\?)/i.test(url) || String(item.title || "").toLowerCase().includes("[pdf]");
          ctx.collector.registerWebResult({ title, url, snippet, domain, isPdf });
          lines.push(`[${idx + 1}] ${title}${isPdf ? " [PDF]" : ""}\nURL: ${url}\nFuente: ${domain}\nResumen: ${snippet}`);
        });

        return lines.join("\n\n").slice(0, 3200);
      } catch (e: any) {
        return `Error en búsqueda web: ${e?.message || "timeout"}`;
      }
    }

    case "read_webpage_or_pdf": {
      const url = String(args.url || "").trim();
      if (!url || !isSafePublicHttpUrl(url)) {
        return "Error: URL inválida o no permitida.";
      }
      if (isJunkUrl(url)) {
        return "Dominio bloqueado por ser paywall o tienda sin documentación técnica.";
      }
      const searchTerms: string[] = Array.isArray(args.search_terms)
        ? args.search_terms.map((s: any) => String(s || "").trim()).filter(Boolean).slice(0, 8)
        : [];

      const cacheKey = normalizeUrlKey(url);
      let cachedDoc = docReadCache.get(cacheKey);
      if (!cachedDoc || Date.now() - cachedDoc.at >= DOC_CACHE_TTL_MS) {
        try {
          const res = await fetch(url, {
            method: "GET",
            redirect: "follow",
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
              Accept: "text/html,application/pdf,text/plain;q=0.9,*/*;q=0.8",
            },
            signal: AbortSignal.timeout(7000),
          });
          if (!res.ok) {
            await res.body?.cancel().catch(() => {});
            return `No se pudo abrir la URL (HTTP ${res.status}). Prueba otra URL de web_search.`;
          }
          const finalUrl = res.url || url;
          if (!isSafePublicHttpUrl(finalUrl)) {
            await res.body?.cancel().catch(() => {});
            return "Redirección hacia host no permitido.";
          }
          const contentLen = Number(res.headers.get("content-length") || 0);
          if (contentLen > 4_500_000) {
            await res.body?.cancel().catch(() => {});
            return "El archivo supera el límite de 4.5 MB para lectura rápida.";
          }

          const ct = (res.headers.get("content-type") || "").toLowerCase();
          const arrBuf = await res.arrayBuffer();
          if (arrBuf.byteLength > 4_500_000 || arrBuf.byteLength < 32) {
            return "Archivo vacío o demasiado pesado para extraer en línea.";
          }

          const buf = Buffer.from(arrBuf);
          const isPdf = ct.includes("pdf") || /\.pdf($|\?)/i.test(finalUrl) || buf.subarray(0, 5).toString("ascii") === "%PDF-";

          let docTitle = getDomain(url);
          let rawText = "";

          if (isPdf) {
            // @ts-ignore pdf-parse ships untyped JS
            const pdfMod: any = await import("pdf-parse/lib/pdf-parse.js").catch(() => import("pdf-parse"));
            const pdfParse = pdfMod.default || pdfMod;
            const parsed = await pdfParse(buf);
            rawText = String(parsed?.text || "").trim();
            docTitle = url.split("/").pop()?.replace(/\?.*$/, "") || "Documento PDF";
          } else {
            const html = buf.toString("utf8");
            const extracted = stripHtmlToText(html);
            docTitle = extracted.title || getDomain(url);
            rawText = extracted.text;
          }

          if (!rawText) {
            return "La página no devolvió texto legible (puede requerir JavaScript o estar protegida). Prueba otra URL.";
          }

          cachedDoc = { at: Date.now(), title: docTitle, text: rawText.slice(0, 60_000), isPdf };
          if (docReadCache.size >= DOC_CACHE_MAX) {
            const oldest = docReadCache.keys().next().value;
            if (oldest) docReadCache.delete(oldest);
          }
          docReadCache.set(cacheKey, cachedDoc);
        } catch (e: any) {
          return `Error leyendo documento (${e?.message || "timeout"}). Prueba otra fuente.`;
        }
      }

      ctx.collector.readUrls.add(cacheKey);
      ctx.collector.registerWebResult({
        title: cachedDoc.title,
        url,
        snippet: cachedDoc.text.slice(0, 180),
        domain: getDomain(url),
        isPdf: cachedDoc.isPdf,
      });

      const excerpt = selectRelevantPassages(cachedDoc.text, searchTerms, 3200);
      return `Documento: ${cachedDoc.title} (${cachedDoc.isPdf ? "PDF" : "Web"})\nURL: ${url}\n\n${excerpt}`.slice(0, 3400);
    }

    case "search_youtube": {
      const serperKey = await getProviderKey("serper");
      if (!serperKey) return "Error: No hay API key de Serper configurada.";

      const query = String(args.query || "").trim();
      if (!query) return "Error: Falta el parámetro 'query'.";

      const items: VideoSearchResult[] = [];
      const seenVid = new Set<string>();

      const pushVideo = (rawUrl: string, title: string, channel?: string, duration?: string, snippet?: string) => {
        const vid = extractYoutubeId(rawUrl);
        if (!vid || seenVid.has(vid)) return;
        seenVid.add(vid);
        const cleanUrl = `https://www.youtube.com/watch?v=${vid}`;
        const entry: VideoSearchResult = {
          title: String(title || "Video YouTube").replace(/\s*-\s*YouTube\s*$/i, "").trim(),
          url: cleanUrl,
          channel: channel || null,
          duration: duration || null,
          snippet: snippet ? String(snippet).replace(/\s+/g, " ").trim().slice(0, 180) : undefined,
          image: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        };
        items.push(entry);
        ctx.collector.registerVideoResult(entry);
      };

      try {
        const vidRes = await fetch("https://google.serper.dev/videos", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-API-KEY": serperKey },
          body: JSON.stringify({ q: query, num: 8 }),
          signal: AbortSignal.timeout(6500),
        });
        if (vidRes.ok) {
          const data = await vidRes.json();
          for (const v of Array.isArray(data?.videos) ? data.videos : []) {
            if (v?.link) pushVideo(v.link, v.title, v.channel, v.duration, v.snippet);
          }
        }
      } catch {
        /* intentar respaldo organic site:youtube.com */
      }

      if (items.length < 2) {
        try {
          const orgRes = await fetch("https://google.serper.dev/search", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-API-KEY": serperKey },
            body: JSON.stringify({ q: `site:youtube.com ${query}`, num: 6 }),
            signal: AbortSignal.timeout(6500),
          });
          if (orgRes.ok) {
            const data = await orgRes.json();
            for (const o of Array.isArray(data?.organic) ? data.organic : []) {
              if (o?.link) pushVideo(o.link, o.title, undefined, undefined, o.snippet);
            }
          }
        } catch {
          /* ignore */
        }
      }

      if (items.length === 0) {
        return `No se encontraron videos en YouTube para "${query}". Prueba con términos más cortos o en inglés.`;
      }

      return items
        .slice(0, 6)
        .map(
          (v, idx) =>
            `[${idx + 1}] ${v.title}${v.channel ? ` | Canal: ${v.channel}` : ""}${v.duration ? ` | Duración: ${v.duration}` : ""}\nURL: ${v.url}${v.snippet ? `\nDescripción: ${v.snippet}` : ""}`
        )
        .join("\n\n")
        .slice(0, 3000);
    }

    case "attach_resources": {
      const reqItems: any[] = Array.isArray(args.items) ? args.items : [];
      if (reqItems.length === 0) return "No se indicaron recursos para adjuntar.";

      let added = 0;
      const seenKeys = new Set(ctx.collector.curatedResources.map((r) => normalizeUrlKey(r.url)));
      const validKinds = new Set<TechResourceKind>(["video", "datasheet", "manual", "tutorial", "foro", "oficial"]);

      for (const raw of reqItems.slice(0, 6)) {
        const rawUrl = String(raw?.url || "").trim();
        const key = normalizeUrlKey(rawUrl);
        if (!key || seenKeys.has(key)) continue;

        const vidHit = ctx.collector.videoResults.get(key);
        const webHit = ctx.collector.webResults.get(key);
        if (!vidHit && !webHit) continue; // Rechazar URLs inventadas que no vinieron de las herramientas

        const kind: TechResourceKind = validKinds.has(raw?.kind)
          ? raw.kind
          : vidHit
            ? "video"
            : webHit?.isPdf
              ? "datasheet"
              : "oficial";

        if (vidHit) {
          ctx.collector.curatedResources.push({
            title: String(raw?.title || vidHit.title).slice(0, 140),
            url: vidHit.url,
            snippet: vidHit.snippet,
            kind: kind === "tutorial" ? "video" : kind,
            image: vidHit.image || null,
            domain: "youtube.com",
            duration: vidHit.duration || null,
            channel: vidHit.channel || null,
          });
        } else if (webHit) {
          ctx.collector.curatedResources.push({
            title: String(raw?.title || webHit.title).slice(0, 140),
            url: webHit.url,
            snippet: webHit.snippet,
            kind,
            domain: webHit.domain,
            isPdf: webHit.isPdf,
          });
        }

        seenKeys.add(key);
        added++;
      }

      return added > 0
        ? `Se adjuntaron ${added} recurso(s) verificados al panel del técnico.`
        : "Ninguna URL coincidió exactamente con resultados obtenidos de web_search o search_youtube.";
    }

    case "search_workshop_cases": {
      const q = [args.brand, args.model, args.query].filter(Boolean).join(" ").trim();
      const tokens = tokenizeQuery(q);
      if (tokens.length === 0) return "Indica palabras clave, marca o modelo para buscar en casos del taller.";

      const minMatches = tokens.length >= 2 ? 2 : 1;
      const { cases } = await getWorkshopIndex(ctx.serviceClient);
      const candidates = cases
        .filter((c) => !c.abandoned)
        .map((c) => {
          let score = 0;
          let matchedTokens = 0;
          for (const tk of tokens) {
            if (c.corpus.includes(tk)) {
              matchedTokens++;
              score += c.modelo.toLowerCase().includes(tk) ? 4 : c.marca.toLowerCase().includes(tk) ? 2 : 3;
            }
          }
          return { c, score, matchedTokens };
        })
        .filter((x) => x.matchedTokens >= minMatches && x.score >= 4)
        .sort((a, b) => b.score - a.score)
        .slice(0, 12)
        .map((x) => x.c);

      const hydrated = await hydrateMatchedWorkshopCases(ctx.serviceClient, candidates);
      const scored = hydrated.slice(0, 5);

      if (scored.length === 0) {
        return `No se encontraron casos cerrados realmente similares en Sekunet para "${q}".`;
      }

      const lines = scored.map((c) => {
        ctx.collector.matchedCases.set(c.id, {
          id: c.id,
          shortId: c.shortId,
          resolverName: c.resolverName,
          equipmentLabel: c.equipmentLabel,
          faultSummary: (c.problema || "Soporte técnico").replace(/[()]/g, "").slice(0, 90),
        });
        return `• Caso #${c.shortId} (${c.resolverName}) | Equipo: ${c.equipmentLabel}\n  Problema: ${c.problema || "n/a"}\n  Solución: ${c.resolucion || c.techSteps}`;
      });
      return lines.join("\n\n").slice(0, 3000);
    }

    case "search_internal_manuals": {
      const q = String(args.query || "").trim();
      const tokens = tokenizeQuery(q);
      if (tokens.length === 0) return "Indica qué término o modelo buscar en manuales internos.";

      const minMatches = tokens.length >= 2 ? 2 : 1;
      const { chunks } = await getWorkshopIndex(ctx.serviceClient);
      const scored = chunks
        .map((ch) => {
          let score = 0;
          let matchedTokens = 0;
          for (const tk of tokens) {
            if (ch.corpus.includes(tk)) {
              matchedTokens++;
              score += ch.docName.toLowerCase().includes(tk) ? 3 : 2;
            }
          }
          return { ch, score, matchedTokens };
        })
        .filter((x) => x.matchedTokens >= minMatches && x.score >= 4)
        .sort((a, b) => b.score - a.score)
        .slice(0, 4);

      if (scored.length === 0) {
        return `No hay fragmentos en la base interna de manuales para "${q}".`;
      }

      return scored
        .map(({ ch }) => {
          ctx.collector.matchedManuals.set(ch.docName.toLowerCase(), { docName: ch.docName });
          return `Manual: ${ch.docName}\nContenido: ${ch.content.replace(/\s+/g, " ").slice(0, 650)}`;
        })
        .join("\n\n")
        .slice(0, 3000);
    }

    case "search_inventory": {
      const q = String(args.query || "").trim();
      const res = await queryInventoryForAssistant(
        ctx.serviceClient,
        q,
        args.brand || ctx.primaryBrand || undefined,
        args.model || ctx.primaryModel || undefined
      );
      return res || `Sin coincidencias exactas en sek_inventario para "${q}".`;
    }

    case "search_warranties_and_history": {
      const q = String(args.query || "").trim();
      const [prior, warranties] = await Promise.all([
        getClientPriorCasesSummary(ctx.serviceClient, ctx.clientPhone, ctx.caseId),
        queryWarrantiesAndClientHistory(ctx.serviceClient, {
          queryText: q,
          phone: ctx.clientPhone,
          clientName: ctx.clientName,
          currentCaseId: ctx.caseId,
          primaryModel: args.brand_or_model || ctx.primaryModel || undefined,
        }),
      ]);
      const combined = [prior ? `Casos previos del teléfono:\n${prior}` : "", warranties].filter(Boolean).join("\n\n");
      return combined || `No se encontraron boletas de garantía ni casos previos para "${q}".`;
    }

    case "save_tech_memory": {
      if (ctx.memorySavedInFastPath) {
        return "La regla ya fue guardada en memoria en este turno.";
      }
      const rule = String(args.rule || "").trim();
      if (!rule) return "Error: Falta el texto de la regla.";
      const res = await addTechMemory(ctx.serviceClient, {
        text: rule,
        category: args.category ? String(args.category) : "general",
        author: ctx.agentEmail,
      });
      ctx.collector.appliedActions.push({
        type: "save_memory",
        summary: res.ok ? `Memoria guardada: "${rule.slice(0, 80)}"` : "No se pudo guardar en memoria",
        ok: res.ok,
      });
      return res.ok ? `Regla guardada en memoria del equipo: "${rule}"` : "Error guardando regla en memoria.";
    }

    case "update_case_record": {
      if (!ctx.caseId) return "Error: No hay ningún caso abierto en pantalla.";
      const action = args.action === "update_equipment" ? "update_equipment" : "add_note";
      const applied = await executeTechCaseAction(ctx.serviceClient, {
        caseId: ctx.caseId,
        agentEmail: ctx.agentEmail,
        action,
        noteText: args.note_text,
        marca: args.marca,
        modelo: args.modelo,
      });
      ctx.collector.appliedActions.push(applied);
      return applied.summary;
    }

    default:
      return `Herramienta desconocida: ${toolName}`;
  }
}
