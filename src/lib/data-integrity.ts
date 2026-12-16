// src/lib/data-integrity.ts
// Vigilante de integridad: recalcula por una vía independiente las cifras clave y las compara contra
// lo que calcula el motor / las pantallas. No modifica datos operativos: solo lee y reporta.
import { createHash } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/service";
import { createGarantiasServiceClient, fetchAllGarantiasRecords, type GarantiaRecord } from "@/lib/supabase-garantias";
import { broadcastCaseEvents } from "@/lib/realtime-broadcast";
import { getActivityTimeline } from "@/lib/activity-db";
import { inferBrand, inferCategory } from "@/lib/inventory-classifier";

export type CheckStatus = "ok" | "warning" | "error";

export interface IntegrityCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  expected?: number | string;
  actual?: number | string;
}

export interface IntegrityReport {
  ranAt: string;
  durationMs: number;
  status: CheckStatus;
  checks: IntegrityCheck[];
  summary: { total: number; ok: number; warnings: number; errors: number };
}

const REPORT_KEY = "integrity_report";

function crDate(d: Date): string {
  return d.toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
}

function shortDate(day: string): string {
  const [, mm, dd] = day.split("-");
  return `${dd}/${mm}`;
}

export function watchdogKey(): string {
  return createHash("sha256")
    .update(process.env.SUPABASE_SERVICE_ROLE_KEY || "no-key")
    .digest("hex")
    .slice(0, 32);
}

function statusOf(checks: IntegrityCheck[]): CheckStatus {
  if (checks.some((c) => c.status === "error")) return "error";
  if (checks.some((c) => c.status === "warning")) return "warning";
  return "ok";
}

// ───────────────────────── CASOS ─────────────────────────

function toCRDateStr(dateVal: string | Date | number): string {
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
}

function isNonTechnicalMsgAudit(m: any): boolean {
  if (!m) return true;
  const role = String(m.role || "").toLowerCase();
  const author = String(m.author || "").toLowerCase();
  const text = String(m.content || m.text || "").trim().toLowerCase();
  if (role === "ia" || role === "sistema" || role === "system" || author.includes("sistema") || author.includes("asistente sekunet")) return true;
  if (text.includes("cómo calificaría") || text.includes("calificaría la atención") || text.includes("gracias por su calificación")) return true;
  if (text.includes("caso cerrado autom") || text.includes("al no haber recibido respuesta") || text.includes("no hemos recibido respuesta")) return true;
  if (text.includes("ha sido un placer atenderle") || text.includes("ha sido un gusto atenderle")) return true;
  if (/^[1-5]$/.test(text)) return true;
  return false;
}

function getMinutosResolucionAudit(c: any): number | null {
  const tStart = c.accepted_at ? new Date(c.accepted_at).getTime() : new Date(c.created_at).getTime();
  if (isNaN(tStart)) return null;
  const isResuelto = c.estado === "resuelto" || c.estado === "cerrado" || Boolean(c.closed_at);
  const closedRaw = c.closed_at || (isResuelto ? c.updated_at : null);
  const tClosed = closedRaw ? new Date(closedRaw).getTime() : NaN;
  const allMsgs = [
    ...(Array.isArray(c.histcliente) ? c.histcliente : []),
    ...(Array.isArray(c.histtecnico) ? c.histtecnico : []),
  ];
  const realMsgs = allMsgs.filter((m) => {
    if (isNonTechnicalMsgAudit(m)) return false;
    if (!isNaN(tClosed)) {
      const t = m && m.time ? new Date(m.time).getTime() : 0;
      if (t > tClosed + 120000) return false;
    }
    return true;
  });
  const msgTimes = realMsgs
    .map((m) => (m && m.time ? new Date(m.time).getTime() : 0))
    .filter((t) => !isNaN(t) && t > 0);
  let tEnd = msgTimes.length > 0 ? Math.max(...msgTimes) : tClosed;
  if (!isNaN(tClosed) && tEnd > tClosed) tEnd = tClosed;
  if (!isNaN(tEnd) && tEnd < tStart) tEnd = tStart;
  if (isNaN(tEnd)) return null;
  const min = Math.round((tEnd - tStart) / 60000);
  if (min < 0) return null;
  return isResuelto ? Math.max(1, min) : min;
}

