"use client";

import { Suspense, useState, useRef, useEffect, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import {
  Inbox, Wrench, FolderKanban, ShieldCheck, User, Bot,
  X, Camera, Lock, Eye, EyeOff, ChevronUp, ChevronDown, LogOut,
  Moon, Sun, Monitor, Users, Activity, Calendar, Clock,
  Search, Square, Play, CheckCircle2, MessageSquare,
  Plus, RefreshCw, SlidersHorizontal, ArrowUpRight, RotateCcw,
  ArrowUpDown, Hash, ChevronRight, Mail,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { subscribeAgentsRealtime } from "@/lib/cases-realtime-bus";
import { subscribeOracleRealtime } from "@/lib/oracle-realtime-client";
import { toast } from "sonner";
import { useTheme } from "next-themes";
import { toCachedMediaUrl } from "@/lib/media-proxy";
import { logActivity, flushPendingManualLogs } from "@/lib/activity-client";
import {
  getManualTaskStorageKey,
  normalizeAgentEmail,
  readScopedManualTask,
  readScopedStoppedTask,
  removeScopedManualTask,
  removeScopedStoppedTask,
  writeScopedManualTask,
  writeScopedStoppedTask,
  type StoredManualTask,
} from "@/lib/manual-task-storage";
import { computeUnifiedActivityMetrics } from "@/lib/activity-engine";
import { SmartInboxBadge } from "@/components/smart-inbox-badge";
import { N2Badge } from "@/components/n2-badge";
import { ModalMyActivity } from "@/components/modal-my-activity";
import { ModalAgenda } from "@/components/modal-agenda";
import { MisGarantiasModal } from "@/components/mis-garantias-modal";
import { InternalChatView } from "@/components/internal-chat/internal-chat-view";
import { buildDirectChannelId } from "@/lib/internal-chat-types";
import type { AgendaEvent, AgendaTask } from "@/app/api/agenda/route";
import {
  ManualTasksManagerModal,
  type ManualTaskItem,
  getTaskIconComponent,
  getTaskIconColor,
} from "@/components/admin/manual-tasks-manager-modal";

export interface OnlineAgent {
  email: string;
  nombre: string | null;
  apellido: string | null;
  avatar_url?: string | null;
  status?: string | null;
  last_seen_at?: string | null;
  rol?: string | null;
}

export interface MobileAgentData {
  email: string;
  nombre: string | null;
  apellido: string | null;
  rol: string;
  avatar_url?: string | null;
  status?: string | null;
}

export interface MobileBottomNavProps {
  isAdmin: boolean;
  adminHref?: string;
  agentName: string;
  avatarUrl: string | null;
  agent?: MobileAgentData;
  onlineAgents?: OnlineAgent[];
  canViewSmartInbox?: boolean;
  canViewSoporteAvanzado?: boolean;
  canViewMiGestion?: boolean;
  canViewInboxPrincipal?: boolean;
  canViewCorreo?: boolean;
  canViewActivityTracker?: boolean;
  canViewAgenda?: boolean;
  canViewMisGarantias?: boolean;
  canCreateGarantias?: boolean;
  canEditGarantias?: boolean;
  canManageManualTasks?: boolean;
  canViewInternalChat?: boolean;
  smartCount?: number;
  n2Count?: number;
}

const FALLBACK_MANUAL_TASKS: ManualTaskItem[] = [
  { id: "diagnostico", label: "Diagnóstico", category: "Servicio de Taller", subcategory: "Diagnóstico", iconName: "Wrench", color: "amber" },
  { id: "reparacion", label: "Reparación", category: "Servicio de Taller", subcategory: "Reparación", iconName: "Hammer", color: "sky" },
  { id: "ir_a_bodega", label: "Ir a Bodega", category: "Gestión del Taller", subcategory: "Bodega e Inventario", iconName: "Package", color: "orange" },
  { id: "limpieza_taller", label: "Limpieza de taller", category: "Gestión del Taller", subcategory: "Acondicionamiento del Área", iconName: "Sparkles", color: "emerald" },
  { id: "almuerzo", label: "Almuerzo", category: "Descansos", subcategory: "Tiempo de Descanso", iconName: "Utensils", color: "amber" },
  { id: "bano", label: "Baño", category: "Pausa Sanitaria", subcategory: "Pausa Sanitaria", iconName: "Bath", color: "cyan" },
  { id: "ventanilla", label: "Ventanilla", category: "Soporte", subcategory: "Presencial", iconName: "ReceptionDesk", color: "emerald" },
  { id: "reunion", label: "Reunión", category: "Control Administrativo", subcategory: "Informes y Documentación", iconName: "Users", color: "indigo" },
];

const IDLE_TIMEOUT_MS = 15 * 60 * 1000;

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  online:  { label: "En línea",     color: "bg-emerald-500" },
  away:    { label: "Ausente",      color: "bg-amber-400" },
  busy:    { label: "Atendiendo",   color: "bg-rose-500" },
  offline: { label: "Desconectado", color: "bg-zinc-400" },
};

function isBotAgent(a: OnlineAgent | null | undefined): boolean {
  if (!a) return true;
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
}

function getEffectiveAgentStatus(a: OnlineAgent | null | undefined): string {
  if (!a || !a.email) return "offline";
  if (a.status === "offline") return "offline";
  if (!a.last_seen_at) return a.status || "online";
  const diff = Date.now() - new Date(a.last_seen_at).getTime();
  if (diff > IDLE_TIMEOUT_MS) return "offline";
  return a.status || "online";
}

function fmtElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function NavAvatar({ url, name, size = 24 }: { url?: string | null; name?: string | null; size?: number }) {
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
  const cachedUrl = toCachedMediaUrl(url);
  if (cachedUrl) {
    return <img src={cachedUrl} alt={safeName} style={{ width: size, height: size }} className="rounded-full object-cover shrink-0" />;
  }
  return (
    <div style={{ width: size, height: size, fontSize: size * 0.38 }} className={`${color} rounded-full flex items-center justify-center text-white font-bold shrink-0`}>
      {initials}
    </div>
  );
}

export function MobileBottomNav(props: MobileBottomNavProps) {
  return (
    <Suspense fallback={null}>
      <MobileBottomNavInner {...props} />
    </Suspense>
  );
}

function MobileBottomNavInner({
  isAdmin,
  adminHref = "/admin",
  agentName,
  avatarUrl,
  agent,
  onlineAgents,
  canViewSmartInbox = true,
  canViewSoporteAvanzado = true,
  canViewMiGestion = true,
  canViewInboxPrincipal = true,
  canViewCorreo = false,
  canViewActivityTracker = true,
  canViewAgenda = true,
  canViewMisGarantias = true,
  canCreateGarantias = true,
  canEditGarantias = true,
  canManageManualTasks = false,
  canViewInternalChat = true,
  smartCount = 0,
  n2Count = 0,
}: MobileBottomNavProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);
  const propEmail = normalizeAgentEmail(agent?.email);
  const [fallbackEmail, setFallbackEmail] = useState("");
  useEffect(() => {
    if (propEmail) return;
    let active = true;
    supabase.auth.getUser().then(({ data }) => {
      if (active && data?.user?.email) {
        setFallbackEmail(normalizeAgentEmail(data.user.email));
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [propEmail, supabase]);
  const agentEmail = propEmail || fallbackEmail;

  const [profileOpen, setProfileOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"profile" | "activity" | "team" | "agenda">("activity");
  const [hasLiveChatOpen, setHasLiveChatOpen] = useState(false);
  const [explicitChatOpen, setExplicitChatOpen] = useState<boolean | null>(null);
  const [liveTask, setLiveTask] = useState<StoredManualTask | null>(null);
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const [totalChatUnread, setTotalChatUnread] = useState(0);
  const [stoppingQuickTask, setStoppingQuickTask] = useState(false);

  const isInboxRoute =
    pathname.startsWith("/inbox") ||
    pathname.startsWith("/mi-gestion") ||
    pathname.startsWith("/soporte-avanzado") ||
    pathname.startsWith("/smart-inbox");

  useEffect(() => {
    setExplicitChatOpen(null);
    const syncChatState = (ev?: Event) => {
      const detail = (ev as CustomEvent | undefined)?.detail;
      if (detail && typeof detail.open === "boolean") {
        setExplicitChatOpen(detail.open);
        setHasLiveChatOpen(detail.open);
        return;
      }
      if (typeof window !== "undefined") {
        setHasLiveChatOpen(Boolean((window as any).__CURRENT_OPEN_CASE_ID__));
      }
    };
    syncChatState();
    window.addEventListener("sek-open-case-change", syncChatState);
    return () => window.removeEventListener("sek-open-case-change", syncChatState);
  }, [pathname]);

  const lastLiveSyncAtRef = useRef(0);

  // Sincronización en tiempo real de la labor manual activa + no leídos incluso cuando el drawer está cerrado
  // En escritorio (>= 1024px) SidebarUserPanel ya gestiona estas consultas; evitar duplicar ráfagas HTTP.
  const syncLiveSummaryFromServer = useCallback(async (force = false) => {
    if (!agentEmail) return;
    if (typeof window !== "undefined" && window.innerWidth >= 1024) return;
    const now = Date.now();
    if (!force && now - lastLiveSyncAtRef.current < 10000) return;
    lastLiveSyncAtRef.current = now;
    try {
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
      const [tlRes, chatRes] = await Promise.all([
        fetch(`/api/activity/timeline?agent=${encodeURIComponent(agentEmail)}&date=${today}&lastMinutes=540&_t=${Date.now()}`, { cache: "no-store" }),
        canViewInternalChat
          ? fetch(`/api/internal-chat/conversations?_t=${Date.now()}`, { cache: "no-store" })
          : Promise.resolve(null),
      ]);

      if (tlRes.ok) {
        const data = await tlRes.json().catch(() => null);
        const sorted = Array.isArray(data?.timeline) ? data.timeline.filter((t: any) => Boolean(t.created_at)) : [];
        const lastManual = sorted.find((it: any) => {
          const act = (it.action || "").toLowerCase();
          return (act.startsWith("inició:") || act.startsWith("inicio:") || act.startsWith("terminó:") || act.startsWith("termino:")) && (it.metadata?.manual || it.metadata?.task);
        });
        if (lastManual) {
          const act = (lastManual.action || "").toLowerCase();
          const startMs = new Date(lastManual.created_at).getTime();
          if (act.startsWith("terminó:") || act.startsWith("termino:")) {
            const localCur = readScopedManualTask(agentEmail);
            if (!localCur?.start || startMs >= localCur.start - 15000) {
              setLiveTask(null);
              removeScopedManualTask(agentEmail);
            }
          } else {
            const hasEnd = sorted.some((it: any) => {
              const a = (it.action || "").toLowerCase();
              return (a.startsWith("terminó:") || a.startsWith("termino:")) && new Date(it.created_at).getTime() > startMs;
            });
            const sameDay = new Date(startMs).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" }) === today;
            if (!hasEnd && sameDay && Date.now() - startMs < 8 * 60 * 60 * 1000) {
              const label = lastManual.metadata?.task || lastManual.metadata?.label || lastManual.action.replace(/^inici[oó]:\s*/i, "").trim();
              const restored: StoredManualTask = {
                type: lastManual.category || "Labores manuales",
                label,
                subcategory: lastManual.metadata?.subcategory,
                start: startMs,
                agentEmail,
              };
              setLiveTask(restored);
              writeScopedManualTask(agentEmail, restored);
            } else {
              setLiveTask(null);
              removeScopedManualTask(agentEmail);
            }
          }
        }
      }

      if (chatRes && chatRes.ok) {
        const chatData = await chatRes.json().catch(() => null);
        if (typeof chatData?.totalUnread === "number") {
          setTotalChatUnread(chatData.totalUnread);
        }
      }
    } catch {}
  }, [agentEmail, canViewInternalChat]);

  useEffect(() => {
    if (!agentEmail) return;
    setLiveTask(readScopedManualTask(agentEmail));
    syncLiveSummaryFromServer();

    const scopedKey = getManualTaskStorageKey(agentEmail);
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key === scopedKey) {
        setLiveTask(readScopedManualTask(agentEmail));
      }
    };
    const handleCustomLocal = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.email && normalizeAgentEmail(detail.email) !== agentEmail) return;
      setLiveTask(detail?.task || null);
    };
    const handleResume = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      syncLiveSummaryFromServer();
    };

    window.addEventListener("storage", handleStorage);
    window.addEventListener("sek-mobile-manual-task-sync", handleCustomLocal);
    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleResume);

    const syncChannel = supabase
      .channel(`sek_manual_task_sync_${agentEmail}`)
      .on("broadcast", { event: "manual_task_change" }, (payload: any) => {
        const data = payload?.payload;
        if (!data) return;
        if (data.action === "stop") {
          setLiveTask(null);
          removeScopedManualTask(agentEmail);
        } else if (data.action === "start" && data.task) {
          if (data.task.agentEmail && normalizeAgentEmail(data.task.agentEmail) !== agentEmail) return;
          const cleanTask = { ...data.task, agentEmail };
          setLiveTask(cleanTask);
          writeScopedManualTask(agentEmail, cleanTask);
        }
      })
      .subscribe();

    const unsubOracle = subscribeOracleRealtime((ev) => {
      if (ev.kind === "agent_status" && ev.email && normalizeAgentEmail(ev.email) === agentEmail) {
        if (!ev.manualTaskLabel || ev.status !== "busy") {
          setLiveTask(null);
          removeScopedManualTask(agentEmail);
        } else {
          setLiveTask((prev) => {
            if (prev?.label === ev.manualTaskLabel) return prev;
            const next: StoredManualTask = {
              type: prev?.type || "Labores manuales",
              label: ev.manualTaskLabel!,
              start: ev.ts || Date.now(),
              agentEmail,
            };
            writeScopedManualTask(agentEmail, next);
            return next;
          });
        }
      } else if (ev.kind === "internal_message" && canViewInternalChat) {
        const msg = ev.message as any;
        const sLower = normalizeAgentEmail(msg?.senderEmail);
        if (sLower && sLower !== agentEmail && (msg?.channelId === "group_general" || String(msg?.channelId || "").toLowerCase().includes(agentEmail))) {
          setTotalChatUnread((c) => c + 1);
        }
      }
    });

    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("sek-mobile-manual-task-sync", handleCustomLocal);
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
      supabase.removeChannel(syncChannel);
      unsubOracle();
    };
  }, [agentEmail, supabase, syncLiveSummaryFromServer, canViewInternalChat]);

  useEffect(() => {
    if (!liveTask) {
      setLiveElapsedMs(0);
      return;
    }
    setLiveElapsedMs(Math.max(0, Date.now() - liveTask.start));
    const timer = setInterval(() => {
      setLiveElapsedMs(Math.max(0, Date.now() - liveTask.start));
    }, 1000);
    return () => clearInterval(timer);
  }, [liveTask]);

  const quickStopActiveTask = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!liveTask || !agentEmail || stoppingQuickTask) return;
    setStoppingQuickTask(true);
    const taskToStop = liveTask;
    setLiveTask(null);
    writeScopedStoppedTask(agentEmail, { label: taskToStop.label, stoppedAt: Date.now() });
    removeScopedManualTask(agentEmail);

    window.dispatchEvent(new CustomEvent("sek-mobile-manual-task-sync", { detail: { email: agentEmail, task: null } }));

    fetch("/api/profile/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "online", email: agentEmail, manualTaskLabel: null }),
    }).catch(() => {});

    const now = Date.now();
    const taskDate = new Date(taskToStop.start).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
    const todayDate = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
    const duration = taskDate === todayDate ? Math.max(0, now - taskToStop.start) : 0;

    if (duration > 0) {
      const min = Math.floor(duration / 60000);
      const sec = Math.round((duration % 60000) / 1000);
      logActivity({
        agent_email: agentEmail,
        agent_name: agentName || agentEmail,
        action: `Terminó: ${taskToStop.label} (${min}min ${sec}s)`,
        category: taskToStop.type || "Labores manuales",
        duration_ms: duration,
        metadata: {
          manual: true,
          task: taskToStop.label,
          subcategory: taskToStop.subcategory,
          duration_seconds: Math.round(duration / 1000),
          source: "mobile",
        },
      });
    }

    try {
      supabase.channel(`sek_manual_task_sync_${agentEmail}`).send({
        type: "broadcast",
        event: "manual_task_change",
        payload: { action: "stop" },
      });
    } catch {}

    toast.success(`Labor finalizada: ${taskToStop.label}`);
    setTimeout(() => setStoppingQuickTask(false), 350);
  };

  const hasChatOpen =
    isInboxRoute &&
    (explicitChatOpen !== null ? explicitChatOpen : (searchParams.has("c") || hasLiveChatOpen));

  const navItems = [
    ...(canViewSmartInbox ? [{ href: "/smart-inbox", label: "Smart", icon: Bot, badgeType: "smart" as const }] : []),
    ...(canViewSoporteAvanzado ? [{ href: "/soporte-avanzado", label: "Soporte", icon: Wrench, badgeType: "n2" as const }] : []),
    ...(canViewMiGestion ? [{ href: "/mi-gestion", label: "Gestión", icon: FolderKanban, badgeType: null }] : []),
    ...(canViewInboxPrincipal ? [{ href: "/inbox", label: "Bandeja", icon: Inbox, badgeType: null }] : []),
    ...(canViewCorreo ? [{ href: "/correo", label: "Correo", icon: Mail, badgeType: null }] : []),
    ...(isAdmin ? [{ href: adminHref, label: "Admin", icon: ShieldCheck, badgeType: null }] : []),
  ];

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");

  const openHubTab = (t: "profile" | "activity" | "team" | "agenda") => {
    setDrawerTab(t);
    setProfileOpen(true);
  };

  return (
    <>
      {/* ── Barra en vivo de Labor Activa sobre navegación inferior (visible sin abrir Hub) ── */}
      {liveTask && !hasChatOpen && !profileOpen && (
        <div className="lg:hidden shrink-0 border-t border-emerald-500/30 bg-emerald-500/10 backdrop-blur-md px-3 py-1.5 flex items-center justify-between gap-2 z-30">
          <button
            type="button"
            onClick={() => openHubTab("activity")}
            className="flex items-center gap-2 min-w-0 flex-1 text-left"
          >
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
            <span className="text-xs font-bold text-foreground truncate">{liveTask.label}</span>
            <span className="text-[11px] font-mono font-black text-emerald-600 dark:text-emerald-400 tabular-nums shrink-0">
              {fmtElapsed(liveElapsedMs)}
            </span>
          </button>
          <button
            type="button"
            onClick={quickStopActiveTask}
            disabled={stoppingQuickTask}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold shrink-0 active:scale-95 transition-all"
          >
            <Square className="h-2.5 w-2.5 fill-white" />
            Finalizar
          </button>
        </div>
      )}

      {/* ── Bottom navigation bar compacta y premium (en tablets md+ siempre visible porque la lista está al lado) ── */}
      <nav
        className={cn(
          "lg:hidden shrink-0 border-t border-border/80 bg-card/95 backdrop-blur-xl px-safe transition-all z-30",
          hasChatOpen && "max-md:hidden"
        )}
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
        aria-label="Navegación principal"
      >
        <div className="flex items-center justify-around px-1 pt-1 pb-1">
          {navItems.map(({ href, label, icon: Icon, badgeType }) => {
            const active = isActive(href);
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  "flex-1 min-w-0 flex flex-col items-center gap-0.5 px-1 py-1 rounded-xl transition-all touch-target",
                  active
                    ? "text-brand-700 dark:text-brand-300"
                    : "text-muted-foreground active:scale-95"
                )}
                aria-current={active ? "page" : undefined}
              >
                <div
                  className={cn(
                    "relative flex items-center justify-center w-10 h-7 rounded-full transition-all",
                    active && "bg-brand-100 dark:bg-brand-900/40"
                  )}
                >
                  <Icon className={cn("h-[18px] w-[18px]", active && "stroke-[2.4]")} />
                  {badgeType === "smart" && (
                    <span className="absolute -top-1 -right-1 scale-[0.78] origin-top-right pointer-events-none">
                      <SmartInboxBadge initialCount={smartCount} />
                    </span>
                  )}
                  {badgeType === "n2" && (
                    <span className="absolute -top-1 -right-1 scale-[0.78] origin-top-right pointer-events-none">
                      <N2Badge initialCount={n2Count} />
                    </span>
                  )}
                </div>
                <span className={cn("text-[10px] leading-tight truncate max-w-full", active ? "font-bold" : "font-medium")}>
                  {label}
                </span>
              </Link>
            );
          })}

          {/* Hub Operativo (Labores, Equipo, Perfil, Agenda) */}
          <button
            type="button"
            onClick={() => openHubTab(liveTask ? "activity" : "activity")}
            className={cn(
              "flex-1 min-w-0 flex flex-col items-center gap-0.5 px-1 py-1 rounded-xl transition-all touch-target",
              profileOpen
                ? "text-brand-700 dark:text-brand-300"
                : "text-muted-foreground active:scale-95"
            )}
          >
            <div
              className={cn(
                "relative flex items-center justify-center w-10 h-7 rounded-full transition-all",
                profileOpen && "bg-brand-100 dark:bg-brand-900/40"
              )}
            >
              {toCachedMediaUrl(avatarUrl) ? (
                <img src={toCachedMediaUrl(avatarUrl)!} alt="" className="h-5 w-5 rounded-full object-cover" />
              ) : (
                <User className="h-[18px] w-[18px]" />
              )}
              {totalChatUnread > 0 ? (
                <span className="absolute -top-1 right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-violet-600 text-white text-[9px] font-black flex items-center justify-center ring-2 ring-card">
                  {totalChatUnread > 9 ? "9+" : totalChatUnread}
                </span>
              ) : liveTask ? (
                <span
                  className="absolute top-0 right-1.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-card animate-pulse"
                  title="Labor manual en curso"
                />
              ) : null}
            </div>
            <span className={cn("text-[10px] leading-tight truncate max-w-full", profileOpen ? "font-bold" : "font-medium")}>
              Mi Hub
            </span>
          </button>
        </div>
      </nav>

      {/* ── Mobile Unified Account & Operations Drawer ── */}
      {profileOpen && typeof document !== "undefined" && createPortal(
        <MobileProfileDrawer
          agent={agent}
          agentName={agentName}
          avatarUrl={avatarUrl}
          onlineAgents={onlineAgents || []}
          onClose={() => setProfileOpen(false)}
          isAdmin={isAdmin}
          adminHref={adminHref}
          canViewActivityTracker={canViewActivityTracker}
          canViewAgenda={canViewAgenda}
          canViewMisGarantias={canViewMisGarantias}
          canCreateGarantias={canCreateGarantias}
          canEditGarantias={canEditGarantias}
          canManageManualTasks={canManageManualTasks}
          canViewInternalChat={canViewInternalChat}
          defaultTab={drawerTab}
          onManualTaskChange={(task) => setLiveTask(task)}
          onUnreadCountChange={(n) => setTotalChatUnread(n)}
        />,
        document.body
      )}
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════════
   Mobile Unified Account & Operations Drawer (Tiempo real & gestión completa)
   ═══════════════════════════════════════════════════════════════════════════════ */

