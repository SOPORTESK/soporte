import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import {
  getActivityTimeline,
  getAppMappings,
  getOvertimeRequests,
  getTodayCostaRica,
  getWorkSchedule,
  saveAgentSchedule,
  type ActivityLog,
  type OvertimeRequest,
} from "@/lib/activity-db";
import {
  computePeriodCalendarStatus,
  evaluateAgentAttendancePeriod,
  isoToCRDateStr,
  resolveAgentScheduleConfig,
  resolveEffectiveShift,
  type AttendanceDayRecord,
  type AttendanceSummary,
  type AgentSmartInsights,
  type PeriodCalendarStatus,
} from "@/lib/schedule-engine";
import { findActiveHoliday } from "@/lib/cr-holidays";
import { getHrLeavesMappedForAgents } from "@/lib/hr-personal-db";
import { getAgentsCacheVersion } from "@/lib/agent-cache";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const overviewCache = new Map<string, { data: any; expires: number }>();
const OVERVIEW_CACHE_TTL_MS = 90000; // 90s para mantener consumo mínimo de Egress
let cachedAgentsVersion = -1;

export interface ScheduleTeamAgentItem {
  email: string;
  name: string;
  role: string;
  avatar_url?: string | null;
  presenceStatus: "active" | "away" | "offline";
  schedule: {
    isCustom: boolean;
    scheduledStart: string;
    scheduledEnd: string;
    targetDailyHours: number;
    workDays: number[];
    useMixedSchedule: boolean;
    isWorkDayToday: boolean;
    isHolidayToday: boolean;
    holidayNameToday: string | null;
  };
  today: AttendanceDayRecord | null;
  summary: AttendanceSummary;
  insights: AgentSmartInsights;
}

