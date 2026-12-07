// src/lib/schedule-engine.ts
// Motor Único Inteligente de Control de Horario y Cumplimiento de Jornada
// Se apoya en los registros de Activity Tracker (sin crear dependencia inversa).

import {
  type ActivityLog,
  type DayScheduleRule,
  type OvertimeRequest,
  type WorkScheduleConfig,
  type AgentScheduleOverride,
  getTodayCostaRica,
} from "@/lib/activity-db";
import { computeUnifiedActivityMetrics } from "@/lib/activity-engine";
import { findActiveHoliday, getCostaRicaHolidays } from "@/lib/cr-holidays";
import type { HrLeaveAction, HrLeaveKind } from "@/lib/hr-personal-db";

let lastScheduleMutationTs = 0;

export function markScheduleMutated(): void {
  lastScheduleMutationTs = Date.now();
}

export function getLastScheduleMutationTs(): number {
  return lastScheduleMutationTs;
}

export type AttendanceStatus =
  | "en_curso"
  | "puntual"
  | "compensado"
  | "tardia"
  | "salida_anticipada"
  | "justificado"
  | "vacaciones"
  | "permiso"
  | "ausente"
  | "dia_libre"
  | "extra_dia_libre";

export type OffScheduleKind = "red_night" | "red_holiday" | "red_rest_day" | "extra_day";

export interface OffScheduleSegment {
  startHHMM: string;
  endHHMM: string;
  minutes: number;
  kind: OffScheduleKind;
  multiplier: 1.5 | 2.0;
  legalRef: string;
}

export interface OffScheduleBreakdown {
  totalActiveOffScheduleMinutes: number;
  redMinutes: number;
  redNightMinutes: number;
  redHolidayOrRestMinutes: number;
  dayExtraMinutes: number;
  equivalentCompensationMinutes: number;
  segments: OffScheduleSegment[];
}

export interface AttendanceDayRecord {
  date: string;
  dayOfWeek: number;
  dayLabel: string;
  dateFormatted: string;
  isToday: boolean;
  isWorkDay: boolean;
  isHoliday?: boolean;
  holidayName?: string | null;
  scheduledStart: string;
  scheduledEnd: string;
  targetDailyHours: number;
  firstLoginTime: string | null;
  lastLogoutTime: string | null;
  firstLoginHHMM?: string | null;
  lastLogoutHHMM?: string | null;
  isShiftActive: boolean;
  lateMinutes: number;
  rawLateMinutes?: number;
  compensatedLateMinutes?: number;
  netLateMinutes?: number;
  compensationDetail?: string | null;
  earlyLeaveMinutes: number;
  activeMinutes: number;
  workdayMinutes: number;
  idleMinutes: number;
  breakMinutes: number;
  restBreakMinutes: number;
  sanitaryMinutes: number;
  justifiedMinutes: number;
  expectedBreakMinutes?: number;
  requiredDailyMinutes?: number;
  remainingDailyMinutes?: number;
  dailyBalanceMinutes?: number;
  scheduleChangeDetected?: boolean;
  entryDeltaMinutes?: number;
  dynamicTargetEndHHMM?: string | null;
  projectedEndHHMM?: string | null;
  compliancePercent: number;
  overtimeMinutes: number;
  outsideWindowMinutes?: number;
  overTargetMinutes?: number;
  offSchedule?: OffScheduleBreakdown | null;
  overtimeStatus: "approved" | "pending" | "rejected" | "none";
  overtimeRequestId: string | null;
  overtimeNotes: string | null;
  overtimeReviewedBy: string | null;
  leaveInfo?: {
    id: number;
    kind: HrLeaveKind;
    tipoAccion: string;
    status: "approved" | "pending" | "rejected";
    estadoRaw: string;
    totalDias: number;
    approvedBy: string | null;
  } | null;
  status: AttendanceStatus;
}

export interface AttendanceSummary {
  totalWorkDays: number;
  attendedDays: number;
  punctualDays: number;
  compensatedDaysCount: number;
  totalCompensatedMinutes: number;
  punctualityRate: number;
  lateDaysCount: number;
  rawLateDaysCount: number;
  totalLateMinutes: number;
  totalNetLateMinutes: number;
  earlyLeaveCount: number;
  totalEarlyLeaveMinutes: number;
  absentDaysCount: number;
  scheduleChangeDaysCount: number;
  totalRequiredMinutes: number;
  totalFulfilledMinutes: number;
  netHoursBalanceMinutes: number;
  dailyGoalComplianceRate: number;
  totalOvertimeApprovedMin: number;
  totalOvertimePendingMin: number;
  totalRedHoursMinutes?: number;
  totalOffScheduleDayExtraMinutes?: number;
  totalEquivalentCompensationMinutes?: number;
  redHoursDaysCount?: number;
  totalActiveMinutes: number;
  totalIdleMinutes: number;
  totalRestBreakMinutes: number;
  totalSanitaryMinutes: number;
  totalJustifiedMinutes: number;
  approvedLeaveDaysCount?: number;
}

export interface ResolvedShift {
  date: string;
  dayOfWeek: number;
  dayLabel: string;
  dateFormatted: string;
  isWorkDay: boolean;
  isHoliday: boolean;
  holidayName: string | null;
  scheduledStart: string;
  scheduledEnd: string;
  targetDailyHours: number;
  targetDailyMinutes: number;
  scheduledSpanMinutes: number;
  expectedBreakMinutes: number;
  toleranceMinutes: number;
  shiftSource: "mixed_day" | "agent_custom" | "global";
}

export interface SmartShiftSuggestion {
  detectedStart: string;
  detectedEnd: string;
  targetDailyHours: number;
  sampleDays: number;
  avgEntryDeltaMinutes: number;
  reason: string;
  kind: "today_shift_change" | "recurring_shift_pattern";
}

export interface SmartScheduleAlert {
  id: string;
  severity: "info" | "warning" | "critical";
  kind:
    | "shift_change"
    | "compensated_late"
    | "uncompensated_late"
    | "overtime_pending"
    | "red_hours"
    | "deficit_hours"
    | "goal_completed";
  title: string;
  detail: string;
  date?: string;
}

export interface HolidayCountdownItem {
  date: string;
  dateFormatted: string;
  name: string;
  mandatory: boolean;
  daysUntil: number;
}

export interface PeriodCalendarStatus {
  monthLabel: string;
  monthStart: string;
  monthEnd: string;
  totalWorkDaysInMonth: number;
  elapsedWorkDaysInMonth: number;
  remainingWorkDaysInMonth: number;
  remainingCalendarDaysInMonth: number;
  remainingRestDaysInMonth: number;
  holidaysInMonth: HolidayCountdownItem[];
  remainingHolidaysInMonth: HolidayCountdownItem[];
  approvedLeaveDaysRemaining?: number;
  nextHoliday: HolidayCountdownItem | null;
}

export interface ScheduleVariationLog {
  id: string;
  date: string;
  dateFormatted: string;
  dayLabel: string;
  category:
    | "shift_change"
    | "compensated_late"
    | "uncompensated_late"
    | "early_leave"
    | "overtime"
    | "red_hours"
    | "holiday_work"
    | "manual_justification"
    | "hr_leave";
  scheduledWindow: string;
  actualWindow: string;
  deltaMinutes: number;
  summary: string;
  justification: string;
  statusLabel: string;
}

export interface AgentSmartInsights {
  todayRecord: AttendanceDayRecord | null;
  shiftChangeDetectedToday: boolean;
  todayEntryDeltaMinutes: number;
  todayDynamicEndHHMM: string | null;
  todayProjectedEndHHMM: string | null;
  todayRequiredMinutes: number;
  todayFulfilledMinutes: number;
  todayRemainingMinutes: number;
  todayCompensatedMinutes: number;
  todayCompensationDetail: string | null;
  typicalEntryHHMM: string | null;
  typicalExitHHMM: string | null;
  streakPunctualDays: number;
  shiftSuggestion: SmartShiftSuggestion | null;
  alerts: SmartScheduleAlert[];
  variationLogs: ScheduleVariationLog[];
}

export const DAY_LABELS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
export const MONTH_LABELS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export function parseHHMMToMinutes(hhmm: string | null | undefined, fallback = 480): number {
  if (!hhmm || typeof hhmm !== "string") return fallback;
  const clean = hhmm.trim();
  const match = clean.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return fallback;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return fallback;
  return ((h % 24) * 60 + (m % 60));
}

