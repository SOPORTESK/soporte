import { NextRequest, NextResponse } from "next/server";
import {
  getActivityTimeline,
  getOvertimeRequests,
  requestOvertime,
  updateOvertimeStatus,
  getWorkSchedule,
  getAppMappings,
  getTodayCostaRica,
  type OvertimeRequest,
} from "@/lib/activity-db";
import { createServiceClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";
import { computeUnifiedActivityMetrics } from "@/lib/activity-engine";
import { getHrLeavesForAgent } from "@/lib/hr-personal-db";
import {
  describeOffScheduleType,
  getTwoQuincenasRangeCR,
} from "@/lib/attendance-summary";
import {
  resolveAgentScheduleConfig,
  resolveEffectiveShift,
  computeOffScheduleOvertime,
  evaluateAgentAttendancePeriod,
  isoToCRDateStr,
  markScheduleMutated,
} from "@/lib/schedule-engine";

async function resolveReviewerName(supabase: ReturnType<typeof createServiceClient>, fallback?: string): Promise<string> {
  try {
    const authClient = createClient();
    const { data: authData } = await authClient.auth.getUser();
    const email = authData?.user?.email?.trim().toLowerCase();
    if (email) {
      const { data: cfg } = await supabase
        .from("sek_agent_config")
        .select("nombre, apellido")
        .ilike("email", email)
        .maybeSingle();
      const fullName = [cfg?.nombre, cfg?.apellido].filter(Boolean).join(" ").trim();
      if (fullName) return fullName;
      return email;
    }
  } catch {}
  return (fallback || "").trim() || "Administración";
}

export const dynamic = "force-dynamic";
export const revalidate = 0;

const overtimeCache = new Map<string, { data: any; expires: number }>();
const OVERTIME_CACHE_TTL_MS = 120000; // 2 minutos

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const date = searchParams.get("date") || undefined;
    const rawAgent = searchParams.get("agent") || undefined;
    const agent = rawAgent && rawAgent !== "all" ? rawAgent.trim().toLowerCase() : undefined;
    const forceRefresh = searchParams.get("force") === "true";

    const todayCR = getTodayCostaRica();
    const endDateParam = searchParams.get("endDate") || date || todayCR;
    let startDateParam = searchParams.get("startDate") || date || "";
    const daysParam = Math.min(45, Math.max(1, parseInt(searchParams.get("days") || "15", 10) || 15));

    if (!startDateParam) {
      const [ey, em, ed] = endDateParam.split("-").map(Number);
      const startObj = new Date(Date.UTC(ey, em - 1, ed, 12, 0, 0));
      startObj.setUTCDate(startObj.getUTCDate() - (daysParam - 1));
      startDateParam = `${startObj.getUTCFullYear()}-${String(startObj.getUTCMonth() + 1).padStart(2, "0")}-${String(startObj.getUTCDate()).padStart(2, "0")}`;
    }

    const cacheKey = `${date || `${startDateParam}_${endDateParam}`}_${agent || "all"}`;
    if (!forceRefresh) {
      const cached = overtimeCache.get(cacheKey);
      if (cached && Date.now() < cached.expires) {
        return NextResponse.json(cached.data);
      }
    }

    const supabase = createServiceClient();

    // 1. Obtener todos los colaboradores activos de sek_agent_config
    const { data: agentRows } = await supabase
      .from("sek_agent_config")
      .select("email, nombre, apellido, rol")
      .not("email", "ilike", "%system_prompt%")
      .not("email", "ilike", "%whatsapp_agent%")
      .not("email", "ilike", "%technician_assistant%")
      .not("rol", "in", '("bot","sistema")')
      .order("nombre", { ascending: true });

    const agentsList = (agentRows || []).map((a) => ({
      email: (a.email || "").toLowerCase(),
      name: [a.nombre, a.apellido].filter(Boolean).join(" ").trim() || a.email,
      rol: a.rol || "tecnico",
    }));

    const agentNameMap = new Map<string, string>();
    for (const a of agentsList) {
      agentNameMap.set(a.email, a.name);
    }

    // 2. Obtener las solicitudes guardadas y detectar automáticamente horas extras recientes para TODOS los usuarios
    const [storedRequests, globalSchedule, appMappings] = await Promise.all([
      getOvertimeRequests(date, agent),
      getWorkSchedule(),
      getAppMappings(),
    ]);

    const mergedMap = new Map<string, OvertimeRequest & { off_schedule?: any; applied_to_dates?: Array<{ date: string; dateFormatted: string; minutes: number }> }>();
    for (const reqItem of storedRequests) {
      // Filtrar si el usuario ya fue eliminado de sek_agent_config
      const normEmail = (reqItem.agent_email || "").toLowerCase();
      if (agentNameMap.size > 0 && !agentNameMap.has(normEmail)) continue;
      if (!date && (reqItem.date < startDateParam || reqItem.date > endDateParam)) continue;
      mergedMap.set(reqItem.id, {
        ...reqItem,
        agent_name: agentNameMap.get(normEmail) || reqItem.agent_name || normEmail,
      });
    }

    // Auto-detectar horas extras en el mismo rango de fechas reutilizando la caché de getActivityTimeline
    const recentLogs = await getActivityTimeline(
      agent,
      startDateParam,
      endDateParam,
      forceRefresh
    );

    const logsByKey = new Map<string, any[]>();
    if (recentLogs && recentLogs.length > 0) {
      for (const l of recentLogs) {
        if (!l.created_at || !l.agent_email) continue;
        const em = l.agent_email.toLowerCase().trim();
        if (agentNameMap.size > 0 && !agentNameMap.has(em)) continue;
        const dStr = isoToCRDateStr(l.created_at);
        const key = `${em}|${dStr}`;
        const arr = logsByKey.get(key) || [];
        arr.push(l);
        logsByKey.set(key, arr);
      }

      for (const [key, dayLogs] of Array.from(logsByKey.entries())) {
        const [em, dStr] = key.split("|");
        const otId = `ot-${em}-${dStr}`;

        const agentSched = resolveAgentScheduleConfig(globalSchedule, em);
        const shift = resolveEffectiveShift(agentSched, dStr);

        const computed = computeUnifiedActivityMetrics(dayLogs, {
          toleranceMinutes: shift.toleranceMinutes,
          targetDailyHours: shift.targetDailyHours,
          scheduleStart: shift.scheduledStart,
          scheduleEnd: shift.scheduledEnd,
          useMixedSchedule: agentSched.useMixedSchedule,
          daySchedules: agentSched.daySchedules,
          appMappings,
        });

        const productiveMs = computed.masterBuckets.Productivo.durationMs;
        const { overtimeMinutes, offSchedule } = computeOffScheduleOvertime(dayLogs, shift, productiveMs);
        const totalActiveMinutes = Math.round(productiveMs / 60000);
        const offScheduleType = describeOffScheduleType(offSchedule, shift.isWorkDay, shift.isHoliday, shift.holidayName);
        const equivMinutes = Math.max(
          overtimeMinutes,
          offSchedule.equivalentCompensationMinutes || (!shift.isWorkDay ? overtimeMinutes * 2 : overtimeMinutes)
        );

        const existing = mergedMap.get(otId);
        if (overtimeMinutes >= 5) {
          if (!existing) {
            mergedMap.set(otId, {
              id: otId,
              agent_email: em,
              agent_name: agentNameMap.get(em) || dayLogs[0]?.agent_name || em,
              date: dStr,
              overtime_minutes: overtimeMinutes,
              total_active_minutes: totalActiveMinutes,
              status: "pending",
              requested_at: dayLogs[dayLogs.length - 1]?.created_at || new Date().toISOString(),
              reviewed_at: null,
              reviewed_by: null,
              off_schedule_type: offScheduleType,
              equivalent_minutes: equivMinutes,
              off_schedule: offSchedule,
              notes: shift.isWorkDay
                ? `Detectado automáticamente fuera de turno (${shift.scheduledStart} - ${shift.scheduledEnd})`
                : shift.isHoliday
                ? `Trabajo activo en feriado (${shift.holidayName || "Feriado"})`
                : "Trabajo activo en día libre",
            });
          } else {
            mergedMap.set(otId, {
              ...existing,
              ...(existing.status === "pending" && overtimeMinutes > existing.overtime_minutes
                ? {
                    overtime_minutes: overtimeMinutes,
                    total_active_minutes: Math.max(existing.total_active_minutes || 0, totalActiveMinutes),
                  }
                : {}),
              off_schedule_type: existing.off_schedule_type || offScheduleType,
              equivalent_minutes: existing.equivalent_minutes || equivMinutes,
              off_schedule: offSchedule,
            });
          }
        } else if (existing) {
          mergedMap.set(otId, {
            ...existing,
            off_schedule_type: existing.off_schedule_type || offScheduleType,
            equivalent_minutes: existing.equivalent_minutes || (existing.overtime_minutes * (shift.isWorkDay ? 1 : 2)),
            off_schedule: offSchedule,
          });
        }
      }
    }

    let compensationSummary: {
      rawIdleMinutes: number;
      compensatedIdleMinutes: number;
      netIdleMinutes: number;
      poolRealMinutes: number;
      poolEquivalentMinutes: number;
      remainingPoolMinutes: number;
      idleDays: Array<{ date: string; dateFormatted: string; rawIdleMinutes: number; compensatedIdleMinutes: number; idleMinutes: number }>;
    } | null = null;

    if (agent) {
      const resolvedAgentName = agentNameMap.get(agent) || null;
      const agentSched = resolveAgentScheduleConfig(globalSchedule, agent);
      const hrLeaves = await getHrLeavesForAgent({
        agentEmail: agent,
        agentName: resolvedAgentName,
        forceRefresh,
      });
      const dayLogsMap = new Map<string, any[]>();
      for (const [k, dLogs] of Array.from(logsByKey.entries())) {
        const [, dStr] = k.split("|");
        dayLogsMap.set(dStr, dLogs);
      }
      const overtimeByDate = new Map<string, OvertimeRequest>();
      for (const reqItem of Array.from(mergedMap.values())) {
        if (reqItem.date) overtimeByDate.set(reqItem.date, reqItem);
      }

      const evalRes = evaluateAgentAttendancePeriod({
        agentEmail: agent,
        schedule: agentSched,
        startDate: startDateParam,
        endDate: endDateParam,
        todayCR,
        nowMs: Date.now(),
        dayLogsMap,
        overtimeByDate,
        appMappings,
        hrLeaves,
      });

      const appliedByOtId = new Map<string, Array<{ date: string; dateFormatted: string; minutes: number }>>();
      let rawIdleMinutes = 0;
      let compensatedIdleMinutes = 0;
      let netIdleMinutes = 0;
      let poolRealMinutes = 0;
      let poolEquivalentMinutes = 0;
      const idleDays: Array<{ date: string; dateFormatted: string; rawIdleMinutes: number; compensatedIdleMinutes: number; idleMinutes: number }> = [];

      for (const rec of evalRes.records) {
        const rawIdle = rec.rawIdleMinutes ?? rec.idleMinutes;
        const compIdle = rec.compensatedIdleMinutes || 0;
        rawIdleMinutes += rawIdle;
        compensatedIdleMinutes += compIdle;
        netIdleMinutes += rec.idleMinutes;
        if (rawIdle > 0) {
          idleDays.push({
            date: rec.date,
            dateFormatted: rec.dateFormatted,
            rawIdleMinutes: rawIdle,
            compensatedIdleMinutes: compIdle,
            idleMinutes: rec.idleMinutes,
          });
        }
        if (rec.overtimeStatus === "compensated") {
          poolRealMinutes += rec.overtimeMinutes;
          poolEquivalentMinutes += rec.overtimeEquivalentMinutes || rec.overtimeMinutes;
          if (rec.overtimeRequestId && Array.isArray(rec.overtimeAppliedTo)) {
            appliedByOtId.set(rec.overtimeRequestId, rec.overtimeAppliedTo);
          }
        }
      }

      for (const [idKey, reqItem] of Array.from(mergedMap.entries())) {
        const appliedList = appliedByOtId.get(idKey);
        if (appliedList) {
          mergedMap.set(idKey, { ...reqItem, applied_to_dates: appliedList });
        }
      }

      compensationSummary = {
        rawIdleMinutes,
        compensatedIdleMinutes,
        netIdleMinutes,
        poolRealMinutes,
        poolEquivalentMinutes,
        remainingPoolMinutes: Math.max(0, poolEquivalentMinutes - compensatedIdleMinutes),
        idleDays,
      };
    }

    const finalRequests = Array.from(mergedMap.values()).sort((a, b) =>
      (b.date || "").localeCompare(a.date || "")
    );

    const payload = {
      success: true,
      requests: finalRequests,
      agents: agentsList,
      ...(compensationSummary ? { compensation_summary: compensationSummary } : {}),
    };
    overtimeCache.set(cacheKey, { data: payload, expires: Date.now() + OVERTIME_CACHE_TTL_MS });

    return NextResponse.json(payload);
  } catch (err: any) {
    console.error("[api/activity/overtime] GET error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    overtimeCache.clear();
    markScheduleMutated();
    const body = await req.json();
    const { action } = body;

    if (action === "request") {
      const { agentEmail, agentName, date, overtimeMinutes, totalActiveMinutes } = body;
      if (!agentEmail || !date) {
        return NextResponse.json({ error: "Faltan datos obligatorios" }, { status: 400 });
      }
      const item = await requestOvertime({
        agentEmail,
        agentName: agentName || agentEmail,
        date,
        overtimeMinutes: Number(overtimeMinutes) || 0,
        totalActiveMinutes: Number(totalActiveMinutes) || 0,
      });
      return NextResponse.json({ success: true, request: item });
    }

    if (action === "review") {
      const {
        id,
        status,
        reviewedBy,
        notes,
        agentEmail,
        agentName,
        date,
        overtimeMinutes,
        totalActiveMinutes,
        manualTask,
        offScheduleType,
        equivalentMinutes,
        startDate,
        endDate,
      } = body;
      if (!id || !status || !["approved", "compensated", "rejected"].includes(status)) {
        return NextResponse.json({ error: "Parámetros inválidos" }, { status: 400 });
      }
      const supabase = createServiceClient();
      const reviewer = await resolveReviewerName(supabase, reviewedBy);

      // Asegurar registro en sek_app_settings si venía solo auto-detectado
      const existingAll = await getOvertimeRequests();
      if (!existingAll.some((r) => r.id === id) && agentEmail && date) {
        await requestOvertime({
          agentEmail,
          agentName: agentName || agentEmail,
          date,
          overtimeMinutes: Number(overtimeMinutes) || 0,
          totalActiveMinutes: Number(totalActiveMinutes) || 0,
        });
      }

      let compensatedMinutes = 0;
      let compensatedDates: Array<{ date: string; minutes: number }> = [];
      let appliedToSummary: string | null = null;

      if (status === "compensated" && agentEmail) {
        try {
          const fallbackRange = getTwoQuincenasRangeCR();
          const evalStart = typeof startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : fallbackRange.startDate;
          const evalEnd = typeof endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : fallbackRange.endDate;
          const normEm = String(agentEmail).toLowerCase().trim();
          const [globalSchedule, appMappings, recentLogs, storedReqs, hrLeaves] = await Promise.all([
            getWorkSchedule(),
            getAppMappings(),
            getActivityTimeline(normEm, evalStart, evalEnd, false),
            getOvertimeRequests(undefined, normEm),
            getHrLeavesForAgent({ agentEmail: normEm, agentName: agentName || null }),
          ]);
          const dayLogsMap = new Map<string, any[]>();
          for (const l of recentLogs || []) {
            if (!l.created_at) continue;
            const dStr = isoToCRDateStr(l.created_at);
            const arr = dayLogsMap.get(dStr) || [];
            arr.push(l);
            dayLogsMap.set(dStr, arr);
          }
          const overtimeByDate = new Map<string, OvertimeRequest>();
          for (const reqItem of storedReqs) {
            if (reqItem.date) overtimeByDate.set(reqItem.date, reqItem);
          }
          const targetInList = overtimeByDate.get(String(date || ""));
          if (targetInList) {
            overtimeByDate.set(targetInList.date, {
              ...targetInList,
              status: "compensated",
              ...(offScheduleType ? { off_schedule_type: offScheduleType } : {}),
              ...(Number(equivalentMinutes) > 0 ? { equivalent_minutes: Number(equivalentMinutes) } : {}),
            });
          }
          const agentSched = resolveAgentScheduleConfig(globalSchedule, normEm);
          const evalRes = evaluateAgentAttendancePeriod({
            agentEmail: normEm,
            schedule: agentSched,
            startDate: evalStart,
            endDate: evalEnd,
            todayCR: getTodayCostaRica(),
            nowMs: Date.now(),
            dayLogsMap,
            overtimeByDate,
            appMappings,
            hrLeaves,
          });
          const matchedRec = evalRes.records.find((r) => r.overtimeRequestId === id || r.date === date);
          if (matchedRec && Array.isArray(matchedRec.overtimeAppliedTo) && matchedRec.overtimeAppliedTo.length > 0) {
            compensatedDates = matchedRec.overtimeAppliedTo.map((d) => ({ date: d.date, minutes: d.minutes }));
            compensatedMinutes = compensatedDates.reduce((acc, d) => acc + d.minutes, 0);
            appliedToSummary = matchedRec.overtimeAppliedTo
              .map((d) => `${d.dateFormatted} (-${d.minutes}m)`)
              .join(", ");
          }
        } catch (evalErr) {
          console.warn("[overtime POST] could not precompute allocation:", evalErr);
        }
      }

      const updated = await updateOvertimeStatus(id, status, reviewer, notes, {
        manualTask: manualTask !== undefined ? (manualTask ? String(manualTask).trim() : null) : undefined,
        offScheduleType: offScheduleType ?? undefined,
        equivalentMinutes: Number(equivalentMinutes) > 0 ? Number(equivalentMinutes) : undefined,
        compensatedMinutes,
        compensatedDates,
        appliedTo: appliedToSummary,
      });
      if (!updated) {
        return NextResponse.json({ error: "Solicitud no encontrada" }, { status: 404 });
      }
      return NextResponse.json({ success: true, request: updated });
    }

    return NextResponse.json({ error: "Acción no soportada" }, { status: 400 });
  } catch (err: any) {
    console.error("[api/activity/overtime] POST error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
