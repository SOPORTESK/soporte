import "@/lib/dns-boost";
import { createServiceClient } from "@/lib/supabase/service";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cacheGet, cacheGetFresh, cacheSet, cacheDelete } from "@/lib/supabase/cache";
import { computeUnifiedActivityMetrics } from "@/lib/activity-engine";
import { broadcastAgentEvent } from "@/lib/realtime-broadcast";
import {
  getDateStrCR,
  HolidayItem,
  normalizeHolidays,
  hasExpiredCustomHolidays,
  isActiveHoliday,
  clearCachedScheduleHolidays,
  DEFAULT_HOLIDAY_MESSAGE,
} from "@/lib/cr-holidays";
import { getAfterHoursConfigServer, isSeasonalClosureActiveToday } from "@/lib/after-hours";

export interface ActivityLog {
  id?: number;
  agent_email: string;
  agent_name: string;
  action: string;
  category: string;
  case_id?: string | null;
  metadata?: Record<string, any> | null;
  duration_ms?: number | null;
  created_at?: string;
}

export interface ActivitySummary {
  id?: number;
  agent_email: string;
  date: string;
  summary: string;
  category: string;
  time_block: string;
  created_at?: string;
}

function getClient(): SupabaseClient {
  return createServiceClient();
}

export interface DayScheduleRule {
  start: string;
  end: string;
  targetHours: number;
}

export interface AgentScheduleOverride {
  scheduleStart: string;
  scheduleEnd: string;
  scheduleEnabled: boolean;
  workDays: number[];
  targetDailyHours: number;
  custom: boolean;
  useMixedSchedule?: boolean;
  daySchedules?: Record<number, DayScheduleRule>;
}

export interface WorkScheduleConfig {
  scheduleStart: string;
  scheduleEnd: string;
  scheduleEnabled: boolean;
  workDays: number[]; // 1=Lun, 2=Mar, 3=Mié, 4=Jue, 5=Vie, 6=Sáb, 0=Dom
  targetDailyHours: number; // Meta oficial de jornada diaria en horas (por defecto 10 horas)
  toleranceMinutes?: number; // Tolerancia oficial de pausas menores en minutos (por defecto 5 min)
  useMixedSchedule?: boolean;
  daySchedules?: Record<number, DayScheduleRule>;
  holidays?: HolidayItem[];
  holidayMessage?: string;
  agentSchedules?: Record<string, AgentScheduleOverride>;
}

export type OvertimeStatus = "pending" | "approved" | "compensated" | "rejected";

export interface OvertimeAuditEntry {
  at: string;
  by: string;
  action: "approved" | "compensated" | "rejected";
  reason: string;
  task?: string | null;
  applied_to?: string | null;
}

export interface OvertimeRequest {
  id: string; // ej: "ot-cbatista@sekunet.com-2026-09-17"
  agent_email: string;
  agent_name: string;
  date: string;
  overtime_minutes: number;
  total_active_minutes: number;
  status: OvertimeStatus;
  requested_at: string;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  notes?: string | null;
  manual_task?: string | null;
  off_schedule_type?: string | null;
  equivalent_minutes?: number;
  compensated_minutes?: number;
  compensated_dates?: Array<{ date: string; minutes: number }>;
  audit_log?: OvertimeAuditEntry[];
}

const SCHEDULE_SETTING_KEY = "activity_work_schedule";
const OVERTIME_SETTING_KEY = "activity_overtime_requests";

export async function getWorkSchedule(): Promise<WorkScheduleConfig> {
  const cached = cacheGetFresh("app_work_schedule", 300000);
  if (cached && !hasExpiredCustomHolidays(cached.holidays)) return cached;

  const supabase = getClient();
  try {
    const { data, error } = await supabase
      .from("sek_app_settings")
      .select("value")
      .eq("key", SCHEDULE_SETTING_KEY)
      .maybeSingle();

    if (!error && data?.value) {
      const parsed = JSON.parse(data.value);
      const hadExpiredCustom = hasExpiredCustomHolidays(parsed.holidays);
      const res: WorkScheduleConfig = {
        scheduleStart: parsed.scheduleStart || "06:00",
        scheduleEnd: parsed.scheduleEnd || "18:00",
        scheduleEnabled: parsed.scheduleEnabled !== undefined ? Boolean(parsed.scheduleEnabled) : true,
        workDays: Array.isArray(parsed.workDays) && parsed.workDays.length > 0 ? parsed.workDays : [1, 2, 3, 4, 5],
        targetDailyHours: Number(parsed.targetDailyHours) || 10,
        toleranceMinutes: Math.max(1, Number(parsed.toleranceMinutes) || 3),
        useMixedSchedule: Boolean(parsed.useMixedSchedule),
        daySchedules: parsed.daySchedules && typeof parsed.daySchedules === "object" ? parsed.daySchedules : undefined,
        holidays: normalizeHolidays(parsed.holidays),
        holidayMessage: typeof parsed.holidayMessage === "string" && parsed.holidayMessage.trim()
          ? parsed.holidayMessage.trim()
          : DEFAULT_HOLIDAY_MESSAGE,
        agentSchedules: parsed.agentSchedules && typeof parsed.agentSchedules === "object" ? parsed.agentSchedules : {},
      };
      if (hadExpiredCustom) {
        await supabase.from("sek_app_settings").upsert(
          {
            key: SCHEDULE_SETTING_KEY,
            value: JSON.stringify({ ...parsed, holidays: res.holidays }),
            iv: "none",
            tag: "none",
            updated_at: new Date().toISOString(),
          },
          { onConflict: "key" }
        );
      }
      cacheSet("app_work_schedule", res);
      return res;
    }
  } catch (err) {
    console.error("[getWorkSchedule] error:", err);
  }

  const def: WorkScheduleConfig = { scheduleStart: "06:00", scheduleEnd: "18:00", scheduleEnabled: true, workDays: [1, 2, 3, 4, 5], targetDailyHours: 10, toleranceMinutes: 3, holidays: normalizeHolidays(undefined), holidayMessage: DEFAULT_HOLIDAY_MESSAGE, agentSchedules: {} };
  cacheSet("app_work_schedule", def);
  return def;
}

