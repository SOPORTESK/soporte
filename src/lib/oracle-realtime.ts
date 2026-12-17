export type OracleTypingEvent = {
  kind: "typing";
  phone?: string;
  lid?: string;
  caseId?: string;
  state: "composing" | "recording" | "available" | "paused" | "unavailable" | string;
  role?: "cliente" | "agente";
  ts: number;
  seq?: number;
};

export type OracleInternalTypingEvent = {
  kind: "internal_typing";
  channelId: string;
  senderEmail: string;
  senderName: string;
  typing: boolean;
  ts: number;
  seq?: number;
};

export type OracleInternalMessageEvent = {
  kind: "internal_message";
  message: Record<string, any>;
  ts: number;
  seq?: number;
};

export type OracleInternalNudgeEvent = {
  kind: "internal_nudge";
  channelId: string;
  senderEmail: string;
  senderName: string;
  ts: number;
  seq?: number;
};

export type OracleCaseReceiptEvent = {
  kind: "case_receipt";
  caseId: string;
  readMessageId?: string;
  readUpToTime?: string;
  readAt?: string;
  playedMessageId?: string;
  playedAt?: string;
  ts: number;
  seq?: number;
};

export type OracleAgentStatusEvent = {
  kind: "agent_status";
  email: string;
  status: string;
  manualTaskLabel?: string | null;
  ts: number;
  seq?: number;
};

export type OracleRealtimeEvent =
  | OracleTypingEvent
  | OracleInternalTypingEvent
  | OracleInternalMessageEvent
  | OracleInternalNudgeEvent
  | OracleCaseReceiptEvent
  | OracleAgentStatusEvent;

type OracleRealtimeListener = (event: OracleRealtimeEvent) => void;

type OracleRealtimeState = {
  bootId: string;
  nextSeq: number;
  history: OracleRealtimeEvent[];
  listeners: Set<OracleRealtimeListener>;
};

const GLOBAL_KEY = "__sekOracleRealtimeState";
const HISTORY_TTL_MS = 120_000;
const HISTORY_MAX_LEN = 80;

function createBootId(): string {
  return `boot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function getState(): OracleRealtimeState {
  const g = globalThis as Record<string, any>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = {
      bootId: createBootId(),
      nextSeq: 1,
      history: [],
      listeners: new Set<OracleRealtimeListener>(),
    } satisfies OracleRealtimeState;
  } else {
    const st = g[GLOBAL_KEY] as OracleRealtimeState;
    if (!st.bootId) st.bootId = createBootId();
    if (typeof st.nextSeq !== "number") st.nextSeq = 1;
    if (!Array.isArray(st.history)) st.history = [];
  }
  return g[GLOBAL_KEY] as OracleRealtimeState;
}

export function getOracleBootId(): string {
  return getState().bootId;
}

const WS_TICKETS_KEY = "__sekOracleWsTickets";

type WsTicketEntry = {
  email: string;
  expiresAt: number;
};

/** Emite un ticket efímero de un solo uso para autenticar WebSockets directos en server.js. */
export function issueOracleWsTicket(email: string, ttlMs = 60_000): string {
  const g = globalThis as Record<string, any>;
  if (!g[WS_TICKETS_KEY]) {
    g[WS_TICKETS_KEY] = new Map<string, WsTicketEntry>();
  }
  const map = g[WS_TICKETS_KEY] as Map<string, WsTicketEntry>;
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (!v || v.expiresAt < now) map.delete(k);
  }
  const ticket =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `${crypto.randomUUID().replace(/-/g, "")}${Math.random().toString(36).slice(2, 10)}`
      : `${now.toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  map.set(ticket, {
    email: email.trim().toLowerCase(),
    expiresAt: now + ttlMs,
  });
  return ticket;
}

function pruneHistory(state: OracleRealtimeState, now = Date.now()) {
  const cutoff = now - HISTORY_TTL_MS;
  while (state.history.length > 0 && state.history[0].ts < cutoff) {
    state.history.shift();
  }
  if (state.history.length > HISTORY_MAX_LEN) {
    state.history.splice(0, state.history.length - HISTORY_MAX_LEN);
  }
}

/** Suscribe un flujo SSE del servidor Oracle al bus en memoria. */
export function subscribeOracleRealtime(listener: OracleRealtimeListener): () => void {
  const state = getState();
  state.listeners.add(listener);
  return () => {
    state.listeners.delete(listener);
  };
}

/** Emite un evento efímero en tiempo real directo a los clientes conectados vía Oracle SSE. */
export function publishOracleEvent(event: OracleRealtimeEvent): number {
  const state = getState();
  const seq = state.nextSeq++;
  const stamped: OracleRealtimeEvent = { ...event, seq };
  pruneHistory(state);
  state.history.push(stamped);
  if (state.history.length > HISTORY_MAX_LEN) {
    state.history.splice(0, state.history.length - HISTORY_MAX_LEN);
  }

  if (state.listeners.size === 0) return 0;
  let delivered = 0;
  for (const listener of Array.from(state.listeners)) {
    try {
      listener(stamped);
      delivered++;
    } catch {
      state.listeners.delete(listener);
    }
  }
  return delivered;
}

/** Devuelve eventos recientes en RAM posteriores a sinceSeq/sinceTs para reconexión SSE o polling sin egresos Supabase. */
export function getOracleEventsSince(
  sinceSeq = 0,
  sinceTs = 0,
  clientBootId?: string
): { events: OracleRealtimeEvent[]; latestSeq: number; bootId: string; serverTs: number } {
  const state = getState();
  const now = Date.now();
  pruneHistory(state, now);
  const latestSeq = state.nextSeq - 1;

  // Si el servidor se reinició/recargó con un nuevo bootId, devolver historial reciente sin comparar secuencias viejas
  if (clientBootId && clientBootId !== state.bootId) {
    const cutoffTs = now - 30_000;
    return {
      events: state.history.filter((e) => e.ts >= cutoffTs),
      latestSeq,
      bootId: state.bootId,
      serverTs: now,
    };
  }

  if (sinceSeq > 0) {
    if (sinceSeq > latestSeq) {
      const cutoffTs = sinceTs > 0 ? sinceTs : now - 15_000;
      return {
        events: state.history.filter((e) => e.ts > cutoffTs),
        latestSeq,
        bootId: state.bootId,
        serverTs: now,
      };
    }
    return {
      events: state.history.filter((e) => (e.seq || 0) > sinceSeq),
      latestSeq,
      bootId: state.bootId,
      serverTs: now,
    };
  }

  if (sinceTs > 0) {
    return {
      events: state.history.filter((e) => e.ts > sinceTs),
      latestSeq,
      bootId: state.bootId,
      serverTs: now,
    };
  }

  return { events: [], latestSeq, bootId: state.bootId, serverTs: now };
}
