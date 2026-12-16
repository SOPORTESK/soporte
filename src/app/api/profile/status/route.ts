import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { broadcastAgentEvent } from "@/lib/realtime-broadcast";
import { publishOracleEvent } from "@/lib/oracle-realtime";

export const dynamic = "force-dynamic";

const lastStatusWriteByEmail = new Map<string, { status: string; taskLabel: string | null; ts: number }>();
const STATUS_HEARTBEAT_MIN_MS = 150 * 1000; // 2.5 min si el estado no cambió
const MANUAL_TASKS_DB_SYNC_MS = 15 * 1000;
const FRESH_POST_GRACE_MS = 15 * 1000;
const MAX_TASK_AGE_MS = 8 * 60 * 60 * 1000;

function getActiveManualTasksMap(): Map<string, string> {
  const g = globalThis as Record<string, any>;
  if (!g.__sekAgentManualTasks) g.__sekAgentManualTasks = new Map<string, string>();
  return g.__sekAgentManualTasks as Map<string, string>;
}

function getManualTaskUpdateTimesMap(): Map<string, number> {
  const g = globalThis as Record<string, any>;
  if (!g.__sekAgentManualTaskTs) g.__sekAgentManualTaskTs = new Map<string, number>();
  return g.__sekAgentManualTaskTs as Map<string, number>;
}

function extractManualTaskLabel(row: { action?: string | null; metadata?: any }): string | null {
  const raw = row?.metadata?.task || row?.metadata?.label || String(row?.action || "").replace(/^inici[oó]:\s*/i, "");
  const clean = String(raw || "").trim().slice(0, 80);
  return clean || null;
}

async function syncActiveManualTasksFromDb(): Promise<void> {
  const g = globalThis as Record<string, any>;
  const now = Date.now();
  if (typeof g.__sekAgentManualTasksSyncedAt === "number" && now - g.__sekAgentManualTasksSyncedAt < MANUAL_TASKS_DB_SYNC_MS) {
    return;
  }
  g.__sekAgentManualTasksSyncedAt = now;

  try {
    const svc = createServiceClient();
    const todayCR = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
    const startOfTodayIso = `${todayCR}T00:00:00-06:00`;

    const [{ data: agents }, { data: logs }] = await Promise.all([
      svc.from("sek_agent_config").select("email, status").not("rol", "in", "(bot,sistema)"),
      svc
        .from("activity_log")
        .select("agent_email, action, metadata, created_at")
        .gte("created_at", startOfTodayIso)
        .or("action.ilike.Inició:*,action.ilike.Inicio:*,action.ilike.Terminó:*,action.ilike.Termino:*")
        .order("created_at", { ascending: false })
        .limit(120),
    ]);

    const busyEmails = new Set<string>();
    for (const a of agents || []) {
      if (a?.email && a?.status === "busy") {
        busyEmails.add(String(a.email).trim().toLowerCase());
      }
    }

    const latestByEmail = new Map<string, { isStart: boolean; label: string | null; createdAtMs: number }>();
    for (const row of logs || []) {
      const em = String(row?.agent_email || "").trim().toLowerCase();
      if (!em || latestByEmail.has(em)) continue;
      const act = String(row?.action || "").toLowerCase();
      const isManual = Boolean(row?.metadata?.manual || row?.metadata?.task || act.startsWith("inici") || act.startsWith("termin"));
      if (!isManual) continue;
      const isStart = act.startsWith("inició:") || act.startsWith("inicio:");
      const isEnd = act.startsWith("terminó:") || act.startsWith("termino:");
      if (!isStart && !isEnd) continue;
      latestByEmail.set(em, {
        isStart,
        label: isStart ? extractManualTaskLabel(row) : null,
        createdAtMs: row?.created_at ? new Date(row.created_at).getTime() : 0,
      });
    }

    const tasksMap = getActiveManualTasksMap();
    const updateTimes = getManualTaskUpdateTimesMap();
    const candidateEmails = new Set<string>([
      ...Array.from(tasksMap.keys()),
      ...Array.from(latestByEmail.keys()),
    ]);

    candidateEmails.forEach((em) => {
      const lastPostTs = updateTimes.get(em) || 0;
      if (now - lastPostTs < FRESH_POST_GRACE_MS) return;

      if (!busyEmails.has(em)) {
        tasksMap.delete(em);
        return;
      }

      const latest = latestByEmail.get(em);
      if (!latest) return;
      if (latest.isStart && latest.label && now - latest.createdAtMs < MAX_TASK_AGE_MS) {
        tasksMap.set(em, latest.label);
      } else {
        tasksMap.delete(em);
      }
    });
  } catch {}
}