export async function getAgentSchedule(agentEmail: string): Promise<WorkScheduleConfig & { isCustom: boolean; globalSchedule: Omit<WorkScheduleConfig, "agentSchedules"> }> {
  const global = await getWorkSchedule();
  const normalizedEmail = (agentEmail || "").trim().toLowerCase();
  const custom = global.agentSchedules ? global.agentSchedules[normalizedEmail] : null;

  const globalSchedule = {
    scheduleStart: global.scheduleStart,
    scheduleEnd: global.scheduleEnd,
    scheduleEnabled: global.scheduleEnabled,
    workDays: global.workDays,
    targetDailyHours: global.targetDailyHours,
    toleranceMinutes: global.toleranceMinutes,
    useMixedSchedule: global.useMixedSchedule,
    daySchedules: global.daySchedules,
    holidays: global.holidays,
    holidayMessage: global.holidayMessage,
  };

  if (custom && custom.custom) {
    return {
      scheduleStart: custom.scheduleStart || global.scheduleStart,
      scheduleEnd: custom.scheduleEnd || global.scheduleEnd,
      scheduleEnabled: custom.scheduleEnabled !== undefined ? Boolean(custom.scheduleEnabled) : global.scheduleEnabled,
      workDays: Array.isArray(custom.workDays) && custom.workDays.length > 0 ? custom.workDays : global.workDays,
      targetDailyHours: Number(custom.targetDailyHours) || global.targetDailyHours,
      toleranceMinutes: global.toleranceMinutes,
      useMixedSchedule: Boolean(custom.useMixedSchedule),
      daySchedules: custom.daySchedules || global.daySchedules,
      holidays: global.holidays,
      holidayMessage: global.holidayMessage,
      isCustom: true,
      globalSchedule,
    };
  }

  return {
    ...global,
    holidays: global.holidays,
    holidayMessage: global.holidayMessage,
    toleranceMinutes: global.toleranceMinutes,
    isCustom: false,
    globalSchedule,
  };
}

export async function saveWorkSchedule(config: WorkScheduleConfig): Promise<void> {
  const supabase = getClient();
  // Preservar agentSchedules existentes si no vienen en config
  const existing = await getWorkSchedule();
  const val = JSON.stringify({
    scheduleStart: config.scheduleStart || "06:00",
    scheduleEnd: config.scheduleEnd || "18:00",
    scheduleEnabled: Boolean(config.scheduleEnabled),
    workDays: Array.isArray(config.workDays) && config.workDays.length > 0 ? config.workDays : [1, 2, 3, 4, 5],
    targetDailyHours: Number(config.targetDailyHours) || 10,
    toleranceMinutes: Math.max(1, Math.min(60, Number(config.toleranceMinutes) || 3)),
    useMixedSchedule: Boolean(config.useMixedSchedule),
    daySchedules: config.daySchedules || existing.daySchedules || undefined,
    holidays: normalizeHolidays(config.holidays !== undefined ? config.holidays : existing.holidays),
    holidayMessage: typeof config.holidayMessage === "string" && config.holidayMessage.trim()
      ? config.holidayMessage.trim()
      : (existing.holidayMessage || DEFAULT_HOLIDAY_MESSAGE),
    agentSchedules: config.agentSchedules || existing.agentSchedules || {},
  });

  const { error } = await supabase.from("sek_app_settings").upsert(
    {
      key: SCHEDULE_SETTING_KEY,
      value: val,
      iv: "none",
      tag: "none",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "key" }
  );

  if (error) {
    console.error("[saveWorkSchedule] error:", error);
    throw error;
  }
  cacheDelete("app_work_schedule");
  clearCachedScheduleHolidays();
}