export async function GET(req: NextRequest) {
  try {
    const currentAgentsVersion = getAgentsCacheVersion();
    if (currentAgentsVersion !== cachedAgentsVersion) {
      overviewCache.clear();
      cachedAgentsVersion = currentAgentsVersion;
    }

    const { searchParams } = new URL(req.url);
    const todayCR = getTodayCostaRica();
    const daysParam = Math.min(45, Math.max(1, parseInt(searchParams.get("days") || "7", 10) || 7));
    const forceRefresh = searchParams.get("force") === "true";

    let endDate = searchParams.get("endDate") || todayCR;
    let startDate = searchParams.get("startDate") || "";
    if (!startDate) {
      const [ty, tm, td] = endDate.split("-").map(Number);
      const startDt = new Date(Date.UTC(ty, tm - 1, td, 12, 0, 0));
      startDt.setUTCDate(startDt.getUTCDate() - (daysParam - 1));
      startDate = `${startDt.getUTCFullYear()}-${String(startDt.getUTCMonth() + 1).padStart(2, "0")}-${String(startDt.getUTCDate()).padStart(2, "0")}`;
    }

    const cacheKey = `${daysParam}|${startDate}|${endDate}`;
    if (!forceRefresh) {
      const cached = overviewCache.get(cacheKey);
      if (cached && Date.now() < cached.expires) {
        const res = NextResponse.json(cached.data);
        res.headers.set("X-Cache", "HIT");
        return res;
      }
    }

    const supabase = createServiceClient();
    const nowMs = Date.now();

    // Única tanda de lecturas paralelas (sin N+1 por colaborador)
    const [agentsRes, globalSchedule, allLogs, appMappings, allOvertime] = await Promise.all([
      supabase
        .from("sek_agent_config")
        .select("email, nombre, apellido, rol, avatar_url, status, last_seen_at")
        .not("email", "ilike", "%system_prompt%")
        .not("email", "ilike", "%whatsapp_agent%")
        .not("email", "ilike", "%technician_assistant%")
        .not("rol", "in", '("bot","sistema")')
        .order("nombre", { ascending: true }),
      getWorkSchedule(),
      getActivityTimeline(undefined, startDate, endDate, forceRefresh),
      getAppMappings(),
      getOvertimeRequests(),
    ]);

    if (agentsRes.error) throw agentsRes.error;
    const rawAgents = agentsRes.data || [];

    const { byEmail: hrLeavesByEmail, configured: hrIntegrationEnabled } =
      await getHrLeavesMappedForAgents(
        rawAgents.map((a) => ({
          email: (a.email || "").toLowerCase().trim(),
          name: [a.nombre, a.apellido].filter(Boolean).join(" ").trim() || a.email || "",
        })),
        forceRefresh
      );

    // Agrupar logs en memoria por email -> fecha CR
    const logsByAgentAndDate = new Map<string, Map<string, ActivityLog[]>>();
    for (const log of allLogs || []) {
      const em = (log.agent_email || "").toLowerCase().trim();
      if (!em || !log.created_at) continue;
      const dStr = isoToCRDateStr(log.created_at as string);
      if (!dStr) continue;
      let dateMap = logsByAgentAndDate.get(em);
      if (!dateMap) {
        dateMap = new Map<string, ActivityLog[]>();
        logsByAgentAndDate.set(em, dateMap);
      }
      const list = dateMap.get(dStr) || [];
      list.push(log);
      dateMap.set(dStr, list);
    }

    // Agrupar horas extras en memoria por email -> fecha
    const otByAgentAndDate = new Map<string, Map<string, OvertimeRequest>>();
    for (const ot of allOvertime || []) {
      const em = (ot.agent_email || "").toLowerCase().trim();
      if (!em || !ot.date) continue;
      let dateMap = otByAgentAndDate.get(em);
      if (!dateMap) {
        dateMap = new Map<string, OvertimeRequest>();
        otByAgentAndDate.set(em, dateMap);
      }
      dateMap.set(ot.date, ot);
    }

    const agentsOverview: ScheduleTeamAgentItem[] = [];
    const smartFeed: Array<{
      agentEmail: string;
      agentName: string;
      severity: "info" | "warning" | "critical";
      kind: string;
      title: string;
      detail: string;
      suggestion: AgentSmartInsights["shiftSuggestion"];
    }> = [];

    for (const ag of rawAgents) {
      const email = (ag.email || "").toLowerCase().trim();
      if (!email) continue;
      const name = [ag.nombre, ag.apellido].filter(Boolean).join(" ").trim() || email;

      const agentSched = resolveAgentScheduleConfig(globalSchedule, email);
      const todayShift = resolveEffectiveShift(agentSched, todayCR);

      const dayLogsMap = logsByAgentAndDate.get(email) || new Map<string, ActivityLog[]>();
      const overtimeByDate = otByAgentAndDate.get(email) || new Map<string, OvertimeRequest>();

      const { records, summary, insights } = evaluateAgentAttendancePeriod({
        agentEmail: email,
        schedule: agentSched,
        startDate,
        endDate,
        todayCR,
        nowMs,
        dayLogsMap,
        overtimeByDate,
        appMappings,
        hrLeaves: hrLeavesByEmail.get(email) || [],
      });

      const todayRecord = records.find((r) => r.isToday) || insights.todayRecord || null;
      const lastSeenMs = ag.last_seen_at ? new Date(ag.last_seen_at).getTime() : 0;
      const lastSeenSec = lastSeenMs > 0 ? Math.max(0, (nowMs - lastSeenMs) / 1000) : 999999;

      let presenceStatus: "active" | "away" | "offline" = "offline";
      if (todayRecord?.isShiftActive || (ag.status === "online" && lastSeenSec <= 480)) {
        presenceStatus = "active";
      } else if (lastSeenSec <= 900 || (todayRecord && todayRecord.activeMinutes > 0 && ag.status === "away")) {
        presenceStatus = "away";
      }

      for (const al of insights.alerts) {
        smartFeed.push({
          agentEmail: email,
          agentName: name,
          severity: al.severity,
          kind: al.kind,
          title: al.title,
          detail: al.detail,
          suggestion: al.kind === "shift_change" ? insights.shiftSuggestion : null,
        });
      }

      agentsOverview.push({
        email,
        name,
        role: ag.rol || "tecnico",
        avatar_url: ag.avatar_url || null,
        presenceStatus,
        schedule: {
          isCustom: agentSched.isCustom,
          scheduledStart: todayShift.scheduledStart,
          scheduledEnd: todayShift.scheduledEnd,
          targetDailyHours: todayShift.targetDailyHours,
          workDays: agentSched.workDays || [1, 2, 3, 4, 5],
          useMixedSchedule: Boolean(agentSched.useMixedSchedule),
          isWorkDayToday: todayShift.isWorkDay,
          isHolidayToday: todayShift.isHoliday,
          holidayNameToday: todayShift.holidayName,
        },
        today: todayRecord,
        summary,
        insights,
      });
    }

    // Ordenar: primero quienes tuvieron cambio de horario o están activos hoy, luego alfabético
    agentsOverview.sort((a, b) => {
      const aAlert = a.insights.shiftChangeDetectedToday || (a.today?.netLateMinutes || 0) > 0 ? 0 : 1;
      const bAlert = b.insights.shiftChangeDetectedToday || (b.today?.netLateMinutes || 0) > 0 ? 0 : 1;
      if (aAlert !== bAlert) return aAlert - bAlert;
      const aOnline = a.presenceStatus !== "offline" ? 0 : 1;
      const bOnline = b.presenceStatus !== "offline" ? 0 : 1;
      if (aOnline !== bOnline) return aOnline - bOnline;
      return a.name.localeCompare(b.name, "es");
    });

    const todayHoliday = findActiveHoliday(todayCR, globalSchedule.holidays);
    const nextHoliday = (globalSchedule.holidays || [])
      .filter((h) => h.enabled !== false && h.date >= todayCR)
      .sort((a, b) => a.date.localeCompare(b.date))[0] || null;

    const attendedToday = agentsOverview.filter(
      (a) => a.today && (a.today.activeMinutes > 0 || a.today.justifiedMinutes > 0)
    );
    const activeNowCount = agentsOverview.filter((a) => a.presenceStatus === "active").length;
    const onTimeTodayCount = attendedToday.filter((a) => (a.today?.netLateMinutes || 0) === 0).length;
    const compensatedTodayCount = attendedToday.filter(
      (a) => (a.today?.compensatedLateMinutes || 0) > 0 && (a.today?.netLateMinutes || 0) === 0
    ).length;
    const pendingLateTodayCount = attendedToday.filter((a) => (a.today?.netLateMinutes || 0) > 0).length;
    const shiftChangedTodayCount = agentsOverview.filter(
      (a) => a.insights.shiftChangeDetectedToday
    ).length;
    const absentTodayCount = agentsOverview.filter(
      (a) => a.today?.isWorkDay && a.today?.status === "ausente"
    ).length;

    const totalPunctualSum = agentsOverview.reduce((acc, a) => acc + a.summary.punctualDays, 0);
    const totalAttendedSum = agentsOverview.reduce((acc, a) => acc + a.summary.attendedDays, 0);
    const teamPunctualityRate =
      totalAttendedSum > 0 ? Math.round((totalPunctualSum / totalAttendedSum) * 100) : 100;

    const totalReqSum = agentsOverview.reduce((acc, a) => acc + a.summary.totalRequiredMinutes, 0);
    const totalFulfilledSum = agentsOverview.reduce((acc, a) => acc + a.summary.totalFulfilledMinutes, 0);
    const teamDailyGoalComplianceRate =
      totalReqSum > 0 ? Math.min(100, Math.round((totalFulfilledSum / totalReqSum) * 100)) : 100;

    const totalPendingOvertimeMin = agentsOverview.reduce(
      (acc, a) => acc + a.summary.totalOvertimePendingMin,
      0
    );
    const totalRedHoursMin = agentsOverview.reduce(
      (acc, a) => acc + (a.summary.totalRedHoursMinutes || 0),
      0
    );
    const redHoursAgentsTodayCount = agentsOverview.filter(
      (a) => (a.today?.offSchedule?.redMinutes || 0) >= 5
    ).length;

    const monthCalendar: PeriodCalendarStatus = computePeriodCalendarStatus({
      schedule: globalSchedule,
      referenceDateCR: todayCR,
      todayCR,
    });

    const payload = {
      success: true,
      days: daysParam,
      startDate,
      endDate,
      todayCR,
      hrIntegrationEnabled,
      generatedAt: new Date(nowMs).toISOString(),
      monthCalendar,
      globalSchedule: {
        scheduleStart: globalSchedule.scheduleStart,
        scheduleEnd: globalSchedule.scheduleEnd,
        scheduleEnabled: globalSchedule.scheduleEnabled,
        workDays: globalSchedule.workDays,
        targetDailyHours: globalSchedule.targetDailyHours,
        toleranceMinutes: Math.max(1, Number(globalSchedule.toleranceMinutes) || 3),
        todayHoliday: todayHoliday ? { name: todayHoliday.name, date: todayHoliday.date } : null,
        nextHoliday: nextHoliday ? { name: nextHoliday.name, date: nextHoliday.date } : null,
      },
      teamKpis: {
        totalCollaborators: agentsOverview.length,
        activeNowCount,
        onTimeTodayCount,
        compensatedTodayCount,
        pendingLateTodayCount,
        shiftChangedTodayCount,
        absentTodayCount,
        teamPunctualityRate,
        teamDailyGoalComplianceRate,
        totalPendingOvertimeMin,
        totalRedHoursMin,
        redHoursAgentsTodayCount,
      },
      agents: agentsOverview,
      smartFeed: smartFeed.slice(0, 20),
    };

    overviewCache.set(cacheKey, {
      data: payload,
      expires: Date.now() + OVERVIEW_CACHE_TTL_MS,
    });

    const res = NextResponse.json(payload);
    res.headers.set("X-Cache", "MISS");
    return res;
  } catch (err: any) {
    console.error("[api/schedule/overview] GET error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action, agentEmail, scheduleStart, scheduleEnd, targetDailyHours, workDays } = body;

    if (action === "apply_suggested_shift") {
      if (!agentEmail || !scheduleStart || !scheduleEnd) {
        return NextResponse.json(
          { error: "Faltan datos para aplicar el horario" },
          { status: 400 }
        );
      }

      const globalSchedule = await getWorkSchedule();
      const currentAgentCfg = resolveAgentScheduleConfig(globalSchedule, agentEmail);

      await saveAgentSchedule(agentEmail, {
        custom: true,
        scheduleStart,
        scheduleEnd,
        scheduleEnabled: true,
        workDays:
          Array.isArray(workDays) && workDays.length > 0
            ? workDays
            : currentAgentCfg.workDays || [1, 2, 3, 4, 5],
        targetDailyHours:
          Number(targetDailyHours) || currentAgentCfg.targetDailyHours || 8,
        useMixedSchedule: false,
        daySchedules: currentAgentCfg.daySchedules,
      });

      overviewCache.clear();
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Acción no soportada" }, { status: 400 });
  } catch (err: any) {
    console.error("[api/schedule/overview] POST error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
