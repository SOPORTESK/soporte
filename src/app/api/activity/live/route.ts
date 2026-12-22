import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { computeUnifiedActivityMetrics } from "@/lib/activity-engine";
import { getAppMappings, getWorkSchedule, getTodayCostaRica } from "@/lib/activity-db";
import { getAgentsCacheVersion } from "@/lib/agent-cache";

export const dynamic = "force-dynamic";
export const revalidate = 0;

let liveCache: { data: any; expires: number } | null = null;
const LIVE_CACHE_TTL_MS = 120000;
const AGENTS_CACHE_TTL_MS = 5 * 60_000;
let cachedAgentsVersion = -1;

let dayIncrementalState: {
  todayStr: string;
  logsByAgent: Map<string, any[]>;
  lastCursor: string;
  agents: any[];
  agentsFetchedAt: number;
} | null = null;

export async function GET(_req: NextRequest) {
  try {
    const currentAgentsVersion = getAgentsCacheVersion();
    if (currentAgentsVersion !== cachedAgentsVersion) {
      liveCache = null;
      dayIncrementalState = null;
      cachedAgentsVersion = currentAgentsVersion;
    }

    const now = new Date();
    const nowMs = now.getTime();
    if (liveCache && nowMs < liveCache.expires) {
      const res = NextResponse.json(liveCache.data);
      res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.headers.set("X-Cache", "HIT");
      return res;
    }

    const supabase = createServiceClient();
    const todayStr = getTodayCostaRica();
    const startOfToday = `${todayStr}T00:00:00-06:00`;

    // 1. Obtener agentes (cacheado 5 min en servidor persistente)
    let agents: any[];
    if (dayIncrementalState && nowMs - dayIncrementalState.agentsFetchedAt < AGENTS_CACHE_TTL_MS) {
      agents = dayIncrementalState.agents;
    } else {
      const { data: fetchedAgents, error: agentErr } = await supabase
        .from("sek_agent_config")
        .select("email, nombre, apellido, rol, avatar_url, modo_no_atendido, status, last_seen_at")
        .not("email", "ilike", "%system_prompt%")
        .not("email", "ilike", "%whatsapp_agent%")
        .not("email", "ilike", "%technician_assistant%")
        .not("rol", "in", '("bot","sistema")')
        .order("nombre", { ascending: true });

      if (agentErr) throw agentErr;
      agents = fetchedAgents || [];
      if (dayIncrementalState) {
        dayIncrementalState.agents = agents;
        dayIncrementalState.agentsFetchedAt = nowMs;
      }
    }

    // 2. Cargar eventos de hoy de forma incremental (en vez de re-descargar 300 filas x agente cada 2 min)
    const [appMappings, globalSchedule] = await Promise.all([
      getAppMappings(),
      getWorkSchedule(),
    ]);

    if (!dayIncrementalState || dayIncrementalState.todayStr !== todayStr) {
      const agentLogsResults = await Promise.all(
        agents.map(async (ag) => {
          const { data, error } = await supabase
            .from("activity_log")
            .select("id, agent_email, agent_name, action, category, case_id, metadata, duration_ms, created_at")
            .ilike("agent_email", ag.email)
            .gte("created_at", startOfToday)
            .order("created_at", { ascending: false })
            .limit(300);
          if (error) console.error(`[live] error loading logs for ${ag.email}:`, error);
          return { email: ag.email.toLowerCase(), logs: data || [] };
        })
      );

      const logsByAgent = new Map<string, any[]>();
      let maxCursor = startOfToday;
      for (const item of agentLogsResults) {
        logsByAgent.set(item.email, item.logs);
        const newest = item.logs[0]?.created_at;
        if (newest && String(newest) > maxCursor) {
          maxCursor = String(newest);
        }
      }

      dayIncrementalState = {
        todayStr,
        logsByAgent,
        lastCursor: maxCursor,
        agents,
        agentsFetchedAt: nowMs,
      };
    } else {
      // Solo traer filas nuevas posteriores al último cursor (1 sola consulta diminuta para todos los agentes)
      const { data: deltaLogs, error: deltaErr } = await supabase
        .from("activity_log")
        .select("id, agent_email, agent_name, action, category, case_id, metadata, duration_ms, created_at")
        .gt("created_at", dayIncrementalState.lastCursor)
        .order("created_at", { ascending: true })
        .limit(500);

      if (deltaErr) {
        console.error("[live] incremental delta error:", deltaErr);
      } else if (Array.isArray(deltaLogs) && deltaLogs.length > 0) {
        for (const row of deltaLogs) {
          const email = String(row?.agent_email || "").trim().toLowerCase();
          if (!email) continue;
          const existing = dayIncrementalState.logsByAgent.get(email) || [];
          const rowId = row?.id;
          const alreadyExists = rowId !== undefined && rowId !== null
            ? existing.some((e) => e?.id === rowId)
            : existing.some((e) => e?.created_at === row?.created_at && e?.action === row?.action);
          if (!alreadyExists) {
            const next = [row, ...existing].slice(0, 300);
            dayIncrementalState.logsByAgent.set(email, next);
          }
          if (row?.created_at && String(row.created_at) > dayIncrementalState.lastCursor) {
            dayIncrementalState.lastCursor = String(row.created_at);
          }
        }
      }
    }

    const logsByAgent = dayIncrementalState.logsByAgent;

    // 3. Mapear estado en vivo por agente
    const liveAgents = (agents || []).map((ag) => {
      const email = ag.email.toLowerCase();
      const agLogs = logsByAgent.get(email) || [];
      const latestLog = agLogs[0] || null;

      const todayLogs = agLogs;
      const customSched = globalSchedule.agentSchedules?.[email];
      const useCustom = Boolean(customSched?.custom);

      const computed = computeUnifiedActivityMetrics(todayLogs as any[], {
        toleranceMinutes: globalSchedule.toleranceMinutes || 15,
        targetDailyHours: (useCustom ? customSched?.targetDailyHours : globalSchedule.targetDailyHours) || 10,
        scheduleStart: (useCustom ? customSched?.scheduleStart : globalSchedule.scheduleStart) || "08:00",
        scheduleEnd: (useCustom ? customSched?.scheduleEnd : globalSchedule.scheduleEnd) || "17:00",
        useMixedSchedule: useCustom ? customSched?.useMixedSchedule : globalSchedule.useMixedSchedule,
        daySchedules: useCustom ? customSched?.daySchedules : globalSchedule.daySchedules,
        appMappings,
      });
      const activeMs = computed.masterBuckets.Productivo.durationMs;
      const idleMs = computed.masterBuckets.Inactivo.durationMs;
      const productivityScore = computed.productivityScore;

      // Calcular estado online/away/offline combinando último log y heartbeat de presencia
      let status: "active" | "away" | "idle" | "offline" = "offline";
      let currentApp = "Sin actividad reciente";
      let secondsAgo = 999999;

      const lastSeenMs = ag.last_seen_at ? new Date(ag.last_seen_at).getTime() : 0;
      const lastSeenSec = lastSeenMs > 0 ? Math.max(0, Math.floor((now.getTime() - lastSeenMs) / 1000)) : 999999;

      if (latestLog && latestLog.created_at) {
        const logTime = new Date(latestLog.created_at).getTime();
        secondsAgo = Math.max(0, Math.floor((now.getTime() - logTime) / 1000));

        // Determinar app actual desde metadatos o acción
        const meta = (latestLog.metadata || {}) as Record<string, any>;
        currentApp = meta.app_name || meta.label || meta.page || latestLog.action || "Plataforma Sekunet";

        if (latestLog.category === "Inactividad" || secondsAgo > 900) {
          status = "offline";
        } else if (secondsAgo <= 390) {
          status = "active";
        } else {
          status = "away";
        }
      }

      if (status === "offline" && ag.status && ag.status !== "offline" && lastSeenSec <= 900) {
        status = ag.status === "away" ? "away" : "active";
        secondsAgo = Math.min(secondsAgo, lastSeenSec);
        if (currentApp === "Sin actividad reciente") {
          currentApp = "Plataforma Sekunet";
        }
      }

      const fullName = [ag.nombre, ag.apellido].filter(Boolean).join(" ") || ag.email;

      return {
        email: ag.email,
        name: fullName,
        role: ag.rol,
        avatar_url: ag.avatar_url,
        status,
        currentApp,
        secondsAgo,
        lastSeen: latestLog?.created_at || null,
        activeMinutes: Math.round(activeMs / 60000),
        breakMinutes: Math.round((computed.masterBuckets.Descanso?.durationMs || 0) / 60000),
        sanitaryMinutes: Math.round((computed.masterBuckets["Pausa Sanitaria"]?.durationMs || 0) / 60000),
        workdayMinutes: Math.round((computed.totalWorkdayMs || (activeMs + (computed.masterBuckets.Descanso?.durationMs || 0) + (computed.masterBuckets["Pausa Sanitaria"]?.durationMs || 0))) / 60000),
        idleMinutes: Math.round(idleMs / 60000),
        productivityScore,
        todayEventsCount: todayLogs.length,
        hasDesktopApp: todayLogs.some((l) => {
          const m = (l.metadata || {}) as Record<string, any>;
          return m.source === "desktop" || !!m.app_name;
        }),
      };
    });

    const responsePayload = {
      ok: true,
      timestamp: now.toISOString(),
      agents: liveAgents,
    };

    liveCache = {
      data: responsePayload,
      expires: now.getTime() + LIVE_CACHE_TTL_MS,
    };

    const res = NextResponse.json(responsePayload);
    res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.headers.set("X-Cache", "MISS");
    return res;
  } catch (err: any) {
    console.error("[api/activity/live] Error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}