export async function saveAgentSchedule(
  agentEmail: string,
  schedule: Partial<AgentScheduleOverride> & { custom: boolean }
): Promise<void> {
  const supabase = getClient();
  const existing = await getWorkSchedule();
  const normalizedEmail = (agentEmail || "").trim().toLowerCase();
  const agentSchedules = { ...(existing.agentSchedules || {}) };

  if (schedule.custom) {
    agentSchedules[normalizedEmail] = {
      scheduleStart: schedule.scheduleStart || existing.scheduleStart || "08:00",
      scheduleEnd: schedule.scheduleEnd || existing.scheduleEnd || "17:00",
      scheduleEnabled: schedule.scheduleEnabled !== undefined ? Boolean(schedule.scheduleEnabled) : true,
      workDays: Array.isArray(schedule.workDays) && schedule.workDays.length > 0 ? schedule.workDays : existing.workDays || [1, 2, 3, 4, 5],
      targetDailyHours: Number(schedule.targetDailyHours) || existing.targetDailyHours || 10,
      useMixedSchedule: Boolean(schedule.useMixedSchedule),
      daySchedules: schedule.daySchedules || undefined,
      custom: true,
    };
  } else {
    // Si se desactiva el personalizado, se elimina o se marca custom: false
    delete agentSchedules[normalizedEmail];
  }

  const val = JSON.stringify({
    ...existing,
    agentSchedules,
  });

  const { error } = await supabase.from("sek_app_settings").upsert(
    {
      key: SCHEDULE_SETTING_KEY,
      value: val,
      iv: "none",
      tag: "none",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "key" }
  );

  if (error) {
    console.error("[saveAgentSchedule] error:", error);
    throw error;
  }
  cacheDelete("app_work_schedule");
  clearCachedScheduleHolidays();
}

export async function getOvertimeRequests(date?: string, agentEmail?: string): Promise<OvertimeRequest[]> {
  const cacheKey = "app_overtime_all";
  let list = cacheGetFresh(cacheKey, 300000);
  if (!list) {
    const supabase = getClient();
    try {
      const { data, error } = await supabase
        .from("sek_app_settings")
        .select("value")
        .eq("key", OVERTIME_SETTING_KEY)
        .maybeSingle();

      if (!error && data?.value) {
        list = JSON.parse(data.value);
        if (!Array.isArray(list)) list = [];
        cacheSet(cacheKey, list);
      }
    } catch (err) {
      console.error("[getOvertimeRequests] error:", err);
    }
  }
  if (!Array.isArray(list)) return [];
  let filtered = list;
  if (date) {
    filtered = filtered.filter((r) => r.date === date);
  }
  if (agentEmail) {
    filtered = filtered.filter((r) => r.agent_email.toLowerCase() === agentEmail.toLowerCase());
  }
  return filtered;
}

export async function requestOvertime(params: {
  agentEmail: string;
  agentName: string;
  date: string;
  overtimeMinutes: number;
  totalActiveMinutes: number;
}): Promise<OvertimeRequest> {
  const supabase = getClient();
  const currentRequests = await getOvertimeRequests();
  const id = `ot-${params.agentEmail.toLowerCase().trim()}-${params.date}`;
  const existingIdx = currentRequests.findIndex((r) => r.id === id);

  let updatedRequest: OvertimeRequest;

  if (existingIdx >= 0) {
    // Si ya existe y está aprobada o rechazada, conservar su estatus a menos que cambien los minutos sustancialmente
    updatedRequest = {
      ...currentRequests[existingIdx],
      overtime_minutes: params.overtimeMinutes,
      total_active_minutes: params.totalActiveMinutes,
      agent_name: params.agentName || currentRequests[existingIdx].agent_name,
    };
    currentRequests[existingIdx] = updatedRequest;
  } else {
    updatedRequest = {
      id,
      agent_email: params.agentEmail.toLowerCase().trim(),
      agent_name: params.agentName,
      date: params.date,
      overtime_minutes: params.overtimeMinutes,
      total_active_minutes: params.totalActiveMinutes,
      status: "pending",
      requested_at: new Date().toISOString(),
      reviewed_at: null,
      reviewed_by: null,
      notes: null,
    };
    currentRequests.push(updatedRequest);
  }

  // Guardar en la base de datos
  await supabase.from("sek_app_settings").upsert(
    {
      key: OVERTIME_SETTING_KEY,
      value: JSON.stringify(currentRequests),
      iv: "none",
      tag: "none",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "key" }
  );
  cacheDelete("app_overtime_all");

  return updatedRequest;
}

