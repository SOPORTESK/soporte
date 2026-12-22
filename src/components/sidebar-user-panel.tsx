"use client";

import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { Camera, Lock, Eye, EyeOff, Check, X, ChevronUp, ChevronDown, ChevronLeft, Circle, LogOut, Activity as ActivityIcon, FileText, ChevronRight, X as XIcon, RefreshCw, Wrench, Coffee, Timer, BarChart3, Package, LayoutDashboard, ClipboardList, Sparkles, UserPlus, Briefcase, GraduationCap, Users, Utensils, Sandwich, Bath, Square, Trash2, Clock, CheckCircle2, Calendar, Maximize2, Minimize2, Plus, UserCheck, Save, MessageSquare, Search, Play, Layers, ShieldCheck, Phone, Settings, User, ExternalLink, Info, Copy } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { subscribeCasesRealtime, subscribeAgentsRealtime, emitAgentBroadcastClient } from "@/lib/cases-realtime-bus";
import { subscribeOracleRealtime } from "@/lib/oracle-realtime-client";
import { toCachedMediaUrl } from "@/lib/media-proxy";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { logActivity, flushPendingManualLogs } from "@/lib/activity-client";
import {
  getManualTaskStorageKey,
  isValidManualTaskForAgent,
  normalizeAgentEmail,
  readScopedManualTask,
  readScopedStoppedTask,
  removeScopedManualTask,
  removeScopedStoppedTask,
  writeScopedManualTask,
  writeScopedStoppedTask,
} from "@/lib/manual-task-storage";
import { isWorkHoursCR } from "@/lib/utils";
import { computeUnifiedActivityMetrics, formatDurationMs } from "@/lib/activity-engine";
import { ModalMyActivity } from "@/components/modal-my-activity";
import { ModalAgenda } from "@/components/modal-agenda";
import { MisGarantiasModal } from "@/components/mis-garantias-modal";
import { AgendaEvent, AgendaTask } from "@/app/api/agenda/route";
import { InternalChatView } from "@/components/internal-chat/internal-chat-view";
import { buildDirectChannelId } from "@/lib/internal-chat-types";
import { ManualTasksManagerModal, ManualTaskItem as DedicatedTaskItem, getTaskIconComponent, getTaskIconColor, Toilet } from "@/components/admin/manual-tasks-manager-modal";
import { openSekunetPopout } from "@/lib/popout";

interface Agent {
  email: string;
  nombre: string | null;
  apellido: string | null;
  rol: string;
  avatar_url?: string | null;
  status?: string | null;
  phone?: string | null;
}

interface OnlineAgent {
  email: string;
  nombre: string | null;
  apellido: string | null;
  avatar_url?: string | null;
  status?: string | null;
  last_seen_at?: string | null;
  rol?: string | null;
}

const STATUS_LABELS: Record<string, { label: string; color: string; icon?: string }> = {
  online:  { label: "En línea",     color: "bg-emerald-500" },
  away:    { label: "Ausente",      color: "bg-amber-400" },
  busy:    { label: "Atendiendo",   color: "bg-rose-500" },
  offline: { label: "Desconectado", color: "bg-gray-400" },
};

const IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutos (tolerancia de taller)

function getTaskIcon(name: string) {
  const lower = (name || "").toLowerCase();
  if (lower.includes("bodega")) return Package;
  if (lower.includes("exhibidor")) return LayoutDashboard;
  if (lower.includes("inventario")) return ClipboardList;
  if (lower.includes("limpieza") || lower.includes("orden") || lower.includes("acondicionamiento")) return Sparkles;
  if (lower.includes("residuo") || lower.includes("desecho") || lower.includes("reciclaj") || lower.includes("disposici")) return Trash2;
  if (lower.includes("ventanilla") || lower.includes("mostrador")) return UserPlus;
  if (lower.includes("diagnóst") || lower.includes("diagnostico") || lower.includes("repara") || lower.includes("mantenimiento") || lower.includes("taller") || lower.includes("mikrotik")) return Wrench;
  if (lower.includes("prueba") || lower.includes("validaci") || lower.includes("inspecci")) return CheckCircle2;
  if (lower.includes("reset") || lower.includes("firmware") || lower.includes("desvincul")) return RefreshCw;
  if (lower.includes("garantía") || lower.includes("garantia")) return ShieldCheck;
  if (lower.includes("venta") || lower.includes("cotiza") || lower.includes("cobro")) return Briefcase;
  if (lower.includes("capacita") || lower.includes("inducci") || lower.includes("entrena") || lower.includes("curso") || lower.includes("autoaprendizaje") || lower.includes("ojt")) return GraduationCap;
  if (lower.includes("descanso") || lower.includes("almuerzo") || lower.includes("comida") || lower.includes("café") || lower.includes("cafe")) return Sandwich;
  if (lower.includes("sanitaria") || lower.includes("baño") || lower.includes("bano") || lower.includes("inodoro") || lower.includes("wc") || lower.includes("miar") || lower.includes("cagar")) return Toilet;
  if (lower.includes("reunión") || lower.includes("reunion") || lower.includes("charla") || lower.includes("teams")) return Users;
  if (lower.includes("correo") || lower.includes("mail") || lower.includes("informe") || lower.includes("documentaci")) return FileText;
  if (lower.includes("llamada") || lower.includes("telefón") || lower.includes("telefon") || lower.includes("linkus")) return Phone;
  if (lower.includes("chat") || lower.includes("mensaj") || lower.includes("whatsapp")) return MessageSquare;
  if (lower.includes("reloj") || lower.includes("pausa")) return Clock;
  return Timer;
}

function getCategoryIcon(name: string) {
  const lower = (name || "").toLowerCase();
  if (lower.includes("soporte") || lower.includes("atención")) return Briefcase;
  if (lower.includes("servicio") || lower.includes("taller") && lower.includes("servicio")) return Wrench;
  if (lower.includes("control") || lower.includes("admin")) return ClipboardList;
  if (lower.includes("gestión del taller") || lower.includes("bodega")) return Package;
  if (lower.includes("residuo") || lower.includes("desecho") || lower.includes("reciclaj")) return Trash2;
  if (lower.includes("pausa") || lower.includes("descanso") || lower.includes("almuerzo")) return Sandwich;
  if (lower.includes("limpieza")) return Sparkles;
  if (lower.includes("capacita") || lower.includes("ojt")) return GraduationCap;
  return LayoutDashboard;
}

interface ManualTaskItem {
  label: string;
  short: string;
  category: string;
  subcategory?: string;
  icon: any;
}

const TAREAS_GROUPED: { group: string; color?: string; items: ManualTaskItem[] }[] = [
  {
    group: "Gestión del Taller",
    items: [
      { label: "Ir a Bodega", short: "Bodega", category: "Gestión del Taller", icon: Package },
      { label: "Exhibidores", short: "Exhibidores", category: "Gestión del Taller", icon: LayoutDashboard },
      { label: "Inventario y Actualización de Bodega GAR", short: "Inventario GAR", category: "Gestión del Taller", icon: ClipboardList },
      { label: "Limpieza de taller", short: "Limpieza", category: "Gestión del Taller", icon: Sparkles },
    ]
  },
  {
    group: "Servicio de Taller",
    items: [
      { label: "Iniciar Diagnóstico Físico", short: "Diagnóstico", category: "Servicio de Taller", icon: Wrench },
      { label: "Gestión de Residuos", short: "Residuos", category: "Gestión de Residuos", icon: Trash2 },
    ]
  },
  {
    group: "Soporte",
    items: [
      { label: "Ir a Ventanilla", short: "Ventanilla", category: "Soporte", icon: UserPlus },
      { label: "Soporte a Ventas", short: "Soporte Ventas", category: "Soporte", icon: Briefcase },
      { label: "Capacitacion de clientes", short: "Capacitar Cliente", category: "On-the-Job Training (OJT)", icon: GraduationCap },
      { label: "Reunión", short: "Reunión", category: "Control Administrativo", icon: Users },
    ]
  },
  {
    group: "Descansos",
    items: [
      { label: "Tiempo de Descanso", short: "Descanso", category: "Descansos", icon: Sandwich },
      { label: "Almuerzo", short: "Almuerzo", category: "Descansos", icon: Sandwich },
    ]
  },
  {
    group: "Pausa Sanitaria",
    items: [
      { label: "Pausa Sanitaria", short: "Sanitario", category: "Pausa Sanitaria", icon: Toilet },
      { label: "Baño (WC)", short: "Baño", category: "Pausa Sanitaria", icon: Toilet },
    ]
  }
];

const MACRO_COLOR_PALETTE = [
  {
    bg: "bg-orange-500/15",
    border: "border-orange-500/40",
    hover: "hover:bg-orange-500/25 hover:border-orange-500/70",
    text: "text-orange-950 dark:text-orange-200",
    iconBg: "bg-orange-500/25 text-orange-600 dark:text-orange-300 border-orange-500/40",
  },
  {
    bg: "bg-sky-500/15",
    border: "border-sky-500/40",
    hover: "hover:bg-sky-500/25 hover:border-sky-500/70",
    text: "text-sky-950 dark:text-sky-200",
    iconBg: "bg-sky-500/25 text-sky-600 dark:text-sky-300 border-sky-500/40",
  },
  {
    bg: "bg-emerald-500/15",
    border: "border-emerald-500/40",
    hover: "hover:bg-emerald-500/25 hover:border-emerald-500/70",
    text: "text-emerald-950 dark:text-emerald-200",
    iconBg: "bg-emerald-500/25 text-emerald-600 dark:text-emerald-300 border-emerald-500/40",
  },
  {
    bg: "bg-cyan-500/15",
    border: "border-cyan-500/40",
    hover: "hover:bg-cyan-500/25 hover:border-cyan-500/70",
    text: "text-cyan-950 dark:text-cyan-200",
    iconBg: "bg-cyan-500/25 text-cyan-600 dark:text-cyan-300 border-cyan-500/40",
  },
  {
    bg: "bg-purple-500/15",
    border: "border-purple-500/40",
    hover: "hover:bg-purple-500/25 hover:border-purple-500/70",
    text: "text-purple-950 dark:text-purple-200",
    iconBg: "bg-purple-500/25 text-purple-600 dark:text-purple-300 border-purple-500/40",
  },
  {
    bg: "bg-rose-500/15",
    border: "border-rose-500/40",
    hover: "hover:bg-rose-500/25 hover:border-rose-500/70",
    text: "text-rose-950 dark:text-rose-200",
    iconBg: "bg-rose-500/25 text-rose-600 dark:text-rose-300 border-rose-500/40",
  },
  {
    bg: "bg-amber-500/15",
    border: "border-amber-500/40",
    hover: "hover:bg-amber-500/25 hover:border-amber-500/70",
    text: "text-amber-950 dark:text-amber-200",
    iconBg: "bg-amber-500/25 text-amber-600 dark:text-amber-300 border-amber-500/40",
  },
  {
    bg: "bg-indigo-500/15",
    border: "border-indigo-500/40",
    hover: "hover:bg-indigo-500/25 hover:border-indigo-500/70",
    text: "text-indigo-950 dark:text-indigo-200",
    iconBg: "bg-indigo-500/25 text-indigo-600 dark:text-indigo-300 border-indigo-500/40",
  },
  {
    bg: "bg-teal-500/15",
    border: "border-teal-500/40",
    hover: "hover:bg-teal-500/25 hover:border-teal-500/70",
    text: "text-teal-950 dark:text-teal-200",
    iconBg: "bg-teal-500/25 text-teal-600 dark:text-teal-300 border-teal-500/40",
  },
  {
    bg: "bg-pink-500/15",
    border: "border-pink-500/40",
    hover: "hover:bg-pink-500/25 hover:border-pink-500/70",
    text: "text-pink-950 dark:text-pink-200",
    iconBg: "bg-pink-500/25 text-pink-600 dark:text-pink-300 border-pink-500/40",
  },
];

