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
import { computeUnifiedActivityMetrics } from "@/lib/activity-engine";
import {
  resolveAgentScheduleConfig,
  resolveEffectiveShift,
  computeOffScheduleOvertime,
  isoToCRDateStr,
  markScheduleMutated,
} from "@/lib/schedule-engine";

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

    const mergedMap = new Map<string, OvertimeRequest>();
    for (const reqItem of storedRequests) {
      // Filtrar si el usuario ya fue eliminado de sek_agent_config
      const normEmail = (reqItem.agent_email || "").toLowerCase();
      if (agentNameMap.size > 0 && !agentNameMap.has(normEmail)) continue;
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

    if (recentLogs && recentLogs.length > 0) {
      // Agrupar por email y fecha CR
      const grouped = new Map<string, any[]>();
      for (const l of recentLogs) {
        if (!l.created_at || !l.agent_email) continue;
        const em = l.agent_email.toLowerCase().trim();
        if (agentNameMap.size > 0 && !agentNameMap.has(em)) continue;
        const dStr = isoToCRDateStr(l.created_at);
        const key = `${em}|${dStr}`;
        const arr = grouped.get(key) || [];
        arr.push(l);
        grouped.set(key, arr);
      }

      for (const [key, dayLogs] of Array.from(grouped.entries())) {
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
        const { overtimeMinutes } = computeOffScheduleOvertime(dayLogs, shift, productiveMs);
        const totalActiveMinutes = Math.round(productiveMs / 60000);

        if (overtimeMinutes >= 5) {
          const existing = mergedMap.get(otId);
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
              notes: shift.isWorkDay
                ? `Detectado automáticamente fuera de turno (${shift.scheduledStart} - ${shift.scheduledEnd})`
                : shift.isHoliday
                ? `Trabajo activo en feriado (${shift.holidayName || "Feriado"})`
                : "Trabajo activo en día libre",
            });
          } else if (existing.status === "pending" && overtimeMinutes > existing.overtime_minutes) {
            mergedMap.set(otId, {
              ...existing,
              overtime_minutes: overtimeMinutes,
              total_active_minutes: Math.max(existing.total_active_minutes || 0, totalActiveMinutes),
            });
          }
        }
      }
    }

    const finalRequests = Array.from(mergedMap.values()).sort((a, b) =>
      (b.date || "").localeCompare(a.date || "")
    );

    const payload = {
      success: true,
      requests: finalRequests,
      agents: agentsList,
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
      const { id, status, reviewedBy, notes, agentEmail, agentName, date, overtimeMinutes, totalActiveMinutes } = body;
      if (!id || !status || !["approved", "rejected"].includes(status)) {
        return NextResponse.json({ error: "Parámetros inválidos" }, { status: 400 });
      }
      let updated = await updateOvertimeStatus(id, status, reviewedBy || "Administración", notes);
      // Si era una hora extra auto-detectada que aún no estaba persistida en sek_app_settings, crearla primero y aprobarla/rechazarla
      if (!updated && agentEmail && date) {
        await requestOvertime({
          agentEmail,
          agentName: agentName || agentEmail,
          date,
          overtimeMinutes: Number(overtimeMinutes) || 0,
          totalActiveMinutes: Number(totalActiveMinutes) || 0,
        });
        updated = await updateOvertimeStatus(id, status, reviewedBy || "Administración", notes);
      }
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