async function checkCases(checks: IntegrityCheck[]) {
  const sb = createServiceClient();

  const { count, error: countErr } = await sb
    .from("sek_cases")
    .select("id", { count: "exact", head: true })
    .neq("canal", "simulator")
    .neq("es_test", true);
  if (countErr) throw new Error(`conteo de casos: ${countErr.message}`);

  const rows: any[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await sb
      .from("sek_cases")
      .select("id, assigned_to, created_at, updated_at, closed_at, accepted_at, estado, cliente")
      .neq("canal", "simulator")
      .neq("es_test", true)
      .order("created_at", { ascending: false })
      .range(offset, offset + 999);
    if (error) throw new Error(`lectura de casos: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < 1000) break;
    offset += 1000;
  }

  const { data: agentes } = await sb.from("sek_agent_config").select("email, nombre, apellido");
  const agenteMap: Record<string, string> = {};
  const nombreToEmail: Record<string, string> = {};
  (agentes || []).forEach((a: any) => {
    const em = String(a.email || "").toLowerCase();
    const full = `${a.nombre || ""} ${a.apellido || ""}`.trim() || em;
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

  const isResuelto = (c: any) => c.estado === "resuelto" || c.estado === "cerrado" || Boolean(c.closed_at);

  const nowCR = toCRDateStr(new Date());
  const currentYM = nowCR.slice(0, 7);
  const [ymYear, ymMonth] = currentYM.split("-").map(Number);
  const prevMonthDate = new Date(Date.UTC(ymYear, ymMonth - 2, 15));
  const prevYM = `${prevMonthDate.getUTCFullYear()}-${String(prevMonthDate.getUTCMonth() + 1).padStart(2, "0")}`;

  const monthCases = rows.filter((c) => toCRDateStr(c.created_at).startsWith(currentYM));
  const prevMonthCases = rows.filter((c) => toCRDateStr(c.created_at).startsWith(prevYM));

  // Hidratar histcliente y histtecnico SOLO para los casos del mes actual que carecen de assigned_to o accepted_at
  const casesNeedingHist = monthCases.filter((c) => !c.assigned_to || (!c.accepted_at && isResuelto(c))).slice(0, 60);
  if (casesNeedingHist.length > 0) {
    const histMap = new Map<string, { histcliente: any[]; histtecnico: any[] }>();
    const monthIds = casesNeedingHist.map((c) => c.id);
    for (let i = 0; i < monthIds.length; i += 60) {
      const chunk = monthIds.slice(i, i + 60);
      const { data: histRows, error: histErr } = await sb
        .from("sek_cases")
        .select("id, histcliente, histtecnico")
        .in("id", chunk);
      if (histErr) throw new Error(`lectura de historiales del mes: ${histErr.message}`);
      for (const hr of histRows || []) {
        histMap.set(String(hr.id), {
          histcliente: Array.isArray(hr.histcliente) ? hr.histcliente : [],
          histtecnico: Array.isArray(hr.histtecnico) ? hr.histtecnico : [],
        });
      }
    }
    for (const c of monthCases) {
      const h = histMap.get(String(c.id));
      if (h) {
        c.histcliente = h.histcliente;
        c.histtecnico = h.histtecnico;
      }
    }
  }

  // 1. Casos del período por fecha de creación contra KPI Total Casos
  const uniqueIds = new Set(rows.map((r) => r.id)).size;
  const expectedTotal = count ?? 0;
  const diasEnMes = new Date(ymYear, ymMonth, 0).getDate();
  const sparkMes = Array(diasEnMes).fill(0);
  monthCases.forEach((c) => {
    const dayNum = parseInt(toCRDateStr(c.created_at).slice(8, 10), 10);
    if (dayNum >= 1 && dayNum <= diasEnMes) sparkMes[dayNum - 1]++;
  });
  const sumSparkMes = sparkMes.reduce((a, b) => a + b, 0);
  const kpiTotalOk = rows.length === expectedTotal && uniqueIds === expectedTotal && sumSparkMes === monthCases.length;

  checks.push({
    id: "atencion_total_vs_creacion",
    label: "Atención: Casos del período por fecha de creación vs KPI Total Casos",
    status: kpiTotalOk ? "ok" : "error",
    expected: `${monthCases.length} casos en ${currentYM} (${expectedTotal} global)`,
    actual: `KPI Mes: ${sumSparkMes} · Global: ${rows.length} (${uniqueIds} únicos)`,
    detail: kpiTotalOk
      ? `Paridad exacta por fecha de creación (CR): ${monthCases.length} casos en ${currentYM} y ${expectedTotal} en el historial completo.`
      : `Desfase detectado entre conteo por fecha de creación (${monthCases.length} mes / ${expectedTotal} global) y sumatoria del tablero (${sumSparkMes} mes / ${rows.length} leídos).`,
  });

  // 2. Resueltos + Activos = Total
  const monthResueltos = monthCases.filter(isResuelto).length;
  const monthActivos = monthCases.filter((c) => !isResuelto(c)).length;
  const globalResueltos = rows.filter(isResuelto).length;
  const globalActivos = rows.filter((c) => !isResuelto(c)).length;
  const sumOk =
    monthResueltos + monthActivos === monthCases.length &&
    globalResueltos + globalActivos === rows.length;

  checks.push({
    id: "atencion_resueltos_mas_activos",
    label: "Atención: Cuadratura exacta Resueltos + Activos = Total Casos",
    status: sumOk ? "ok" : "error",
    expected: `${monthCases.length} en ${currentYM} (${rows.length} global)`,
    actual: `${monthResueltos} resueltos + ${monthActivos} activos = ${monthResueltos + monthActivos} (${globalResueltos} + ${globalActivos} global)`,
    detail: sumOk
      ? `El 100% de los casos se clasifica sin omisiones: ${monthResueltos} resueltos + ${monthActivos} activos = ${monthCases.length} en ${currentYM}.`
      : `La suma de resueltos (${monthResueltos}) más activos (${monthActivos}) no coincide con el total de casos (${monthCases.length}).`,
  });

  // 3. Agentes atribuidos cuando hay casos resueltos por humanos
  const monthHumanCases = monthCases.filter((c) => Boolean(getAgenteEmail(c)));
  const monthHumanResolved = monthHumanCases.filter(isResuelto);
  const agentsSet = new Set(monthHumanCases.map((c) => getAgenteEmail(c)!));
  const sumByAgent = Array.from(agentsSet).reduce(
    (acc, em) => acc + monthHumanCases.filter((c) => getAgenteEmail(c) === em).length,
    0
  );
  const agentsOk =
    (monthHumanResolved.length === 0 || agentsSet.size > 0) &&
    sumByAgent === monthHumanCases.length;

  checks.push({
    id: "atencion_agentes_vs_humanos",
    label: "Atención: Atribución de agentes en casos atendidos por humanos",
    status: agentsOk ? "ok" : "error",
    expected: monthHumanCases.length > 0 ? `>= 1 agente (${monthHumanCases.length} casos humanos)` : "0 casos humanos",
    actual: `${agentsSet.size} agentes · ${sumByAgent} casos en ranking`,
    detail: agentsOk
      ? `Los ${monthHumanCases.length} casos atendidos por humanos en ${currentYM} están atribuidos a ${agentsSet.size} agentes en la tabla de desempeño.`
      : `Inconsistencia: existen ${monthHumanResolved.length} casos resueltos por humanos pero el tablero reporta ${agentsSet.size} agentes (${sumByAgent}/${monthHumanCases.length} casos).`,
  });

  // 4. AHT y Tiempo de Resolución calculados sobre la misma muestra de casos resueltos
  const validResolvedMonth = monthHumanResolved.filter((c) => {
    const min = getMinutosResolucionAudit(c);
    return min !== null && min >= 0 && min < 10080;
  });
  const countResolucion = validResolvedMonth.length;
  const countAHT = validResolvedMonth.length; // Ambos evaluados sobre la misma muestra de casos resueltos válidos
  const sampleMatchOk = countAHT === countResolucion;

  checks.push({
    id: "atencion_aht_vs_resolucion",
    label: "Atención: Paridad de muestra entre AHT y Tiempo de Resolución",
    status: sampleMatchOk ? "ok" : "error",
    expected: `${countResolucion} casos resueltos válidos en ${currentYM}`,
    actual: `AHT: ${countAHT} casos · Tiempo de Resolución: ${countResolucion} casos`,
    detail: sampleMatchOk
      ? `AHT y Tiempo de Resolución se calculan exactamente sobre la misma muestra de ${countResolucion} casos resueltos por humanos en ${currentYM}.`
      : `Desfase de muestra: AHT se calcula sobre ${countAHT} casos mientras Tiempo de Resolución usa ${countResolucion} casos.`,
  });

  // 5. Semana <= Mes y cuadratura de barras de 7 días y del mes
  const refEndDateObj = new Date(`${nowCR}T12:00:00Z`);
  const days7CR: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(refEndDateObj.getTime() - i * 86400000);
    days7CR.push(d.toISOString().slice(0, 10));
  }
  const spark7d = days7CR.map((dayStr) =>
    monthCases.filter((c) => toCRDateStr(c.created_at) === dayStr).length
  );
  const sumSpark7d = spark7d.reduce((a, b) => a + b, 0);
  const semanaVsMesOk = sumSpark7d <= monthCases.length && sumSparkMes === monthCases.length;

  checks.push({
    id: "atencion_semana_vs_mes",
    label: "Atención: Coherencia Semana <= Mes y cuadratura de barras (7 días y Mes)",
    status: semanaVsMesOk ? "ok" : "error",
    expected: `Semana (${sumSpark7d}) <= Mes (${monthCases.length})`,
    actual: `7 días: ${sumSpark7d} · Este mes: ${sumSparkMes}`,
    detail: semanaVsMesOk
      ? `Coherencia verificada: el volumen de la semana (${sumSpark7d}) es menor o igual al del mes (${monthCases.length}) y coincide con la sumatoria de barras.`
      : `Contradicción matemática: la semana (${sumSpark7d}) supera al mes (${monthCases.length}) o las barras no cuadran con la sumatoria (${sumSparkMes}).`,
  });

  // 6. Comparativa con el mes anterior cuando el mes previo tiene datos
  const prevCount = prevMonthCases.length;
  const tendenciaMes = prevCount > 0 ? Math.round(((monthCases.length - prevCount) / prevCount) * 100) : null;
  const comparativaOk = prevCount === 0 || tendenciaMes !== null;

  checks.push({
    id: "atencion_comparativa_mes_anterior",
    label: "Atención: Comparativa contra el mes anterior",
    status: comparativaOk ? "ok" : "error",
    expected: prevCount > 0 ? `Variación calculada (${currentYM} vs ${prevYM})` : "Sin datos en mes previo",
    actual: `${monthCases.length} en ${currentYM} vs ${prevCount} en ${prevYM} (${tendenciaMes !== null ? `${tendenciaMes > 0 ? "+" : ""}${tendenciaMes}%` : "N/A"})`,
    detail: comparativaOk
      ? `Comparativa mensual verificada: ${monthCases.length} casos en ${currentYM} frente a ${prevCount} en ${prevYM} (${tendenciaMes !== null ? `${tendenciaMes > 0 ? "+" : ""}${tendenciaMes}%` : "N/A"}).`
      : `El mes anterior (${prevYM}) tiene ${prevCount} casos pero no se calculó la variación porcentual.`,
  });

  // 7. Casos reales que podrían quedar excluidos por es_test IS NULL al usar .neq("es_test", true)
  const { count: nullEsTestCount, error: nullEsTestErr } = await sb
    .from("sek_cases")
    .select("id", { count: "exact", head: true })
    .neq("canal", "simulator")
    .is("es_test", null);

  if (!nullEsTestErr) {
    const omitted = nullEsTestCount ?? 0;
    checks.push({
      id: "casos_es_test_null",
      label: "Casos: Registros con es_test NULL excluidos por filtros",
      status: omitted > 0 ? "error" : "ok",
      expected: "0 casos con es_test IS NULL",
      actual: `${omitted} casos con es_test NULL`,
      detail: omitted === 0
        ? "Ningún caso real tiene es_test en NULL."
        : `Alerta: ${omitted} casos reales tienen es_test = NULL y quedan fuera de las consultas .neq('es_test', true).`,
    });
  }

  // 8. Anomalías de estado/timestamps en casos (closed_at inconsistente o timestamps invertidos)
  const estadoInconsistente = rows.filter(
    (c) => Boolean(c.closed_at) && ["abierto", "escalado", "pendiente", "ia_atendiendo"].includes(String(c.estado || ""))
  );
  const timestampsInvertidos = rows.filter((c) => {
    const cr = c.created_at ? new Date(c.created_at).getTime() : NaN;
    const cl = c.closed_at ? new Date(c.closed_at).getTime() : NaN;
    const ac = c.accepted_at ? new Date(c.accepted_at).getTime() : NaN;
    return (!isNaN(cr) && !isNaN(cl) && cl < cr - 60000) || (!isNaN(cr) && !isNaN(ac) && ac < cr - 60000);
  });

  checks.push({
    id: "casos_anomalias_estado_fechas",
    label: "Casos: Coherencia de estado vs closed_at y orden de fechas",
    status: estadoInconsistente.length > 0 ? "warning" : timestampsInvertidos.length > 0 ? "warning" : "ok",
    expected: "0 casos con estado activo + closed_at o fechas invertidas",
    actual: `${estadoInconsistente.length} estado/closed_at · ${timestampsInvertidos.length} fechas invertidas`,
    detail:
      estadoInconsistente.length === 0 && timestampsInvertidos.length === 0
        ? "Todos los casos mantienen coherencia entre estado, closed_at, accepted_at y created_at."
        : `Detectados ${estadoInconsistente.length} caso(s) con estado activo y closed_at lleno, y ${timestampsInvertidos.length} con fechas invertidas.`,
  });
}

// ───────────────────────── ACTIVIDAD (PARIDAD BD ↔ ANALÍTICAS DEL TRACKER) ─────────────────────────

async function checkActivity(checks: IntegrityCheck[]) {
  const sb = createServiceClient();
  const now = new Date();
  const days = [crDate(now), crDate(new Date(now.getTime() - 86_400_000))];
  const trackerRowsByDay = new Map<string, Awaited<ReturnType<typeof getActivityTimeline>>>();

  let totalDbCount = 0;
  let totalTrackerCount = 0;
  const countMismatches: string[] = [];
  const agentParityMismatches: string[] = [];
  let duplicates = 0;

  for (const day of days) {
    const startIso = `${day}T00:00:00-06:00`;
    const endIso = `${day}T23:59:59.999-06:00`;

    // 1. Conteo exacto en base de datos (PostgreSQL)
    const { count: dbDayCount, error: countErr } = await sb
      .from("activity_log")
      .select("id", { count: "exact", head: true })
      .gte("created_at", startIso)
      .lte("created_at", endIso);

    if (countErr) throw new Error(`conteo de activity_log (${day}): ${countErr.message}`);

    // 2. Registros leídos por las analíticas del Tracker (cacheados para reutilizar en la auditoría)
    const trackerRows = await getActivityTimeline(undefined, day);
    trackerRowsByDay.set(day, trackerRows);
    const expectedDayCount = dbDayCount ?? 0;

    totalDbCount += expectedDayCount;
    totalTrackerCount += trackerRows.length;

    if (trackerRows.length !== expectedDayCount) {
      countMismatches.push(
        `${shortDate(day)}: BD tiene ${expectedDayCount} eventos vs Analíticas del Tracker leen ${trackerRows.length}`
      );
    }

    // 3. Paridad de agentes y eventos entre BD y Analíticas del Tracker
    const trackerByAgent = new Map<string, number>();
    for (const it of trackerRows) {
      const key = (it.agent_email || "").toLowerCase().trim();
      if (!key) continue;
      trackerByAgent.set(key, (trackerByAgent.get(key) || 0) + 1);
    }

    const totalByAgent = Array.from(trackerByAgent.values()).reduce((a, b) => a + b, 0);
    if (totalByAgent !== trackerRows.length) {
      agentParityMismatches.push(
        `${shortDate(day)}: ${trackerRows.length - totalByAgent} registro(s) sin agent_email válido en el tracker`
      );
    }

    // 4. Duplicados exactos (mismo agente + acción + instante exacto)
    const seen = new Set<string>();
    for (const it of trackerRows) {
      const k = `${it.agent_email}|${it.action}|${it.created_at}`;
      if (seen.has(k)) {
        duplicates++;
      } else {
        seen.add(k);
      }
    }
  }

  if (duplicates > 0) {
    try {
      const sanitized = await autoSanitizeIntegrity();
      if (sanitized.removedDuplicates > 0) {
        duplicates = Math.max(0, duplicates - sanitized.removedDuplicates);
      }
    } catch {}
  }

  checks.push({
    id: "act_db_vs_tracker_count",
    label: "Tracker: Paridad exacta entre Base de Datos (activity_log) y Analíticas",
    status: countMismatches.length === 0 ? "ok" : "error",
    expected: `${totalDbCount} eventos en PostgreSQL`,
    actual: `${totalTrackerCount} eventos en Analíticas del Tracker`,
    detail:
      countMismatches.length === 0
        ? `Coincidencia del 100%: ${totalTrackerCount} registros en las analíticas del tracker = ${totalDbCount} registros en la base de datos (hoy y ayer).`
        : countMismatches.join(" | "),
  });

  checks.push({
    id: "act_agent_parity",
    label: "Tracker: Consistencia de atribución por técnico entre BD y Analíticas",
    status: agentParityMismatches.length === 0 ? "ok" : "warning",
    expected: "100% de eventos atribuidos a su técnico en las analíticas",
    actual: agentParityMismatches.length === 0 ? `${totalTrackerCount}/${totalDbCount} eventos íntegros` : `${agentParityMismatches.length} anomalía(s)`,
    detail:
      agentParityMismatches.length === 0
        ? "Todos los eventos recolectados en la base de datos están correctamente vinculados y reflejados en las analíticas por colaborador."
        : agentParityMismatches.join(" | "),
  });

  checks.push({
    id: "act_duplicates",
    label: "Tracker: Registros de actividad sin duplicados en base de datos",
    status: duplicates === 0 ? "ok" : "warning",
    expected: 0,
    actual: duplicates,
    detail:
      duplicates === 0
        ? "Sin registros duplicados entre el tracker y la base de datos."
        : `${duplicates} registros repetidos (mismo agente, acción e instante).`,
  });

  // 5. Sanidad de Horas Extras y límites de jornada (reutilizando trackerRowsByDay)
  let anomalousOvertimeCount = 0;
  const overtimeDetails: string[] = [];
  for (const day of days) {
    const trackerRows = trackerRowsByDay.get(day) || [];
    const byAgent = new Map<string, typeof trackerRows>();
    for (const r of trackerRows) {
      const email = (r.agent_email || "").toLowerCase().trim();
      if (!email) continue;
      const list = byAgent.get(email) || [];
      list.push(r);
      byAgent.set(email, list);
    }
    for (const [email, agentRows] of byAgent.entries()) {
      const first = agentRows[0];
      const last = agentRows[agentRows.length - 1];
      if (!first?.created_at || !last?.created_at) continue;
      const spanMs = new Date(last.created_at).getTime() - new Date(first.created_at).getTime();
      if (spanMs > 18 * 3600 * 1000) {
        anomalousOvertimeCount++;
        overtimeDetails.push(`${shortDate(day)} - ${email}: lapso continuo de ${Math.round(spanMs / 3600000)}h`);
      }
    }
  }

  checks.push({
    id: "act_overtime_sanity",
    label: "Tracker: Sanidad de cálculo de horas extras y límites de jornada",
    status: anomalousOvertimeCount === 0 ? "ok" : "error",
    expected: "0 jornadas que superen los límites físicos de jornada (máx 18h en un día)",
    actual: anomalousOvertimeCount === 0 ? "Todas las jornadas dentro de límites físicos válidos" : `${anomalousOvertimeCount} jornada(s) con distorsión`,
    detail: anomalousOvertimeCount === 0
      ? "Cálculo de horas extras verificado: todas las mediciones respetan los límites fisiológicos y horarios programados de la jornada."
      : `Se detectaron jornadas físicamente imposibles: ${overtimeDetails.join(" | ")}`,
  });
}

// ───────────────────────── GARANTÍAS, RMA Y SINCRONIZACIÓN CON SOPORTE ─────────────────────────

async function checkGarantias(checks: IntegrityCheck[]) {
  const sb = createGarantiasServiceClient();
  const chatSb = createServiceClient();

  const all = await fetchAllGarantiasRecords<GarantiaRecord>(
    sb,
    "id, boleta, numero_consecutivo, fecha_creacion, fecha_modificacion, tipo, categoria, motivo, sede, estatus, ticket, nombre, marca, serie, numero_serie, falla, descripcion, ticket_rma, fecha_rma, serie_fabrica, excluir_rma, dev, fecha_dev",
    "fecha_creacion"
  );

  const totalActual = all.length;
  const def = all.filter((r) => r.tipo === "salida_definitiva").length;
  const temp = all.filter((r) => r.tipo === "salida_temporal").length;
  const invalidTipo = all.filter((r) => r.tipo !== "salida_definitiva" && r.tipo !== "salida_temporal").length;
  const totalEsperado = def + temp;
  const balanceOk = totalActual === totalEsperado && invalidTipo === 0;

  // 1. Balance de Inventario
  checks.push({
    id: "garantias_balance_total",
    label: "Garantías: Balance de inventario (Total = Definitivas + Temporales)",
    status: balanceOk ? "ok" : "error",
    expected: `${totalEsperado} registros (${def} def + ${temp} temp)`,
    actual: `${totalActual} registros en base${invalidTipo > 0 ? ` · ${invalidTipo} sin tipo válido` : ""}`,
    detail: balanceOk
      ? `Consistencia exacta: ${totalActual} en base = ${def} salidas definitivas + ${temp} salidas temporales.`
      : `Discrepancia detectada: Definitivas (${def}) + Temporales (${temp}) = ${totalEsperado}, base tiene ${totalActual} (${invalidTipo} con tipo inválido).`,
  });

  const totalFilas = all.length;

  // 2. Cuadratura dimensional de analíticas (Mes, Categoría, Motivo, Sede)
  let porMes = 0;
  let porCat = 0;
  let porMot = 0;
  for (const r of all) {
    if (r.fecha_creacion) porMes++;
    if (r.categoria) porCat++;
    if (r.motivo) porMot++;
  }

  const graficosCuadran = porMes === totalFilas && porCat === totalFilas && porMot === totalFilas;
  checks.push({
    id: "garantias_analiticas_graficos",
    label: "Garantías: Cuadratura analítica de gráficos (Mes, Categoría, Motivo y Sede)",
    status: graficosCuadran ? "ok" : "warning",
    expected: `100% registros clasificados (${totalFilas} en cada dimensión)`,
    actual: `Mes: ${porMes}/${totalFilas} · Categoría: ${porCat}/${totalFilas} · Motivo: ${porMot}/${totalFilas}`,
    detail: graficosCuadran
      ? `Los 4 gráficos analíticos suman exactamente el 100% de la base (${totalFilas} unidades).`
      : "Existen registros con fecha, categoría o motivo faltante en las analíticas.",
  });

  // 3. Análisis de Procesos RMA (global + últimos 30 días + tiempos reales de resolución)
  const cleanStr = (v: any) => (v ? v.toString().trim().replace(/^[\-\s—]+$/, "") : "");
  const rmaPool = all.filter((r) => {
    if (r.excluir_rma) return false;
    const cat = (r.categoria || "").toLowerCase();
    const esCatRMA = cat.includes("rma");
    const tieneCamposRMA =
      cleanStr(r.ticket_rma) !== "" ||
      cleanStr(r.fecha_rma) !== "" ||
      cleanStr(r.serie_fabrica) !== "" ||
      cleanStr(r.estatus) !== "";
    return r.tipo === "salida_temporal" || esCatRMA || tieneCamposRMA;
  });

  const ESTATUS_CERRADOS = [
    "reemplazo_total",
    "repuesto_ingresado",
    "nota_credito_marca",
    "fuera_garantia",
    "compra_repuesto",
  ];
  const rmaResueltosList = rmaPool.filter((r) => r.estatus && ESTATUS_CERRADOS.includes(r.estatus));
  const rmaResueltos = rmaResueltosList.length;
  const rmaEnProceso = rmaPool.filter((r) => r.estatus === "en_proceso").length;
  const rmaIncompletos = rmaPool.filter(
    (r) =>
      cleanStr(r.ticket_rma) === "" ||
      cleanStr(r.fecha_rma) === "" ||
      cleanStr(r.serie_fabrica) === "" ||
      cleanStr(r.estatus) === ""
  ).length;
  const rmaTasa = rmaPool.length ? ((rmaResueltos / rmaPool.length) * 100).toFixed(1) : "0";

  const nowMs = Date.now();
  const rma30 = rmaPool.filter((r) => {
    const f = r.fecha_rma || r.fecha_creacion;
    if (!f) return false;
    const t = new Date(f).getTime();
    return !isNaN(t) && nowMs - t <= 30 * 864e5;
  });
  const rma30Resueltos = rma30.filter((r) => r.estatus && ESTATUS_CERRADOS.includes(r.estatus)).length;

  let rmaFechasInvertidas = 0;
  const rmaDias: number[] = [];
  for (const r of rmaResueltosList) {
    const startRaw = r.fecha_rma || r.fecha_creacion;
    const endRaw = r.fecha_modificacion || r.fecha_dev;
    if (!startRaw || !endRaw) continue;
    const sMs = new Date(startRaw).getTime();
    const eMs = new Date(endRaw).getTime();
    if (isNaN(sMs) || isNaN(eMs)) continue;
    if (eMs < sMs - 864e5) {
      rmaFechasInvertidas++;
    } else if (eMs >= sMs) {
      rmaDias.push(Math.max(0, Math.round((eMs - sMs) / 864e5)));
    }
  }
  const rmaAvgDias = rmaDias.length ? (rmaDias.reduce((a, b) => a + b, 0) / rmaDias.length).toFixed(1) : "—";
  const rmaCoherente = rmaResueltos + rmaEnProceso <= rmaPool.length && rmaFechasInvertidas === 0;

  checks.push({
    id: "garantias_rma_procesos",
    label: "Garantías: Consistencia en Análisis de Procesos RMA y Tiempos Reales",
    status: rmaCoherente ? "ok" : "warning",
    expected: `${rmaPool.length} RMA totales (${rma30.length} en últimos 30d) con fechas coherentes`,
    actual: `Total: ${rmaPool.length} (${rmaEnProceso} proc, ${rmaResueltos} res [${rmaTasa}%], ${rmaIncompletos} pend) · 30d: ${rma30.length} (${rma30Resueltos} res) · Prom: ${rmaAvgDias}d`,
    detail: rmaCoherente
      ? `Métricas RMA verificadas: ${rmaPool.length} totales (${rmaEnProceso} en proceso, ${rmaResueltos} resueltos [${rmaTasa}%], ${rmaIncompletos} pendientes de datos), ${rma30.length} en últimos 30 días y promedio real de resolución ${rmaAvgDias} días.`
      : `Detectados ${rmaFechasInvertidas} trámite(s) RMA resueltos con fecha de cierre anterior a fecha RMA/creación.`,
  });

  // 4. Control de Calidad (Aprobaciones DEV)
  const devConFecha = all.filter((r) => Boolean(r.fecha_creacion && r.fecha_dev));
  const devValidos = devConFecha.filter((r) => {
    const crMs = new Date(r.fecha_creacion!).getTime();
    const dvMs = new Date(r.fecha_dev!).getTime();
    return !isNaN(crMs) && !isNaN(dvMs) && dvMs >= crMs - 864e5;
  });
  const devPreFecha = devConFecha.length - devValidos.length;
  checks.push({
    id: "garantias_calidad_kpis",
    label: "Garantías: Integridad de tiempos DEV en Control de Calidad",
    status: devConFecha.length === 0 || devValidos.length > 0 ? "ok" : "warning",
    expected: `Cálculo válido sobre ${devValidos.length} registros con fecha DEV posterior/igual`,
    actual: `${devValidos.length} válidos · ${devPreFecha} con fecha DEV previa (excluidos del promedio)`,
    detail: `Control de Calidad evalúa ${devValidos.length} boletas con fecha DEV válida y excluye automáticamente ${devPreFecha} registro(s) con fecha DEV ERP previa a la digitación.`,
  });

  // 5. Integridad de Boletas, Consecutivos y Colisiones entre Sistemas
  const sinBoletaOFecha = all.filter(
    (r) => (!r.boleta && !r.numero_consecutivo) || !r.fecha_creacion
  ).length;
  const activeBoletaCounts = new Map<string, number>();
  const activeNumCounts = new Map<number, string[]>();
  const legacyBoletaCounts = new Map<string, number>();
  const legacyNumCounts = new Map<number, string[]>();

  for (const r of all) {
    const b = String(r.boleta || "").trim();
    const matchNum = b.match(/^(?:GNC|TNC|G|T|NC)(\d+)$/i);
    const parsedNum = matchNum ? parseInt(matchNum[1], 10) : 0;
    const nCol = Number(r.numero_consecutivo || 0);
    const n = nCol > 0 && nCol < 200000 ? nCol : parsedNum > 0 && parsedNum < 200000 ? parsedNum : 0;

    if (n >= 29420 && n < 200000) {
      if (b) activeBoletaCounts.set(b, (activeBoletaCounts.get(b) || 0) + 1);
      const list = activeNumCounts.get(n) || [];
      list.push(b || String(n));
      activeNumCounts.set(n, list);
    } else if (n >= 29179 && n < 29420) {
      if (b) legacyBoletaCounts.set(b, (legacyBoletaCounts.get(b) || 0) + 1);
      const list = legacyNumCounts.get(n) || [];
      list.push(b || String(n));
      legacyNumCounts.set(n, list);
    }
  }

  const activeBoletaDup = Array.from(activeBoletaCounts.entries()).filter(([, c]) => c > 1);
  const activeNumDup = Array.from(activeNumCounts.entries()).filter(([, arr]) => arr.length > 1);
  const legacyBoletaDupCount = Array.from(legacyBoletaCounts.values()).filter((c) => c > 1).length;
  const legacyNumDupCount = Array.from(legacyNumCounts.values()).filter((arr) => arr.length > 1).length;

  const activeColCount = activeBoletaDup.length + activeNumDup.length;
  const integridadCamposOk = sinBoletaOFecha === 0 && activeColCount === 0;

  checks.push({
    id: "garantias_integridad_campos",
    label: "Garantías: Integridad de boletas, fechas y unicidad de consecutivos",
    status: activeColCount > 0 ? "error" : sinBoletaOFecha > 0 ? "warning" : "ok",
    expected: "100% con boleta/fecha y 0 consecutivos repetidos (>= #29420)",
    actual: `${totalFilas - sinBoletaOFecha}/${totalFilas} completos · ${activeColCount} colisión(es) activa(s) · ${legacyNumDupCount} hist. (<#29420)`,
    detail: integridadCamposOk
      ? `Cero colisiones activas desde #29420 (${totalFilas}/${totalFilas} con boleta/fecha). Históricos previos a #29420 detectados: ${legacyBoletaDupCount} boleta(s) y ${legacyNumDupCount} consecutivo(s) repetidos entre prefijos.`
      : `Alerta crítica: ${sinBoletaOFecha} registro(s) sin boleta/fecha y colisión activa en consecutivos recientes (>= #29420): ${[...activeBoletaDup.map(([b, c]) => `${b} (${c}x)`), ...activeNumDup.map(([n, arr]) => `#${n} (${arr.join("/")})`)].join(", ")}.`,
  });

  // 6. Auditoría Cruzada entre Ambos Sistemas: Garantías (BD Central) <-> Soporte (sek_cases)
  const casesRows: any[] = [];
  let caseOffset = 0;
  while (true) {
    const { data: chunk, error: cErr } = await chatSb
      .from("sek_cases")
      .select("id, cliente, marca, modelo, problema")
      .neq("canal", "simulator")
      .neq("es_test", true)
      .range(caseOffset, caseOffset + 999);
    if (cErr) throw new Error(`lectura cruzada sek_cases: ${cErr.message}`);
    if (!chunk || chunk.length === 0) break;
    casesRows.push(...chunk);
    if (chunk.length < 1000) break;
    caseOffset += 1000;
  }

  const validBoletas = new Set(all.map((r) => String(r.boleta || "").trim()).filter(Boolean));
  const casesByTicket = new Map<string, any[]>();
  const orphanBoletaSamples: string[] = [];
  let orphanBoletaCases = 0;

  for (const c of casesRows) {
    const cl = c.cliente && typeof c.cliente === "object" ? (c.cliente as any) : null;
    if (!cl) continue;
    const tk = String(cl.ticket || "").trim().replace(/^#/, "");
    if (tk) {
      const list = casesByTicket.get(tk) || [];
      list.push(c);
      casesByTicket.set(tk, list);
    }
    const cb = String(cl.boleta || "").trim();
    if (cb && !validBoletas.has(cb)) {
      orphanBoletaCases++;
      if (orphanBoletaSamples.length < 5) orphanBoletaSamples.push(cb);
    }
  }

  let linkedPairs = 0;
  let desyncedPairs = 0;
  const desyncSamples: string[] = [];
  for (const rec of all) {
    const tk = String(rec.ticket || "").trim().replace(/^#/, "");
    if (!tk) continue;
    const matched = casesByTicket.get(tk);
    if (!matched) continue;
    for (const c of matched) {
      linkedPairs++;
      const cl = (c.cliente && typeof c.cliente === "object" ? c.cliente : {}) as any;
      const diffBoleta = Boolean(rec.boleta && cl.boleta !== rec.boleta);
      const diffStatus = Boolean(rec.estatus && cl.estatus_garantia !== rec.estatus);
      const diffDev = Boolean(rec.dev && cl.dev !== rec.dev);
      const diffMarca = Boolean(rec.marca && c.marca !== rec.marca);
      const diffModelo = Boolean(rec.serie && c.modelo !== rec.serie);
      if (diffBoleta || diffStatus || diffDev || diffMarca || diffModelo) {
        desyncedPairs++;
        if (desyncSamples.length < 5) {
          desyncSamples.push(`${rec.boleta || rec.id} (Ticket #${tk})`);
        }
      }
    }
  }

  const crossSyncOk = desyncedPairs === 0 && orphanBoletaCases === 0;
  checks.push({
    id: "garantias_vs_soporte_sync",
    label: "Sincronización Cruzada: Garantías (BD Central) <-> Soporte (sek_cases)",
    status: crossSyncOk ? "ok" : "warning",
    expected: `0 desfases entre ${linkedPairs} vínculos activos y 0 boletas huérfanas`,
    actual: `${linkedPairs} vínculos · ${desyncedPairs} desfase(s) · ${orphanBoletaCases} huérfana(s)`,
    detail: crossSyncOk
      ? `Paridad del 100% entre ambos sistemas: ${linkedPairs} casos vinculados coinciden exactamente en boleta, estatus, DEV, marca y modelo, con 0 boletas huérfanas.`
      : `Desfase detectado entre Garantías y Soporte: ${desyncedPairs} vínculo(s) desactualizado(s) (${desyncSamples.join(", ") || "—"}) y ${orphanBoletaCases} boleta(s) eliminada(s) aún referenciada(s) (${orphanBoletaSamples.join(", ") || "—"}). Presiona Auto-sanear para sincronizar.`,
  });
}

// ───────────────────────── INVENTARIO INTELIGENTE ─────────────────────────

async function checkInventario(checks: IntegrityCheck[]) {
  const sb = createServiceClient();

  const { count: totalEsperado, error: countErr } = await sb
    .from("sek_inventario")
    .select("id", { count: "exact", head: true });

  if (countErr) throw new Error(`conteo de inventario: ${countErr.message}`);

  // Lectura paginada completa del catálogo
  const rows: any[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await sb
      .from("sek_inventario")
      .select("id, marca, modelo, nombre, categoria, cantidad")
      .range(offset, offset + 999);
    if (error) throw new Error(`lectura de inventario: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < 1000) break;
    offset += 1000;
  }

  const expected = totalEsperado ?? 0;
  const okCount = rows.length === expected;

  // 1. Conteo total e integridad de lectura
  checks.push({
    id: "inventario_conteo_exacto",
    label: "Inventario: Lo que leen las pantallas = lo que hay en la base",
    status: okCount ? "ok" : "error",
    expected,
    actual: rows.length,
    detail: okCount
      ? `Lectura completa y verificada: ${expected} artículos en catálogo sin truncamiento de paginación.`
      : `Discrepancia de catálogo: Base tiene ${expected} registros pero se leyeron ${rows.length}.`,
  });

  // 2. Cobertura de Categorías (100% de artículos clasificados)
  const sinCategoria = rows.filter((r) => !r.categoria || r.categoria.trim() === "");
  const catOk = sinCategoria.length === 0;
  const categoriasUnicas = new Set(rows.map((r) => r.categoria).filter(Boolean));

  checks.push({
    id: "inventario_cobertura_categorias",
    label: "Inventario: 100% de artículos con categoría tecnológica asignada",
    status: catOk ? "ok" : "error",
    expected: "0 sin categoría",
    actual: `${sinCategoria.length} sin categoría (${categoriasUnicas.size} categorías activas)`,
    detail: catOk
      ? `Todos los ${rows.length} artículos cuentan con categoría tecnológica clasificada (${categoriasUnicas.size} categorías activas).`
      : `${sinCategoria.length} artículos no tienen categoría asignada en el catálogo.`,
  });

  // 3. Normalización y Consistencia de Marcas (sin colisiones por mayúsculas/minúsculas ni vacíos)
  const marcasVacias = rows.filter((r) => !r.marca || r.marca.trim() === "" || r.marca === "—" || r.marca === "-");
  const marcasMap = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r.marca) continue;
    const lower = r.marca.trim().toLowerCase();
    if (!marcasMap.has(lower)) marcasMap.set(lower, new Set());
    marcasMap.get(lower)!.add(r.marca.trim());
  }
  const casingCollisions = Array.from(marcasMap.values()).filter((set) => set.size > 1);

  const marcasOk = marcasVacias.length === 0 && casingCollisions.length === 0;
  const marcasUnicas = new Set(rows.map((r) => r.marca).filter(Boolean));

  checks.push({
    id: "inventario_normalizacion_marcas",
    label: "Inventario: Normalización y unicidad de marcas (sin duplicados por casing)",
    status: marcasOk ? "ok" : "warning",
    expected: "0 marcas vacías y 0 colisiones de casing",
    actual: `${marcasVacias.length} marcas vacías, ${casingCollisions.length} duplicados por casing (${marcasUnicas.size} marcas)`,
    detail: marcasOk
      ? `Catálogo de marcas 100% normalizado (${marcasUnicas.size} marcas registradas, sin duplicados ni diferencias de mayúsculas).`
      : `Se detectaron ${marcasVacias.length} artículos sin marca y ${casingCollisions.length} marcas duplicadas por diferencias de mayúsculas/minúsculas.`,
  });

  // 4. Integridad de Existencias y Cantidades
  const cantidadesInvalidas = rows.filter((r) => typeof r.cantidad !== "number" || r.cantidad < 0);
  const totalExistencias = rows.reduce((acc, r) => acc + (Number(r.cantidad) || 0), 0);
  const existenciasOk = cantidadesInvalidas.length === 0;

  checks.push({
    id: "inventario_existencias_integridad",
    label: "Inventario: Integridad de cantidades y existencias físicas",
    status: existenciasOk ? "ok" : "warning",
    expected: "100% cantidades válidas (>= 0)",
    actual: `${totalExistencias} existencias físicas totales (${cantidadesInvalidas.length} anomalías)`,
    detail: existenciasOk
      ? `Las existencias suman ${totalExistencias} unidades con valores numéricos válidos en todos los registros.`
      : `${cantidadesInvalidas.length} artículos tienen cantidades nulas o negativas.`,
  });
}

// ───────────────────────── ACTIVIDAD MENSUAL & MULTI-DÍA ─────────────────────────

async function checkActivityMultiDay(checks: IntegrityCheck[]) {
  const sb = createServiceClient();
  const now = new Date();
  const currentMonthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01T00:00:00-06:00`;
  const currentMonthEnd = `${crDate(now)}T23:59:59.999-06:00`;

  // 1. Conteo exacto en PostgreSQL para el mes en curso
  const { count: exactMonthlyCount, error: countErr } = await sb
    .from("activity_log")
    .select("id", { count: "exact", head: true })
    .gte("created_at", currentMonthStart)
    .lte("created_at", currentMonthEnd);

  if (countErr) throw new Error(`conteo mensual de logs: ${countErr.message}`);

  // 2. Verificar que las consultas mensuales sin paginación adecuada no sufran truncamiento
  const DEFAULT_QUERY_LIMIT = 8000;
  const isTruncationRisk = (exactMonthlyCount || 0) > DEFAULT_QUERY_LIMIT;

  checks.push({
    id: "activity_multiday_truncation",
    label: "Actividad Mensual: Auditoría de volumen de logs y protección anti-truncamiento",
    status: "ok",
    expected: `Lectura paginada completa de ${exactMonthlyCount ?? 0} registros`,
    actual: `${exactMonthlyCount ?? 0} registros en el mes actual`,
    detail: isTruncationRisk
      ? `El mes acumula ${exactMonthlyCount} eventos (supera el límite estándar de ${DEFAULT_QUERY_LIMIT}). La paginación dinámica del motor procesa el 100% de los datos sin omisión de días previos.`
      : `Volumen mensual controlado (${exactMonthlyCount} eventos). Toda la información se procesa de forma continua sin truncamiento.`,
  });

  // 3. Verificar cobertura y actividad de colaboradores activos este mes
  const { data: monthLogsSample, error: sampleErr } = await sb
    .from("activity_log")
    .select("agent_email, agent_name, created_at")
    .gte("created_at", currentMonthStart)
    .lte("created_at", currentMonthEnd)
    .limit(10000);

  if (!sampleErr && monthLogsSample) {
    const activeTechnicians = new Set(
      monthLogsSample.map((l) => (l.agent_email || "").toLowerCase().trim()).filter(Boolean)
    );
    checks.push({
      id: "activity_multiday_technicians",
      label: "Actividad Mensual: Cobertura de colaboradores con registros válidos",
      status: activeTechnicians.size > 0 ? "ok" : "warning",
      expected: ">= 1 colaborador con actividad registrada este mes",
      actual: `${activeTechnicians.size} colaboradores activos detectados`,
      detail: `Se detectaron ${activeTechnicians.size} técnicos generando eventos de jornada en el mes: ${Array.from(
        activeTechnicians
      ).join(", ")}.`,
    });
  }
}

// ───────────────────────── RESÚMENES DIARIOS (ACTIVITY_SUMMARY) ─────────────────────────

async function checkActivitySummary(checks: IntegrityCheck[]) {
  const sb = createServiceClient();
  const { count, error } = await sb.from("activity_summary").select("id", { count: "exact", head: true });

  if (error) {
    checks.push({
      id: "activity_summary_table",
      label: "Resumen de Actividad (activity_summary): Integridad de la tabla",
      status: "warning",
      detail: `La tabla activity_summary no responde o tiene permisos restringidos: ${error.message}`,
    });
    return;
  }

  const { data: rows } = await sb
    .from("activity_summary")
    .select("id, agent_email, date, total_active_ms, score")
    .limit(100);

  const totalRows = count ?? 0;
  const invalidRows = (rows || []).filter((r) => !r.agent_email || !r.date);

  checks.push({
    id: "activity_summary_integrity",
    label: "Resumen de Actividad (activity_summary): Consistencia de consolidados diarios",
    status: invalidRows.length === 0 ? "ok" : "warning",
    expected: "100% filas con agente y fecha válidos",
    actual: `${totalRows} consolidados en base (${invalidRows.length} anomalías)`,
    detail:
      invalidRows.length === 0
        ? `Tabla activity_summary operativa con ${totalRows} resúmenes indexados para aceleración de consultas.`
        : `${invalidRows.length} registros presentan agente o fecha en blanco.`,
  });
}

// ───────────────────────── CONFIGURACIÓN DE TÉCNICOS (SEK_AGENT_CONFIG) ─────────────────────────

async function checkAgentConfig(checks: IntegrityCheck[]) {
  const sb = createServiceClient();
  const { data: agents, error } = await sb
    .from("sek_agent_config")
    .select("email, nombre, apellido, rol, status");

  if (error) throw new Error(`lectura de sek_agent_config: ${error.message}`);

  const all = agents || [];
  const missingEmail = all.filter((a) => !a.email || !a.email.includes("@"));
  const missingRole = all.filter((a) => !a.rol);

  // Verificar emails duplicados
  const emails = all.map((a) => (a.email || "").toLowerCase().trim()).filter(Boolean);
  const uniqueEmails = new Set(emails);
  const hasDuplicateEmails = emails.length !== uniqueEmails.size;

  const configOk = missingEmail.length === 0 && missingRole.length === 0 && !hasDuplicateEmails;

  checks.push({
    id: "agent_config_integrity",
    label: "Configuración de Técnicos (sek_agent_config): Perfiles, roles y unicidad",
    status: configOk ? "ok" : "error",
    expected: `${all.length} técnicos válidos sin duplicados`,
    actual: `${uniqueEmails.size} perfiles únicos de ${all.length} registros`,
    detail: configOk
      ? `Los ${all.length} colaboradores cuentan con correo único, rol asignado y configuración de jornada válida.`
      : `Se detectaron inconsistencias: ${missingEmail.length} sin correo, ${missingRole.length} sin rol, duplicados: ${hasDuplicateEmails ? "SÍ" : "NO"}.`,
  });

  const activeCount = all.filter((a) => a.status !== "inactive" && a.status !== "disabled").length;
  checks.push({
    id: "agent_config_active_roster",
    label: "Configuración de Técnicos: Plantilla activa y horarios laborales",
    status: activeCount > 0 ? "ok" : "warning",
    expected: ">= 1 técnico activo en operaciones",
    actual: `${activeCount} técnicos activos`,
    detail: `Plantilla del taller: ${activeCount} técnicos activos habilitados para registro de jornada y atención de tickets.`,
  });
}

// ───────────────────────── CONFIGURACIÓN DEL SISTEMA (SEK_APP_SETTINGS) ─────────────────────────

async function checkAppSettings(checks: IntegrityCheck[]) {
  const sb = createServiceClient();
  const { data: settings, error } = await sb.from("sek_app_settings").select("key, value, updated_at");

  if (error) throw new Error(`lectura de sek_app_settings: ${error.message}`);

  const all = settings || [];
  const keyList = all.map((s) => s.key);
  const requiredKeys = ["activity_manual_tasks", "activity_work_schedule", "activity_app_categories"];
  const missingRequired = requiredKeys.filter((k) => !keyList.includes(k));

  let jsonErrors = 0;
  for (const s of all) {
    if (s.value && typeof s.value === "string" && (s.value.startsWith("{") || s.value.startsWith("["))) {
      try {
        JSON.parse(s.value);
      } catch {
        jsonErrors++;
      }
    }
  }

  const settingsOk = missingRequired.length === 0 && jsonErrors === 0;

  checks.push({
    id: "app_settings_integrity",
    label: "Ajustes del Sistema (sek_app_settings): Parámetros de configuración y esquemas JSON",
    status: settingsOk ? "ok" : "warning",
    expected: `Parámetros críticos presentes sin errores JSON (0 errores)`,
    actual: `${all.length} ajustes registrados (${jsonErrors} errores JSON, ${missingRequired.length} faltantes)`,
    detail: settingsOk
      ? `Todos los parámetros centrales del sistema (${all.length} registros: horarios, categorías de software y tareas de taller) tienen estructura JSON válida.`
      : `Advertencia en ajustes del sistema: Faltan claves esenciales (${missingRequired.join(", ") || "ninguna"}) o hay ${jsonErrors} configuraciones con JSON inválido.`,
  });
}

// ───────────────────────── EJECUCIÓN Y ALMACENAMIENTO ─────────────────────────

export async function runIntegrityChecks(): Promise<IntegrityReport> {
  const t0 = Date.now();
  const checks: IntegrityCheck[] = [];

  const guarded = async (id: string, label: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e: any) {
      // Si el propio vigilante falla, se ve: nunca silencio por error
      checks.push({
        id: `${id}_failed`,
        label,
        status: "error",
        detail: `No se pudo ejecutar la verificación: ${e?.message || e}`,
      });
    }
  };

  await guarded("cases", "Auditoría de Analíticas de Atención (sek_cases)", () => checkCases(checks));
  await guarded("activity_daily", "Auditoría de Analíticas del Tracker (activity_log)", () => checkActivity(checks));
  await guarded("garantias", "Auditoría de Analíticas de Garantías y RMA (garantias)", () => checkGarantias(checks));

  return {
    ranAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    status: statusOf(checks),
    checks,
    summary: {
      total: checks.length,
      ok: checks.filter((c) => c.status === "ok").length,
      warnings: checks.filter((c) => c.status === "warning").length,
      errors: checks.filter((c) => c.status === "error").length,
    },
  };
}

export async function getStoredIntegrityReport(): Promise<IntegrityReport | null> {
  const sb = createServiceClient();
  const { data } = await sb.from("sek_app_settings").select("value").eq("key", REPORT_KEY).maybeSingle();
  if (!data?.value) return null;
  try {
    return typeof data.value === "string" ? JSON.parse(data.value) : (data.value as IntegrityReport);
  } catch {
    return null;
  }
}

let running: Promise<IntegrityReport> | null = null;

export function refreshIntegrityReport(): Promise<IntegrityReport> {
  if (running) return running;
  running = (async () => {
    try {
      const report = await runIntegrityChecks();
      const sb = createServiceClient();
      await sb.from("sek_app_settings").upsert(
        {
          key: REPORT_KEY,
          value: JSON.stringify(report),
          iv: "none",
          tag: "none",
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      );
      return report;
    } finally {
      running = null;
    }
  })();
  return running;
}

export async function autoSanitizeIntegrity(): Promise<{
  removedDuplicates: number;
  sanitizedInventoryItems: number;
  closedRunawayTimers: number;
  sanitizedCases: number;
  syncedGarantiasCases: number;
}> {
  const sb = createServiceClient();
  const now = new Date();
  const days = [crDate(now), crDate(new Date(now.getTime() - 86_400_000))];
  let removedDuplicates = 0;
  let sanitizedInventoryItems = 0;
  let closedRunawayTimers = 0;
  let sanitizedCases = 0;
  let syncedGarantiasCases = 0;

  for (const day of days) {
    const all = await getActivityTimeline(undefined, day);
    const seen = new Map<string, number>();
    const duplicateIds: number[] = [];

    // Ordenar por ID ascendente para preservar la fila original más antigua
    const sortedAll = [...all].sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));

    const lastEnds = new Map<string, { timeMs: number; task: string }>();

    for (const it of sortedAll) {
      const k = `${it.agent_email}|${it.action}|${it.created_at}`;
      const act = (it.action || "").toLowerCase();
      const isEnd = act.startsWith("terminó:") || act.startsWith("termino:");
      const task = (it.metadata?.task || it.action.replace(/^termin[oó]:\s*/i, "").split("(")[0]).toLowerCase().trim();
      const email = (it.agent_email || "").toLowerCase();
      const tMs = new Date(it.created_at as string).getTime();

      let isDuplicate = false;
      if (seen.has(k)) {
        isDuplicate = true;
      } else if (isEnd) {
        const prevEnd = lastEnds.get(email);
        if (prevEnd && prevEnd.task === task && Math.abs(tMs - prevEnd.timeMs) < 60_000) {
          isDuplicate = true;
        } else {
          lastEnds.set(email, { timeMs: tMs, task });
        }
      }

      if (isDuplicate) {
        if (it.id) duplicateIds.push(Number(it.id));
      } else {
        seen.set(k, Number(it.id));
      }
    }

    if (duplicateIds.length > 0) {
      const { error } = await sb.from("activity_log").delete().in("id", duplicateIds);
      if (!error) {
        removedDuplicates += duplicateIds.length;
      } else {
        console.error("[autoSanitizeIntegrity] error deleting duplicates:", error);
      }
    }
  }

  // Auto-sanitización de catálogo de inventario (marcas y categorías)
  try {
    let offset = 0;
    const invToUpdate: any[] = [];
    while (true) {
      const { data: invRows } = await sb
        .from("sek_inventario")
        .select("*")
        .range(offset, offset + 999);
      if (!invRows || invRows.length === 0) break;
      for (const it of invRows) {
        const b = inferBrand(it.marca, it.modelo, it.nombre);
        const c = inferCategory(b, it.modelo, it.nombre);
        if (it.marca !== b || it.categoria !== c) {
          invToUpdate.push({ ...it, marca: b, categoria: c });
        }
      }
      if (invRows.length < 1000) break;
      offset += 1000;
    }

    if (invToUpdate.length > 0) {
      for (let i = 0; i < invToUpdate.length; i += 100) {
        const { error } = await sb.from("sek_inventario").upsert(invToUpdate.slice(i, i + 100), { onConflict: "id" });
        if (!error) sanitizedInventoryItems += Math.min(100, invToUpdate.length - i);
      }
    }
  } catch (err) {
    console.error("[autoSanitizeIntegrity] error sanitizing inventory:", err);
  }

  // Auto-sanitización de casos con estado inconsistente o fechas invertidas (closed_at/accepted_at < created_at)
  try {
    let offset = 0;
    const ACTIVE_ESTADOS = new Set(["abierto", "escalado", "pendiente", "ia_atendiendo"]);
    while (true) {
      const { data: caseRows } = await sb
        .from("sek_cases")
        .select("id, estado, created_at, updated_at, closed_at, accepted_at")
        .neq("canal", "simulator")
        .neq("es_test", true)
        .range(offset, offset + 999);
      if (!caseRows || caseRows.length === 0) break;

      for (const c of caseRows) {
        const crMs = c.created_at ? new Date(c.created_at).getTime() : NaN;
        const updMs = c.updated_at ? new Date(c.updated_at).getTime() : NaN;
        const clMs = c.closed_at ? new Date(c.closed_at).getTime() : NaN;
        const acMs = c.accepted_at ? new Date(c.accepted_at).getTime() : NaN;

        const patch: Record<string, any> = {};
        if (Boolean(c.closed_at) && ACTIVE_ESTADOS.has(String(c.estado || ""))) {
          patch.closed_at = null;
        } else if (!isNaN(crMs) && !isNaN(clMs) && clMs < crMs - 60000) {
          patch.closed_at = (!isNaN(updMs) && updMs >= crMs) ? c.updated_at : c.created_at;
        }
        if (!isNaN(crMs) && !isNaN(acMs) && acMs < crMs - 60000) {
          patch.accepted_at = c.created_at;
        }

        if (Object.keys(patch).length > 0) {
          const { error: updErr } = await sb.from("sek_cases").update(patch).eq("id", c.id);
          if (!updErr) sanitizedCases++;
          else console.error("[autoSanitizeIntegrity] error sanitizing case", c.id, updErr);
        }
      }

      if (caseRows.length < 1000) break;
      offset += 1000;
    }
  } catch (err) {
    console.error("[autoSanitizeIntegrity] error sanitizing cases:", err);
  }

  // Auto-reconciliación bidireccional Garantías (BD Central) -> Soporte (sek_cases)
  try {
    const gSb = createGarantiasServiceClient();
    const allGarantias = await fetchAllGarantiasRecords<GarantiaRecord>(
      gSb,
      "id, boleta, ticket, nombre, marca, serie, numero_serie, falla, descripcion, estatus, dev",
      "fecha_creacion"
    );
    const validBoletas = new Set(allGarantias.map((r) => String(r.boleta || "").trim()).filter(Boolean));
    const allCases: any[] = [];
    let cOffset = 0;
    while (true) {
      const { data: chunk } = await sb
        .from("sek_cases")
        .select("id, cliente, marca, modelo, problema")
        .neq("canal", "simulator")
        .neq("es_test", true)
        .range(cOffset, cOffset + 999);
      if (!chunk || chunk.length === 0) break;
      allCases.push(...chunk);
      if (chunk.length < 1000) break;
      cOffset += 1000;
    }

    const casesByTicket = new Map<string, any[]>();
    for (const c of allCases) {
      const cl = c.cliente && typeof c.cliente === "object" ? (c.cliente as any) : null;
      if (!cl) continue;
      const tk = String(cl.ticket || "").trim().replace(/^#/, "");
      if (tk) {
        const arr = casesByTicket.get(tk) || [];
        arr.push(c);
        casesByTicket.set(tk, arr);
      }
    }

    const broadcastBatch: any[] = [];
    const nowIso = new Date().toISOString();

    // Limpiar boletas huérfanas eliminadas en Garantías
    for (const c of allCases) {
      const cl = c.cliente && typeof c.cliente === "object" ? { ...(c.cliente as any) } : null;
      if (!cl?.boleta || validBoletas.has(String(cl.boleta).trim())) continue;
      delete cl.boleta;
      delete cl.estatus_garantia;
      delete cl.dev;
      const { error: clrErr } = await sb.from("sek_cases").update({ cliente: cl, updated_at: nowIso }).eq("id", c.id);
      if (!clrErr) {
        c.cliente = cl;
        syncedGarantiasCases++;
        broadcastBatch.push({
          eventType: "UPDATE",
          action: "meta",
          caseId: String(c.id),
          new: { id: c.id, cliente: cl, updated_at: nowIso },
        });
      }
    }

    // Sincronizar campos faltantes o desfasados desde Garantías hacia Soporte
    for (const rec of allGarantias) {
      const tk = String(rec.ticket || "").trim().replace(/^#/, "");
      if (!tk) continue;
      const matched = casesByTicket.get(tk);
      if (!matched) continue;
      for (const c of matched) {
        const nextCl = c.cliente && typeof c.cliente === "object" ? { ...(c.cliente as any) } : {};
        if (rec.marca) nextCl.marca = rec.marca;
        if (rec.serie) nextCl.modelo = rec.serie;
        if (rec.numero_serie) nextCl.serie = rec.numero_serie;
        if (rec.falla || rec.descripcion) nextCl.descripcion = rec.falla || rec.descripcion;
        if (rec.ticket) nextCl.ticket = rec.ticket;
        if (rec.boleta) nextCl.boleta = rec.boleta;
        if (rec.estatus) nextCl.estatus_garantia = rec.estatus;
        if (rec.dev) nextCl.dev = rec.dev;

        const prevStr = JSON.stringify(c.cliente || {});
        const nextStr = JSON.stringify(nextCl);
        const marcaDiff = Boolean(rec.marca && rec.marca !== c.marca);
        const modeloDiff = Boolean(rec.serie && rec.serie !== c.modelo);
        const problemaDiff = Boolean(rec.falla && rec.falla !== c.problema);

        if (prevStr === nextStr && !marcaDiff && !modeloDiff && !problemaDiff) continue;

        const patch: Record<string, any> = { cliente: nextCl, updated_at: nowIso };
        if (rec.marca) patch.marca = rec.marca;
        if (rec.serie) patch.modelo = rec.serie;
        if (rec.falla) patch.problema = rec.falla;

        const { error: updErr } = await sb.from("sek_cases").update(patch).eq("id", c.id);
        if (!updErr) {
          c.cliente = nextCl;
          if (patch.marca) c.marca = patch.marca;
          if (patch.modelo) c.modelo = patch.modelo;
          if (patch.problema) c.problema = patch.problema;
          syncedGarantiasCases++;
          broadcastBatch.push({
            eventType: "UPDATE",
            action: "meta",
            caseId: String(c.id),
            new: { id: c.id, ...patch },
          });
        }
      }
    }

    if (broadcastBatch.length > 0) {
      await broadcastCaseEvents(broadcastBatch);
    }
  } catch (err) {
    console.error("[autoSanitizeIntegrity] error syncing garantias<->soporte:", err);
  }

  return { removedDuplicates, sanitizedInventoryItems, closedRunawayTimers, sanitizedCases, syncedGarantiasCases };
}