export async function updateOvertimeStatus(
  id: string,
  status: "approved" | "compensated" | "rejected",
  reviewedBy: string,
  notes?: string,
  auditMeta?: {
    manualTask?: string | null;
    offScheduleType?: string | null;
    equivalentMinutes?: number;
    compensatedMinutes?: number;
    compensatedDates?: Array<{ date: string; minutes: number }>;
    appliedTo?: string | null;
  }
): Promise<OvertimeRequest | null> {
  const supabase = getClient();
  const currentRequests = await getOvertimeRequests();
  const idx = currentRequests.findIndex((r) => r.id === id);
  if (idx < 0) return null;

  const prev = currentRequests[idx];
  const nowIso = new Date().toISOString();
  const cleanTask =
    auditMeta?.manualTask !== undefined
      ? (auditMeta.manualTask ? auditMeta.manualTask.trim() : null)
      : prev.manual_task ?? null;
  const cleanReason = (notes || prev.notes || "").trim() || (
    status === "approved"
      ? "Tiempo extra autorizado para pago/nómina"
      : status === "compensated"
        ? "Destinado a reponer tiempo de inactividad"
        : "Tiempo extra rechazado / excluido del cómputo"
  );
  const nextAudit: OvertimeAuditEntry = {
    at: nowIso,
    by: reviewedBy,
    action: status,
    reason: cleanReason,
    ...(cleanTask ? { task: cleanTask } : {}),
    ...(auditMeta?.appliedTo ? { applied_to: auditMeta.appliedTo } : {}),
  };
  const prevAudit = Array.isArray(prev.audit_log) ? prev.audit_log : [];

  currentRequests[idx] = {
    ...prev,
    status,
    reviewed_at: nowIso,
    reviewed_by: reviewedBy,
    notes: cleanReason,
    manual_task: cleanTask,
    ...(auditMeta?.offScheduleType !== undefined ? { off_schedule_type: auditMeta.offScheduleType } : {}),
    ...(auditMeta?.equivalentMinutes !== undefined ? { equivalent_minutes: auditMeta.equivalentMinutes } : {}),
    compensated_minutes: status === "compensated" ? (auditMeta?.compensatedMinutes ?? prev.compensated_minutes ?? 0) : 0,
    compensated_dates: status === "compensated" ? (auditMeta?.compensatedDates ?? prev.compensated_dates ?? []) : [],
    audit_log: [nextAudit, ...prevAudit].slice(0, 25),
  };

  await supabase.from("sek_app_settings").upsert(
    {
      key: OVERTIME_SETTING_KEY,
      value: JSON.stringify(currentRequests),
      iv: "none",
      tag: "none",
      updated_at: nowIso,
    },
    { onConflict: "key" }
  );
  cacheDelete("app_overtime_all");

  return currentRequests[idx];
}

export function getTodayCostaRica(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
}

export async function hasActiveManualTask(agentEmail: string): Promise<boolean> {
  const normEmail = (agentEmail || "").toLowerCase().trim();
  const cacheKey = `active_manual_${normEmail}`;
  const cached = cacheGetFresh(cacheKey, 10000);
  if (cached !== null && cached !== undefined) return Boolean(cached);

  const supabase = getClient();
  const today = getTodayCostaRica();
  const { data, error } = await supabase
    .from("activity_log")
    .select("id, action, category, metadata, created_at")
    .ilike("agent_email", normEmail)
    .gte("created_at", `${today}T00:00:00-06:00`)
    .or("action.ilike.Inició:%,action.ilike.Inicio:%,action.ilike.Terminó:%,action.ilike.Termino:%")
    .order("created_at", { ascending: false })
    .limit(20);

  if (error || !data || data.length === 0) {
    cacheSet(cacheKey, false);
    return false;
  }

  for (const it of data) {
    const act = (it.action || "").toLowerCase();
    const meta = (it.metadata || {}) as Record<string, any>;
    const isEnd = act.startsWith("terminó:") || act.startsWith("termino:");
    const isStart = (act.startsWith("inició:") || act.startsWith("inicio:")) && (meta.manual || meta.task);
    if (isEnd) {
      cacheSet(cacheKey, false);
      return false;
    }
    if (isStart) {
      const startMs = new Date(it.created_at).getTime();
      const cat = (it.category || "").toLowerCase();
      const isBreakOrSanitary =
        cat.includes("descanso") ||
        cat.includes("pausa") ||
        act.includes("almuerzo") ||
        act.includes("merienda") ||
        act.includes("baño") ||
        act.includes("bano") ||
        act.includes("sanitaria");
      const maxWindowMs = isBreakOrSanitary ? 2 * 60 * 60 * 1000 : 8 * 60 * 60 * 1000;
      const active = Date.now() - startMs < maxWindowMs;
      cacheSet(cacheKey, active);
      return active;
    }
  }
  cacheSet(cacheKey, false);
  return false;
}

export async function wasManualTaskActiveAt(agentEmail: string, refIso?: string | null): Promise<boolean> {
  if (!refIso || !agentEmail) return false;
  const refMs = new Date(refIso).getTime();
  if (isNaN(refMs)) return false;

  const normEmail = agentEmail.toLowerCase().trim();
  const crDate = getDateStrCR(new Date(refMs));
  const supabase = getClient();
  const { data, error } = await supabase
    .from("activity_log")
    .select("action, metadata, duration_ms, created_at")
    .ilike("agent_email", normEmail)
    .gte("created_at", `${crDate}T00:00:00-06:00`)
    .lte("created_at", `${crDate}T23:59:59-06:00`)
    .or("action.ilike.Inició:%,action.ilike.Inicio:%,action.ilike.Terminó:%,action.ilike.Termino:%")
    .order("created_at", { ascending: true })
    .limit(100);

  if (error || !data || data.length === 0) return false;

  let openStartMs: number | null = null;
  for (const it of data) {
    const act = (it.action || "").toLowerCase();
    const meta = (it.metadata || {}) as Record<string, any>;
    const tMs = new Date(it.created_at).getTime();
    if (isNaN(tMs)) continue;

    const isStart = (act.startsWith("inició:") || act.startsWith("inicio:")) && (meta.manual || meta.task);
    const isEnd = (act.startsWith("terminó:") || act.startsWith("termino:")) && (meta.manual || meta.task);

    if (isStart) {
      openStartMs = tMs;
    } else if (isEnd) {
      const durMs = Number(it.duration_ms || (meta.duration_seconds ? meta.duration_seconds * 1000 : 0)) || 0;
      const windowStart = openStartMs !== null ? openStartMs : (durMs > 0 ? tMs - durMs : tMs);
      if (refMs >= windowStart - 60_000 && refMs <= tMs + 60_000) {
        return true;
      }
      openStartMs = null;
    }
  }

  if (openStartMs !== null && refMs >= openStartMs - 60_000 && refMs - openStartMs <= 8 * 60 * 60 * 1000) {
    return true;
  }
  return false;
}

