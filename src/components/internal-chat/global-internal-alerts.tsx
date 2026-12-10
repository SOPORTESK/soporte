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

export function GlobalInternalAlerts({ agentEmail }: { agentEmail: string }) {
  const myEmailLower = String(agentEmail || "").trim().toLowerCase();
  const [winkQueue, setWinkQueue] = useState<WinkItem[]>([]);
  const activeWink = winkQueue[0] || null;
  const winkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenMsgIdsRef = useRef<Set<string>>(new Set());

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

    const isChannelForMe = (chId?: string, senderEmail?: string) => {
      if (!chId) return false;
      if (chId === "group_general") return true;
      if (senderEmail && myEmailLower) {
        return chId === buildDirectChannelId(myEmailLower, senderEmail.toLowerCase());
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

    const unsub = subscribeOracleRealtime((ev) => {
      if (ev.kind === "internal_nudge") {
        const senderEmail = String(ev.senderEmail || "").trim().toLowerCase();
        if (!senderEmail || senderEmail === myEmailLower) return;
        if (!isChannelForMe(ev.channelId, senderEmail)) return;

        const senderName = String(ev.senderName || senderEmail.split("@")[0] || "Compañero").trim();
        triggerFullscreenMsnNudge();

        try {
          (window as any).electronAPI?.zumbidoAlerta?.();
          (window as any).electronAPI?.notificarMensajeInterno?.({
            channelId: ev.channelId,
            senderName,
            content: "⚡ ¡Te envió un zumbido!",
            isGroup: ev.channelId === "group_general",
          });
        } catch {}

        toast(`⚡ ¡${senderName} te acaba de enviar un zumbido!`, {
          duration: 4500,
          action: {
            label: "Abrir chat",
            onClick: () =>
              dispatchOpenChat({
                channelId: ev.channelId,
                channelName: ev.channelId === "group_general" ? "Chat General del Equipo" : senderName,
                isGroup: ev.channelId === "group_general",
              }),
          },
        });
        return;
      }

      if (ev.kind === "internal_message") {
        const msg = ev.message as any;
        if (!msg || !msg.id || !msg.channelId) return;
        if (seenMsgIdsRef.current.has(msg.id)) return;
        seenMsgIdsRef.current.add(msg.id);
        if (seenMsgIdsRef.current.size > 500) {
          const first = seenMsgIdsRef.current.values().next().value;
          if (first) seenMsgIdsRef.current.delete(first);
        }

        const senderEmail = String(msg.senderEmail || "").trim().toLowerCase();
        if (!senderEmail || senderEmail === myEmailLower) return;
        if (!isChannelForMe(msg.channelId, senderEmail)) return;

        const senderName = String(msg.senderName || senderEmail.split("@")[0] || "Compañero").trim();
        const isGroup = msg.channelId === "group_general";
        const activeChan = typeof window !== "undefined" ? (window as any).__sekActiveInternalChannel : null;
        const activeVis = typeof window !== "undefined" ? Boolean((window as any).__sekActiveInternalVisible) : false;
        const isViewingSameChannel = Boolean(
          activeChan === msg.channelId && activeVis && document.visibilityState === "visible"
        );

        const rawMediaType = String(msg.mediaType || "").toLowerCase();
        const isStickerMsg = Boolean(msg.mediaUrl && rawMediaType.includes("+sticker"));

        // Expandir sticker/guiño a media pantalla global (sin duplicar si InternalChatView abierto ya lo lanzó)
        if (isStickerMsg) {
          const viewed = getGlobalViewedWinksSet();
          if (!viewed.has(msg.id)) {
            viewed.add(msg.id);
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

        // Notificar mensaje nuevo con remitente siempre que no esté viendo ese chat activo en pantalla
        const isNudgeHistory = String(msg.content || "").trim() === "⚡ ¡Te envió un zumbido!";
        if (!isViewingSameChannel && !isNudgeHistory) {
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
      }
    });

    return () => {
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
