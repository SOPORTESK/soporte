"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { subscribeOracleRealtime } from "@/lib/oracle-realtime-client";
import { buildDirectChannelId } from "@/lib/internal-chat-types";
import {
  InternalWinkOverlay,
  triggerFullscreenMsnNudge,
  type WinkItem,
} from "./internal-chat-view";

function playInternalMsgChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.08);
      gain.gain.setValueAtTime(0.001, now + i * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.12, now + i * 0.08 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.08 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.08);
      osc.stop(now + i * 0.08 + 0.24);
    });
  } catch {}
}

export function getGlobalViewedWinksSet(): Set<string> {
  if (typeof window === "undefined") return new Set<string>();
  const w = window as any;
  if (!w.__sekViewedWinkIds) w.__sekViewedWinkIds = new Set<string>();
  return w.__sekViewedWinkIds as Set<string>;
}

let _isThisMainWindow = false;
let _lastMainAliveAt = 0;
let _presenceProbeChannel: BroadcastChannel | null = null;
let _presenceProbeInterval: ReturnType<typeof setInterval> | null = null;

function ensurePresenceProbe() {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  if (_presenceProbeChannel) return;
  try {
    _presenceProbeChannel = new BroadcastChannel("sek_main_window_presence");
    _presenceProbeChannel.onmessage = (e) => {
      if (e?.data?.type === "main_alive") {
        _lastMainAliveAt = Date.now();
      } else if (e?.data?.type === "main_closing") {
        _lastMainAliveAt = 0;
      }
    };
    _presenceProbeChannel.postMessage({ type: "who_is_main" });
    if (window.location.pathname.startsWith("/popout/") && !_presenceProbeInterval) {
      _presenceProbeInterval = setInterval(() => {
        try {
          _presenceProbeChannel?.postMessage({ type: "who_is_main" });
        } catch {}
      }, 3000);
    }
  } catch {}
}

/** Indica si la ventana principal del chat general (con GlobalInternalAlerts) está abierta y viva. */
export function isMainGeneralChatWindowAlive(): boolean {
  if (typeof window === "undefined") return false;
  if (_isThisMainWindow) return true;
  ensurePresenceProbe();
  return Date.now() - _lastMainAliveAt < 7500;
}

