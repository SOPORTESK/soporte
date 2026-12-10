"use client";

import type { OracleRealtimeEvent } from "./oracle-realtime";

type ClientListener = (event: OracleRealtimeEvent) => void;

const listeners = new Set<ClientListener>();
let eventSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempt = 0;
const typingEmitTimestamps = new Map<string, number>();

function cleanupSource() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (eventSource) {
    try {
      eventSource.close();
    } catch {}
    eventSource = null;
  }
}

function scheduleReconnect() {
  if (listeners.size === 0 || reconnectTimer) return;
  const delay = Math.min(1000 * Math.pow(2, reconnectAttempt), 15000);
  reconnectAttempt++;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    ensureConnected();
  }, delay);
}

function ensureConnected() {
  if (typeof window === "undefined") return;
  if (listeners.size === 0) return;
  if (eventSource && eventSource.readyState !== EventSource.CLOSED) return;

  cleanupSource();
  try {
    const es = new EventSource("/api/realtime/stream");
    eventSource = es;

    es.onopen = () => {
      reconnectAttempt = 0;
    };

    es.onmessage = (msg) => {
      if (!msg.data) return;
      try {
        const parsed = JSON.parse(msg.data) as OracleRealtimeEvent;
        if (!parsed || typeof parsed !== "object" || !parsed.kind) return;
        for (const fn of Array.from(listeners)) {
          try {
            fn(parsed);
          } catch {}
        }
      } catch {}
    };

    es.onerror = () => {
      try {
        es.close();
      } catch {}
      if (eventSource === es) eventSource = null;
      scheduleReconnect();
    };
  } catch {
    scheduleReconnect();
  }
}

/** Suscribe un componente cliente al stream SSE nativo de Oracle. */
export function subscribeOracleRealtime(listener: ClientListener): () => void {
  listeners.add(listener);
  ensureConnected();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      cleanupSource();
    }
  };
}

export type EmitOracleTypingPayload =
  | {
      kind?: "typing";
      caseId?: string;
      phone?: string;
      lid?: string;
      role?: "cliente" | "agente";
      state: "composing" | "recording" | "available" | "paused" | "unavailable" | string;
    }
  | {
      kind: "internal_typing";
      channelId: string;
      senderEmail: string;
      senderName: string;
      typing: boolean;
    }
  | {
      kind: "internal_nudge";
      channelId: string;
      senderEmail: string;
      senderName: string;
    };

/** Envía presencia de escritura o zumbido al bus SSE de Oracle sin usar egresos de Supabase. */
export function emitOracleTyping(payload: EmitOracleTypingPayload, throttleMs = 1500): void {
  if (typeof window === "undefined") return;

  const isStop =
    payload.kind === "internal_nudge"
      ? true
      : payload.kind === "internal_typing"
      ? !payload.typing
      : payload.state !== "composing" && payload.state !== "recording";

  const key =
    payload.kind === "internal_nudge"
      ? `nudge:${payload.channelId}:${payload.senderEmail}`
      : payload.kind === "internal_typing"
      ? `internal:${payload.channelId}:${payload.senderEmail}`
      : `case:${payload.caseId || payload.phone || "global"}:${payload.role || "agente"}`;

  const now = Date.now();
  const prevAt = typingEmitTimestamps.get(key) || 0;
  if (!isStop && now - prevAt < throttleMs) return;
  typingEmitTimestamps.set(key, now);

  fetch("/api/realtime/typing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}
