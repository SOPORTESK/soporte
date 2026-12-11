"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Users, MessageSquare, ExternalLink, ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { subscribeAgentsRealtime } from "@/lib/cases-realtime-bus";
import { subscribeOracleRealtime } from "@/lib/oracle-realtime-client";
import { toCachedMediaUrl } from "@/lib/media-proxy";
import { buildDirectChannelId } from "@/lib/internal-chat-types";
import { InternalChatView, triggerFullscreenMsnNudge } from "@/components/internal-chat/internal-chat-view";
import { isMainGeneralChatWindowAlive } from "@/components/internal-chat/global-internal-alerts";
import { openSekunetPopout } from "@/lib/popout";

interface TeamAgent {
  email: string;
  nombre: string | null;
  apellido: string | null;
  avatar_url?: string | null;
  status?: string | null;
  last_seen_at?: string | null;
  rol?: string | null;
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  online: { label: "En línea", color: "bg-emerald-500" },
  away: { label: "Ausente", color: "bg-amber-400" },
  busy: { label: "Atendiendo", color: "bg-rose-500" },
  offline: { label: "Desconectado", color: "bg-gray-400" },
};

const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

function PopoutAvatar({ url, name, size = 34 }: { url?: string | null; name?: string | null; size?: number }) {
  const safeName = (typeof name === "string" ? name : "").trim() || "Usuario";
  const initials =
    safeName
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "U";
  const colors = ["bg-violet-500", "bg-indigo-500", "bg-sky-500", "bg-emerald-500", "bg-amber-500", "bg-rose-500"];
  const color = colors[safeName.charCodeAt(0) % colors.length];

  if (url) {
    return (
      <img
        src={toCachedMediaUrl(url)}
        alt={safeName}
        style={{ width: size, height: size }}
        className="rounded-full object-cover ring-2 ring-border"
      />
    );
  }
  return (
    <div
      style={{ width: size, height: size, fontSize: size * 0.35 }}
      className={`${color} rounded-full flex items-center justify-center text-white font-bold shrink-0`}
    >
      {initials}
    </div>
  );
}