function AvatarImg({ url, name, size = 36 }: { url?: string | null; name?: string | null; size?: number }) {
  const safeName = (typeof name === "string" ? name : "").trim() || "Usuario";
  const initials = safeName
    .split(/\s+/)
    .filter(Boolean)
    .map(w => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase() || "U";
  const colors = ["bg-violet-500", "bg-indigo-500", "bg-sky-500", "bg-emerald-500", "bg-amber-500", "bg-rose-500"];
  const color = colors[safeName.charCodeAt(0) % colors.length];

  if (url) {
    return <img src={toCachedMediaUrl(url)} alt={safeName} style={{ width: size, height: size }} className="rounded-full object-cover ring-2 ring-border" />;
  }
  return (
    <div style={{ width: size, height: size, fontSize: size * 0.35 }} className={`${color} rounded-full flex items-center justify-center text-white font-bold shrink-0`}>
      {initials}
    </div>
  );
}

export function SidebarUserPanel({ 
  agent, 
  onlineAgents, 
  canViewActivityTracker,
  canViewAgenda = true,
  canViewMisGarantias = true,
  canCreateGarantias = true,
  canEditGarantias = true,
  canManageManualTasks,
  canViewInternalChat = true,
}: { 
  agent: Agent; 
  onlineAgents: OnlineAgent[]; 
  canViewActivityTracker?: boolean; 
  canViewAgenda?: boolean;
  canViewMisGarantias?: boolean;
  canCreateGarantias?: boolean;
  canEditGarantias?: boolean;
  canManageManualTasks?: boolean;
  canViewInternalChat?: boolean;
}) {
  const isCbatista = agent?.email === "cbatista@sekunet.com" || !agent?.email;
  const safeAgent: Agent = {
    nombre: agent?.nombre ?? (isCbatista ? "César Andrés" : null),
    apellido: agent?.apellido ?? (isCbatista ? "Batista" : null),
    phone: agent?.phone ?? null,
    avatar_url: agent?.avatar_url ?? null,
    status: agent?.status ?? "online",
    rol: agent?.rol || (isCbatista ? "superadmin" : "tecnico"),
    email: agent?.email || "cbatista@sekunet.com",
  };
  const canAccessAdmin = ["admin", "superadmin"].includes(safeAgent.rol);
  const hasActivityAccess = canViewActivityTracker !== undefined ? canViewActivityTracker : canAccessAdmin;
  const hasManageManualTasksAccess = canManageManualTasks !== undefined ? canManageManualTasks : canAccessAdmin;
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"profile" | "team" | "activity" | "agenda" | "about">("profile");
  const [aboutInfo, setAboutInfo] = useState<{
    appName?: string;
    version?: string;
    commit?: string;
    buildId?: string;
    nextVersion?: string;
    nodeVersion?: string;
    uptimeSeconds?: number;
  } | null>(null);
  const [aboutLoading, setAboutLoading] = useState(false);

  const loadAboutInfo = useCallback(async () => {
    setAboutLoading(true);
    try {
      const res = await fetch("/api/app-version", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setAboutInfo(data);
      }
    } catch {}
    finally {
      setAboutLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "about" && open && !aboutInfo && !aboutLoading) {
      loadAboutInfo();
    }
  }, [tab, open, aboutInfo, aboutLoading, loadAboutInfo]);
  const [showAgendaModal, setShowAgendaModal] = useState(false);
  const [panelAgendaEvents, setPanelAgendaEvents] = useState<AgendaEvent[]>([]);
  const [panelAgendaTasks, setPanelAgendaTasks] = useState<AgendaTask[]>([]);
  const [panelAgendaTab, setPanelAgendaTab] = useState<"tasks" | "events">("tasks");
  const [newQuickTaskTitle, setNewQuickTaskTitle] = useState("");
  const [creatingQuickTask, setCreatingQuickTask] = useState(false);
  const [status, setStatus] = useState(safeAgent.status === "busy" ? "busy" : "online");
  const [showMisGarantiasModal, setShowMisGarantiasModal] = useState(false);
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  const manualTaskRef = useRef<{ type: string; label: string; subcategory?: string; start: number } | null>(null);
  const [teammateTasks, setTeammateTasks] = useState<Record<string, string>>({});

  // Tolerancia oficial de inactividad configurada por los administradores (en minutos)
  const [toleranceMin, setToleranceMin] = useState<number>(3);

  useEffect(() => {
    fetch("/api/activity/schedule")
      .then((r) => r.json())
      .then((data) => {
        if (data?.toleranceMinutes && Number(data.toleranceMinutes) > 0) {
          setToleranceMin(Number(data.toleranceMinutes));
        }
      })
      .catch(() => {});
  }, []);

  const [avatarUrl, setAvatarUrl] = useState(safeAgent.avatar_url || null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [pwd, setPwd] = useState("");
  const [pwd2, setPwd2] = useState("");
  const [showPwdVal, setShowPwdVal] = useState(false);
  const [showPwd2Val, setShowPwd2Val] = useState(false);
  const [savingPwd, setSavingPwd] = useState(false);
  const [profileNombre, setProfileNombre] = useState(safeAgent.nombre || "");
  const [profileApellido, setProfileApellido] = useState(safeAgent.apellido || "");
  const [savingProfile, setSavingProfile] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const fullName = [profileNombre || safeAgent.nombre, profileApellido || safeAgent.apellido].filter(Boolean).join(" ") || safeAgent.email || "Usuario";

  // Gestión de agentes del equipo en tiempo real (para reflejar estados y ocultar desconectados)
  const [teamAgents, setTeamAgents] = useState<OnlineAgent[]>(() => onlineAgents || []);

  useEffect(() => {
    if (Array.isArray(onlineAgents) && onlineAgents.length > 0) {
      setTeamAgents((prev) => {
        const map = new Map<string, OnlineAgent>();
        prev.forEach(a => { if (a?.email) map.set(a.email.toLowerCase(), a); });
        onlineAgents.forEach(a => {
          if (a?.email) {
            const key = a.email.toLowerCase();
            const existing = map.get(key);
            map.set(key, existing ? { ...existing, ...a, last_seen_at: a.last_seen_at || existing.last_seen_at } : a);
          }
        });
        return Array.from(map.values());
      });
    }
  }, [onlineAgents]);

  useEffect(() => {
    const fetchTeam = async () => {
      try {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("email, nombre, apellido, avatar_url, status, last_seen_at, rol")
          .not("rol", "in", "(bot,sistema)")
          .not("email", "in", "(technician_assistant@sekunet.com,whatsapp_agent@sekunet.com,system_prompt@sekunet.com)");
        if (!error && Array.isArray(data)) {
          setTeamAgents(data);
        }
      } catch {}
    };

    let lastTeamFetch = Date.now();
    fetchTeam();
    const handleTeamFocus = () => {
      if (Date.now() - lastTeamFetch > 600000) {
        lastTeamFetch = Date.now();
        fetchTeam();
      }
    };
    window.addEventListener("focus", handleTeamFocus);

    const unsubscribeAgents = subscribeAgentsRealtime(supabase, (updated) => {
      if (updated?.fullReload) {
        fetchTeam();
        return;
      }
      if (!updated || !updated.email) return;
      const emailLower = updated.email.toLowerCase();
      if (updated.eventType === "DELETE") {
        setTeamAgents((prev) => prev.filter((a) => a.email.toLowerCase() !== emailLower));
        return;
      }
      setTeamAgents((prev) => {
        const existingIdx = prev.findIndex((a) => a.email.toLowerCase() === emailLower);
        if (existingIdx >= 0) {
          const copy = [...prev];
          copy[existingIdx] = { ...copy[existingIdx], ...updated };
          return copy;
        }
        return [...prev, updated as any];
      });
    });

    return () => {
      window.removeEventListener("focus", handleTeamFocus);
      unsubscribeAgents();
    };
  }, [supabase]);

  // Conteo de casos abiertos en atención para auto-activar estado "Ocupado" (Rojo)
  const [activeChatsCount, setActiveChatsCount] = useState<number>(0);
  const activeChatsRef = useRef<number>(0);
  useEffect(() => {
    activeChatsRef.current = activeChatsCount;
  }, [activeChatsCount]);

  useEffect(() => {
    if (!safeAgent.email) return;

    const checkActiveChats = async () => {
      try {
        const { count, error } = await supabase
          .from("sek_cases")
          .select("id", { count: "exact", head: true })
          .ilike("assigned_to", safeAgent.email)
          .eq("estado", "abierto");

        if (error) return;
        const currentCount = count || 0;
        setActiveChatsCount(currentCount);

        // Si el agente tiene chats abiertos asignados:
        // Debe estar en "busy" (Rojo: Ocupado - Atendiendo clientes), excepto si está en "away" o "offline"
        if (currentCount > 0) {
          if (statusRef.current === "online") {
            setStatus("busy");
            fetch("/api/profile/status", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ status: "busy", email: safeAgent.email }),
            }).catch(() => {});
          }
        } else {
          // Si ya no tiene chats abiertos asignados (count === 0) y no hay labor manual activa:
          // Regresa automáticamente a "online" (Verde: En línea)
          if (statusRef.current === "busy" && !manualTaskRef.current) {
            setStatus("online");
            fetch("/api/profile/status", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ status: "online", email: safeAgent.email, manualTaskLabel: null }),
            }).catch(() => {});
          }
        }
      } catch {}
    };

    let debounceTimer: any = null;
    let lastActiveChatsCheck = Date.now();
    const ownEmailLower = safeAgent.email.toLowerCase();
    const debouncedCheck = (payload?: any) => {
      if (payload) {
        if (payload.eventType === "UPDATE") {
          if (payload.action === "deltaEntry" && !payload.new?.estado && payload.new?.assigned_to === undefined) {
            return;
          }
          if (payload.new && payload.old && payload.old.estado !== undefined) {
            if (payload.new.estado === payload.old.estado && payload.new.assigned_to === payload.old.assigned_to) {
              return;
            }
          }
        }
        // Ignorar eventos de casos que pertenecen claramente a otros agentes
        const newAssigned = payload.new?.assigned_to;
        const oldAssigned = payload.old?.assigned_to;
        if (newAssigned !== undefined || oldAssigned !== undefined) {
          const involvesMe =
            String(newAssigned || "").toLowerCase() === ownEmailLower ||
            String(oldAssigned || "").toLowerCase() === ownEmailLower;
          if (!involvesMe) return;
        }
      }
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        lastActiveChatsCheck = Date.now();
        checkActiveChats();
      }, 4000);
    };

    checkActiveChats();
    const handleChatsFocus = () => {
      if (Date.now() - lastActiveChatsCheck > 300000) {
        debouncedCheck();
      }
    };
    window.addEventListener("focus", handleChatsFocus);

    const unsubscribeCases = subscribeCasesRealtime(supabase, debouncedCheck);

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      window.removeEventListener("focus", handleChatsFocus);
      unsubscribeCases();
    };
  }, [safeAgent.email, supabase]);

  useEffect(() => {
    if (safeAgent.nombre !== undefined) setProfileNombre(safeAgent.nombre || "");
    if (safeAgent.apellido !== undefined) setProfileApellido(safeAgent.apellido || "");
  }, [safeAgent.nombre, safeAgent.apellido]);

  const handleSaveProfile = async () => {
    if (!safeAgent.email) return;
    setSavingProfile(true);
    try {
      const nextNombre = profileNombre.trim();
      const nextApellido = profileApellido.trim();
      const { error } = await supabase
        .from("sek_agent_config")
        .update({ nombre: nextNombre, apellido: nextApellido })
        .ilike("email", safeAgent.email);
      if (error) throw error;
      emitAgentBroadcastClient({
        email: safeAgent.email,
        nombre: nextNombre,
        apellido: nextApellido,
      });
      toast.success("Perfil actualizado con éxito");
      router.refresh();
    } catch (e: any) {
      toast.error(e.message || "Error al actualizar perfil");
    } finally {
      setSavingProfile(false);
    }
  };

  // ── ESTADOS DE MENSAJERÍA INTERNA (DIRECTOS Y GRUPAL) ──
  const [selectedChat, setSelectedChat] = useState<{
    channelId: string;
    channelName: string;
    channelAvatar?: string | null;
    channelStatus?: string | null;
    isGroup?: boolean;
  } | null>(null);
  const [chatUnreadCounts, setChatUnreadCounts] = useState<Record<string, number>>({});
  const [totalChatUnread, setTotalChatUnread] = useState<number>(0);
  const [teamChatExpanded, setTeamChatExpanded] = useState<boolean>(false);
  const [isPanelShaking, setIsPanelShaking] = useState<boolean>(false);

  // Popup flotante en el centro superior (6 segundos de duración, 100% visual)
  const [incomingPopup, setIncomingPopup] = useState<{
    channelId: string;
    senderName: string;
    senderAvatar?: string | null;
    content: string;
    isGroup: boolean;
    channelStatus?: string | null;
  } | null>(null);
  const popupTimerRef = useRef<any>(null);

  const chatUnreadCountsRef = useRef<Record<string, number>>({});
  const totalChatUnreadRef = useRef<number>(0);
  const chatViewStateRef = useRef({ open: false, tab: "profile", selectedChannelId: "", expanded: false });
  useEffect(() => {
    chatViewStateRef.current = {
      open,
      tab,
      selectedChannelId: selectedChat?.channelId || "",
      expanded: teamChatExpanded,
    };
  }, [open, tab, selectedChat, teamChatExpanded]);

  const triggerIncomingAlert = useCallback((data: {
    channelId: string;
    senderName: string;
    senderAvatar?: string | null;
    content?: string;
    mediaUrl?: string | null;
    isGroup?: boolean;
    channelStatus?: string | null;
  }) => {
    // Alerta puramente visual (sin sonido)
    try {
      (window as any).electronAPI?.notificarMensajeInterno?.({
        channelId: data.channelId,
        senderName: data.senderName,
        content: data.content || (data.mediaUrl ? "📎 Archivo adjunto" : ""),
        isGroup: data.isGroup || data.channelId === "group_general",
      });
    } catch {}

    if (popupTimerRef.current) clearTimeout(popupTimerRef.current);
    setIncomingPopup({
      channelId: data.channelId,
      senderName: data.senderName,
      senderAvatar: data.senderAvatar,
      content: data.content || (data.mediaUrl ? "📎 Archivo adjunto" : "Nuevo mensaje interno"),
      isGroup: data.isGroup || data.channelId === "group_general",
      channelStatus: data.channelStatus,
    });
    popupTimerRef.current = setTimeout(() => {
      setIncomingPopup(null);
    }, 6000);
  }, []);

  const loadChatConversations = useCallback(async () => {
    try {
      const res = await fetch("/api/internal-chat/conversations");
      const data = await res.json();
      if (data.success && Array.isArray(data.conversations)) {
        const counts: Record<string, number> = {};
        for (const c of data.conversations) {
          counts[c.channelId] = c.unreadCount || 0;
        }
        const newTotal = Number(data.totalUnread || 0);

        // Comparación estricta para evitar re-renders y parpadeos innecesarios
        const prevCounts = chatUnreadCountsRef.current;
        const prevKeys = Object.keys(prevCounts);
        const newKeys = Object.keys(counts);
        const hasCountsChanged =
          prevKeys.length !== newKeys.length ||
          newKeys.some((k) => prevCounts[k] !== counts[k]);

        if (hasCountsChanged) {
          chatUnreadCountsRef.current = counts;
          setChatUnreadCounts(counts);
        }

        if (totalChatUnreadRef.current !== newTotal) {
          const prevTotal = totalChatUnreadRef.current;
          totalChatUnreadRef.current = newTotal;
          setTotalChatUnread(newTotal);

          // Si incrementó el conteo de no leídos por polling, alerta visual en desktop
          if (newTotal > prevTotal && prevTotal > 0) {
            try {
              (window as any).electronAPI?.notificarMensajeInterno?.({
                channelId: "group_general",
                senderName: "Equipo Sekunet",
                content: `Tienes ${newTotal} mensajes internos sin leer`,
                isGroup: true,
              });
            } catch {}
          }
        }
      }
    } catch {}
  }, []);

  useEffect(() => {
    let lastChatConvFetch = Date.now();
    loadChatConversations();
    fetch("/api/profile/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.tasks && typeof d.tasks === "object") {
          setTeammateTasks(d.tasks);
        }
      })
      .catch(() => {});

    const handleFocus = () => {
      if (Date.now() - lastChatConvFetch > 120000) {
        lastChatConvFetch = Date.now();
        loadChatConversations();
      }
    };
    window.addEventListener("focus", handleFocus);

    const myEmailLower = (safeAgent.email || "").toLowerCase();
    const isChannelForMe = (chId?: string, senderEmail?: string) => {
      if (!chId) return false;
      if (chId === "group_general") return true;
      if (senderEmail && myEmailLower) {
        return chId === buildDirectChannelId(myEmailLower, senderEmail);
      }
      return myEmailLower ? chId.toLowerCase().includes(myEmailLower) : false;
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
          const isFromOther = msg.senderEmail?.toLowerCase() !== myEmailLower;
          const st = chatViewStateRef.current;
          const isViewingThisChannel = Boolean(
            st.selectedChannelId === msg.channelId && ((st.open && st.tab === "team") || st.expanded)
          );

          if (isFromOther && !isViewingThisChannel) {
            setChatUnreadCounts((prev) => ({
              ...prev,
              [msg.channelId]: (prev[msg.channelId] || 0) + 1,
            }));
            setTotalChatUnread((prev) => prev + 1);

            triggerIncomingAlert({
              channelId: msg.channelId,
              senderName: msg.senderName,
              senderAvatar: msg.senderAvatar,
              content: msg.content,
              mediaUrl: msg.mediaUrl,
              isGroup: msg.channelId === "group_general" || msg.isGroup,
            });
          }
          loadChatConversations();
        }
        return;
      }

      if (ev.kind === "internal_nudge") {
        if (ev.senderEmail?.toLowerCase() !== myEmailLower && isChannelForMe(ev.channelId, ev.senderEmail)) {
          setIsPanelShaking(true);
          const st = chatViewStateRef.current;
          const isViewingThisChannel = Boolean(
            st.selectedChannelId === ev.channelId && ((st.open && st.tab === "team") || st.expanded)
          );
          if (!isViewingThisChannel) {
            triggerIncomingAlert({
              channelId: ev.channelId,
              senderName: ev.senderName || "Compañero",
              content: "⚡ ¡Te envió un zumbido!",
              isGroup: ev.channelId === "group_general",
            });
          }
          setTimeout(() => setIsPanelShaking(false), 900);
        }
      }
    });

    const onOpenChannel = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail?.channelId) return;
      setOpen(true);
      setTab("team");
      setSelectedChat({
        channelId: detail.channelId,
        channelName: detail.channelName || (detail.isGroup ? "Chat General del Equipo" : "Compañero"),
        channelAvatar: detail.senderAvatar || null,
        channelStatus: null,
        isGroup: Boolean(detail.isGroup),
      });
      setChatUnreadCounts((prev) => {
        const copy = { ...prev };
        const current = copy[detail.channelId] || 0;
        delete copy[detail.channelId];
        setTotalChatUnread((t) => Math.max(0, t - current));
        return copy;
      });
    };
    window.addEventListener("sek_open_internal_channel", onOpenChannel);

    return () => {
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("sek_open_internal_channel", onOpenChannel);
      unsubOracle();
      if (popupTimerRef.current) clearTimeout(popupTimerRef.current);
    };
  }, [loadChatConversations, safeAgent.email, triggerIncomingAlert]);

  const openInternalChat = (channelId: string, name: string, avatar?: string | null, status?: string | null, isGroup = false) => {
    setSelectedChat({ channelId, channelName: name, channelAvatar: avatar, channelStatus: status, isGroup });
    setChatUnreadCounts((prev) => {
      const copy = { ...prev };
      const current = copy[channelId] || 0;
      delete copy[channelId];
      setTotalChatUnread((t) => Math.max(0, t - current));
      return copy;
    });
  };