export async function GET() {
  await syncActiveManualTasksFromDb();
  const tasks: Record<string, string> = {};
  getActiveManualTasksMap().forEach((val, key) => {
    if (val) tasks[key] = val;
  });
  return NextResponse.json({ ok: true, tasks });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const { status } = body;
    const valid = ["online", "away", "busy", "offline"];
    if (!valid.includes(status)) return NextResponse.json({ error: "Estado inválido" }, { status: 400 });

    let authEmail: string | null = null;

    // Extraer email autenticado desde cookie JWT primero para evitar suplantación cruzada entre cuentas
    try {
      const allCookies = req.cookies.getAll();
      for (const c of allCookies) {
        if (c.name.includes("auth-token") && c.value) {
          try {
            const parsed = JSON.parse(c.value);
            const token = Array.isArray(parsed) ? parsed[0] : (parsed?.access_token || c.value);
            if (typeof token === "string" && token.includes(".")) {
              const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64").toString("utf-8"));
              if (payload?.email) {
                authEmail = payload.email;
                break;
              }
            }
          } catch {}
        }
      }
    } catch {}

    if (!authEmail) {
      try {
        const supabase = createClient();
        const r = await Promise.race([
          supabase.auth.getUser(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
        ]);
        authEmail = (r as any)?.data?.user?.email || null;
      } catch {}
    }

    const email: string | null = authEmail || body.email || null;

    if (!email) {
      return NextResponse.json({ ok: false, reason: "no_auth" }, { status: 200 });
    }

    const normEmail = email.trim().toLowerCase();
    const incomingTaskLabel =
      body.manualTaskLabel !== undefined
        ? (body.manualTaskLabel ? String(body.manualTaskLabel).trim().slice(0, 80) : null)
        : undefined;
    const tasksMap = getActiveManualTasksMap();
    const updateTimes = getManualTaskUpdateTimesMap();
    const nowMs = Date.now();
    if (incomingTaskLabel !== undefined) {
      updateTimes.set(normEmail, nowMs);
      if (incomingTaskLabel && status === "busy") {
        tasksMap.set(normEmail, incomingTaskLabel);
      } else {
        tasksMap.delete(normEmail);
      }
    } else if (status !== "busy") {
      updateTimes.set(normEmail, nowMs);
      tasksMap.delete(normEmail);
    }
    const effectiveTaskLabel = tasksMap.get(normEmail) || null;
    const prev = lastStatusWriteByEmail.get(normEmail);
    if (
      prev &&
      prev.status === status &&
      prev.taskLabel === effectiveTaskLabel &&
      nowMs - prev.ts < STATUS_HEARTBEAT_MIN_MS
    ) {
      return NextResponse.json({ ok: true, cached: true });
    }

    const lastSeenAt = new Date(nowMs).toISOString();
    const svc = createServiceClient();
    await svc
      .from("sek_agent_config")
      .update({ status, last_seen_at: lastSeenAt })
      .ilike("email", normEmail);

    lastStatusWriteByEmail.set(normEmail, { status, taskLabel: effectiveTaskLabel, ts: nowMs });
    publishOracleEvent({
      kind: "agent_status",
      email: normEmail,
      status,
      manualTaskLabel: effectiveTaskLabel,
      ts: nowMs,
    });
    await broadcastAgentEvent({
      eventType: "UPDATE",
      email: normEmail,
      status,
      last_seen_at: lastSeenAt,
    });
    return NextResponse.json({ ok: true, manualTaskLabel: effectiveTaskLabel });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message }, { status: 200 });
  }
}