/** Detecta despliegues nuevos en el servidor y recarga la ventana automáticamente sin requerir F5 manual. */
export function useAutoReloadOnDeploy(): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    let initialBuildId: string | null = null;
    let pendingBuildId: string | null = null;
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;

    const isActivelyTyping = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      if (tag === "TEXTAREA") {
        return Boolean((el as HTMLTextAreaElement).value?.trim());
      }
      if (tag === "INPUT") {
        const type = ((el as HTMLInputElement).type || "").toLowerCase();
        if (type === "text" || type === "search" || type === "email" || type === "url" || type === "tel") {
          return Boolean((el as HTMLInputElement).value?.trim());
        }
      }
      if (el.isContentEditable) {
        return Boolean(el.textContent?.trim());
      }
      return false;
    };

    const performReload = (nextBuildId: string) => {
      if (cancelled) return;
      try {
        if (sessionStorage.getItem("sek_reloaded_build") === nextBuildId) return;
        sessionStorage.setItem("sek_reloaded_build", nextBuildId);
      } catch {}
      try {
        toast.info("Actualizando Sekunet con los últimos cambios...", { duration: 1500 });
      } catch {}
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        if (!cancelled) window.location.reload();
      }, 900);
    };

    let lastVersionCheckAt = 0;
    const checkVersion = async (force = false) => {
      if (cancelled) return;
      const now = Date.now();
      if (!force && now - lastVersionCheckAt < 12000) return;
      lastVersionCheckAt = now;
      try {
        const res = await fetch(`/api/app-version?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        const serverBuildId = typeof data?.buildId === "string" ? data.buildId : "";
        if (!serverBuildId) return;
        if (!initialBuildId) {
          initialBuildId = serverBuildId;
          return;
        }
        if (serverBuildId !== initialBuildId) {
          if (isActivelyTyping()) {
            pendingBuildId = serverBuildId;
            return;
          }
          performReload(serverBuildId);
        }
      } catch {}
    };

    const tryPendingReload = () => {
      if (pendingBuildId && !isActivelyTyping()) {
        const target = pendingBuildId;
        pendingBuildId = null;
        performReload(target);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        checkVersion();
      }
    };

    checkVersion(true);
    const interval = setInterval(() => {
      if (pendingBuildId) {
        tryPendingReload();
      } else {
        checkVersion();
      }
    }, 45000);

    const onFocusVersion = () => checkVersion();
    const onBootChanged = () => checkVersion(true);
    window.addEventListener("focus", onFocusVersion);
    window.addEventListener("sek_server_boot_changed", onBootChanged);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("focusout", tryPendingReload);

    return () => {
      cancelled = true;
      clearInterval(interval);
      if (reloadTimer) clearTimeout(reloadTimer);
      window.removeEventListener("focus", onFocusVersion);
      window.removeEventListener("sek_server_boot_changed", onBootChanged);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("focusout", tryPendingReload);
    };
  }, []);
}

export function GlobalInternalAlerts({ agentEmail }: { agentEmail: string }) {
  useAutoReloadOnDeploy();
  const myEmailLower = String(agentEmail || "").trim().toLowerCase();
  const [winkQueue, setWinkQueue] = useState<WinkItem[]>([]);
  const activeWink = winkQueue[0] || null;
  const winkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenMsgIdsRef = useRef<Set<string>>(new Set());
  const shownGlobalWinkIdsRef = useRef<Set<string>>(new Set());
  const lastNudgeAlertAtRef = useRef<number>(0);

  const closeActiveWink = useCallback(() => {
    if (winkTimerRef.current) {
      clearTimeout(winkTimerRef.current);
      winkTimerRef.current = null;
    }
    setWinkQueue((prev) => prev.slice(1));
  }, []);

  useEffect(() => {
    if (winkTimerRef.current) {
      clearTimeout(winkTimerRef.current);
      winkTimerRef.current = null;
    }
    if (!activeWink) return;
    const rawType = (activeWink.mediaType || "").toLowerCase();
    const isVideo = rawType.startsWith("video/");
    const fallbackMs = isVideo || activeWink.audioUrl ? 9500 : 3800;
    winkTimerRef.current = setTimeout(() => {
      setWinkQueue((prev) => (prev[0]?.id === activeWink.id ? prev.slice(1) : prev));
      winkTimerRef.current = null;
    }, fallbackMs);
    return () => {
      if (winkTimerRef.current) {
        clearTimeout(winkTimerRef.current);
        winkTimerRef.current = null;
      }
    };
  }, [activeWink]);

  useEffect(() => {
    if (!myEmailLower) return;

    _isThisMainWindow = true;
    _lastMainAliveAt = Date.now();
    let mainPresenceCh: BroadcastChannel | null = null;
    let mainHeartbeat: ReturnType<typeof setInterval> | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        mainPresenceCh = new BroadcastChannel("sek_main_window_presence");
        mainPresenceCh.onmessage = (e) => {
          if (e?.data?.type === "who_is_main") {
            try {
              mainPresenceCh?.postMessage({ type: "main_alive", ts: Date.now() });
            } catch {}
          }
        };
        mainPresenceCh.postMessage({ type: "main_alive", ts: Date.now() });
        mainHeartbeat = setInterval(() => {
          _lastMainAliveAt = Date.now();
          try {
            mainPresenceCh?.postMessage({ type: "main_alive", ts: Date.now() });
          } catch {}
        }, 3000);
      } catch {}
    }

    const isChannelForMe = (chId?: string, senderEmail?: string) => {
      if (!chId) return false;
      if (chId === "group_general") return true;
      const sLower = String(senderEmail || "").trim().toLowerCase();
      if (sLower && sLower !== myEmailLower && myEmailLower) {
        return chId === buildDirectChannelId(myEmailLower, sLower);
      }
      return chId.toLowerCase().includes(myEmailLower);
    };

    const dispatchOpenChat = (detail: {
      channelId: string;
      channelName: string;
      senderAvatar?: string | null;
      isGroup: boolean;
    }) => {
      try {
        window.dispatchEvent(new CustomEvent("sek_open_internal_channel", { detail }));
      } catch {}
    };

    const fireNudgeAlert = (channelId: string, senderEmail: string, senderName: string) => {
      const now = Date.now();
      if (now - lastNudgeAlertAtRef.current < 1800) return;
      lastNudgeAlertAtRef.current = now;
      const isFromMe = senderEmail === myEmailLower;

      triggerFullscreenMsnNudge();

      try {
        (window as any).electronAPI?.zumbidoAlerta?.();
        if (!isFromMe) {
          (window as any).electronAPI?.notificarMensajeInterno?.({
            channelId,
            senderName,
            content: "⚡ ¡Te envió un zumbido!",
            isGroup: channelId === "group_general",
          });
        }
      } catch {}

      if (!isFromMe) {
        toast(`⚡ ¡${senderName} te acaba de enviar un zumbido!`, {
          duration: 4500,
          action: {
            label: "Abrir chat",
            onClick: () =>
              dispatchOpenChat({
                channelId,
                channelName: channelId === "group_general" ? "Chat General del Equipo" : senderName,
                isGroup: channelId === "group_general",
              }),
          },
        });
      }
    };

    const handleInternalMessageEvent = (msg: any) => {
      if (!msg || !msg.id || !msg.channelId) return;
      if (seenMsgIdsRef.current.has(msg.id)) return;
      seenMsgIdsRef.current.add(msg.id);
      if (seenMsgIdsRef.current.size > 500) {
        const first = seenMsgIdsRef.current.values().next().value;
        if (first) seenMsgIdsRef.current.delete(first);
      }

      const senderEmail = String(msg.senderEmail || "").trim().toLowerCase();
      if (!senderEmail || !isChannelForMe(msg.channelId, senderEmail)) return;
      const isFromMe = senderEmail === myEmailLower;

      const senderName = String(msg.senderName || senderEmail.split("@")[0] || "Compañero").trim();
      const isGroup = msg.channelId === "group_general";
      const activeChan = typeof window !== "undefined" ? (window as any).__sekActiveInternalChannel : null;
      const activeVis = typeof window !== "undefined" ? Boolean((window as any).__sekActiveInternalVisible) : false;
      const isViewingSameChannel = Boolean(
        activeChan === msg.channelId && activeVis && document.visibilityState === "visible"
      );

      const rawMediaType = String(msg.mediaType || "").toLowerCase();
      const isStickerMsg = Boolean(msg.mediaUrl && rawMediaType.includes("+sticker"));
      const isNudgeHistory = String(msg.content || "").trim() === "⚡ ¡Te envió un zumbido!";

      // Respaldo de zumbido si el paquete efímero SSE se perdió pero llegó el mensaje reciente (< 25s)
      if (!isFromMe && isNudgeHistory) {
        const msgAgeMs = msg.createdAt ? Date.now() - new Date(msg.createdAt).getTime() : 0;
        if (msgAgeMs <= 25000) {
          fireNudgeAlert(msg.channelId, senderEmail, senderName);
        }
      }

      // Expandir sticker/guiño a media pantalla global fuera de Mensajería Interna
      // (al destinatario en chats directos 1 a 1, o a todo el equipo si es en #General)
      if (isStickerMsg && (!isFromMe || isGroup)) {
        if (!shownGlobalWinkIdsRef.current.has(msg.id)) {
          shownGlobalWinkIdsRef.current.add(msg.id);
          getGlobalViewedWinksSet().add(msg.id);
          setWinkQueue((prev) => [
            ...prev.slice(-7),
            {
              id: msg.id,
              url: msg.mediaUrl,
              mediaType: msg.mediaType || "image/webp+sticker",
              audioUrl: msg.audioUrl || null,
              label: msg.fileName || "Guiño",
              senderName,
              channelId: msg.channelId,
              senderEmail,
              senderAvatar: msg.senderAvatar || null,
              isGroup,
            },
          ]);
        }
      }

      // Notificar mensaje nuevo con remitente siempre que sea de otro agente y no esté viendo ese chat activo en pantalla
      if (!isFromMe && !isViewingSameChannel && !isNudgeHistory) {
        const previewText = msg.content
          ? String(msg.content).slice(0, 120)
          : isStickerMsg
          ? `✨ ${msg.fileName || "Envió un sticker animado"}`
          : msg.mediaUrl
          ? "📎 Envió un archivo o nota de voz"
          : "Nuevo mensaje";

        playInternalMsgChime();

        try {
          (window as any).electronAPI?.notificarMensajeInterno?.({
            channelId: msg.channelId,
            senderName,
            content: previewText,
            isGroup,
          });
        } catch {}

        if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.visibilityState === "hidden") {
          try {
            new Notification(isGroup ? `Nuevo mensaje en #General de ${senderName}` : `Nuevo mensaje de ${senderName}`, {
              body: previewText,
            });
          } catch {}
        }

        toast(isGroup ? `👥 Nuevo mensaje de ${senderName} (#General)` : `💬 Nuevo mensaje de ${senderName}`, {
          description: previewText,
          duration: 5500,
          action: {
            label: "Abrir chat",
            onClick: () =>
              dispatchOpenChat({
                channelId: msg.channelId,
                channelName: isGroup ? "Chat General del Equipo" : senderName,
                senderAvatar: msg.senderAvatar || null,
                isGroup,
              }),
          },
        });
      }
    };

    const unsub = subscribeOracleRealtime((ev) => {
      if (ev.kind === "internal_nudge") {
        const senderEmail = String(ev.senderEmail || "").trim().toLowerCase();
        if (!senderEmail || !isChannelForMe(ev.channelId, senderEmail)) return;
        const senderName = String(ev.senderName || senderEmail.split("@")[0] || "Compañero").trim();
        fireNudgeAlert(ev.channelId, senderEmail, senderName);
        return;
      }

      if (ev.kind === "internal_message") {
        handleInternalMessageEvent(ev.message);
      }
    });

    // Respaldo por HTTP al volver a primer plano / cada 30s para nunca perder stickers ni zumbidos fuera de Mensajería Interna
    let lastConvSyncAt = Date.now();
    const syncMissedInternalAlerts = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (Date.now() - lastConvSyncAt < 8000) return;
      lastConvSyncAt = Date.now();
      try {
        const res = await fetch(`/api/internal-chat/conversations?_t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        const convs = Array.isArray(data?.conversations) ? data.conversations : [];
        const now = Date.now();
        for (const c of convs) {
          const lm = c?.lastMessage;
          if (!lm?.id || !lm?.createdAt) continue;
          const age = now - new Date(lm.createdAt).getTime();
          if (age <= 25000) {
            handleInternalMessageEvent(lm);
          }
        }
      } catch {}
    };

    const onVisSync = () => {
      if (document.visibilityState === "visible") syncMissedInternalAlerts();
    };
    window.addEventListener("focus", syncMissedInternalAlerts);
    document.addEventListener("visibilitychange", onVisSync);
    const convSyncTimer = setInterval(syncMissedInternalAlerts, 30000);

    return () => {
      _isThisMainWindow = false;
      _lastMainAliveAt = 0;
      clearInterval(convSyncTimer);
      window.removeEventListener("focus", syncMissedInternalAlerts);
      document.removeEventListener("visibilitychange", onVisSync);
      if (mainHeartbeat) clearInterval(mainHeartbeat);
      if (mainPresenceCh) {
        try {
          mainPresenceCh.postMessage({ type: "main_closing" });
          mainPresenceCh.close();
        } catch {}
      }
      unsub();
    };
  }, [myEmailLower]);

  if (!activeWink || typeof document === "undefined") return null;

  return createPortal(
    <InternalWinkOverlay
      wink={activeWink}
      fullscreen
      onClose={closeActiveWink}
      onOpenChat={() => {
        if (!activeWink.channelId) return;
        try {
          window.dispatchEvent(
            new CustomEvent("sek_open_internal_channel", {
              detail: {
                channelId: activeWink.channelId,
                channelName: activeWink.isGroup
                  ? "Chat General del Equipo"
                  : activeWink.senderName || "Compañero",
                senderAvatar: activeWink.senderAvatar || null,
                isGroup: Boolean(activeWink.isGroup),
              },
            })
          );
        } catch {}
      }}
    />,
    document.body
  );
}
