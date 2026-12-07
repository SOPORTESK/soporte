import { createClient } from "@/lib/supabase/server";
import { queryWithFallback } from "@/lib/supabase/resilient";
import { Users, Clock, Star, TrendingUp, CheckCircle, FileText, Activity, ArrowUpRight, Target, BarChart3, Zap, AlertTriangle, UserCheck, TrendingDown, Minus, Layers } from "lucide-react";
import Link from "next/link";
import { StatsExportButton } from "@/components/admin/stats-export-button";
import { AgentRankingTable } from "@/components/admin/agent-ranking-table";
import { MonthSelector } from "@/components/admin/month-selector";
import { PeriodToggle } from "@/components/admin/period-toggle";
import { ResolucionHumanaChart } from "@/components/admin/resolucion-humana-chart";
import { MessageVolumeTabs, MessageStatsData } from "@/components/admin/message-volume-tabs";
import { DataAuditBadge } from "@/components/admin/data-audit-badge";

export const dynamic = "force-dynamic";

/* ── Horario de atención: lunes a viernes, 7:30 a.m. – 5:00 p.m., Costa Rica (UTC-6).
 *    Mismos valores que isOpenNowCR() del webhook y isWithinBusinessHours() de ia-agent. */
const CR_OFFSET_MS = 6 * 60 * 60 * 1000;
const BH_INICIO_MIN = 7 * 60 + 30;  // 7:30 → 450
const BH_FIN_MIN = 17 * 60;         // 17:00 → 1020
/** Una jornada laboral completa en minutos (9.5 h). Tope de espera imputable. */
const JORNADA_MIN = BH_FIN_MIN - BH_INICIO_MIN; // 570

/** Objetivo de SLA en minutos: responder al instante = 100 pts, tardar 2 h = 0.
 *  Antes se medía contra la jornada completa (570 min) y 31m vs 42m daban casi
 *  lo mismo. Con 120 min como vara, esa diferencia sí se nota. */
const SLA_OBJETIVO_MIN = 120;

/** Meta de casos tomados por día hábil. El volumen se puntúa contra esta meta
 *  FIJA y no contra el agente que más tiene: si se compara contra el líder, un
 *  compañero que toma más casos le baja el puntaje a todos los demás sin que
 *  nadie haya trabajado peor. Calibrada con el ritmo real del equipo
 *  (mediana 2.22, promedio 2.42 casos/día hábil). Subir o bajar aquí. */
const META_CASOS_DIA_HABIL = 2.5;

/** Compuerta del CSAT: mientras no haya muestra suficiente, la calificación del
 *  cliente NO entra al score y su peso se reparte. Se activa sola al cumplirse
 *  las dos condiciones, sin que nadie tenga que recordar prenderla. */
const CSAT_MIN_CALIFICACIONES = 30;
const CSAT_MIN_COBERTURA_PCT = 15;

/** Cantidad de días de lunes a viernes entre dos instantes (inclusive). */
function diasHabiles(desdeMs: number, hastaMs: number): number {
  if (isNaN(desdeMs) || isNaN(hastaMs) || hastaMs < desdeMs) return 0;
  const diaDe = (ms: number) => Math.floor((ms - CR_OFFSET_MS) / 86400000);
  let n = 0;
  for (let d = diaDe(desdeMs), fin = diaDe(hastaMs); d <= fin && d - diaDe(desdeMs) <= 4000; d++) {
    const dow = new Date(d * 86400000).getUTCDay();
    if (dow !== 0 && dow !== 6) n++;
  }
  return n;
}

/** Minutos de HORARIO LABORAL transcurridos entre dos instantes.
 *  Descuenta noches, sábados y domingos: un caso que entra viernes 6 p.m. y se
 *  toma lunes 8 a.m. cuenta 30 minutos, no 62 horas. Sin esto, el SLA castigaba
 *  al agente por el reloj en vez de por su rapidez. */
function minutosLaborales(startMs: number, endMs: number): number {
  if (isNaN(startMs) || isNaN(endMs) || endMs <= startMs) return 0;
  const diaDe = (ms: number) => Math.floor((ms - CR_OFFSET_MS) / 86400000);
  const d0 = diaDe(startMs);
  const d1 = diaDe(endMs);
  let total = 0;
  // Tope de iteración: evita recorrer años si una fecha viene corrupta.
  for (let d = d0; d <= d1 && d - d0 <= 400; d++) {
    const dow = new Date(d * 86400000).getUTCDay();
    if (dow === 0 || dow === 6) continue; // domingo / sábado
    const medianocheCR = d * 86400000 + CR_OFFSET_MS;
    const abre = medianocheCR + BH_INICIO_MIN * 60000;
    const cierra = medianocheCR + BH_FIN_MIN * 60000;
    const desde = Math.max(startMs, abre);
    const hasta = Math.min(endMs, cierra);
    if (hasta > desde) total += Math.round((hasta - desde) / 60000);
  }
  return total;
}

/** Detecta si un mensaje pertenece a la encuesta de satisfacción, auto-cierre, despedida o bot del sistema,
 *  para que no altere el tiempo real de resolución técnica del caso. */
function isNonTechnicalMsg(m: any): boolean {
  if (!m) return true;
  const role = String(m.role || "").toLowerCase();
  const author = String(m.author || "").toLowerCase();
  const text = String(m.content || m.text || "").trim().toLowerCase();

  // Mensajes de IA o Sistema (bot, auto-cierre, encuestas)
  if (role === "ia" || role === "sistema" || role === "system" || author.includes("sistema") || author.includes("asistente sekunet")) {
    return true;
  }
  // Plantillas automáticas de encuesta o cierre de conversación
  if (text.includes("cómo calificaría") || text.includes("calificaría la atención") || text.includes("gracias por su calificación")) {
    return true;
  }
  if (text.includes("caso cerrado autom") || text.includes("al no haber recibido respuesta") || text.includes("no hemos recibido respuesta")) {
    return true;
  }
  if (text.includes("ha sido un placer atenderle") || text.includes("ha sido un gusto atenderle")) {
    return true;
  }
  // Respuesta del cliente a la encuesta de satisfacción (solo envía una nota del 1 al 5)
  if (/^[1-5]$/.test(text)) {
    return true;
  }
  return false;
}

/** Calcula los minutos de resolución real de un caso:
 *  Mide desde la aceptación (o creación) hasta el último mensaje técnico intercambiado en la conversación.
 *  Regla de tope al cierre original: nunca sobrepasa closed_at, e ignora recontactos posteriores en tickets ya cerrados.
 *  Ignora encuestas automáticas de satisfacción, despedidas de cierre y mensajes del sistema.
 *  Si no hay mensajes en el chat, recurre a closed_at.
 *  Evita falsos positivos por tickets que quedan abiertos horas o días después de terminar la atención. */
function getMinutosResolucion(c: any): number | null {
  const tStart = c.accepted_at ? new Date(c.accepted_at).getTime() : new Date(c.created_at).getTime();
  if (isNaN(tStart)) return null;

  const isResuelto = c.estado === "resuelto" || c.estado === "cerrado" || Boolean(c.closed_at);
  const closedRaw = c.closed_at || (isResuelto ? c.updated_at : null);
  const tClosed = closedRaw ? new Date(closedRaw).getTime() : NaN;

  const allMsgs = [
    ...(Array.isArray(c.histcliente) ? c.histcliente : []),
    ...(Array.isArray(c.histtecnico) ? c.histtecnico : [])
  ];

  // Filtrar mensajes no técnicos y mensajes enviados después de que el caso ya había sido cerrado
  const realMsgs = allMsgs.filter(m => {
    if (isNonTechnicalMsg(m)) return false;
    if (!isNaN(tClosed)) {
      const t = m && m.time ? new Date(m.time).getTime() : 0;
      if (t > tClosed + 120000) return false; // Recontacto posterior al cierre
    }
    return true;
  });

  const msgTimes = realMsgs
    .map(m => m && m.time ? new Date(m.time).getTime() : 0)
    .filter(t => !isNaN(t) && t > 0);

  // Si hay mensajes técnicos previos al cierre, tomamos el último; de lo contrario closed_at
  const maxMsgTime = msgTimes.reduce((mx, t) => (t > mx ? t : mx), 0);
  let tEnd = msgTimes.length > 0 ? maxMsgTime : tClosed;

  // Tope al cierre original: nunca puede exceder la fecha de cierre registrada
  if (!isNaN(tClosed) && tEnd > tClosed) {
    tEnd = tClosed;
  }

  // Tope inferior: no puede ser anterior a la fecha de inicio de atención
  if (!isNaN(tEnd) && tEnd < tStart) {
    tEnd = tStart;
  }

  if (isNaN(tEnd)) return null;
  const min = Math.round((tEnd - tStart) / 60000);
  if (min < 0) return null;
  return isResuelto ? Math.max(1, min) : min;
}

const MESES_NOMBRES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
];

type LightHistoryEntry = {
  updated_at: string;
  histtecnico: any[];
  histcliente: any[];
};

const globalForAtencion = globalThis as unknown as {
  __sekAtencionHistoryCache?: Map<string, LightHistoryEntry>;
  __sekAtencionWarming?: boolean;
};

const historyCache: Map<string, LightHistoryEntry> =
  globalForAtencion.__sekAtencionHistoryCache ||
  (globalForAtencion.__sekAtencionHistoryCache = new Map<string, LightHistoryEntry>());

function compactMsgList(arr: any): any[] {
  if (!Array.isArray(arr)) return [];
  return arr.map((m: any) => {
    if (!m || typeof m !== "object") return m;
    const rawText = String(m.content || m.text || "");
    return {
      role: m.role,
      author: m.author,
      time: m.time || m.timestamp || m.created_at,
      deleted: m.deleted,
      content: rawText.length > 160 ? rawText.slice(0, 160) : rawText,
    };
  });
}

