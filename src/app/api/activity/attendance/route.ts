import { NextRequest, NextResponse } from "next/server";
import {
  getActivityTimeline,
  getAgentSchedule,
  getAppMappings,
  getOvertimeRequests,
  getTodayCostaRica,
  type ActivityLog,
  type OvertimeRequest,
} from "@/lib/activity-db";
import { createServiceClient } from "@/lib/supabase/service";
import { getHrLeavesForAgent } from "@/lib/hr-personal-db";
import {
  computePeriodCalendarStatus,
  evaluateAgentAttendancePeriod,
  getLastScheduleMutationTs,
  isoToCRDateStr,
  type AttendanceDayRecord,
  type AttendanceSummary,
  type AgentSmartInsights,
  type PeriodCalendarStatus,
} from "@/lib/schedule-engine";

export type { AttendanceDayRecord, AttendanceSummary, AgentSmartInsights, PeriodCalendarStatus };

export const dynamic = "force-dynamic";
export const revalidate = 0;

const attendanceCache = new Map<string, { data: any; expires: number; cachedAt: number }>();
const ATTENDANCE_CACHE_TTL_MS = 90000; // 90s para cuidar el Egress de Supabase

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const agentEmail = searchParams.get("agent");
    if (!agentEmail) {
      return NextResponse.json({ error: "El parámetro 'agent' es requerido" }, { status: 400 });
    }

    const todayCR = getTodayCostaRica();
    const endDate = searchParams.get("endDate") || todayCR;
    let startDate = searchParams.get("startDate") || "";
    const forceRefresh = searchParams.get("force") === "true";

    if (!startDate) {
      const daysParam = Math.min(90, Math.max(1, parseInt(searchParams.get("days") || "15", 10) || 15));
      const [ey, em, ed] = endDate.split("-").map(Number);
      const dt = new Date(Date.UTC(ey, em - 1, ed, 12, 0, 0));
      dt.setUTCDate(dt.getUTCDate() - (daysParam - 1));
      startDate = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
    }

    const normEmail = agentEmail.toLowerCase().trim();
    const cacheKey = `${normEmail}|${startDate}|${endDate}`;
    if (!forceRefresh) {
      const cached = attendanceCache.get(cacheKey);
      if (cached && Date.now() < cached.expires && cached.cachedAt >= getLastScheduleMutationTs()) {
        const res = NextResponse.json(cached.data);
        res.headers.set("X-Cache", "HIT");
        res.headers.set("Cache-Control", "no-store, max-age=0");
        return res;
      }
    }

    const supabase = createServiceClient();
    const [logs, schedule, appMappings, overtimeList, agentCfgRes] = await Promise.all([
      getActivityTimeline(agentEmail, startDate, endDate, forceRefresh),
      getAgentSchedule(agentEmail),
      getAppMappings(),
      getOvertimeRequests(undefined, agentEmail),
      supabase
        .from("sek_agent_config")
        .select("nombre, apellido")
        .ilike("email", normEmail)
        .maybeSingle(),
    ]);

    const resolvedAgentName =
      [agentCfgRes.data?.nombre, agentCfgRes.data?.apellido].filter(Boolean).join(" ").trim() ||
      (logs?.[0]?.agent_name as string | undefined) ||
      null;

    const hrLeaves = await getHrLeavesForAgent({
      agentEmail: normEmail,
      agentName: resolvedAgentName,
      forceRefresh,
    });

    const logsByDate = new Map<string, ActivityLog[]>();
    for (const l of logs || []) {
      if (!l.created_at) continue;
      const dStr = isoToCRDateStr(l.created_at as string);
      if (!dStr) continue;
      const list = logsByDate.get(dStr) || [];
      list.push(l);
      logsByDate.set(dStr, list);
    }

    const overtimeByDate = new Map<string, OvertimeRequest>();
    for (const reqItem of overtimeList || []) {
      if (reqItem.date) overtimeByDate.set(reqItem.date, reqItem);
    }

    const { records, summary, insights } = evaluateAgentAttendancePeriod({
      agentEmail: normEmail,
      schedule,
      startDate,
      endDate,
      todayCR,
      nowMs: Date.now(),
      dayLogsMap: logsByDate,
      overtimeByDate,
      appMappings,
      hrLeaves,
    });

    const periodCalendar = computePeriodCalendarStatus({
      schedule,
      referenceDateCR: endDate,
      todayCR,
      hrLeaves,
    });

    const payload = {
      success: true,
      startDate,
      endDate,
      schedule: {
        isCustom: schedule.isCustom,
        scheduleStart: schedule.scheduleStart,
        scheduleEnd: schedule.scheduleEnd,
        workDays: schedule.workDays,
        targetDailyHours: schedule.targetDailyHours,
        toleranceMinutes: schedule.toleranceMinutes,
        useMixedSchedule: Boolean(schedule.useMixedSchedule),
      },
      summary,
      insights,
      periodCalendar,
      hrLeaves: hrLeaves.filter((lv) => lv.fechaHasta >= startDate || lv.fechaRige >= startDate.slice(0, 4)),
      records,
    };

    attendanceCache.set(cacheKey, {
      data: payload,
      expires: Date.now() + ATTENDANCE_CACHE_TTL_MS,
      cachedAt: Date.now(),
    });

    const res = NextResponse.json(payload);
    res.headers.set("X-Cache", "MISS");
    res.headers.set("Cache-Control", "no-store, max-age=0");
    return res;
  } catch (err: any) {
    console.error("[api/activity/attendance] GET error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