const recentInsertsCache = new Map<string, number>();

export async function insertActivityLog(entry: ActivityLog): Promise<void> {
  const normEmail = (entry.agent_email || "").toLowerCase().trim();
  const normAction = String(entry.action || "")
    .toLowerCase()
    .replace(/\s*\(\d+[^)]*\)\s*$/i, "")
    .trim();

  if (normAction.startsWith("inició:") || normAction.startsWith("inicio:") || normAction.startsWith("terminó:") || normAction.startsWith("termino:")) {
    cacheDelete(`active_manual_${normEmail}`);
  }

  const now = Date.now();
  const isOngoingIdle =
    String(entry.category || "").toLowerCase() === "inactividad" &&
    (normAction.startsWith("sin actividad por") || normAction.startsWith("inactividad continua"));

  if (isOngoingIdle) {
    const idleKey = `idle_throttle|${normEmail}`;
    const lastIdleInsert = recentInsertsCache.get(idleKey);
    if (lastIdleInsert && now - lastIdleInsert < 300_000) {
      // Bloquear spam de cada 20s desde clientes de escritorio antiguos: máximo 1 registro cada 5 min
      return;
    }
    recentInsertsCache.set(idleKey, now);
  }

  const dedupKey = `${normEmail}|${normAction}`;
  const lastInsert = recentInsertsCache.get(dedupKey);
  if (lastInsert && (now - lastInsert < 60000)) {
    // Duplicado en menos de 60s (reintento de red o doble proceso), omitir silenciosamente
    return;
  }

  // Evitar doble inserción cuando coexisten el daemon en segundo plano y el tracker de Electron en la misma PC
  const isManualOrCase =
    Boolean(entry.metadata?.manual) ||
    Boolean(entry.case_id) ||
    String(entry.category || "").toLowerCase() === "gestión de casos" ||
    normAction.startsWith("inició:") ||
    normAction.startsWith("inicio:") ||
    normAction.startsWith("terminó:") ||
    normAction.startsWith("termino:");
  if (!isManualOrCase) {
    const actionPrefix = normAction.replace(/^en curso\s*[•·-]\s*/i, "").split(":")[0].split("-")[0].trim();
    const appRaw = String(entry.metadata?.app || entry.metadata?.app_name || actionPrefix || "").toLowerCase().trim();
    if (appRaw) {
      const appBurstKey = `app_burst|${normEmail}|${appRaw}`;
      const lastAppInsert = recentInsertsCache.get(appBurstKey);
      if (lastAppInsert && now - lastAppInsert < 25000) {
        return;
      }
      recentInsertsCache.set(appBurstKey, now);
    }
  }

  recentInsertsCache.set(dedupKey, now);
  if (recentInsertsCache.size > 2000) {
    const oldest = recentInsertsCache.keys().next().value;
    if (oldest) recentInsertsCache.delete(oldest);
  }

  const supabase = getClient();

  // Mantener presencia en línea actualizada cuando el agente registra actividad real (escritorio o web)
  const isLogout = normAction.includes("cierre de sesión") || normAction.includes("cerro sesion") || entry.metadata?.type === "auth_logout";
  if (normEmail && String(entry.category || "").toLowerCase() !== "inactividad" && !isLogout) {
    const presenceKey = `presence|${normEmail}`;
    const lastPresenceSync = recentInsertsCache.get(presenceKey) || 0;
    if (now - lastPresenceSync >= 180_000) {
      recentInsertsCache.set(presenceKey, now);
      const nowIso = new Date(now).toISOString();
      (async () => {
        const { data } = await supabase
          .from("sek_agent_config")
          .select("status")
          .ilike("email", normEmail)
          .maybeSingle();
        const nextStatus = data?.status === "busy" ? "busy" : "online";
        const { error: updErr } = await supabase
          .from("sek_agent_config")
          .update({ status: nextStatus, last_seen_at: nowIso })
          .ilike("email", normEmail);
        if (!updErr) {
          await broadcastAgentEvent({
            eventType: "UPDATE",
            email: normEmail,
            status: nextStatus,
            last_seen_at: nowIso,
          });
        }
      })().catch(() => {});
    }
  }
  const insertPayload: any = {
    agent_email: entry.agent_email,
    agent_name: entry.agent_name,
    action: entry.action,
    category: entry.category,
    case_id: entry.case_id || null,
    metadata: entry.metadata || null,
    duration_ms: entry.duration_ms || null,
  };
  if (entry.created_at) {
    insertPayload.created_at = entry.created_at;
  }
  const { error } = await supabase.from("activity_log").insert(insertPayload);
  if (error) console.error("[activity-db] insert error:", error.message);
  else if (
    entry.metadata?.justification ||
    entry.metadata?.manual_justification ||
    normAction.startsWith("justific") ||
    normAction.startsWith("inici") ||
    normAction.startsWith("termin")
  ) {
    markAgentTimelinesDirty(normEmail, Boolean(entry.metadata?.justification || entry.metadata?.manual_justification || normAction.startsWith("justific")));
  }
}

