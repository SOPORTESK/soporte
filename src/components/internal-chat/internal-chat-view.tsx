"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { toCachedMediaUrl } from "@/lib/media-proxy";
import {
  ArrowLeft,
  Send,
  Paperclip,
  Mic,
  Square,
  Play,
  Pause,
  FileText,
  Download,
  Image as ImageIcon,
  X,
  Maximize2,
  Minimize2,
  Loader2,
  Users,
  Check,
  CheckCheck,
  Volume2,
  RotateCw,
  CornerUpLeft,
  ChevronDown,
  Copy,
  ExternalLink,
  Globe,
  Sparkles,
  Zap,
  Smile,
} from "lucide-react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import type { InternalMessage } from "@/lib/internal-chat-types";
import { compressImageIfApplicable } from "@/lib/compress-media";

interface InternalChatViewProps {
  channelId: string;
  channelName: string;
  channelAvatar?: string | null;
  channelStatus?: string | null;
  isGroup?: boolean;
  currentUserEmail: string;
  currentUserName: string;
  onBack: () => void;
  onNewMessageSent?: (msg: InternalMessage) => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}



// ── COLECCIÓN CURADA DE STICKERS PREMIUM SEKUNET ──
const SEK_STICKERS = [
  { id: "thumbs_up", emoji: "👍", label: "Aprobado", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f44d/512.webp" },
  { id: "fire", emoji: "🔥", label: "Fuego", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f525/512.webp" },
  { id: "rocket", emoji: "🚀", label: "Despegando", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f680/512.webp" },
  { id: "check_double", emoji: "✅", label: "Listo", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/2705/512.webp" },
  { id: "eyes", emoji: "👀", label: "Revisando", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f440/512.webp" },
  { id: "wrench", emoji: "🔧", label: "En Taller", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f527/512.webp" },
  { id: "heart", emoji: "❤️", label: "Excelente", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/2764_fe0f/512.webp" },
  { id: "clap", emoji: "👏", label: "Buen trabajo", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f44f/512.webp" },
  { id: "mind_blown", emoji: "🤯", label: "Increíble", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f92f/512.webp" },
  { id: "coffee", emoji: "☕", label: "Café", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/2615/512.webp" },
  { id: "salute", emoji: "🫡", label: "Entendido", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1fae1/512.webp" },
  { id: "partying", emoji: "🥳", label: "Meta lograda", url: "https://fonts.gstatic.com/s/e/notoemoji/latest/1f973/512.webp" },
];

// ── REPRODUCTOR DE SONIDO OFICIAL Y AUTÉNTICO MSN NUDGE ──
function playMsnNudgeSound() {
  try {
    const audio = new Audio("/msn_nudge.wav");
    audio.volume = 1.0;
    audio.currentTime = 0;
    const p = audio.play();
    if (p !== undefined) {
      p.catch((err) => {
        console.warn("Audio autoplay blocked by browser policy:", err);
      });
    }
  } catch (e) {
    console.warn("Error al reproducir msn_nudge.wav:", e);
  }
}

// ── UTILIDADES PREMIUM PARA EL CHAT INTERNO ──

function extractUrls(text: string): string[] {
  if (!text) return [];
  const urlRegex = /(https?:\/\/[^\s<]+[^<.,:;\"')\]\s])/gi;
  const matches = text.match(urlRegex);
  return matches ? Array.from(new Set(matches)) : [];
}

function getUrlDomain(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return 'enlace';
  }
}

function getCleanUrlLabel(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '');
    const pathParts = parsed.pathname.split('/').filter(Boolean);
    const lastPart = pathParts.length > 0 ? decodeURIComponent(pathParts[pathParts.length - 1]).replace(/[-_]/g, ' ') : '';
    if (lastPart && lastPart.length > 3) {
      return `${lastPart} • ${host}`;
    }
    return host;
  } catch {
    return rawUrl;
  }
}

function formatDateGroup(isoString: string): string {
  try {
    const d = new Date(isoString);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24));

    if (diffDays === 0) return 'Hoy';
    if (diffDays === 1) return 'Ayer';
    if (diffDays < 7) {
      const weekday = d.toLocaleDateString('es-ES', { weekday: 'long' });
      return weekday.charAt(0).toUpperCase() + weekday.slice(1);
    }
    return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
  } catch {
    return '';
  }
}

function LinkPreviewCard({ url, isMe }: { url: string; isMe: boolean }) {
  const domain = getUrlDomain(url);
  const label = getCleanUrlLabel(url);

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`group/link block mt-1.5 p-2 rounded-xl transition-all border text-left no-underline ${
        isMe
          ? 'bg-black/25 hover:bg-black/35 border-white/20 text-white'
          : 'bg-card/90 hover:bg-muted/80 border-border/80 text-foreground shadow-xs'
      }`}
    >
      <div className="flex items-center gap-2 mb-1">
        <div className={`h-5 w-5 rounded-md flex items-center justify-center shrink-0 ${
          isMe ? 'bg-white/20 text-white' : 'bg-violet-600/15 text-violet-500'
        }`}>
          <Globe className="h-3 w-3" />
        </div>
        <span className={`text-[10px] font-bold uppercase tracking-wider truncate flex-1 ${
          isMe ? 'text-white/80' : 'text-violet-500'
        }`}>
          {domain}
        </span>
        <ExternalLink className="h-3 w-3 opacity-60 group-hover/link:opacity-100 transition-opacity shrink-0" />
      </div>
      <p className="text-[11px] font-semibold leading-tight line-clamp-2 capitalize opacity-95 group-hover/link:underline">
        {label}
      </p>
      <p className={`text-[9px] truncate font-mono mt-0.5 opacity-60 ${isMe ? 'text-white/70' : 'text-muted-foreground'}`}>
        {url}
      </p>
    </a>
  );
}

export function InternalChatView({
  channelId,
  channelName,
  channelAvatar,
  channelStatus,
  isGroup = false,
  currentUserEmail,
  currentUserName,
  onBack,
  onNewMessageSent,
  isExpanded = false,
  onToggleExpand,
}: InternalChatViewProps) {
  const supabase = useMemo(() => createClient(), []);
  const safeStorageFolder = useMemo(
    () => `internal-chat/${channelId.replace(/[^a-zA-Z0-9._-]/g, "_")}`,
    [channelId]
  );
  const [messages, setMessages] = useState<InternalMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<InternalMessage | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [isShaking, setIsShaking] = useState(false);
  const [nudgeCooldown, setNudgeCooldown] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  const [sending, setSending] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<{ url: string; type?: string; name?: string } | null>(null);

  // Audio recording
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [audioPreview, setAudioPreview] = useState<string | null>(null);
  const [recordedAudioBlob, setRecordedAudioBlob] = useState<Blob | null>(null);
  const [recordedAudioMime, setRecordedAudioMime] = useState<string>("audio/webm");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<any>(null);
  const recordingActionRef = useRef<"preview" | "send" | "cancel">("preview");
  const recordedMimeRef = useRef<string>("audio/webm");
  const audioPreviewUrlRef = useRef<string | null>(null);

  const realtimeChannelRef = useRef<any>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceToBottom > 250);
  }, []);

  // Función para activar la vibración MSN con sonido
  const triggerNudgeEffect = useCallback((senderName: string, isFromMe: boolean) => {
    setIsShaking(true);
    playMsnNudgeSound();

    // Notificación emergente estilo MSN
    if (isFromMe) {
      toast("¡Has enviado un zumbido!", {
        icon: "⚡",
        duration: 2500,
      });
    } else {
      toast(`¡${senderName} te acaba de enviar un zumbido!`, {
        icon: "⚡",
        duration: 3500,
      });
    }

    // Vibración háptica en móviles si está soportada
    if (typeof navigator !== "undefined" && navigator.vibrate) {
      try {
        navigator.vibrate([120, 80, 200, 100, 250]);
      } catch {}
    }

    setTimeout(() => {
      setIsShaking(false);
    }, 900);
  }, []);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  };

  // Cargar mensajes en segundo plano (para polling y botón manual)
  const fetchMessagesSilent = useCallback(async () => {
    try {
      const res = await fetch(`/api/internal-chat?channelId=${encodeURIComponent(channelId)}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.messages)) {
        setMessages((prev) => {
          if (
            data.messages.length !== prev.length ||
            (data.messages.length > 0 &&
              prev.length > 0 &&
              data.messages[data.messages.length - 1].id !== prev[prev.length - 1].id)
          ) {
            setTimeout(() => scrollToBottom("smooth"), 50);
            return data.messages;
          }
          return prev;
        });
      }
    } catch {}
  }, [channelId]);

  const fetchMessagesManual = async () => {
    setRefreshing(true);
    try {
      const res = await fetch(`/api/internal-chat?channelId=${encodeURIComponent(channelId)}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.messages)) {
        setMessages(data.messages);
        setTimeout(() => scrollToBottom("smooth"), 50);
        toast.success("Mensajes actualizados");
      }
    } catch {
      toast.error("Error al actualizar");
    } finally {
      setRefreshing(false);
    }
  };

  // Cargar mensajes iniciales
  useEffect(() => {
    let isMounted = true;
    setLoading(true);

    fetch(`/api/internal-chat?channelId=${encodeURIComponent(channelId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!isMounted) return;
        if (data.success && Array.isArray(data.messages)) {
          setMessages(data.messages);
          setTimeout(() => scrollToBottom("auto"), 100);
        }
      })
      .catch((err) => console.error("Error cargando chat interno:", err))
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [channelId]);

  // Polling de respaldo cada 180s (la entrega instantánea va por Supabase Broadcast)
  useEffect(() => {
    let lastSilentFetch = Date.now();
    const handleFocus = () => {
      if (Date.now() - lastSilentFetch > 120000) {
        lastSilentFetch = Date.now();
        fetchMessagesSilent();
      }
    };
    window.addEventListener("focus", handleFocus);
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      lastSilentFetch = Date.now();
      fetchMessagesSilent();
    }, 180000);
    return () => {
      window.removeEventListener("focus", handleFocus);
      clearInterval(interval);
    };
  }, [fetchMessagesSilent]);

  // Escuchar mensajes en tiempo real vía Supabase Broadcast (Canal persistente)
  useEffect(() => {
    const channel = supabase.channel("sek_internal_chat");
    realtimeChannelRef.current = channel;

    channel
      .on("broadcast", { event: "new_internal_message" }, ({ payload }) => {
        const msg = payload as InternalMessage;
        if (msg && msg.channelId === channelId) {
          setMessages((prev) => {
            if (prev.some((m) => m.id === msg.id)) return prev;
            return [...prev, msg];
          });
          setTimeout(() => scrollToBottom("smooth"), 80);
          // Marcar como leído
          fetch("/api/internal-chat/read", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ channelId }),
          }).catch(() => {});
        }
      })
      .on("broadcast", { event: "nudge_received" }, ({ payload }) => {
        if (payload && payload.channelId === channelId) {
          // Activar sacudida y sonido en la pantalla del receptor
          triggerNudgeEffect(payload.senderName || "Compañero", false);
        }
      })
      .subscribe();

    return () => {
      realtimeChannelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [channelId, supabase]);

  // Función segura de emisión broadcast
  const broadcastMessage = (msg: InternalMessage) => {
    if (realtimeChannelRef.current) {
      realtimeChannelRef.current.send({
        type: "broadcast",
        event: "new_internal_message",
        payload: msg,
      });
    }
  };

  // Enviar Zumbido MSN
  const handleSendNudge = async () => {
    if (nudgeCooldown) {
      toast.info("Espera unos segundos antes de enviar otro zumbido.");
      return;
    }

    setNudgeCooldown(true);
    triggerNudgeEffect(currentUserName, true);

    // Emitir broadcast a todos en el canal
    if (realtimeChannelRef.current) {
      realtimeChannelRef.current.send({
        type: "broadcast",
        event: "nudge_received",
        payload: {
          channelId,
          senderName: currentUserName,
          senderEmail: currentUserEmail,
          timestamp: new Date().toISOString(),
        },
      });
    }

    // Registrar mensaje en el historial para constancia en el chat
    try {
      const res = await fetch("/api/internal-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId,
          content: "⚡ ¡Te envió un zumbido!",
        }),
      });
      const data = await res.json();
      if (res.ok && data.message) {
        setMessages((prev) => [...prev, data.message]);
        setTimeout(() => scrollToBottom("smooth"), 80);
        broadcastMessage(data.message);
        if (onNewMessageSent) onNewMessageSent(data.message);
      }
    } catch {}

    // Cooldown de 15 segundos
    setTimeout(() => {
      setNudgeCooldown(false);
    }, 15000);
  };

  // Envío de mensaje de texto
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const content = draft.trim();
    if (!content || sending) return;

    setSending(true);
    try {
      const res = await fetch("/api/internal-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId,
          content,
          replyTo: replyTo ? {
            content: replyTo.content || (replyTo.mediaUrl ? "📎 Archivo adjunto" : "Mensaje"),
            author: replyTo.senderName || "Compañero",
          } : null,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al enviar");

      const saved: InternalMessage = data.message;
      setMessages((prev) => [...prev, saved]);
      setDraft("");
      setReplyTo(null);
      setTimeout(() => scrollToBottom("smooth"), 80);

      // Notificar a otros clientes vía Broadcast
      broadcastMessage(saved);

      if (onNewMessageSent) onNewMessageSent(saved);
    } catch (err: any) {
      toast.error(err.message || "No se pudo enviar el mensaje");
    } finally {
      setSending(false);
    }
  };

  // Subida robusta: primero vía /api/upload-proxy (evita bloqueos de RLS/antivirus/MIME) y luego respaldo directo
  const uploadBlobToStorage = async (file: File, cleanContentType: string): Promise<string> => {
    let proxyErrMsg = "";
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("folder", safeStorageFolder);
      fd.append("contentType", cleanContentType);
      const pres = await fetch("/api/upload-proxy", { method: "POST", body: fd });
      const pdata = await pres.json().catch(() => ({}));
      if (pres.ok && pdata?.success && pdata?.url) {
        return pdata.url as string;
      }
      proxyErrMsg = pdata?.error || `HTTP ${pres.status}`;
    } catch (e: any) {
      proxyErrMsg = e?.message || "Error de red en proxy de subida";
    }

    const cleanName = (file.name || "archivo.bin").replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${safeStorageFolder}/${Date.now()}_${cleanName}`;
    const { error: upErr } = await supabase.storage
      .from("attachments")
      .upload(path, file, {
        upsert: true,
        contentType: cleanContentType,
        cacheControl: "31536000",
      });

    if (upErr) {
      throw new Error(upErr.message || proxyErrMsg || "No se pudo subir el archivo");
    }

    const { data: pubData } = supabase.storage.from("attachments").getPublicUrl(path);
    const mediaUrl = pubData?.publicUrl;
    if (!mediaUrl) throw new Error("No se obtuvo URL del archivo");
    return mediaUrl;
  };

  // Subida de archivos genérica (soporta selector, pegar del portapapeles y stickers)
  const uploadAndSendFile = async (rawFile: File) => {
    setUploadingFile(true);
    const toastId = toast.loading(`Subiendo ${rawFile.name}...`);
    try {
      const file = await compressImageIfApplicable(rawFile);
      const cleanMime = (file.type || "application/octet-stream").split(";")[0].trim() || "application/octet-stream";
      const mediaUrl = await uploadBlobToStorage(file, cleanMime);

      const res = await fetch("/api/internal-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId,
          content: "",
          mediaUrl,
          mediaType: cleanMime,
          fileName: file.name,
          fileSize: file.size,
          replyTo: replyTo
            ? {
                content: replyTo.content || (replyTo.mediaUrl ? "📎 Archivo adjunto" : "Mensaje"),
                author: replyTo.senderName || "Compañero",
              }
            : null,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al registrar adjunto");

      const saved: InternalMessage = data.message;
      setMessages((prev) => [...prev, saved]);
      setReplyTo(null);
      setTimeout(() => scrollToBottom("smooth"), 80);

      broadcastMessage(saved);

      if (onNewMessageSent) onNewMessageSent(saved);
      toast.success("Archivo enviado con éxito", { id: toastId });
    } catch (err: any) {
      console.error("Error subiendo archivo:", err);
      toast.error(err.message || "Error al subir archivo", { id: toastId });
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0];
    if (rawFile) await uploadAndSendFile(rawFile);
  };

  // Pegar directamente desde el portapapeles (imágenes o archivos con Ctrl+V)
  const handlePaste = async (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          const ext = file.type.split("/")[1] || "png";
          const namedFile = new File([file], `captura_${Date.now()}.${ext}`, { type: file.type });
          await uploadAndSendFile(namedFile);
          return;
        }
      }
    }
  };

  // Enviar sticker
  const handleSendSticker = async (sticker: typeof SEK_STICKERS[0]) => {
    setShowStickers(false);
    try {
      const res = await fetch("/api/internal-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId,
          content: sticker.emoji,
          mediaUrl: sticker.url,
          mediaType: "image/webp+sticker",
          fileName: `sticker_${sticker.id}.webp`,
        }),
      });
      const data = await res.json();
      if (res.ok && data.message) {
        setMessages((prev) => [...prev, data.message]);
        setTimeout(() => scrollToBottom("smooth"), 80);
        broadcastMessage(data.message);
        if (onNewMessageSent) onNewMessageSent(data.message);
      }
    } catch (e: any) {
      toast.error("Error al enviar sticker");
    }
  };

  const getCleanAudioMimeAndExt = (rawMime: string) => {
    const base = (rawMime || "").split(";")[0].trim().toLowerCase();
    if (base === "audio/mp4" || base === "audio/x-m4a") {
      return { cleanMime: "audio/mp4", ext: "m4a" };
    }
    if (base === "audio/ogg") {
      return { cleanMime: "audio/ogg", ext: "ogg" };
    }
    if (base === "audio/mpeg") {
      return { cleanMime: "audio/mpeg", ext: "mp3" };
    }
    if (base === "audio/wav" || base === "audio/wave") {
      return { cleanMime: "audio/wav", ext: "wav" };
    }
    return { cleanMime: "audio/webm", ext: "webm" };
  };

  const pickSupportedAudioMime = () => {
    if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
      return "";
    }
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
      "audio/ogg",
      "audio/mp4",
    ];
    for (const c of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(c)) return c;
      } catch {}
    }
    return "";
  };

  const clearAudioPreviewState = useCallback(() => {
    if (audioPreviewUrlRef.current) {
      try {
        URL.revokeObjectURL(audioPreviewUrlRef.current);
      } catch {}
      audioPreviewUrlRef.current = null;
    }
    setAudioPreview(null);
    setRecordedAudioBlob(null);
    setRecordingTime(0);
  }, []);

  const sendAudioBlob = async (blob: Blob, rawMime?: string) => {
    if (!blob || blob.size === 0) return;
    setUploadingFile(true);
    const toastId = toast.loading("Enviando nota de voz...");

    try {
      const { cleanMime, ext } = getCleanAudioMimeAndExt(rawMime || blob.type || "audio/webm");
      const fileName = `nota_voz_${Date.now()}.${ext}`;
      const audioFile = new File([blob], fileName, { type: cleanMime });

      const mediaUrl = await uploadBlobToStorage(audioFile, cleanMime);

      const res = await fetch("/api/internal-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId,
          content: "",
          mediaUrl,
          mediaType: cleanMime,
          fileName: "Nota de voz",
          fileSize: audioFile.size,
          replyTo: replyTo
            ? {
                content: replyTo.content || (replyTo.mediaUrl ? "📎 Archivo adjunto" : "Mensaje"),
                author: replyTo.senderName || "Compañero",
              }
            : null,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al registrar nota de voz");

      const saved: InternalMessage = data.message;
      setMessages((prev) => [...prev, saved]);
      setReplyTo(null);
      clearAudioPreviewState();
      setTimeout(() => scrollToBottom("smooth"), 80);

      broadcastMessage(saved);

      if (onNewMessageSent) onNewMessageSent(saved);
      toast.success("Nota de voz enviada", { id: toastId });
    } catch (err: any) {
      console.error("[InternalChat] Error enviando nota de voz:", err);
      toast.error(err?.message || "Error al enviar nota de voz", { id: toastId });
    } finally {
      setUploadingFile(false);
    }
  };

  // Grabar Nota de Voz
  const startRecording = async () => {
    try {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        toast.error("Tu navegador o dispositivo no soporta grabación de audio");
        return;
      }

      clearAudioPreviewState();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStreamRef.current = stream;

      const selectedMime = pickSupportedAudioMime();
      const mr = selectedMime
        ? new MediaRecorder(stream, { mimeType: selectedMime })
        : new MediaRecorder(stream);

      recordedMimeRef.current = mr.mimeType || selectedMime || "audio/webm";
      recordingActionRef.current = "preview";
      audioChunksRef.current = [];

      mr.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      mr.onstop = () => {
        if (recordingTimerRef.current) {
          clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        stream.getTracks().forEach((track) => track.stop());
        if (recordingStreamRef.current === stream) {
          recordingStreamRef.current = null;
        }
        mediaRecorderRef.current = null;
        setIsRecording(false);

        const action = recordingActionRef.current;
        const { cleanMime } = getCleanAudioMimeAndExt(recordedMimeRef.current);
        const audioBlob = new Blob(audioChunksRef.current, { type: cleanMime });
        audioChunksRef.current = [];

        if (action === "cancel") {
          clearAudioPreviewState();
          return;
        }

        if (audioBlob.size < 200) {
          clearAudioPreviewState();
          toast.warning("Grabación muy corta. Habla al menos 1 segundo para enviar el audio.");
          return;
        }

        if (action === "send") {
          void sendAudioBlob(audioBlob, cleanMime);
          return;
        }

        const previewUrl = URL.createObjectURL(audioBlob);
        audioPreviewUrlRef.current = previewUrl;
        setRecordedAudioBlob(audioBlob);
        setRecordedAudioMime(cleanMime);
        setAudioPreview(previewUrl);
      };

      mr.start(250);
      mediaRecorderRef.current = mr;
      setIsRecording(true);
      setRecordingTime(0);

      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = setInterval(() => {
        setRecordingTime((prev) => prev + 1);
      }, 1000);
    } catch (err: any) {
      console.warn("[InternalChat] Error micrófono:", err);
      const blocked = err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError";
      toast.error(blocked ? "Permiso de micrófono bloqueado" : "No se pudo acceder al micrófono");
    }
  };

  const stopRecording = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      recordingActionRef.current = "preview";
      try {
        mr.requestData();
      } catch {}
      mr.stop();
      setIsRecording(false);
    }
  };

  const stopAndSendRecording = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      recordingActionRef.current = "send";
      try {
        mr.requestData();
      } catch {}
      mr.stop();
      setIsRecording(false);
    }
  };

  const cancelRecording = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    recordingActionRef.current = "cancel";
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      try {
        mr.stop();
      } catch {}
    }
    if (recordingStreamRef.current) {
      recordingStreamRef.current.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    setIsRecording(false);
    clearAudioPreviewState();
  };

  // Liberar micrófono y preview si el usuario cambia de canal o cierra el chat
  useEffect(() => {
    setIsRecording(false);
    clearAudioPreviewState();
    return () => {
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      recordingActionRef.current = "cancel";
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      if (recordingStreamRef.current) {
        recordingStreamRef.current.getTracks().forEach((track) => track.stop());
        recordingStreamRef.current = null;
      }
      if (audioPreviewUrlRef.current) {
        try {
          URL.revokeObjectURL(audioPreviewUrlRef.current);
        } catch {}
        audioPreviewUrlRef.current = null;
      }
    };
  }, [channelId, clearAudioPreviewState]);

  const sendAudioNote = async () => {
    if (!recordedAudioBlob) return;
    await sendAudioBlob(recordedAudioBlob, recordedAudioMime);
  };

  const formatTime = (isoString: string) => {
    try {
      const d = new Date(isoString);
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
  };

  return (
    <div className={`flex flex-col h-full bg-card relative overflow-hidden ${isShaking ? "animate-nudge-shake ring-4 ring-amber-500/50" : ""}`}>
      {/* ── CABECERA DEL CHAT (ESPACIO OPTIMIZADO) ── */}
      <div className="px-2.5 py-2 bg-card/95 backdrop-blur-md border-b border-border/80 flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            className="h-7 w-7 rounded-lg bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center border border-border/50 transition-colors cursor-pointer shrink-0"
            title="Volver a la lista de equipo"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>

          <div className="relative shrink-0">
            {isGroup ? (
              <div className="h-7 w-7 rounded-full bg-violet-600 text-white flex items-center justify-center shadow-xs">
                <Users className="h-3.5 w-3.5" />
              </div>
            ) : channelAvatar ? (
              <img
                src={channelAvatar}
                alt={channelName}
                className="h-7 w-7 rounded-full object-cover border border-border shadow-xs"
              />
            ) : (
              <div className="h-7 w-7 rounded-full bg-muted flex items-center justify-center font-bold text-[10px] border border-border text-foreground shadow-xs">
                {channelName.slice(0, 2).toUpperCase()}
              </div>
            )}
            {!isGroup && channelStatus && (
              <span
                className={`absolute bottom-0 right-0 h-2 w-2 rounded-full border border-card ${
                  channelStatus === "online"
                    ? "bg-emerald-500"
                    : channelStatus === "away"
                    ? "bg-amber-400"
                    : channelStatus === "busy"
                    ? "bg-rose-500"
                    : "bg-gray-400"
                }`}
              />
            )}
          </div>

          <div className="min-w-0 flex-1 pr-1">
            <h3 className="text-xs font-bold text-foreground truncate leading-tight tracking-tight">
              {channelName}
            </h3>
            <p className="text-[10px] text-muted-foreground truncate leading-none mt-0.5">
              {isGroup
                ? "Canal de equipo"
                : channelStatus === "online"
                ? "En línea"
                : channelStatus === "away"
                ? "Ausente"
                : channelStatus === "busy"
                ? "Ocupado"
                : "Mensaje directo"}
            </p>
          </div>
        </div>

        {/* Acciones de la derecha: Expandir prioritario + Sincronizar */}
        <div className="flex items-center gap-1 shrink-0">


          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              className={`h-7 px-2 rounded-lg text-[10px] font-bold flex items-center gap-1 border transition-all cursor-pointer ${
                isExpanded
                  ? "bg-muted/70 hover:bg-muted text-muted-foreground hover:text-foreground border-border/60"
                  : "bg-violet-600/15 hover:bg-violet-600/30 text-violet-400 border-violet-500/30 shadow-xs"
              }`}
              title={isExpanded ? "Reducir a barra lateral" : "Ampliar chat a pantalla completa"}
            >
              {isExpanded ? (
                <>
                  <Minimize2 className="h-3 w-3 text-violet-400" />
                  <span className="hidden sm:inline">Reducir</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3 w-3" />
                  <span>Ampliar</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={fetchMessagesManual}
            disabled={refreshing}
            className="h-7 w-7 rounded-lg bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center border border-border/50 transition-colors cursor-pointer"
            title="Sincronizar mensajes"
          >
            <RotateCw className={`h-3 w-3 ${refreshing ? "animate-spin text-violet-400" : ""}`} />
          </button>
        </div>
      </div>

      {/* ── CUERPO DE MENSAJES (SCROLL PREMIUM) ── */}
      <div className="flex-1 relative min-h-0 flex flex-col">
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto px-3 py-3 space-y-3 min-h-0 bg-gradient-to-b from-background/40 to-background/70"
        >
        {loading ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 py-6 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin text-violet-500" />
            <span className="text-xs font-medium">Cargando mensajes...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center py-8 text-center text-muted-foreground px-4 my-auto animate-in fade-in zoom-in-95 duration-200">
            <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-violet-600/20 to-indigo-600/10 border border-violet-500/25 text-violet-400 flex items-center justify-center mb-3 shadow-inner">
              <Users className="h-6 w-6" />
            </div>
            <h4 className="text-sm font-bold text-foreground">Inicia la conversación</h4>
            <p className="text-xs text-muted-foreground max-w-[260px] mt-1 leading-relaxed">
              Envía mensajes, notas de voz, capturas técnicas o enlaces con vista previa interactiva.
            </p>
          </div>
        ) : (
          (() => {
            let lastDate = "";

            return messages.map((m) => {
              const isMe = m.senderEmail.toLowerCase() === currentUserEmail.toLowerCase();
              const isAudio = m.mediaType?.startsWith("audio/") || m.fileName?.endsWith(".webm") || m.fileName === "Nota de voz";
              const isImage = m.mediaType?.startsWith("image/");
              const isVideo = m.mediaType?.startsWith("video/");
              const urls = extractUrls(m.content || "");

              // Agrupador de fecha
              const messageDate = formatDateGroup(m.createdAt);
              let showDateDivider = false;
              if (messageDate && messageDate !== lastDate) {
                showDateDivider = true;
                lastDate = messageDate;
              }

              const isCopied = copiedMessageId === m.id;

              return (
                <React.Fragment key={m.id}>
                  {showDateDivider && (
                    <div className="flex items-center justify-center my-3 select-none">
                      <span className="px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-card/85 border border-border/70 text-muted-foreground shadow-2xs backdrop-blur-xs">
                        {messageDate}
                      </span>
                    </div>
                  )}

                  <div
                    className={`flex flex-col ${isMe ? "items-end" : "items-start"} space-y-1 animate-in fade-in duration-150 group/row`}
                  >
                    {!isMe && isGroup && (
                      <span className="text-[10px] font-bold text-violet-400 pl-1.5 flex items-center gap-1">
                        <span>{m.senderName}</span>
                      </span>
                    )}

                    <div className={`flex items-end gap-1.5 ${isMe ? "flex-row-reverse" : "flex-row"} max-w-full`}>
                      {/* Burbuja Principal */}
                      <div
                        className={`max-w-[85%] sm:max-w-[78%] rounded-2xl px-3.5 py-2.5 text-xs shadow-xs space-y-2 relative transition-all duration-150 ${
                          isMe
                            ? "bg-gradient-to-br from-violet-600 to-indigo-600 text-white rounded-br-xs border border-violet-500/30 shadow-violet-600/10"
                            : "bg-card border border-border/80 text-card-foreground rounded-bl-xs shadow-2xs hover:border-border"
                        }`}
                      >
                        {/* CITA / RESPUESTA PREVIA */}
                        {m.replyTo && (
                          <div
                            className={`mb-1 px-2.5 py-1.5 rounded-xl border-l-2 text-[11px] leading-snug ${
                              isMe
                                ? "bg-black/20 border-white/70 text-white/95"
                                : "bg-muted/80 border-violet-500 text-foreground"
                            }`}
                          >
                            <p className={`font-bold text-[10px] ${isMe ? "text-white" : "text-violet-500"}`}>
                              {m.replyTo.author}
                            </p>
                            <p className="truncate opacity-85 text-[11px] mt-0.5">{m.replyTo.content}</p>
                          </div>
                        )}

                        {/* STICKER ANIMADO / TRANSPARENTE */}
                        {m.mediaType === "image/webp+sticker" && m.mediaUrl ? (
                          <div className="py-1 flex items-center justify-center">
                            <img
                              src={toCachedMediaUrl(m.mediaUrl)}
                              alt={m.content || "Sticker"}
                              className="h-28 w-28 object-contain drop-shadow-md hover:scale-110 transition-transform cursor-pointer select-none"
                              onClick={() => setPreviewMedia({ url: toCachedMediaUrl(m.mediaUrl!), type: "image", name: "Sticker" })}
                            />
                          </div>
                        ) : isImage && m.mediaUrl ? (
                          /* IMAGEN ADJUNTA CON PREVIEW PREMIUM */
                          <div
                            onClick={() => setPreviewMedia({ url: toCachedMediaUrl(m.mediaUrl!), type: "image", name: m.fileName || "Foto" })}
                            className="cursor-pointer overflow-hidden rounded-xl border border-black/10 max-h-56 group/img relative shadow-xs"
                          >
                            <img
                              src={toCachedMediaUrl(m.mediaUrl)}
                              alt="Adjunto"
                              className="w-full h-full object-cover transition-transform duration-200 group-hover/img:scale-105"
                            />
                            <div className="absolute inset-0 bg-black/0 group-hover/img:bg-black/20 transition-colors flex items-center justify-center opacity-0 group-hover/img:opacity-100">
                              <span className="px-2 py-1 rounded-lg bg-black/60 text-white text-[10px] font-bold backdrop-blur-xs flex items-center gap-1">
                                <Maximize2 className="h-3 w-3" /> Ver completa
                              </span>
                            </div>
                          </div>
                        ) : null}

                        {/* VIDEO ADJUNTO */}
                        {isVideo && m.mediaUrl && (
                          <video
                            src={toCachedMediaUrl(m.mediaUrl)}
                            controls
                            className="w-full rounded-xl max-h-56 bg-black/60 border border-black/20"
                          />
                        )}

                        {/* NOTA DE VOZ / AUDIO PLAYER PREMIUM */}
                        {isAudio && m.mediaUrl && (
                          <InternalAudioPlayer url={toCachedMediaUrl(m.mediaUrl)} isMe={isMe} />
                        )}

                        {/* DOCUMENTO / ARCHIVO ADJUNTO */}
                        {m.mediaUrl && !isImage && !isVideo && !isAudio && (
                          <a
                            href={toCachedMediaUrl(m.mediaUrl)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`flex items-center gap-2.5 p-2.5 rounded-xl border transition-all ${
                              isMe
                                ? "bg-white/10 hover:bg-white/20 border-white/20 text-white"
                                : "bg-muted/50 hover:bg-muted border-border/80 text-foreground"
                            }`}
                          >
                            <div className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${
                              isMe ? "bg-white/20 text-white" : "bg-violet-600/15 text-violet-500"
                            }`}>
                              <FileText className="h-4 w-4" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="font-bold text-[11px] truncate leading-tight">
                                {m.fileName || "Documento adjunto"}
                              </p>
                              {m.fileSize && (
                                <p className="text-[9px] opacity-75 leading-tight mt-0.5 font-mono">
                                  {(m.fileSize / 1024).toFixed(0)} KB
                                </p>
                              )}
                            </div>
                            <Download className="h-3.5 w-3.5 shrink-0 opacity-80" />
                          </a>
                        )}

                        {/* TEXTO DEL MENSAJE */}
                        {m.content && (
                          <p className="leading-relaxed whitespace-pre-wrap break-words text-xs tracking-normal">
                            {m.content}
                          </p>
                        )}

                        {/* TARJETA DE VISTA PREVIA DE ENLACES WEB */}
                        {urls.length > 0 && (
                          <div className="space-y-1 mt-1">
                            {urls.slice(0, 2).map((linkUrl, i) => (
                              <LinkPreviewCard key={i} url={linkUrl} isMe={isMe} />
                            ))}
                          </div>
                        )}

                        {/* HORA Y LEÍDO */}
                        <div
                          className={`flex items-center justify-end gap-1 text-[9px] pt-0.5 select-none ${
                            isMe ? "text-white/80" : "text-muted-foreground"
                          }`}
                        >
                          <span className="font-mono">{formatTime(m.createdAt)}</span>
                          {isMe && (
                            m.readBy && m.readBy.length > 1 ? (
                              <span
                                title="Leído"
                                className="inline-flex items-center gap-0.5 rounded-full bg-amber-300 text-slate-950 px-1.5 py-[1px] text-[8.5px] font-bold leading-none shadow-xs"
                              >
                                <CheckCheck strokeWidth={2.5} className="h-3 w-3" />
                                <span>Leído</span>
                              </span>
                            ) : (
                              <CheckCheck strokeWidth={2} className="h-3.5 w-3.5 text-white/65" />
                            )
                          )}
                        </div>
                      </div>

                      {/* BARRA DE ACCIONES RÁPIDAS EN HOVER (RESPONDER / COPIAR) */}
                      <div className="opacity-0 group-hover/row:opacity-100 flex items-center gap-0.5 transition-all duration-150 shrink-0 pb-1">
                        {/* Responder */}
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTo(m);
                            const inp = document.querySelector<HTMLInputElement>('input[placeholder*="mensaje"]');
                            inp?.focus();
                          }}
                          className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                          title="Responder"
                        >
                          <CornerUpLeft className="h-3.5 w-3.5" />
                        </button>

                        {/* Copiar Texto */}
                        {m.content && (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(m.content);
                              setCopiedMessageId(m.id);
                              toast.success("Mensaje copiado");
                              setTimeout(() => setCopiedMessageId(null), 1800);
                            }}
                            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                            title="Copiar texto"
                          >
                            {isCopied ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </React.Fragment>
              );
            });
          })()
        )}
        <div ref={messagesEndRef} />
        </div>

        {/* Botón flotante para volver al final */}
        {showScrollBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom("smooth")}
            className="absolute bottom-3 right-3 z-20 h-9 w-9 rounded-full bg-violet-600 hover:bg-violet-500 text-white shadow-lg shadow-violet-600/30 flex items-center justify-center transition-all animate-in fade-in zoom-in-90 hover:scale-110 active:scale-95 border border-white/20 cursor-pointer"
            title="Volver al final"
            aria-label="Volver al final"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* ── BARRA DE GRABACIÓN DE AUDIO (ADAPTABLE A BARRA LATERAL Y EXPANDIDO) ── */}
      {isRecording && (
        <div className="px-2.5 py-2 bg-card/95 border-t border-border/80 backdrop-blur-md flex items-center justify-between gap-2 shrink-0 animate-in fade-in duration-150">
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-8 w-8 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-500 flex items-center justify-center shrink-0">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-ping" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-black text-rose-400 font-mono tracking-wider tabular-nums">
                {Math.floor(recordingTime / 60)}:{String(recordingTime % 60).padStart(2, "0")}
              </span>
              {isExpanded && (
                <span className="text-[11px] text-muted-foreground hidden sm:inline truncate">
                  Grabando nota de voz...
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={cancelRecording}
              className={`h-8 rounded-xl bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer border border-border/50 ${
                isExpanded ? "px-2.5" : "w-8"
              }`}
              title="Cancelar grabación"
              aria-label="Cancelar grabación"
            >
              <X className="h-3.5 w-3.5" />
              {isExpanded && <span>Cancelar</span>}
            </button>
            <button
              type="button"
              onClick={stopRecording}
              className={`h-8 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 text-rose-400 border border-rose-500/35 text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 ${
                isExpanded ? "px-3" : "w-8"
              }`}
              title="Detener y escuchar antes de enviar"
              aria-label="Detener y escuchar"
            >
              <Square className="h-3 w-3 fill-current" />
              {isExpanded && <span>Revisar</span>}
            </button>
            <button
              type="button"
              onClick={stopAndSendRecording}
              disabled={uploadingFile}
              className="h-8 px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm shadow-violet-600/30 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
              title="Enviar nota de voz ahora"
            >
              {uploadingFile ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  <span>Enviar</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ── PREVIEW DE AUDIO GRABADO ANTES DE ENVIAR (SIN RECORTE EN BARRA LATERAL) ── */}
      {audioPreview && !isRecording && (
        <div
          className={`px-2.5 py-2 bg-card/95 border-t border-border/80 backdrop-blur-md shrink-0 animate-in fade-in duration-150 ${
            isExpanded
              ? "flex items-center justify-between gap-3"
              : "flex flex-col gap-2"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1 w-full">
            {isExpanded && (
              <div className="h-8 w-8 rounded-xl bg-violet-600/15 border border-violet-500/30 text-violet-400 flex items-center justify-center shrink-0">
                <Volume2 className="h-4 w-4" />
              </div>
            )}
            <audio
              src={audioPreview}
              controls
              className={`h-8 min-w-0 ${isExpanded ? "flex-1 max-w-sm" : "w-full"}`}
            />
          </div>

          <div
            className={`flex items-center gap-2 shrink-0 ${
              isExpanded ? "" : "justify-between w-full"
            }`}
          >
            {!isExpanded && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground truncate">
                <Volume2 className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                <span>Nota de voz lista</span>
              </span>
            )}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={cancelRecording}
                disabled={uploadingFile}
                className="h-8 w-8 rounded-xl bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer border border-border/50 disabled:opacity-50"
                title="Descartar audio"
                aria-label="Descartar audio"
              >
                <X className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={sendAudioNote}
                disabled={uploadingFile}
                className="h-8 px-3.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm shadow-violet-600/30 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
              >
                {uploadingFile ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" />
                    <span>{isExpanded ? "Enviar Audio" : "Enviar"}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── BANNER DE RESPUESTA A MENSAJE (REPLY-TO) ── */}
      {replyTo && (
        <div className="px-3 py-1.5 bg-muted/80 border-t border-border/70 flex items-center justify-between gap-2 shrink-0 animate-in slide-in-from-bottom-2 duration-150">
          <div className="border-l-2 border-violet-500 pl-2 text-xs min-w-0">
            <p className="font-bold text-[10px] text-violet-400">
              Respondiendo a {replyTo.senderName || "Compañero"}
            </p>
            <p className="truncate text-muted-foreground text-[11px]">
              {replyTo.content || (replyTo.mediaUrl ? "📎 Archivo adjunto" : "Mensaje")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReplyTo(null)}
            className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            title="Cancelar respuesta"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ── BARRA DE ENTRADA INFERIOR (COMPACTA Y ADAPTABLE) ── */}
      {!isRecording && !audioPreview && (
        <form
          onSubmit={handleSendMessage}
          className="p-2 bg-card/95 border-t border-border/80 backdrop-blur-md flex items-center gap-1.5 shrink-0"
        >
          {/* Input oculto para adjuntar archivo */}
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileSelect}
            className="hidden"
            accept="*/*"
          />

          {/* Botón Adjuntar Archivo */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingFile}
            className="h-8 w-8 rounded-xl bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center border border-border/60 transition-all shrink-0 cursor-pointer disabled:opacity-50 active:scale-95"
            title="Adjuntar archivo o imagen"
          >
            {uploadingFile ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-500" />
            ) : (
              <Paperclip className="h-3.5 w-3.5" />
            )}
          </button>

          {/* Botón Zumbido MSN Elegante e Integrado */}
          <button
            type="button"
            onClick={handleSendNudge}
            disabled={nudgeCooldown}
            className={`h-8 w-8 rounded-xl flex items-center justify-center border transition-all shrink-0 cursor-pointer active:scale-90 ${
              nudgeCooldown
                ? "bg-muted/30 text-muted-foreground/40 border-border/40 cursor-not-allowed"
                : "bg-amber-500/10 hover:bg-amber-500/20 text-amber-500 hover:text-amber-400 border-amber-500/30 hover:border-amber-500/50 shadow-xs"
            }`}
            title={nudgeCooldown ? "Zumbido en enfriamiento (15s)" : "Enviar Zumbido (Zumbón de MSN)"}
          >
            <Zap className={`h-3.5 w-3.5 ${nudgeCooldown ? "opacity-40" : "fill-amber-500"}`} />
          </button>

          {/* Botón Stickers Premium */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowStickers(!showStickers)}
              className={`h-8 w-8 rounded-xl flex items-center justify-center border transition-all shrink-0 cursor-pointer active:scale-95 ${
                showStickers
                  ? "bg-violet-600 text-white border-violet-500 shadow-sm"
                  : "bg-muted/40 hover:bg-muted text-muted-foreground hover:text-violet-400 border-border/60 shadow-2xs"
              }`}
              title="Stickers"
            >
              <Smile className="h-3.5 w-3.5" />
            </button>

            {/* Selector Flotante de Stickers */}
            {showStickers && (
              <div className="absolute bottom-11 right-0 sm:left-0 z-50 w-64 p-3 bg-card/95 border border-border/80 rounded-2xl shadow-xl backdrop-blur-md animate-in zoom-in-95 duration-150">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-border/60">
                  <span className="text-[11px] font-bold text-foreground">Stickers de Sekunet</span>
                  <button
                    type="button"
                    onClick={() => setShowStickers(false)}
                    className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-2 max-h-48 overflow-y-auto pr-1">
                  {SEK_STICKERS.map((stk) => (
                    <button
                      key={stk.id}
                      type="button"
                      onClick={() => handleSendSticker(stk)}
                      className="p-1.5 rounded-xl hover:bg-violet-500/10 border border-transparent hover:border-violet-500/30 transition-all flex flex-col items-center gap-1 cursor-pointer group/stk active:scale-95"
                      title={stk.label}
                    >
                      <img src={stk.url} alt={stk.label} className="h-9 w-9 object-contain group-hover/stk:scale-110 transition-transform" />
                      <span className="text-[9px] text-muted-foreground truncate max-w-full leading-none">{stk.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Campo de Texto Central con altura h-8 */}
          <div className="flex-1 min-w-0 h-8 bg-muted/30 hover:bg-muted/50 focus-within:bg-muted/70 focus-within:ring-1 focus-within:ring-violet-500/30 focus-within:border-violet-500/50 border border-border/60 rounded-lg px-2.5 flex items-center transition-all">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onPaste={handlePaste}
              placeholder={isExpanded ? "Escribe un mensaje o presiona Enter..." : "Mensaje..."}
              className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
            />
          </div>

          {/* Si está en pantalla expandida, mostramos ambos (Mic y Send).
              Si está en barra lateral angosta: switch dinámico inteligente (Mic cuando vacío, Send cuando hay texto)
              para aprovechar el 100% del espacio sin cortar ningún botón. */}
          {isExpanded ? (
            <>
              <button
                type="button"
                onClick={startRecording}
                disabled={uploadingFile || isRecording}
                className="h-8 w-8 rounded-lg bg-muted/40 hover:bg-muted text-muted-foreground hover:text-violet-400 flex items-center justify-center border border-border/50 transition-all shrink-0 cursor-pointer disabled:opacity-50 active:scale-95 shadow-2xs"
                title="Grabar nota de voz"
              >
                <Mic className="h-3.5 w-3.5" />
              </button>

              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className="h-8 w-8 rounded-lg bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center shadow-sm shadow-violet-600/30 transition-all shrink-0 cursor-pointer active:scale-95 disabled:opacity-30 disabled:pointer-events-none"
                title="Enviar mensaje"
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
              </button>
            </>
          ) : draft.trim() ? (
            <button
              type="submit"
              disabled={sending}
              className="h-8 w-8 rounded-lg bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center shadow-sm shadow-violet-600/30 transition-all shrink-0 cursor-pointer active:scale-95"
              title="Enviar mensaje"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={startRecording}
              disabled={uploadingFile || isRecording}
              className="h-8 w-8 rounded-lg bg-muted/40 hover:bg-muted text-muted-foreground hover:text-violet-400 flex items-center justify-center border border-border/50 transition-all shrink-0 cursor-pointer disabled:opacity-50 active:scale-95 shadow-2xs"
              title="Grabar nota de voz"
            >
              <Mic className="h-3.5 w-3.5" />
            </button>
          )}
        </form>
      )}

      {/* ── MODAL LIGHTBOX DE IMÁGENES ── */}
      {previewMedia && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 animate-in fade-in duration-150"
          onClick={() => setPreviewMedia(null)}
        >
          <div
            className="relative max-w-2xl max-h-[85vh] bg-card rounded-2xl overflow-hidden shadow-2xl border border-border"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute top-3 right-3 z-10">
              <button
                type="button"
                onClick={() => setPreviewMedia(null)}
                className="h-8 w-8 rounded-full bg-black/60 text-white hover:bg-black grid place-items-center transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={toCachedMediaUrl(previewMedia.url)}
              alt={previewMedia.name || "Preview"}
              className="max-h-[80vh] w-auto object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}

// ── REPRODUCTOR DE AUDIO ELEGANTE CON CONTROL DE VELOCIDAD Y FORMA DE ONDA ──
function InternalAudioPlayer({ url, isMe }: { url: string; isMe: boolean }) {
  const cachedUrl = toCachedMediaUrl(url);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  const speedCycle = [1, 1.5, 2];

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;

    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    const onEnded = () => {
      setPlaying(false);
      setCurrentTime(0);
    };
    const syncDuration = () => {
      if (isFinite(a.duration) && a.duration > 0) {
        setDuration(a.duration);
      } else if (a.seekable && a.seekable.length > 0) {
        const end = a.seekable.end(a.seekable.length - 1);
        if (isFinite(end) && end > 0) setDuration(end);
      }
    };
    const onTime = () => {
      setCurrentTime(a.currentTime);
      syncDuration();
    };
    const onLoaded = () => {
      syncDuration();
    };

    a.addEventListener("play", onPlay);
    a.addEventListener("pause", onPause);
    a.addEventListener("ended", onEnded);
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("loadedmetadata", onLoaded);
    a.addEventListener("durationchange", onLoaded);

    return () => {
      a.removeEventListener("play", onPlay);
      a.removeEventListener("pause", onPause);
      a.removeEventListener("ended", onEnded);
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("loadedmetadata", onLoaded);
      a.removeEventListener("durationchange", onLoaded);
    };
  }, []);

  const togglePlay = () => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) a.pause();
    else a.play().catch(() => {});
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const a = audioRef.current;
    if (!a) return;
    const time = Number(e.target.value);
    a.currentTime = time;
    setCurrentTime(time);
  };

  const toggleSpeed = () => {
    const a = audioRef.current;
    if (!a) return;
    const nextIdx = (speedCycle.indexOf(playbackRate) + 1) % speedCycle.length;
    const nextSpeed = speedCycle[nextIdx];
    a.playbackRate = nextSpeed;
    setPlaybackRate(nextSpeed);
  };

  const fmt = (sec: number) => {
    if (!isFinite(sec) || isNaN(sec)) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  return (
    <div
      className={`flex items-center gap-2.5 p-2 rounded-2xl min-w-[220px] max-w-[280px] transition-all ${
        isMe
          ? "bg-black/20 border border-white/20 text-white shadow-inner"
          : "bg-card/90 border border-border/80 text-foreground shadow-xs"
      }`}
    >
      <audio ref={audioRef} src={cachedUrl} preload="metadata" />

      {/* Botón Play / Pause */}
      <button
        type="button"
        onClick={togglePlay}
        className={`h-8 w-8 rounded-xl grid place-items-center shrink-0 transition-all active:scale-90 shadow-sm cursor-pointer ${
          isMe
            ? "bg-white text-violet-600 hover:bg-white/95"
            : "bg-violet-600 text-white hover:bg-violet-500 shadow-violet-600/30"
        }`}
      >
        {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current ml-0.5" />}
      </button>

      {/* Onda y Slider */}
      <div className="flex-1 min-w-0 flex flex-col justify-center space-y-1">
        <div className="relative flex items-center">
          <input
            type="range"
            min={0}
            max={duration || 100}
            value={currentTime}
            onChange={handleSeek}
            className="w-full h-1.5 bg-black/25 dark:bg-white/20 rounded-lg appearance-none cursor-pointer accent-violet-400"
          />
        </div>
        <div
          className={`flex items-center justify-between text-[10px] font-mono leading-none ${
            isMe ? "text-white/80" : "text-muted-foreground"
          }`}
        >
          <span>{fmt(currentTime)}</span>
          <span>{fmt(duration)}</span>
        </div>
      </div>

      {/* Selector de Velocidad (1x, 1.5x, 2x) */}
      <button
        type="button"
        onClick={toggleSpeed}
        className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tracking-tight transition-colors shrink-0 cursor-pointer ${
          isMe
            ? "bg-white/20 hover:bg-white/30 text-white"
            : "bg-muted hover:bg-muted/80 text-foreground border border-border/60"
        }`}
        title="Cambiar velocidad de reproducción"
      >
        {playbackRate}x
      </button>
    </div>
  );
}
