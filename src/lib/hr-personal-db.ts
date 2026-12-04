// src/lib/hr-personal-db.ts
// Conector de solo lectura hacia el sistema externo de Acción de Personal (Supabase HR)
// con caché en memoria para proteger latencia y egress.

export type HrLeaveKind = "vacaciones" | "permiso" | "incapacidad" | "otro";
export type HrApprovalStatus = "approved" | "pending" | "rejected";

export interface HrLeaveAction {
  id: number;
  cedula: string;
  nombre: string;
  matchedEmail: string | null;
  tipoAccion: string;
  kind: HrLeaveKind;
  fechaRige: string; // YYYY-MM-DD
  fechaHasta: string; // YYYY-MM-DD
  totalDias: number;
  estadoRaw: string;
  status: HrApprovalStatus;
  approvedBy: string | null;
}

interface HrCachePayload {
  forms: Omit<HrLeaveAction, "matchedEmail">[];
  emailByNormName: Map<string, string>;
  expires: number;
}

let hrCache: HrCachePayload | null = null;
const HR_CACHE_TTL_MS = 300000; // 5 minutos

export function normalizeHrName(input: string | null | undefined): string {
  return String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function classifyLeaveKind(tipoAccion: string): HrLeaveKind {
  const t = normalizeHrName(tipoAccion);
  if (t.includes("vacacion")) return "vacaciones";
  if (t.includes("incapacidad") || t.includes("medic")) return "incapacidad";
  if (t.includes("permiso") || t.includes("licencia") || t.includes("ausencia") || t.includes("asueto")) {
    return "permiso";
  }
  return "otro";
}

function classifyApprovalStatus(estado: string): HrApprovalStatus {
  const s = normalizeHrName(estado);
  if (
    s.includes("completad") ||
    s.includes("aprobad") ||
    s.includes("autorizad") ||
    s.includes("finalizad")
  ) {
    return "approved";
  }
  if (s.includes("rechaz") || s.includes("denegad") || s.includes("anulad") || s.includes("cancel")) {
    return "rejected";
  }
  return "pending";
}

function isValidYmd(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.trim());
}

/**
 * Obtiene las acciones de personal (vacaciones, permisos, incapacidades) desde el Supabase HR.
 * Nunca selecciona columnas de firma base64 para minimizar ancho de banda.
 */
async function fetchHrSnapshot(forceRefresh = false): Promise<HrCachePayload> {
  if (!forceRefresh && hrCache && Date.now() < hrCache.expires) {
    return hrCache;
  }

  const baseUrl = (process.env.HR_SUPABASE_URL || "").replace(/\/+$/, "");
  const serviceKey = process.env.HR_SUPABASE_SERVICE_ROLE_KEY || "";

  if (!baseUrl || !serviceKey) {
    return { forms: [], emailByNormName: new Map(), expires: Date.now() + 60000 };
  }

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };

  try {
    const [formsRes, profilesRes] = await Promise.all([
      fetch(
        `${baseUrl}/rest/v1/formularios?select=id,cedula,nombre,tipo_accion,fecha_rige,fecha_hasta,total_dias,estado,nombre_jefatura,nombre_recursos_humanos&order=fecha_rige.desc&limit=500`,
        { headers, cache: "no-store" }
      ),
      fetch(
        `${baseUrl}/rest/v1/perfiles?select=email,nombre,activo&limit=200`,
        { headers, cache: "no-store" }
      ),
    ]);

    const formsRaw = formsRes.ok ? ((await formsRes.json()) as any[]) : [];
    const profilesRaw = profilesRes.ok ? ((await profilesRes.json()) as any[]) : [];

    const emailByNormName = new Map<string, string>();
    for (const p of Array.isArray(profilesRaw) ? profilesRaw : []) {
      const norm = normalizeHrName(p?.nombre);
      const em = String(p?.email || "").toLowerCase().trim();
      if (norm && em) emailByNormName.set(norm, em);
    }

    const forms: Omit<HrLeaveAction, "matchedEmail">[] = [];
    for (const r of Array.isArray(formsRaw) ? formsRaw : []) {
      if (!isValidYmd(r?.fecha_rige)) continue;
      const start = r.fecha_rige.trim();
      const end = isValidYmd(r?.fecha_hasta) && r.fecha_hasta.trim() >= start ? r.fecha_hasta.trim() : start;
      const tipo = String(r?.tipo_accion || "Permiso").trim();
      const estado = String(r?.estado || "Pendiente").trim();
      const approvedBy =
        [r?.nombre_jefatura, r?.nombre_recursos_humanos].filter(Boolean).join(" / ").trim() || null;

      forms.push({
        id: Number(r.id) || 0,
        cedula: String(r?.cedula || "").trim(),
        nombre: String(r?.nombre || "").trim(),
        tipoAccion: tipo,
        kind: classifyLeaveKind(tipo),
        fechaRige: start,
        fechaHasta: end,
        totalDias: Number(r?.total_dias) || 1,
        estadoRaw: estado,
        status: classifyApprovalStatus(estado),
        approvedBy,
      });
    }

    const payload: HrCachePayload = {
      forms,
      emailByNormName,
      expires: Date.now() + HR_CACHE_TTL_MS,
    };
    hrCache = payload;
    return payload;
  } catch (err) {
    console.error("[hr-personal-db] Error querying HR Supabase:", err);
    return hrCache || { forms: [], emailByNormName: new Map(), expires: Date.now() + 60000 };
  }
}