type TimelineCacheEntry = {
  rows: ActivityLog[];
  latestCreatedAt: string;
  fetchedAt: number;
  isImmutable: boolean;
  agent: string;
};

const timelineStore = new Map<string, TimelineCacheEntry>();
const TIMELINE_IMMUTABLE_TTL_MS = 6 * 60 * 60 * 1000; // 6 horas para fechas/quincenas pasadas (inmutables)
const TIMELINE_LIVE_TTL_MS = 120_000; // 2 min para el día actual antes de pedir solo el delta nuevo
const TIMELINE_MAX_ENTRIES = 80;

function setTimelineEntry(key: string, entry: TimelineCacheEntry) {
  if (timelineStore.has(key)) timelineStore.delete(key);
  timelineStore.set(key, entry);
  while (timelineStore.size > TIMELINE_MAX_ENTRIES) {
    const oldest = timelineStore.keys().next().value;
    if (!oldest) break;
    timelineStore.delete(oldest);
  }
}

function markAgentTimelinesDirty(normEmail: string, includeImmutable: boolean = false) {
  for (const [key, entry] of Array.from(timelineStore.entries())) {
    if (entry.isImmutable && !includeImmutable) continue;
    if (!entry.agent || entry.agent === normEmail) {
      if (includeImmutable) {
        // Las justificaciones pueden insertarse con created_at histórico (Ayer / Esta Semana); invalidar completo
        timelineStore.delete(key);
      } else {
        // Mantiene las filas ya cargadas para que la próxima consulta solo pida el delta nuevo (.gt)
        entry.fetchedAt = 0;
      }
    }
  }
}

function mergeActivityRows(existing: ActivityLog[], incoming: ActivityLog[]): ActivityLog[] {
  if (incoming.length === 0) return existing;
  const seen = new Set<string>();
  const rowKey = (r: ActivityLog) =>
    r.id !== undefined && r.id !== null ? `id:${r.id}` : `ts:${r.created_at || ""}|${r.agent_email || ""}|${r.action || ""}`;
  for (const r of existing) seen.add(rowKey(r));
  const added: ActivityLog[] = [];
  for (const r of incoming) {
    const k = rowKey(r);
    if (!seen.has(k)) {
      seen.add(k);
      added.push(r);
    }
  }
  if (added.length === 0) return existing;
  const merged = [...added, ...existing];
  merged.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  return merged;
}

export function invalidateAgentTimelineCache(agentEmail?: string) {
  if (!agentEmail) {
    timelineStore.clear();
    return;
  }
  markAgentTimelinesDirty(agentEmail.toLowerCase().trim(), true);
}

