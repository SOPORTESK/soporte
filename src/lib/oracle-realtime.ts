export type OracleTypingEvent = {
  kind: "typing";
  phone?: string;
  lid?: string;
  caseId?: string;
  state: "composing" | "recording" | "available" | "paused" | "unavailable" | string;
  role?: "cliente" | "agente";
  ts: number;
};

export type OracleInternalTypingEvent = {
  kind: "internal_typing";
  channelId: string;
  senderEmail: string;
  senderName: string;
  typing: boolean;
  ts: number;
};

export type OracleInternalMessageEvent = {
  kind: "internal_message";
  message: Record<string, any>;
  ts: number;
};

export type OracleInternalNudgeEvent = {
  kind: "internal_nudge";
  channelId: string;
  senderEmail: string;
  senderName: string;
  ts: number;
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
};

export type OracleAgentStatusEvent = {
  kind: "agent_status";
  email: string;
  status: string;
  manualTaskLabel?: string | null;
  ts: number;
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
  listeners: Set<OracleRealtimeListener>;
};

const GLOBAL_KEY = "__sekOracleRealtimeState";

function getState(): OracleRealtimeState {
  const g = globalThis as Record<string, any>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = {
      listeners: new Set<OracleRealtimeListener>(),
    } satisfies OracleRealtimeState;
  }
  return g[GLOBAL_KEY] as OracleRealtimeState;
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
  if (state.listeners.size === 0) return 0;
  let delivered = 0;
  for (const listener of Array.from(state.listeners)) {
    try {
      listener(event);
      delivered++;
    } catch {
      state.listeners.delete(listener);
    }
  }
  return delivered;
}
