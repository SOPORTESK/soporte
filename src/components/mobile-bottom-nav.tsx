"use client";

import { Suspense, useState, useRef, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import {
  Inbox, Wrench, FolderKanban, ShieldCheck, User, Bot,
  X, Camera, Lock, Eye, EyeOff, ChevronUp, LogOut,
  Moon, Sun, Monitor, Users, Activity, Calendar, Clock,
  Search, Square, Play, CheckCircle2, MessageSquare,
  Plus, RefreshCw, SlidersHorizontal, ArrowUpRight,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { useTheme } from "next-themes";
import { toCachedMediaUrl } from "@/lib/media-proxy";
import { logActivity, flushPendingManualLogs } from "@/lib/activity-client";
import {
  getManualTaskStorageKey,
  normalizeAgentEmail,
  readScopedManualTask,
  removeScopedManualTask,
  removeScopedStoppedTask,
  writeScopedManualTask,
  writeScopedStoppedTask,
} from "@/lib/manual-task-storage";
import { computeUnifiedActivityMetrics, formatDurationMs } from "@/lib/activity-engine";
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

export function MobileBottomNav(props: MobileBottomNavProps) {
  return (
    <Suspense fallback={null}>
      <MobileBottomNavInner {...props} />
    </Suspense>
  );
}

/* ── Status config unificado con Desktop ── */
const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  online:  { label: "En línea",     color: "bg-emerald-500" },
  away:    { label: "Ausente",      color: "bg-amber-400" },
  busy:    { label: "Atendiendo",   color: "bg-rose-500" },
  offline: { label: "Desconectado", color: "bg-zinc-400" },
};

/* ── Avatar helper ── */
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

function fmtElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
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
  const [profileOpen, setProfileOpen] = useState(false);
  const [hasLiveChatOpen, setHasLiveChatOpen] = useState(false);
  const [hasActiveTask, setHasActiveTask] = useState(false);

  const isInboxRoute =
    pathname.startsWith("/inbox") ||
    pathname.startsWith("/mi-gestion") ||
    pathname.startsWith("/soporte-avanzado") ||
    pathname.startsWith("/smart-inbox");

  useEffect(() => {
    const syncChatState = (ev?: Event) => {
      const detail = (ev as CustomEvent | undefined)?.detail;
      if (detail && typeof detail.open === "boolean") {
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

  useEffect(() => {
    const normEmail = normalizeAgentEmail(agent?.email);
    const scopedKey = getManualTaskStorageKey(normEmail);
    const checkTask = () => {
      const active = readScopedManualTask(normEmail);
      setHasActiveTask(Boolean(active?.label));
    };
    checkTask();
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key === scopedKey) checkTask();
    };
    window.addEventListener("storage", handleStorage);
    const id = setInterval(checkTask, 4000);
    return () => {
      window.removeEventListener("storage", handleStorage);
      clearInterval(id);
    };
  }, [agent?.email]);

  const hasChatOpen = isInboxRoute && (searchParams.has("c") || hasLiveChatOpen);

  const navItems = [
    ...(canViewSmartInbox ? [{ href: "/smart-inbox", label: "Smart", icon: Bot, badgeType: "smart" as const }] : []),
    ...(canViewSoporteAvanzado ? [{ href: "/soporte-avanzado", label: "Soporte", icon: Wrench, badgeType: "n2" as const }] : []),
    ...(canViewMiGestion ? [{ href: "/mi-gestion", label: "Gestión", icon: FolderKanban, badgeType: null }] : []),
    ...(canViewInboxPrincipal ? [{ href: "/inbox", label: "Bandeja", icon: Inbox, badgeType: null }] : []),
    ...(isAdmin ? [{ href: adminHref, label: "Admin", icon: ShieldCheck, badgeType: null }] : []),
  ];

  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");

  return (
    <>
      {/* ── Bottom navigation bar ── */}
      <nav
        className={cn(
          "lg:hidden shrink-0 border-t border-border bg-card/95 backdrop-blur-xl px-safe transition-all z-30",
          hasChatOpen && "hidden"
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
                  <Icon className={cn("h-[18px] w-[18px]", active && "stroke-[2.5]")} />
                  {badgeType === "smart" && (
                    <span className="absolute -top-1 -right-1 scale-[0.8] origin-top-right pointer-events-none">
                      <SmartInboxBadge initialCount={smartCount} />
                    </span>
                  )}
                  {badgeType === "n2" && (
                    <span className="absolute -top-1 -right-1 scale-[0.8] origin-top-right pointer-events-none">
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

          {/* Perfil & Operaciones tab */}
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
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
              {hasActiveTask && (
                <span
                  className="absolute top-0 right-1.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-card animate-pulse"
                  title="Labor manual en curso"
                />
              )}
            </div>
            <span className={cn("text-[10px] leading-tight truncate max-w-full", profileOpen ? "font-bold" : "font-medium")}>
              Mi Hub
            </span>
          </button>
        </div>
      </nav>

      {/* ── Mobile Unified Account & Operations Drawer ── */}
      {profileOpen && (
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
        />
      )}
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════════
   Mobile Unified Account & Operations Drawer (Paridad Desktop SidebarUserPanel)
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
  defaultTab = "profile",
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
}) {
  const router = useRouter();
  const supabase = createClient();
  const { theme, setTheme } = useTheme();
  const agentEmail = normalizeAgentEmail(agent?.email);
  const fullName = agentName || agentEmail.split("@")[0] || "Usuario";

  const [tab, setTab] = useState<"profile" | "activity" | "team" | "agenda">(defaultTab);
  const [status, setStatus] = useState(agent?.status === "busy" ? "busy" : agent?.status === "away" ? "away" : agent?.status === "offline" ? "offline" : "online");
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
  const [manualTask, setManualTask] = useState<{ type: string; label: string; subcategory?: string; start: number } | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [manualTasksList, setManualTasksList] = useState<ManualTaskItem[]>(FALLBACK_MANUAL_TASKS);
  const [taskSearch, setTaskSearch] = useState("");
  const [myMetrics, setMyMetrics] = useState<any>(null);
  const [loadingMetrics, setLoadingMetrics] = useState(false);
  const isStoppingRef = useRef(false);

  // Modals
  const [showActivityModal, setShowActivityModal] = useState(false);
  const [showAgendaModal, setShowAgendaModal] = useState(false);
  const [showMisGarantiasModal, setShowMisGarantiasModal] = useState(false);
  const [showManualTasksManagerModal, setShowManualTasksManagerModal] = useState(false);

  // Internal Chat
  const [activeChatPartner, setActiveChatPartner] = useState<{ email: string; name: string; avatar?: string | null; status?: string | null } | null>(null);

  // Quick Agenda
  const [agendaTasks, setAgendaTasks] = useState<AgendaTask[]>([]);
  const [agendaEvents, setAgendaEvents] = useState<AgendaEvent[]>([]);
  const [loadingAgenda, setLoadingAgenda] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [creatingTask, setCreatingTask] = useState(false);

  const st = STATUS_LABELS[status] || STATUS_LABELS.offline;
  const others = (onlineAgents || []).filter((a) => a && a.email && a.email !== agentEmail && a.status !== "offline");

  // Sync manual task with scoped localStorage & Supabase Broadcast
  useEffect(() => {
    if (!agentEmail) return;
    const localInitial = readScopedManualTask(agentEmail);
    if (localInitial) setManualTask(localInitial);

    flushPendingManualLogs(agentEmail).catch(() => {});

    const checkServerTimeline = async () => {
      try {
        const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
        const res = await fetch(`/api/activity/timeline?agent=${encodeURIComponent(agentEmail)}&date=${today}&lastMinutes=180&_t=${Date.now()}`, { cache: "no-store" });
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
        if (act.startsWith("terminó:") || act.startsWith("termino:")) {
          setManualTask(null);
          removeScopedManualTask(agentEmail);
        } else {
          const startMs = new Date(lastManual.created_at).getTime();
          const hasEnd = sorted.some((it: any) => {
            const a = (it.action || "").toLowerCase();
            return (a.startsWith("terminó:") || a.startsWith("termino:")) && new Date(it.created_at).getTime() > startMs;
          });
          if (hasEnd || Date.now() - startMs > 8 * 60 * 60 * 1000) {
            setManualTask(null);
            removeScopedManualTask(agentEmail);
          } else {
            const label = lastManual.metadata?.task || lastManual.metadata?.label || lastManual.action.replace(/^inici[oó]:\s*/i, "").trim();
            const restored = {
              type: lastManual.category || "Labores manuales",
              label,
              subcategory: lastManual.metadata?.subcategory,
              start: startMs,
            };
            setManualTask(restored);
            writeScopedManualTask(agentEmail, restored);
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
        } else if (data.action === "start" && data.task) {
          if (data.task.agentEmail && normalizeAgentEmail(data.task.agentEmail) !== agentEmail) return;
          const cleanTask = { ...data.task, agentEmail };
          setManualTask(cleanTask);
          writeScopedManualTask(agentEmail, cleanTask);
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(syncChannel);
    };
  }, [agentEmail, supabase]);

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
      }
    } catch {}
  }, [agentEmail]);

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
    }
  }, [tab, fetchMetrics, fetchManualTasks, fetchAgenda]);

  const startManualTask = (item: ManualTaskItem) => {
    if (manualTask || !agentEmail) return;
    const taskObj = { type: item.category, label: item.label, subcategory: item.subcategory || undefined, start: Date.now(), agentEmail };
    setManualTask(taskObj);
    setStatus("busy");
    fetch("/api/profile/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "busy", email: agentEmail, manualTaskLabel: item.label }),
    }).catch(() => {});
    removeScopedStoppedTask(agentEmail);
    writeScopedManualTask(agentEmail, taskObj);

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
      metadata: { manual: true, task: item.label, subcategory: item.subcategory },
    });
    toast.success(`Labor iniciada: ${item.label}`);
  };

  const stopManualTask = () => {
    if (!manualTask || isStoppingRef.current || !agentEmail) return;
    isStoppingRef.current = true;
    const taskToStop = manualTask;
    setManualTask(null);
    setStatus("online");
    fetch("/api/profile/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "online", email: agentEmail, manualTaskLabel: null }),
    }).catch(() => {});
    writeScopedStoppedTask(agentEmail, { label: taskToStop.label, stoppedAt: Date.now() });
    removeScopedManualTask(agentEmail);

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
      body: JSON.stringify({ status: s, email: agentEmail }),
    }).catch(() => {});
    if (agentEmail) {
      logActivity({
        agent_email: agentEmail,
        agent_name: fullName,
        action: `Cambió su estado de conexión de "${status}" a "${s}"`,
        category: "Actividad general",
        metadata: { from: status, to: s },
      });
    }
    router.refresh();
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
    await supabase.auth.signOut();
    router.push("/login");
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const filteredTasks = useMemo(() => {
    const q = taskSearch.trim().toLowerCase();
    if (!q) return manualTasksList;
    return manualTasksList.filter(
      (t) => t.label.toLowerCase().includes(q) || (t.category || "").toLowerCase().includes(q)
    );
  }, [manualTasksList, taskSearch]);

  const tabs = [
    { id: "profile" as const, label: "Perfil", icon: User },
    ...(canViewActivityTracker ? [{ id: "activity" as const, label: "Labores", icon: Activity }] : []),
    { id: "team" as const, label: `Equipo${others.length > 0 ? ` (${others.length})` : ""}`, icon: Users },
    ...(canViewAgenda ? [{ id: "agenda" as const, label: "Agenda", icon: Calendar }] : []),
  ];

  return (
    <>
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs z-40 lg:hidden" onClick={onClose} />

      <div
        className="fixed inset-x-0 bottom-0 z-50 lg:hidden bg-card border-t border-border rounded-t-3xl shadow-2xl flex flex-col"
        style={{
          height: "88dvh",
          maxHeight: "92dvh",
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
        }}
      >
        {/* Drag handle */}
        <div className="flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-muted-foreground/30" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-4 pb-2.5 shrink-0 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative shrink-0">
              <NavAvatar url={localAvatar} name={fullName} size={34} />
              <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card ${st.color}`} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">{fullName}</h2>
              <p className="text-[11px] text-muted-foreground truncate">
                {manualTask ? `En labor: ${manualTask.label} (${fmtElapsed(elapsedMs)})` : st.label}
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

        {/* Navigation Pills */}
        <div className="flex items-center gap-1 px-3 pb-2.5 border-b border-border overflow-x-auto scrollbar-none shrink-0">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  if (t.id !== "team") setActiveChatPartner(null);
                }}
                className={cn(
                  "flex-1 min-w-0 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap",
                  active
                    ? "bg-brand-600 text-white shadow-sm"
                    : "bg-muted/50 text-muted-foreground hover:text-foreground"
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none">
          {/* TAB 1: PERFIL */}
          {tab === "profile" && (
            <div className="p-4 space-y-5">
              {/* Avatar + info */}
              <div className="flex items-center gap-3.5 p-3.5 rounded-2xl border border-border bg-muted/20">
                <div className="relative group cursor-pointer shrink-0" onClick={() => fileRef.current?.click()}>
                  <NavAvatar url={localAvatar} name={fullName} size={56} />
                  <div className="absolute inset-0 rounded-full bg-black/50 opacity-0 group-active:opacity-100 transition-opacity flex items-center justify-center">
                    {uploadingAvatar
                      ? <div className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      : <Camera className="h-5 w-5 text-white" />}
                  </div>
                  <div className={`absolute -bottom-0.5 -right-0.5 h-4 w-4 rounded-full border-2 border-card ${st.color}`} />
                </div>
                <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} />
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-sm truncate">{fullName}</p>
                  <p className="text-xs text-muted-foreground capitalize">{agent?.rol || "agente"}</p>
                  <p className="text-xs text-muted-foreground truncate">{agentEmail}</p>
                </div>
              </div>

              {/* Accesos Rápidos */}
              <div className="grid grid-cols-2 gap-2.5">
                {canViewActivityTracker && (
                  <button
                    type="button"
                    onClick={() => setTab("activity")}
                    className="flex items-center gap-2.5 p-3 rounded-2xl border border-border bg-card hover:bg-muted/50 text-left transition-colors"
                  >
                    <div className="h-9 w-9 rounded-xl bg-violet-500/15 text-violet-500 grid place-items-center shrink-0">
                      <Activity className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">Labores & Jornada</p>
                      <p className="text-[10px] text-muted-foreground truncate">{manualTask ? manualTask.label : "Marcar labor"}</p>
                    </div>
                  </button>
                )}
                {canViewAgenda && (
                  <button
                    type="button"
                    onClick={() => setShowAgendaModal(true)}
                    className="flex items-center gap-2.5 p-3 rounded-2xl border border-border bg-card hover:bg-muted/50 text-left transition-colors"
                  >
                    <div className="h-9 w-9 rounded-xl bg-sky-500/15 text-sky-500 grid place-items-center shrink-0">
                      <Calendar className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">Agenda Completa</p>
                      <p className="text-[10px] text-muted-foreground truncate">Eventos y tareas</p>
                    </div>
                  </button>
                )}
                {canViewMisGarantias && (
                  <button
                    type="button"
                    onClick={() => setShowMisGarantiasModal(true)}
                    className="flex items-center gap-2.5 p-3 rounded-2xl border border-border bg-card hover:bg-muted/50 text-left transition-colors"
                  >
                    <div className="h-9 w-9 rounded-xl bg-emerald-500/15 text-emerald-500 grid place-items-center shrink-0">
                      <ShieldCheck className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">Mis Garantías</p>
                      <p className="text-[10px] text-muted-foreground truncate">Boletas y salidas</p>
                    </div>
                  </button>
                )}
                {isAdmin && (
                  <Link
                    href={adminHref}
                    onClick={onClose}
                    className="flex items-center gap-2.5 p-3 rounded-2xl border border-border bg-card hover:bg-muted/50 text-left transition-colors"
                  >
                    <div className="h-9 w-9 rounded-xl bg-amber-500/15 text-amber-500 grid place-items-center shrink-0">
                      <ArrowUpRight className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">Panel Admin</p>
                      <p className="text-[10px] text-muted-foreground truncate">Gestión y equipo</p>
                    </div>
                  </Link>
                )}
              </div>

              {/* Estado */}
              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-2">Estado de conexión</p>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(STATUS_LABELS).map(([key, { label, color }]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleStatusChange(key)}
                      className={cn(
                        "flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-medium border transition-all touch-target text-left",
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

              {/* Tema */}
              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-2">Apariencia</p>
                <div className="flex gap-2">
                  {[
                    { v: "light", icon: <Sun className="h-4 w-4" />, label: "Claro" },
                    { v: "system", icon: <Monitor className="h-4 w-4" />, label: "Auto" },
                    { v: "dark", icon: <Moon className="h-4 w-4" />, label: "Oscuro" },
                  ].map((o) => (
                    <button
                      key={o.v}
                      type="button"
                      onClick={() => setTheme(o.v)}
                      className={cn(
                        "flex-1 flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-medium border transition-all touch-target",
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
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 text-sm font-semibold hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors touch-target"
              >
                <LogOut className="h-4 w-4" />
                Cerrar sesión
              </button>
            </div>
          )}

          {/* TAB 2: LABORES MANUALES & JORNADA */}
          {tab === "activity" && canViewActivityTracker && (
            <div className="p-4 space-y-4">
              {/* Labor activa con cronómetro */}
              {manualTask && (
                <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                      <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                        Labor Activa
                      </span>
                    </div>
                    <p className="text-sm font-bold text-foreground truncate">{manualTask.label}</p>
                    <p className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {fmtElapsed(elapsedMs)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={stopManualTask}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold shadow-sm shrink-0 touch-target"
                  >
                    <Square className="h-3.5 w-3.5 fill-white" />
                    Finalizar
                  </button>
                </div>
              )}

              {/* Resumen de Jornada Hoy */}
              <div className="rounded-2xl border border-border bg-muted/20 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-brand-500" />
                    Jornada de Hoy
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
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-600 text-white text-[11px] font-bold"
                    >
                      Mi Actividad y Justificar
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2 rounded-xl bg-card border border-border/60">
                    <p className="text-[10px] text-muted-foreground">Activo</p>
                    <p className="text-sm font-black tabular-nums">{myMetrics?.totalActiveTime || "0m"}</p>
                  </div>
                  <div className="p-2 rounded-xl bg-card border border-border/60">
                    <p className="text-[10px] text-muted-foreground">Meta</p>
                    <p className="text-sm font-black tabular-nums">{myMetrics?.targetDailyHours ? `${myMetrics.targetDailyHours}h` : "—"}</p>
                  </div>
                  <div className="p-2 rounded-xl bg-card border border-border/60">
                    <p className="text-[10px] text-muted-foreground">Ingreso</p>
                    <p className="text-sm font-black tabular-nums">{myMetrics?.firstLoginTime || "—"}</p>
                  </div>
                </div>
              </div>

              {/* Buscador + Botón Gestionar Labores */}
              <div className="flex items-center gap-2">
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
                {canManageManualTasks && (
                  <button
                    type="button"
                    onClick={() => setShowManualTasksManagerModal(true)}
                    className="p-2.5 rounded-xl border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground shrink-0"
                    title="Configurar labores manuales"
                  >
                    <SlidersHorizontal className="h-4 w-4" />
                  </button>
                )}
              </div>

              {/* Grid de Labores Manuales */}
              <div className="grid grid-cols-2 gap-2">
                {filteredTasks.map((t) => {
                  const IconComp = getTaskIconComponent(t.iconName || t.label);
                  const iconColor = getTaskIconColor(t.iconName || t.label);
                  const isRunningThis = manualTask?.label === t.label;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      disabled={Boolean(manualTask && !isRunningThis)}
                      onClick={() => (isRunningThis ? stopManualTask() : startManualTask(t))}
                      className={cn(
                        "flex items-center gap-2.5 p-3 rounded-2xl border text-left transition-all touch-target",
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
                        <p className="text-xs font-bold text-foreground truncate">{t.label}</p>
                        <p className="text-[10px] text-muted-foreground truncate">{t.category}</p>
                      </div>
                      {!manualTask && <Play className="h-3 w-3 text-muted-foreground shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 3: EQUIPO & CHAT INTERNO */}
          {tab === "team" && (
            activeChatPartner && canViewInternalChat && agentEmail ? (
              <div className="h-full flex flex-col min-h-[420px]">
                <InternalChatView
                  channelId={buildDirectChannelId(agentEmail, activeChatPartner.email)}
                  channelName={activeChatPartner.name}
                  channelAvatar={activeChatPartner.avatar}
                  channelStatus={activeChatPartner.status}
                  currentUserEmail={agentEmail}
                  currentUserName={fullName}
                  onBack={() => setActiveChatPartner(null)}
                />
              </div>
            ) : (
              <div className="p-4 space-y-1.5">
                {others.length === 0 ? (
                  <div className="text-center py-8">
                    <Users className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                    <p className="text-xs text-muted-foreground">No hay otros agentes conectados</p>
                  </div>
                ) : (
                  others.map((a) => {
                    const n = [a?.nombre, a?.apellido].filter(Boolean).join(" ") || a?.email || "Agente";
                    const s = STATUS_LABELS[a?.status || "offline"] || STATUS_LABELS.offline;
                    return (
                      <div key={a?.email} className="flex items-center gap-3 px-3 py-2.5 rounded-xl border border-border/50 bg-card/60">
                        <div className="relative shrink-0">
                          <NavAvatar url={a?.avatar_url} name={n} size={36} />
                          <span className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-card ${s.color}`} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold truncate">{n}</p>
                          <p className="text-xs text-muted-foreground">{s.label}</p>
                        </div>
                        {canViewInternalChat && (
                          <button
                            type="button"
                            onClick={() =>
                              setActiveChatPartner({
                                email: a.email,
                                name: n,
                                avatar: a.avatar_url,
                                status: a.status,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-brand-500/10 text-brand-600 dark:text-brand-300 text-xs font-bold shrink-0"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            <span>Chat</span>
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )
          )}

          {/* TAB 4: AGENDA & TAREAS */}
          {tab === "agenda" && canViewAgenda && (
            <div className="p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <Link
                  href="/agenda"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-card text-xs font-bold text-foreground"
                >
                  <Calendar className="h-3.5 w-3.5 text-violet-500" />
                  Abrir página Agenda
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
          <ManualTasksManagerModal
            isOpen={showManualTasksManagerModal}
            onClose={() => setShowManualTasksManagerModal(false)}
            onTasksUpdated={(updated) => setManualTasksList(updated)}
          />
        </>
      )}
    </>
  );
}