export async function getActivityTimeline(
  agentEmail?: string,
  date?: string,
  endDate?: string,
  forceRefresh: boolean = false
): Promise<ActivityLog[]> {
  const normAgent = agentEmail ? agentEmail.trim().toLowerCase() : "";
  const timelineCacheKey = `timeline_cache_${normAgent || "all"}_${date || "all"}_${endDate || ""}`;
  const today = getTodayCostaRica();
  const finalDate = endDate || date || "";
  const isImmutable = Boolean(date && finalDate && finalDate < today);
  const nowMs = Date.now();

  const existingEntry = timelineStore.get(timelineCacheKey);
  if (existingEntry && !forceRefresh) {
    // Fechas pasadas no cambian salvo que se fuerce recarga o se añada una justificación
    if (isImmutable && nowMs - existingEntry.fetchedAt < TIMELINE_IMMUTABLE_TTL_MS) {
      return existingEntry.rows;
    }
    if (!isImmutable && nowMs - existingEntry.fetchedAt < TIMELINE_LIVE_TTL_MS) {
      return existingEntry.rows;
    }

    // Actualización incremental para hoy: solo bajar filas nuevas posteriores al último created_at
    if (!isImmutable && existingEntry.latestCreatedAt) {
      const supabase = getClient();
      try {
        let deltaQuery = supabase
          .from("activity_log")
          .select("id, agent_email, agent_name, action, category, case_id, metadata, duration_ms, created_at")
          .gt("created_at", existingEntry.latestCreatedAt)
          .order("created_at", { ascending: false })
          .limit(1000);

        if (normAgent) deltaQuery = deltaQuery.ilike("agent_email", normAgent);
        if (date) {
          const end = `${finalDate}T23:59:59.999-06:00`;
          deltaQuery = deltaQuery.lte("created_at", end);
        }

        const { data: deltaData, error: deltaErr } = await deltaQuery;
        if (!deltaErr && Array.isArray(deltaData)) {
          const merged = mergeActivityRows(existingEntry.rows, deltaData as ActivityLog[]);
          const latestCreatedAt = String(merged[0]?.created_at || existingEntry.latestCreatedAt);
          const updated: TimelineCacheEntry = {
            rows: merged,
            latestCreatedAt,
            fetchedAt: nowMs,
            isImmutable: false,
            agent: normAgent,
          };
          setTimelineEntry(timelineCacheKey, updated);
          return merged;
        }
      } catch (err) {
        console.error("[activity-db] incremental timeline error:", err);
      }
      // Si hubo error temporal de red, devolver el caché previo en vez de re-descargar todo o devolver vacío
      existingEntry.fetchedAt = nowMs - TIMELINE_LIVE_TTL_MS + 15_000;
      return existingEntry.rows;
    }
  }

  const supabase = getClient();
  const all: ActivityLog[] = [];
  let from = 0;
  const batchSize = 1000;
  const maxRecords = endDate && endDate !== date ? 60000 : 8000;
  let hadError = false;

  while (from < maxRecords) {
    let batchData: ActivityLog[] | null = null;
    let lastErr: any = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      let query = supabase
        .from("activity_log")
        .select("id, agent_email, agent_name, action, category, case_id, metadata, duration_ms, created_at")
        .order("created_at", { ascending: false });

      if (normAgent) query = query.ilike("agent_email", normAgent);
      if (date) {
        const start = `${date}T00:00:00-06:00`;
        const end = `${finalDate}T23:59:59.999-06:00`;
        query = query.gte("created_at", start).lte("created_at", end);
      }

      const { data, error } = await query.range(from, from + batchSize - 1);
      if (!error) {
        batchData = (data || []) as ActivityLog[];
        lastErr = null;
        break;
      }
      lastErr = error;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }

    if (lastErr) {
      hadError = true;
      console.error("[activity-db] timeline error:", lastErr.message || lastErr);
      break;
    }

    const batch = batchData || [];
    all.push(...batch);
    if (batch.length < batchSize) {
      break;
    }
    from += batchSize;
  }

  if (hadError && all.length === 0) {
    if (existingEntry && existingEntry.rows.length > 0) {
      return existingEntry.rows;
    }
    const stale = cacheGet(timelineCacheKey) as ActivityLog[] | undefined;
    if (Array.isArray(stale) && stale.length > 0) {
      return stale;
    }
    return [];
  }

  setTimelineEntry(timelineCacheKey, {
    rows: all,
    latestCreatedAt: String(all[0]?.created_at || (date ? `${date}T00:00:00-06:00` : "")),
    fetchedAt: nowMs,
    isImmutable,
    agent: normAgent,
  });
  return all;
}

export async function getActivitySummaries(
  agentEmail?: string,
  date?: string
): Promise<ActivitySummary[]> {
  const supabase = getClient();
  let query = supabase
    .from("activity_summary")
    .select("*")
    .order("created_at", { ascending: false });

  if (agentEmail) query = query.eq("agent_email", agentEmail);
  if (date) query = query.eq("date", date);

  const { data, error } = await query;
  if (error) console.error("[activity-db] summaries error:", error.message);
  return (data || []) as ActivitySummary[];
}

export async function getAppMappings(): Promise<Record<string, any>> {
  const cached = cacheGetFresh("app_activity_categories", 300000);
  if (cached) return cached;
  try {
    const supabase = createServiceClient();
    const { data } = await supabase
      .from("sek_app_settings")
      .select("value")
      .eq("key", "activity_app_categories")
      .maybeSingle();
    if (data?.value) {
      const res = typeof data.value === "string" ? JSON.parse(data.value) : data.value;
      cacheSet("app_activity_categories", res);
      return res;
    }
  } catch (err) {
    console.error("[activity-db] Error getting app mappings:", err);
  }
  return {};
}