export function minutesToHHMM(totalMin: number): string {
  const norm = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(norm / 60);
  const m = norm % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatMinutesHuman(minutes: number): string {
  const abs = Math.abs(Math.round(minutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h === 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function isoToCRDateStr(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
  } catch {
    return "";
  }
}

export function isoToCRTimeDisplay(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("es-CR", {
      timeZone: "America/Costa_Rica",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return "";
  }
}

export function isoToCRMinutesOfDay(iso: string): number | null {
  try {
    const formatted = new Date(iso).toLocaleTimeString("en-GB", {
      timeZone: "America/Costa_Rica",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const parts = formatted.split(":");
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    return (h % 24) * 60 + (m % 60);
  } catch {
    return null;
  }
}

export function getCurrentCRMinutesOfDay(nowDate: Date = new Date()): number {
  return isoToCRMinutesOfDay(nowDate.toISOString()) ?? 720;
}

export function buildDateRangeCR(startDate: string, endDate: string): string[] {
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endDate.split("-").map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) return [];

  const cur = new Date(Date.UTC(sy, sm - 1, sd, 12, 0, 0));
  const endObj = new Date(Date.UTC(ey, em - 1, ed, 12, 0, 0));
  const dates: string[] = [];

  while (cur <= endObj && dates.length < 450) {
    dates.push(
      `${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, "0")}-${String(cur.getUTCDate()).padStart(2, "0")}`
    );
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

/**
 * Resuelve la configuración efectiva de horario para un colaborador usando el horario global
 * ya cargado en memoria (evita consultas N+1 a Supabase).
 */
export function resolveAgentScheduleConfig(
  globalConfig: WorkScheduleConfig,
  agentEmail?: string
): WorkScheduleConfig & {
  isCustom: boolean;
  globalSchedule: Omit<WorkScheduleConfig, "agentSchedules">;
} {
  const cleanEmail = (agentEmail || "").toLowerCase().trim();
  const agentOverride: AgentScheduleOverride | undefined = cleanEmail
    ? globalConfig.agentSchedules?.[cleanEmail]
    : undefined;

  const { agentSchedules: _ignored, ...globalOnly } = globalConfig;
  const globalNorm = {
    ...globalOnly,
    toleranceMinutes: Math.max(1, Number(globalConfig.toleranceMinutes) || 3),
  };

  if (agentOverride?.custom) {
    return {
      ...globalConfig,
      isCustom: true,
      globalSchedule: globalNorm,
      scheduleStart: agentOverride.scheduleStart || globalConfig.scheduleStart,
      scheduleEnd: agentOverride.scheduleEnd || globalConfig.scheduleEnd,
      scheduleEnabled:
        agentOverride.scheduleEnabled !== undefined
          ? agentOverride.scheduleEnabled
          : globalConfig.scheduleEnabled,
      workDays:
        Array.isArray(agentOverride.workDays) && agentOverride.workDays.length > 0
          ? agentOverride.workDays
          : globalConfig.workDays,
      targetDailyHours: Number(agentOverride.targetDailyHours) || globalConfig.targetDailyHours || 8,
      toleranceMinutes: Math.max(1, Number(globalConfig.toleranceMinutes) || 3),
      useMixedSchedule: Boolean(agentOverride.useMixedSchedule),
      daySchedules: agentOverride.daySchedules || globalConfig.daySchedules || {},
    };
  }

  return {
    ...globalConfig,
    isCustom: false,
    globalSchedule: globalNorm,
    toleranceMinutes: Math.max(1, Number(globalConfig.toleranceMinutes) || 3),
    targetDailyHours: Number(globalConfig.targetDailyHours) || 8,
  };
}

/**
 * Fuente única de verdad para resolver el turno efectivo de un colaborador en una fecha CR específica.
 */
export function resolveEffectiveShift(
  schedule: WorkScheduleConfig & { isCustom?: boolean },
  dateStr: string
): ResolvedShift {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dtObj = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dayOfWeek = dtObj.getUTCDay();
  const dayLabel = DAY_LABELS[dayOfWeek] || "";
  const dateFormatted = `${String(d).padStart(2, "0")} ${MONTH_LABELS[(m - 1) % 12] || ""}`;

  const workDays =
    Array.isArray(schedule.workDays) && schedule.workDays.length > 0
      ? schedule.workDays
      : [1, 2, 3, 4, 5];

  const activeHoliday = findActiveHoliday(dateStr, schedule.holidays);
  const isWorkDay = workDays.includes(dayOfWeek) && !activeHoliday;

  let scheduledStart = schedule.scheduleStart || "08:00";
  let scheduledEnd = schedule.scheduleEnd || "17:00";
  let targetDailyHours = Number(schedule.targetDailyHours) || 8;
  let shiftSource: "mixed_day" | "agent_custom" | "global" = schedule.isCustom
    ? "agent_custom"
    : "global";

  const dayRule: DayScheduleRule | undefined =
    schedule.useMixedSchedule && schedule.daySchedules
      ? schedule.daySchedules[dayOfWeek]
      : undefined;

  if (dayRule) {
    if (dayRule.start) scheduledStart = dayRule.start;
    if (dayRule.end) scheduledEnd = dayRule.end;
    if (dayRule.targetHours) targetDailyHours = Number(dayRule.targetHours);
    shiftSource = "mixed_day";
  }

  const startMins = parseHHMMToMinutes(scheduledStart, 480);
  const endMins = parseHHMMToMinutes(scheduledEnd, 1020);
  let scheduledSpanMinutes = endMins - startMins;
  if (scheduledSpanMinutes <= 0) scheduledSpanMinutes += 1440;

  const targetDailyMinutes = Math.max(60, Math.round(targetDailyHours * 60));
  // Diferencia entre la ventana total de reloj (ej. 08:00-17:00 = 540m) y la meta productiva (8h = 480m) => 60m de almuerzo esperado
  const expectedBreakMinutes =
    scheduledSpanMinutes > targetDailyMinutes
      ? Math.min(150, scheduledSpanMinutes - targetDailyMinutes)
      : 0;

  return {
    date: dateStr,
    dayOfWeek,
    dayLabel,
    dateFormatted,
    isWorkDay,
    isHoliday: Boolean(activeHoliday),
    holidayName: activeHoliday ? activeHoliday.name : null,
    scheduledStart,
    scheduledEnd,
    targetDailyHours,
    targetDailyMinutes,
    scheduledSpanMinutes,
    expectedBreakMinutes,
    toleranceMinutes: Math.max(1, Number(schedule.toleranceMinutes) || 3),
    shiftSource,
  };
}

/**
 * Calcula tiempo activo realizado estrictamente fuera del horario asignado o por encima de la meta diaria.
 */
/**
 * Código de Trabajo de Costa Rica:
 * - Art. 135: Jornada nocturna de 19:00 a 05:00; diurna de 05:00 a 19:00.
 * - Art. 136 y 139: Hora ordinaria nocturna (6h) equivale a 8/6 = 1.333x; con recargo extra +50% = 2.0x (Hora Roja / Doble).
 * - Art. 139: Hora extra diurna fuera de turno = 1.5x (+50%).
 * - Art. 148 (Feriado obligatorio) y Art. 152 (Día de descanso semanal) = 2.0x (Hora Roja / Doble).
 * Solo contabiliza intervalos de ACTIVIDAD REAL; la inactividad fuera de horario se descarta por completo.
 */
function isPassiveOffScheduleLog(ev: ActivityLog): boolean {
  const catL = String(ev.category || "").toLowerCase();
  const actL = String(ev.action || "").toLowerCase();
  const meta = (ev.metadata || {}) as Record<string, any>;
  if (
    catL === "inactividad" ||
    catL === "inactivo" ||
    catL === "descansos" ||
    catL === "descanso" ||
    catL === "pausa sanitaria" ||
    catL === "pausa" ||
    catL.includes("inactiv") ||
    catL.includes("descanso") ||
    catL.includes("sanitaria")
  ) {
    return true;
  }
  if (
    actL.includes("sin actividad") ||
    actL.includes("pantalla bloqueada") ||
    actL.includes("lockapp") ||
    actL.includes("mystify") ||
    actL.endsWith(".scr") ||
    actL.includes("pausa prolongada") ||
    actL.includes("pausa operativa") ||
    actL.includes("almuerzo") ||
    actL.includes("baño") ||
    actL.includes("bano")
  ) {
    return true;
  }
  if (
    meta.reason === "idle_timeout" ||
    meta.reason === "idle_completed" ||
    meta.reason === "lock_screen"
  ) {
    return true;
  }
  return false;
}

function intersectRange(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number
): [number, number] | null {
  const s = Math.max(aStart, bStart);
  const e = Math.min(aEnd, bEnd);
  return e > s ? [s, e] : null;
}

function msToCRHHMM(ms: number): string {
  const mins = isoToCRMinutesOfDay(new Date(ms).toISOString());
  return mins !== null ? minutesToHHMM(mins) : "00:00";
}

/**
 * Calcula tiempo activo realizado estrictamente fuera del horario asignado o por encima de la meta diaria,
 * clasificando Horas Rojas (2x: nocturnas 19:00-05:00 Art. 135/136/139 CR, feriados Art. 148 CR y días libres Art. 152 CR)
 * y Horas Extra Diurnas (1.5x: Art. 139 CR). La inactividad fuera de turno se ignora al 100%.
 */
export function computeOffScheduleOvertime(
  dayLogs: ActivityLog[],
  shift: ResolvedShift,
  productiveMs: number
): {
  overtimeMinutes: number;
  outsideWindowMinutes: number;
  overTargetMinutes: number;
  offSchedule: OffScheduleBreakdown;
} {
  const dayStartMs = new Date(`${shift.date}T00:00:00-06:00`).getTime();
  const dayEndMs = dayStartMs + 24 * 3600 * 1000;
  const crNightMorningEndMs = dayStartMs + 5 * 3600 * 1000; // 05:00 CR (Art. 135)
  const crNightEveningStartMs = dayStartMs + 19 * 3600 * 1000; // 19:00 CR (Art. 135)

  const schedStartMs = new Date(`${shift.date}T${shift.scheduledStart.padStart(5, "0")}:00-06:00`).getTime();
  let schedEndMs = new Date(`${shift.date}T${shift.scheduledEnd.padStart(5, "0")}:00-06:00`).getTime();
  if (!isNaN(schedStartMs) && !isNaN(schedEndMs) && schedEndMs <= schedStartMs) {
    schedEndMs += 24 * 3600 * 1000;
  }

  // 1. Extraer solo intervalos de actividad real (descartando inactividad, bloqueos y descansos)
  const sorted = dayLogs
    .filter((ev) => Boolean(ev?.created_at))
    .slice()
    .sort((a, b) => new Date(a.created_at || "").getTime() - new Date(b.created_at || "").getTime());

  const rawActiveIntervals: Array<[number, number]> = [];
  for (let i = 0; i < sorted.length; i++) {
    const ev = sorted[i];
    if (isPassiveOffScheduleLog(ev)) continue;

    const actL = String(ev.action || "").toLowerCase();
    const meta = (ev.metadata || {}) as Record<string, any>;
    const isManualStart = (actL.startsWith("inició:") || actL.startsWith("inicio:")) && Boolean(meta.manual || meta.task);
    if (isManualStart) continue; // Su duración se imputa en "Terminó:" o en los eventos activos intermedios

    const evTimeMs = new Date(ev.created_at || "").getTime();
    if (isNaN(evTimeMs)) continue;

    const rawDur =
      Number(ev.duration_ms || (meta.duration_seconds ? meta.duration_seconds * 1000 : 0)) || 0;

    if (rawDur > 0) {
      const capMs = meta.manual || meta.task ? 4 * 3600 * 1000 : 30 * 60 * 1000;
      const dur = Math.min(rawDur, capMs);
      const clipped = intersectRange(evTimeMs - dur, evTimeMs, dayStartMs, dayEndMs);
      if (clipped) rawActiveIntervals.push(clipped);
    } else {
      // Ping o acción web/chat sin duration_ms explícita: acotar al siguiente evento solo si es continuo (<= 8 min) y activo
      const nextEv = sorted[i + 1];
      let endMs = evTimeMs + 60_000;
      if (nextEv && !isPassiveOffScheduleLog(nextEv)) {
        const nextMs = new Date(nextEv.created_at || "").getTime();
        const gap = nextMs - evTimeMs;
        if (!isNaN(nextMs) && gap > 0 && gap <= 8 * 60 * 1000) {
          endMs = nextMs;
        }
      }
      const clipped = intersectRange(evTimeMs, endMs, dayStartMs, dayEndMs);
      if (clipped) rawActiveIntervals.push(clipped);
    }
  }

  // 2. Fusionar intervalos activos superpuestos o adyacentes (<= 2 min) para evitar doble conteo web + desktop
  rawActiveIntervals.sort((a, b) => a[0] - b[0]);
  const mergedActive: Array<[number, number]> = [];
  for (const [s, e] of rawActiveIntervals) {
    const last = mergedActive[mergedActive.length - 1];
    if (last && s <= last[1] + 2 * 60 * 1000) {
      last[1] = Math.max(last[1], e);
    } else {
      mergedActive.push([s, e]);
    }
  }

  // 3. Recortar estrictamente fuera de la ventana laboral (en día libre/feriado todo el tiempo activo es fuera de jornada)
  const offSlices: Array<[number, number]> = [];
  if (!shift.isWorkDay || isNaN(schedStartMs) || isNaN(schedEndMs)) {
    for (const seg of mergedActive) offSlices.push(seg);
  } else {
    for (const [s, e] of mergedActive) {
      const before = intersectRange(s, e, dayStartMs, schedStartMs);
      if (before) offSlices.push(before);
      const after = intersectRange(s, e, schedEndMs, dayEndMs);
      if (after) offSlices.push(after);
    }
  }

  // 4. Clasificar cada bloque activo fuera de horario según el Código de Trabajo de Costa Rica
  type RawClassified = {
    startMs: number;
    endMs: number;
    activeMs: number;
    kind: OffScheduleKind;
    multiplier: 1.5 | 2.0;
    legalRef: string;
  };
  const classified: RawClassified[] = [];

  for (const [s, e] of offSlices) {
    if (!shift.isWorkDay) {
      const isHol = Boolean(shift.isHoliday);
      classified.push({
        startMs: s,
        endMs: e,
        activeMs: e - s,
        kind: isHol ? "red_holiday" : "red_rest_day",
        multiplier: 2.0,
        legalRef: isHol
          ? `Art. 148 CR · Feriado${shift.holidayName ? ` (${shift.holidayName})` : ""} (Pago Doble 2×)`
          : "Art. 152 CR · Día de Descanso Semanal (Pago Doble 2×)",
      });
      continue;
    }

    const nightMorning = intersectRange(s, e, dayStartMs, crNightMorningEndMs);
    if (nightMorning) {
      classified.push({
        startMs: nightMorning[0],
        endMs: nightMorning[1],
        activeMs: nightMorning[1] - nightMorning[0],
        kind: "red_night",
        multiplier: 2.0,
        legalRef: "Art. 135/136/139 CR · Franja Nocturna 19:00–05:00 (Hora Roja 2×)",
      });
    }

    const diurnalExtra = intersectRange(s, e, crNightMorningEndMs, crNightEveningStartMs);
    if (diurnalExtra) {
      classified.push({
        startMs: diurnalExtra[0],
        endMs: diurnalExtra[1],
        activeMs: diurnalExtra[1] - diurnalExtra[0],
        kind: "extra_day",
        multiplier: 1.5,
        legalRef: "Art. 139 CR · Extra Diurna Fuera de Horario (1.5×)",
      });
    }

    const nightEvening = intersectRange(s, e, crNightEveningStartMs, dayEndMs);
    if (nightEvening) {
      classified.push({
        startMs: nightEvening[0],
        endMs: nightEvening[1],
        activeMs: nightEvening[1] - nightEvening[0],
        kind: "red_night",
        multiplier: 2.0,
        legalRef: "Art. 135/136/139 CR · Franja Nocturna 19:00–05:00 (Hora Roja 2×)",
      });
    }
  }

  // 5. Agrupar segmentos del mismo tipo cercanos (<= 15 min) preservando únicamente los minutos activos reales
  classified.sort((a, b) => a.startMs - b.startMs);
  const grouped: RawClassified[] = [];
  for (const item of classified) {
    const prev = grouped[grouped.length - 1];
    if (prev && prev.kind === item.kind && item.startMs <= prev.endMs + 15 * 60 * 1000) {
      prev.endMs = Math.max(prev.endMs, item.endMs);
      prev.activeMs += item.activeMs;
    } else {
      grouped.push({ ...item });
    }
  }

  let redNightMs = 0;
  let redHolidayOrRestMs = 0;
  let dayExtraMs = 0;
  const segments: OffScheduleSegment[] = [];

  for (const g of grouped) {
    const mins = Math.round(g.activeMs / 60000);
    if (g.kind === "red_night") redNightMs += g.activeMs;
    else if (g.kind === "red_holiday" || g.kind === "red_rest_day") redHolidayOrRestMs += g.activeMs;
    else dayExtraMs += g.activeMs;

    if (mins >= 5) {
      segments.push({
        startHHMM: msToCRHHMM(g.startMs),
        endHHMM: msToCRHHMM(g.endMs),
        minutes: mins,
        kind: g.kind,
        multiplier: g.multiplier,
        legalRef: g.legalRef,
      });
    }
  }

  // Si fue día libre/feriado pero solo hubo justificación manual (sin logs con timestamps fuera de ventana), usar productiveMs
  if (!shift.isWorkDay && redHolidayOrRestMs === 0 && productiveMs >= 5 * 60 * 1000) {
    redHolidayOrRestMs = productiveMs;
  }

  const redNightMinutes = Math.round(redNightMs / 60000);
  const redHolidayOrRestMinutes = Math.round(redHolidayOrRestMs / 60000);
  const redMinutes = redNightMinutes + redHolidayOrRestMinutes;
  const dayExtraMinutes = Math.round(dayExtraMs / 60000);
  const totalActiveOffScheduleMinutes = redMinutes + dayExtraMinutes;
  const equivalentCompensationMinutes = Math.round(redMinutes * 2 + dayExtraMinutes * 1.5);

  const offSchedule: OffScheduleBreakdown = {
    totalActiveOffScheduleMinutes,
    redMinutes,
    redNightMinutes,
    redHolidayOrRestMinutes,
    dayExtraMinutes,
    equivalentCompensationMinutes,
    segments,
  };

  if (!shift.isWorkDay) {
    const mins = Math.max(Math.round(productiveMs / 60000), totalActiveOffScheduleMinutes);
    return { overtimeMinutes: mins, outsideWindowMinutes: mins, overTargetMinutes: mins, offSchedule };
  }

  const targetMs = shift.targetDailyMinutes * 60000;
  const overTargetMs = Math.max(0, productiveMs - targetMs);
  const outsideWindowMs = redNightMs + redHolidayOrRestMs + dayExtraMs;

  const outsideWindowMinutes = Math.round(outsideWindowMs / 60000);
  const overTargetMinutes = Math.round(overTargetMs / 60000);
  const overtimeMinutes = Math.round(Math.max(overTargetMs, outsideWindowMs) / 60000);

  return { overtimeMinutes, outsideWindowMinutes, overTargetMinutes, offSchedule };
}(
  dayLogs: ActivityLog[],
  shift: ResolvedShift,
  productiveMs: number
): {
  overtimeMinutes: number;
  outsideWindowMinutes: number;
  overTargetMinutes: number;
} {
  if (!shift.isWorkDay) {
    const mins = Math.round(productiveMs / 60000);
    return { overtimeMinutes: mins, outsideWindowMinutes: mins, overTargetMinutes: mins };
  }

  const targetMs = shift.targetDailyMinutes * 60000;
  const overTargetMs = Math.max(0, productiveMs - targetMs);

  const schedStartMs = new Date(`${shift.date}T${shift.scheduledStart.padStart(5, "0")}:00-06:00`).getTime();
  let schedEndMs = new Date(`${shift.date}T${shift.scheduledEnd.padStart(5, "0")}:00-06:00`).getTime();
  if (!isNaN(schedStartMs) && !isNaN(schedEndMs) && schedEndMs <= schedStartMs) {
    schedEndMs += 24 * 3600 * 1000;
  }

  let outsideWindowMs = 0;
  for (const ev of dayLogs) {
    const catL = String(ev.category || "").toLowerCase();
    if (catL === "inactividad" || catL === "descansos" || catL === "pausa sanitaria") continue;
    const evEndMs = new Date(ev.created_at || "").getTime();
    const rawDur =
      Number(ev.duration_ms || (ev.metadata?.duration_seconds ? ev.metadata.duration_seconds * 1000 : 0)) || 0;
    const dur = Math.min(Math.max(0, rawDur), 30 * 60 * 1000);
    if (!isNaN(evEndMs) && !isNaN(schedStartMs) && !isNaN(schedEndMs) && dur > 0) {
      const evStartMs = evEndMs - dur;
      const beforeShiftMs = Math.max(0, Math.min(evEndMs, schedStartMs) - evStartMs);
      const afterShiftMs = Math.max(0, evEndMs - Math.max(evStartMs, schedEndMs));
      outsideWindowMs += beforeShiftMs + afterShiftMs;
    }
  }

  const outsideWindowMinutes = Math.round(outsideWindowMs / 60000);
  const overTargetMinutes = Math.round(overTargetMs / 60000);
  const overtimeMinutes = Math.round(Math.max(overTargetMs, outsideWindowMs) / 60000);

  return { overtimeMinutes, outsideWindowMinutes, overTargetMinutes };
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

/**
 * Evalúa un rango completo de fechas para un colaborador usando el Activity Tracker como fuente
 * y aplicando reglas inteligentes de compensación (ej. tardía repuesta con almuerzo más corto o extensión de salida),
 * detección de cambio de horario en tiempo real y conteo de cumplimiento diario.
 */
export function evaluateAgentAttendancePeriod(params: {
  agentEmail: string;
  schedule: WorkScheduleConfig & {
    isCustom?: boolean;
    useMixedSchedule?: boolean;
    daySchedules?: Record<number, DayScheduleRule>;
  };
  startDate: string;
  endDate: string;
  todayCR?: string;
  nowMs?: number;
  dayLogsMap: Map<string, ActivityLog[]>;
  overtimeByDate: Map<string, OvertimeRequest>;
  appMappings: Record<string, any>;
  hrLeaves?: HrLeaveAction[];
}): {
  records: AttendanceDayRecord[];
  summary: AttendanceSummary;
  insights: AgentSmartInsights;
} {
  const {
    schedule,
    startDate,
    endDate,
    todayCR = getTodayCostaRica(),
    nowMs = Date.now(),
    dayLogsMap,
    overtimeByDate,
    appMappings,
    hrLeaves = [],
  } = params;

  const findLeaveForDate = (dStr: string): HrLeaveAction | null => {
    const approved = hrLeaves.find(
      (lv) => lv.status === "approved" && lv.fechaRige <= dStr && lv.fechaHasta >= dStr
    );
    if (approved) return approved;
    return (
      hrLeaves.find(
        (lv) => lv.status === "pending" && lv.fechaRige <= dStr && lv.fechaHasta >= dStr
      ) || null
    );
  };

  const dates = buildDateRangeCR(startDate, endDate);
  const nowMinutesCR = getCurrentCRMinutesOfDay(new Date(nowMs));
  const records: AttendanceDayRecord[] = [];

  for (const dateStr of dates) {
    const shift = resolveEffectiveShift(schedule, dateStr);
    const isToday = dateStr === todayCR;
    const dayLogs = (dayLogsMap.get(dateStr) || []).slice().sort(
      (a, b) => new Date(a.created_at || "").getTime() - new Date(b.created_at || "").getTime()
    );
    const otReq = overtimeByDate.get(dateStr);
    const hrLeave = findLeaveForDate(dateStr);
    const isApprovedLeave = Boolean(hrLeave && hrLeave.status === "approved");
    const leaveInfoPayload = hrLeave
      ? {
          id: hrLeave.id,
          kind: hrLeave.kind,
          tipoAccion: hrLeave.tipoAccion,
          status: hrLeave.status,
          estadoRaw: hrLeave.estadoRaw,
          totalDias: hrLeave.totalDias,
          approvedBy: hrLeave.approvedBy,
        }
      : null;

    if (dayLogs.length === 0) {
      const leaveStatus: AttendanceStatus = !shift.isWorkDay
        ? otReq
          ? "extra_dia_libre"
          : "dia_libre"
        : isApprovedLeave
        ? hrLeave!.kind === "vacaciones"
          ? "vacaciones"
          : "permiso"
        : "ausente";

      records.push({
        date: dateStr,
        dayOfWeek: shift.dayOfWeek,
        dayLabel: shift.dayLabel,
        dateFormatted: shift.dateFormatted,
        isToday,
        isWorkDay: shift.isWorkDay && !isApprovedLeave,
        isHoliday: shift.isHoliday,
        holidayName: shift.holidayName,
        scheduledStart: shift.scheduledStart,
        scheduledEnd: shift.scheduledEnd,
        targetDailyHours: shift.targetDailyHours,
        firstLoginTime: null,
        lastLogoutTime: null,
        firstLoginHHMM: null,
        lastLogoutHHMM: null,
        isShiftActive: false,
        lateMinutes: 0,
        rawLateMinutes: 0,
        compensatedLateMinutes: 0,
        netLateMinutes: 0,
        compensationDetail: isApprovedLeave
          ? `${hrLeave!.tipoAccion}${hrLeave!.approvedBy ? ` (Aprobado por: ${hrLeave!.approvedBy})` : ""}`
          : null,
        earlyLeaveMinutes: 0,
        activeMinutes: 0,
        workdayMinutes: 0,
        idleMinutes: 0,
        breakMinutes: 0,
        restBreakMinutes: 0,
        sanitaryMinutes: 0,
        justifiedMinutes: 0,
        expectedBreakMinutes: shift.expectedBreakMinutes,
        requiredDailyMinutes: shift.isWorkDay && !isApprovedLeave ? shift.targetDailyMinutes : 0,
        remainingDailyMinutes: shift.isWorkDay && !isApprovedLeave ? shift.targetDailyMinutes : 0,
        dailyBalanceMinutes: shift.isWorkDay && !isApprovedLeave ? -shift.targetDailyMinutes : 0,
        scheduleChangeDetected: false,
        entryDeltaMinutes: 0,
        dynamicTargetEndHHMM: null,
        projectedEndHHMM: null,
        compliancePercent: isApprovedLeave ? 100 : 0,
        overtimeMinutes: otReq ? otReq.overtime_minutes : 0,
        outsideWindowMinutes: 0,
        overTargetMinutes: 0,
        overtimeStatus: otReq ? otReq.status : "none",
        overtimeRequestId: otReq ? otReq.id : null,
        overtimeNotes: otReq ? otReq.notes || null : null,
        overtimeReviewedBy: otReq ? otReq.reviewed_by || null : null,
        leaveInfo: leaveInfoPayload,
        status: leaveStatus,
      });
      continue;
    }

    const computed = computeUnifiedActivityMetrics(dayLogs as any, {
      toleranceMinutes: shift.toleranceMinutes,
      targetDailyHours: shift.targetDailyHours,
      scheduleStart: shift.scheduledStart,
      scheduleEnd: shift.scheduledEnd,
      useMixedSchedule: schedule.useMixedSchedule,
      daySchedules: schedule.daySchedules,
      appMappings,
    });

    const productiveMs = computed.masterBuckets.Productivo.durationMs;
    const breakMs = computed.masterBuckets.Descanso.durationMs;
    const sanitaryMs = computed.masterBuckets["Pausa Sanitaria"].durationMs;
    const idleMs = computed.masterBuckets.Inactivo.durationMs;
    const justifiedMs = computed.manualJustificationMs || 0;
    const totalWorkdayMs = computed.totalWorkdayMs || productiveMs + breakMs + sanitaryMs;

    const firstEvent = dayLogs[0];
    const lastEvent = dayLogs[dayLogs.length - 1];
    const firstLoginTime = firstEvent?.created_at ? isoToCRTimeDisplay(firstEvent.created_at) : null;
    const lastLogoutTime = lastEvent?.created_at ? isoToCRTimeDisplay(lastEvent.created_at) : null;
    const firstLoginMin = firstEvent?.created_at ? isoToCRMinutesOfDay(firstEvent.created_at) : null;
    const lastLogoutMin = lastEvent?.created_at ? isoToCRMinutesOfDay(lastEvent.created_at) : null;

    const activeMinutes = Math.round(productiveMs / 60000);
    const workdayMinutes = Math.round(totalWorkdayMs / 60000);
    let idleMinutes = Math.round(idleMs / 60000);
    const restBreakMinutes = Math.round(breakMs / 60000);
    const sanitaryMinutes = Math.round(sanitaryMs / 60000);
    const breakMinutes = restBreakMinutes + sanitaryMinutes;
    const justifiedMinutes = Math.round(justifiedMs / 60000);

    // Si tiene vacación o permiso APROBADO en Acción de Personal y no laboró (< 30 min activos),
    // ignorar inactividad sintética (ej. PC bloqueada en oficina) y marcar la jornada como exonerada.
    if (isApprovedLeave && activeMinutes < 30) {
      records.push({
        date: dateStr,
        dayOfWeek: shift.dayOfWeek,
        dayLabel: shift.dayLabel,
        dateFormatted: shift.dateFormatted,
        isToday,
        isWorkDay: false,
        isHoliday: shift.isHoliday,
        holidayName: shift.holidayName,
        scheduledStart: shift.scheduledStart,
        scheduledEnd: shift.scheduledEnd,
        targetDailyHours: shift.targetDailyHours,
        firstLoginTime: null,
        lastLogoutTime: null,
        firstLoginHHMM: null,
        lastLogoutHHMM: null,
        isShiftActive: false,
        lateMinutes: 0,
        rawLateMinutes: 0,
        compensatedLateMinutes: 0,
        netLateMinutes: 0,
        compensationDetail: `${hrLeave!.tipoAccion}${hrLeave!.approvedBy ? ` (Aprobado por: ${hrLeave!.approvedBy})` : ""}`,
        earlyLeaveMinutes: 0,
        activeMinutes,
        workdayMinutes: activeMinutes,
        idleMinutes: 0,
        breakMinutes,
        restBreakMinutes,
        sanitaryMinutes,
        justifiedMinutes,
        expectedBreakMinutes: shift.expectedBreakMinutes,
        requiredDailyMinutes: 0,
        remainingDailyMinutes: 0,
        dailyBalanceMinutes: activeMinutes,
        scheduleChangeDetected: false,
        entryDeltaMinutes: 0,
        dynamicTargetEndHHMM: null,
        projectedEndHHMM: null,
        compliancePercent: 100,
        overtimeMinutes: activeMinutes >= 5 ? activeMinutes : 0,
        outsideWindowMinutes: activeMinutes >= 5 ? activeMinutes : 0,
        overTargetMinutes: activeMinutes >= 5 ? activeMinutes : 0,
        overtimeStatus: otReq ? otReq.status : activeMinutes >= 5 ? "pending" : "none",
        overtimeRequestId: otReq ? otReq.id : null,
        overtimeNotes: otReq ? otReq.notes || null : null,
        overtimeReviewedBy: otReq ? otReq.reviewed_by || null : null,
        leaveInfo: leaveInfoPayload,
        status: hrLeave!.kind === "vacaciones" ? "vacaciones" : "permiso",
      });
      continue;
    }

    // Si es feriado o día libre configurado y solo hubo ruido pasivo/pantalla bloqueada (< 15 min activos y 0 justificadas)
    if (!shift.isWorkDay && activeMinutes < 15 && justifiedMinutes === 0) {
      records.push({
        date: dateStr,
        dayOfWeek: shift.dayOfWeek,
        dayLabel: shift.dayLabel,
        dateFormatted: shift.dateFormatted,
        isToday,
        isWorkDay: false,
        isHoliday: shift.isHoliday,
        holidayName: shift.holidayName,
        scheduledStart: shift.scheduledStart,
        scheduledEnd: shift.scheduledEnd,
        targetDailyHours: shift.targetDailyHours,
        firstLoginTime: null,
        lastLogoutTime: null,
        firstLoginHHMM: null,
        lastLogoutHHMM: null,
        isShiftActive: false,
        lateMinutes: 0,
        rawLateMinutes: 0,
        compensatedLateMinutes: 0,
        netLateMinutes: 0,
        compensationDetail: shift.isHoliday ? `Feriado: ${shift.holidayName || "CR"}` : null,
        earlyLeaveMinutes: 0,
        activeMinutes: 0,
        workdayMinutes: 0,
        idleMinutes: 0,
        breakMinutes: 0,
        restBreakMinutes: 0,
        sanitaryMinutes: 0,
        justifiedMinutes: 0,
        expectedBreakMinutes: shift.expectedBreakMinutes,
        requiredDailyMinutes: 0,
        remainingDailyMinutes: 0,
        dailyBalanceMinutes: 0,
        scheduleChangeDetected: false,
        entryDeltaMinutes: 0,
        dynamicTargetEndHHMM: null,
        projectedEndHHMM: null,
        compliancePercent: 100,
        overtimeMinutes: otReq ? otReq.overtime_minutes : 0,
        outsideWindowMinutes: 0,
        overTargetMinutes: 0,
        overtimeStatus: otReq ? otReq.status : "none",
        overtimeRequestId: otReq ? otReq.id : null,
        overtimeNotes: otReq ? otReq.notes || null : null,
        overtimeReviewedBy: otReq ? otReq.reviewed_by || null : null,
        leaveInfo: leaveInfoPayload,
        status: otReq ? "extra_dia_libre" : "dia_libre",
      });
      continue;
    }

    const lateGap = computed.detectedGaps.find((g) => g.id === "gap-entrada-tarde");
    const earlyGap = computed.detectedGaps.find((g) => g.id === "gap-salida-anticipada");
    const rawLateMinutes = shift.isWorkDay && lateGap ? lateGap.minutes : 0;
    const earlyLeaveMinutes = shift.isWorkDay && earlyGap ? earlyGap.minutes : 0;

    // Detectar si el colaborador aún está conectado/activo hoy (<= 15 minutos desde último ping)
    const lastEventTimeMs = lastEvent?.created_at ? new Date(lastEvent.created_at).getTime() : 0;
    const lastPingAgoSec = lastEventTimeMs > 0 ? Math.max(0, (nowMs - lastEventTimeMs) / 1000) : 999999;
    const isShiftStillOpenToday = isToday && lastPingAgoSec <= 900;
    const effectiveShiftActive = Boolean(computed.isShiftActive || isShiftStillOpenToday);

    // Tiempo total que cuenta para la meta diaria obligatoria:
    // Recordar: en Sekunet targetDailyHours equivale a horas activas netas (excluyendo almuerzo si >5h)
    const schedStartMin = parseHHMMToMinutes(shift.scheduledStart, 480);
    const schedEndMin = parseHHMMToMinutes(shift.scheduledEnd, 1020);
    const effectiveSchedEndMin = schedEndMin <= schedStartMin ? schedEndMin + 1440 : schedEndMin;

    // Desfase de entrada respecto al horario configurado (negativo = entró antes; positivo = entró después)
    const entryDeltaMinutes =
      shift.isWorkDay && firstLoginMin !== null ? firstLoginMin - schedStartMin : 0;

    // Detección inteligente de cambio de horario (>= 20 min de diferencia frente al inicio configurado o labora en día libre)
    const scheduleChangeDetected =
      (!shift.isWorkDay && activeMinutes >= 20) ||
      (shift.isWorkDay && firstLoginMin !== null && Math.abs(entryDeltaMinutes) >= 20);

    // Horas diarias requeridas y cumplidas
    const requiredDailyMinutes = shift.isWorkDay ? shift.targetDailyMinutes : 0;
    // Cumplimiento efectivo (activo + justificado; si trabaja con horario corrido usa activeMinutes frente a la meta neta)
    const fulfilledMinutes = Math.max(activeMinutes, justifiedMinutes > 0 ? activeMinutes + justifiedMinutes : activeMinutes);
    // Para compatibilidad con barras existentes (workdayMinutes vs targetMinutes) también preservamos compliancePercent
    const compliancePercent =
      shift.isWorkDay && requiredDailyMinutes > 0
        ? Math.min(100, Math.round((workdayMinutes / requiredDailyMinutes) * 100))
        : activeMinutes > 0
        ? 100
        : 0;

    // Proyección de salida según su hora REAL de entrada y meta diaria obligatoria
    let dynamicTargetEndHHMM: string | null = null;
    let projectedEndHHMM: string | null = null;
    if (firstLoginMin !== null && shift.isWorkDay) {
      dynamicTargetEndHHMM = minutesToHHMM(
        firstLoginMin + shift.targetDailyMinutes + shift.expectedBreakMinutes
      );
    }

    const remainingDailyMinutes = shift.isWorkDay
      ? Math.max(0, requiredDailyMinutes - activeMinutes)
      : 0;

    if (isToday && effectiveShiftActive && shift.isWorkDay) {
      // Si todavía no ha tomado su almuerzo completo y es temprano/medio día, estimar descanso pendiente
      const midShiftThreshold = firstLoginMin !== null ? firstLoginMin + 360 : schedStartMin + 360;
      const estimatedRemainingBreak =
        shift.expectedBreakMinutes > 0 &&
        breakMinutes < shift.expectedBreakMinutes &&
        nowMinutesCR < midShiftThreshold
          ? Math.max(0, shift.expectedBreakMinutes - breakMinutes)
          : 0;
      projectedEndHHMM = minutesToHHMM(
        nowMinutesCR + remainingDailyMinutes + estimatedRemainingBreak
      );
    } else if (lastLogoutMin !== null && shift.isWorkDay) {
      projectedEndHHMM = minutesToHHMM(lastLogoutMin);
    }

    // ── LÓGICA INTELIGENTE DE COMPENSACIÓN DE TARDÍAS ──
    // Si entró X min tarde pero:
    //  1) Tomó menos tiempo de almuerzo/descanso respecto a lo previsto en su turno, O
    //  2) Se quedó más tiempo después de su hora de salida, O
    //  3) Cumplió la meta de horas productivas diarias al cierre del día,
    // el sistema repone automáticamente esos minutos contra la tardía.
    let compensatedLateMinutes = 0;
    let compensationDetail: string | null = null;

    if (shift.isWorkDay && rawLateMinutes > 0) {
      const breakAllowance =
        shift.expectedBreakMinutes > 0
          ? shift.expectedBreakMinutes
          : shift.scheduledSpanMinutes > 300
          ? 60
          : 0;

      // Almuerzo más corto:
      // - En jornada cerrada: si almorzó menos de breakAllowance (incluye almuerzo corto registrado), ahorró (breakAllowance - breakMinutes)
      // - En jornada en curso hoy: solo acreditar ahorro de almuerzo si ya registró pausa (>= 10 min) y es menor al permitido (para no falsificar ahorro antes del mediodía)
      const savedBreakCandidate =
        effectiveShiftActive && isToday
          ? breakMinutes >= 10 && breakAllowance > breakMinutes
            ? breakAllowance - breakMinutes
            : 0
          : breakAllowance > breakMinutes
          ? breakAllowance - breakMinutes
          : 0;

      const normLogout =
        lastLogoutMin !== null
          ? lastLogoutMin < schedStartMin - 120
            ? lastLogoutMin + 1440
            : lastLogoutMin
          : null;
      const extraAfterEnd =
        normLogout !== null && normLogout > effectiveSchedEndMin
          ? normLogout - effectiveSchedEndMin
          : 0;

      if (effectiveShiftActive && isToday) {
        const recoveredLive = savedBreakCandidate + extraAfterEnd;
        compensatedLateMinutes = Math.min(rawLateMinutes, recoveredLive);
        if (compensatedLateMinutes > 0) {
          compensationDetail =
            savedBreakCandidate > 0
              ? `Repuso ${compensatedLateMinutes}m usando ${savedBreakCandidate}m menos de almuerzo`
              : `Repuso ${compensatedLateMinutes}m extendiendo salida (+${extraAfterEnd}m)`;
        }
      } else {
        // Día finalizado: exigir respaldo real en horas activas trabajadas
        const expectedWithoutComp = Math.max(0, requiredDailyMinutes - rawLateMinutes);
        const activeRecovery = Math.max(0, fulfilledMinutes - expectedWithoutComp);
        const recoveredClosed = Math.min(rawLateMinutes, Math.max(activeRecovery, Math.min(rawLateMinutes, savedBreakCandidate + extraAfterEnd)));
        // Verificar que realmente cumplió tiempo o ahorró almuerzo/salió tarde
        const verifiedRecovery =
          fulfilledMinutes >= requiredDailyMinutes - Math.max(2, shift.toleranceMinutes)
            ? rawLateMinutes
            : Math.min(rawLateMinutes, activeRecovery);
        compensatedLateMinutes = Math.max(0, Math.min(rawLateMinutes, Math.max(verifiedRecovery, Math.min(recoveredClosed, activeRecovery))));
        if (compensatedLateMinutes > 0) {
          if (savedBreakCandidate > 0 && extraAfterEnd > 0) {
            compensationDetail = `Repuso ${compensatedLateMinutes}m (almuerzo -${savedBreakCandidate}m y cierre +${extraAfterEnd}m)`;
          } else if (savedBreakCandidate > 0) {
            compensationDetail = `Repuso ${compensatedLateMinutes}m en almuerzo más corto (-${savedBreakCandidate}m)`;
          } else if (extraAfterEnd > 0) {
            compensationDetail = `Repuso ${compensatedLateMinutes}m extendiendo su salida (+${extraAfterEnd}m)`;
          } else {
            compensationDetail = `Repuso ${compensatedLateMinutes}m cumpliendo meta diaria`;
          }
        }
      }
    }

    const netLateMinutes = Math.max(0, rawLateMinutes - compensatedLateMinutes);

    // Balance diario de horas (positivo = superávit, negativo = déficit en días pasados / pendiente hoy)
    const dailyBalanceMinutes = shift.isWorkDay
      ? activeMinutes - requiredDailyMinutes
      : activeMinutes;

    // Horas extras detectadas por el motor unificado
    const otCalc = computeOffScheduleOvertime(dayLogs, shift, productiveMs);
    const overtimeMinutes = otReq
      ? Math.max(otReq.overtime_minutes, otCalc.overtimeMinutes)
      : otCalc.overtimeMinutes;
    const overtimeStatus: "approved" | "pending" | "rejected" | "none" = otReq
      ? otReq.status
      : overtimeMinutes >= 5
      ? "pending"
      : "none";

    // Clasificación final de estado de jornada
    let status: AttendanceStatus = "puntual";
    if (!shift.isWorkDay) {
      status = activeMinutes > 0 || overtimeMinutes > 0 ? "extra_dia_libre" : "dia_libre";
    } else if (isToday && effectiveShiftActive) {
      if (rawLateMinutes > 0 && netLateMinutes === 0) {
        status = "compensado";
      } else if (netLateMinutes > 0) {
        status = "tardia";
      } else {
        status = "en_curso";
      }
    } else if (activeMinutes === 0 && justifiedMinutes > 0) {
      status = "justificado";
    } else if (activeMinutes === 0 && workdayMinutes === 0) {
      status = "ausente";
    } else if (rawLateMinutes > 0 && netLateMinutes === 0) {
      status = "compensado";
    } else if (netLateMinutes > 0) {
      status = "tardia";
    } else if (earlyLeaveMinutes > 0 && compliancePercent < 95 && activeMinutes < requiredDailyMinutes) {
      status = "salida_anticipada";
    } else {
      status = "puntual";
    }

    records.push({
      date: dateStr,
      dayOfWeek: shift.dayOfWeek,
      dayLabel: shift.dayLabel,
      dateFormatted: shift.dateFormatted,
      isToday,
      isWorkDay: shift.isWorkDay,
      isHoliday: shift.isHoliday,
      holidayName: shift.holidayName,
      scheduledStart: shift.scheduledStart,
      scheduledEnd: shift.scheduledEnd,
      targetDailyHours: shift.targetDailyHours,
      firstLoginTime,
      lastLogoutTime,
      firstLoginHHMM: firstLoginMin !== null ? minutesToHHMM(firstLoginMin) : null,
      lastLogoutHHMM: lastLogoutMin !== null ? minutesToHHMM(lastLogoutMin) : null,
      isShiftActive: effectiveShiftActive,
      // Mantenemos `lateMinutes` como netLateMinutes para que el KPI penalice únicamente retrasos NO repuestos,
      // y guardamos `rawLateMinutes` + `compensatedLateMinutes` para trazabilidad completa.
      lateMinutes: netLateMinutes,
      rawLateMinutes,
      compensatedLateMinutes,
      netLateMinutes,
      compensationDetail,
      earlyLeaveMinutes,
      activeMinutes,
      workdayMinutes,
      idleMinutes,
      breakMinutes,
      restBreakMinutes,
      sanitaryMinutes,
      justifiedMinutes,
      expectedBreakMinutes: shift.expectedBreakMinutes,
      requiredDailyMinutes,
      remainingDailyMinutes,
      dailyBalanceMinutes,
      scheduleChangeDetected,
      entryDeltaMinutes,
      dynamicTargetEndHHMM,
      projectedEndHHMM,
      compliancePercent,
      overtimeMinutes,
      outsideWindowMinutes: otCalc.outsideWindowMinutes,
      overTargetMinutes: otCalc.overTargetMinutes,
      offSchedule: otCalc.offSchedule.totalActiveOffScheduleMinutes >= 5 ? otCalc.offSchedule : null,
      overtimeStatus,
      overtimeRequestId: otReq ? otReq.id : null,
      overtimeNotes: otReq ? otReq.notes || null : null,
      overtimeReviewedBy: otReq ? otReq.reviewed_by || null : null,
      leaveInfo: leaveInfoPayload,
      status,
    });
  }

  // Resumen ejecutivo del período
  const approvedLeaveDaysCount = records.filter(
    (r) => r.status === "vacaciones" || r.status === "permiso" || r.leaveInfo?.status === "approved"
  ).length;
  const workDayRecords = records.filter((r) => r.isWorkDay);
  const attendedDays = workDayRecords.filter((r) => r.activeMinutes > 0 || r.justifiedMinutes > 0).length;
  const punctualDays = workDayRecords.filter(
    (r) => (r.activeMinutes > 0 || r.justifiedMinutes > 0) && (r.netLateMinutes || 0) === 0
  ).length;
  const compensatedDaysCount = workDayRecords.filter(
    (r) => (r.compensatedLateMinutes || 0) > 0 && (r.netLateMinutes || 0) === 0
  ).length;
  const totalCompensatedMinutes = workDayRecords.reduce(
    (acc, r) => acc + (r.compensatedLateMinutes || 0),
    0
  );
  const lateDaysCount = workDayRecords.filter((r) => (r.netLateMinutes || 0) > 0).length;
  const rawLateDaysCount = workDayRecords.filter((r) => (r.rawLateMinutes || 0) > 0).length;
  const totalLateMinutes = workDayRecords.reduce((acc, r) => acc + (r.rawLateMinutes || 0), 0);
  const totalNetLateMinutes = workDayRecords.reduce((acc, r) => acc + (r.netLateMinutes || 0), 0);
  const earlyLeaveCount = workDayRecords.filter((r) => r.earlyLeaveMinutes > 0).length;
  const totalEarlyLeaveMinutes = workDayRecords.reduce((acc, r) => acc + r.earlyLeaveMinutes, 0);
  const absentDaysCount = workDayRecords.filter((r) => r.status === "ausente").length;
  const scheduleChangeDaysCount = records.filter((r) => r.scheduleChangeDetected).length;
  const punctualityRate = attendedDays > 0 ? Math.round((punctualDays / attendedDays) * 100) : 100;

  const totalRequiredMinutes = workDayRecords
    .filter((r) => r.activeMinutes > 0 || r.justifiedMinutes > 0 || !r.isToday)
    .reduce((acc, r) => acc + (r.requiredDailyMinutes || 0), 0);
  const totalFulfilledMinutes = workDayRecords.reduce(
    (acc, r) => acc + r.activeMinutes,
    0
  );
  const netHoursBalanceMinutes = records.reduce((acc, r) => {
    if (r.isToday && r.isShiftActive) return acc; // no contar déficit de hoy mientras sigue trabajando
    return acc + (r.dailyBalanceMinutes || 0);
  }, 0);
  const dailyGoalComplianceRate =
    totalRequiredMinutes > 0
      ? Math.min(100, Math.round((totalFulfilledMinutes / totalRequiredMinutes) * 100))
      : 100;

  const totalOvertimeApprovedMin = records
    .filter((r) => r.overtimeStatus === "approved")
    .reduce((acc, r) => acc + r.overtimeMinutes, 0);
  const totalOvertimePendingMin = records
    .filter((r) => r.overtimeStatus === "pending")
    .reduce((acc, r) => acc + r.overtimeMinutes, 0);
  const totalRedHoursMinutes = records.reduce((acc, r) => acc + (r.offSchedule?.redMinutes || 0), 0);
  const totalOffScheduleDayExtraMinutes = records.reduce(
    (acc, r) => acc + (r.offSchedule?.dayExtraMinutes || 0),
    0
  );
  const totalEquivalentCompensationMinutes = records.reduce(
    (acc, r) => acc + (r.offSchedule?.equivalentCompensationMinutes || 0),
    0
  );
  const redHoursDaysCount = records.filter((r) => (r.offSchedule?.redMinutes || 0) >= 5).length;

  const totalActiveMinutes = records.reduce((acc, r) => acc + r.activeMinutes, 0);
  const totalIdleMinutes = records.reduce((acc, r) => acc + r.idleMinutes, 0);
  const totalRestBreakMinutes = records.reduce((acc, r) => acc + r.restBreakMinutes, 0);
  const totalSanitaryMinutes = records.reduce((acc, r) => acc + r.sanitaryMinutes, 0);
  const totalJustifiedMinutes = records.reduce((acc, r) => acc + r.justifiedMinutes, 0);

  const summary: AttendanceSummary = {
    totalWorkDays: workDayRecords.length,
    attendedDays,
    punctualDays,
    compensatedDaysCount,
    totalCompensatedMinutes,
    punctualityRate,
    lateDaysCount,
    rawLateDaysCount,
    totalLateMinutes,
    totalNetLateMinutes,
    earlyLeaveCount,
    totalEarlyLeaveMinutes,
    absentDaysCount,
    scheduleChangeDaysCount,
    totalRequiredMinutes,
    totalFulfilledMinutes,
    netHoursBalanceMinutes,
    dailyGoalComplianceRate,
    totalOvertimeApprovedMin,
    totalOvertimePendingMin,
    totalRedHoursMinutes,
    totalOffScheduleDayExtraMinutes,
    totalEquivalentCompensationMinutes,
    redHoursDaysCount,
    totalActiveMinutes,
    totalIdleMinutes,
    totalRestBreakMinutes,
    totalSanitaryMinutes,
    totalJustifiedMinutes,
    approvedLeaveDaysCount,
  };

  // Inteligencia de patrones, sugerencia de turno y alertas accionables
  const insights = buildAgentSmartInsights(records, todayCR);

  return {
    records: records.reverse(), // más reciente primero
    summary,
    insights,
  };
}

/**
 * Calcula los días laborales que faltan del mes (o período de referencia), descontando días libres
 * y días feriados activos configurados, además del próximo feriado.
 */
export function computePeriodCalendarStatus(params: {
  schedule: WorkScheduleConfig;
  referenceDateCR?: string;
  todayCR?: string;
  hrLeaves?: HrLeaveAction[];
}): PeriodCalendarStatus {
  const { schedule, todayCR = getTodayCostaRica(), referenceDateCR, hrLeaves = [] } = params;
  const refDate = referenceDateCR || todayCR;
  const [yr, mo] = refDate.split("-").map(Number);
  const year = yr || parseInt(todayCR.slice(0, 4), 10);
  const month = mo || parseInt(todayCR.slice(5, 7), 10);

  const monthNames = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
  ];
  const monthLabel = `${monthNames[(month - 1) % 12] || ""} ${year}`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthStart = `${year}-${String(month).padStart(2, "0")}-01`;
  const monthEnd = `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

  const [ty, tm, td] = todayCR.split("-").map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td, 12, 0, 0);

  const workDays =
    Array.isArray(schedule.workDays) && schedule.workDays.length > 0
      ? schedule.workDays
      : [1, 2, 3, 4, 5];

  const allDates = buildDateRangeCR(monthStart, monthEnd);
  let totalWorkDaysInMonth = 0;
  let elapsedWorkDaysInMonth = 0;
  let remainingWorkDaysInMonth = 0;
  let remainingCalendarDaysInMonth = 0;
  let remainingRestDaysInMonth = 0;
  let approvedLeaveDaysRemaining = 0;
  const holidaysInMonth: HolidayCountdownItem[] = [];
  const remainingHolidaysInMonth: HolidayCountdownItem[] = [];

  for (const dStr of allDates) {
    const [y, m, d] = dStr.split("-").map(Number);
    const utcMs = Date.UTC(y, m - 1, d, 12, 0, 0);
    const dow = new Date(utcMs).getUTCDay();
    const daysUntil = Math.round((utcMs - todayUtc) / 86400000);
    const holiday = findActiveHoliday(dStr, schedule.holidays);
    const isConfiguredWorkDay = workDays.includes(dow);
    const hasApprovedLeave = hrLeaves.some(
      (lv) => lv.status === "approved" && lv.fechaRige <= dStr && lv.fechaHasta >= dStr
    );

    if (holiday) {
      const item: HolidayCountdownItem = {
        date: dStr,
        dateFormatted: `${String(d).padStart(2, "0")} ${MONTH_LABELS[(m - 1) % 12] || ""}`,
        name: holiday.name,
        mandatory: holiday.mandatory,
        daysUntil,
      };
      holidaysInMonth.push(item);
      if (dStr > todayCR) {
        remainingHolidaysInMonth.push(item);
      }
    }

    const isEffectiveWorkDay = isConfiguredWorkDay && !holiday && !hasApprovedLeave;
    if (isEffectiveWorkDay) {
      totalWorkDaysInMonth++;
      if (dStr <= todayCR) elapsedWorkDaysInMonth++;
    }

    if (dStr > todayCR) {
      remainingCalendarDaysInMonth++;
      if (isConfiguredWorkDay && !holiday && hasApprovedLeave) {
        approvedLeaveDaysRemaining++;
      } else if (isEffectiveWorkDay) {
        remainingWorkDaysInMonth++;
      } else if (!holiday) {
        remainingRestDaysInMonth++;
      }
    }
  }

  // Buscar próximo feriado desde todayCR (incluyendo inicio del próximo año si ya pasó el 25 dic)
  const currentYearHolidays = Array.isArray(schedule.holidays) && schedule.holidays.length > 0
    ? schedule.holidays
    : getCostaRicaHolidays(ty);
  const nextYearHolidays = getCostaRicaHolidays(ty + 1);
  const combinedHolidays = [...currentYearHolidays, ...nextYearHolidays]
    .filter((h) => h && h.enabled !== false && h.date >= todayCR)
    .sort((a, b) => a.date.localeCompare(b.date));

  let nextHoliday: HolidayCountdownItem | null = null;
  if (combinedHolidays.length > 0) {
    const nh = combinedHolidays[0];
    const [ny, nm, nd] = nh.date.split("-").map(Number);
    const nUtc = Date.UTC(ny, nm - 1, nd, 12, 0, 0);
    nextHoliday = {
      date: nh.date,
      dateFormatted: `${String(nd).padStart(2, "0")} ${MONTH_LABELS[(nm - 1) % 12] || ""}`,
      name: nh.name,
      mandatory: nh.mandatory,
      daysUntil: Math.max(0, Math.round((nUtc - todayUtc) / 86400000)),
    };
  }

  return {
    monthLabel,
    monthStart,
    monthEnd,
    totalWorkDaysInMonth,
    elapsedWorkDaysInMonth,
    remainingWorkDaysInMonth,
    remainingCalendarDaysInMonth,
    remainingRestDaysInMonth,
    holidaysInMonth,
    remainingHolidaysInMonth,
    approvedLeaveDaysRemaining,
    nextHoliday,
  };
}

export function buildAgentSmartInsights(
  chronologicalRecords: AttendanceDayRecord[],
  todayCR: string
): AgentSmartInsights {
  const todayRecord = chronologicalRecords.find((r) => r.date === todayCR) || null;

  const attendedWorkDays = chronologicalRecords.filter(
    (r) => r.isWorkDay && r.firstLoginHHMM && (r.activeMinutes > 0 || r.justifiedMinutes > 0)
  );

  const entryMinutesList = attendedWorkDays
    .map((r) => (r.firstLoginHHMM ? parseHHMMToMinutes(r.firstLoginHHMM) : null))
    .filter((v): v is number => v !== null);
  const exitMinutesList = attendedWorkDays
    .filter((r) => !r.isToday || !r.isShiftActive)
    .map((r) => (r.lastLogoutHHMM ? parseHHMMToMinutes(r.lastLogoutHHMM) : null))
    .filter((v): v is number => v !== null);

  const medEntry = median(entryMinutesList);
  const medExit = median(exitMinutesList);
  const typicalEntryHHMM = medEntry !== null ? minutesToHHMM(medEntry) : null;
  const typicalExitHHMM = medExit !== null ? minutesToHHMM(medExit) : null;

  // Racha de puntualidad / jornada cumplida sin tardanza neta
  let streakPunctualDays = 0;
  for (let i = attendedWorkDays.length - 1; i >= 0; i--) {
    if ((attendedWorkDays[i].netLateMinutes || 0) === 0) {
      streakPunctualDays++;
    } else {
      break;
    }
  }

  // Sugerencia inteligente de horario
  let shiftSuggestion: SmartShiftSuggestion | null = null;
  const shiftedDays = attendedWorkDays.filter((r) => r.scheduleChangeDetected);

  // No sugerir cambiar el turno permanente por una entrada ocasional en madrugada/franja nocturna (Horas Rojas 19:00-05:00)
  const todayFirstMin = todayRecord?.firstLoginHHMM ? parseHHMMToMinutes(todayRecord.firstLoginHHMM) : null;
  const isOccasionalNightEntry =
    todayFirstMin !== null && (todayFirstMin < 300 || todayFirstMin >= 1140) && shiftedDays.length < 3;

  if (
    todayRecord &&
    todayRecord.scheduleChangeDetected &&
    todayRecord.firstLoginHHMM &&
    todayRecord.isWorkDay &&
    !isOccasionalNightEntry &&
    Math.abs(todayRecord.entryDeltaMinutes || 0) >= 20
  ) {
    const delta = todayRecord.entryDeltaMinutes || 0;
    const suggestedEnd =
      todayRecord.dynamicTargetEndHHMM ||
      minutesToHHMM(
        parseHHMMToMinutes(todayRecord.firstLoginHHMM) +
          Math.round(todayRecord.targetDailyHours * 60) +
          (todayRecord.expectedBreakMinutes || 0)
      );
    const absHuman = formatMinutesHuman(Math.abs(delta));
    shiftSuggestion = {
      detectedStart: todayRecord.firstLoginHHMM,
      detectedEnd: suggestedEnd,
      targetDailyHours: todayRecord.targetDailyHours,
      sampleDays: shiftedDays.length || 1,
      avgEntryDeltaMinutes: delta,
      kind: shiftedDays.length >= 3 ? "recurring_shift_pattern" : "today_shift_change",
      reason:
        delta < 0
          ? `Hoy entró a las ${todayRecord.firstLoginHHMM} (${absHuman} antes de las ${todayRecord.scheduledStart}). Para cumplir su meta de ${todayRecord.targetDailyHours}h, su salida estimada pasa a ${suggestedEnd}.`
          : `Hoy entró a las ${todayRecord.firstLoginHHMM} (${absHuman} después de las ${todayRecord.scheduledStart}). Para reponer y cumplir su meta de ${todayRecord.targetDailyHours}h, su salida requerida es ${suggestedEnd}.`,
    };
  } else if (shiftedDays.length >= 3 && medEntry !== null && attendedWorkDays.length > 0) {
    const latest = attendedWorkDays[attendedWorkDays.length - 1];
    const configuredStartMin = parseHHMMToMinutes(latest.scheduledStart, 480);
    const avgDelta = Math.round(
      shiftedDays.reduce((acc, r) => acc + (r.entryDeltaMinutes || 0), 0) / shiftedDays.length
    );
    if (Math.abs(medEntry - configuredStartMin) >= 20) {
      const detectedStart = minutesToHHMM(medEntry);
      const detectedEnd =
        medExit !== null
          ? minutesToHHMM(medExit)
          : minutesToHHMM(medEntry + Math.round(latest.targetDailyHours * 60) + (latest.expectedBreakMinutes || 0));
      shiftSuggestion = {
        detectedStart,
        detectedEnd,
        targetDailyHours: latest.targetDailyHours,
        sampleDays: shiftedDays.length,
        avgEntryDeltaMinutes: avgDelta,
        kind: "recurring_shift_pattern",
        reason: `En ${shiftedDays.length} días del período inició alrededor de las ${detectedStart} (turno configurado: ${latest.scheduledStart}). Conviene ajustar su turno individual a ${detectedStart} - ${detectedEnd}.`,
      };
    }
  }

  // Alertas ejecutivas limpias y accionables
  const alerts: SmartScheduleAlert[] = [];

  if (todayRecord) {
    if (todayRecord.offSchedule && todayRecord.offSchedule.redMinutes >= 10) {
      const redSegs = todayRecord.offSchedule.segments
        .filter((s) => s.multiplier === 2.0)
        .map((s) => `${s.startHHMM}–${s.endHHMM}`)
        .join(", ");
      const dayExtraTxt =
        todayRecord.offSchedule.dayExtraMinutes >= 5
          ? ` + ${formatMinutesHuman(todayRecord.offSchedule.dayExtraMinutes)} diurna (1.5×)`
          : "";
      alerts.push({
        id: `red-hours-${todayRecord.date}`,
        severity: "critical",
        kind: "red_hours",
        date: todayRecord.date,
        title: `Horas Rojas detectadas hoy: ${formatMinutesHuman(todayRecord.offSchedule.redMinutes)} (2×)`,
        detail: `${redSegs ? `Franja activa ${redSegs}` : "Actividad en franja doble CR"}${dayExtraTxt} · Equivale a ${formatMinutesHuman(
          todayRecord.offSchedule.equivalentCompensationMinutes
        )} para pago doble o reposición de tiempo (Código de Trabajo CR).`,
      });
    }

    if (!todayRecord.isWorkDay && todayRecord.activeMinutes >= 15) {
      alerts.push({
        id: `offday-${todayRecord.date}`,
        severity: "info",
        kind: "shift_change",
        date: todayRecord.date,
        title: todayRecord.isHoliday
          ? `Actividad en feriado (${todayRecord.holidayName || "Feriado CR"})`
          : "Actividad en día libre configurado",
        detail: `Lleva ${formatMinutesHuman(todayRecord.activeMinutes)} activos registrados hoy.`,
      });
    } else if (todayRecord.scheduleChangeDetected && todayRecord.firstLoginHHMM) {
      const delta = todayRecord.entryDeltaMinutes || 0;
      alerts.push({
        id: `shift-change-${todayRecord.date}`,
        severity: delta > 0 ? "warning" : "info",
        kind: "shift_change",
        date: todayRecord.date,
        title: `Cambio de horario detectado hoy (${todayRecord.firstLoginHHMM})`,
        detail: `Configurado ${todayRecord.scheduledStart}. Meta ${todayRecord.targetDailyHours}h: faltan ${formatMinutesHuman(
          todayRecord.remainingDailyMinutes || 0
        )}${todayRecord.projectedEndHHMM ? ` · cumple meta aprox. ${todayRecord.projectedEndHHMM}` : ""}.`,
      });
    }

    if ((todayRecord.compensatedLateMinutes || 0) > 0 && (todayRecord.netLateMinutes || 0) === 0) {
      alerts.push({
        id: `comp-${todayRecord.date}`,
        severity: "info",
        kind: "compensated_late",
        date: todayRecord.date,
        title: `Tardía de ${todayRecord.rawLateMinutes}m repuesta hoy`,
        detail: todayRecord.compensationDetail || "Tiempo repuesto en el transcurso de la jornada.",
      });
    } else if ((todayRecord.netLateMinutes || 0) > 0) {
      alerts.push({
        id: `late-${todayRecord.date}`,
        severity: (todayRecord.netLateMinutes || 0) >= 20 ? "critical" : "warning",
        kind: "uncompensated_late",
        date: todayRecord.date,
        title: `Tardía pendiente de reponer: ${todayRecord.netLateMinutes}m`,
        detail: `Entró a las ${todayRecord.firstLoginHHMM || "—"} (esperado ${todayRecord.scheduledStart}). Debe extender salida o reducir almuerzo ${todayRecord.netLateMinutes}m.`,
      });
    }

    if (
      todayRecord.isWorkDay &&
      (todayRecord.requiredDailyMinutes || 0) > 0 &&
      (todayRecord.remainingDailyMinutes || 0) === 0
    ) {
      alerts.push({
        id: `goal-ok-${todayRecord.date}`,
        severity: "info",
        kind: "goal_completed",
        date: todayRecord.date,
        title: "Meta de horas diarias cumplida hoy",
        detail: `Completó ${formatMinutesHuman(todayRecord.activeMinutes)} de ${todayRecord.targetDailyHours}h requeridas.`,
      });
    }
  }

  const pendingOt = chronologicalRecords.filter(
    (r) => r.overtimeStatus === "pending" && r.overtimeMinutes >= 15
  );
  if (pendingOt.length > 0) {
    const sumPending = pendingOt.reduce((a, r) => a + r.overtimeMinutes, 0);
    alerts.push({
      id: "ot-pending-summary",
      severity: "warning",
      kind: "overtime_pending",
      title: `${pendingOt.length} día(s) con tiempo fuera de turno pendiente (${formatMinutesHuman(sumPending)})`,
      detail: "Revisar si corresponde aprobar como hora extra o ajustar turno.",
    });
  }

  const variationLogs: ScheduleVariationLog[] = [];
  for (const r of [...chronologicalRecords].reverse()) {
    const schedWin = r.isWorkDay ? `${r.scheduledStart} - ${r.scheduledEnd}` : r.isHoliday ? `Feriado (${r.holidayName || "CR"})` : "Día libre";
    const actualWin = r.firstLoginHHMM
      ? `${r.firstLoginHHMM} - ${r.isToday && r.isShiftActive ? "En curso" : r.lastLogoutHHMM || "—"}`
      : "Sin registro";

    if (r.leaveInfo) {
      variationLogs.push({
        id: `var-hr-${r.leaveInfo.id}-${r.date}`,
        date: r.date,
        dateFormatted: r.dateFormatted,
        dayLabel: r.dayLabel,
        category: "hr_leave",
        scheduledWindow: schedWin,
        actualWindow: r.firstLoginHHMM ? actualWin : r.leaveInfo.tipoAccion,
        deltaMinutes: 0,
        summary: `${r.leaveInfo.tipoAccion} (${r.leaveInfo.estadoRaw})`,
        justification:
          r.leaveInfo.status === "approved"
            ? `Aprobado en Acción de Personal${r.leaveInfo.approvedBy ? ` (${r.leaveInfo.approvedBy})` : ""}. Descontado de jornada obligatoria.`
            : `Solicitud pendiente en Acción de Personal (${r.leaveInfo.estadoRaw}).`,
        statusLabel: r.leaveInfo.status === "approved" ? "Aprobado HR" : "Pendiente HR",
      });
    }

    if (r.scheduleChangeDetected && r.isWorkDay && r.firstLoginHHMM) {
      const d = r.entryDeltaMinutes || 0;
      variationLogs.push({
        id: `var-shift-${r.date}`,
        date: r.date,
        dateFormatted: r.dateFormatted,
        dayLabel: r.dayLabel,
        category: "shift_change",
        scheduledWindow: schedWin,
        actualWindow: actualWin,
        deltaMinutes: d,
        summary: `Cambio de entrada (${d < 0 ? "-" : "+"}${formatMinutesHuman(Math.abs(d))})`,
        justification: r.dynamicTargetEndHHMM
          ? `Meta ${r.targetDailyHours}h activas; salida ajustada a ${r.dynamicTargetEndHHMM}.`
          : `Registró ingreso distinto al configurado.`,
        statusLabel: "Variación de Turno",
      });
    }

    if ((r.compensatedLateMinutes || 0) > 0) {
      variationLogs.push({
        id: `var-comp-${r.date}`,
        date: r.date,
        dateFormatted: r.dateFormatted,
        dayLabel: r.dayLabel,
        category: (r.netLateMinutes || 0) === 0 ? "compensated_late" : "uncompensated_late",
        scheduledWindow: schedWin,
        actualWindow: actualWin,
        deltaMinutes: r.rawLateMinutes || 0,
        summary:
          (r.netLateMinutes || 0) === 0
            ? `Tardía +${r.rawLateMinutes}m repuesta`
            : `Tardía +${r.rawLateMinutes}m (repuso ${r.compensatedLateMinutes}m, restan ${r.netLateMinutes}m)`,
        justification: r.compensationDetail || "Compensado dentro de la jornada diaria.",
        statusLabel: (r.netLateMinutes || 0) === 0 ? "Repuesto" : "Parcial",
      });
    } else if ((r.netLateMinutes || 0) > 0) {
      variationLogs.push({
        id: `var-late-${r.date}`,
        date: r.date,
        dateFormatted: r.dateFormatted,
        dayLabel: r.dayLabel,
        category: "uncompensated_late",
        scheduledWindow: schedWin,
        actualWindow: actualWin,
        deltaMinutes: r.netLateMinutes || 0,
        summary: `Entrada tardía +${r.netLateMinutes}m sin reponer`,
        justification: `Meta requerida ${r.targetDailyHours}h; faltó compensar ${r.netLateMinutes}m.`,
        statusLabel: "Por Reponer",
      });
    }

    if (r.earlyLeaveMinutes > 0 && r.status === "salida_anticipada") {
      variationLogs.push({
        id: `var-early-${r.date}`,
        date: r.date,
        dateFormatted: r.dateFormatted,
        dayLabel: r.dayLabel,
        category: "early_leave",
        scheduledWindow: schedWin,
        actualWindow: actualWin,
        deltaMinutes: -r.earlyLeaveMinutes,
        summary: `Salida anticipada (-${r.earlyLeaveMinutes}m)`,
        justification: `Completó ${formatMinutesHuman(r.activeMinutes)} de ${r.targetDailyHours}h diarias.`,
        statusLabel: "Salida Anticipada",
      });
    }

    if (r.justifiedMinutes > 0) {
      variationLogs.push({
        id: `var-just-${r.date}`,
        date: r.date,
        dateFormatted: r.dateFormatted,
        dayLabel: r.dayLabel,
        category: "manual_justification",
        scheduledWindow: schedWin,
        actualWindow: actualWin,
        deltaMinutes: r.justifiedMinutes,
        summary: `Justificación laboral (+${formatMinutesHuman(r.justifiedMinutes)})`,
        justification: "Tiempo justificado manualmente contabilizado en jornada.",
        statusLabel: "Justificado",
      });
    }

    if (r.offSchedule && r.offSchedule.redMinutes >= 10) {
      const redWindows = r.offSchedule.segments
        .filter((s) => s.multiplier === 2.0)
        .map((s) => `${s.startHHMM}–${s.endHHMM}`)
        .join(", ");
      variationLogs.push({
        id: `var-red-${r.date}`,
        date: r.date,
        dateFormatted: r.dateFormatted,
        dayLabel: r.dayLabel,
        category: "red_hours",
        scheduledWindow: schedWin,
        actualWindow: redWindows || actualWin,
        deltaMinutes: r.offSchedule.redMinutes,
        summary: `Horas Rojas 2×: ${formatMinutesHuman(r.offSchedule.redMinutes)} (= ${formatMinutesHuman(
          r.offSchedule.equivalentCompensationMinutes
        )} eq.)`,
        justification:
          r.offSchedule.redHolidayOrRestMinutes > 0
            ? r.isHoliday
              ? `Actividad en feriado CR (Art. 148 · Pago Doble 2×).`
              : `Actividad en día de descanso semanal (Art. 152 · Pago Doble 2×).`
            : `Actividad en franja nocturna CR 19:00–05:00 (Art. 135/136/139 · Doble 2×).`,
        statusLabel:
          r.overtimeStatus === "approved"
            ? "Aprobada 2×"
            : r.overtimeStatus === "rejected"
            ? "Rechazada"
            : "Hora Roja 2×",
      });
    } else if (!r.isWorkDay && r.activeMinutes >= 15) {
      variationLogs.push({
        id: `var-off-${r.date}`,
        date: r.date,
        dateFormatted: r.dateFormatted,
        dayLabel: r.dayLabel,
        category: "holiday_work",
        scheduledWindow: schedWin,
        actualWindow: actualWin,
        deltaMinutes: r.activeMinutes,
        summary: r.isHoliday
          ? `Laborado en feriado (${formatMinutesHuman(r.activeMinutes)})`
          : `Laborado en día libre (${formatMinutesHuman(r.activeMinutes)})`,
        justification: r.overtimeNotes || (r.overtimeReviewedBy ? `Revisado por ${r.overtimeReviewedBy}` : "Pendiente de validación"),
        statusLabel: r.overtimeStatus === "approved" ? "Autorizado" : r.overtimeStatus === "rejected" ? "Rechazado" : "Pendiente",
      });
    } else if (r.overtimeMinutes >= 15) {
      variationLogs.push({
        id: `var-ot-${r.date}`,
        date: r.date,
        dateFormatted: r.dateFormatted,
        dayLabel: r.dayLabel,
        category: "overtime",
        scheduledWindow: schedWin,
        actualWindow: actualWin,
        deltaMinutes: r.overtimeMinutes,
        summary: `Tiempo fuera de turno (+${formatMinutesHuman(r.overtimeMinutes)})`,
        justification:
          r.overtimeNotes ||
          (r.overtimeReviewedBy ? `Revisado por ${r.overtimeReviewedBy}` : "Detectado automáticamente fuera de ventana."),
        statusLabel:
          r.overtimeStatus === "approved"
            ? "Extra Aprobada"
            : r.overtimeStatus === "rejected"
            ? "Extra Rechazada"
            : "Por Revisar",
      });
    }
  }

  return {
    todayRecord,
    shiftChangeDetectedToday: Boolean(todayRecord?.scheduleChangeDetected),
    todayEntryDeltaMinutes: todayRecord?.entryDeltaMinutes || 0,
    todayDynamicEndHHMM: todayRecord?.dynamicTargetEndHHMM || null,
    todayProjectedEndHHMM: todayRecord?.projectedEndHHMM || null,
    todayRequiredMinutes: todayRecord?.requiredDailyMinutes || 0,
    todayFulfilledMinutes: todayRecord?.activeMinutes || 0,
    todayRemainingMinutes: todayRecord?.remainingDailyMinutes || 0,
    todayCompensatedMinutes: todayRecord?.compensatedLateMinutes || 0,
    todayCompensationDetail: todayRecord?.compensationDetail || null,
    typicalEntryHHMM,
    typicalExitHHMM,
    streakPunctualDays,
    shiftSuggestion,
    alerts,
    variationLogs,
  };
}