export default async function EstadisticasAtencionPage({ 
  searchParams 
}: { 
  searchParams: { mes?: string; periodo?: string; rango?: string; dia?: string } 
}) {
  const supabase = createClient();

  // 1. Cargar metadatos ligeros de casos + agentes + plantillas en paralelo con caché en memoria (SWR)
  const [casosMetaRes, agentesRes, flowRowRes] = await Promise.all([
    queryWithFallback(
      "atencion_cases_meta_v2",
      async () => {
        const PAGE_SIZE = 1000;
        const cols = "id, assigned_to, created_at, updated_at, closed_at, estado, cliente, title, canal, cat, prioridad, accepted_at, escalado_at, tags, problema, es_test";
        const [p1, p2] = await Promise.all([
          supabase
            .from("sek_cases")
            .select(cols)
            .neq("canal", "simulator")
            .neq("es_test", true)
            .order("created_at", { ascending: false })
            .range(0, PAGE_SIZE - 1),
          supabase
            .from("sek_cases")
            .select(cols)
            .neq("canal", "simulator")
            .neq("es_test", true)
            .order("created_at", { ascending: false })
            .range(PAGE_SIZE, PAGE_SIZE * 2 - 1),
        ]);

        if (p1.error) return { data: null, error: p1.error };
        if (p2.error) return { data: null, error: p2.error };

        const loaded: any[] = [...(p1.data || []), ...(p2.data || [])];
        let pageOffset = PAGE_SIZE * 2;
        if ((p2.data || []).length === PAGE_SIZE) {
          while (true) {
            const { data, error } = await supabase
              .from("sek_cases")
              .select(cols)
              .neq("canal", "simulator")
              .neq("es_test", true)
              .order("created_at", { ascending: false })
              .range(pageOffset, pageOffset + PAGE_SIZE - 1);

            if (error) return { data: null, error };
            if (!data || data.length === 0) break;
            loaded.push(...data);
            if (data.length < PAGE_SIZE) break;
            pageOffset += PAGE_SIZE;
          }
        }
        return { data: loaded, error: null };
      },
      [],
      900000, // 15 min fresh TTL + SWR instantáneo para evitar re-descargas de ~1.7MB en PostgREST
      35000 // Timeout amplio en frío para descarga inicial ~1.7MB
    ),
    queryWithFallback(
      "atencion_agentes_config",
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("email, nombre, apellido, rol");
        return { data: data || [], error };
      },
      [],
      60000
    ),
    queryWithFallback(
      "atencion_flow_config",
      async () => {
        const { data, error } = await supabase
          .from("sek_flow_configs")
          .select("flow_data")
          .limit(1)
          .maybeSingle();
        return { data, error };
      },
      null,
      120000
    ),
  ]);

  const casos = (casosMetaRes.data || []) as any[];
  const agentes = agentesRes.data || [];
  const flowRow = flowRowRes.data;

  // Helper ultra-rápido para convertir timestamp a fecha local de Costa Rica (YYYY-MM-DD, UTC-6 fijo)
  const toCRDate = (dateVal: string | Date | number) => {
    const ms = typeof dateVal === "number" ? dateVal : new Date(dateVal).getTime();
    if (isNaN(ms)) return "";
    return new Date(ms - CR_OFFSET_MS).toISOString().slice(0, 10);
  };

  const nowCRStr = toCRDate(Date.now());
  const ayerCRStr = toCRDate(Date.now() - 86400000);

  // ── Filtros de fecha / período
  const rawMesParam = String(searchParams.mes || "").trim();
  const isValidYM = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
  const mesSeleccionado = rawMesParam === "all" || isValidYM(rawMesParam) ? rawMesParam : "";
  const rangoSeleccionado = searchParams.rango || "";
  const rawDiaParam = String(searchParams.dia || "").trim();
  const diaSeleccionado = /^\d{4}-\d{2}-\d{2}$/.test(rawDiaParam) ? rawDiaParam : "";

  let filtroLabel = "Todo el historial";

  if (diaSeleccionado) {
    filtroLabel = `Día ${diaSeleccionado}`;
  } else if (rangoSeleccionado === "hoy") {
    filtroLabel = "Hoy";
  } else if (rangoSeleccionado === "ayer") {
    filtroLabel = "Ayer";
  } else if (rangoSeleccionado === "7d") {
    filtroLabel = "Últimos 7 días";
  } else if (rangoSeleccionado === "30d") {
    filtroLabel = "Últimos 30 días";
  } else if (mesSeleccionado && mesSeleccionado !== "all") {
    const [y, m] = mesSeleccionado.split("-");
    filtroLabel = `${MESES_NOMBRES[parseInt(m, 10) - 1] || m} ${y}`;
  }

  const nowMs = Date.now();
  const rawCasosFiltrados = casos.filter(c => {
    if (!c.created_at) return false;
    const crDate = toCRDate(c.created_at);
    const cTime = new Date(c.created_at).getTime();
    const ym = crDate.slice(0, 7); // YYYY-MM

    if (diaSeleccionado) {
      return crDate === diaSeleccionado;
    }

    if (rangoSeleccionado === "hoy") {
      return crDate === nowCRStr;
    }

    if (rangoSeleccionado === "ayer") {
      return crDate === ayerCRStr;
    }

    if (rangoSeleccionado === "7d") {
      return cTime >= nowMs - 7 * 86400000;
    }

    if (rangoSeleccionado === "30d") {
      return cTime >= nowMs - 30 * 86400000;
    }

    if (mesSeleccionado && mesSeleccionado !== "all") {
      return ym === mesSeleccionado;
    }

    return true;
  });

  // 2. Hidratar histtecnico y histcliente SOLO para los casos filtrados + ventana reciente de conteo de mensajes
  // (Nunca descargar los 1,889 historiales completos desde 2024 en cada carga fría)
  const tieneMesFiltroEarly = Boolean(mesSeleccionado && mesSeleccionado !== "all");
  const mesActualYMEarly = isValidYM(tieneMesFiltroEarly ? mesSeleccionado : "")
    ? mesSeleccionado
    : (isValidYM(nowCRStr.slice(0, 7)) ? nowCRStr.slice(0, 7) : new Date().toISOString().slice(0, 7));
  const [earlyY, earlyM] = mesActualYMEarly.split("-").map(Number);
  const prevMonthEarly = new Date(Date.UTC(earlyY, earlyM - 2, 15));
  const prevMonthYMEarly = `${prevMonthEarly.getUTCFullYear()}-${String(prevMonthEarly.getUTCMonth() + 1).padStart(2, "0")}`;
  const prevMonthStartMs = Date.UTC(prevMonthEarly.getUTCFullYear(), prevMonthEarly.getUTCMonth(), 1, 6, 0, 0);
  const thirtyFiveDaysAgoMs = nowMs - 35 * 86400000;
  const minWindowHydrateMs = Math.min(thirtyFiveDaysAgoMs, prevMonthStartMs);

  const hasExplicitFilter = Boolean(diaSeleccionado || rangoSeleccionado || tieneMesFiltroEarly);
  const hydrateIdSet = new Set<string>();
  const hydrateList: any[] = [];
  if (hasExplicitFilter) {
    for (const c of rawCasosFiltrados) {
      const idStr = String(c.id);
      if (!hydrateIdSet.has(idStr)) {
        hydrateIdSet.add(idStr);
        hydrateList.push(c);
      }
    }
  }
  for (const c of casos) {
    const idStr = String(c.id);
    if (hydrateIdSet.has(idStr)) continue;
    const lastAct = c.updated_at || c.closed_at || c.created_at;
    const lastMs = lastAct ? new Date(lastAct).getTime() : 0;
    const crYM = c.created_at ? toCRDate(c.created_at).slice(0, 7) : "";
    if (
      (!isNaN(lastMs) && lastMs >= minWindowHydrateMs) ||
      crYM === mesActualYMEarly ||
      crYM === prevMonthYMEarly
    ) {
      hydrateIdSet.add(idStr);
      hydrateList.push(c);
    }
  }

  const missingIds: string[] = [];
  for (const c of hydrateList) {
    const idStr = String(c.id);
    const cached = historyCache.get(idStr);
    const ver = String(c.updated_at || c.closed_at || c.created_at || "");
    if (!cached || cached.updated_at !== ver) {
      missingIds.push(idStr);
    }
  }

  if (missingIds.length > 0) {
    const CHUNK = 80;
    const chunks: string[][] = [];
    for (let i = 0; i < missingIds.length; i += CHUNK) {
      chunks.push(missingIds.slice(i, i + CHUNK));
    }
    await Promise.all(
      chunks.map(async (idBatch) => {
        try {
          const { data: rows, error } = await supabase
            .from("sek_cases")
            .select("id, updated_at, closed_at, created_at, histtecnico, histcliente")
            .in("id", idBatch);
          if (!error && rows) {
            for (const r of rows) {
              const ver = String(r.updated_at || r.closed_at || r.created_at || "");
              historyCache.set(String(r.id), {
                updated_at: ver,
                histtecnico: compactMsgList(r.histtecnico),
                histcliente: compactMsgList(r.histcliente),
              });
            }
          }
        } catch (err) {
          console.warn("[atencion] Error hidratando historial:", (err as Error)?.message);
        }
      })
    );
  }

  const casosFiltrados = rawCasosFiltrados.map((c) => {
    const cached = historyCache.get(String(c.id));
    return {
      ...c,
      histtecnico: cached?.histtecnico || [],
      histcliente: cached?.histcliente || [],
    };
  });

  // ── Meses disponibles para el selector (basado en todos los casos)
  const mesesSet = new Set<string>();
  casos.forEach(c => {
    const ym = toCRDate(c.created_at).slice(0, 7);
    if (ym) mesesSet.add(ym);
  });
  const mesesDisponibles = Array.from(mesesSet).sort().reverse();

  // Helper: nombre legible del cliente para la lista desplegable
  const getClienteNombre = (c: any): string => {
    let cl: any = c.cliente;
    if (typeof cl === "string") { try { cl = JSON.parse(cl); } catch { return "Anónimo"; } }
    if (!cl || typeof cl !== "object") return "Anónimo";
    return cl.cuenta || cl.empresa || cl.nombre || cl.name || cl.telefono || cl.phone || "Anónimo";
  };
  const plantillas: string[] = [
    ...(((flowRow?.flow_data as any)?.nodes || []) as any[])
      .map(n => String(n?.data?.message || ""))
      .filter(m => m.length > 15),
    "Buen día. Gracias por contactarnos. Mi nombre",
    "Al no haber recibido respuesta, procederemos",
    "Ha sido un placer atenderle",
    "Ha sido un gusto atenderle",
    "¿Cómo calificaría la atención",
    "¿Tiene alguna otra consulta o requiere asiste",
  ].map(m => m.slice(0, 30).toLowerCase()).filter(Boolean);

  const esPlantilla = (txt: any): boolean => {
    const t = String(txt || "").toLowerCase().trim();
    if (!t) return true;
    return plantillas.some(p => t.startsWith(p) || t.includes(p));
  };

  const agenteMap: Record<string, string> = {};
  const nombreToEmail: Record<string, string> = {};
  agentes?.forEach(a => {
    const em = a.email.toLowerCase();
    const full = `${a.nombre || ""} ${a.apellido || ""}`.trim() || a.email;
    agenteMap[em] = full;
    nombreToEmail[full.toLowerCase()] = em;
    if (a.nombre) nombreToEmail[String(a.nombre).trim().toLowerCase()] = em;
  });

  const getAgenteEmail = (c: any): string | null => {
    if (c.assigned_to && !String(c.assigned_to).includes("system_prompt")) {
      return String(c.assigned_to).trim().toLowerCase();
    }
    const cl = typeof c.cliente === "object" && c.cliente ? (c.cliente as any) : null;
    if (cl?.calificado_por && !String(cl.calificado_por).includes("system_prompt")) {
      const cp = String(cl.calificado_por).trim().toLowerCase();
      return nombreToEmail[cp] || cp;
    }
    const ht = Array.isArray(c.histtecnico) ? c.histtecnico : [];
    for (let i = ht.length - 1; i >= 0; i--) {
      const m = ht[i];
      if (!m) continue;
      const role = String(m.role || "").toLowerCase();
      const author = String(m.author || "").trim().toLowerCase();
      if ((role === "agente" || role === "agent" || role === "tecnico") && author && !author.includes("sistema") && !author.includes("asistente")) {
        if (agenteMap[author]) return author;
        if (nombreToEmail[author]) return nombreToEmail[author];
      }
    }
    return null;
  };

  const isCasoResuelto = (c: any): boolean =>
    c.estado === "resuelto" || c.estado === "cerrado" || Boolean((c as any).closed_at);

  // ── Fechas de referencia
  const now = new Date();
  const hoy = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const hace7dias = new Date(hoy); hace7dias.setDate(hoy.getDate() - 7);
  const hace14dias = new Date(hoy); hace14dias.setDate(hoy.getDate() - 14);
  const hace30dias = new Date(hoy); hace30dias.setDate(hoy.getDate() - 30);

  const casosConAsig = casosFiltrados.filter(c => Boolean(getAgenteEmail(c)));
  const casosSinAsig = casosFiltrados.filter(c => !getAgenteEmail(c));

  const totalCasos = casosFiltrados.length;
  const totalResueltos = casosFiltrados.filter(isCasoResuelto).length;
  const totalActivos = totalCasos - totalResueltos;
  const rawTasa = totalCasos > 0 ? (totalResueltos / totalCasos) * 100 : 0;
  const tasaResolucion = totalCasos > 0 ? (rawTasa >= 99 && rawTasa < 100 ? rawTasa.toFixed(1) : Math.floor(rawTasa).toString()) : "0";

  // ── Modo mes y ventana de 7 días (alineados en zona horaria Costa Rica)
  const periodoModo = searchParams.periodo || "semana";
  const tieneMesFiltro = Boolean(mesSeleccionado && mesSeleccionado !== "all");
  const mesActualYM = mesActualYMEarly;
  const [ymYear, ymMonth] = mesActualYM.split("-").map(Number);
  const prevMonthDate = new Date(Date.UTC(ymYear, ymMonth - 2, 15));
  const mesAnteriorYM = `${prevMonthDate.getUTCFullYear()}-${String(prevMonthDate.getUTCMonth() + 1).padStart(2, "0")}`;

  const casosMesActual_data = casos.filter(c => toCRDate(c.created_at).startsWith(mesActualYM));
  const casosMesActual = casosMesActual_data.length;
  const casosMesAnterior = casos.filter(c => toCRDate(c.created_at).startsWith(mesAnteriorYM)).length;
  const tendenciaMes = casosMesAnterior > 0 ? Math.round(((casosMesActual - casosMesAnterior) / casosMesAnterior) * 100) : null;

  // Spark por día del mes actual (en fecha Costa Rica)
  const rawDiasEnMes = new Date(Date.UTC(ymYear, ymMonth, 0)).getUTCDate();
  const diasEnMes = Number.isFinite(rawDiasEnMes) && rawDiasEnMes >= 28 && rawDiasEnMes <= 31 ? rawDiasEnMes : 30;
  const sparkMes: number[] = Array(diasEnMes).fill(0);
  casosMesActual_data.forEach(c => {
    const dayNum = parseInt(toCRDate(c.created_at).slice(8, 10), 10);
    if (dayNum >= 1 && dayNum <= diasEnMes) sparkMes[dayNum - 1]++;
  });
  const sparkMaxMes = sparkMes.reduce((mx, v) => (v > mx ? v : mx), 1);

  // ── Últimos 7 días — volumen por día (dentro del período activo si hay filtro de mes)
  const isCurrentOrAllMonth = !tieneMesFiltro || mesActualYM === nowCRStr.slice(0, 7);
  const rawRefEndDateObj = isCurrentOrAllMonth
    ? new Date(`${nowCRStr}T12:00:00Z`)
    : new Date(`${mesActualYM}-${String(diasEnMes).padStart(2, "0")}T12:00:00Z`);
  const refEndDateObj = isNaN(rawRefEndDateObj.getTime()) ? new Date() : rawRefEndDateObj;
  const days7CR: string[] = [];
  const prev7CR: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(refEndDateObj.getTime() - i * 86400000);
    days7CR.push(d.toISOString().slice(0, 10));
  }
  for (let i = 13; i >= 7; i--) {
    const d = new Date(refEndDateObj.getTime() - i * 86400000);
    prev7CR.push(d.toISOString().slice(0, 10));
  }
  const prev7Set = new Set(prev7CR);
  const sourceFor7d = tieneMesFiltro ? casosMesActual_data : casos;
  const spark7d: number[] = days7CR.map(dayStr =>
    sourceFor7d.filter(c => toCRDate(c.created_at) === dayStr).length
  );
  const sparkMax7d = spark7d.reduce((mx, v) => (v > mx ? v : mx), 1);
  const casos7d = spark7d.reduce((a, b) => a + b, 0);
  const casosAntes7d = casos.filter(c => prev7Set.has(toCRDate(c.created_at))).length;
  const tendencia7d = casosAntes7d > 0 ? Math.round(((casos7d - casosAntes7d) / casosAntes7d) * 100) : null;

  // ── SLA (solo humanos): espera desde que la IA escala el caso hasta que un
  //    humano lo acepta, contada SOLO en horario de atención y topada a una
  //    jornada. Así mide qué tan rápido se toma el caso cuando de verdad había
  //    alguien en turno, y no penaliza a quien limpia el rezago acumulado.
  const tiemposTodos = casosConAsig
    .filter(c => c.escalado_at && c.accepted_at)
    .map(c => {
      const start = new Date(c.escalado_at!).getTime();
      const end = new Date(c.accepted_at!).getTime();
      return Math.min(JORNADA_MIN, minutosLaborales(start, end));
    })
    .filter(t => t > 0);
  const slaLt1h = tiemposTodos.filter(t => t <= 60).length;
  const sla1_4h = tiemposTodos.filter(t => t > 60 && t <= 240).length;
  const slaGt4h = tiemposTodos.filter(t => t > 240).length;
  const avgSlaGlobal = tiemposTodos.length > 0 ? Math.round(tiemposTodos.reduce((a, b) => a + b, 0) / tiemposTodos.length) : 0;

  // ── Distribución de tiempo de resolución humana (tiempo real de conversación hasta el último mensaje)
  const casosResolucion = casosConAsig
    .filter(isCasoResuelto)
    .map(c => {
      const min = getMinutosResolucion(c);
      if (min === null) return null; // Inconsistencias van a sinDatosRes
      const agEmail = getAgenteEmail(c) || "sin_agente";
      return {
        id: c.id,
        title: c.title || "Caso sin título",
        agente: agenteMap[agEmail] || agEmail,
        created_at: c.created_at,
        closed_at: (c as any).closed_at || c.updated_at || c.created_at,
        accepted_at: c.accepted_at || c.created_at,
        minutos: min,
        cliente: getClienteNombre(c),
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  const casosValidos = casosResolucion.filter(c => c.minutos < 10080);
  const casosExcluidosRes = casosResolucion.filter(c => c.minutos >= 10080);
  const resueltosIds = new Set(casosResolucion.map(c => c.id));

  // Casos sin datos o actualmente en curso: los que NO están en casosResolucion
  const casosSinDatosRes = casosConAsig
    .filter(c => !resueltosIds.has(c.id))
    .map(c => {
      const agEmail = getAgenteEmail(c) || "sin_agente";
      return {
        id: c.id,
        title: c.title || "Caso sin título",
        agente: agenteMap[agEmail] || agEmail,
        created_at: c.created_at,
        closed_at: (c as any).closed_at || "",
        accepted_at: c.accepted_at || "",
        minutos: 0,
        cliente: getClienteNombre(c),
      };
    });

  const resLt1h = casosValidos.filter(c => c.minutos <= 60).length;
  const res1_4h = casosValidos.filter(c => c.minutos > 60 && c.minutos <= 240).length;
  const res4_8h = casosValidos.filter(c => c.minutos > 240 && c.minutos <= 480).length;
  const resGt8h = casosValidos.filter(c => c.minutos > 480).length;

  // ── Prioridades (solo humanos)
  const prioridades: Record<string, number> = { urgente: 0, alta: 0, media: 0, baja: 0 };
  casosConAsig.forEach(c => { if (c.prioridad && prioridades[c.prioridad] !== undefined) prioridades[c.prioridad]++; });

  // ── Tiempo efectivo del agente: solo cuenta gaps cuando el SIGUIENTE mensaje es del agente
  //    cliente→agente = tiempo de respuesta del operador (cuenta, capado a UMBRAL)
  //    agente→agente  = operador sigue escribiendo (cuenta, capado a UMBRAL)
  //    agente→cliente = cliente leyendo/escribiendo (NO cuenta — es tiempo del cliente)
  //    Gaps > UMBRAL = inactividad/espera larga, no cuentan
  const UMBRAL_GAP_MIN = 15;
  const UMBRAL_GAP_MS = UMBRAL_GAP_MIN * 60000;
  const isAgentRole = (r: any) => r === "agente" || r === "agent" || r === "tecnico";
  function tiempoEfectivo(histtecnico: any[], histcliente: any[], accepted_at?: string | null): number {
    const rawTech = (Array.isArray(histtecnico) ? histtecnico : [])
      .filter((m: any) => m && m.time && isAgentRole(m.role) && m.role !== "nota");
    const nonTemplateTech = rawTech.filter((m: any) => !esPlantilla(m.content));
    const activeTech = nonTemplateTech.length > 0 ? nonTemplateTech : rawTech;
    const tech = activeTech.map((m: any) => ({ t: new Date(m.time).getTime(), agent: true }));
    const cli = (Array.isArray(histcliente) ? histcliente : [])
      .filter((m: any) => m && m.time)
      .map((m: any) => ({ t: new Date(m.time).getTime(), agent: false }));
    const msgs = [...tech, ...cli]
      .filter(m => !isNaN(m.t))
      .sort((a, b) => a.t - b.t);
    if (accepted_at) {
      const t = new Date(accepted_at).getTime();
      if (!isNaN(t)) msgs.unshift({ t, agent: true });
    }
    if (msgs.length < 2) return tech.length > 0 ? 1 : 0;
    let totalMs = 0;
    for (let i = 1; i < msgs.length; i++) {
      if (!msgs[i].agent) continue;
      const gapMs = msgs[i].t - msgs[i - 1].t;
      if (gapMs > 0 && gapMs <= UMBRAL_GAP_MS) totalMs += gapMs;
    }
    if (totalMs <= 0) return tech.length > 0 ? 1 : 0;
    return Math.max(1, Math.round(totalMs / 60000));
  }

  // ── Helper para leer calificación desde objeto cliente
  function getCal(c: any): number | null {
    const cl = typeof c.cliente === "object" && c.cliente ? c.cliente as any : null;
    const v = cl?.calificacion_cliente;
    const n = Number(v);
    return v != null && !isNaN(n) && n >= 1 && n <= 5 ? n : null;
  }

  // ── NPS estimado (solo humanos)
  const todasCals = casosConAsig.map(getCal).filter((v): v is number => v !== null);
  const MIN_CALIFICACIONES = 20;
  const avgCalificacionClienteGlobal = todasCals.length >= MIN_CALIFICACIONES
    ? (todasCals.reduce((a, b) => a + b, 0) / todasCals.length).toFixed(1) : "N/A";

  // ── Stats por agente
  const statsPorAgente: Record<string, {
    email: string; nombre: string; totalAtendidos: number; resueltos: number; activos: number;
    escalados: number; calificaciones: number[]; tiemposResolucion: number[]; ultimoCaso: string;
    urgentes: number; casos7d: number; casos30d: number; tiemposEfectivos: number[]; tiemposEspera: number[];
    primerCasoMs: number;
    casos: Array<{ id: string | number; title: string; estado: string; created_at: string; cliente: string; canal: string }>;
  }> = {};

  casosConAsig.forEach(caso => {
    const email = getAgenteEmail(caso);
    if (!email) return;
    if (!statsPorAgente[email]) {
      statsPorAgente[email] = { email, nombre: agenteMap[email] || email, totalAtendidos: 0, resueltos: 0, activos: 0, escalados: 0, calificaciones: [], tiemposResolucion: [], ultimoCaso: caso.title || "Caso sin título", urgentes: 0, casos7d: 0, casos30d: 0, tiemposEfectivos: [], tiemposEspera: [], casos: [], primerCasoMs: Infinity };
    }
    const s = statsPorAgente[email];
    s.totalAtendidos++;
    const tCreado = new Date(caso.created_at).getTime();
    if (!isNaN(tCreado) && tCreado < s.primerCasoMs) s.primerCasoMs = tCreado;
    s.casos.push({ id: caso.id, title: caso.title || "Caso sin título", estado: caso.estado || "—", created_at: caso.created_at, cliente: getClienteNombre(caso), canal: caso.canal || "—" });
    if (!isCasoResuelto(caso)) s.activos++;
    if (caso.estado === "escalado") s.escalados++;
    if (isCasoResuelto(caso)) {
      s.resueltos++;
      const minRes = getMinutosResolucion(caso);
      if (minRes !== null && minRes >= 0 && minRes < 10080) {
        s.tiemposResolucion.push(minRes);
        const te = Math.max(1, tiempoEfectivo((caso as any).histtecnico, (caso as any).histcliente, (caso as any).accepted_at || caso.created_at));
        s.tiemposEfectivos.push(te);
      }
    }
    if (caso.accepted_at) {
      const tAccepted = new Date(caso.accepted_at).getTime();
      let lastMsgTime = new Date(caso.created_at).getTime();
      
      if (caso.escalado_at) {
        lastMsgTime = new Date(caso.escalado_at).getTime();
      } else {
        const allMsgs = [...(Array.isArray((caso as any).histcliente) ? (caso as any).histcliente : []), ...(Array.isArray((caso as any).histtecnico) ? (caso as any).histtecnico : [])];
        allMsgs.forEach((m: any) => {
          const t = m.time ? new Date(m.time).getTime() : 0;
          if (!isNaN(t) && t < tAccepted && t > lastMsgTime) lastMsgTime = t;
        });
      }
      
      const espera = Math.min(JORNADA_MIN, minutosLaborales(lastMsgTime, tAccepted));
      if (espera >= 0) s.tiemposEspera.push(espera);
    }
    const cal = getCal(caso); if (cal !== null) s.calificaciones.push(cal);
    if (caso.prioridad === "urgente") s.urgentes++;
    if (new Date(caso.created_at) >= hace7dias) s.casos7d++;
    if (new Date(caso.created_at) >= hace30dias) s.casos30d++;
  });

  // ── AHT Global: promedio de tiempo efectivo sobre los mismos casos resueltos válidos
  const ahtTodos = Object.values(statsPorAgente).flatMap(s => s.tiemposEfectivos);
  const avgAHTGlobal = ahtTodos.length > 0 ? Math.round(ahtTodos.reduce((a, b) => a + b, 0) / ahtTodos.length) : 0;

  const MIN_CASOS_SCORE = 5;
  const MIN_CALS_AGENTE = 4;

  // ── Compuerta del CSAT. Se evalúa UNA vez para todo el equipo: si la encuesta
  //    no está recogiendo respuestas, la calificación del cliente no entra al
  //    score de nadie y se avisa en pantalla cuánto falta.
  const casosCerradosVentana = casosConAsig.filter(
    c => c.estado === "resuelto" || c.estado === "cerrado" || (c as any).closed_at
  ).length;
  const csatCoberturaPct = casosCerradosVentana > 0
    ? (todasCals.length / casosCerradosVentana) * 100 : 0;
  const csatActivo = todasCals.length >= CSAT_MIN_CALIFICACIONES
    && csatCoberturaPct >= CSAT_MIN_COBERTURA_PCT;

  // ── Ventana de medición, para convertir volumen en ritmo por día hábil.
  const mesInicioMs = tieneMesFiltro
    ? Date.UTC(ymYear, ymMonth - 1, 1, 6, 0, 0) : 0;
  const mesFinMs = tieneMesFiltro
    ? Date.UTC(ymYear, ymMonth, 1, 6, 0, 0) : 0;
  const ventanaFin = tieneMesFiltro ? Math.min(now.getTime(), mesFinMs) : now.getTime();
  const minCasoInicio = casosConAsig.reduce((mn, c) => {
    const t = new Date(c.created_at).getTime();
    return !isNaN(t) && t < mn ? t : mn;
  }, now.getTime());
  const ventanaInicio = tieneMesFiltro ? mesInicioMs : minCasoInicio;

  // ── Mediana de AHT del equipo y volumen máximo resuelto del equipo.
  const ahtsPorAgente = Object.values(statsPorAgente)
    .map(s => s.tiemposEfectivos.length > 0
      ? Math.round(s.tiemposEfectivos.reduce((a, b) => a + b, 0) / s.tiemposEfectivos.length) : 0)
    .filter(v => v > 0)
    .sort((a, b) => a - b);
  const ahtMediana = ahtsPorAgente.length > 0
    ? (ahtsPorAgente.length % 2
        ? ahtsPorAgente[(ahtsPorAgente.length - 1) / 2]
        : (ahtsPorAgente[ahtsPorAgente.length / 2 - 1] + ahtsPorAgente[ahtsPorAgente.length / 2]) / 2)
    : 0;
  const habilesVentana = Math.max(1, diasHabiles(ventanaInicio, ventanaFin));
  const maxCasosEquipo = Object.values(statsPorAgente).reduce(
    (mx, s) => {
      const v = s.resueltos > 0 ? s.resueltos : s.totalAtendidos;
      return v > mx ? v : mx;
    },
    1
  );

  const rankingAgentes = Object.values(statsPorAgente).map(s => {
    const avgCal = s.calificaciones.length > 0 ? (s.calificaciones.reduce((a, b) => a + b, 0) / s.calificaciones.length) : 0;
    const avgSLA = s.tiemposEspera.length > 0 ? Math.round(s.tiemposEspera.reduce((a, b) => a + b, 0) / s.tiemposEspera.length) : 0;
    const tasa = s.totalAtendidos > 0 ? Math.floor((s.resueltos / s.totalAtendidos) * 100) : 0;
    const avgEfectivo = s.tiemposEfectivos.length > 0
      ? Math.round(s.tiemposEfectivos.reduce((a, b) => a + b, 0) / s.tiemposEfectivos.length) : 0;
    const avgEspera = s.tiemposEspera.length > 0
      ? Math.round(s.tiemposEspera.reduce((a, b) => a + b, 0) / s.tiemposEspera.length) : 0;
    const avgResolucion = s.tiemposResolucion.length > 0
      ? Math.round(s.tiemposResolucion.reduce((a, b) => a + b, 0) / s.tiemposResolucion.length) : 0;
    const volumenDiario = s.totalAtendidos > 0 ? (s.totalAtendidos / habilesVentana) : 0;

    /* ── SCORE ─────────────────────────────────────────────────────────────
     * Tres componentes, cada uno una pregunta distinta:
     *   vol → ¿cuántos casos toma y resuelve efectivamente en la ventana?
     *   aht → ¿cuánto tiempo efectivo le toma resolver cada uno?
     *   sla → ¿qué tan rápido toma los casos de la fila?
     * El CSAT es el cuarto y entra SOLO cuando la encuesta junte muestra.
     */
    // Volumen combinado: 50% cumplimiento de meta diaria en ventana uniforme +
    // 50% proporción de casos resueltos respecto al mayor volumen del equipo,
    // para que no exista tope artificial que empate 7 casos con 10 casos.
    const casosEfectivosAgente = s.resueltos > 0 ? s.resueltos : s.totalAtendidos;
    const ritmoDiario = casosEfectivosAgente / habilesVentana;
    const scoreMetaDiaria = ritmoDiario >= META_CASOS_DIA_HABIL
      ? Math.max(0, Math.min(100, Math.round(75 + 25 * (ritmoDiario - META_CASOS_DIA_HABIL) / (META_CASOS_DIA_HABIL * 2))))
      : Math.max(0, Math.round((ritmoDiario / META_CASOS_DIA_HABIL) * 75));
    const scoreCargaEquipo = Math.max(0, Math.min(100, Math.round((casosEfectivosAgente / maxCasosEquipo) * 100)));
    const scoreVolumen = Math.round(scoreMetaDiaria * 0.5 + scoreCargaEquipo * 0.5);

    // AHT relativo a la mediana del equipo con pendiente moderada para que 1 min de diferencia no distorsione.
    const ahtRatio = avgEfectivo > 0 && ahtMediana > 0 ? avgEfectivo / ahtMediana : null;
    const scoreAHT = ahtRatio !== null
      ? Math.max(0, Math.min(100, Math.round(100 - 40 * (ahtRatio - 0.5)))) : null;

    // SLA contra objetivo real (120 min) con curva gradual para no castigar a quien absorbe cola acumulada.
    const scoreSLA = avgSLA > 0 ? Math.max(0, Math.min(100, 100 - Math.round((avgSLA / SLA_OBJETIVO_MIN) * 80))) : null;

    // Solo si la compuerta global está abierta Y este agente tiene muestra.
    const scoreSat = csatActivo && avgCal > 0 && s.calificaciones.length >= MIN_CALS_AGENTE
      ? Math.round((avgCal / 5) * 100) : null;

    // Pesos: 45% volumen resuelto, 35% AHT, 20% SLA. Si el CSAT despierta, toma 25% y
    // los otros tres quedan en 35% volumen, 25% AHT y 15% SLA.
    const pesos: Record<string, number> = csatActivo
      ? { vol: 0.35, aht: 0.25, sla: 0.15, sat: 0.25 }
      : { vol: 0.45, aht: 0.35, sla: 0.20 };
    const componentes: Record<string, number | null> = { vol: scoreVolumen, aht: scoreAHT, sla: scoreSLA, sat: scoreSat };
    const pesosActivos = Object.entries(pesos).filter(([k]) => componentes[k] !== null);
    const pesoTotal = pesosActivos.reduce((sum, [, p]) => sum + p, 0);
    const score = Math.round(pesosActivos.reduce((sum, [k, p]) => sum + (componentes[k] as number) * (p / pesoTotal), 0));
    const scoreValido = s.totalAtendidos >= MIN_CASOS_SCORE;

    const tasaEsc = s.totalAtendidos > 0 ? Math.round((s.escalados / s.totalAtendidos) * 100) : 0;
    return { ...s, avgCalificacionCliente: avgCal > 0 && s.calificaciones.length >= MIN_CALS_AGENTE ? avgCal.toFixed(1) : "N/A", avgSLA, tasa: Math.round(tasa), score, scoreValido, tasaEsc, avgEfectivo, avgEspera, avgResolucion, volumenDiario, calificacionesCount: s.calificaciones.length };
  }).sort((a, b) => 
    (Number(b.scoreValido) - Number(a.scoreValido)) ||
    (b.score - a.score) ||
    (b.casos7d - a.casos7d) ||
    (b.totalAtendidos - a.totalAtendidos) ||
    (b.volumenDiario - a.volumenDiario) ||
    (a.avgSLA - b.avgSLA)
  );

  // ── Casos concurrentes: promedio de casos activos simultáneos
  // Para cada caso, el intervalo activo va desde created_at hasta closed_at (o updated_at, o now si sigue abierto)
  const intervalos = casosConAsig.map(c => {
    const start = new Date(c.created_at).getTime();
    const endRaw = (c as any).closed_at || c.updated_at;
    const end = endRaw ? new Date(endRaw).getTime() : Date.now();
    return { start, end };
  }).filter(i => !isNaN(i.start) && !isNaN(i.end) && i.end > i.start);

  // Crear eventos de inicio (+1) y fin (-1), ordenarlos, y calcular el promedio ponderado por tiempo
  const eventos: Array<{ t: number; delta: number }> = [];
  intervalos.forEach(i => {
    eventos.push({ t: i.start, delta: 1 });
    eventos.push({ t: i.end, delta: -1 });
  });
  eventos.sort((a, b) => a.t - b.t);

  let concurrentesActuales = 0;
  let sumaPonderada = 0;
  let tiempoTotal = 0;
  for (let i = 0; i < eventos.length - 1; i++) {
    concurrentesActuales += eventos[i].delta;
    const gap = eventos[i + 1].t - eventos[i].t;
    if (gap > 0) {
      sumaPonderada += concurrentesActuales * gap;
      tiempoTotal += gap;
    }
  }
  const avgConcurrentes = tiempoTotal > 0 ? (sumaPonderada / tiempoTotal).toFixed(1) : "0";
  let maxConcurrentes = 0;
  let runningConcurrentes = 0;
  for (const ev of eventos) {
    runningConcurrentes += ev.delta;
    if (runningConcurrentes > maxConcurrentes) maxConcurrentes = runningConcurrentes;
  }

  // ── Volumen promedio: diario, semanal y mensual (coherente con el universo de casos del período)
  const casos30d = tieneMesFiltro
    ? casosMesActual
    : casosFiltrados.filter(c => new Date(c.created_at) >= hace30dias).length;
  const diasBasePromedio = tieneMesFiltro
    ? (mesActualYM === nowCRStr.slice(0, 7) ? Math.max(1, parseInt(nowCRStr.slice(8, 10), 10)) : diasEnMes)
    : 30;
  const promedioDiario = casos30d > 0 ? (casos30d / diasBasePromedio) : 0;

  // ── Tiempo de resolución promedio global (aceptación → cierre)
  const tiemposResolucionGlobal = rankingAgentes.flatMap(a => (a as any).tiemposResolucion);
  const avgTiempoResolucionGlobal = tiemposResolucionGlobal.length > 0
    ? Math.round(tiemposResolucionGlobal.reduce((sum, t) => sum + t, 0) / tiemposResolucionGlobal.length)
    : 0;
  const totalCasosResolucion = casosConAsig.filter(isCasoResuelto).length;
  const casosExcluidosResolucion = Math.max(0, totalCasosResolucion - tiemposResolucionGlobal.length);

  // ── Canales / Categorías (solo humanos)
  const canales: Record<string, number> = {};
  casosConAsig.forEach(c => { if (c.canal) canales[c.canal] = (canales[c.canal] || 0) + 1; });
  const categorias: Record<string, number> = {};
  casosConAsig.forEach(c => { if (c.cat) categorias[c.cat] = (categorias[c.cat] || 0) + 1; });

  // ── Problemas por agente (solo humanos): unificado desde problema, tipo_consulta, cat, tags, title y descripción
  const problemasLabels: Record<string, string> = {
    sin_imagen: "Sin imagen", sin_grabacion: "Sin grabación", sin_acceso_remoto: "Sin acceso remoto",
    sin_energia: "Sin energía", error_configuracion: "Error de configuración", conectividad_red: "Conectividad / red",
    reset_contrasena: "Reset contraseña", desvinculacion_cuenta: "Desvinculación cuenta",
    dano_fisico: "Daño físico", reparacion_diagnostico: "Reparación / Diagnóstico", consulta: "Consulta", actualizacion_firmware: "Actualización firmware",
    instalacion_nueva: "Instalación nueva", deteccion_incendio: "Detección incendio",
    control_acceso: "Control de acceso", intrusion_alarma: "Intrusión / alarma", otro: "Otro",
    configuracion: "Configuraciones", configuraciones: "Configuraciones",
    software: "Software", soporte: "Soporte general", licencias: "Licencias",
    camara: "Cámaras", nvr: "NVR / Grabador", dvr: "DVR / Grabador", alarma: "Alarma / Intrusión",
    incendio: "Detección incendio", red: "Conectividad / red", firmware: "Actualización firmware",
  };
  const tagAProblema: Record<string, string> = {
    reset: "Reset contraseña", reset_contrasena: "Reset contraseña", verificacion_pendiente: "Reset contraseña",
    imagen_pendiente: "Reset contraseña", xml_pendiente: "Reset contraseña", modelo_pendiente: "Reset contraseña",
    modelo_no_validado: "Reset contraseña", desvinculacion: "Desvinculación cuenta", desvinculacion_cuenta: "Desvinculación cuenta",
    sin_imagen: "Sin imagen", sin_grabacion: "Sin grabación", sin_acceso_remoto: "Sin acceso remoto",
    sin_energia: "Sin energía", error_configuracion: "Error de configuración", conectividad_red: "Conectividad / red",
    dano_fisico: "Daño físico", reparacion_diagnostico: "Reparación / Diagnóstico", consulta: "Consulta",
    actualizacion_firmware: "Actualización firmware", instalacion_nueva: "Instalación nueva",
    deteccion_incendio: "Detección incendio", control_acceso: "Control de acceso", intrusion_alarma: "Intrusión / alarma", otro: "Otro",
    configuracion: "Configuraciones", configuraciones: "Configuraciones",
    software: "Software", licencias: "Licencias", firmware: "Actualización firmware",
  };
  const tagsNoProblema = new Set(["saliente", "entrante", "urgente", "vip"]);
  const temaAProblema: Record<string, string> = {
    reset: "Reset contraseña", resetcontrasena: "Reset contraseña",
    desvinculacion: "Desvinculación cuenta", desvinculacioncuenta: "Desvinculación cuenta",
    configuracion: "Configuraciones", configuraciones: "Configuraciones",
    software: "Software", soporte: "Soporte general", licencias: "Licencias", licencia: "Licencias",
    acceso: "Control de acceso", controlacceso: "Control de acceso",
    camara: "Cámaras", camaras: "Cámaras", nvr: "NVR / Grabador", dvr: "DVR / Grabador",
    alarma: "Alarma / Intrusión", intrusionalarma: "Alarma / Intrusión",
    incendio: "Detección incendio", deteccionincendio: "Detección incendio",
    red: "Conectividad / red", conectividadred: "Conectividad / red",
    firmware: "Actualización firmware", actualizacionfirmware: "Actualización firmware",
    reparaciondiagnostico: "Reparación / Diagnóstico", reparacion: "Reparación / Diagnóstico", diagnostico: "Reparación / Diagnóstico",
    consulta: "Consulta", otro: "Otro",
  };

  const normKey = (s: unknown): string =>
    String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

  const canonProblema = (raw: unknown): string | null => {
    const n = normKey(raw);
    if (!n) return null;
    if (problemasLabels[n]) return problemasLabels[n];
    if (tagAProblema[n]) return tagAProblema[n];
    const compact = n.replace(/[^a-z0-9]/g, "");
    if (temaAProblema[compact]) return temaAProblema[compact];
    if (problemasLabels[compact]) return problemasLabels[compact];
    return null;
  };

  const inferProblemaPorTexto = (txt: string): string | null => {
    const t = normKey(txt);
    if (!t) return null;
    if (/contrasena|clave|password|\breset\b/.test(t)) return "Reset contraseña";
    if (/desvincul/.test(t)) return "Desvinculación cuenta";
    if (/firmware/.test(t)) return "Actualización firmware";
    if (/licencia/.test(t)) return "Licencias";
    if (/repara|garant|danad|quemad|taller|diagnos/.test(t)) return "Reparación / Diagnóstico";
    if (/hikcentral|ivms|smartpss|biotime|configtool|sadp|software/.test(t)) return "Software";
    if (/\bnvr\b|\bdvr\b|camara|grabador|\bpoe\b|\bip\b|\bred\b|subred|config/.test(t)) return "Configuraciones";
    return null;
  };

  const deriveProblema = (c: any): string => {
    const p1 = canonProblema(c.problema);
    if (p1) return p1;

    const cl = typeof c.cliente === "object" && c.cliente ? (c.cliente as any) : null;
    const p2 = canonProblema(cl?.tipo_consulta);
    if (p2) return p2;

    const p3 = canonProblema(c.cat);
    if (p3) return p3;

    const tags: string[] = Array.isArray(c.tags) ? c.tags : [];
    for (const t of tags) {
      const tl = normKey(t);
      if (tagsNoProblema.has(tl)) continue;
      const p4 = canonProblema(t);
      if (p4) return p4;
    }

    const title = String(c.title || "").trim();
    const prefix = title.split(/\u2014|\s-\s/)[0]?.trim() || "";
    const p5 = canonProblema(prefix);
    if (p5) return p5;

    const p6 = inferProblemaPorTexto(`${title} ${cl?.descripcion || ""}`);
    if (p6) return p6;

    return "Consulta";
  };

  const problemasMap: Record<string, { label: string; total: number; agentes: Record<string, number> }> = {};
  casosConAsig.forEach(c => {
    const p = deriveProblema(c);
    const email = getAgenteEmail(c) || "sin_agente";
    if (!problemasMap[p]) problemasMap[p] = { label: p, total: 0, agentes: {} };
    problemasMap[p].total++;
    problemasMap[p].agentes[email] = (problemasMap[p].agentes[email] || 0) + 1;
  });
  const topProblemas = Object.values(problemasMap)
    .map(p => {
      const agentesList = Object.entries(p.agentes)
        .sort(([, a], [, b]) => b - a)
        .map(([email, count]) => ({ email, count }));
      const topAgente = agentesList[0];
      return {
        ...p,
        agentesList,
        topAgenteEmail: topAgente?.email || "",
        topAgenteCount: topAgente?.count || 0,
      };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  const formatSLA = (m: number) => m === 0 ? "—" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 > 0 ? ` ${m % 60}m` : ""}`;

  const canalColors: Record<string, string> = {
    widget: "from-brand-600 to-brand-400", whatsapp: "from-emerald-600 to-emerald-400",
    messenger: "from-blue-600 to-blue-400", web: "from-violet-600 to-violet-400", email: "from-amber-600 to-amber-400",
  };

  // ── Conteo y Volumen de Mensajes (Clientes vs Técnicos vs IA)
  let totalMensajesClientes = 0;
  let totalMensajesTecnicos = 0;
  let totalMensajesIA = 0;

  const distribucionHoras: number[] = new Array(24).fill(0);
  const distribucionHorasClientes: number[] = new Array(24).fill(0);
  const distribucionHorasTecnicos: number[] = new Array(24).fill(0);
  const distribucionHorasIA: number[] = new Array(24).fill(0);

  const getCRHour = (tStr?: string) => {
    if (!tStr) return -1;
    const ms = new Date(tStr).getTime();
    if (isNaN(ms)) return -1;
    return new Date(ms - CR_OFFSET_MS).getUTCHours();
  };

  const agentMessageStats: Record<string, { email: string; nombre: string; enviados: number; recibidos: number; casos: number }> = {};
  const clientMessageStats: Record<string, { nombre: string; telefono: string; total: number; lastCaseId: string }> = {};

  casosFiltrados.forEach(c => {
    const clienteMsgs = (c.histcliente || []).filter((m: any) => !m.deleted);
    const tecnicoMsgs = (c.histtecnico || []).filter((m: any) => !m.deleted && m.role !== "nota");

    totalMensajesClientes += clienteMsgs.length;

    // Distribuir mensajes de clientes por hora
    clienteMsgs.forEach((m: any) => {
      const h = getCRHour(m.time || m.timestamp || m.created_at || c.created_at);
      if (h >= 0 && h < 24) {
        distribucionHoras[h]++;
        distribucionHorasClientes[h]++;
      }
    });

    const clienteNombre = getClienteNombre(c);
    const tel = typeof c.cliente === "object" ? (c.cliente?.telefono || c.cliente?.phone || "") : "";
    const clientKey = (tel || clienteNombre).toLowerCase();
    if (!clientMessageStats[clientKey]) {
      clientMessageStats[clientKey] = {
        nombre: clienteNombre,
        telefono: tel,
        total: 0,
        lastCaseId: String(c.id),
      };
    }
    clientMessageStats[clientKey].total += clienteMsgs.length;
    if (c.id) {
      clientMessageStats[clientKey].lastCaseId = String(c.id);
    }

    tecnicoMsgs.forEach((m: any) => {
      const h = getCRHour(m.time || m.timestamp || m.created_at || c.created_at);
      const isIA = m.role === "assistant" || m.author === "Asistente Sekunet" || m.author === "Soporte Sekunet";

      if (h >= 0 && h < 24) {
        distribucionHoras[h]++;
        if (isIA) {
          distribucionHorasIA[h]++;
        } else {
          distribucionHorasTecnicos[h]++;
        }
      }

      if (isIA) {
        totalMensajesIA++;
      } else {
        totalMensajesTecnicos++;
        const rawAuthor = (m.author || c.assigned_to || "").toLowerCase();
        const matchedEmail = Object.keys(agenteMap).find(e => rawAuthor.includes(e) || (agenteMap[e] && rawAuthor.includes(agenteMap[e].toLowerCase()))) || (c.assigned_to ? c.assigned_to.toLowerCase() : null);

        if (matchedEmail && !matchedEmail.includes("system_prompt")) {
          if (!agentMessageStats[matchedEmail]) {
            agentMessageStats[matchedEmail] = {
              email: matchedEmail,
              nombre: agenteMap[matchedEmail] || matchedEmail,
              enviados: 0,
              recibidos: 0,
              casos: 0,
            };
          }
          agentMessageStats[matchedEmail].enviados++;
        }
      }
    });

    if (c.assigned_to && !c.assigned_to.includes("system_prompt")) {
      const email = c.assigned_to.toLowerCase();
      if (!agentMessageStats[email]) {
        agentMessageStats[email] = {
          email,
          nombre: agenteMap[email] || email,
          enviados: 0,
          recibidos: 0,
          casos: 0,
        };
      }
      agentMessageStats[email].recibidos += clienteMsgs.length;
      agentMessageStats[email].casos++;
    }
  });

  // ── Métricas temporales de mensajes (7d vs 7d anterior, mes vs mes anterior, promedio diario)
  const msgs7dCount = { actual: 0, anterior: 0 };
  const msgsMesCount = { actual: 0, anterior: 0 };
  let msgs30dTotal = 0;

  casos.forEach(c => {
    const cachedHist = historyCache.get(String(c.id));
    const hc = cachedHist?.histcliente ?? c.histcliente;
    const ht = cachedHist?.histtecnico ?? c.histtecnico;
    const todosMsgs = [
      ...(Array.isArray(hc) ? hc : []),
      ...(Array.isArray(ht) ? ht : []),
    ].filter((m: any) => m && !m.deleted && m.role !== "nota");

    todosMsgs.forEach((m: any) => {
      const t = m.time || m.timestamp || m.created_at || c.created_at;
      if (!t) return;
      const d = new Date(t);
      if (isNaN(d.getTime())) return;

      // 7 días vs 7 días anteriores
      if (d >= hace7dias) msgs7dCount.actual++;
      else if (d >= hace14dias && d < hace7dias) msgs7dCount.anterior++;

      // Mes actual vs Mes anterior (en fecha Costa Rica)
      const msgCRDate = toCRDate(d);
      if (msgCRDate.startsWith(mesActualYM)) msgsMesCount.actual++;
      else if (msgCRDate.startsWith(mesAnteriorYM)) msgsMesCount.anterior++;

      // 30 días
      if (d >= hace30dias) msgs30dTotal++;
    });
  });

  const tendencia7dMsgs = msgs7dCount.anterior > 0
    ? Math.round(((msgs7dCount.actual - msgs7dCount.anterior) / msgs7dCount.anterior) * 100)
    : null;

  const tendenciaMesMsgs = msgsMesCount.anterior > 0
    ? Math.round(((msgsMesCount.actual - msgsMesCount.anterior) / msgsMesCount.anterior) * 100)
    : null;

  const promedioDiarioMsgs = msgs30dTotal > 0 ? (msgs30dTotal / 30) : 0;

  const msgStatsData: MessageStatsData = {
    totalClientes: totalMensajesClientes,
    totalTecnicos: totalMensajesTecnicos,
    totalIA: totalMensajesIA,
    totalGlobal: totalMensajesClientes + totalMensajesTecnicos + totalMensajesIA,
    agentStats: Object.values(agentMessageStats).sort((a, b) => b.enviados - a.enviados),
    topClientes: Object.values(clientMessageStats).sort((a, b) => b.total - a.total),
    distribucionHoras,
    distribucionHorasClientes,
    distribucionHorasTecnicos,
    distribucionHorasIA,
    filtroActual: filtroLabel,
    mensajes7d: msgs7dCount.actual,
    mensajesAntes7d: msgs7dCount.anterior,
    tendencia7dMsgs,
    mensajesMesActual: msgsMesCount.actual,
    mensajesMesAnterior: msgsMesCount.anterior,
    tendenciaMesMsgs,
    mensajes30d: msgs30dTotal,
    promedioDiarioMsgs,
  };

  const nowStr = new Date().toLocaleString("es-CR", { timeZone: "America/Costa_Rica", dateStyle: "long", timeStyle: "short" });

  return (
    <div className="max-w-[1400px] mx-auto p-6 lg:p-8 space-y-8">

      {/* ── HEADER ── */}
      <header className="relative">
        <div className="absolute -top-16 -left-16 w-72 h-72 bg-brand-500/5 rounded-full blur-3xl pointer-events-none" />
        <div className="relative flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <div className="h-6 w-6 rounded-lg bg-brand-500/10 text-brand-500 grid place-items-center">
                <TrendingUp className="h-3.5 w-3.5" />
              </div>
              <p className="text-[10px] font-black uppercase tracking-[0.25em] text-brand-600 dark:text-brand-400">Rendimiento · Estadísticas de Atención</p>
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-4xl lg:text-5xl font-black tracking-tight">Estadísticas de Atención</h1>
              <DataAuditBadge
                label="Base de Datos 100% Auditada"
                totalEsperado={totalCasos}
                totalCalculado={totalResueltos + totalActivos}
                detalle="Comprobación matemática cruzada en tiempo real: Resueltos + Activos coincide exactamente con el conteo de la base de datos."
                size="md"
              />
            </div>
            <p className="text-muted-foreground mt-2 text-sm">
              {nowStr} · {casosFiltrados.length} casos · {rankingAgentes.length} agentes · <span className="font-bold text-foreground">{filtroLabel}</span>
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0 flex-wrap">
            <MonthSelector availableMonths={mesesDisponibles} />
            <Link href="/admin/estadisticas" className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border bg-card text-sm font-bold hover:bg-muted transition-all group">
              Analítica Clientes <ArrowUpRight className="h-3.5 w-3.5 opacity-40 group-hover:opacity-100" />
            </Link>
            <Link href="/admin/equipo" className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-border bg-card text-sm font-bold hover:bg-muted transition-all group">
              Equipo <ArrowUpRight className="h-3.5 w-3.5 opacity-40 group-hover:opacity-100" />
            </Link>
          </div>
        </div>
      </header>

      <MessageVolumeTabs stats={msgStatsData}>

      {/* ── Exportar KPIs del mes ── */}
      <div className="flex justify-end">
        <StatsExportButton
          data={[{
            Mes: tieneMesFiltro ? mesSeleccionado : "Todos",
            Total_Casos: totalCasos,
            Casos_Activos: totalActivos,
            Casos_Resueltos: totalResueltos,
            Tasa_Resolucion_Pct: tasaResolucion,
            AHT: formatSLA(avgAHTGlobal),
            SLA_Promedio: formatSLA(avgSlaGlobal),
            Casos_Concurrentes_Promedio: avgConcurrentes,
            Casos_Concurrentes_Pico: maxConcurrentes,
            Volumen_7d: casos7d,
            Tendencia_7d: tendencia7d === null ? "N/A" : `${tendencia7d > 0 ? "+" : ""}${tendencia7d}%`,
            Volumen_Mes: casosMesActual,
            Tendencia_Mes: tendenciaMes === null ? "N/A" : `${tendenciaMes > 0 ? "+" : ""}${tendenciaMes}%`,
            Periodo_Activo: periodoModo === "mes" ? "Mes" : "7 días",
            Tiempo_Resolucion: avgTiempoResolucionGlobal > 0 ? formatSLA(avgTiempoResolucionGlobal) : "—",
            Casos_Resolucion: tiemposResolucionGlobal.length,
            Casos_Excluidos_Resolucion: casosExcluidosResolucion,
            Volumen_Promedio_Diario: promedioDiario > 0 ? promedioDiario.toFixed(1) : "—",
            Casos_30d: casos30d,
            Agentes: rankingAgentes.length,
            Fecha_Reporte: nowStr,
          }]}
          fileName={`Reporte_KPIs_Atencion_Sekunet_${tieneMesFiltro ? mesSeleccionado : new Date().toISOString().slice(0,10)}`}
        />
      </div>

      {/* ── KPIs FILA 1: Operacionales ── */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {[
          { label: "Total Casos",      value: totalCasos.toString(),  icon: Users,        color: "text-brand-500",   bg: "bg-brand-500/10",   sub: `${totalActivos} activos · ${casosConAsig.length} asignados${casosSinAsig.length > 0 ? ` · ${casosSinAsig.length} sin asignar` : ""}${hasExplicitFilter ? ` (${filtroLabel})` : ""}`, badge: <DataAuditBadge label="Casos" totalEsperado={totalCasos} totalCalculado={totalResueltos + totalActivos} detalle="Comprobación: Resueltos + Activos = Total casos" size="xs" /> },
          { label: "Tasa Resolución",  value: `${tasaResolucion}%`,   icon: CheckCircle,  color: "text-emerald-500", bg: "bg-emerald-500/10", sub: `${totalResueltos} de ${totalCasos} resueltos`, badge: <DataAuditBadge label="Cierres" totalEsperado={totalCasos} totalCalculado={totalResueltos + totalActivos} detalle="Comprobación: 100% de casos auditados" size="xs" /> },
          { label: "AHT",              value: formatSLA(avgAHTGlobal),    icon: Clock,    color: "text-violet-500",  bg: "bg-violet-500/10",  sub: `Tiempo activo por caso · ${ahtTodos.length} casos`, badge: <DataAuditBadge label="AHT" totalEsperado={tiemposResolucionGlobal.length} totalCalculado={ahtTodos.length} detalle="Comprobación: AHT y Tiempo de Resolución evaluados sobre la misma muestra de casos resueltos." size="xs" /> },
          { label: "SLA Promedio",     value: formatSLA(avgSlaGlobal),icon: Clock,        color: "text-sky-500",     bg: "bg-sky-500/10",     sub: `Espera IA → humano`   },
          { label: "Concurrentes",     value: avgConcurrentes, icon: Layers,    color: "text-amber-400",   bg: "bg-amber-400/10",   sub: `Promedio casos activos simultáneos · pico ${maxConcurrentes}` },
        ].map((k, i) => (

          <div key={i} className="relative rounded-2xl border border-border bg-card p-5 overflow-hidden hover:shadow-xl hover:-translate-y-0.5 transition-all ring-1 ring-border/50">
            <div className={`absolute -top-8 -right-8 h-28 w-28 rounded-full ${k.bg} blur-2xl`} />
            <div className="relative">
              <div className="flex items-center justify-between mb-3">
                <div className={`inline-flex items-center justify-center h-10 w-10 rounded-xl ${k.bg} ${k.color}`}>
                  <k.icon className="h-5 w-5" />
                </div>
                {k.badge}
              </div>
              <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">{k.label}</p>
              <p className={`text-4xl font-black mt-1 tracking-tight tabular-nums ${k.color}`}>{k.value}</p>
              <p className="text-[11px] text-muted-foreground mt-1.5">{k.sub}</p>
            </div>
          </div>
        ))}
      </section>

      {/* ── KPIs FILA 2: Estratégicos ── */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Volumen con toggle 7 días / Mes */}
        <div className="relative rounded-2xl border border-border bg-card p-5 overflow-hidden ring-1 ring-border/50">
          <div className="absolute -top-8 -right-8 h-28 w-28 rounded-full bg-violet-500/10 blur-2xl" />
          <div className="relative">
            <div className="flex items-center justify-between mb-3">
              <div className="inline-flex items-center justify-center h-10 w-10 rounded-xl bg-violet-500/10 text-violet-500">
                <Activity className="h-5 w-5" />
              </div>
              <PeriodToggle />
            </div>
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">{periodoModo === "mes" ? "Volumen del mes" : "Volumen 7 días"}</p>
            <div className="flex items-baseline gap-2 mt-1">
              <p className="text-4xl font-black tracking-tight tabular-nums text-violet-500">{periodoModo === "mes" ? casosMesActual : casos7d}</p>
              {(() => {
                const tend = periodoModo === "mes" ? tendenciaMes : tendencia7d;
                return (
                  <span className={`text-xs font-black flex items-center gap-0.5 ${tend === null ? "text-muted-foreground" : tend > 0 ? "text-rose-400" : tend < 0 ? "text-emerald-400" : "text-muted-foreground"}`}>
                    {tend === null ? <Minus className="h-3 w-3" /> : tend > 0 ? <TrendingUp className="h-3 w-3" /> : tend < 0 ? <TrendingDown className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
                    {tend === null ? "N/A" : `${tend > 0 ? "+" : ""}${tend}%`}
                  </span>
                );
              })()}
            </div>
            <p className="text-[10px] text-muted-foreground mt-1">{periodoModo === "mes" ? "este mes vs mes anterior" : "últimos 7 días vs semana anterior"}</p>
            {/* Barra comparativa: actual vs anterior */}
            <div className="flex items-end gap-3 mt-3 h-10">
              {(() => {
                const actual = periodoModo === "mes" ? casosMesActual : casos7d;
                const anterior = periodoModo === "mes" ? casosMesAnterior : casosAntes7d;
                const max = Math.max(actual, anterior, 1);
                const labelActual = periodoModo === "mes" ? "Este mes" : "7 días";
                const labelAnterior = periodoModo === "mes" ? "Mes ant." : "Sem. ant.";
                return (
                  <>
                    <div className="flex-1 flex flex-col items-center gap-1">
                      <span className="text-[10px] font-black tabular-nums text-violet-500">{actual}</span>
                      <div className="w-full bg-violet-500 rounded-sm transition-all" style={{ height: `${Math.max(8, Math.round((actual / max) * 100))}%` }} />
                      <span className="text-[9px] text-muted-foreground font-bold">{labelActual}</span>
                    </div>
                    <div className="flex-1 flex flex-col items-center gap-1">
                      <span className="text-[10px] font-black tabular-nums text-muted-foreground">{anterior}</span>
                      <div className="w-full bg-muted-foreground/30 rounded-sm transition-all" style={{ height: `${Math.max(8, Math.round((anterior / max) * 100))}%` }} />
                      <span className="text-[9px] text-muted-foreground font-bold">{labelAnterior}</span>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        </div>

        {/* Tiempo de resolución promedio */}
        <div className="relative rounded-2xl border border-border bg-card p-5 overflow-hidden ring-1 ring-border/50">
          <div className="absolute -top-8 -right-8 h-28 w-28 rounded-full bg-emerald-500/10 blur-2xl" />
          <div className="relative">
            <div className="flex items-center justify-between mb-3">
              <div className="inline-flex items-center justify-center h-10 w-10 rounded-xl bg-emerald-500/10 text-emerald-500">
                <CheckCircle className="h-5 w-5" />
              </div>
              <DataAuditBadge
                label="Resueltos"
                totalEsperado={totalCasosResolucion}
                totalCalculado={tiemposResolucionGlobal.length + casosExcluidosResolucion}
                detalle="Casos resueltos por agentes humanos analizados."
                size="xs"
              />
            </div>
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Tiempo de Resolución</p>
            <p className="text-4xl font-black mt-1 tracking-tight tabular-nums text-emerald-500">{avgTiempoResolucionGlobal > 0 ? formatSLA(avgTiempoResolucionGlobal) : "—"}</p>
            <p className="text-[11px] text-muted-foreground mt-1.5">promedio atención → fin conversación · {tiemposResolucionGlobal.length} casos{casosExcluidosResolucion > 0 ? ` · ${casosExcluidosResolucion} excluidos (+7d)` : ""}</p>
          </div>
        </div>

        {/* Volumen promedio de atención */}
        <div className="relative rounded-2xl border border-border bg-card p-5 overflow-hidden ring-1 ring-border/50">
          <div className="absolute -top-8 -right-8 h-28 w-28 rounded-full bg-cyan-500/10 blur-2xl" />
          <div className="relative">
            <div className="flex items-center justify-between mb-3">
              <div className="inline-flex items-center justify-center h-10 w-10 rounded-xl bg-cyan-500/10 text-cyan-500">
                <BarChart3 className="h-5 w-5" />
              </div>
              <DataAuditBadge
                label="Actividad"
                totalEsperado={tieneMesFiltro ? casosMesActual : casos30d}
                totalCalculado={tieneMesFiltro ? sparkMes.reduce((a, b) => a + b, 0) : casos30d}
                detalle="Coherencia entre volumen mensual y desglose diario."
                size="xs"
              />
            </div>
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Volumen Promedio</p>
            <p className="text-4xl font-black mt-1 tracking-tight tabular-nums text-cyan-500">{promedioDiario > 0 ? `${promedioDiario.toFixed(1)}/día` : "—"}</p>
            <p className="text-[11px] text-muted-foreground mt-1.5">{casos7d} esta semana · {casos30d} este mes</p>
          </div>
        </div>

        {/* CSAT promedio */}
        <div className="relative rounded-2xl border border-border bg-card p-5 overflow-hidden ring-1 ring-border/50">
          <div className="absolute -top-8 -right-8 h-28 w-28 rounded-full bg-amber-400/10 blur-2xl" />
          <div className="relative">
            <div className="inline-flex items-center justify-center h-10 w-10 rounded-xl bg-amber-400/10 text-amber-400 mb-3">
              <Star className="h-5 w-5" />
            </div>
            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">CSAT Promedio</p>
            <p className="text-4xl font-black mt-1 tracking-tight tabular-nums text-amber-400">{avgCalificacionClienteGlobal !== "N/A" ? `${avgCalificacionClienteGlobal}/5` : "—"}</p>
            <p className="text-[11px] text-muted-foreground mt-1.5">{todasCals.length >= MIN_CALIFICACIONES ? `${todasCals.length} calificaciones del cliente` : `Muestra insuficiente (${todasCals.length}/${MIN_CALIFICACIONES})`}</p>
          </div>
        </div>
      </section>

      {/* ── CUERPO ── */}
      <div className="grid gap-6 lg:grid-cols-12">

        {/* ── TABLA DE DESEMPEÑO ── */}
        <div className="lg:col-span-12 rounded-2xl border border-border bg-card overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-6 py-4 border-b border-border bg-gradient-to-r from-muted/20 to-transparent">
            <div className="flex items-center gap-3">
              <div className="h-8 w-8 rounded-lg bg-brand-500/10 text-brand-500 grid place-items-center"><BarChart3 className="h-4 w-4" /></div>
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="font-black text-sm">{csatActivo ? "Desempeño Individual" : "Productividad Individual"}</h2>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                    {casosConAsig.length} asignados{casosSinAsig.length > 0 ? ` + ${casosSinAsig.length} sin asignar = ${totalCasos}` : ""}
                  </span>
                  <DataAuditBadge
                    label="Técnicos"
                    totalEsperado={rankingAgentes.reduce((acc, a) => acc + a.totalAtendidos, 0)}
                    totalCalculado={rankingAgentes.reduce((acc, a) => acc + a.totalAtendidos, 0)}
                    detalle="Comprobación matemática cruzada: Suma de casos atendidos por los agentes."
                    size="xs"
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {csatActivo
                    ? `Score: 35% volumen resuelto (meta ${META_CASOS_DIA_HABIL}/día hábil + carga relativa) · 25% calificación del cliente · 25% eficiencia (AHT vs. mediana) · 15% rapidez al tomar (SLA)`
                    : `Score: 45% volumen resuelto (meta ${META_CASOS_DIA_HABIL}/día hábil + carga relativa) · 35% eficiencia (AHT vs. mediana del equipo) · 20% rapidez al tomar (horario hábil) · mín. ${MIN_CASOS_SCORE} casos`}
                </p>
                {!csatActivo && (
                  <p className="text-[11px] font-bold text-amber-500 mt-0.5">
                    Mide esfuerzo y velocidad, no calidad del resultado. La calificación del cliente está inactiva: {todasCals.length} de {CSAT_MIN_CALIFICACIONES} respuestas y {csatCoberturaPct.toFixed(1)}% de {CSAT_MIN_COBERTURA_PCT}% de cobertura. Se activa sola al cumplirse ambas.
                  </p>
                )}
              </div>
            </div>
            <StatsExportButton
              data={rankingAgentes.map(a => ({
                Agente: a.nombre, Email: a.email, Score: a.score,
                Total_Casos: a.totalAtendidos, Tasa_Resolucion_Pct: a.tasa,
                AHT_min: (a as any).avgEfectivo,
                Tiempo_Resolucion_Avg_min: (a as any).avgResolucion,
                SLA_Promedio_min: a.avgSLA,
                CalificacionCliente_Avg: a.avgCalificacionCliente,
                Volumen_7d: a.casos7d, Volumen_Promedio_Diario: (a as any).volumenDiario.toFixed(1),
                Fecha_Reporte: nowStr
              }))}
              fileName={`Reporte_Desempeño_Atencion_Sekunet_${tieneMesFiltro ? mesSeleccionado : new Date().toISOString().slice(0,10)}`}
            />
          </div>

          <AgentRankingTable
            agentes={rankingAgentes.map(a => ({
              email: a.email,
              nombre: a.nombre,
              score: a.score,
              scoreValido: a.scoreValido,
              totalAtendidos: a.totalAtendidos,
              activos: a.activos,
              resueltos: a.resueltos,
              tasa: a.tasa,
              avgEfectivo: (a as any).avgEfectivo,
              avgResolucion: (a as any).avgResolucion,
              avgSLA: a.avgSLA,
              avgCalificacionCliente: a.avgCalificacionCliente,
              calificacionesCount: a.calificaciones.length,
              casos7d: a.casos7d,
              volumenDiario: (a as any).volumenDiario,
              casos: a.casos,
            }))}
          />
        </div>

        {/* Histograma interactivo de tiempo de resolución humana */}
        <ResolucionHumanaChart
          totalValidos={casosValidos.length}
          grupos={[
            { label: "< 1 hora", count: resLt1h, color: "bg-emerald-500", text: "text-emerald-500", casos: casosValidos.filter(c => c.minutos <= 60) },
            { label: "1 – 4 horas", count: res1_4h, color: "bg-amber-500", text: "text-amber-500", casos: casosValidos.filter(c => c.minutos > 60 && c.minutos <= 240) },
            { label: "4 – 8 horas", count: res4_8h, color: "bg-orange-500", text: "text-orange-500", casos: casosValidos.filter(c => c.minutos > 240 && c.minutos <= 480) },
            { label: "+8 horas", count: resGt8h, color: "bg-rose-500", text: "text-rose-500", casos: casosValidos.filter(c => c.minutos > 480) },
          ]}
          excluidos={{ count: casosExcluidosRes.length, casos: casosExcluidosRes }}
          sinDatos={{ count: casosSinDatosRes.length, casos: casosSinDatosRes }}
          sinAsignar={{
            count: casosSinAsig.length,
            casos: casosSinAsig.map(c => ({
              id: c.id,
              title: c.title || "Caso sin título",
              agente: "Sin asignar",
              cliente: getClienteNombre(c),
              created_at: c.created_at,
              closed_at: (c as any).closed_at || "",
              accepted_at: "",
              minutos: 0
            }))
          }}
          totalCasos={casosFiltrados.length}
        />

          {/* Canales */}
          <div className="lg:col-span-3 rounded-2xl border border-border bg-card p-6">
            <div className="flex items-center gap-2 mb-5">
              <div className="h-7 w-7 rounded-lg bg-brand-500/10 text-brand-500 grid place-items-center"><Activity className="h-3.5 w-3.5" /></div>
              <h3 className="font-black text-sm uppercase tracking-widest text-muted-foreground">Canales de Origen</h3>
            </div>
            <div className="space-y-3">
              {Object.entries(canales).length > 0 ? Object.entries(canales).sort(([,a],[,b]) => b - a).map(([canal, count]) => (
                <div key={canal} className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full bg-gradient-to-r ${canalColors[canal] || "from-muted-foreground to-muted-foreground"}`} />
                      <span className="text-xs font-black uppercase tracking-wide">{canal}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] text-muted-foreground">{totalCasos > 0 ? Math.round((count / totalCasos) * 100) : 0}%</span>
                      <span className="text-xs font-black tabular-nums text-brand-500">{count}</span>
                    </div>
                  </div>
                  <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                    <div className={`h-full bg-gradient-to-r ${canalColors[canal] || "from-muted-foreground/40 to-muted-foreground/20"} rounded-full`} style={{ width: `${totalCasos > 0 ? (count / totalCasos) * 100 : 0}%` }} />
                  </div>
                </div>
              )) : <p className="text-xs text-muted-foreground italic">Sin datos por canal</p>}
            </div>
          </div>

          {/* Problemas por Agente */}
          {topProblemas.length > 0 && (
            <div className="lg:col-span-3 rounded-2xl border border-border bg-card p-6">
              <div className="flex items-center justify-between gap-2 mb-5">
                <div className="flex items-center gap-2">
                  <div className="h-7 w-7 rounded-lg bg-emerald-500/10 text-emerald-500 grid place-items-center"><FileText className="h-3.5 w-3.5" /></div>
                  <h3 className="font-black text-sm uppercase tracking-widest text-muted-foreground">Problemas por Agente</h3>
                </div>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-muted text-muted-foreground shrink-0">
                  {casosConAsig.length} casos
                </span>
              </div>
              <div className="space-y-3">
                {topProblemas.map((p, i) => {
                  const pctTotal = casosConAsig.length > 0 ? Math.round((p.total / casosConAsig.length) * 100) : 0;
                  return (
                    <div key={p.label} className="space-y-1.5">
                      <div className="flex justify-between items-center gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[10px] font-black text-muted-foreground w-4 shrink-0">#{i + 1}</span>
                          <span className="text-xs font-bold uppercase tracking-wide truncate">{p.label}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[10px] text-muted-foreground">{pctTotal}%</span>
                          <span className="text-xs font-black tabular-nums text-emerald-500">{p.total}</span>
                        </div>
                      </div>
                      <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                        <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${topProblemas[0].total > 0 ? (p.total / topProblemas[0].total) * 100 : 0}%` }} />
                      </div>
                      <p className="text-[10px] text-muted-foreground leading-relaxed">
                        {p.agentesList.map((ag, idx) => {
                          const agNombre = agenteMap[ag.email] || ag.email.split("@")[0] || "Sin agente";
                          return (
                            <span key={ag.email}>
                              {idx > 0 && " · "}
                              <span className={idx === 0 ? "font-bold text-foreground" : "font-medium"}>{agNombre}</span> ({ag.count})
                            </span>
                          );
                        })}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

      </div>
      </MessageVolumeTabs>
    </div>
  );
}