function ManualTaskTimerBadge({ start }: { start: number }) {
  const [timeStr, setTimeStr] = useState(() => {
    const ms = Math.max(0, Date.now() - start);
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    return h > 0
      ? `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`
      : `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  });

  useEffect(() => {
    const ticker = setInterval(() => {
      const ms = Math.max(0, Date.now() - start);
      const h = Math.floor(ms / 3600000);
      const m = Math.floor((ms % 3600000) / 60000);
      const s = Math.floor((ms % 60000) / 1000);
      setTimeStr(
        h > 0
          ? `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`
          : `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`
      );
    }, 1000);
    return () => clearInterval(ticker);
  }, [start]);

  return (
    <span className="text-xs font-mono font-bold text-violet-700 dark:text-violet-200 tabular-nums px-2 py-1 rounded-md bg-violet-500/15 dark:bg-slate-900/80 border border-violet-500/30 shrink-0">
      {timeStr}
    </span>
  );
}

  const [myMetrics, setMyMetrics] = useState<any>(null);
  const [showActivityModal, setShowActivityModal] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const [manualTask, setManualTask] = useState<{ type: string; label: string; subcategory?: string; start: number } | null>(null);
  const [hoveredManualTask, setHoveredManualTask] = useState<any>(null);
  const isStoppingTaskRef = useRef(false);
  const stoppedTombstoneRef = useRef<{ label: string; stoppedAt: number } | null>(null);

  useEffect(() => {
    const saved = readScopedStoppedTask(safeAgent.email);
    if (saved) stoppedTombstoneRef.current = saved;
  }, [safeAgent.email]);

  // Categorías dinámicas sincronizadas con "Gestionar Categorías"
  const [categoriesConfig, setCategoriesConfig] = useState<any[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = localStorage.getItem("sek_categories_list");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [appMappingsConfig, setAppMappingsConfig] = useState<Record<string, any>>(() => {
    if (typeof window === "undefined") return {};
    try {
      const saved = localStorage.getItem("sek_app_categories");
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    const loadCategoriesFromServer = () => {
      fetch("/api/activity/app-categories")
        .then((r) => r.json())
        .then((data) => {
          if (Array.isArray(data?.categories) && data.categories.length > 0) {
            setCategoriesConfig(data.categories);
            try {
              localStorage.setItem("sek_categories_list", JSON.stringify(data.categories));
            } catch {}
          }
          if (data?.appMappings && typeof data.appMappings === "object") {
            setAppMappingsConfig((prev) => ({
              ...prev,
              ...data.appMappings,
            }));
            try {
              localStorage.setItem("sek_app_categories", JSON.stringify(data.appMappings));
            } catch {}
          }
        })
        .catch(() => {});
    };

    const handleUpdate = (e?: Event) => {
      // 1. Sincronización inmediata desde memoria (CustomEvent detail) o localStorage
      try {
        const detail = (e as CustomEvent)?.detail;
        if (detail && typeof detail === "object") {
          setAppMappingsConfig(detail);
        } else {
          const saved = localStorage.getItem("sek_app_categories");
          if (saved) {
            setAppMappingsConfig(JSON.parse(saved));
          }
        }
      } catch {}
      // 2. Comprobar también con el servidor
      loadCategoriesFromServer();
    };

    loadCategoriesFromServer();
    window.addEventListener("sekunet_categories_updated", handleUpdate);
    window.addEventListener("storage", handleUpdate);
    return () => {
      window.removeEventListener("sekunet_categories_updated", handleUpdate);
      window.removeEventListener("storage", handleUpdate);
    };
  }, []);

  useEffect(() => {
    if (tab === "agenda" || open) {
      fetch("/api/agenda")
        .then((r) => r.json())
        .then((d) => {
          if (Array.isArray(d?.events)) setPanelAgendaEvents(d.events);
          if (Array.isArray(d?.tasks)) setPanelAgendaTasks(d.tasks);
        })
        .catch(() => {});
    }
  }, [tab, open]);

  const [showManualTasksManagerModal, setShowManualTasksManagerModal] = useState(false);
  const [dedicatedManualTasks, setDedicatedManualTasks] = useState<DedicatedTaskItem[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = localStorage.getItem("sek_manual_tasks_list");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [manualSearchQuery, setManualSearchQuery] = useState<string>("");
  const orderStorageKey = useMemo(
    () => `sek_manual_tasks_order_${(safeAgent?.email || "default").toLowerCase()}`,
    [safeAgent?.email]
  );
  const [customTaskOrder, setCustomTaskOrder] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = localStorage.getItem(`sek_manual_tasks_order_${(safeAgent?.email || "default").toLowerCase()}`);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [isReorderingManualTasks, setIsReorderingManualTasks] = useState(false);
  const [draggedTaskLabel, setDraggedTaskLabel] = useState<string | null>(null);
  const [dragOverTaskLabel, setDragOverTaskLabel] = useState<string | null>(null);
  const reorderSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const persistTaskOrderToServer = useCallback(
    async (nextOrder: string[]) => {
      try {
        const res = await fetch("/api/activity/manual-tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reorder", order: nextOrder }),
        });
        const data = await res.json();
        if (data?.success && Array.isArray(data.tasks)) {
          setDedicatedManualTasks(data.tasks);
          try {
            localStorage.setItem("sek_manual_tasks_list", JSON.stringify(data.tasks));
          } catch {}
        }
      } catch {}

      try {
        const syncEmail = normalizeAgentEmail(safeAgent.email);
        if (syncEmail) {
          supabase.channel(`sek_manual_task_sync_${syncEmail}`).send({
            type: "broadcast",
            event: "manual_task_change",
            payload: { action: "reorder", order: nextOrder },
          });
        }
      } catch {}
    },
    [safeAgent.email, supabase]
  );

  const loadDedicatedTasks = useCallback(() => {
    const emailParam = encodeURIComponent((safeAgent?.email || "").toLowerCase());
    fetch(`/api/activity/manual-tasks?email=${emailParam}&_t=${Date.now()}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (data?.success && Array.isArray(data.tasks)) {
          setDedicatedManualTasks(data.tasks);
          try {
            localStorage.setItem("sek_manual_tasks_list", JSON.stringify(data.tasks));
          } catch {}
        }
        if (Array.isArray(data?.customOrder) && data.customOrder.length > 0) {
          setCustomTaskOrder(data.customOrder);
          try {
            localStorage.setItem(orderStorageKey, JSON.stringify(data.customOrder));
          } catch {}
        } else {
          // Si este navegador (ej. localhost) ya tenía un orden personalizado guardado localmente y el servidor aún no, sincronizarlo al servidor automáticamente
          try {
            const localRaw = localStorage.getItem(orderStorageKey);
            if (localRaw) {
              const localParsed = JSON.parse(localRaw);
              if (Array.isArray(localParsed) && localParsed.length > 0) {
                persistTaskOrderToServer(localParsed);
              }
            }
          } catch {}
        }
      })
      .catch(() => {});
  }, [safeAgent?.email, orderStorageKey, persistTaskOrderToServer]);

  useEffect(() => {
    const handleDedicatedUpdate = (e?: Event) => {
      try {
        const detail = (e as CustomEvent)?.detail;
        if (detail && Array.isArray(detail)) {
          setDedicatedManualTasks([...detail]);
          try {
            localStorage.setItem("sek_manual_tasks_list", JSON.stringify(detail));
          } catch {}
          return;
        }
        const saved = localStorage.getItem("sek_manual_tasks_list");
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            setDedicatedManualTasks(parsed);
            return;
          }
        }
      } catch {}
      loadDedicatedTasks();
    };

    let lastDedicatedTasksFetch = Date.now();
    const handleWindowFocus = () => {
      if (Date.now() - lastDedicatedTasksFetch > 600000) {
        lastDedicatedTasksFetch = Date.now();
        loadDedicatedTasks();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && Date.now() - lastDedicatedTasksFetch > 600000) {
        lastDedicatedTasksFetch = Date.now();
        loadDedicatedTasks();
      }
    };

    loadDedicatedTasks();
    window.addEventListener("sekunet_manual_tasks_updated", handleDedicatedUpdate);
    window.addEventListener("storage", handleDedicatedUpdate);
    window.addEventListener("focus", handleWindowFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("sekunet_manual_tasks_updated", handleDedicatedUpdate);
      window.removeEventListener("storage", handleDedicatedUpdate);
      window.removeEventListener("focus", handleWindowFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [loadDedicatedTasks]);

  useEffect(() => {
    if (tab === "activity" && open) {
      loadDedicatedTasks();
    }
  }, [tab, open, loadDedicatedTasks]);

  const manualTasksList = useMemo(() => {
    // Obtenemos ÚNICAMENTE las tareas/procesos que tienen is_manual_task === true en appMappingsConfig
    const tasks: { label: string; short: string; category: string; subcategory?: string; icon: any; iconName?: string }[] = [];

    if (appMappingsConfig && typeof appMappingsConfig === "object") {
      for (const [appName, val] of Object.entries(appMappingsConfig)) {
        if (!appName || appName === "Formación de Usuarios") continue;

        let isManual = false;
        let category = "Servicio de Taller";
        let subcategory: string | undefined = undefined;

        if (val && typeof val === "object") {
          isManual = val.is_manual_task === true;
          category = val.category || "Servicio de Taller";
          subcategory = val.subcategory || undefined;
        }

        // Si fue desvinculada o marcada en Sin Clasificar, NUNCA debe mostrarse en labores manuales
        if (category === "Sin Clasificar" || category === "auto" || category === "unassigned") {
          continue;
        }

        if (isManual) {
          tasks.push({
            label: appName.trim(),
            short: appName.trim(),
            category,
            subcategory,
            icon: getTaskIcon(appName.trim()),
          });
        }
      }
    }

    return tasks;
  }, [appMappingsConfig]);

  // Lista efectiva: Prioriza la lista dedicada gestionada en el nuevo panel
  const effectiveManualTasks = useMemo(() => {
    if (dedicatedManualTasks.length > 0) {
      return dedicatedManualTasks.map((t) => ({
        label: t.label,
        short: t.label,
        category: t.category,
        subcategory: t.subcategory || undefined,
        icon: getTaskIconComponent(t.iconName || t.label),
        iconName: t.iconName,
        iconColor: getTaskIconColor(t.iconName || t.label),
      }));
    }
    return manualTasksList.map((t) => ({
      ...t,
      iconColor: getTaskIconColor((t as any).iconName || t.label),
    }));
  }, [dedicatedManualTasks, manualTasksList]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(orderStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setCustomTaskOrder(parsed);
      }
    } catch {}
  }, [orderStorageKey]);

  const orderedManualTasks = useMemo(() => {
    if (!customTaskOrder || customTaskOrder.length === 0) return effectiveManualTasks;
    const orderMap = new Map<string, number>();
    customTaskOrder.forEach((lbl, idx) => orderMap.set(lbl, idx));
    return [...effectiveManualTasks].sort((a, b) => {
      const idxA = orderMap.has(a.label) ? orderMap.get(a.label)! : 9999;
      const idxB = orderMap.has(b.label) ? orderMap.get(b.label)! : 9999;
      return idxA - idxB;
    });
  }, [effectiveManualTasks, customTaskOrder]);

  // Tareas mostradas (filtradas si hay búsqueda, o todas directamente respetando el orden personalizado)
  const displayedManualTasks = useMemo(() => {
    const q = (manualSearchQuery || "").trim().toLowerCase();
    if (!q) return orderedManualTasks;
    return orderedManualTasks.filter(
      (item) =>
        (item?.label || "").toLowerCase().includes(q) ||
        (item?.subcategory ? String(item.subcategory).toLowerCase().includes(q) : false) ||
        (item?.category ? String(item.category).toLowerCase().includes(q) : false)
    );
  }, [orderedManualTasks, manualSearchQuery]);

  const handleTaskDragStart = (e: React.DragEvent<HTMLButtonElement>, label: string) => {
    setDraggedTaskLabel(label);
    try {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", label);
    } catch {}
  };

  const handleTaskDragOver = (e: React.DragEvent<HTMLButtonElement>, targetLabel: string) => {
    e.preventDefault();
    try {
      e.dataTransfer.dropEffect = "move";
    } catch {}
    if (!draggedTaskLabel || draggedTaskLabel === targetLabel) return;
    setDragOverTaskLabel(targetLabel);

    const currentLabels = orderedManualTasks.map((t) => t.label);
    const fromIdx = currentLabels.indexOf(draggedTaskLabel);
    const toIdx = currentLabels.indexOf(targetLabel);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;

    const nextOrder = [...currentLabels];
    const [moved] = nextOrder.splice(fromIdx, 1);
    nextOrder.splice(toIdx, 0, moved);
    setCustomTaskOrder(nextOrder);
    try {
      localStorage.setItem(orderStorageKey, JSON.stringify(nextOrder));
    } catch {}

    if (reorderSaveTimerRef.current) clearTimeout(reorderSaveTimerRef.current);
    reorderSaveTimerRef.current = setTimeout(() => {
      persistTaskOrderToServer(nextOrder);
    }, 280);
  };

  const handleTaskDragEnd = () => {
    setDraggedTaskLabel(null);
    setDragOverTaskLabel(null);
  };

  const resetManualTaskOrder = async () => {
    setCustomTaskOrder([]);
    try {
      localStorage.removeItem(orderStorageKey);
    } catch {}
    try {
      await fetch("/api/activity/manual-tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset-order" }),
      });
      const syncEmail = normalizeAgentEmail(safeAgent.email);
      if (syncEmail) {
        supabase.channel(`sek_manual_task_sync_${syncEmail}`).send({
          type: "broadcast",
          event: "manual_task_change",
          payload: { action: "reset-order" },
        });
      }
      loadDedicatedTasks();
    } catch {}
    toast.success("Orden original restablecido");
  };

  useEffect(() => {
    if (tab === "activity" && !hasActivityAccess) {
      setTab("profile");
    }
  }, [hasActivityAccess, tab]);

  // Sincronización robusta y bidireccional de labor manual (Electron <-> Pestañas <-> Localhost):
  // 1) Lee localStorage al montar
  // 2) Sincroniza entre pestañas locales vía 'storage'
  // 3) Sincroniza en tiempo real entre apps (Desktop y Web) vía Supabase Broadcast
  // 4) Verifica con el timeline del servidor al montar, al recibir foco (focus) o al cambiar de pestaña (visibilitychange)
  useEffect(() => {
    const normEmail = normalizeAgentEmail(safeAgent.email);
    if (!normEmail) return;
    const scopedTaskKey = getManualTaskStorageKey(normEmail);

    // 1) Carga inicial de localStorage aislada por correo del agente (si es reciente < 8h)
    const initialScoped = readScopedManualTask(normEmail);
    if (initialScoped) {
      setManualTask(initialScoped);
    }

    // 2) Sincronización entre pestañas en el mismo origen (aislada por usuario)
    const handleStorage = (e: StorageEvent) => {
      if (e.key === scopedTaskKey) {
        if (e.newValue) {
          try {
            const parsed = JSON.parse(e.newValue);
            if (isValidManualTaskForAgent(parsed, normEmail)) {
              stoppedTombstoneRef.current = null;
              setManualTask(parsed);
            }
          } catch {}
        } else {
          setManualTask(null);
        }
      } else if (e.key === orderStorageKey) {
        if (e.newValue) {
          try {
            const parsed = JSON.parse(e.newValue);
            if (Array.isArray(parsed)) setCustomTaskOrder(parsed);
          } catch {}
        } else {
          setCustomTaskOrder([]);
        }
      }
    };
    window.addEventListener("storage", handleStorage);

    // 3) Canal Supabase Broadcast para sincronización instantánea entre Electron y Navegador
    const syncChannel = supabase
      .channel(`sek_manual_task_sync_${normEmail}`)
      .on("broadcast", { event: "manual_task_change" }, (payload: any) => {
        const data = payload?.payload;
        if (!data) return;
        if (data.action === "stop") {
          setManualTask(null);
          removeScopedManualTask(normEmail);
        } else if (data.action === "start" && data.task) {
          if (data.task.agentEmail && normalizeAgentEmail(data.task.agentEmail) !== normEmail) return;
          stoppedTombstoneRef.current = null;
          removeScopedStoppedTask(normEmail);
          const cleanTask = { ...data.task, agentEmail: normEmail };
          setManualTask(cleanTask);
          writeScopedManualTask(normEmail, cleanTask);
        } else if (data.action === "reorder" && Array.isArray(data.order)) {
          setCustomTaskOrder(data.order);
          try { localStorage.setItem(orderStorageKey, JSON.stringify(data.order)); } catch {}
        } else if (data.action === "reset-order") {
          setCustomTaskOrder([]);
          try { localStorage.removeItem(orderStorageKey); } catch {}
        }
      })
      .subscribe();

    // 4) Verificación autoritativa con el servidor (detecta si se finalizó en otra instancia)
    const checkServerTimeline = async () => {
      try {
        const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
        const res = await fetch(`/api/activity/timeline?agent=${encodeURIComponent(normEmail)}&date=${today}&lastMinutes=540&_t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (data?.timeline && Array.isArray(data.timeline)) {
          const sorted = [...data.timeline].filter((t: any) => Boolean(t.created_at));
          // Leer tarea local vigente SOLO del agente actual antes de decidir si la tarea terminó o faltó sincronizarse
          let localTask = readScopedManualTask(normEmail);

          // Buscar el último registro manual (sea Inició o Terminó)
          const lastManual = sorted.find((it: any) => {
            const act = (it.action || "").toLowerCase();
            return (act.startsWith("inició:") || act.startsWith("inicio:") || act.startsWith("terminó:") || act.startsWith("termino:")) && (it.metadata?.manual || it.metadata?.task);
          });

          if (lastManual) {
            const act = (lastManual.action || "").toLowerCase();
            const lastManualMs = new Date(lastManual.created_at).getTime();
            if (act.startsWith("terminó:") || act.startsWith("termino:")) {
              // Solo limpiar tarea local si el "Terminó" ocurrió después o alrededor de su inicio local (no por una tarea anterior)
              if (!localTask?.start || lastManualMs >= localTask.start - 15000) {
                setManualTask(null);
                removeScopedManualTask(normEmail);
                localTask = null;
              }
            } else if (act.startsWith("inició:") || act.startsWith("inicio:")) {
              const startMs = lastManualMs;
              const isDifferentDay = new Date(startMs).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" }) !== new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
              // Verificar si ya existe un evento posterior que lo haya terminado o si pertenece a otro día
              const hasEnd = sorted.some((it: any) => {
                const a = (it.action || "").toLowerCase();
                return (a.startsWith("terminó:") || a.startsWith("termino:")) && new Date(it.created_at).getTime() > startMs;
              });
              const label = lastManual.metadata?.task || lastManual.metadata?.label || lastManual.action.replace(/^inici[oó]:\s*/i, "").trim();
              const stopped = stoppedTombstoneRef.current;
              const wasRecentlyStopped = stopped && (
                stopped.label.toLowerCase() === label.toLowerCase() &&
                (startMs <= stopped.stoppedAt || Date.now() - stopped.stoppedAt < 60000)
              );
              // Permitir que la labor continúe activa normalmente hasta que el usuario regrese y la detenga (hasta 8 horas)
              const maxAllowedTaskMs = 8 * 60 * 60 * 1000;
              if (hasEnd || isDifferentDay || wasRecentlyStopped || (Date.now() - startMs > maxAllowedTaskMs)) {
                setManualTask(null);
                removeScopedManualTask(normEmail);
              } else {
                const restored = {
                  type: lastManual.category || "Labores manuales",
                  label,
                  subcategory: lastManual.metadata?.subcategory,
                  start: startMs,
                };
                setManualTask(restored);
                writeScopedManualTask(normEmail, restored);
              }
              localTask = null;
            }
          }

          // Auto-reparación: si el cliente tiene una labor manual EN CURSO hoy pero el servidor no tiene su "Inició:" (ej. cayó el túnel al pulsar el botón), reenviarla con su hora original
          if (localTask?.label && localTask?.start) {
            const localLabel = localTask.label;
            const localStart = localTask.start;
            const localType = localTask.type || "Labores manuales";
            const localSubcat = localTask.subcategory;
            const isSameDayLocal = new Date(localStart).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" }) === today;
            const elapsedLocal = Date.now() - localStart;
            const alreadyMatchedOnServer = sorted.some((it: any) => {
              const a = (it.action || "").toLowerCase();
              const t = new Date(it.created_at).getTime();
              return (a.startsWith("inició:") || a.startsWith("inicio:")) && t >= (localStart - 120000);
            });
            const stopped = stoppedTombstoneRef.current;
            const wasStoppedLocally = stopped && stopped.label.toLowerCase() === localLabel.toLowerCase() && stopped.stoppedAt >= localStart;
            // Verificar dentro de la ventana consultada (lastMinutes=540) para cubrir jornadas completas sin duplicar
            if (isSameDayLocal && elapsedLocal > 8000 && elapsedLocal < 8 * 60 * 60 * 1000 && !alreadyMatchedOnServer && !wasStoppedLocally) {
              try {
                const syncMarker = `sekunet_resynced_${normEmail}_${localStart}`;
                if (!sessionStorage.getItem(syncMarker)) {
                  sessionStorage.setItem(syncMarker, "1");
                  logActivity({
                    agent_email: normEmail,
                    agent_name: fullName,
                    action: `Inició: ${localLabel}`,
                    category: localType,
                    metadata: { manual: true, task: localLabel, subcategory: localSubcat, recovered: true },
                    created_at: new Date(localStart).toISOString(),
                  });
                }
              } catch {}
            }
          }
        }
      } catch {}
    };

    // Verificación inmediata al montar
    flushPendingManualLogs(normEmail).catch(() => {});
    let lastServerTimelineCheck = Date.now();
    checkServerTimeline();

    // Verificación al volver a la ventana (máximo 1 vez cada 3 minutos; Realtime sincroniza al instante)
    const handleFocus = () => {
      flushPendingManualLogs(normEmail).catch(() => {});
      if (Date.now() - lastServerTimelineCheck > 180000) {
        lastServerTimelineCheck = Date.now();
        checkServerTimeline();
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        flushPendingManualLogs(normEmail).catch(() => {});
      }
      if (document.visibilityState === "visible" && Date.now() - lastServerTimelineCheck > 180000) {
        lastServerTimelineCheck = Date.now();
        checkServerTimeline();
      }
    };
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);

    // Realtime Broadcast y eventos de ventana sincronizan al instante sin polling continuo
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
      supabase.removeChannel(syncChannel);
    };
  }, [safeAgent.email, supabase, orderStorageKey, fullName]);

  const fetchActivity = useCallback((force = false) => {
    if (!safeAgent.email) return;
    const todayCR = new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
    fetch(`/api/activity/timeline?agent=${encodeURIComponent(safeAgent.email)}&date=${todayCR}&metrics=only${force ? "&force=true" : ""}&_t=${Date.now()}`, { cache: "no-store" })
      .then(r => {
        if (!r.ok) throw new Error("activity_http_err");
        return r.json();
      })
      .then(d => {
        const serverMetrics = d?.totalActiveTime !== undefined || d?.totalWorkdayTime !== undefined ? d : d?.metrics;
        const timeline = Array.isArray(d?.timeline) ? d.timeline : [];
        if (serverMetrics) {
          setMyMetrics(serverMetrics);
        } else if (timeline.length > 0) {
          const computed = computeUnifiedActivityMetrics(timeline, { toleranceMinutes: toleranceMin });
          const targetDailyHours = computed.targetDailyHours || 10;
          const targetMs = targetDailyHours * 3600 * 1000;
          const productiveMs = computed.masterBuckets.Productivo.durationMs;
          const breakMs = computed.masterBuckets.Descanso.durationMs;
          const sanitaryMs = computed.masterBuckets["Pausa Sanitaria"].durationMs;
          const workdayMs = productiveMs + breakMs + sanitaryMs;
          const deficitMs = Math.max(0, targetMs - workdayMs);
          setMyMetrics({
            totalActiveMs: productiveMs,
            totalActiveTime: computed.masterBuckets.Productivo.formattedTime,
            totalWorkdayMs: workdayMs,
            totalWorkdayTime: formatDurationMs(workdayMs),
            totalBreakMs: breakMs,
            totalSanitaryMs: sanitaryMs,
            rawActiveMs: productiveMs,
            targetDailyHours,
            deficitMs,
            deficitTime: formatDurationMs(deficitMs),
            firstLoginTime: computed.firstLoginTime,
            lastLogoutTime: computed.lastLogoutTime,
            productivityScore: computed.productivityScore,
            compliancePercent: computed.compliancePercent,
          });
        }
      })
      .catch(() => {});
  }, [safeAgent.email, toleranceMin]);

  // Sincronizar en todo momento el estado de labor manual hacia Electron y ref local
  useEffect(() => {
    manualTaskRef.current = manualTask;
    try {
      const eApi = (window as any).electronAPI;
      if (typeof eApi?.setManualTask === "function") {
        eApi.setManualTask(Boolean(manualTask), manualTask?.label || "", manualTask?.start);
      }
    } catch {}
  }, [manualTask]);

  // Precargar métricas de jornada en cuanto monta el panel para no mostrar 0% al abrir
  useEffect(() => {
    if (!hasActivityAccess || !safeAgent.email) return;
    fetchActivity();
  }, [hasActivityAccess, safeAgent.email, fetchActivity]);

  useEffect(() => {
    if (tab !== "activity" || !open) return;
    fetchActivity();
    setLastUpdate(new Date());
    const interval = setInterval(() => {
      if (!isWorkHoursCR()) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      fetchActivity();
      setLastUpdate(new Date());
    }, 180000);
    return () => { clearInterval(interval); };
  }, [tab, open, fetchActivity]);

  const startManualTask = (type: string, label: string, subcategory?: string) => {
    const normEmail = normalizeAgentEmail(safeAgent.email);
    if (manualTask || !normEmail) return;
    stoppedTombstoneRef.current = null;
    removeScopedStoppedTask(normEmail);
    const taskObj = { type, label, subcategory, start: Date.now(), agentEmail: normEmail };
    manualTaskRef.current = taskObj;
    setManualTask(taskObj);
    setStatus("busy");
    fetch("/api/profile/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "busy", email: normEmail, manualTaskLabel: label }),
    }).catch(() => {});
    writeScopedManualTask(normEmail, taskObj);

    // Transmitir en tiempo real a las demás instancias abiertas (Electron / Web)
    try {
      supabase.channel(`sek_manual_task_sync_${normEmail}`).send({
        type: "broadcast",
        event: "manual_task_change",
        payload: { action: "start", task: taskObj },
      });
    } catch {}

    logActivity({
      agent_email: normEmail,
      agent_name: fullName,
      action: `Inició: ${label}`,
      category: type,
      metadata: { manual: true, task: label, subcategory },
    });
  };

  const stopManualTask = () => {
    const normEmail = normalizeAgentEmail(safeAgent.email);
    if (!manualTask || isStoppingTaskRef.current || !normEmail) return;
    isStoppingTaskRef.current = true;
    const taskToStop = manualTask;
    const stoppedInfo = { label: taskToStop.label, stoppedAt: Date.now() };
    stoppedTombstoneRef.current = stoppedInfo;
    writeScopedStoppedTask(normEmail, stoppedInfo);
    manualTaskRef.current = null;
    setManualTask(null);
    const nextStatusAfterTask = activeChatsRef.current > 0 ? "busy" : "online";
    setStatus(nextStatusAfterTask);
    fetch("/api/profile/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatusAfterTask, email: normEmail, manualTaskLabel: null }),
    }).catch(() => {});
    removeScopedManualTask(normEmail);

    const now = Date.now();
    const taskStartDateStr = new Date(taskToStop.start).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
    const todayDateStr = new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
    const isSameDay = taskStartDateStr === todayDateStr;

    let duration = 0;
    if (isSameDay) {
      duration = Math.max(0, now - taskToStop.start);
    }

    if (duration > 0) {
      const min = Math.floor(duration / 60000);
      const sec = Math.round((duration % 60000) / 1000);
      logActivity({
        agent_email: normEmail,
        agent_name: fullName,
        action: `Terminó: ${taskToStop.label} (${min}min ${sec}s)`,
        category: taskToStop.type,
        duration_ms: duration,
        metadata: { manual: true, task: taskToStop.label, subcategory: taskToStop.subcategory, duration_seconds: Math.round(duration / 1000) },
      });
    }

    // Transmitir inmediatamente el cese de la labor a Electron y demás ventanas
    try {
      supabase.channel(`sek_manual_task_sync_${normEmail}`).send({
        type: "broadcast",
        event: "manual_task_change",
        payload: { action: "stop" },
      });
    } catch {}

    setTimeout(() => fetchActivity(true), 600);
    setTimeout(() => {
      isStoppingTaskRef.current = false;
    }, 400);
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const todayCR = new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
      const res = await fetch("/api/activity/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent_email: safeAgent.email, agent_name: fullName, date: todayCR }),
      });
      const data = await res.json();
      if (res.ok) {
        toast.success(`Sincronizado con ${data.provider || "IA"}`);
        fetchActivity(true);
      } else {
        toast.error(data.error || "Error al sincronizar");
      }
    } catch (e) {
      toast.error("Error de red");
    } finally {
      setSyncing(false);
    }
  };

  // Marcar estado al montar + auto-away por inactividad con tolerancia oficial + heartbeat + registro de inicio de sesión
  useEffect(() => {
    const initialStatus = (activeChatsRef.current > 0 || manualTaskRef.current) ? "busy" : (statusRef.current === "busy" ? "busy" : "online");
    setStatus(initialStatus);
    fetch("/api/profile/status", { 
      method: "POST", 
      headers: { "Content-Type": "application/json" }, 
      body: JSON.stringify({ status: initialStatus, email: agent.email, manualTaskLabel: manualTaskRef.current?.label || null }) 
    }).catch(() => {});
    
    // Registrar Inicio de Sesión si es la primera vez que se monta en el día
    try {
      const todayStr = new Date().toISOString().split("T")[0];
      const loginKey = `sekunet_login_logged_${agent.email}_${todayStr}`;
      if (!localStorage.getItem(loginKey)) {
        localStorage.setItem(loginKey, "1");
        logActivity({
          agent_email: agent.email,
          agent_name: fullName,
          action: "Inicio de sesión en el sistema",
          category: "Control Administrativo",
          metadata: { type: "auth_login", date: todayStr, timestamp: new Date().toISOString() },
        });
      }
    } catch {}

    const handleUnload = () => navigator.sendBeacon("/api/profile/status", JSON.stringify({ status: "offline", email: agent.email }));
    window.addEventListener("beforeunload", handleUnload);

    // Heartbeat cada 5 minutos preservando el estado real actual (solo si la pestaña está visible en horario laboral)
    const heartbeat = setInterval(() => {
      if (!isWorkHoursCR()) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (statusRef.current === "away" || statusRef.current === "offline") return;
      fetch("/api/profile/status", { 
        method: "POST", 
        keepalive: true, 
        headers: { "Content-Type": "application/json" }, 
        body: JSON.stringify({ status: statusRef.current, email: agent.email }) 
      }).catch(() => {});
    }, 300000);

    // Idle timer — auto switch to "away" after inactivity based on official tolerance
    const timeoutMs = (toleranceMin || 15) * 60 * 1000;
    let idleTimer: ReturnType<typeof setTimeout>;
    const resetIdle = () => {
      // Si el agente estaba ausente o desconectado, cualquier interacción humana lo reactiva:
      // Si tiene chats abiertos en atención -> vuelve a "busy" (Rojo)
      // Si no tiene chats abiertos -> vuelve a "online" (Verde)
      if (statusRef.current === "away" || statusRef.current === "offline") {
        const nextStatus = (activeChatsRef.current > 0 || manualTaskRef.current) ? "busy" : "online";
        setStatus(nextStatus);
        fetch("/api/profile/status", { 
          method: "POST", 
          headers: { "Content-Type": "application/json" }, 
          body: JSON.stringify({ status: nextStatus, email: agent.email, manualTaskLabel: manualTaskRef.current?.label || null }) 
        }).catch(() => {});
      }
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (statusRef.current === "online" || statusRef.current === "busy") {
          setStatus("away");
          fetch("/api/profile/status", { 
            method: "POST", 
            headers: { "Content-Type": "application/json" }, 
            body: JSON.stringify({ status: "away", email: agent.email }) 
          }).catch(() => {});
        }
      }, timeoutMs);
    };
    const events = ["mousemove", "mousedown", "keydown", "touchstart", "scroll"] as const;
    events.forEach(e => window.addEventListener(e, resetIdle, { passive: true }));
    resetIdle(); // start timer

    return () => {
      window.removeEventListener("beforeunload", handleUnload);
      events.forEach(e => window.removeEventListener(e, resetIdle));
      clearTimeout(idleTimer);
      clearInterval(heartbeat);
    };
  }, [agent.email, fullName, toleranceMin]);

  const handleStatusChange = async (s: string) => {
    setStatus(s);
    await fetch("/api/profile/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: s, email: agent.email }) }).catch(() => {});
    logActivity({ agent_email: agent.email, agent_name: fullName, action: `Cambió su estado de conexión de "${status}" a "${s}"`, category: "Actividad general", metadata: { from: status, to: s } });
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    const form = new FormData();
    form.append("avatar", file);
    const res = await fetch("/api/profile/avatar", { method: "POST", body: form });
    const data = await res.json();
    if (res.ok) { setAvatarUrl(data.url + "?t=" + Date.now()); toast.success("Avatar actualizado"); router.refresh(); }
    else toast.error(data.error || "Error al subir avatar");
    setUploadingAvatar(false);
  };

  const handlePasswordSave = async () => {
    if (pwd.length < 8) { toast.error("Mínimo 8 caracteres"); return; }
    if (pwd !== pwd2) { toast.error("Las contraseñas no coinciden"); return; }
    setSavingPwd(true);
    const res = await fetch("/api/profile/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pwd }) });
    const data = await res.json();
    if (res.ok) { toast.success("Contraseña actualizada"); setPwd(""); setPwd2(""); setShowPwd(false); }
    else toast.error(data.error || "Error al cambiar contraseña");
    setSavingPwd(false);
  };

  const handleLogout = async () => {
    const normEmail = normalizeAgentEmail(safeAgent.email);
    try {
      if (manualTask) {
        stopManualTask();
      }
      removeScopedManualTask(normEmail);
      removeScopedStoppedTask(normEmail);
      logActivity({
        agent_email: normEmail || agent.email,
        agent_name: fullName,
        action: "Cierre de sesión del sistema",
        category: "Control Administrativo",
        metadata: { type: "auth_logout", method: "button", timestamp: new Date().toISOString() },
      });
    } catch {}
    await fetch("/api/profile/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "offline", manualTaskLabel: null }) }).catch(() => {});
    try {
      sessionStorage.setItem("sek_explicit_logout", "1");
    } catch {}
    await supabase.auth.signOut();
    router.push("/login");
  };

  const st = STATUS_LABELS[status] || STATUS_LABELS.offline;
  const isBotAgent = (a: any) => {
    const em = String(a.email || "").toLowerCase();
    const ro = String(a.rol || "").toLowerCase();
    const no = String(a.nombre || "").toLowerCase();
    return ro === "bot" || ro === "sistema" || em.includes("agent") || em.includes("assistant") || em.includes("system_prompt") || no.includes("asistente") || no.includes("agente whatsapp");
  };

  const getEffectiveAgentStatus = (a: any): string => {
    if (!a || !a.email) return "offline";
    if (a.status === "offline") return "offline";
    if (!a.last_seen_at) return a.status || "online";
    const diff = Date.now() - new Date(a.last_seen_at).getTime();
    if (diff > IDLE_TIMEOUT_MS) return "offline";
    return a.status || "online";
  };

  const isAgentOnlineOrActive = (a: any) => {
    if (!a || !a.email) return false;
    const safeMyEmail = (safeAgent?.email || "").toLowerCase();
    if ((a.email || "").toLowerCase() === safeMyEmail) return false;
    if (isBotAgent(a)) return false;
    return getEffectiveAgentStatus(a) !== "offline";
  };

  const others = useMemo(() => {
    return (teamAgents || []).filter(isAgentOnlineOrActive);
  }, [teamAgents, safeAgent?.email]);

  const sortedDirectAgents = useMemo(() => {
    const safeMyEmail = (safeAgent?.email || "").toLowerCase();
    return (teamAgents || [])
      .filter((a) => (a?.email || "").toLowerCase() !== safeMyEmail)
      .sort((a, b) => {
        const stA = getEffectiveAgentStatus(a);
        const stB = getEffectiveAgentStatus(b);
        const scoreA = stA === "online" ? 3 : stA === "busy" ? 2 : stA === "away" ? 1 : 0;
        const scoreB = stB === "online" ? 3 : stB === "busy" ? 2 : stB === "away" ? 1 : 0;
        if (scoreB !== scoreA) return scoreB - scoreA;
        const nA = [a.nombre, a.apellido].filter(Boolean).join(" ") || a.email || "";
        const nB = [b.nombre, b.apellido].filter(Boolean).join(" ") || b.email || "";
        return nA.localeCompare(nB);
      });
  }, [teamAgents, safeAgent.email]);

  return (
    <div className={`border-t border-border transition-transform ${isPanelShaking ? "animate-nudge-shake ring-4 ring-amber-500/60" : ""}`}>
      {/* Panel expandible */}
      {open && (
        <div className="border-b border-border bg-card relative">
          {/* Tabs con iconos perfectamente distribuidos - SIN overflow para que los tooltips floten hacia ARRIBA */}
          <div className="flex border-b border-border bg-muted/10 relative z-30">
            {/* Tab 1: Mi Perfil */}
            <button
              type="button"
              onClick={() => setTab("profile")}
              className={`group/tab relative flex-1 py-2.5 transition-all flex items-center justify-center border-b-2 focus:outline-none ${
                tab === "profile"
                  ? "text-violet-400 border-violet-500 bg-violet-500/5 font-semibold"
                  : "text-muted-foreground border-transparent hover:text-foreground hover:bg-muted/30"
              }`}
              aria-label="Mi Perfil"
            >
              <User className="h-4 w-4" />
              {/* Tooltip ARRIBA: Flota por encima del botón, el cursor queda abajo y NUNCA lo tapa */}
              <span className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1 z-50 opacity-0 group-hover/tab:opacity-100 transition-all duration-150 transform translate-y-1 group-hover/tab:translate-y-0">
                <span className="relative block bg-slate-900/95 dark:bg-slate-800/95 text-slate-100 text-[11px] font-semibold px-2.5 py-1 rounded-md shadow-2xl border border-slate-700/60 whitespace-nowrap">
                  Mi Perfil
                  <span className="absolute -bottom-1 left-3 w-2 h-2 bg-slate-900/95 dark:bg-slate-800/95 border-b border-r border-slate-700/60 rotate-45" />
                </span>
              </span>
            </button>

            {/* Tab 2: Equipo */}
            {canViewInternalChat && (
            <button
              type="button"
              onClick={() => setTab("team")}
              className={`group/tab relative flex-1 py-2.5 transition-all flex items-center justify-center border-b-2 focus:outline-none ${
                tab === "team"
                  ? "text-violet-400 border-violet-500 bg-violet-500/5 font-semibold"
                  : totalChatUnread > 0
                  ? "text-violet-400 bg-violet-500/10 border-violet-500/50"
                  : "text-muted-foreground border-transparent hover:text-foreground hover:bg-muted/30"
              }`}
              aria-label="Equipo"
            >
              <div className="relative inline-flex items-center justify-center">
                <Users className="h-4 w-4" />
                {totalChatUnread > 0 ? (
                  <span className="absolute -top-2 -right-3 min-w-[15px] h-[15px] px-1 rounded-full bg-violet-600 text-white font-bold text-[9px] flex items-center justify-center shadow-sm ring-2 ring-card">
                    {totalChatUnread}
                  </span>
                ) : others.length > 0 ? (
                  <span className="absolute -top-2 -right-3 px-1 min-w-[14px] h-[14px] rounded-full bg-emerald-500/20 text-emerald-400 font-bold text-[9px] border border-emerald-500/35 ring-2 ring-card flex items-center justify-center">
                    {others.length}
                  </span>
                ) : null}
              </div>
              {/* Tooltip ARRIBA */}
              <span className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1/2 -translate-x-1/2 z-50 opacity-0 group-hover/tab:opacity-100 transition-all duration-150 transform translate-y-1 group-hover/tab:translate-y-0">
                <span className="relative block bg-slate-900/95 dark:bg-slate-800/95 text-slate-100 text-[11px] font-semibold px-2.5 py-1 rounded-md shadow-2xl border border-slate-700/60 whitespace-nowrap">
                  {totalChatUnread > 0
                    ? `Equipo (${totalChatUnread} no leídos)`
                    : others.length > 0
                    ? `Equipo (${others.length} activos)`
                    : "Equipo"}
                  <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-slate-900/95 dark:bg-slate-800/95 border-b border-r border-slate-700/60 rotate-45" />
                </span>
              </span>
            </button>
            )}

            {/* Tab 3: Actividad */}
            {hasActivityAccess && (
              <button
                type="button"
                onClick={() => setTab("activity")}
                className={`group/tab relative flex-1 py-2.5 transition-all flex items-center justify-center border-b-2 focus:outline-none ${
                  tab === "activity"
                    ? "text-violet-400 border-violet-500 bg-violet-500/5 font-semibold"
                    : "text-muted-foreground border-transparent hover:text-foreground hover:bg-muted/30"
                }`}
                aria-label="Registro de Actividad"
              >
                <ActivityIcon className="h-4 w-4" />
                {/* Tooltip ARRIBA */}
                <span className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1/2 -translate-x-1/2 z-50 opacity-0 group-hover/tab:opacity-100 transition-all duration-150 transform translate-y-1 group-hover/tab:translate-y-0">
                  <span className="relative block bg-slate-900/95 dark:bg-slate-800/95 text-slate-100 text-[11px] font-semibold px-2.5 py-1 rounded-md shadow-2xl border border-slate-700/60 whitespace-nowrap">
                    Registro de Actividad
                    <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-slate-900/95 dark:bg-slate-800/95 border-b border-r border-slate-700/60 rotate-45" />
                  </span>
                </span>
              </button>
            )}

            {/* Tab 4: Agenda */}
            {canViewAgenda && (
              <button
                type="button"
                onClick={() => setTab("agenda")}
                className={`group/tab relative flex-1 py-2.5 transition-all flex items-center justify-center border-b-2 focus:outline-none ${
                  tab === "agenda"
                    ? "text-violet-400 border-violet-500 bg-violet-500/5 font-semibold"
                    : "text-muted-foreground border-transparent hover:text-foreground hover:bg-muted/30"
                }`}
                aria-label="Calendario, Agenda y Tareas"
              >
                <Calendar className="h-4 w-4" />
                {/* Tooltip ARRIBA */}
                <span className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1/2 -translate-x-1/2 z-50 opacity-0 group-hover/tab:opacity-100 transition-all duration-150 transform translate-y-1 group-hover/tab:translate-y-0">
                  <span className="relative block bg-slate-900/95 dark:bg-slate-800/95 text-slate-100 text-[11px] font-semibold px-2.5 py-1 rounded-md shadow-2xl border border-slate-700/60 whitespace-nowrap">
                    Agenda y Tareas
                    <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-slate-900/95 dark:bg-slate-800/95 border-b border-r border-slate-700/60 rotate-45" />
                  </span>
                </span>
              </button>
            )}

            {/* Tab 5: Mis Garantías */}
            {canViewMisGarantias && (
              <button
                type="button"
                onClick={() => setShowMisGarantiasModal(true)}
                className="group/tab relative flex-1 py-2.5 transition-all flex items-center justify-center border-b-2 border-transparent text-muted-foreground hover:text-brand-400 hover:bg-brand-500/5 focus:outline-none cursor-pointer"
                aria-label="Mis Procesos & Garantías Propias"
              >
                <ShieldCheck className="h-4 w-4 text-brand-500" />
                {/* Tooltip ARRIBA */}
                <span className="pointer-events-none absolute bottom-[calc(100%+8px)] left-1/2 -translate-x-1/2 z-50 opacity-0 group-hover/tab:opacity-100 transition-all duration-150 transform translate-y-1 group-hover/tab:translate-y-0">
                  <span className="relative block bg-slate-900/95 dark:bg-slate-800/95 text-slate-100 text-[11px] font-semibold px-2.5 py-1 rounded-md shadow-2xl border border-slate-700/60 whitespace-nowrap">
                    Mis Garantías
                    <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-slate-900/95 dark:bg-slate-800/95 border-b border-r border-slate-700/60 rotate-45" />
                  </span>
                </span>
              </button>
            )}

            {/* Tab 6: Acerca del software */}
            <button
              type="button"
              onClick={() => setTab("about")}
              className={`group/tab relative flex-1 py-2.5 transition-all flex items-center justify-center border-b-2 focus:outline-none cursor-pointer ${
                tab === "about"
                  ? "text-sky-400 border-sky-500 bg-sky-500/5 font-semibold"
                  : "text-muted-foreground border-transparent hover:text-foreground hover:bg-muted/30"
              }`}
              aria-label="Acerca del software y versión"
            >
              <Info className="h-4 w-4" />
              <span className="pointer-events-none absolute bottom-[calc(100%+8px)] right-1 z-50 opacity-0 group-hover/tab:opacity-100 transition-all duration-150 transform translate-y-1 group-hover/tab:translate-y-0">
                <span className="relative block bg-slate-900/95 dark:bg-slate-800/95 text-slate-100 text-[11px] font-semibold px-2.5 py-1 rounded-md shadow-2xl border border-slate-700/60 whitespace-nowrap">
                  Acerca del software
                  <span className="absolute -bottom-1 right-3 w-2 h-2 bg-slate-900/95 dark:bg-slate-800/95 border-b border-r border-slate-700/60 rotate-45" />
                </span>
              </span>
            </button>
          </div>

          {/* Contenedor del contenido con tamaño uniforme fijo y scroll independiente */}
          <div className="overflow-y-auto overflow-x-hidden w-full" style={{ height: "520px", maxHeight: "calc(80vh - 45px)" }}>

          {tab === "profile" && (
            <div className="p-4 space-y-4">
              {/* Avatar */}
              <div className="flex flex-col items-center gap-3">
                <div className="relative group cursor-pointer" onClick={() => fileRef.current?.click()}>
                  <AvatarImg url={avatarUrl} name={fullName} size={72} />
                  <div className="absolute inset-0 rounded-full bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    {uploadingAvatar ? <div className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Camera className="h-5 w-5 text-white" />}
                  </div>
                  <div className={`absolute bottom-0.5 right-0.5 h-4 w-4 rounded-full border-2 border-card ${st.color}`} />
                </div>
                <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} />
                <div className="text-center">
                  <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-400 border border-brand-500/20 inline-block">
                    {safeAgent.rol}
                  </span>
                  <p className="text-[11px] text-muted-foreground font-mono mt-1">{safeAgent.email}</p>
                </div>
              </div>

              {/* Formulario editable de Nombre y Apellido */}
              <div className="p-3 rounded-xl bg-muted/20 border border-border/60 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <UserCheck className="h-3 w-3 text-brand-500" />
                    Datos Personales
                  </p>
                  {(profileNombre !== (safeAgent.nombre || "") || profileApellido !== (safeAgent.apellido || "")) && (
                    <span className="text-[9px] font-bold text-amber-500">Sin guardar</span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] text-muted-foreground font-medium block mb-1">Nombre</label>
                    <input
                      type="text"
                      value={profileNombre}
                      onChange={(e) => setProfileNombre(e.target.value)}
                      placeholder="Nombre"
                      className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-border bg-background focus:outline-none focus:ring-1 focus:ring-violet-500 text-foreground"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-muted-foreground font-medium block mb-1">Apellido</label>
                    <input
                      type="text"
                      value={profileApellido}
                      onChange={(e) => setProfileApellido(e.target.value)}
                      placeholder="Apellido"
                      className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-border bg-background focus:outline-none focus:ring-1 focus:ring-violet-500 text-foreground"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSaveProfile}
                  disabled={savingProfile}
                  className="w-full py-1.5 px-3 rounded-lg bg-brand-600 hover:bg-brand-500 text-white text-xs font-bold transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <Save className="h-3 w-3" />
                  <span>{savingProfile ? "Guardando..." : "Guardar Perfil"}</span>
                </button>
              </div>

              {/* Estado */}
              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-2">Estado de conexión</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {Object.entries(STATUS_LABELS).map(([key, { label, color }]) => (
                    <button key={key} onClick={() => handleStatusChange(key)}
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border transition-all cursor-pointer ${status === key ? "border-violet-500/50 bg-violet-500/10 text-foreground font-semibold" : "border-border hover:bg-muted/50 text-muted-foreground"}`}>
                      <span className={`h-2 w-2 rounded-full shrink-0 ${color}`} />
                      <span className="truncate">
                        {key === "busy"
                          ? manualTask
                            ? `Ocupado · ${manualTask.label}`
                            : activeChatsCount > 0
                            ? `Atendiendo (${activeChatsCount})`
                            : label
                          : label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Cambiar contraseña */}
              <div>
                <button onClick={() => setShowPwd(v => !v)} className="w-full flex items-center justify-between text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors py-1">
                  <span className="flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" /> Cambiar contraseña</span>
                  <ChevronUp className={`h-3.5 w-3.5 transition-transform ${showPwd ? "" : "rotate-180"}`} />
                </button>
                {showPwd && (
                  <div className="mt-2 space-y-2">
                    <div className="relative">
                      <input type={showPwdVal ? "text" : "password"} placeholder="Nueva contraseña" value={pwd} onChange={e => setPwd(e.target.value)}
                        className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-background pr-8 focus:outline-none focus:ring-1 focus:ring-violet-500" />
                      <button type="button" onClick={() => setShowPwdVal(v => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground">
                        {showPwdVal ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <div className="relative">
                      <input type={showPwd2Val ? "text" : "password"} placeholder="Confirmar contraseña" value={pwd2} onChange={e => setPwd2(e.target.value)}
                        className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-background pr-8 focus:outline-none focus:ring-1 focus:ring-violet-500" />
                      <button type="button" onClick={() => setShowPwd2Val(v => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground">
                        {showPwd2Val ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    {pwd && pwd2 && (
                      <p className={`text-[10px] ${pwd === pwd2 ? "text-emerald-500" : "text-red-500"}`}>
                        {pwd === pwd2 ? "✓ Las contraseñas coinciden" : "✗ No coinciden"}
                      </p>
                    )}
                    <button onClick={handlePasswordSave} disabled={savingPwd || pwd.length < 8 || pwd !== pwd2}
                      className="w-full py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold disabled:opacity-50 transition-colors">
                      {savingPwd ? "Guardando..." : "Guardar contraseña"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "team" && selectedChat && !teamChatExpanded && (
            <div className="flex flex-col w-full h-full overflow-hidden">
              <InternalChatView
                channelId={selectedChat.channelId}
                channelName={selectedChat.channelName}
                channelAvatar={selectedChat.channelAvatar}
                channelStatus={selectedChat.channelStatus}
                isGroup={selectedChat.isGroup}
                currentUserEmail={safeAgent.email}
                currentUserName={fullName}
                onBack={() => setSelectedChat(null)}
                onNewMessageSent={() => loadChatConversations()}
                isExpanded={false}
                onToggleExpand={() => setTeamChatExpanded(true)}
                onPopOut={() => openSekunetPopout("chat-interno", { channel: selectedChat.channelId, compact: true })}
              />
            </div>
          )}

          {tab === "team" && !selectedChat && !teamChatExpanded && (
            <div className="p-3 space-y-3">
              {/* Barra superior con botón para ampliar o sacar ventana */}
              <div className="flex items-center justify-between gap-1.5 pb-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground truncate">
                  Canales &amp; Chats
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openSekunetPopout("chat-interno", { compact: false })}
                    className="flex items-center gap-1 px-2 py-1 rounded-xl bg-muted/60 hover:bg-muted text-muted-foreground hover:text-violet-400 border border-border/60 text-[10.5px] font-bold transition-all cursor-pointer"
                    title="Abrir mensajería de equipo en ventana independiente"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Ventana</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTeamChatExpanded(true)}
                    className="flex items-center gap-1 px-2 py-1 rounded-xl bg-violet-600/10 hover:bg-violet-600/20 text-violet-400 border border-violet-500/25 text-[10.5px] font-bold transition-all cursor-pointer shadow-xs"
                    title="Ampliar ventana de mensajes internos"
                  >
                    <Maximize2 className="h-3 w-3" />
                    <span>Ampliar</span>
                  </button>
                </div>
              </div>
              {/* CANAL GENERAL DE EQUIPO (DESTACADO) */}
              <div
                onClick={() => openInternalChat("group_general", "Chat General del Equipo", null, null, true)}
                className="p-3 rounded-2xl bg-gradient-to-r from-violet-600/15 via-indigo-600/10 to-violet-600/5 border border-violet-500/30 hover:border-violet-500/60 cursor-pointer transition-all shadow-xs group"
              >
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="h-9 w-9 rounded-xl bg-violet-600 text-white grid place-items-center shrink-0 shadow-sm shadow-violet-600/30 group-hover:scale-105 transition-transform">
                      <Users className="h-4.5 w-4.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-black text-foreground group-hover:text-violet-400 transition-colors truncate">
                          # General (Equipo)
                        </span>
                        <span className="text-[9px] uppercase font-extrabold px-1.5 py-0.2 rounded bg-violet-500/20 text-violet-300 border border-violet-500/30">
                          Grupal
                        </span>
                      </div>
                      <p className="text-[10px] text-muted-foreground truncate mt-0.5">
                        Canal colaborativo de todo el equipo técnico
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {(chatUnreadCounts["group_general"] || 0) > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white text-[10px] font-black shrink-0 shadow-sm">
                        {chatUnreadCounts["group_general"]}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openSekunetPopout("chat-interno", { channel: "group_general", compact: true });
                      }}
                      className="h-7 w-7 rounded-lg opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-violet-400 hover:bg-violet-500/15 grid place-items-center transition-all cursor-pointer"
                      title="Sacar # General a ventana aparte"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* LISTA DE COMPAÑEROS PARA MENSAJERÍA DIRECTA */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between px-1 pt-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Mensajería Directa ({sortedDirectAgents.length})
                  </span>
                </div>

                {sortedDirectAgents.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-6">
                    No hay otros compañeros registrados
                  </p>
                ) : (
                  sortedDirectAgents.map((a) => {
                    const n = [a.nombre, a.apellido].filter(Boolean).join(" ") || a.email;
                    const effectiveStatus = getEffectiveAgentStatus(a);
                    const s = STATUS_LABELS[effectiveStatus] || STATUS_LABELS.offline;
                    const peerTask = effectiveStatus === "busy" ? teammateTasks[a.email.toLowerCase()] : undefined;
                    const statusLabel = peerTask ? `Ocupado · ${peerTask}` : s.label;
                    const channelId = buildDirectChannelId(safeAgent.email, a.email);
                    const unread = chatUnreadCounts[channelId] || 0;

                    return (
                      <div
                        key={a.email}
                        onClick={() => openInternalChat(channelId, n, toCachedMediaUrl(a.avatar_url), peerTask ? statusLabel : effectiveStatus, false)}
                        className="flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl hover:bg-muted/60 border border-transparent hover:border-border/60 transition-all cursor-pointer group"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="relative shrink-0">
                            <AvatarImg url={a.avatar_url} name={n} size={32} />
                            <span
                              className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-card ${s.color}`}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <p className="text-xs font-bold text-foreground group-hover:text-violet-400 transition-colors truncate leading-tight">
                                {n}
                              </p>
                              {a.rol === "superadmin" && (
                                <span className="text-[8px] font-extrabold uppercase px-1 py-0.2 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30">
                                  Admin
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] text-muted-foreground leading-tight mt-0.5 truncate" title={statusLabel}>
                              {statusLabel}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openSekunetPopout("chat-interno", { channel: channelId, compact: true });
                            }}
                            className="h-7 w-7 rounded-lg opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-violet-400 hover:bg-violet-500/15 grid place-items-center transition-all cursor-pointer"
                            title={`Sacar chat con ${n} a ventana aparte`}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </button>
                          {unread > 0 ? (
                            <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white text-[10px] font-black shadow-sm">
                              {unread}
                            </span>
                          ) : (
                            <div className="h-7 w-7 rounded-lg text-muted-foreground group-hover:text-violet-400 group-hover:bg-violet-500/10 grid place-items-center transition-colors">
                              <MessageSquare className="h-3.5 w-3.5" />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {tab === "activity" && hasActivityAccess && (() => {
            const targetHours = myMetrics?.targetDailyHours || 10;
            const workdayMs =
              myMetrics?.totalWorkdayMs ||
              (myMetrics?.totalActiveMs || 0) + (myMetrics?.totalBreakMs || 0) + (myMetrics?.totalSanitaryMs || 0);
            const workdayPct = Math.min(100, Math.round((workdayMs / (targetHours * 3600 * 1000)) * 100));
            const ringCircumference = 163.36;
            const ringOffset = Number((ringCircumference * (1 - workdayPct / 100)).toFixed(2));
            const efficiencyScore = myMetrics?.productivityScore ?? 100;

            return (
              <div className="flex flex-col h-[535px] max-h-full overflow-hidden bg-slate-50/95 dark:bg-[#0B0E17] text-slate-900 dark:text-slate-100">
                {/* 1. Tarjeta Unificada de Jornada (Anillo Circular + Horarios Separados + 3 Columnas Limpias) */}
                <div className="p-3 pb-2 shrink-0">
                  <div className="relative rounded-xl p-3 overflow-hidden bg-white/90 dark:bg-slate-900/75 border border-slate-200/80 dark:border-white/10 shadow-[0_8px_24px_-6px_rgba(15,23,42,0.08)] dark:shadow-[0_10px_28px_-8px_rgba(0,0,0,0.55),inset_0_1px_0_0_rgba(255,255,255,0.08)]">
                    {/* Resplandor ambiental sutil */}
                    <div className="pointer-events-none absolute -top-10 -right-10 w-32 h-32 rounded-full bg-violet-500/10 dark:bg-violet-500/15 blur-2xl" />

                    <div className="flex items-center gap-3 relative z-10">
                      {/* Anillo Circular de Progreso 64x64 */}
                      <div className="relative w-16 h-16 shrink-0 flex items-center justify-center">
                        <svg className="w-16 h-16 -rotate-90" viewBox="0 0 64 64">
                          <defs>
                            <linearGradient id="sekRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                              <stop offset="0%" stopColor="#8b5cf6" />
                              <stop offset="100%" stopColor="#22d3ee" />
                            </linearGradient>
                          </defs>
                          <circle
                            cx="32"
                            cy="32"
                            r="26"
                            fill="none"
                            className="stroke-slate-200 dark:stroke-slate-800/90"
                            strokeWidth="5.5"
                          />
                          <circle
                            cx="32"
                            cy="32"
                            r="26"
                            fill="none"
                            stroke="url(#sekRingGrad)"
                            strokeWidth="5.5"
                            strokeDasharray={ringCircumference}
                            strokeDashoffset={ringOffset}
                            strokeLinecap="round"
                            className="transition-all duration-500"
                          />
                        </svg>
                        <div className="absolute inset-0 flex flex-col items-center justify-center">
                          <span className="text-xs font-extrabold text-slate-900 dark:text-white tabular-nums leading-none">
                            {workdayPct}%
                          </span>
                          <span className="text-[9px] font-medium text-slate-400 mt-0.5 leading-none">
                            del día
                          </span>
                        </div>
                      </div>

                      {/* Bloque Derecho: Título + Píldora Eficiencia + Bloques de Hora Separados */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-white tracking-tight">
                            Jornada {targetHours}h
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 border ${
                              efficiencyScore >= 85
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                                : efficiencyScore >= 65
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30"
                                : "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30"
                            }`}
                            title="Índice de productividad efectiva"
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                efficiencyScore >= 85
                                  ? "bg-emerald-400"
                                  : efficiencyScore >= 65
                                  ? "bg-amber-400"
                                  : "bg-rose-400"
                              }`}
                            />
                            {efficiencyScore}% efic.
                          </span>
                        </div>

                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <div className="rounded-lg bg-slate-100/80 dark:bg-slate-950/60 border border-slate-200/70 dark:border-white/[0.06] px-2 py-1">
                            <span className="text-[9px] text-slate-400 font-medium block leading-none">
                              Entrada
                            </span>
                            <span className="text-[11px] text-slate-800 dark:text-slate-200 font-semibold tabular-nums mt-0.5 block leading-tight">
                              {myMetrics?.firstLoginTime || "--:--"}
                            </span>
                          </div>
                          <div className="rounded-lg bg-slate-100/80 dark:bg-slate-950/60 border border-slate-200/70 dark:border-white/[0.06] px-2 py-1">
                            <span className="text-[9px] text-slate-400 font-medium block leading-none">
                              Meta diaria
                            </span>
                            <span className="text-[11px] text-slate-800 dark:text-slate-200 font-semibold tabular-nums mt-0.5 block leading-tight">
                              {targetHours}h efectivas
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Indicador de Tiempo Extra si aplica */}
                    {myMetrics?.rawOvertimeMs > 0 && (
                      <div className="mt-2 relative z-10">
                        {myMetrics.isOvertimeApproved ? (
                          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                            <Check className="h-3 w-3 text-emerald-500 shrink-0" />
                            <span>+{myMetrics.overtimeTime} extra aprobado</span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[10px] font-semibold">
                            <Clock className="h-3 w-3 text-amber-500 shrink-0" />
                            <span>+{myMetrics.overtimeTime} fuera de horario (En revisión)</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Barra Inferior de 3 Métricas (Jornada / Activo / Resta) */}
                    <div className="mt-2.5 pt-2.5 border-t border-slate-200/80 dark:border-white/[0.07] grid grid-cols-3 gap-2 relative z-10">
                      <div title="Jornada laboral transcurrida desde la hora de entrada">
                        <span className="text-[10px] font-medium text-slate-400 block leading-none">
                          Jornada
                        </span>
                        <span className="text-xs font-bold text-slate-900 dark:text-white tabular-nums mt-1 block leading-none">
                          {myMetrics?.totalWorkdayTime || "0m"}
                        </span>
                      </div>

                      <div
                        className="border-x border-slate-200/80 dark:border-white/[0.07] px-2.5"
                        title="Tiempo activo acumulado en PC y labores de taller"
                      >
                        <div className="flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                          <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 leading-none">
                            Activo
                          </span>
                        </div>
                        <span className="text-xs font-bold text-emerald-600 dark:text-emerald-300 tabular-nums mt-1 block leading-none">
                          {myMetrics?.totalActiveTime || "0m"}
                        </span>
                      </div>

                      <div className="pl-0.5" title="Tiempo restante para completar la jornada meta">
                        <span className="text-[10px] font-medium text-slate-400 block leading-none">
                          Resta
                        </span>
                        <span className="text-xs font-bold text-cyan-600 dark:text-cyan-300 tabular-nums mt-1 block leading-none">
                          {myMetrics?.deficitMs > 0 ? myMetrics?.deficitTime || "0m" : "Completado"}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. Cinta "En Curso" cuando hay una labor manual activa */}
                {manualTask && (() => {
                  const ActiveIcon = effectiveManualTasks.find((i) => i.label === manualTask.label)?.icon || Timer;
                  return (
                    <div className="px-3 pb-2 shrink-0 animate-in fade-in slide-in-from-top-1 duration-200">
                      <div className="rounded-xl p-2.5 flex items-center justify-between gap-2.5 bg-gradient-to-r from-violet-500/15 via-violet-500/10 to-white/90 dark:from-violet-600/25 dark:via-violet-600/12 dark:to-slate-900/90 border border-violet-500/35 shadow-sm">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className="h-8 w-8 rounded-lg text-white grid place-items-center shrink-0 relative overflow-hidden"
                            style={{
                              background: "linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%)",
                              boxShadow: "0 4px 10px -2px rgba(139,92,246,0.45), inset 0 1px 0 rgba(255,255,255,0.35)",
                            }}
                          >
                            <ActiveIcon className="h-4 w-4 relative z-10" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              <span className="text-[10px] font-bold text-violet-600 dark:text-violet-300 uppercase tracking-wider leading-none">
                                En curso
                              </span>
                            </div>
                            <p
                              className="text-xs font-bold text-slate-900 dark:text-white truncate mt-0.5"
                              title={manualTask.label}
                            >
                              {manualTask.label}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <ManualTaskTimerBadge start={manualTask.start} />
                          <button
                            type="button"
                            onClick={stopManualTask}
                            title="Detener labor en curso"
                            className="h-7 px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 flex items-center gap-1 text-rose-600 dark:text-rose-300 text-[10.5px] font-bold transition-colors cursor-pointer"
                          >
                            <Square className="h-2.5 w-2.5 fill-current" />
                            <span>Detener</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* 3. Cabecera de Labores Manuales + Botón "Ordenar" + Buscador */}
                <div className="shrink-0 px-3 pb-2 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 tracking-tight truncate">
                        Labores manuales
                      </h4>
                      {hoveredManualTask ? (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/30 truncate max-w-[130px] animate-in fade-in duration-100">
                          {hoveredManualTask.subcategory || hoveredManualTask.category}
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-300/60 dark:border-white/5 shrink-0">
                          {effectiveManualTasks.length}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {effectiveManualTasks.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setIsReorderingManualTasks((v) => !v)}
                          title="Arrastrar y acomodar las labores a tu gusto"
                          className={`h-6 px-2 rounded-md border flex items-center gap-1 text-[10px] font-semibold transition-all cursor-pointer ${
                            isReorderingManualTasks
                              ? "bg-cyan-500/15 border-cyan-500/45 text-cyan-700 dark:text-cyan-300 shadow-[0_0_12px_rgba(34,211,238,0.15)]"
                              : "bg-white/90 dark:bg-slate-900 border-slate-300/80 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                          }`}
                        >
                          <svg className="w-3 h-3" viewBox="0 0 12 12" fill="currentColor">
                            <circle cx="3.5" cy="2.5" r="1" />
                            <circle cx="8.5" cy="2.5" r="1" />
                            <circle cx="3.5" cy="6" r="1" />
                            <circle cx="8.5" cy="6" r="1" />
                            <circle cx="3.5" cy="9.5" r="1" />
                            <circle cx="8.5" cy="9.5" r="1" />
                          </svg>
                          <span>{isReorderingManualTasks ? "Listo" : "Ordenar"}</span>
                        </button>
                      )}

                      {hasManageManualTasksAccess && (
                        <button
                          type="button"
                          onClick={() => setShowManualTasksManagerModal(true)}
                          title="Gestionar labores manuales (agregar, editar, eliminar y cambiar íconos)"
                          className="h-6 w-6 rounded-md bg-white/90 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300/80 dark:border-white/10 flex items-center justify-center text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer shrink-0"
                        >
                          <Settings className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Barra de ayuda cuando el modo Ordenar está activo */}
                  {isReorderingManualTasks && (
                    <div className="rounded-lg px-2.5 py-1.5 bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-between gap-2 animate-in fade-in duration-150">
                      <span className="text-[10.5px] font-medium text-cyan-800 dark:text-cyan-200 leading-tight">
                        Arrastra las labores para acomodarlas a tu gusto.
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        {customTaskOrder.length > 0 && (
                          <button
                            type="button"
                            onClick={resetManualTaskOrder}
                            className="text-[10px] font-bold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white underline cursor-pointer"
                          >
                            Restablecer
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setIsReorderingManualTasks(false)}
                          className="text-[10px] font-bold text-cyan-700 dark:text-cyan-300 hover:underline cursor-pointer"
                        >
                          Listo
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Buscador rápido */}
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
                    <input
                      type="text"
                      value={manualSearchQuery}
                      onChange={(e) => setManualSearchQuery(e.target.value)}
                      placeholder="Filtrar labor de taller..."
                      className="w-full h-8 text-xs pl-8 pr-7 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-slate-200/90 dark:border-white/[0.08] placeholder:text-slate-400 dark:placeholder:text-slate-500 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-violet-500/60 transition-colors"
                    />
                    {manualSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setManualSearchQuery("")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-0.5 cursor-pointer"
                      >
                        <XIcon className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* 4. Cuadrícula de 3 Columnas sin texto cortado y con Drag & Drop */}
                <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-2">
                  {effectiveManualTasks.length === 0 ? (
                    <div className="py-7 px-3 text-center rounded-xl border border-dashed border-border/60 bg-white/50 dark:bg-slate-900/40 space-y-2 animate-in fade-in">
                      <Wrench className="h-6 w-6 text-muted-foreground/60 mx-auto" />
                      <p className="text-xs font-semibold text-foreground">Sin labores manuales</p>
                      <p className="text-[10.5px] text-muted-foreground leading-relaxed">
                        Agregue las tareas que desea controlar con cronómetro en este panel exclusivo.
                      </p>
                      {hasManageManualTasksAccess ? (
                        <button
                          type="button"
                          onClick={() => setShowManualTasksManagerModal(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs shadow-xs transition-all active:scale-95 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Configurar Labores</span>
                        </button>
                      ) : (
                        <p className="text-[10px] text-muted-foreground italic">
                          Consulte al administrador para configurar labores en la barra.
                        </p>
                      )}
                    </div>
                  ) : displayedManualTasks.length === 0 ? (
                    <div className="py-6 text-center text-muted-foreground">
                      <p className="text-xs font-semibold">No se encontraron tareas</p>
                      <p className="text-[10px] mt-0.5 text-muted-foreground/70">
                        Prueba con otro término o borra la búsqueda
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-2">
                      {displayedManualTasks.map((task, idx) => {
                        const isCurrent = manualTask?.label === task.label;
                        const isBeingDragged = draggedTaskLabel === task.label;
                        const isDragTarget = dragOverTaskLabel === task.label && draggedTaskLabel !== task.label;
                        const Icon = task.icon;
                        const lowerLabel = task.label.toLowerCase();

                        // Etiquetas limpias y completas que caben holgadas en 3 columnas
                        const displayLabel =
                          lowerLabel.includes("iniciar diagnóstico") ? "Diagnóstico" :
                          lowerLabel.includes("ir a bodega") ? "Bodega" :
                          lowerLabel.includes("limpieza de taller") ? "Limpieza" :
                          lowerLabel.includes("soporte a ventas") ? "Ventas" :
                          lowerLabel.includes("inducción a clientes") || lowerLabel.includes("induccion a clientes") ? "Inducción" :
                          lowerLabel.includes("capacitacion de clientes") || lowerLabel.includes("capacitación de clientes") ? "Capacitación" :
                          lowerLabel.includes("inventario y actualización") ? "Inventario" :
                          lowerLabel.includes("ir a ventanilla") ? "Ventanilla" :
                          lowerLabel.includes("exhibidores") ? "Exhibidor" :
                          lowerLabel.includes("tiempo de descanso") ? "Descanso" :
                          lowerLabel.includes("pausa sanitaria") || lowerLabel.includes("baño") ? "Baño" :
                          task.label;

                        const ICON_GRADIENTS = [
                          {
                            bg: "linear-gradient(135deg, #f97316 0%, #d97706 100%)",
                            shadow: "0 4px 10px -2px rgba(249,115,22,0.45), inset 0 1px 0 rgba(255,255,255,0.35)",
                          },
                          {
                            bg: "linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)",
                            shadow: "0 4px 10px -2px rgba(14,165,233,0.45), inset 0 1px 0 rgba(255,255,255,0.35)",
                          },
                          {
                            bg: "linear-gradient(135deg, #10b981 0%, #0d9488 100%)",
                            shadow: "0 4px 10px -2px rgba(16,185,129,0.45), inset 0 1px 0 rgba(255,255,255,0.35)",
                          },
                          {
                            bg: "linear-gradient(135deg, #8b5cf6 0%, #6d28d9 100%)",
                            shadow: "0 4px 10px -2px rgba(139,92,246,0.45), inset 0 1px 0 rgba(255,255,255,0.35)",
                          },
                          {
                            bg: "linear-gradient(135deg, #ec4899 0%, #e11d48 100%)",
                            shadow: "0 4px 10px -2px rgba(236,72,153,0.45), inset 0 1px 0 rgba(255,255,255,0.35)",
                          },
                          {
                            bg: "linear-gradient(135deg, #6366f1 0%, #4338ca 100%)",
                            shadow: "0 4px 10px -2px rgba(99,102,241,0.45), inset 0 1px 0 rgba(255,255,255,0.35)",
                          },
                        ];

                        const gradIndex =
                          lowerLabel.includes("diagn") || lowerLabel.includes("bodega") || lowerLabel.includes("almuerzo") ? 0 :
                          lowerLabel.includes("repar") || lowerLabel.includes("baño") || lowerLabel.includes("bano") || lowerLabel.includes("inspecc") ? 1 :
                          lowerLabel.includes("ventanilla") || lowerLabel.includes("limpieza") || lowerLabel.includes("inventario") ? 2 :
                          lowerLabel.includes("ojt") || lowerLabel.includes("inducc") || lowerLabel.includes("capacit") ? 3 :
                          lowerLabel.includes("exhibidor") ? 4 :
                          lowerLabel.includes("venta") || lowerLabel.includes("reuni") ? 5 :
                          idx % ICON_GRADIENTS.length;

                        const iconTheme = ICON_GRADIENTS[gradIndex];

                        return (
                          <button
                            key={task.label}
                            type="button"
                            draggable
                            onDragStart={(e) => handleTaskDragStart(e, task.label)}
                            onDragOver={(e) => handleTaskDragOver(e, task.label)}
                            onDrop={(e) => {
                              e.preventDefault();
                              handleTaskDragEnd();
                            }}
                            onDragEnd={handleTaskDragEnd}
                            onMouseEnter={() => setHoveredManualTask(task)}
                            onMouseLeave={() => setHoveredManualTask(null)}
                            onFocus={() => setHoveredManualTask(task)}
                            onBlur={() => setHoveredManualTask(null)}
                            onClick={() => {
                              if (isReorderingManualTasks) return;
                              if (isCurrent) stopManualTask();
                              else startManualTask(task.category, task.label, task.subcategory);
                            }}
                            title={
                              isReorderingManualTasks
                                ? `Arrastra "${task.label}" para cambiar su posición`
                                : `${task.label} (${task.subcategory || task.category})`
                            }
                            className={`group relative rounded-xl py-2.5 px-2 flex flex-col items-center justify-center gap-1.5 border transition-all duration-150 select-none ${
                              isReorderingManualTasks ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
                            } ${
                              isBeingDragged
                                ? "opacity-40 scale-95 border-dashed border-violet-500"
                                : isDragTarget
                                ? "border-cyan-400 bg-cyan-500/10 scale-[1.02]"
                                : isCurrent
                                ? "bg-violet-500/15 dark:bg-violet-500/20 border-violet-500/60 shadow-[0_0_0_1px_rgba(139,92,246,0.35),0_8px_18px_-4px_rgba(139,92,246,0.28)]"
                                : "bg-white/90 dark:bg-slate-900/75 hover:bg-white dark:hover:bg-slate-800/90 border-slate-200/85 dark:border-white/[0.08] hover:border-violet-400/50 dark:hover:border-violet-400/40 hover:-translate-y-0.5 shadow-2xs"
                            }`}
                          >
                            {/* Puntos de agarre (Drag Handle) */}
                            <span
                              className={`absolute top-1.5 left-1.5 transition-opacity ${
                                isReorderingManualTasks
                                  ? "opacity-90 text-cyan-500 dark:text-cyan-400"
                                  : "opacity-0 group-hover:opacity-60 text-slate-400 dark:text-slate-500"
                              }`}
                            >
                              <svg className="w-2.5 h-2.5" viewBox="0 0 10 10" fill="currentColor">
                                <circle cx="2.5" cy="2" r="0.9" />
                                <circle cx="6.5" cy="2" r="0.9" />
                                <circle cx="2.5" cy="5" r="0.9" />
                                <circle cx="6.5" cy="5" r="0.9" />
                                <circle cx="2.5" cy="8" r="0.9" />
                                <circle cx="6.5" cy="8" r="0.9" />
                              </svg>
                            </span>

                            {/* Punto indicador activo */}
                            {isCurrent && (
                              <span className="absolute top-1.5 right-1.5 flex h-2 w-2">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500 shadow-[0_0_6px_#10b981]" />
                              </span>
                            )}

                            {/* Insignia de ícono con gradiente y brillo superior */}
                            <div
                              className="h-9 w-9 rounded-lg grid place-items-center text-white shrink-0 transition-transform duration-150 group-hover:scale-105 relative overflow-hidden"
                              style={{
                                background: iconTheme.bg,
                                boxShadow: iconTheme.shadow,
                              }}
                            >
                              <span className="pointer-events-none absolute inset-x-0 top-0 h-3 bg-gradient-to-b from-white/30 to-transparent" />
                              <Icon className="h-4 w-4 relative z-10 drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]" />
                            </div>

                            {/* Nombre completo y legible sin recorte */}
                            <span
                              className={`text-[11px] font-semibold leading-tight text-center break-words w-full ${
                                isCurrent
                                  ? "text-violet-900 dark:text-white font-bold"
                                  : "text-slate-700 dark:text-slate-200"
                              }`}
                            >
                              {displayLabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 5. Footer Compacto de Acciones */}
                <div className="shrink-0 px-3 py-2.5 border-t border-slate-200/80 dark:border-white/[0.07] bg-white/85 dark:bg-slate-950/90 backdrop-blur-xl flex items-center gap-2 sticky bottom-0 z-20">
                  <button
                    type="button"
                    onClick={handleSync}
                    disabled={syncing}
                    className="flex-1 h-9 rounded-lg bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-300/80 dark:border-white/10 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 text-slate-500 dark:text-slate-400 ${syncing ? "animate-spin" : ""}`} />
                    <span>{syncing ? "Sincronizando..." : "Sincronizar"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowActivityModal(true)}
                    title="Ver mi actividad diaria y justificar tiempos"
                    style={{
                      background: "linear-gradient(135deg, #7c3aed 0%, #4f46e5 100%)",
                      boxShadow: "0 4px 14px -2px rgba(124,58,237,0.45), inset 0 1px 0 rgba(255,255,255,0.25)",
                    }}
                    className="flex-1 h-9 rounded-lg hover:brightness-110 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <BarChart3 className="h-3.5 w-3.5" />
                    <span>Mi actividad</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openSekunetPopout("actividad")}
                    title="Sacar Mi Actividad a ventana independiente"
                    className="h-9 w-9 shrink-0 rounded-lg bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-300/80 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:text-violet-500 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })()}

          {tab === "agenda" && (
            <div className="p-3 space-y-3 flex flex-col">
              {/* Cabecera del tab */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-muted/60 border border-border">
                  <button
                    onClick={() => setPanelAgendaTab("tasks")}
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold transition-all cursor-pointer ${
                      panelAgendaTab === "tasks" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Tareas ({panelAgendaTasks.filter(t => t.status !== "completed").length})
                  </button>
                  <button
                    onClick={() => setPanelAgendaTab("events")}
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold transition-all cursor-pointer ${
                      panelAgendaTab === "events" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Eventos ({panelAgendaEvents.length})
                  </button>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openSekunetPopout("agenda")}
                    className="flex items-center gap-1 text-[10.5px] font-bold px-2 py-1 rounded-lg bg-muted/60 text-muted-foreground hover:text-violet-400 border border-border/70 hover:bg-muted transition-colors cursor-pointer"
                    title="Sacar Agenda a ventana aparte"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Ventana</span>
                  </button>
                  <button
                    onClick={() => setShowAgendaModal(true)}
                    className="flex items-center gap-1 text-[10.5px] font-bold px-2 py-1 rounded-lg bg-violet-500/10 text-violet-400 border border-violet-500/20 hover:bg-violet-500/20 transition-colors cursor-pointer"
                    title="Abrir vista completa"
                  >
                    <Maximize2 className="h-3 w-3" />
                    <span>Expandir</span>
                  </button>
                </div>
              </div>

              {/* Contenido Tareas */}
              {panelAgendaTab === "tasks" && (
                <div className="space-y-2.5">
                  {/* Formulario rápido para añadir tarea */}
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const title = newQuickTaskTitle.trim();
                      if (!title) return;
                      setCreatingQuickTask(true);
                      try {
                        const res = await fetch("/api/agenda", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            type: "task",
                            item: {
                              title,
                              priority: "media",
                              status: "pending",
                              created_by: safeAgent.email,
                              created_by_name: fullName,
                            },
                          }),
                        });
                        if (res.ok) {
                          const data = await res.json();
                          setPanelAgendaTasks(data.tasks || []);
                          setNewQuickTaskTitle("");
                          toast.success("Tarea agregada");
                        }
                      } catch {
                        toast.error("Error al crear tarea");
                      } finally {
                        setCreatingQuickTask(false);
                      }
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      placeholder="Nueva tarea rápida..."
                      value={newQuickTaskTitle}
                      onChange={(e) => setNewQuickTaskTitle(e.target.value)}
                      className="flex-1 text-[11px] px-2.5 py-1.5 rounded-lg border border-border bg-background focus:outline-none focus:ring-1 focus:ring-violet-500 text-foreground placeholder:text-muted-foreground"
                    />
                    <button
                      type="submit"
                      disabled={creatingQuickTask || !newQuickTaskTitle.trim()}
                      className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors cursor-pointer"
                      title="Agregar tarea"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </form>

                  {/* Lista de tareas */}
                  <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-1">
                    {panelAgendaTasks.length === 0 ? (
                      <p className="text-center py-6 text-[11px] text-muted-foreground">
                        Sin tareas pendientes. ¡Todo al día!
                      </p>
                    ) : (
                      panelAgendaTasks.slice(0, 15).map((tsk) => {
                        const isDone = tsk.status === "completed";
                        return (
                          <div
                            key={tsk.id}
                            className={`p-2 rounded-lg border border-border/70 flex items-center justify-between gap-2 text-xs transition-colors hover:bg-muted/30 ${
                              isDone ? "bg-muted/10 opacity-50" : "bg-card"
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <button
                                onClick={async () => {
                                  const nextStatus = isDone ? "pending" : "completed";
                                  await fetch("/api/agenda", {
                                    method: "PATCH",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ taskId: tsk.id, status: nextStatus }),
                                  });
                                  setPanelAgendaTasks((prev) =>
                                    prev.map((t) => (t.id === tsk.id ? { ...t, status: nextStatus } : t))
                                  );
                                }}
                                className="text-muted-foreground hover:text-emerald-400 shrink-0 cursor-pointer"
                              >
                                {isDone ? (
                                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                                ) : (
                                  <Square className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <span className={`text-[11px] truncate leading-tight ${isDone ? "line-through text-muted-foreground" : "text-foreground"}`}>
                                {tsk.title}
                              </span>
                            </div>

                            {tsk.priority === "alta" && (
                              <span className="text-[9px] font-bold text-rose-400 shrink-0">🔥</span>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* Contenido Eventos */}
              {panelAgendaTab === "events" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground border-b border-border/50 pb-1.5">
                    <span className="font-semibold">Próximos eventos</span>
                    <button
                      onClick={() => setShowAgendaModal(true)}
                      className="text-violet-400 hover:underline font-bold cursor-pointer"
                    >
                      + Programar
                    </button>
                  </div>

                  <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-1">
                    {panelAgendaEvents.length === 0 ? (
                      <p className="text-center py-6 text-[11px] text-muted-foreground">
                        No hay eventos agendados próximos.
                      </p>
                    ) : (
                      panelAgendaEvents.slice(0, 10).map((evt) => (
                        <div
                          key={evt.id}
                          className="p-2 rounded-lg border border-border/70 bg-card space-y-1 text-xs"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <h6 className="font-bold text-[11px] text-foreground truncate">{evt.title}</h6>
                            <span className="text-[10px] font-mono text-muted-foreground shrink-0">{evt.date}</span>
                          </div>
                          {evt.start_time && (
                            <p className="text-[10px] text-muted-foreground flex items-center gap-1">
                              <Clock className="h-2.5 w-2.5" /> {evt.start_time} {evt.end_time ? `- ${evt.end_time}` : ""}
                            </p>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* Botón inferior a pantalla completa */}
              <button
                onClick={() => setShowAgendaModal(true)}
                className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs shadow-md shadow-violet-600/20 transition-all cursor-pointer mt-1"
              >
                <Calendar className="h-3.5 w-3.5" />
                <span>Abrir Calendario Completo</span>
              </button>
            </div>
          )}

          {tab === "about" && (() => {
            const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
            const isElectronClient =
              typeof window !== "undefined" &&
              (Boolean((window as any).electronAPI?.isElectron) || /electron/i.test(ua));
            const electronVer = ua.match(/Electron\/([\d.]+)/i)?.[1];
            const chromeVer = ua.match(/Chrome\/([\d.]+)/i)?.[1];
            const osLabel = /Windows NT 10\.0/i.test(ua)
              ? "Windows 10/11"
              : /Windows/i.test(ua)
              ? "Windows"
              : /Mac OS X/i.test(ua)
              ? "macOS"
              : /Android/i.test(ua)
              ? "Android"
              : /iPhone|iPad/i.test(ua)
              ? "iOS"
              : /Linux/i.test(ua)
              ? "Linux"
              : "Desconocido";
            const clientLabel = isElectronClient
              ? `Escritorio Electron${electronVer ? ` ${electronVer}` : ""}`
              : `Navegador Web${chromeVer ? ` · Chromium ${chromeVer}` : ""}`;
            const hostLabel = typeof window !== "undefined" ? window.location.host : "—";
            const versionLabel = aboutInfo?.version ? `v${aboutInfo.version}` : "—";
            const buildShort = aboutInfo?.buildId ? String(aboutInfo.buildId).slice(0, 10) : "—";
            const commitShort = aboutInfo?.commit || "—";
            const copyDiag = async () => {
              const text = [
                `Producto: ${aboutInfo?.appName || "Soporte Sekunet"}`,
                `Versión: ${versionLabel}`,
                `Compilación: ${buildShort} (commit ${commitShort})`,
                `Cliente: ${clientLabel}`,
                `Sistema operativo: ${osLabel}`,
                `Servidor: ${hostLabel} · Node ${aboutInfo?.nodeVersion || "—"}`,
                `Motor: Next.js ${aboutInfo?.nextVersion || "—"} · Tiempo real Oracle`,
                `Usuario: ${safeAgent.email} (${safeAgent.rol})`,
              ].join("\n");
              try {
                await navigator.clipboard.writeText(text);
                toast.success("Diagnóstico copiado al portapapeles");
              } catch {
                toast.error("No se pudo copiar al portapapeles");
              }
            };
            const handleReloadApp = () => {
              if (typeof window !== "undefined" && (window as any).electronAPI?.recargar) {
                (window as any).electronAPI.recargar();
              } else if (typeof window !== "undefined") {
                window.location.reload();
              }
            };
            return (
              <div className="p-4 space-y-4">
                {/* Cabecera corporativa */}
                <div className="flex flex-col items-center text-center pt-1 pb-2 border-b border-border/60">
                  <div className="relative h-14 w-14 rounded-2xl bg-slate-950 border border-border/80 shadow-lg grid place-items-center overflow-hidden mb-3">
                    <img src="/logoTienda3D.png" alt="Sekunet" className="h-11 w-11 object-contain" />
                  </div>
                  <h3 className="text-sm font-black tracking-tight text-foreground">
                    {aboutInfo?.appName || "Soporte Sekunet"}
                  </h3>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Plataforma de Atención &amp; Operaciones
                  </p>
                  <div className="mt-2.5 flex items-center gap-1.5 flex-wrap justify-center">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono bg-sky-500/12 text-sky-500 border border-sky-500/25">
                      {aboutLoading ? "Cargando..." : versionLabel}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/12 text-emerald-500 border border-emerald-500/25">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      Actualizaciones automáticas
                    </span>
                  </div>
                </div>

                {/* Especificaciones técnicas */}
                <div className="rounded-xl border border-border/70 bg-muted/20 divide-y divide-border/60 text-xs">
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-muted-foreground">Versión de plataforma</span>
                    <span className="font-mono font-semibold text-foreground">{versionLabel}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-muted-foreground">Compilación</span>
                    <span className="font-mono font-semibold text-foreground truncate" title={`${aboutInfo?.buildId || ""} · ${commitShort}`}>
                      {buildShort} · {commitShort}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-muted-foreground">Cliente</span>
                    <span className="font-medium text-foreground text-right truncate">{clientLabel}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-muted-foreground">Sistema operativo</span>
                    <span className="font-medium text-foreground">{osLabel}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-muted-foreground">Servidor</span>
                    <span className="font-mono text-[11px] text-foreground truncate max-w-[165px]" title={hostLabel}>
                      {hostLabel}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-muted-foreground">Motor</span>
                    <span className="font-medium text-foreground text-right">
                      Next.js {aboutInfo?.nextVersion || "—"} · Oracle
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-muted-foreground">Entorno Node</span>
                    <span className="font-mono text-foreground">{aboutInfo?.nodeVersion || "—"}</span>
                  </div>
                </div>

                {/* Acciones */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={copyDiag}
                    className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl border border-border bg-background hover:bg-muted text-[11px] font-bold text-foreground transition-colors cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5 text-sky-500" />
                    Copiar diagnóstico
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      loadAboutInfo();
                      handleReloadApp();
                    }}
                    className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold transition-colors cursor-pointer shadow-xs"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${aboutLoading ? "animate-spin" : ""}`} />
                    Refrescar versión
                  </button>
                </div>

                {/* Pie corporativo */}
                <div className="pt-1 text-center space-y-0.5">
                  <p className="text-[10px] font-semibold text-muted-foreground">
                    © 2026 Sekunet · Todos los derechos reservados
                  </p>
                  <p className="text-[10px] text-muted-foreground/75">
                    Software corporativo de uso interno
                  </p>
                </div>
              </div>
            );
          })()}
          </div>
        </div>
      )}

      {/* ── MODAL FLOTANTE / EXPANDIDO: MENSAJERÍA INTERNA DE EQUIPO ── */}
      {teamChatExpanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-2 sm:p-5 md:p-8 animate-in fade-in duration-150"
          onClick={() => setTeamChatExpanded(false)}
        >
          <div
            className={`bg-card border border-border/80 rounded-3xl shadow-2xl w-full max-w-5xl h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150 ring-1 ring-border/50 ${isPanelShaking ? "animate-nudge-shake ring-4 ring-amber-500/80" : ""}`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header del Modal Expandido */}
            <div className="px-5 py-3.5 border-b border-border/70 flex items-center justify-between bg-muted/30 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-10 w-10 rounded-2xl bg-gradient-to-tr from-violet-600 to-indigo-600 text-white grid place-items-center shadow-md shadow-violet-600/25 shrink-0">
                  <Users className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm sm:text-base font-black text-foreground">Mensajería Interna de Equipo</h2>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-500/20 text-violet-300 font-mono">
                      Espacio Ampliado
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate">
                    Comunicación directa y grupal, notas de voz y archivos compartidos
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    openSekunetPopout("chat-interno", selectedChat ? { channel: selectedChat.channelId, compact: true } : { compact: false });
                    setTeamChatExpanded(false);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-violet-500/35 bg-violet-600/15 hover:bg-violet-600/25 text-xs font-bold text-violet-300 transition-colors cursor-pointer"
                  title="Sacar este chat a una ventana externa independiente"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Ventana aparte</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTeamChatExpanded(false)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border/80 hover:bg-muted text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  title="Restaurar a la barra lateral"
                >
                  <Minimize2 className="h-4 w-4 text-violet-400" />
                  <span className="hidden sm:inline">Minimizar</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTeamChatExpanded(false);
                  }}
                  className="p-1.5 rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  title="Cerrar ventana"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Contenido en 2 columnas: Lista a la izquierda, Chat activo a la derecha */}
            <div className="flex-1 flex overflow-hidden min-h-0 bg-background/30">
              {/* Columna Izquierda: Conversaciones */}
              <div
                className={`w-full md:w-80 border-r border-border/70 flex flex-col bg-card/60 ${
                  selectedChat ? "hidden md:flex" : "flex"
                }`}
              >
                <div className="p-3 border-b border-border/60 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Canales & Compañeros
                  </span>
                  {totalChatUnread > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white font-black text-[10px] shadow-sm">
                      {totalChatUnread} no leídos
                    </span>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-3">
                  {/* CANAL GENERAL DE EQUIPO (DESTACADO) */}
                  <div
                    onClick={() => openInternalChat("group_general", "Chat General del Equipo", null, null, true)}
                    className={`p-3 rounded-2xl border cursor-pointer transition-all shadow-xs group ${
                      selectedChat?.channelId === "group_general"
                        ? "bg-violet-600/20 border-violet-500 text-violet-200 ring-1 ring-violet-500/40"
                        : "bg-gradient-to-r from-violet-600/15 via-indigo-600/10 to-violet-600/5 border-violet-500/30 hover:border-violet-500/60"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="h-9 w-9 rounded-xl bg-violet-600 text-white grid place-items-center shrink-0 shadow-sm shadow-violet-600/30 group-hover:scale-105 transition-transform">
                          <Users className="h-4.5 w-4.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-black text-foreground group-hover:text-violet-400 transition-colors truncate">
                              # General (Equipo)
                            </span>
                            <span className="text-[9px] uppercase font-extrabold px-1.5 py-0.2 rounded bg-violet-500/20 text-violet-300 border border-violet-500/30">
                              Grupal
                            </span>
                          </div>
                          <p className="text-[10px] text-muted-foreground truncate mt-0.5">
                            Canal de todo el equipo
                          </p>
                        </div>
                      </div>

                      {(chatUnreadCounts["group_general"] || 0) > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white text-[10px] font-black shrink-0 shadow-sm">
                          {chatUnreadCounts["group_general"]}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* LISTA DE COMPAÑEROS PARA MENSAJERÍA DIRECTA */}
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-1">
                      Mensajes Directos ({sortedDirectAgents.length})
                    </span>

                    {sortedDirectAgents.map((a) => {
                      const n = [a.nombre, a.apellido].filter(Boolean).join(" ") || a.email;
                      const effectiveStatus = getEffectiveAgentStatus(a);
                      const s = STATUS_LABELS[effectiveStatus] || STATUS_LABELS.offline;
                      const peerTask = effectiveStatus === "busy" ? teammateTasks[a.email.toLowerCase()] : undefined;
                      const statusLabel = peerTask ? `Ocupado · ${peerTask}` : s.label;
                      const channelId = buildDirectChannelId(safeAgent.email, a.email);
                      const unread = chatUnreadCounts[channelId] || 0;
                      const isSelected = selectedChat?.channelId === channelId;

                      return (
                        <div
                          key={a.email}
                          onClick={() => openInternalChat(channelId, n, toCachedMediaUrl(a.avatar_url), peerTask ? statusLabel : effectiveStatus, false)}
                          className={`flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-2xl border transition-all cursor-pointer group ${
                            isSelected
                              ? "bg-violet-600/20 border-violet-500/60 shadow-xs"
                              : "hover:bg-muted/60 border-transparent hover:border-border/60"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className="relative shrink-0">
                              <AvatarImg url={a.avatar_url} name={n} size={34} />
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

                          {unread > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white text-[10px] font-black shrink-0 shadow-sm">
                              {unread}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Columna Derecha: Chat Activo */}
              <div
                className={`flex-1 flex flex-col min-w-0 ${
                  !selectedChat ? "hidden md:flex items-center justify-center bg-card/30 p-8 text-center" : "flex"
                }`}
              >
                {selectedChat ? (
                  <InternalChatView
                    channelId={selectedChat.channelId}
                    channelName={selectedChat.channelName}
                    channelAvatar={selectedChat.channelAvatar}
                    channelStatus={selectedChat.channelStatus}
                    isGroup={selectedChat.isGroup}
                    currentUserEmail={safeAgent.email}
                    currentUserName={fullName}
                    onBack={() => setSelectedChat(null)}
                    onNewMessageSent={() => loadChatConversations()}
                    isExpanded={true}
                    onToggleExpand={() => setTeamChatExpanded(false)}
                    onPopOut={() => {
                      openSekunetPopout("chat-interno", { channel: selectedChat.channelId, compact: true });
                      setTeamChatExpanded(false);
                    }}
                  />
                ) : (
                  <div className="max-w-md mx-auto space-y-3 p-6 text-center">
                    <div className="h-16 w-16 rounded-3xl bg-violet-600/15 border border-violet-500/30 text-violet-400 grid place-items-center mx-auto shadow-inner">
                      <MessageSquare className="h-8 w-8" />
                    </div>
                    <h3 className="text-base font-bold text-foreground">Bandeja de Mensajes de Equipo</h3>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Selecciona el chat general o cualquier compañero en el panel de la izquierda para ver la conversación en pantalla completa.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Mi Actividad Diaria & Justificación */}
      <ModalMyActivity
        isOpen={showActivityModal}
        onClose={() => setShowActivityModal(false)}
        agentEmail={safeAgent.email}
        agentName={fullName}
      />

      {/* Modal: Calendario, Agenda & Tareas */}
      <ModalAgenda
        isOpen={showAgendaModal}
        onClose={() => {
          setShowAgendaModal(false);
          fetch("/api/agenda")
            .then((r) => r.json())
            .then((d) => {
              if (Array.isArray(d?.tasks)) setPanelAgendaTasks(d.tasks);
              if (Array.isArray(d?.events)) setPanelAgendaEvents(d.events);
            })
            .catch(() => {});
        }}
        currentAgent={safeAgent}
      />

      {/* Alerta visual persistente en barra lateral cuando hay mensajes de equipo sin leer */}
      {totalChatUnread > 0 && !open && (
        <div className="px-3 pt-2 pb-1">
          <div
            onClick={() => {
              setOpen(true);
              setTab("team");
            }}
            className="p-2.5 rounded-2xl bg-gradient-to-r from-violet-600/25 via-indigo-600/20 to-violet-600/15 border-2 border-violet-500 text-foreground flex items-center justify-between gap-2 shadow-lg shadow-violet-500/25 cursor-pointer hover:bg-violet-600/30 transition-all group"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="relative shrink-0">
                <div className="h-8 w-8 rounded-xl bg-violet-600 text-white grid place-items-center shadow-md">
                  <MessageSquare className="h-4 w-4" />
                </div>
                <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-violet-400 ring-2 ring-card" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-violet-300 leading-tight">
                  Mensajes de Equipo
                </p>
                <p className="text-[10px] text-muted-foreground truncate leading-tight mt-0.5">
                  {totalChatUnread === 1 ? "1 nuevo mensaje sin leer" : `${totalChatUnread} mensajes sin leer`}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white font-black text-xs shadow-md">
                {totalChatUnread}
              </span>
              <ChevronRight className="h-3.5 w-3.5 text-violet-400 group-hover:translate-x-0.5 transition-transform" />
            </div>
          </div>
        </div>
      )}

      {/* Barra inferior siempre visible */}
      <div className="p-3 space-y-2">
        <button
          onClick={() => setOpen(v => !v)}
          className={`w-full flex items-center gap-2.5 px-2 py-2 rounded-xl transition-all group cursor-pointer ${
            totalChatUnread > 0 && !open
              ? "border border-violet-500/60 bg-violet-500/10 hover:bg-violet-500/20 shadow-xs"
              : "hover:bg-muted/60"
          }`}
        >
          <div className="group/av relative shrink-0">
            <AvatarImg url={avatarUrl} name={fullName} size={36} />
            <span className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-card ${st.color}`} />
            {/* Tooltip flotante sobre el avatar (sin recortar ni solapar texto) */}
            <div className="pointer-events-none absolute bottom-[calc(100%+10px)] left-0 z-[99999] opacity-0 group-hover/av:opacity-100 transition-all duration-150 translate-y-1 group-hover/av:translate-y-0">
              <div className="relative rounded-lg bg-slate-950/95 border border-slate-700/70 px-2.5 py-1.5 shadow-2xl text-left whitespace-nowrap">
                <p className="text-[11px] font-bold text-white leading-tight">{fullName}</p>
                <p className="text-[10px] text-slate-300 flex items-center gap-1.5 mt-0.5 leading-tight">
                  <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${st.color}`} />
                  <span>
                    {manualTask
                      ? `Ocupado · ${manualTask.label}`
                      : status === "busy" && activeChatsCount > 0
                      ? `Atendiendo (${activeChatsCount})`
                      : st.label}
                  </span>
                </p>
                <span className="absolute -bottom-1 left-4 w-2 h-2 bg-slate-950/95 border-b border-r border-slate-700/70 rotate-45" />
              </div>
            </div>
          </div>
          <div className="min-w-0 flex-1 text-left">
            <p className="text-sm font-medium truncate leading-tight">{fullName}</p>
            <p className="text-xs text-muted-foreground leading-tight flex items-center gap-1.5 truncate">
              <span>{safeAgent.rol || "agente"}</span>
              <span className="text-[10px] opacity-75 truncate">
                • {manualTask
                  ? "Ocupado"
                  : status === "busy" && activeChatsCount > 0
                  ? `Atendiendo (${activeChatsCount})`
                  : st.label}
              </span>
            </p>
          </div>
          {totalChatUnread > 0 && !open && (
            <span className="px-2 py-0.5 rounded-full bg-violet-600 text-white font-black text-[10px] shadow-sm shrink-0">
              {totalChatUnread}
            </span>
          )}
          <ChevronUp className={`h-4 w-4 text-muted-foreground shrink-0 transition-transform ${open ? "" : "rotate-180"}`} />
        </button>
        <div className="flex items-center justify-between gap-1 px-1">
          <div className="flex items-center gap-1 flex-wrap min-w-0">
            {/* Indicadores de agentes online (desaparecen automáticamente al desconectarse) */}
            {others.map((a, idx) => {
              const n = [a?.nombre, a?.apellido].filter(Boolean).join(" ") || a?.email || "Agente";
              const effStatus = getEffectiveAgentStatus(a);
              const s = STATUS_LABELS[effStatus] || STATUS_LABELS.online;
              const peerTask = effStatus === "busy" && a?.email ? teammateTasks[a.email.toLowerCase()] : undefined;
              const tooltipStatus = peerTask ? `Ocupado · ${peerTask}` : s.label;
              const alignLeft = idx < 3;
              const alignRight = !alignLeft && others.length >= 4 && idx >= others.length - 2;
              const posClass = alignLeft
                ? "left-0"
                : alignRight
                  ? "right-0"
                  : "left-1/2 -translate-x-1/2";
              const arrowClass = alignLeft
                ? "left-2"
                : alignRight
                  ? "right-2"
                  : "left-1/2 -translate-x-1/2";

              return (
                <div key={a?.email || idx} className="group/av relative transition-all duration-300">
                  <AvatarImg url={a?.avatar_url} name={n} size={22} />
                  <span className={`absolute bottom-0 right-0 h-1.5 w-1.5 rounded-full border border-card ${s.color}`} />
                  <div className={`pointer-events-none absolute bottom-[calc(100%+10px)] ${posClass} z-[99999] opacity-0 group-hover/av:opacity-100 transition-all duration-150 translate-y-1 group-hover/av:translate-y-0`}>
                    <div className="relative rounded-lg bg-slate-950/95 border border-slate-700/70 px-2.5 py-1.5 shadow-2xl text-left whitespace-nowrap">
                      <p className="text-[11px] font-bold text-white leading-tight">{n}</p>
                      <p className="text-[10px] text-slate-300 flex items-center gap-1.5 mt-0.5 leading-tight">
                        <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${s.color}`} />
                        <span>{tooltipStatus}</span>
                      </p>
                      <span className={`absolute -bottom-1 ${arrowClass} w-2 h-2 bg-slate-950/95 border-b border-r border-slate-700/70 rotate-45`} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <button onClick={handleLogout} title="Cerrar sesión" className="p-1.5 rounded-lg text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer">
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Notificación flotante de mensaje entrante ANCLADA A LA BARRA LATERAL (6s) */}
      {incomingPopup && (
        <div className="fixed bottom-20 left-3 z-[99999] w-[316px] animate-in fade-in slide-in-from-bottom-3 duration-200 pointer-events-auto shadow-2xl">
          <div
            onClick={() => {
              setIncomingPopup(null);
              setOpen(true);
              setTab("team");
              openInternalChat(
                incomingPopup.channelId,
                incomingPopup.isGroup ? "Chat General del Equipo" : incomingPopup.senderName,
                incomingPopup.senderAvatar,
                incomingPopup.channelStatus,
                incomingPopup.isGroup
              );
            }}
            className="bg-card/95 backdrop-blur-md border-2 border-violet-500 rounded-2xl p-3 shadow-2xl shadow-violet-500/30 text-foreground flex items-start gap-2.5 cursor-pointer hover:border-violet-400 transition-all group"
          >
            <div className="relative shrink-0 mt-0.5">
              {incomingPopup.isGroup ? (
                <div className="h-9 w-9 rounded-xl bg-violet-600 text-white grid place-items-center shadow-md">
                  <Users className="h-4.5 w-4.5" />
                </div>
              ) : (
                <AvatarImg url={incomingPopup.senderAvatar} name={incomingPopup.senderName} size={36} />
              )}
              <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 border-2 border-card" />
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[9px] font-black uppercase tracking-wider bg-violet-600/25 text-violet-300 border border-violet-500/40">
                  {incomingPopup.isGroup ? "👥 MENSAJE GRUPAL" : "💬 MENSAJE DE AGENTE"}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIncomingPopup(null);
                  }}
                  className="text-muted-foreground hover:text-foreground p-1 rounded-lg hover:bg-muted/80 transition-colors"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>

              <p className="text-xs font-bold text-foreground mt-1 truncate">
                {incomingPopup.senderName}
              </p>
              <p className="text-[11px] text-muted-foreground line-clamp-2 mt-0.5">
                {incomingPopup.content}
              </p>

              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-[9px] text-violet-400/90 font-mono">
                  Clic para abrir
                </span>
                <span className="px-2 py-0.5 text-[11px] font-bold rounded-lg bg-violet-600 group-hover:bg-violet-500 text-white shadow-sm transition-all">
                  Ver Chat
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Ventana nativa de Mis Procesos (Garantías donde soy el propietario) */}
      <MisGarantiasModal
        isOpen={showMisGarantiasModal}
        onClose={() => setShowMisGarantiasModal(false)}
        agent={safeAgent}
        canCreate={canCreateGarantias}
        canEdit={canEditGarantias}
      />

      {/* Modal exclusivo para gestión de Labores Manuales de la barra lateral */}
      <ManualTasksManagerModal
        isOpen={showManualTasksManagerModal}
        onClose={() => setShowManualTasksManagerModal(false)}
        categoriesConfig={categoriesConfig}
        onTasksUpdated={(updated) => setDedicatedManualTasks(updated)}
      />
    </div>
  );
}