export async function getActivityMetrics(
  agentEmail: string,
  date: string,
  existingTimeline?: ActivityLog[],
  forceRefresh: boolean = false
) {
  const [timeline, schedule, appMappings, afterHoursCfg] = await Promise.all([
    existingTimeline || getActivityTimeline(agentEmail, date, undefined, forceRefresh),
    agentEmail ? getAgentSchedule(agentEmail) : getWorkSchedule(),
    getAppMappings(),
    getAfterHoursConfigServer(getClient()),
  ]);
  const isNonWorkingHoliday = Boolean(
    date &&
      (isActiveHoliday(date, schedule.holidays) ||
        (afterHoursCfg.enabled && isSeasonalClosureActiveToday(afterHoursCfg, date)))
  );
  let targetDailyHours = isNonWorkingHoliday ? 0 : (schedule.targetDailyHours || 10);
  let scheduleStart = isNonWorkingHoliday ? "" : (schedule.scheduleStart || "08:00");
  let scheduleEnd = isNonWorkingHoliday ? "" : (schedule.scheduleEnd || "17:00");
  const toleranceMinutes = Math.max(1, Number(schedule.toleranceMinutes) || 3);

  if (!isNonWorkingHoliday && schedule.useMixedSchedule && schedule.daySchedules && date) {
    const parts = date.split("-").map(Number);
    if (parts.length === 3) {
      const dObj = new Date(parts[0], parts[1] - 1, parts[2]);
      const dayOfWeek = dObj.getDay();
      const dayRule = schedule.daySchedules[dayOfWeek];
      if (dayRule) {
        if (dayRule.targetHours) targetDailyHours = Number(dayRule.targetHours);
        if (dayRule.start) scheduleStart = dayRule.start;
        if (dayRule.end) scheduleEnd = dayRule.end;
      }
    }
  }

  const computed = computeUnifiedActivityMetrics(timeline as any[], {
    toleranceMinutes,
    targetDailyHours,
    scheduleStart,
    scheduleEnd,
    useMixedSchedule: isNonWorkingHoliday ? false : schedule.useMixedSchedule,
    daySchedules: isNonWorkingHoliday ? undefined : schedule.daySchedules,
    appMappings,
  });

  const productiveMs = computed.masterBuckets.Productivo.durationMs;
  const idleMs = computed.masterBuckets.Inactivo.durationMs;
  const breakMs = computed.masterBuckets.Descanso.durationMs;
  const sanitaryMs = computed.masterBuckets["Pausa Sanitaria"].durationMs;

  const targetMs = targetDailyHours * 60 * 60 * 1000;
  const overtimeRequests = await getOvertimeRequests(date, agentEmail);
  const otReq = overtimeRequests[0] || null;
  const isOvertimeApproved = otReq?.status === "approved";

  // La jornada laboral oficial comprende el tiempo de permanencia transcurrido desde la entrada
  const totalWorkdayMs = computed.totalWorkdayMs || (productiveMs + breakMs + sanitaryMs);
  const rawOvertimeMs = Math.max(0, totalWorkdayMs - targetMs);
  const deficitMs = Math.max(0, targetMs - totalWorkdayMs);
  const categoryTimeMs: Record<string, number> = {};
  computed.operationalBuckets.forEach((b) => {
    categoryTimeMs[b.label || b.id] = b.durationMs;
  });

  return {
    totalActiveMs: productiveMs,
    rawActiveMs: productiveMs,
    totalWorkdayMs: totalWorkdayMs,
    rawWorkdayMs: totalWorkdayMs,
    totalWorkdayTime: formatDuration(totalWorkdayMs),
    targetDailyHours,
    deficitMs,
    rawOvertimeMs,
    isOvertimeApproved,
    overtimeStatus: otReq?.status || (rawOvertimeMs > 0 ? "pending" : "none"),
    totalIdleMs: idleMs,
    totalBreakMs: breakMs,
    totalSanitaryMs: sanitaryMs,
    totalActiveTime: formatDuration(productiveMs),
    totalBreakTime: formatDuration(breakMs),
    totalSanitaryTime: formatDuration(sanitaryMs),
    totalIdleTime: formatDuration(idleMs),
    deficitTime: formatDuration(deficitMs),
    overtimeTime: formatDuration(rawOvertimeMs),
    firstLoginTime: computed.firstLoginTime,
    lastLogoutTime: computed.lastLogoutTime,
    isShiftActive: computed.isShiftActive,
    productivityScore: computed.productivityScore,
    totalEvents: timeline.length,
    activeEvents: timeline.length,
    idleEvents: 0,
    pcWorkMs: computed.pcWorkMs,
    pcWorkTime: computed.pcWorkTime,
    manualJustificationMs: computed.manualJustificationMs,
    manualJustificationTime: computed.manualJustificationTime,
    detectedGaps: computed.detectedGaps,
    categories: {},
    categoryTimeMs,
    trackingStatus: productiveMs > 0 ? "ACTIVE" : "IDLE",
  };
}

export async function insertActivitySummary(entry: ActivitySummary): Promise<void> {
  const supabase = getClient();
  const { error } = await supabase.from("activity_summary").insert({
    agent_email: entry.agent_email,
    date: entry.date,
    summary: entry.summary,
    category: entry.category,
    time_block: entry.time_block,
  });
  if (error) console.error("[activity-db] summary insert error:", error.message);
}

export async function cleanupOldEvents(daysToKeep: number = 60, storageRetentionDays: number = 30): Promise<void> {
  const supabase = getClient();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysToKeep);
  const cutoffStr = cutoff.toISOString();

  await supabase.from("activity_log").delete().lt("created_at", cutoffStr);
  await supabase.from("activity_summary").delete().lt("created_at", cutoffStr);

  // Retención ligera de adjuntos pesados en Storage (> 30 días) únicamente en carpetas planas sin barrido recursivo
  try {
    const retentionMs = Math.max(30, storageRetentionDays) * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const toRemove: string[] = [];
    for (const prefix of ["cases/evolution", "internal-chat"]) {
      const { data } = await supabase.storage.from("attachments").list(prefix, { limit: 500 });
      for (const item of data || []) {
        if (item.id && item.created_at && now - new Date(item.created_at).getTime() > retentionMs) {
          toRemove.push(`${prefix}/${item.name}`);
        }
      }
    }

    for (let i = 0; i < toRemove.length; i += 100) {
      await supabase.storage.from("attachments").remove(toRemove.slice(i, i + 100));
    }
  } catch (err) {
    console.error("[activity-db] storage retention error:", err);
  }
}

function formatDuration(ms: number): string {
  const totalMin = Math.floor(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}
