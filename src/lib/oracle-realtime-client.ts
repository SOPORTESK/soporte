"use client";

import type { OracleRealtimeEvent } from "./oracle-realtime";

type ClientListener = (event: OracleRealtimeEvent) => void;

const listeners = new Set<ClientListener>();
let eventSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let localBus: BroadcastChannel | null = null;
let reconnectAttempt = 0;
let lastSeq = 0;
let hasServerSeq = false;
let knownBootId = "";
let lastTs = 0;
let sseHealthy = false;
let pollTickCount = 0;
const typingEmitTimestamps = new Map<string, number>();
const deliveredKeys = new Set<string>();

function syncServerCursor(
  meta: { seq?: number; latestSeq?: number; bootId?: string; ts?: number },
  hasEvents = false,
  allowAdvanceSeq = false
) {
  if (typeof meta?.ts === "number" && meta.ts > lastTs) {
    lastTs = meta.ts;
  }
  const incomingBoot = typeof meta?.bootId === "string" ? meta.bootId : "";
  if (incomingBoot) {
    if (knownBootId && incomingBoot !== knownBootId) {
      knownBootId = incomingBoot;
      lastSeq = 0;
      hasServerSeq = false;
      try {
        window.dispatchEvent(new CustomEvent("sek_server_boot_changed", { detail: { bootId: incomingBoot } }));
      } catch {}
    } else if (!knownBootId) {
      knownBootId = incomingBoot;
    }
  }
  const srvSeq = typeof meta?.seq === "number" ? meta.seq : typeof meta?.latestSeq === "number" ? meta.latestSeq : undefined;
  if (typeof srvSeq === "number") {
    if (!hasServerSeq) {
      lastSeq = srvSeq;
      hasServerSeq = true;
    } else if (allowAdvanceSeq && !hasEvents && srvSeq > lastSeq) {
      lastSeq = srvSeq;
    }
  }
}

function addDeliveredKey(key: string) {
  deliveredKeys.add(key);
  if (deliveredKeys.size > 600) {
    const first = deliveredKeys.values().next().value;
    if (first) deliveredKeys.delete(first);
  }
}

function markDeliveredAndShouldSkip(ev: OracleRealtimeEvent): boolean {
  const keys: string[] = [];
  if (typeof ev.seq === "number" && ev.seq > 0) {
    keys.push(`seq:${ev.seq}`);
  }
  if (ev.kind === "internal_message" && (ev.message as any)?.id) {
    keys.push(`im:${(ev.message as any).id}`);
  } else if (ev.kind === "internal_nudge") {
    const bucket = Math.floor((ev.ts || Date.now()) / 2500);
    keys.push(`nudge:${ev.channelId}:${String(ev.senderEmail || "").toLowerCase()}:${bucket}`);
  }
  if (keys.some((k) => deliveredKeys.has(k))) {
    return true;
  }
  for (const k of keys) addDeliveredKey(k);
  return false;
}

function dispatchIncomingEvent(ev: OracleRealtimeEvent, fromLocalBus = false) {
  if (!ev || typeof ev !== "object" || !ev.kind) return;
  if (typeof ev.seq === "number") {
    if (ev.seq > lastSeq) lastSeq = ev.seq;
    hasServerSeq = true;
  }
  if (typeof ev.ts === "number" && ev.ts > lastTs) lastTs = ev.ts;
  if (markDeliveredAndShouldSkip(ev)) return;

  if (!fromLocalBus && localBus) {
    try {
      localBus.postMessage(ev);
    } catch {}
  }

  for (const fn of Array.from(listeners)) {
    try {
      fn(ev);
    } catch {}
  }
}

function ensureLocalBus() {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  if (localBus) return;
  try {
    localBus = new BroadcastChannel("sek_oracle_realtime_bus");
    localBus.onmessage = (e) => {
      if (e?.data) dispatchIncomingEvent(e.data as OracleRealtimeEvent, true);
    };
  } catch {}
}

/** Propaga un evento en tiempo real inmediatamente a la ventana actual y ventanas hermanas en el mismo navegador/app. */
export function broadcastLocalOracleEvent(ev: OracleRealtimeEvent): void {
  if (typeof window === "undefined") return;
  ensureLocalBus();
  if (localBus) {
    try {
      localBus.postMessage(ev);
    } catch {}
  }
  dispatchIncomingEvent(ev, true);
}

function clearWatchdog() {
  if (watchdogTimer) {
    clearTimeout(watchdogTimer);
    watchdogTimer = null;
  }
}

function resetWatchdog() {
  clearWatchdog();
  if (listeners.size === 0) return;
  watchdogTimer = setTimeout(() => {
    watchdogTimer = null;
    sseHealthy = false;
    if (eventSource) {
      try {
        eventSource.close();
      } catch {}
      eventSource = null;
    }
    scheduleReconnect();
  }, 32000);
}

function cleanupSource() {
  clearWatchdog();
  sseHealthy = false;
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

function stopPollTimer() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function ensurePollTimer() {
  if (typeof window === "undefined" || pollTimer) return;
  pollTimer = setInterval(async () => {
    if (listeners.size === 0) return;
    pollTickCount++;
    try {
      const qs = new URLSearchParams({
        since: String(hasServerSeq ? lastSeq : 0),
        sinceTs: String(lastTs || 0),
      });
      if (knownBootId) qs.set("bootId", knownBootId);
      const res = await fetch(`/api/realtime/poll?${qs.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      const events = Array.isArray(data?.events) ? data.events : [];
      for (const ev of events) {
        dispatchIncomingEvent(ev as OracleRealtimeEvent, false);
      }
      syncServerCursor(data, events.length > 0, true);
    } catch {}
  }, 4000);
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
  ensureLocalBus();
  ensurePollTimer();
  if (eventSource && eventSource.readyState !== EventSource.CLOSED) return;

  cleanupSource();
  try {
    const qs = new URLSearchParams({
      since: String(hasServerSeq ? lastSeq : 0),
      sinceTs: String(lastTs || 0),
    });
    if (knownBootId) qs.set("bootId", knownBootId);
    const es = new EventSource(`/api/realtime/stream?${qs.toString()}`);
    eventSource = es;

    es.onopen = () => {
      reconnectAttempt = 0;
      sseHealthy = true;
      resetWatchdog();
    };

    es.addEventListener("ready", (evt: MessageEvent) => {
      reconnectAttempt = 0;
      sseHealthy = true;
      resetWatchdog();
      try {
        const meta = JSON.parse(evt.data);
        syncServerCursor(meta, false, false);
      } catch {}
    });

    es.addEventListener("ping", (evt: MessageEvent) => {
      sseHealthy = true;
      resetWatchdog();
      try {
        if (evt.data) syncServerCursor(JSON.parse(evt.data), false, false);
      } catch {}
    });

    es.onmessage = (msg) => {
      sseHealthy = true;
      resetWatchdog();
      if (!msg.data) return;
      try {
        const parsed = JSON.parse(msg.data) as OracleRealtimeEvent;
        dispatchIncomingEvent(parsed, false);
      } catch {}
    };

    es.onerror = () => {
      sseHealthy = false;
      clearWatchdog();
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
      stopPollTimer();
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

  if (payload.kind === "internal_nudge") {
    broadcastLocalOracleEvent({
      kind: "internal_nudge",
      channelId: payload.channelId,
      senderEmail: payload.senderEmail,
      senderName: payload.senderName,
      ts: now,
    });
  }

  fetch("/api/realtime/typing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}