export function InternalChatPopout({
  currentUserEmail,
  currentUserName,
  initialAgents,
  initialChannelId,
  compactInitial = false,
}: {
  currentUserEmail: string;
  currentUserName: string;
  initialAgents: TeamAgent[];
  initialChannelId?: string | null;
  compactInitial?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [teamAgents, setTeamAgents] = useState<TeamAgent[]>(initialAgents || []);
  const [teammateTasks, setTeammateTasks] = useState<Record<string, string>>({});
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [totalUnread, setTotalUnread] = useState<number>(0);
  const [isShaking, setIsShaking] = useState(false);
  const [showListInCompact, setShowListInCompact] = useState(!compactInitial && !initialChannelId);

  const isBotAgent = (a: TeamAgent) => {
    const em = String(a.email || "").toLowerCase();
    const ro = String(a.rol || "").toLowerCase();
    const no = String(a.nombre || "").toLowerCase();
    return (
      ro === "bot" ||
      ro === "sistema" ||
      em.includes("agent") ||
      em.includes("assistant") ||
      em.includes("system_prompt") ||
      no.includes("asistente") ||
      no.includes("agente whatsapp")
    );
  };

  const getEffectiveStatus = (a: TeamAgent): string => {
    if (!a?.email || a.status === "offline") return "offline";
    if (!a.last_seen_at) return a.status || "online";
    const diff = Date.now() - new Date(a.last_seen_at).getTime();
    if (diff > IDLE_TIMEOUT_MS) return "offline";
    return a.status || "online";
  };

  const sortedDirectAgents = useMemo(() => {
    const myLower = currentUserEmail.toLowerCase();
    return (teamAgents || [])
      .filter((a) => a?.email && a.email.toLowerCase() !== myLower && !isBotAgent(a))
      .sort((a, b) => {
        const stA = getEffectiveStatus(a);
        const stB = getEffectiveStatus(b);
        const scoreA = stA === "online" ? 3 : stA === "busy" ? 2 : stA === "away" ? 1 : 0;
        const scoreB = stB === "online" ? 3 : stB === "busy" ? 2 : stB === "away" ? 1 : 0;
        if (scoreB !== scoreA) return scoreB - scoreA;
        const nA = [a.nombre, a.apellido].filter(Boolean).join(" ") || a.email;
        const nB = [b.nombre, b.apellido].filter(Boolean).join(" ") || b.email;
        return nA.localeCompare(nB);
      });
  }, [teamAgents, currentUserEmail]);

  const resolveChannelSelection = useCallback(
    (chanId: string | null | undefined) => {
      if (!chanId) return null;
      if (chanId === "group_general") {
        return {
          channelId: "group_general",
          channelName: "Chat General del Equipo",
          channelAvatar: null as string | null,
          channelStatus: null as string | null,
          isGroup: true,
        };
      }
      const myLower = currentUserEmail.toLowerCase();
      const matched = (teamAgents || []).find(
        (a) => a?.email && buildDirectChannelId(myLower, a.email) === chanId
      );
      if (matched) {
        const name = [matched.nombre, matched.apellido].filter(Boolean).join(" ") || matched.email;
        const effSt = getEffectiveStatus(matched);
        const taskLbl = effSt === "busy" ? teammateTasks[matched.email.toLowerCase()] : undefined;
        return {
          channelId: chanId,
          channelName: name,
          channelAvatar: matched.avatar_url ? toCachedMediaUrl(matched.avatar_url) : null,
          channelStatus: taskLbl ? `Ocupado · ${taskLbl}` : effSt,
          isGroup: false,
        };
      }
      return {
        channelId: chanId,
        channelName: "Conversación Privada",
        channelAvatar: null,
        channelStatus: null,
        isGroup: false,
      };
    },
    [teamAgents, currentUserEmail]
  );

  const [selectedChat, setSelectedChat] = useState<{
    channelId: string;
    channelName: string;
    channelAvatar?: string | null;
    channelStatus?: string | null;
    isGroup?: boolean;
  } | null>(() => resolveChannelSelection(initialChannelId));

  useEffect(() => {
    if (selectedChat) {
      document.title = `${selectedChat.channelName} — Chat Equipo Sekunet`;
    } else {
      document.title = "Mensajería de Equipo — Sekunet";
    }
  }, [selectedChat]);

  const loadConversations = useCallback(async () => {
    try {
      const res = await fetch("/api/internal-chat/conversations");
      const data = await res.json();
      if (data.success && Array.isArray(data.conversations)) {
        const counts: Record<string, number> = {};
        for (const c of data.conversations) {
          counts[c.channelId] = c.unreadCount || 0;
        }
        setUnreadCounts(counts);
        setTotalUnread(Number(data.totalUnread || 0));
      }
    } catch {}
  }, []);

  useEffect(() => {
    loadConversations();

    const fetchTeam = async () => {
      try {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("email, nombre, apellido, avatar_url, status, last_seen_at, rol")
          .not("rol", "in", "(bot,sistema)")
          .not("email", "in", "(technician_assistant@sekunet.com,whatsapp_agent@sekunet.com,system_prompt@sekunet.com)");
        if (!error && Array.isArray(data)) {
          setTeamAgents(data as TeamAgent[]);
        }
      } catch {}
    };

    const loadTasks = () => {
      fetch("/api/profile/status")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.tasks && typeof d.tasks === "object") {
            setTeammateTasks(d.tasks);
          }
        })
        .catch(() => {});
    };

    fetchTeam();
    loadTasks();

    let lastTeamSync = Date.now();
    const handleFocus = () => {
      if (Date.now() - lastTeamSync > 120000) {
        lastTeamSync = Date.now();
        fetchTeam();
        loadTasks();
        loadConversations();
      }
    };
    window.addEventListener("focus", handleFocus);

    const teamInterval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      lastTeamSync = Date.now();
      fetchTeam();
    }, 180000);

    const unsubAgents = subscribeAgentsRealtime(supabase, (updated) => {
      if (updated?.fullReload) {
        fetchTeam();
        return;
      }
      if (!updated?.email) return;
      const emailLower = updated.email.toLowerCase();
      setTeamAgents((prev) => {
        const idx = prev.findIndex((a) => a.email.toLowerCase() === emailLower);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], ...updated };
          return next;
        }
        return [...prev, updated as TeamAgent];
      });
    });

    const myLower = currentUserEmail.toLowerCase();
    const isChannelForMe = (chId?: string, senderEmail?: string) => {
      if (!chId) return false;
      if (chId === "group_general") return true;
      const sLower = String(senderEmail || "").trim().toLowerCase();
      if (sLower && sLower !== myLower && myLower) {
        return chId === buildDirectChannelId(myLower, sLower);
      }
      return chId.toLowerCase().includes(myLower);
    };

    const unsubOracle = subscribeOracleRealtime((ev) => {
      if (ev.kind === "agent_status" && ev.email) {
        const em = String(ev.email).trim().toLowerCase();
        setTeammateTasks((prev) => {
          const next = { ...prev };
          if (ev.manualTaskLabel && ev.status === "busy") {
            next[em] = ev.manualTaskLabel;
          } else {
            delete next[em];
          }
          return next;
        });
        setTeamAgents((prev) =>
          prev.map((a) =>
            a?.email?.toLowerCase() === em
              ? { ...a, status: ev.status, last_seen_at: new Date(ev.ts || Date.now()).toISOString() }
              : a
          )
        );
        return;
      }

      if (ev.kind === "internal_message") {
        const msg = ev.message as any;
        if (msg && isChannelForMe(msg.channelId, msg.senderEmail)) {
          loadConversations();
        }
        return;
      }

      if (ev.kind === "internal_nudge") {
        const senderLower = String(ev.senderEmail || "").trim().toLowerCase();
        if (senderLower && senderLower !== myLower && isChannelForMe(ev.channelId, senderLower)) {
          setIsShaking(true);
          if (!isMainGeneralChatWindowAlive()) {
            triggerFullscreenMsnNudge();
          }
          setTimeout(() => setIsShaking(false), 900);
        }
      }
    });

    return () => {
      window.removeEventListener("focus", handleFocus);
      clearInterval(teamInterval);
      unsubAgents();
      unsubOracle();
    };
  }, [supabase, currentUserEmail, loadConversations]);

  const selectedRef = useRef(selectedChat);
  selectedRef.current = selectedChat;

  const openChat = (
    channelId: string,
    name: string,
    avatar?: string | null,
    status?: string | null,
    isGroup = false
  ) => {
    setSelectedChat({ channelId, channelName: name, channelAvatar: avatar, channelStatus: status, isGroup });
    setShowListInCompact(false);
    setUnreadCounts((prev) => {
      const copy = { ...prev };
      const cur = copy[channelId] || 0;
      delete copy[channelId];
      setTotalUnread((t) => Math.max(0, t - cur));
      return copy;
    });
  };

  return (
    <div
      className={`h-full w-full flex flex-col bg-card overflow-hidden ${
        isShaking ? "animate-nudge-shake ring-4 ring-amber-500/80" : ""
      }`}
    >
      {/* Cabecera superior de ventana independiente */}
      <div className="px-4 py-2.5 border-b border-border/70 flex items-center justify-between bg-muted/30 shrink-0 gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {compactInitial && !showListInCompact && (
            <button
              type="button"
              onClick={() => setShowListInCompact(true)}
              className="h-8 w-8 rounded-xl bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground grid place-items-center border border-border/60 cursor-pointer shrink-0"
              title="Ver todos los canales y compañeros"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="h-8 w-8 rounded-xl bg-gradient-to-tr from-violet-600 to-indigo-600 text-white grid place-items-center shadow-sm shadow-violet-600/25 shrink-0">
            <Users className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-xs sm:text-sm font-black text-foreground truncate">
                Mensajería Interna
              </h1>
              <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-violet-500/20 text-violet-300 border border-violet-500/30 font-mono shrink-0">
                Ventana externa
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {selectedChat && (
            <button
              type="button"
              onClick={() => openSekunetPopout("chat-interno", { channel: selectedChat.channelId, compact: true, allowMultiple: true })}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-muted/60 hover:bg-muted text-muted-foreground hover:text-foreground border border-border/70 text-[11px] font-semibold transition-colors cursor-pointer"
              title="Abrir otra ventana independiente para este chat"
            >
              <ExternalLink className="h-3.5 w-3.5 text-violet-400" />
              <span className="hidden sm:inline">Otra ventana</span>
            </button>
          )}
        </div>
      </div>

      {/* Cuerpo */}
      <div className="flex-1 flex overflow-hidden min-h-0 bg-background/30">
        {/* Lista de Canales & Compañeros */}
        <div
          className={`border-r border-border/70 flex flex-col bg-card/60 ${
            compactInitial
              ? showListInCompact
                ? "w-full flex"
                : "hidden"
              : selectedChat
              ? "hidden md:flex w-full md:w-72 lg:w-80"
              : "flex w-full md:w-72 lg:w-80"
          }`}
        >
          <div className="p-3 border-b border-border/60 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Canales &amp; Compañeros
            </span>
            {totalUnread > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white font-black text-[10px] shadow-sm">
                {totalUnread} no leídos
              </span>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {/* Canal General */}
            <div
              onClick={() => openChat("group_general", "Chat General del Equipo", null, null, true)}
              className={`p-3 rounded-2xl border cursor-pointer transition-all shadow-xs group ${
                selectedChat?.channelId === "group_general"
                  ? "bg-violet-600/20 border-violet-500 text-violet-200 ring-1 ring-violet-500/40"
                  : "bg-gradient-to-r from-violet-600/15 via-indigo-600/10 to-violet-600/5 border-violet-500/30 hover:border-violet-500/60"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-9 w-9 rounded-xl bg-violet-600 text-white grid place-items-center shrink-0 shadow-sm shadow-violet-600/30">
                    <Users className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-black text-foreground truncate"># General (Equipo)</span>
                      <span className="text-[9px] uppercase font-extrabold px-1.5 py-0.2 rounded bg-violet-500/20 text-violet-300 border border-violet-500/30">
                        Grupal
                      </span>
                    </div>
                    <p className="text-[10px] text-muted-foreground truncate mt-0.5">
                      Canal de todo el equipo
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {(unreadCounts["group_general"] || 0) > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white text-[10px] font-black shadow-sm">
                      {unreadCounts["group_general"]}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openSekunetPopout("chat-interno", { channel: "group_general", compact: true });
                    }}
                    className="h-7 w-7 rounded-lg opacity-0 group-hover:opacity-100 hover:bg-violet-500/20 text-muted-foreground hover:text-violet-300 grid place-items-center transition-all cursor-pointer"
                    title="Abrir # General en ventana aparte"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Directos */}
            <div className="space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-1">
                Mensajes Directos ({sortedDirectAgents.length})
              </span>

              {sortedDirectAgents.map((a) => {
                const n = [a.nombre, a.apellido].filter(Boolean).join(" ") || a.email;
                const effectiveStatus = getEffectiveStatus(a);
                const s = STATUS_LABELS[effectiveStatus] || STATUS_LABELS.offline;
                const peerTask = effectiveStatus === "busy" ? teammateTasks[a.email.toLowerCase()] : undefined;
                const statusLabel = peerTask ? `Ocupado · ${peerTask}` : s.label;
                const channelId = buildDirectChannelId(currentUserEmail, a.email);
                const unread = unreadCounts[channelId] || 0;
                const isSelected = selectedChat?.channelId === channelId;

                return (
                  <div
                    key={a.email}
                    onClick={() => openChat(channelId, n, toCachedMediaUrl(a.avatar_url), peerTask ? statusLabel : effectiveStatus, false)}
                    className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl border transition-all cursor-pointer group ${
                      isSelected
                        ? "bg-violet-600/20 border-violet-500/60 shadow-xs"
                        : "hover:bg-muted/60 border-transparent hover:border-border/60"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="relative shrink-0">
                        <PopoutAvatar url={a.avatar_url} name={n} size={34} />
                        <span className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-card ${s.color}`} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-foreground group-hover:text-violet-400 transition-colors truncate leading-tight">
                          {n}
                        </p>
                        <p className="text-[10px] text-muted-foreground truncate leading-tight mt-0.5" title={statusLabel}>
                          {statusLabel}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {unread > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white text-[10px] font-black shadow-sm">
                          {unread}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openSekunetPopout("chat-interno", { channel: channelId, compact: true });
                        }}
                        className="h-7 w-7 rounded-lg opacity-0 group-hover:opacity-100 hover:bg-violet-500/15 text-muted-foreground hover:text-violet-400 grid place-items-center transition-all cursor-pointer"
                        title={`Abrir chat con ${n} en ventana aparte`}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Conversación Activa */}
        <div
          className={`flex-1 flex flex-col min-w-0 ${
            compactInitial
              ? showListInCompact
                ? "hidden"
                : "flex"
              : !selectedChat
              ? "hidden md:flex items-center justify-center bg-card/30 p-8 text-center"
              : "flex"
          }`}
        >
          {selectedChat ? (
            <InternalChatView
              channelId={selectedChat.channelId}
              channelName={selectedChat.channelName}
              channelAvatar={selectedChat.channelAvatar}
              channelStatus={selectedChat.channelStatus}
              isGroup={selectedChat.isGroup}
              currentUserEmail={currentUserEmail}
              currentUserName={currentUserName}
              onBack={() => {
                if (compactInitial) setShowListInCompact(true);
                else setSelectedChat(null);
              }}
              onNewMessageSent={() => loadConversations()}
              isExpanded={true}
            />
          ) : (
            <div className="max-w-md mx-auto space-y-3 p-6 text-center">
              <div className="h-16 w-16 rounded-3xl bg-violet-600/15 border border-violet-500/30 text-violet-400 grid place-items-center mx-auto shadow-inner">
                <MessageSquare className="h-8 w-8" />
              </div>
              <h3 className="text-base font-bold text-foreground">Mensajería de Equipo</h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Selecciona el chat general o cualquier compañero a la izquierda, o usa el ícono de ventana externa para abrir cada conversación por separado.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