export function MobileProfileDrawer({
  agent,
  agentName,
  avatarUrl,
  onlineAgents,
  onClose,
  isAdmin = false,
  adminHref = "/admin",
  canViewActivityTracker = true,
  canViewAgenda = true,
  canViewMisGarantias = true,
  canCreateGarantias = true,
  canEditGarantias = true,
  canManageManualTasks = false,
  canViewInternalChat = true,
  defaultTab = "activity",
  onManualTaskChange,
  onUnreadCountChange,
}: {
  agent?: MobileAgentData;
  agentName: string;
  avatarUrl: string | null;
  onlineAgents: OnlineAgent[];
  onClose: () => void;
  isAdmin?: boolean;
  adminHref?: string;
  canViewActivityTracker?: boolean;
  canViewAgenda?: boolean;
  canViewMisGarantias?: boolean;
  canCreateGarantias?: boolean;
  canEditGarantias?: boolean;
  canManageManualTasks?: boolean;
  canViewInternalChat?: boolean;
  defaultTab?: "profile" | "activity" | "team" | "agenda";
  onManualTaskChange?: (task: StoredManualTask | null) => void;
  onUnreadCountChange?: (total: number) => void;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { theme, setTheme } = useTheme();
  const propEmail = normalizeAgentEmail(agent?.email);
  const [fallbackEmail, setFallbackEmail] = useState("");
  useEffect(() => {
    if (propEmail) return;
    let active = true;
    supabase.auth.getUser().then(({ data }) => {
      if (active && data?.user?.email) {
        setFallbackEmail(normalizeAgentEmail(data.user.email));
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [propEmail, supabase]);
  const agentEmail = propEmail || fallbackEmail;
  const fullName = agentName || agentEmail.split("@")[0] || "Usuario";
  const orderStorageKey = useMemo(
    () => `sek_manual_tasks_order_${agentEmail || "default"}`,
    [agentEmail]
  );

  const [tab, setTab] = useState<"profile" | "activity" | "team" | "agenda">(defaultTab);
  const [status, setStatus] = useState(
    agent?.status === "busy" ? "busy" : agent?.status === "away" ? "away" : agent?.status === "offline" ? "offline" : "online"
  );
  const [localAvatar, setLocalAvatar] = useState(avatarUrl);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [pwd, setPwd] = useState("");
  const [pwd2, setPwd2] = useState("");
  const [showPwdVal, setShowPwdVal] = useState(false);
  const [showPwd2Val, setShowPwd2Val] = useState(false);
  const [savingPwd, setSavingPwd] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Activity & Labores Manuales state
  const [manualTask, setManualTask] = useState<StoredManualTask | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [manualTasksList, setManualTasksList] = useState<ManualTaskItem[]>(() => {
    if (typeof window === "undefined") return FALLBACK_MANUAL_TASKS;
    try {
      const saved = localStorage.getItem("sek_manual_tasks_list");
      const parsed = saved ? JSON.parse(saved) : null;
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : FALLBACK_MANUAL_TASKS;
    } catch {
      return FALLBACK_MANUAL_TASKS;
    }
  });
  const [customTaskOrder, setCustomTaskOrder] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = localStorage.getItem(`sek_manual_tasks_order_${agentEmail || "default"}`);
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [isReorderingTasks, setIsReorderingTasks] = useState(false);
  const [taskSearch, setTaskSearch] = useState("");
  const [taskCategoryFilter, setTaskCategoryFilter] = useState<string>("all");
  const [myMetrics, setMyMetrics] = useState<any>(null);
  const [loadingMetrics, setLoadingMetrics] = useState(false);
  const isStoppingRef = useRef(false);
  const stoppedTombstoneRef = useRef<{ label: string; stoppedAt: number } | null>(null);
  const reorderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Live Team & Internal Chat state
  const [teamAgents, setTeamAgents] = useState<OnlineAgent[]>(() => onlineAgents || []);
  const [teammateTasks, setTeammateTasks] = useState<Record<string, string>>({});
  const [chatUnreadCounts, setChatUnreadCounts] = useState<Record<string, number>>({});
  const [totalChatUnread, setTotalChatUnread] = useState(0);
  const [activeChatChannel, setActiveChatChannel] = useState<{
    channelId: string;
    name: string;
    avatar?: string | null;
    status?: string | null;
    isGroup?: boolean;
  } | null>(null);

  // Modals
  const [showActivityModal, setShowActivityModal] = useState(false);
  const [showAgendaModal, setShowAgendaModal] = useState(false);
  const [showMisGarantiasModal, setShowMisGarantiasModal] = useState(false);
  const [showManualTasksManagerModal, setShowManualTasksManagerModal] = useState(false);

  // Quick Agenda
  const [agendaTasks, setAgendaTasks] = useState<AgendaTask[]>([]);
  const [agendaEvents, setAgendaEvents] = useState<AgendaEvent[]>([]);
  const [loadingAgenda, setLoadingAgenda] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [creatingTask, setCreatingTask] = useState(false);

  const st = STATUS_LABELS[status] || STATUS_LABELS.offline;

  // Cargar tombstone previo
  useEffect(() => {
    const saved = readScopedStoppedTask(agentEmail);
    if (saved) stoppedTombstoneRef.current = saved;
  }, [agentEmail]);

  const fetchMetrics = useCallback(async (force = false) => {
    if (!agentEmail || !canViewActivityTracker) return;
    setLoadingMetrics(true);
    try {
      const todayCR = new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
      const res = await fetch(
        `/api/activity/timeline?agent=${encodeURIComponent(agentEmail)}&date=${todayCR}&metrics=only${force ? "&force=true" : ""}&_t=${Date.now()}`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const d = await res.json();
      const serverMetrics = d?.totalActiveTime !== undefined || d?.totalWorkdayTime !== undefined ? d : d?.metrics;
      if (serverMetrics) {
        setMyMetrics(serverMetrics);
      } else if (Array.isArray(d?.timeline) && d.timeline.length > 0) {
        const computed = computeUnifiedActivityMetrics(d.timeline, { toleranceMinutes: 3 });
        setMyMetrics({
          totalActiveTime: computed.masterBuckets.Productivo.formattedTime,
          totalActiveMs: computed.masterBuckets.Productivo.durationMs,
          targetDailyHours: computed.targetDailyHours || 10,
          firstLoginTime: computed.firstLoginTime,
          lastLogoutTime: computed.lastLogoutTime,
          productivityScore: computed.productivityScore,
          compliancePercent: computed.compliancePercent,
        });
      }
    } catch {} finally {
      setLoadingMetrics(false);
    }
  }, [agentEmail, canViewActivityTracker]);

  const fetchManualTasks = useCallback(async () => {
    if (!agentEmail) return;
    try {
      const res = await fetch(`/api/activity/manual-tasks?email=${encodeURIComponent(agentEmail)}&_t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.tasks) && data.tasks.length > 0) {
        setManualTasksList(data.tasks);
        try {
          localStorage.setItem("sek_manual_tasks_list", JSON.stringify(data.tasks));
        } catch {}
      }
      if (Array.isArray(data?.customOrder) && data.customOrder.length > 0) {
        setCustomTaskOrder(data.customOrder);
        try {
          localStorage.setItem(orderStorageKey, JSON.stringify(data.customOrder));
        } catch {}
      }
    } catch {}
  }, [agentEmail, orderStorageKey]);

  const fetchTeamAndStatus = useCallback(async () => {
    try {
      const [{ data }, stRes, convRes] = await Promise.all([
        supabase
          .from("sek_agent_config")
          .select("email, nombre, apellido, avatar_url, status, last_seen_at, rol")
          .not("rol", "in", "(bot,sistema)")
          .not("email", "in", "(technician_assistant@sekunet.com,whatsapp_agent@sekunet.com,system_prompt@sekunet.com)"),
        fetch("/api/profile/status", { cache: "no-store" }).catch(() => null),
        canViewInternalChat ? fetch(`/api/internal-chat/conversations?_t=${Date.now()}`, { cache: "no-store" }).catch(() => null) : Promise.resolve(null),
      ]);

      if (Array.isArray(data)) {
        setTeamAgents(data as OnlineAgent[]);
        const me = (data as OnlineAgent[]).find((a) => normalizeAgentEmail(a.email) === agentEmail);
        if (me?.status) setStatus(me.status);
      }

      if (stRes && stRes.ok) {
        const stJson = await stRes.json().catch(() => null);
        if (stJson?.tasks && typeof stJson.tasks === "object") {
          setTeammateTasks(stJson.tasks);
        }
      }

      if (convRes && convRes.ok) {
        const convJson = await convRes.json().catch(() => null);
        if (Array.isArray(convJson?.conversations)) {
          const map: Record<string, number> = {};
          let tot = 0;
          for (const c of convJson.conversations) {
            map[c.channelId] = Number(c.unreadCount || 0);
            tot += Number(c.unreadCount || 0);
          }
          setChatUnreadCounts(map);
          setTotalChatUnread(tot);
          onUnreadCountChange?.(tot);
        }
      }
    } catch {}
  }, [supabase, agentEmail, canViewInternalChat, onUnreadCountChange]);

  const fetchAgenda = useCallback(async () => {
    if (!canViewAgenda) return;
    setLoadingAgenda(true);
    try {
      const res = await fetch("/api/agenda", { cache: "no-store" });
      if (!res.ok) return;
      const d = await res.json();
      if (Array.isArray(d?.tasks)) setAgendaTasks(d.tasks);
      if (Array.isArray(d?.events)) setAgendaEvents(d.events);
    } catch {} finally {
      setLoadingAgenda(false);
    }
  }, [canViewAgenda]);

  // Suscripciones en tiempo real completas para el Hub móvil
  useEffect(() => {
    if (!agentEmail) return;
    const localInitial = readScopedManualTask(agentEmail);
    if (localInitial) setManualTask(localInitial);

    flushPendingManualLogs(agentEmail).catch(() => {});
    fetchManualTasks();
    fetchTeamAndStatus();

    const checkServerTimeline = async () => {
      try {
        const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
        const res = await fetch(`/api/activity/timeline?agent=${encodeURIComponent(agentEmail)}&date=${today}&lastMinutes=540&_t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        const timeline = Array.isArray(data?.timeline) ? data.timeline : [];
        const sorted = [...timeline].filter((t: any) => Boolean(t.created_at));
        const lastManual = sorted.find((it: any) => {
          const act = (it.action || "").toLowerCase();
          return (act.startsWith("inició:") || act.startsWith("inicio:") || act.startsWith("terminó:") || act.startsWith("termino:")) && (it.metadata?.manual || it.metadata?.task);
        });
        if (!lastManual) return;
        const act = (lastManual.action || "").toLowerCase();
        const startMs = new Date(lastManual.created_at).getTime();
        if (act.startsWith("terminó:") || act.startsWith("termino:")) {
          const localCur = readScopedManualTask(agentEmail);
          if (!localCur?.start || startMs >= localCur.start - 15000) {
            setManualTask(null);
            removeScopedManualTask(agentEmail);
            onManualTaskChange?.(null);
          }
        } else {
          const hasEnd = sorted.some((it: any) => {
            const a = (it.action || "").toLowerCase();
            return (a.startsWith("terminó:") || a.startsWith("termino:")) && new Date(it.created_at).getTime() > startMs;
          });
          const label = lastManual.metadata?.task || lastManual.metadata?.label || lastManual.action.replace(/^inici[oó]:\s*/i, "").trim();
          const stopped = stoppedTombstoneRef.current;
          const wasRecentlyStopped = Boolean(stopped && stopped.label.toLowerCase() === label.toLowerCase() && (startMs <= stopped.stoppedAt || Date.now() - stopped.stoppedAt < 60000));
          const sameDay = new Date(startMs).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" }) === today;
          if (hasEnd || !sameDay || wasRecentlyStopped || Date.now() - startMs > 8 * 60 * 60 * 1000) {
            setManualTask(null);
            removeScopedManualTask(agentEmail);
            onManualTaskChange?.(null);
          } else {
            const restored: StoredManualTask = {
              type: lastManual.category || "Labores manuales",
              label,
              subcategory: lastManual.metadata?.subcategory,
              start: startMs,
              agentEmail,
            };
            setManualTask(restored);
            writeScopedManualTask(agentEmail, restored);
            onManualTaskChange?.(restored);
          }
        }
      } catch {}
    };

    checkServerTimeline();

    const syncChannel = supabase
      .channel(`sek_manual_task_sync_${agentEmail}`)
      .on("broadcast", { event: "manual_task_change" }, (payload: any) => {
        const data = payload?.payload;
        if (!data) return;
        if (data.action === "stop") {
          setManualTask(null);
          removeScopedManualTask(agentEmail);
          onManualTaskChange?.(null);
        } else if (data.action === "start" && data.task) {
          if (data.task.agentEmail && normalizeAgentEmail(data.task.agentEmail) !== agentEmail) return;
          stoppedTombstoneRef.current = null;
          removeScopedStoppedTask(agentEmail);
          const cleanTask = { ...data.task, agentEmail };
          setManualTask(cleanTask);
          writeScopedManualTask(agentEmail, cleanTask);
          onManualTaskChange?.(cleanTask);
        } else if (data.action === "reorder" && Array.isArray(data.order)) {
          setCustomTaskOrder(data.order);
          try { localStorage.setItem(orderStorageKey, JSON.stringify(data.order)); } catch {}
        } else if (data.action === "reset-order") {
          setCustomTaskOrder([]);
          try { localStorage.removeItem(orderStorageKey); } catch {}
        }
      })
      .subscribe();

    const unsubAgents = subscribeAgentsRealtime(supabase, (updated) => {
      if (updated?.fullReload) {
        fetchTeamAndStatus();
        return;
      }
      if (!updated?.email) return;
      const em = normalizeAgentEmail(updated.email);
      if (em === agentEmail && updated.status) {
        setStatus(updated.status);
      }
      setTeamAgents((prev) => {
        const idx = prev.findIndex((a) => normalizeAgentEmail(a.email) === em);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], ...updated };
          return next;
        }
        return [...prev, updated as OnlineAgent];
      });
    });

    const unsubOracle = subscribeOracleRealtime((ev) => {
      if (ev.kind === "agent_status" && ev.email) {
        const em = normalizeAgentEmail(ev.email);
        if (em === agentEmail) {
          if (ev.status) setStatus(ev.status);
          if (!ev.manualTaskLabel || ev.status !== "busy") {
            setManualTask(null);
            removeScopedManualTask(agentEmail);
            onManualTaskChange?.(null);
          }
        }
        setTeammateTasks((prev) => {
          const next = { ...prev };
          if (ev.manualTaskLabel && ev.status === "busy") next[em] = ev.manualTaskLabel;
          else delete next[em];
          return next;
        });
        setTeamAgents((prev) =>
          prev.map((a) =>
            normalizeAgentEmail(a.email) === em
              ? { ...a, status: ev.status, last_seen_at: new Date(ev.ts || Date.now()).toISOString() }
              : a
          )
        );
      } else if (ev.kind === "internal_message") {
        const msg = ev.message as any;
        const sLower = normalizeAgentEmail(msg?.senderEmail);
        if (msg?.channelId && sLower !== agentEmail) {
          const isMine = msg.channelId === "group_general" || String(msg.channelId).toLowerCase().includes(agentEmail);
          if (isMine && activeChatChannel?.channelId !== msg.channelId) {
            setChatUnreadCounts((prev) => {
              const chKey = String(msg.channelId);
              const next: Record<string, number> = { ...prev, [chKey]: (prev[chKey] || 0) + 1 };
              const tot = Object.values(next).reduce<number>((s, n) => s + Number(n || 0), 0);
              setTotalChatUnread(tot);
              onUnreadCountChange?.(tot);
              return next;
            });
          }
        }
      }
    });

    const handleDedicatedTasksUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (Array.isArray(detail) && detail.length > 0) {
        setManualTasksList(detail);
        try { localStorage.setItem("sek_manual_tasks_list", JSON.stringify(detail)); } catch {}
      } else {
        fetchManualTasks();
      }
    };

    let lastDrawerResumeAt = 0;
    const handleResume = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (Date.now() - lastDrawerResumeAt < 10000) return;
      lastDrawerResumeAt = Date.now();
      checkServerTimeline();
      fetchManualTasks();
      fetchTeamAndStatus();
    };

    window.addEventListener("sekunet_manual_tasks_updated", handleDedicatedTasksUpdated);
    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleResume);

    return () => {
      window.removeEventListener("sekunet_manual_tasks_updated", handleDedicatedTasksUpdated);
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
      supabase.removeChannel(syncChannel);
      unsubAgents();
      unsubOracle();
    };
  }, [agentEmail, supabase, orderStorageKey, fetchManualTasks, fetchTeamAndStatus, activeChatChannel?.channelId, onManualTaskChange, onUnreadCountChange]);

  // Live ticker for running manual task
  useEffect(() => {
    if (!manualTask) {
      setElapsedMs(0);
      return;
    }
    setElapsedMs(Math.max(0, Date.now() - manualTask.start));
    const timer = setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - manualTask.start));
    }, 1000);
    return () => clearInterval(timer);
  }, [manualTask]);

  useEffect(() => {
    if (tab === "activity") {
      fetchMetrics();
      fetchManualTasks();
      const iv = setInterval(() => {
        if (typeof document !== "undefined" && document.visibilityState === "visible") {
          fetchMetrics(true);
        }
      }, 45000);
      return () => clearInterval(iv);
    } else if (tab === "agenda") {
      fetchAgenda();
    } else if (tab === "team") {
      fetchTeamAndStatus();
    }
  }, [tab, fetchMetrics, fetchManualTasks, fetchAgenda, fetchTeamAndStatus]);

  const startManualTask = (item: ManualTaskItem) => {
    if (manualTask || !agentEmail) return;
    stoppedTombstoneRef.current = null;
    removeScopedStoppedTask(agentEmail);
    const taskObj: StoredManualTask = {
      type: item.category,
      label: item.label,
      subcategory: item.subcategory || undefined,
      start: Date.now(),
      agentEmail,
    };
    setManualTask(taskObj);
    setStatus("busy");
    writeScopedManualTask(agentEmail, taskObj);
    onManualTaskChange?.(taskObj);
    window.dispatchEvent(new CustomEvent("sek-mobile-manual-task-sync", { detail: { email: agentEmail, task: taskObj } }));

    fetch("/api/profile/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "busy", email: agentEmail, manualTaskLabel: item.label }),
    }).catch(() => {});

    try {
      supabase.channel(`sek_manual_task_sync_${agentEmail}`).send({
        type: "broadcast",
        event: "manual_task_change",
        payload: { action: "start", task: taskObj },
      });
    } catch {}

    logActivity({
      agent_email: agentEmail,
      agent_name: fullName,
      action: `Inició: ${item.label}`,
      category: item.category,
      metadata: { manual: true, task: item.label, subcategory: item.subcategory, source: "mobile" },
    });
    toast.success(`Labor iniciada: ${item.label}`);
  };

  const stopManualTask = () => {
    if (!manualTask || isStoppingRef.current || !agentEmail) return;
    isStoppingRef.current = true;
    const taskToStop = manualTask;
    const stoppedInfo = { label: taskToStop.label, stoppedAt: Date.now() };
    stoppedTombstoneRef.current = stoppedInfo;
    writeScopedStoppedTask(agentEmail, stoppedInfo);
    removeScopedManualTask(agentEmail);

    setManualTask(null);
    setStatus("online");
    onManualTaskChange?.(null);
    window.dispatchEvent(new CustomEvent("sek-mobile-manual-task-sync", { detail: { email: agentEmail, task: null } }));

    fetch("/api/profile/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "online", email: agentEmail, manualTaskLabel: null }),
    }).catch(() => {});

    const now = Date.now();
    const taskDate = new Date(taskToStop.start).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
    const todayDate = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
    const duration = taskDate === todayDate ? Math.max(0, now - taskToStop.start) : 0;

    if (duration > 0) {
      const min = Math.floor(duration / 60000);
      const sec = Math.round((duration % 60000) / 1000);
      logActivity({
        agent_email: agentEmail,
        agent_name: fullName,
        action: `Terminó: ${taskToStop.label} (${min}min ${sec}s)`,
        category: taskToStop.type,
        duration_ms: duration,
        metadata: {
          manual: true,
          task: taskToStop.label,
          subcategory: taskToStop.subcategory,
          duration_seconds: Math.round(duration / 1000),
          source: "mobile",
        },
      });
    }

    try {
      supabase.channel(`sek_manual_task_sync_${agentEmail}`).send({
        type: "broadcast",
        event: "manual_task_change",
        payload: { action: "stop" },
      });
    } catch {}

    toast.success(`Labor finalizada: ${taskToStop.label}`);
    setTimeout(() => {
      isStoppingRef.current = false;
      fetchMetrics(true);
    }, 450);
  };

  // Gestión / Reordenamiento de botones de tareas manuales en móvil
  const persistOrder = (nextOrder: string[]) => {
    setCustomTaskOrder(nextOrder);
    try { localStorage.setItem(orderStorageKey, JSON.stringify(nextOrder)); } catch {}
    if (reorderTimerRef.current) clearTimeout(reorderTimerRef.current);
    reorderTimerRef.current = setTimeout(async () => {
      try {
        await fetch("/api/activity/manual-tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reorder", order: nextOrder }),
        });
        supabase.channel(`sek_manual_task_sync_${agentEmail}`).send({
          type: "broadcast",
          event: "manual_task_change",
          payload: { action: "reorder", order: nextOrder },
        });
      } catch {}
    }, 300);
  };

  const orderedTasks = useMemo(() => {
    if (!customTaskOrder || customTaskOrder.length === 0) return manualTasksList;
    const map = new Map<string, number>();
    customTaskOrder.forEach((lbl, idx) => map.set(lbl, idx));
    return [...manualTasksList].sort((a, b) => (map.get(a.label) ?? 9999) - (map.get(b.label) ?? 9999));
  }, [manualTasksList, customTaskOrder]);

  const moveTaskPosition = (label: string, delta: -1 | 1) => {
    const labels = orderedTasks.map((t) => t.label);
    const idx = labels.indexOf(label);
    const target = idx + delta;
    if (idx === -1 || target < 0 || target >= labels.length) return;
    const next = [...labels];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    persistOrder(next);
  };

  const resetTaskOrder = async () => {
    setCustomTaskOrder([]);
    try { localStorage.removeItem(orderStorageKey); } catch {}
    try {
      await fetch("/api/activity/manual-tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset-order" }),
      });
      supabase.channel(`sek_manual_task_sync_${agentEmail}`).send({
        type: "broadcast",
        event: "manual_task_change",
        payload: { action: "reset-order" },
      });
      fetchManualTasks();
    } catch {}
    toast.success("Orden restablecido");
  };

  const taskCategories = useMemo(() => {
    const set = new Set<string>();
    orderedTasks.forEach((t) => { if (t.category) set.add(t.category); });
    return Array.from(set);
  }, [orderedTasks]);

  const filteredTasks = useMemo(() => {
    const q = taskSearch.trim().toLowerCase();
    return orderedTasks.filter((t) => {
      if (taskCategoryFilter !== "all" && t.category !== taskCategoryFilter) return false;
      if (!q) return true;
      return (
        t.label.toLowerCase().includes(q) ||
        (t.category || "").toLowerCase().includes(q) ||
        (t.subcategory || "").toLowerCase().includes(q)
      );
    });
  }, [orderedTasks, taskSearch, taskCategoryFilter]);

  const sortedTeammates = useMemo(() => {
    return (teamAgents || [])
      .filter((a) => a?.email && normalizeAgentEmail(a.email) !== agentEmail && !isBotAgent(a))
      .sort((a, b) => {
        const stA = getEffectiveAgentStatus(a);
        const stB = getEffectiveAgentStatus(b);
        const scoreA = stA === "online" ? 3 : stA === "busy" ? 2 : stA === "away" ? 1 : 0;
        const scoreB = stB === "online" ? 3 : stB === "busy" ? 2 : stB === "away" ? 1 : 0;
        if (scoreB !== scoreA) return scoreB - scoreA;
        const nA = [a.nombre, a.apellido].filter(Boolean).join(" ") || a.email;
        const nB = [b.nombre, b.apellido].filter(Boolean).join(" ") || b.email;
        return nA.localeCompare(nB);
      });
  }, [teamAgents, agentEmail]);

  const activeOthersCount = useMemo(
    () => sortedTeammates.filter((a) => getEffectiveAgentStatus(a) !== "offline").length,
    [sortedTeammates]
  );

  const handleQuickAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || creatingTask) return;
    setCreatingTask(true);
    try {
      const res = await fetch("/api/agenda", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "task",
          title: newTaskTitle.trim(),
          priority: "media",
          assigned_to: agentEmail ? [agentEmail] : [],
        }),
      });
      if (res.ok) {
        setNewTaskTitle("");
        toast.success("Tarea agregada");
        fetchAgenda();
      } else {
        toast.error("No se pudo crear la tarea");
      }
    } catch {
      toast.error("Error de conexión");
    } finally {
      setCreatingTask(false);
    }
  };

  const handleToggleAgendaTask = async (tsk: AgendaTask) => {
    const nextStatus = tsk.status === "completed" ? "pending" : "completed";
    setAgendaTasks((prev) => prev.map((t) => (t.id === tsk.id ? { ...t, status: nextStatus } : t)));
    try {
      await fetch("/api/agenda", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "task", id: tsk.id, status: nextStatus }),
      });
    } catch {
      fetchAgenda();
    }
  };

  const handleStatusChange = async (s: string) => {
    setStatus(s);
    await fetch("/api/profile/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: s, email: agentEmail, manualTaskLabel: s === "busy" ? manualTask?.label || null : null }),
    }).catch(() => {});
    if (agentEmail) {
      logActivity({
        agent_email: agentEmail,
        agent_name: fullName,
        action: `Cambió su estado de conexión de "${status}" a "${s}"`,
        category: "Actividad general",
        metadata: { from: status, to: s, source: "mobile" },
      });
    }
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    const form = new FormData();
    form.append("avatar", file);
    const res = await fetch("/api/profile/avatar", { method: "POST", body: form });
    const data = await res.json();
    if (res.ok) {
      setLocalAvatar(data.url);
      toast.success("Avatar actualizado");
      router.refresh();
    } else {
      toast.error(data.error || "Error al subir avatar");
    }
    setUploadingAvatar(false);
  };

  const handlePasswordSave = async () => {
    if (pwd.length < 8) { toast.error("Mínimo 8 caracteres"); return; }
    if (pwd !== pwd2) { toast.error("Las contraseñas no coinciden"); return; }
    setSavingPwd(true);
    const res = await fetch("/api/profile/password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: pwd }),
    });
    const data = await res.json();
    if (res.ok) {
      toast.success("Contraseña actualizada");
      setPwd("");
      setPwd2("");
      setShowPwd(false);
    } else {
      toast.error(data.error || "Error al cambiar contraseña");
    }
    setSavingPwd(false);
  };

  const handleLogout = async () => {
    try {
      if (agentEmail) {
        await fetch("/api/activity/log", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            agent_email: agentEmail,
            agent_name: fullName,
            action: "Cierre de sesión del sistema",
            category: "Control Administrativo",
            metadata: { type: "auth_logout", method: "mobile_button", timestamp: new Date().toISOString() },
          }),
        }).catch(() => {});
      }
    } catch {}
    removeScopedManualTask(agentEmail);
    removeScopedStoppedTask(agentEmail);
    await fetch("/api/profile/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "offline", manualTaskLabel: null }),
    }).catch(() => {});
    try { sessionStorage.setItem("sek_explicit_logout", "1"); } catch {}
    await supabase.auth.signOut();
    router.push("/login");
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const openInternalChannel = (channel: { channelId: string; name: string; avatar?: string | null; status?: string | null; isGroup?: boolean }) => {
    setActiveChatChannel(channel);
    const prevUnread = chatUnreadCounts[channel.channelId] || 0;
    if (prevUnread > 0) {
      setChatUnreadCounts((prev) => {
        const next = { ...prev, [channel.channelId]: 0 };
        const tot = Object.values(next).reduce((s, n) => s + n, 0);
        setTotalChatUnread(tot);
        onUnreadCountChange?.(tot);
        return next;
      });
    }
  };

  const tabs = [
    { id: "activity" as const, label: "Labores", icon: Activity, badge: manualTask ? "ON" : null },
    { id: "team" as const, label: "Equipo", icon: Users, badge: totalChatUnread > 0 ? String(totalChatUnread) : activeOthersCount > 0 ? String(activeOthersCount) : null },
    ...(canViewAgenda ? [{ id: "agenda" as const, label: "Agenda", icon: Calendar, badge: null }] : []),
    { id: "profile" as const, label: "Cuenta", icon: User, badge: null },
  ];

  return (
    <>
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs z-40 lg:hidden" onClick={onClose} />

      <div
        className="fixed inset-x-0 bottom-0 z-50 lg:hidden bg-card border-t border-border rounded-t-3xl shadow-2xl flex flex-col"
        style={{
          height: "90dvh",
          maxHeight: "94dvh",
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
        }}
      >
        {/* Drag handle */}
        <div className="flex justify-center pt-2 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-muted-foreground/30" />
        </div>

        {/* Header compacto */}
        <div className="flex items-center justify-between px-4 pb-2 shrink-0 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative shrink-0">
              <NavAvatar url={localAvatar} name={fullName} size={36} />
              <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card ${st.color}`} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate leading-tight">{fullName}</h2>
              <p className="text-[11px] text-muted-foreground truncate flex items-center gap-1.5 mt-0.5">
                {manualTask ? (
                  <>
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold truncate">
                      {manualTask.label} ({fmtElapsed(elapsedMs)})
                    </span>
                  </>
                ) : (
                  <span>{st.label}</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {canViewMisGarantias && (
              <button
                type="button"
                onClick={() => setShowMisGarantiasModal(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-300 border border-brand-500/20 text-[11px] font-bold"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>Garantías</span>
              </button>
            )}
            <button onClick={onClose} className="p-2 -mr-1 rounded-xl hover:bg-muted active:bg-muted/80 touch-target" aria-label="Cerrar">
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Pills de navegación */}
        <div className="flex items-center gap-1 px-3 pb-2 border-b border-border/80 shrink-0">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  if (t.id !== "team") setActiveChatChannel(null);
                }}
                className={cn(
                  "flex-1 min-w-0 flex items-center justify-center gap-1 px-1.5 py-1.5 rounded-xl text-[11px] font-bold transition-all whitespace-nowrap",
                  active
                    ? "bg-brand-600 text-white shadow-sm"
                    : "bg-muted/50 text-muted-foreground hover:text-foreground"
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{t.label}</span>
                {t.badge === "ON" ? (
                  <span className={cn("h-2 w-2 rounded-full shrink-0 animate-pulse", active ? "bg-emerald-300" : "bg-emerald-500")} />
                ) : t.badge ? (
                  <span
                    className={cn(
                      "px-1.5 py-0 rounded-full text-[9px] font-black shrink-0",
                      active
                        ? "bg-white/20 text-white"
                        : "bg-violet-500/20 text-violet-400"
                    )}
                  >
                    {t.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none">
          {/* TAB 1: LABORES MANUALES (Siempre disponible para marcar y gestionar botones en vivo) */}
          {tab === "activity" && (
            <div className="p-3.5 space-y-3">
              {/* Labor activa con cronómetro en vivo */}
              {manualTask && (
                <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                      <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                        Labor En Curso
                      </span>
                    </div>
                    <p className="text-sm font-bold text-foreground truncate">{manualTask.label}</p>
                    <p className="text-xs font-mono font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {fmtElapsed(elapsedMs)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={stopManualTask}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-sm shrink-0 touch-target active:scale-95 transition-all"
                  >
                    <Square className="h-3.5 w-3.5 fill-white" />
                    Finalizar
                  </button>
                </div>
              )}

              {/* Resumen compacto de jornada hoy (si tiene permiso) */}
              {canViewActivityTracker && (
                <div className="rounded-2xl border border-border/80 bg-muted/20 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-brand-500" />
                      Jornada Hoy
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => fetchMetrics(true)}
                        className="p-1.5 rounded-lg border border-border bg-card text-muted-foreground hover:text-foreground"
                        title="Actualizar métricas"
                      >
                        <RefreshCw className={cn("h-3.5 w-3.5", loadingMetrics && "animate-spin")} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowActivityModal(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-600 text-white text-[11px] font-bold whitespace-nowrap"
                      >
                        Ver y Justificar
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="py-1.5 px-2 rounded-xl bg-card border border-border/60">
                      <p className="text-[10px] text-muted-foreground">Activo</p>
                      <p className="text-xs font-black tabular-nums">{myMetrics?.totalActiveTime || "0m"}</p>
                    </div>
                    <div className="py-1.5 px-2 rounded-xl bg-card border border-border/60">
                      <p className="text-[10px] text-muted-foreground">Meta</p>
                      <p className="text-xs font-black tabular-nums">{myMetrics?.targetDailyHours ? `${myMetrics.targetDailyHours}h` : "—"}</p>
                    </div>
                    <div className="py-1.5 px-2 rounded-xl bg-card border border-border/60">
                      <p className="text-[10px] text-muted-foreground">Ingreso</p>
                      <p className="text-xs font-black tabular-nums">{myMetrics?.firstLoginTime || "—"}</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Barra de búsqueda + Gestión de botones (Reordenar y CRUD) */}
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <input
                    type="text"
                    value={taskSearch}
                    onChange={(e) => setTaskSearch(e.target.value)}
                    placeholder="Buscar labor manual..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-border bg-background text-base sm:text-xs focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setIsReorderingTasks((v) => !v)}
                  className={cn(
                    "inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border text-[11px] font-bold shrink-0 transition-colors",
                    isReorderingTasks
                      ? "bg-brand-600 text-white border-brand-600"
                      : "bg-card border-border text-muted-foreground hover:text-foreground"
                  )}
                  title="Ordenar botones"
                >
                  <ArrowUpDown className="h-3.5 w-3.5" />
                  <span>{isReorderingTasks ? "Listo" : "Ordenar"}</span>
                </button>
                {canManageManualTasks && (
                  <button
                    type="button"
                    onClick={() => setShowManualTasksManagerModal(true)}
                    className="p-2 rounded-xl border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground shrink-0"
                    title="Crear o editar labores manuales"
                    aria-label="Gestionar botones de labores manuales"
                  >
                    <SlidersHorizontal className="h-4 w-4" />
                  </button>
                )}
              </div>

              {isReorderingTasks && customTaskOrder.length > 0 && (
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-muted/40 border border-border/60 text-[11px]">
                  <span className="text-muted-foreground">Mueve los botones con las flechas</span>
                  <button
                    type="button"
                    onClick={resetTaskOrder}
                    className="inline-flex items-center gap-1 text-brand-500 font-bold"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Restablecer
                  </button>
                </div>
              )}

              {/* Chips rápidos por categoría */}
              {taskCategories.length > 1 && !isReorderingTasks && (
                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
                  <button
                    type="button"
                    onClick={() => setTaskCategoryFilter("all")}
                    className={cn(
                      "px-2.5 py-1 rounded-full text-[10px] font-bold whitespace-nowrap border transition-colors",
                      taskCategoryFilter === "all"
                        ? "bg-brand-600 text-white border-brand-600"
                        : "bg-muted/50 text-muted-foreground border-border/60"
                    )}
                  >
                    Todas ({orderedTasks.length})
                  </button>
                  {taskCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setTaskCategoryFilter(cat)}
                      className={cn(
                        "px-2.5 py-1 rounded-full text-[10px] font-bold whitespace-nowrap border transition-colors",
                        taskCategoryFilter === cat
                          ? "bg-brand-600 text-white border-brand-600"
                          : "bg-muted/50 text-muted-foreground border-border/60"
                      )}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}

              {/* Grid compacto de Labores Manuales */}
              <div className={cn("grid gap-2", isReorderingTasks ? "grid-cols-1" : "grid-cols-2")}>
                {filteredTasks.map((t, idx) => {
                  const IconComp = getTaskIconComponent(t.iconName || t.label);
                  const iconColor = getTaskIconColor(t.iconName || t.label);
                  const isRunningThis = manualTask?.label === t.label;

                  if (isReorderingTasks) {
                    return (
                      <div
                        key={t.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-2xl border border-border bg-card"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className={cn("h-8 w-8 rounded-xl bg-muted/60 grid place-items-center shrink-0", iconColor)}>
                            <IconComp className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-foreground truncate">{t.label}</p>
                            <p className="text-[10px] text-muted-foreground truncate">{t.category}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveTaskPosition(t.label, -1)}
                            className="h-8 w-8 rounded-lg border border-border bg-muted/40 grid place-items-center disabled:opacity-30"
                            aria-label="Subir"
                          >
                            <ChevronUp className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === filteredTasks.length - 1}
                            onClick={() => moveTaskPosition(t.label, 1)}
                            className="h-8 w-8 rounded-lg border border-border bg-muted/40 grid place-items-center disabled:opacity-30"
                            aria-label="Bajar"
                          >
                            <ChevronDown className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <button
                      key={t.id}
                      type="button"
                      disabled={Boolean(manualTask && !isRunningThis)}
                      onClick={() => (isRunningThis ? stopManualTask() : startManualTask(t))}
                      className={cn(
                        "flex items-center gap-2 p-2.5 rounded-2xl border text-left transition-all touch-target",
                        isRunningThis
                          ? "border-emerald-500 bg-emerald-500/15"
                          : manualTask
                          ? "border-border/50 bg-muted/20 opacity-50"
                          : "border-border bg-card hover:bg-muted/40 active:scale-[0.98]"
                      )}
                    >
                      <div className={cn("h-8 w-8 rounded-xl bg-muted/60 grid place-items-center shrink-0", iconColor)}>
                        <IconComp className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold text-foreground line-clamp-2 leading-tight">{t.label}</p>
                        <p className="text-[10px] text-muted-foreground truncate mt-0.5">{t.category}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 2: EQUIPO & CHAT INTERNO EN VIVO */}
          {tab === "team" && (
            activeChatChannel && canViewInternalChat && agentEmail ? (
              <div className="h-full flex flex-col min-h-[420px]">
                <InternalChatView
                  channelId={activeChatChannel.channelId}
                  channelName={activeChatChannel.name}
                  channelAvatar={activeChatChannel.avatar}
                  channelStatus={activeChatChannel.status}
                  isGroup={activeChatChannel.isGroup}
                  currentUserEmail={agentEmail}
                  currentUserName={fullName}
                  onBack={() => setActiveChatChannel(null)}
                />
              </div>
            ) : (
              <div className="p-3.5 space-y-2.5">
                {canViewInternalChat && (
                  <button
                    type="button"
                    onClick={() =>
                      openInternalChannel({
                        channelId: "group_general",
                        name: "Chat General del Equipo",
                        avatar: null,
                        status: null,
                        isGroup: true,
                      })
                    }
                    className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-2xl border border-violet-500/30 bg-violet-500/10 hover:bg-violet-500/15 transition-colors text-left"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="h-9 w-9 rounded-xl bg-violet-600 text-white grid place-items-center shrink-0 shadow-xs">
                        <Hash className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-foreground truncate">Chat General del Equipo</p>
                        <p className="text-[10px] text-muted-foreground truncate">Canal grupal en vivo</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {(chatUnreadCounts["group_general"] || 0) > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white text-[10px] font-black">
                          {chatUnreadCounts["group_general"]}
                        </span>
                      )}
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </div>
                  </button>
                )}

                <div className="space-y-1.5">
                  <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground px-1">
                    Mensajes Directos ({sortedTeammates.length})
                  </p>
                  {sortedTeammates.length === 0 ? (
                    <div className="text-center py-8">
                      <Users className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                      <p className="text-xs text-muted-foreground">No hay otros compañeros registrados</p>
                    </div>
                  ) : (
                    sortedTeammates.map((a) => {
                      const n = [a?.nombre, a?.apellido].filter(Boolean).join(" ") || a?.email || "Agente";
                      const effStatus = getEffectiveAgentStatus(a);
                      const s = STATUS_LABELS[effStatus] || STATUS_LABELS.offline;
                      const peerTask = effStatus === "busy" ? teammateTasks[normalizeAgentEmail(a.email)] : undefined;
                      const statusLabel = peerTask ? `Ocupado · ${peerTask}` : s.label;
                      const chId = buildDirectChannelId(agentEmail, a.email);
                      const unread = chatUnreadCounts[chId] || 0;

                      return (
                        <button
                          key={a?.email}
                          type="button"
                          onClick={() => {
                            if (!canViewInternalChat) return;
                            openInternalChannel({
                              channelId: chId,
                              name: n,
                              avatar: a.avatar_url,
                              status: peerTask ? statusLabel : effStatus,
                              isGroup: false,
                            });
                          }}
                          className="w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-2xl border border-border/60 bg-card/70 hover:bg-muted/40 transition-colors text-left"
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className="relative shrink-0">
                              <NavAvatar url={a?.avatar_url} name={n} size={36} />
                              <span className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-card ${s.color}`} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-foreground truncate">{n}</p>
                              <p className="text-[11px] text-muted-foreground truncate">{statusLabel}</p>
                            </div>
                          </div>
                          {unread > 0 ? (
                            <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white text-[10px] font-black shrink-0">
                              {unread}
                            </span>
                          ) : canViewInternalChat ? (
                            <MessageSquare className="h-4 w-4 text-muted-foreground/70 shrink-0" />
                          ) : null}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )
          )}

          {/* TAB 3: AGENDA & TAREAS */}
          {tab === "agenda" && canViewAgenda && (
            <div className="p-3.5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <Link
                  href="/agenda"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-card text-xs font-bold text-foreground"
                >
                  <Calendar className="h-3.5 w-3.5 text-violet-500" />
                  Abrir Agenda
                </Link>
                <button
                  type="button"
                  onClick={() => setShowAgendaModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-violet-600 text-white text-xs font-bold"
                >
                  Vista Completa
                </button>
              </div>

              <form onSubmit={handleQuickAddTask} className="flex items-center gap-2">
                <input
                  type="text"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="Nueva tarea rápida..."
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-border bg-background text-base sm:text-xs"
                />
                <button
                  type="submit"
                  disabled={creatingTask || !newTaskTitle.trim()}
                  className="p-2.5 rounded-xl bg-brand-600 text-white disabled:opacity-50 shrink-0"
                  aria-label="Agregar tarea"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </form>

              {loadingAgenda ? (
                <p className="text-xs text-muted-foreground text-center py-6">Cargando agenda...</p>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-black uppercase tracking-wider text-muted-foreground">
                      Tareas ({agendaTasks.filter((t) => t.status !== "completed").length} pendientes)
                    </p>
                    {agendaTasks.slice(0, 8).map((tsk) => (
                      <button
                        key={tsk.id}
                        type="button"
                        onClick={() => handleToggleAgendaTask(tsk)}
                        className="w-full flex items-center gap-2.5 p-2.5 rounded-xl border border-border bg-card text-left"
                      >
                        <CheckCircle2
                          className={cn(
                            "h-4 w-4 shrink-0",
                            tsk.status === "completed" ? "text-emerald-500" : "text-muted-foreground/40"
                          )}
                        />
                        <span className={cn("text-xs flex-1 truncate", tsk.status === "completed" && "line-through text-muted-foreground")}>
                          {tsk.title}
                        </span>
                      </button>
                    ))}
                    {agendaTasks.length === 0 && (
                      <p className="text-xs text-muted-foreground">Sin tareas pendientes.</p>
                    )}
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-border/60">
                    <p className="text-[11px] font-black uppercase tracking-wider text-muted-foreground">
                      Próximos Eventos ({agendaEvents.length})
                    </p>
                    {agendaEvents.slice(0, 6).map((evt) => (
                      <div key={evt.id} className="p-2.5 rounded-xl border border-border bg-card flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold truncate">{evt.title}</span>
                        <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                          {evt.date} {evt.start_time || ""}
                        </span>
                      </div>
                    ))}
                    {agendaEvents.length === 0 && (
                      <p className="text-xs text-muted-foreground">Sin eventos próximos.</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: CUENTA & AJUSTES */}
          {tab === "profile" && (
            <div className="p-3.5 space-y-4">
              {/* Avatar + info */}
              <div className="flex items-center gap-3 p-3 rounded-2xl border border-border bg-muted/20">
                <div className="relative group cursor-pointer shrink-0" onClick={() => fileRef.current?.click()}>
                  <NavAvatar url={localAvatar} name={fullName} size={50} />
                  <div className="absolute inset-0 rounded-full bg-black/50 opacity-0 group-active:opacity-100 transition-opacity flex items-center justify-center">
                    {uploadingAvatar
                      ? <div className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      : <Camera className="h-4 w-4 text-white" />}
                  </div>
                  <div className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-card ${st.color}`} />
                </div>
                <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} />
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-sm truncate">{fullName}</p>
                  <p className="text-[11px] text-muted-foreground capitalize">{agent?.rol || "agente"} · {agentEmail}</p>
                </div>
              </div>

              {/* Estado */}
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-2">Estado de conexión</p>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(STATUS_LABELS).map(([key, { label, color }]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleStatusChange(key)}
                      className={cn(
                        "flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border transition-all touch-target text-left",
                        status === key
                          ? "border-brand-500/50 bg-brand-500/10 text-foreground"
                          : "border-border hover:bg-muted/50 text-muted-foreground active:bg-muted"
                      )}
                    >
                      <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${color}`} />
                      <span className="truncate">{key === "busy" && manualTask ? `Ocupado · ${manualTask.label}` : label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Accesos Rápidos */}
              <div className="grid grid-cols-2 gap-2">
                {canViewMisGarantias && (
                  <button
                    type="button"
                    onClick={() => setShowMisGarantiasModal(true)}
                    className="flex items-center gap-2 p-2.5 rounded-xl border border-border bg-card hover:bg-muted/50 text-left transition-colors"
                  >
                    <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                    <span className="text-xs font-bold truncate">Mis Garantías</span>
                  </button>
                )}
                {isAdmin && (
                  <Link
                    href={adminHref}
                    onClick={onClose}
                    className="flex items-center gap-2 p-2.5 rounded-xl border border-border bg-card hover:bg-muted/50 text-left transition-colors"
                  >
                    <ArrowUpRight className="h-4 w-4 text-amber-500 shrink-0" />
                    <span className="text-xs font-bold truncate">Panel Admin</span>
                  </Link>
                )}
              </div>

              {/* Tema */}
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-2">Apariencia</p>
                <div className="flex gap-2">
                  {[
                    { v: "light", icon: <Sun className="h-3.5 w-3.5" />, label: "Claro" },
                    { v: "system", icon: <Monitor className="h-3.5 w-3.5" />, label: "Auto" },
                    { v: "dark", icon: <Moon className="h-3.5 w-3.5" />, label: "Oscuro" },
                  ].map((o) => (
                    <button
                      key={o.v}
                      type="button"
                      onClick={() => setTheme(o.v)}
                      className={cn(
                        "flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition-all touch-target",
                        theme === o.v
                          ? "border-brand-500/50 bg-brand-700 text-white"
                          : "border-border text-muted-foreground hover:bg-muted/50 active:bg-muted"
                      )}
                    >
                      {o.icon}
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Cambiar contraseña */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowPwd((v) => !v)}
                  className="w-full flex items-center justify-between text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors py-2 touch-target"
                >
                  <span className="flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" /> Cambiar contraseña</span>
                  <ChevronUp className={`h-3.5 w-3.5 transition-transform ${showPwd ? "" : "rotate-180"}`} />
                </button>
                {showPwd && (
                  <div className="mt-2 space-y-2.5">
                    <div className="relative">
                      <input
                        type={showPwdVal ? "text" : "password"}
                        placeholder="Nueva contraseña"
                        value={pwd}
                        onChange={(e) => setPwd(e.target.value)}
                        className="w-full text-base sm:text-sm px-3 py-2.5 rounded-xl border border-border bg-background pr-10 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                      />
                      <button type="button" onClick={() => setShowPwdVal((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground touch-target">
                        {showPwdVal ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showPwd2Val ? "text" : "password"}
                        placeholder="Confirmar contraseña"
                        value={pwd2}
                        onChange={(e) => setPwd2(e.target.value)}
                        className="w-full text-base sm:text-sm px-3 py-2.5 rounded-xl border border-border bg-background pr-10 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                      />
                      <button type="button" onClick={() => setShowPwd2Val((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground touch-target">
                        {showPwd2Val ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {pwd && pwd2 && (
                      <p className={`text-xs ${pwd === pwd2 ? "text-emerald-500" : "text-red-500"}`}>
                        {pwd === pwd2 ? "✓ Las contraseñas coinciden" : "✗ No coinciden"}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={handlePasswordSave}
                      disabled={savingPwd || pwd.length < 8 || pwd !== pwd2}
                      className="w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold disabled:opacity-50 transition-colors touch-target"
                    >
                      {savingPwd ? "Guardando..." : "Guardar contraseña"}
                    </button>
                  </div>
                )}
              </div>

              {/* Logout */}
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 text-sm font-semibold hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors touch-target"
              >
                <LogOut className="h-4 w-4" />
                Cerrar sesión
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Modales integrados */}
      {agentEmail && (
        <>
          <ModalMyActivity
            isOpen={showActivityModal}
            onClose={() => setShowActivityModal(false)}
            agentEmail={agentEmail}
            agentName={fullName}
          />
          <ModalAgenda
            isOpen={showAgendaModal}
            onClose={() => {
              setShowAgendaModal(false);
              fetchAgenda();
            }}
            currentAgent={{
              email: agentEmail,
              nombre: agent?.nombre || "",
              apellido: agent?.apellido || "",
              rol: agent?.rol || "agente",
              avatar_url: localAvatar,
            }}
          />
          <ManualTasksManagerModal
            isOpen={showManualTasksManagerModal}
            onClose={() => setShowManualTasksManagerModal(false)}
            onTasksUpdated={(updated) => setManualTasksList(updated)}
          />
        </>
      )}

      {showMisGarantiasModal && (
        <MisGarantiasModal
          isOpen={showMisGarantiasModal}
          onClose={() => setShowMisGarantiasModal(false)}
          agent={{
            email: agentEmail,
            nombre: agent?.nombre || "",
            apellido: agent?.apellido || "",
          }}
          canCreate={canCreateGarantias}
          canEdit={canEditGarantias}
        />
      )}
    </>
  );
}
