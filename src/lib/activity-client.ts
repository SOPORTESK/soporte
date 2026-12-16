import { normalizeAgentEmail, readScopedManualTask } from "@/lib/manual-task-storage";

interface LogActivityParams {
  agent_email: string;
  agent_name: string;
  action: string;
  category: string;
  case_id?: string | null;
  metadata?: Record<string, any> | null;
  duration_ms?: number | null;
  created_at?: string;
}

const PENDING_MANUAL_QUEUE_KEY = "sekunet_pending_manual_logs";
let _flushTimer: ReturnType<typeof setInterval> | null = null;
let _flushingPending = false;
let _listenersAttached = false;

function readPendingQueue(): LogActivityParams[] {
  try {
    const raw = localStorage.getItem(PENDING_MANUAL_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingQueue(queue: LogActivityParams[]) {
  try {
    if (queue.length === 0) {
      localStorage.removeItem(PENDING_MANUAL_QUEUE_KEY);
      if (_flushTimer) {
        clearInterval(_flushTimer);
        _flushTimer = null;
      }
    } else {
      localStorage.setItem(PENDING_MANUAL_QUEUE_KEY, JSON.stringify(queue.slice(-50)));
    }
  } catch {}
}

function ensurePendingFlushHooks() {
  if (typeof window === "undefined") return;
  if (!_flushTimer) {
    _flushTimer = setInterval(() => {
      flushPendingManualLogs().catch(() => {});
    }, 15000);
  }
  if (!_listenersAttached) {
    _listenersAttached = true;
    window.addEventListener("online", () => {
      flushPendingManualLogs().catch(() => {});
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        flushPendingManualLogs().catch(() => {});
      }
    });
  }
}

export async function flushPendingManualLogs(agentEmail?: string): Promise<void> {
  if (typeof window === "undefined" || _flushingPending) return;
  const queue = readPendingQueue();
  if (queue.length === 0) return;

  const targetEmail = normalizeAgentEmail(agentEmail);
  _flushingPending = true;
  try {
    const remaining: LogActivityParams[] = [];
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      if (targetEmail && normalizeAgentEmail(item.agent_email) !== targetEmail) {
        remaining.push(item);
        continue;
      }
      try {
        const res = await fetch("/api/activity/log", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(item),
          keepalive: true,
        });
        if (!res.ok) {
          // Descartar solo errores permanentes 4xx (excepto 408/429) para no bloquear toda la cola detrás de un registro inválido
          const isTransient = res.status >= 500 || res.status === 408 || res.status === 429;
          if (isTransient) {
            remaining.push(...queue.slice(i));
            break;
          }
        }
      } catch {
        remaining.push(...queue.slice(i));
        break;
      }
    }
    writePendingQueue(remaining);
    if (remaining.length > 0) {
      ensurePendingFlushHooks();
    }
  } finally {
    _flushingPending = false;
  }
}

function enqueuePendingManualLog(entry: LogActivityParams) {
  const queue = readPendingQueue();
  queue.push(entry);
  writePendingQueue(queue);
  ensurePendingFlushHooks();
}

export function logActivity(params: LogActivityParams): void {
  if (typeof window === "undefined") return;
  try {
    const act = (params.action || "").toLowerCase();
    const cat = (params.category || "").toLowerCase();
    const meta = params.metadata || {};
    const isManualAction = Boolean(
      meta.manual ||
      meta.task ||
      meta.justification ||
      act.startsWith("inició:") ||
      act.startsWith("inicio:") ||
      act.startsWith("terminó:") ||
      act.startsWith("termino:") ||
      act.startsWith("justificación:") ||
      act.startsWith("justificacion:") ||
      cat === "labores manuales" ||
      cat === "capacitación" ||
      cat === "capacitacion" ||
      cat === "tiempo de descanso" ||
      cat === "pausa personal" ||
      cat === "reunión interna" ||
      cat === "reunion interna" ||
      cat === "atención presencial" ||
      cat === "atencion presencial" ||
      cat === "mantenimiento" ||
      cat === "inventario"
    );

    // Si hay una labor manual activa para ESTE agente, SE PAUSAN TODOS LOS DEMÁS LOGS
    if (!isManualAction) {
      if (readScopedManualTask(params.agent_email, 12 * 60 * 60 * 1000)) {
        // Labor manual activa: no emitir logs de navegación, casos ni inactividad
        return;
      }
    }

    // Sincronizar estado de labor manual al tracker nativo de Electron al instante
    if (isManualAction) {
      try {
        const eApi = (window as any).electronAPI;
        if (typeof eApi?.setManualTask === "function") {
          if (act.startsWith("inició:") || act.startsWith("inicio:")) {
            eApi.setManualTask(true, String(meta.task || params.action || ""), Date.now());
          } else if (act.startsWith("terminó:") || act.startsWith("termino:")) {
            eApi.setManualTask(false, String(meta.task || ""), Date.now());
          }
        }
      } catch {}
    }

    const enrichedParams: LogActivityParams = isManualAction
      ? { ...params, created_at: params.created_at || new Date().toISOString() }
      : params;
    const payload = JSON.stringify(enrichedParams);

    // Para acciones manuales críticas (iniciar o terminar descansos y tareas), usar fetch directo con respaldo offline persistente
    if (isManualAction) {
      flushPendingManualLogs(params.agent_email).catch(() => {});
      fetch("/api/activity/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      })
        .then((res) => {
          if (!res.ok) enqueuePendingManualLog(enrichedParams);
        })
        .catch(() => {
          enqueuePendingManualLog(enrichedParams);
        });
    } else if (typeof navigator !== "undefined" && navigator.sendBeacon) {
      const blob = new Blob([payload], { type: "application/json" });
      navigator.sendBeacon("/api/activity/log", blob);
    } else {
      fetch("/api/activity/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    }
  } catch (e) {
    // Silencioso para no degradar el rendimiento de la UI
  }
}