export function personMatchesAgent(
  hrNombre: string,
  agentName: string | null | undefined,
  agentEmail: string | null | undefined,
  emailByNormName: Map<string, string>
): boolean {
  const normHr = normalizeHrName(hrNombre);
  if (!normHr) return false;

  const cleanEmail = (agentEmail || "").toLowerCase().trim();
  const mappedEmail = emailByNormName.get(normHr);
  if (mappedEmail && cleanEmail && mappedEmail === cleanEmail) return true;

  const normAgent = normalizeHrName(agentName);
  if (normAgent) {
    if (normHr === normAgent) return true;
    const hrTokens = normHr.split(" ").filter((t) => t.length >= 2);
    const agTokens = normAgent.split(" ").filter((t) => t.length >= 2);
    if (agTokens.length >= 2 && agTokens.every((t) => hrTokens.includes(t))) return true;
    if (hrTokens.length >= 2 && hrTokens.every((t) => agTokens.includes(t))) return true;
    const overlap = agTokens.filter((t) => hrTokens.includes(t));
    if (overlap.length >= 2) return true;
  }

  // Fallback por correo (ej. cbatista -> cesar ... batista)
  if (cleanEmail && cleanEmail.includes("@")) {
    const local = cleanEmail.split("@")[0].replace(/[^a-z]/g, "");
    const hrTokens = normHr.split(" ").filter(Boolean);
    if (local.length >= 4 && hrTokens.length >= 2) {
      const firstInitialMatches = hrTokens[0].startsWith(local[0]);
      const surnamePart = local.slice(1);
      if (firstInitialMatches && surnamePart.length >= 4 && hrTokens.some((t) => t.includes(surnamePart))) {
        return true;
      }
    }
  }

  return false;
}

export async function getHrLeavesForAgent(params: {
  agentEmail: string;
  agentName?: string | null;
  forceRefresh?: boolean;
}): Promise<HrLeaveAction[]> {
  const snap = await fetchHrSnapshot(params.forceRefresh);
  return snap.forms
    .filter((f) => personMatchesAgent(f.nombre, params.agentName, params.agentEmail, snap.emailByNormName))
    .map((f) => ({ ...f, matchedEmail: params.agentEmail.toLowerCase().trim() }));
}

export async function getHrLeavesMappedForAgents(
  agents: Array<{ email: string; name: string }>,
  forceRefresh = false
): Promise<{
  byEmail: Map<string, HrLeaveAction[]>;
  configured: boolean;
}> {
  const configured = Boolean(process.env.HR_SUPABASE_URL && process.env.HR_SUPABASE_SERVICE_ROLE_KEY);
  const byEmail = new Map<string, HrLeaveAction[]>();
  if (!configured) return { byEmail, configured: false };

  const snap = await fetchHrSnapshot(forceRefresh);
  for (const ag of agents) {
    const cleanEmail = ag.email.toLowerCase().trim();
    const list = snap.forms
      .filter((f) => personMatchesAgent(f.nombre, ag.name, cleanEmail, snap.emailByNormName))
      .map((f) => ({ ...f, matchedEmail: cleanEmail }));
    byEmail.set(cleanEmail, list);
  }
  return { byEmail, configured: true };
}
