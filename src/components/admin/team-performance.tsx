"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Edit2,
  Trash2,
  Save,
  X,
  Shield,
  UserCheck,
  Activity,
  UserPlus,
  Key,
  Loader2,
  TrendingUp,
  TrendingDown,
  Clock,
  Star,
  CheckCircle,
  MessageSquare,
  Zap,
  Award,
  Target,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Minus,
  Eye,
  Lock,
} from "lucide-react";
import { Badge } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { GroupPermissionsManager } from "./group-permissions-manager";
import { DataAuditBadge } from "@/components/admin/data-audit-badge";

interface AgentPerformance {
  email: string;
  nombre: string | null;
  apellido: string | null;
  rol: string;
  telefono: string | null;
  last_login: string | null;
  totalAtendidos: number;
  resueltos: number;
  tasaResolucion: number;
  avgSLA: number;
  avgCalificacionCliente: string;
  calificacionesClienteCount: number;
  casosHoy: number;
  casosEstaSemana: number;
  tendencia: "up" | "down" | "stable";
}

interface TeamPerformanceProps {
  agents: AgentPerformance[];
  isSuperadmin: boolean;
  canAddAgent?: boolean;
  globalStats: {
    totalCasos: number;
    totalResueltos: number;
    tasaResolucion: number;
    avgSLA: number;
    avgCalificacionClienteGlobal: string;
    calsCount?: number;
    minCalsGlobal?: number;
    casosHoy: number;
    casosEstaSemana: number;
    cargaPromedio: number;
    pctIA?: number;
    totalIA?: number;
    casosHumanos?: number;
  };
  rolesSummary?: {
    superadmins: number;
    admins: number;
    soporteAvanzado: number;
  };
}

const Modal = ({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) => (
  <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in">
    <div className="bg-card border border-border rounded-2xl p-5 max-w-md w-full shadow-2xl">
      <div className="flex items-center justify-between mb-4 pb-3 border-b border-border/60">
        <h3 className="text-sm font-black">{title}</h3>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg hover:bg-muted transition-colors cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {children}
    </div>
  </div>
);

export function TeamPerformance({
  agents,
  isSuperadmin,
  canAddAgent,
  globalStats,
  rolesSummary,
}: TeamPerformanceProps) {
  const allowAddAgent = canAddAgent ?? isSuperadmin;
  const [editingAgent, setEditingAgent] = useState<AgentPerformance | null>(null);
  const [resettingAgent, setResettingAgent] = useState<AgentPerformance | null>(null);
  const [isInviting, setIsInviting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState<Record<string, any>>({});
  const [roleOptions, setRoleOptions] = useState<Array<{ id: string; name: string }>>([
    { id: "tecnico", name: "Soporte Avanzado" },
    { id: "admin", name: "Admin" },
    { id: "superadmin", name: "Superadmin" },
  ]);

  useEffect(() => {
    if (!isInviting) return;
    let active = true;
    fetch("/api/admin/permission-groups")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !Array.isArray(data?.groups) || data.groups.length === 0) return;
        const mapped = data.groups
          .filter((g: any) => g?.id && g?.name)
          .map((g: any) => ({ id: String(g.id), name: String(g.name) }));
        if (mapped.length > 0) setRoleOptions(mapped);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isInviting]);
  const [expandedAgent, setExpandedAgent] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<"rendimiento" | "permisos" | "roles">("rendimiento");
  const [sortBy, setSortBy] = useState<"resueltos" | "calificacion" | "sla" | "nombre">("resueltos");

  const sortedAgents = [...agents].sort((a, b) => {
    switch (sortBy) {
      case "resueltos":
        return b.resueltos - a.resueltos;
      case "calificacion": {
        const calA = a.avgCalificacionCliente === "N/A" ? 0 : parseFloat(a.avgCalificacionCliente);
        const calB = b.avgCalificacionCliente === "N/A" ? 0 : parseFloat(b.avgCalificacionCliente);
        return calB - calA;
      }
      case "sla":
        return a.avgSLA - b.avgSLA;
      case "nombre":
        return (a.nombre || a.email).localeCompare(b.nombre || b.email);
      default:
        return 0;
    }
  });

  const handleSaveRole = async () => {
    if (!formData.email || !formData.rol) return;
    try {
      const res = await fetch("/api/admin/agentes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: formData.email,
          rol: formData.rol,
          nombre: formData.nombre,
          apellido: formData.apellido,
          telefono: formData.telefono,
        }),
      });
      if (res.ok) {
        window.location.reload();
      } else {
        alert("Error al actualizar usuario");
      }
    } catch {
      alert("Error de conexión");
    }
    setEditingAgent(null);
  };

  const handleDelete = async (email: string) => {
    if (!confirm("¿Estás seguro de eliminar este agente? Esta acción no se puede deshacer.")) return;
    try {
      const res = await fetch(`/api/admin/agentes?email=${email}`, { method: "DELETE" });
      if (res.ok) {
        window.location.reload();
      } else {
        alert("Error al eliminar agente");
      }
    } catch {
      alert("Error de conexión");
    }
  };

  const handleInvite = async () => {
    if (!formData.email || !formData.password || !formData.nombre) {
      alert("Email, contraseña y nombre son obligatorios");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/admin/agentes/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });
      if (res.ok) {
        window.location.reload();
      } else {
        const d = await res.json();
        alert("Error: " + d.error);
      }
    } catch {
      alert("Error de conexión");
    }
    setLoading(false);
  };

  const handleResetPassword = async () => {
    if (!resettingAgent || !formData.password) return;
    setLoading(true);
    try {
      const res = await fetch("/api/admin/agentes/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: resettingAgent.email, newPassword: formData.password }),
      });
      if (res.ok) {
        alert("Contraseña actualizada");
        setResettingAgent(null);
      } else {
        const d = await res.json();
        alert("Error: " + d.error);
      }
    } catch {
      alert("Error de conexión");
    }
    setLoading(false);
  };

  const getPerformanceColor = (tasa: number) => {
    if (tasa >= 80) return "text-emerald-600 dark:text-emerald-400";
    if (tasa >= 60) return "text-amber-600 dark:text-amber-400";
    return "text-rose-600 dark:text-rose-400";
  };

  const getPerformanceBar = (tasa: number) => {
    if (tasa >= 80) return "bg-emerald-500";
    if (tasa >= 60) return "bg-amber-500";
    return "bg-rose-500";
  };

  const getTrendIcon = (trend: "up" | "down" | "stable") => {
    switch (trend) {
      case "up":
        return <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />;
      case "down":
        return <TrendingDown className="h-3.5 w-3.5 text-rose-500" />;
      default:
        return <Minus className="h-3.5 w-3.5 text-muted-foreground" />;
    }
  };

  const formatSLA = (mins: number) => {
    if (mins === 0) return "—";
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  };

  const roleCounts = rolesSummary ?? {
    superadmins: agents.filter((a) => a.rol === "superadmin").length,
    admins: agents.filter((a) => a.rol === "admin").length,
    soporteAvanzado: agents.filter((a) => a.rol === "tecnico").length,
  };

  return (
    <div className="space-y-4">
      {/* ── KPIs GLOBALES COMPACTOS ────────────────────────────────────── */}
      <div className="grid gap-2.5 grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Resolución
              </span>
              <DataAuditBadge
                label="Resolución"
                totalEsperado={globalStats.totalCasos}
                totalCalculado={globalStats.totalResueltos}
                detalle="Casos resueltos vs total."
                size="xs"
              />
            </div>
            <p className="text-xl font-black tracking-tight text-brand-600 dark:text-brand-400 tabular-nums mt-0.5">
              {globalStats.tasaResolucion}%
            </p>
            <p className="text-[11px] text-muted-foreground truncate">
              {globalStats.totalResueltos}/{globalStats.totalCasos} · {globalStats.pctIA ?? 0}% IA
            </p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-brand-500/12 text-brand-600 dark:text-brand-400 grid place-items-center shrink-0">
            <Target className="h-4 w-4" />
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Tiempo SLA
            </span>
            <p className="text-xl font-black tracking-tight text-sky-600 dark:text-sky-400 tabular-nums mt-0.5">
              {formatSLA(globalStats.avgSLA)}
            </p>
            <p className="text-[11px] text-muted-foreground truncate">Promedio IA + humanos</p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-sky-500/12 text-sky-600 dark:text-sky-400 grid place-items-center shrink-0">
            <Clock className="h-4 w-4" />
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Calif. Cliente
            </span>
            <p className="text-xl font-black tracking-tight text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
              {globalStats.avgCalificacionClienteGlobal !== "N/A"
                ? `${globalStats.avgCalificacionClienteGlobal}/5`
                : "—"}
            </p>
            <p className="text-[11px] text-muted-foreground truncate">
              {globalStats.avgCalificacionClienteGlobal !== "N/A"
                ? "Promedio global"
                : `Muestra ${globalStats.calsCount ?? 0}/${globalStats.minCalsGlobal ?? 20}`}
            </p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400 grid place-items-center shrink-0">
            <Star className="h-4 w-4" />
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Volumen Hoy
            </span>
            <p className="text-xl font-black tracking-tight text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
              {globalStats.casosHoy}
            </p>
            <p className="text-[11px] text-muted-foreground truncate">
              {globalStats.casosEstaSemana} semana · {globalStats.casosHumanos ?? 0} humanos
            </p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 grid place-items-center shrink-0">
            <Zap className="h-4 w-4" />
          </div>
        </div>
      </div>

      {/* ── WORKSPACE CON PESTAÑAS COMPACTAS ───────────────────────────── */}
      <div className="rounded-2xl border border-border/60 bg-card shadow-xs overflow-hidden">
        {/* Toolbar de navegación y ordenamiento */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 border-b border-border/60 bg-muted/20">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div
              role="tablist"
              className="inline-flex items-center gap-1 p-1 rounded-xl border border-border/60 bg-background/80"
            >
              {[
                { id: "rendimiento" as const, label: `Rendimiento (${agents.length})`, icon: BarChart3 },
                { id: "permisos" as const, label: "Permisos & Grupos", icon: Shield },
                { id: "roles" as const, label: "Roles", icon: Lock },
              ].map((t) => {
                const Icon = t.icon;
                const active = activeView === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveView(t.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
                      active
                        ? "bg-card text-foreground border border-border/70 shadow-xs"
                        : "text-muted-foreground hover:text-foreground border border-transparent"
                    )}
                  >
                    <Icon className={cn("h-3.5 w-3.5", active ? "text-brand-600 dark:text-brand-400" : "")} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="hidden lg:block">
              <DataAuditBadge
                label="Casos Asignados"
                totalEsperado={globalStats.casosHumanos ?? 0}
                totalCalculado={agents.reduce((acc, a) => acc + a.totalAtendidos, 0)}
                detalle="Comprobación matemática: Suma de casos asignados en la tabla de técnicos."
                size="xs"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 ml-auto flex-wrap">
            {activeView === "rendimiento" && (
              <div className="inline-flex items-center bg-background/80 rounded-lg p-0.5 border border-border/60">
                {(
                  [
                    { key: "resueltos", label: "Resueltos" },
                    { key: "calificacion", label: "Calif." },
                    { key: "sla", label: "SLA" },
                    { key: "nombre", label: "Nombre" },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setSortBy(s.key)}
                    className={`px-2 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                      sortBy === s.key
                        ? "bg-brand-600 text-white shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}

            {allowAddAgent && (
              <button
                type="button"
                onClick={() => {
                  setIsInviting(true);
                  setFormData({ rol: "tecnico" });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-brand-600 hover:bg-brand-500 text-white rounded-xl text-xs font-bold shadow-xs transition-colors cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" /> Agregar Agente
              </button>
            )}
          </div>
        </div>

        {activeView === "permisos" && <GroupPermissionsManager isSuperadmin={isSuperadmin} />}

        {activeView === "roles" && (
          <div className="p-4 sm:p-5 space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                {
                  role: "Superadmin",
                  count: roleCounts.superadmins,
                  icon: Lock,
                  color: "text-rose-600 dark:text-rose-400",
                  bg: "bg-rose-500/12",
                  border: "border-rose-500/25",
                  desc: "Control total de la plataforma, configuración global, IA, auditoría y gestión de usuarios.",
                },
                {
                  role: "Admin",
                  count: roleCounts.admins,
                  icon: UserCheck,
                  color: "text-amber-600 dark:text-amber-400",
                  bg: "bg-amber-500/12",
                  border: "border-amber-500/25",
                  desc: "Supervisión operativa del equipo, control de horarios, inventario y manuales.",
                },
                {
                  role: "Soporte Avanzado",
                  count: roleCounts.soporteAvanzado,
                  icon: Activity,
                  color: "text-emerald-600 dark:text-emerald-400",
                  bg: "bg-emerald-500/12",
                  border: "border-emerald-500/25",
                  desc: "Técnicos de atención al cliente, bandeja de casos y resolución de escalamientos.",
                },
              ].map((r) => (
                <div
                  key={r.role}
                  className={`rounded-xl border ${r.border} bg-muted/15 p-4 flex items-start gap-3`}
                >
                  <div className={`h-9 w-9 rounded-lg ${r.bg} ${r.color} grid place-items-center shrink-0`}>
                    <r.icon className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className={`font-black text-xs ${r.color}`}>{r.role}</p>
                      <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-card border border-border/60 text-foreground">
                        {r.count}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">{r.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeView === "rendimiento" && (
          <>
            {/* Encabezados de tabla compacta */}
            <div className="hidden md:flex items-center px-4 py-2 border-b border-border/60 bg-muted/15 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              <div className="w-8 shrink-0 text-center">#</div>
              <div className="flex-1 min-w-0 ml-2.5">Colaborador</div>
              <div className="w-16 text-center">Casos</div>
              <div className="w-16 text-center">Resueltos</div>
              <div className="w-24 text-center">Efectividad</div>
              <div className="w-20 text-center">SLA</div>
              <div className="w-16 text-center">Calif.</div>
              <div className="w-10 text-center">Tend.</div>
              <div className="w-32 shrink-0 text-right">Acciones</div>
            </div>

            {/* Filas compactas de colaboradores */}
            <div className="divide-y divide-border/50">
              {sortedAgents.map((agent, index) => {
                const fullName = [agent.nombre, agent.apellido].filter(Boolean).join(" ") || agent.email || "Agente";
                const initials =
                  fullName
                    .split(" ")
                    .filter(Boolean)
                    .map((n) => n[0])
                    .join("")
                    .substring(0, 2)
                    .toUpperCase() || "AG";
                const isExpanded = expandedAgent === agent.email;
                const isTop = index === 0 && agents.length > 1;
                const isTargetSuperadmin = agent.rol === "superadmin";
                const canEditThisAgent = isSuperadmin || !isTargetSuperadmin;

                return (
                  <div
                    key={agent.email}
                    className={`transition-colors ${isExpanded ? "bg-muted/20" : "hover:bg-muted/10"}`}
                  >
                    <div className="flex items-center px-4 py-2.5 gap-2">
                      {/* Rank */}
                      <div className="hidden sm:flex items-center justify-center w-8 shrink-0">
                        {isTop ? (
                          <div className="h-6 w-6 rounded-full bg-gradient-to-br from-amber-400 to-amber-600 grid place-items-center shadow-xs">
                            <Award className="h-3.5 w-3.5 text-white" />
                          </div>
                        ) : (
                          <span className="text-xs font-black text-muted-foreground/60 tabular-nums">
                            #{index + 1}
                          </span>
                        )}
                      </div>

                      {/* Avatar + Identidad */}
                      <div className="flex items-center gap-2.5 flex-1 min-w-0">
                        <div className="relative shrink-0">
                          <div className="h-9 w-9 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white grid place-items-center text-xs font-black">
                            {initials}
                          </div>
                          {agent.tendencia === "up" && (
                            <span className="absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full bg-emerald-500 grid place-items-center ring-2 ring-card">
                              <TrendingUp className="h-2 w-2 text-white" />
                            </span>
                          )}
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="font-bold text-xs sm:text-sm text-foreground truncate">{fullName}</p>
                            {isTop && (
                              <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                                MVP
                              </span>
                            )}
                            <Badge
                              variant={
                                agent.rol === "superadmin"
                                  ? "danger"
                                  : agent.rol === "admin"
                                    ? "warning"
                                    : "default"
                              }
                              className="text-[9px] py-0 px-1.5 capitalize"
                            >
                              {agent.rol === "tecnico" ? "Soporte" : agent.rol}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-muted-foreground truncate">
                            <span className="truncate">{agent.email}</span>
                            {agent.last_login && (
                              <span className="hidden lg:inline shrink-0 opacity-80">
                                · Acceso {new Date(agent.last_login).toLocaleDateString("es-CR", { day: "numeric", month: "short" })}
                              </span>
                            )}
                          </div>
                          {/* Resumen móvil compacto */}
                          <div className="flex md:hidden items-center gap-2 mt-1 text-[10px] font-mono text-muted-foreground">
                            <span className="font-bold text-foreground">{agent.totalAtendidos} casos</span>
                            <span>·</span>
                            <span className={`font-bold ${getPerformanceColor(agent.tasaResolucion)}`}>
                              {agent.tasaResolucion}%
                            </span>
                            <span>·</span>
                            <span className="text-sky-600 dark:text-sky-400 font-bold">{formatSLA(agent.avgSLA)}</span>
                          </div>
                        </div>
                      </div>

                      {/* Columnas numéricas en desktop */}
                      <div className="hidden md:flex items-center shrink-0">
                        <div className="w-16 text-center">
                          <span className="text-sm font-black text-foreground tabular-nums">
                            {agent.totalAtendidos}
                          </span>
                        </div>
                        <div className="w-16 text-center">
                          <span className="text-sm font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {agent.resueltos}
                          </span>
                        </div>
                        <div className="w-24 px-2">
                          <div className="flex items-center justify-between text-[11px] font-black tabular-nums mb-1">
                            <span className={getPerformanceColor(agent.tasaResolucion)}>
                              {agent.tasaResolucion}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${getPerformanceBar(agent.tasaResolucion)}`}
                              style={{ width: `${agent.tasaResolucion}%` }}
                            />
                          </div>
                        </div>
                        <div className="w-20 flex items-center justify-center gap-1">
                          <span className="text-xs font-bold text-sky-600 dark:text-sky-400 tabular-nums font-mono">
                            {formatSLA(agent.avgSLA)}
                          </span>
                        </div>
                        <div className="w-16 flex items-center justify-center gap-0.5">
                          {agent.avgCalificacionCliente !== "N/A" && (
                            <Star className="h-3 w-3 text-amber-500 fill-amber-500 shrink-0" />
                          )}
                          <span className="text-xs font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                            {agent.avgCalificacionCliente !== "N/A" ? agent.avgCalificacionCliente : "—"}
                          </span>
                        </div>
                        <div className="w-10 flex items-center justify-center">
                          {getTrendIcon(agent.tendencia)}
                        </div>
                      </div>

                      {/* Acciones */}
                      <div className="w-auto md:w-32 flex items-center justify-end gap-0.5 shrink-0">
                        <Link
                          href={`/admin/equipo/perfil?email=${encodeURIComponent(agent.email)}`}
                          className="p-1.5 rounded-lg hover:bg-violet-500/10 transition-colors text-muted-foreground hover:text-violet-600 dark:hover:text-violet-400"
                          title="Ver perfil del agente"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Link>
                        {canEditThisAgent && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAgent(agent);
                                setFormData(agent);
                              }}
                              className="p-1.5 rounded-lg hover:bg-muted transition-colors text-muted-foreground hover:text-foreground cursor-pointer"
                              title="Editar usuario y rol"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResettingAgent(agent);
                                setFormData({ password: "" });
                              }}
                              className="p-1.5 rounded-lg hover:bg-muted transition-colors text-muted-foreground hover:text-amber-600 cursor-pointer"
                              title="Resetear contraseña"
                            >
                              <Key className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(agent.email)}
                              className="p-1.5 rounded-lg hover:bg-rose-500/10 transition-colors text-muted-foreground hover:text-rose-600 cursor-pointer"
                              title="Eliminar agente"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setExpandedAgent(isExpanded ? null : agent.email)}
                          className="p-1.5 rounded-lg hover:bg-muted transition-colors text-muted-foreground hover:text-foreground cursor-pointer"
                          title="Ver detalle rápido"
                        >
                          {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>

                    {/* Detalle expandible compacto */}
                    {isExpanded && (
                      <div className="px-4 pb-3.5 pt-1 animate-fade-in">
                        <div className="sm:ml-10 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                          <div className="rounded-xl border border-border/60 bg-background/70 p-3">
                            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-muted-foreground mb-1">
                              <CheckCircle className="h-3 w-3 text-emerald-500" /> Resolución
                            </div>
                            <p className="text-lg font-black text-emerald-600 dark:text-emerald-400">
                              {agent.resueltos}
                              <span className="text-xs text-muted-foreground font-medium">/{agent.totalAtendidos}</span>
                            </p>
                            <p className="text-[10px] text-muted-foreground">{agent.tasaResolucion}% efectividad</p>
                          </div>

                          <div className="rounded-xl border border-border/60 bg-background/70 p-3">
                            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-muted-foreground mb-1">
                              <Clock className="h-3 w-3 text-sky-500" /> Handle Time
                            </div>
                            <p className="text-lg font-black text-sky-600 dark:text-sky-400">{formatSLA(agent.avgSLA)}</p>
                            <p className="text-[10px] text-muted-foreground">
                              {agent.avgSLA === 0
                                ? "Sin datos de SLA"
                                : agent.avgSLA < 30
                                  ? "Excelente velocidad"
                                  : agent.avgSLA < 60
                                    ? "Dentro de rango"
                                    : "Por optimizar"}
                            </p>
                          </div>

                          <div className="rounded-xl border border-border/60 bg-background/70 p-3">
                            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-muted-foreground mb-1">
                              <Star className="h-3 w-3 text-amber-500" /> Calif. Cliente
                            </div>
                            <p className="text-lg font-black text-amber-600 dark:text-amber-400">
                              {agent.avgCalificacionCliente !== "N/A" ? `${agent.avgCalificacionCliente}/5` : "—"}
                            </p>
                            <p className="text-[10px] text-muted-foreground">
                              {agent.calificacionesClienteCount} evaluaciones
                            </p>
                          </div>

                          <div className="rounded-xl border border-border/60 bg-background/70 p-3">
                            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-muted-foreground mb-1">
                              <MessageSquare className="h-3 w-3 text-violet-500" /> Actividad
                            </div>
                            <p className="text-lg font-black text-violet-600 dark:text-violet-400">
                              {agent.casosHoy} <span className="text-xs font-medium text-muted-foreground">hoy</span>
                            </p>
                            <p className="text-[10px] text-muted-foreground">{agent.casosEstaSemana} esta semana</p>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {sortedAgents.length === 0 && (
                <div className="py-12 text-center">
                  <Activity className="h-7 w-7 text-muted-foreground/30 mx-auto mb-2" />
                  <p className="text-xs text-muted-foreground">No hay agentes registrados</p>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* ── MODALS ──────────────────────────────────────────── */}
      {isInviting && (
        <Modal title="Agregar Nuevo Agente" onClose={() => setIsInviting(false)}>
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">
                  Nombre
                </label>
                <input
                  type="text"
                  placeholder="Nombre"
                  value={formData.nombre || ""}
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  onChange={(e) => setFormData({ ...formData, nombre: e.target.value })}
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">
                  Apellido
                </label>
                <input
                  type="text"
                  placeholder="Apellido"
                  value={formData.apellido || ""}
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                  onChange={(e) => setFormData({ ...formData, apellido: e.target.value })}
                />
              </div>
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">
                Email
              </label>
              <input
                type="email"
                placeholder="correo@ejemplo.com"
                value={formData.email || ""}
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">
                Contraseña Inicial
              </label>
              <input
                type="password"
                placeholder="Mín. 6 caracteres"
                value={formData.password || ""}
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs focus:outline-none focus:ring-2 focus:ring-brand-500/30"
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">
                Rol
              </label>
              <select
                value={formData.rol || "tecnico"}
                onChange={(e) => setFormData({ ...formData, rol: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs focus:outline-none focus:ring-2 focus:ring-brand-500/30"
              >
                {roleOptions
                  .filter((opt) => isSuperadmin || opt.id !== "superadmin")
                  .map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.name}
                    </option>
                  ))}
              </select>
            </div>
            <button
              type="button"
              onClick={handleInvite}
              disabled={loading}
              className="w-full py-2.5 bg-brand-600 text-white rounded-xl font-bold text-xs hover:bg-brand-700 flex justify-center items-center gap-2 transition-all cursor-pointer mt-2"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
              Crear Agente
            </button>
          </div>
        </Modal>
      )}

      {resettingAgent && (
        <Modal title="Resetear Contraseña" onClose={() => setResettingAgent(null)}>
          <div className="space-y-3">
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20">
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Nueva contraseña para: <strong>{resettingAgent.email}</strong>
              </p>
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">
                Nueva Contraseña
              </label>
              <input
                type="password"
                placeholder="Mín. 6 caracteres"
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
              />
            </div>
            <button
              type="button"
              onClick={handleResetPassword}
              disabled={loading}
              className="w-full py-2.5 bg-amber-600 text-white rounded-xl font-bold text-xs hover:bg-amber-700 flex justify-center items-center gap-2 transition-all cursor-pointer"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Key className="h-4 w-4" />}
              Actualizar Contraseña
            </button>
          </div>
        </Modal>
      )}

      {editingAgent && (
        <Modal title="Editar Usuario" onClose={() => setEditingAgent(null)}>
          <div className="space-y-3">
            <div className="p-2.5 rounded-xl bg-muted/40 border border-border">
              <p className="text-xs text-muted-foreground">
                Correo: <strong className="text-foreground">{editingAgent.email}</strong>
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">
                  Nombre
                </label>
                <input
                  type="text"
                  value={formData.nombre || ""}
                  onChange={(e) => setFormData({ ...formData, nombre: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">
                  Apellido
                </label>
                <input
                  type="text"
                  value={formData.apellido || ""}
                  onChange={(e) => setFormData({ ...formData, apellido: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs"
                />
              </div>
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">
                Teléfono
              </label>
              <input
                type="text"
                value={formData.telefono || ""}
                onChange={(e) => setFormData({ ...formData, telefono: e.target.value })}
                placeholder="Ej. +506 8888-8888"
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1 block">
                Rol en el Sistema
              </label>
              <select
                value={formData.rol || ""}
                onChange={(e) => setFormData({ ...formData, rol: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs"
              >
                <option value="tecnico">Soporte Avanzado</option>
                <option value="admin">Admin</option>
                {isSuperadmin && <option value="superadmin">Superadmin</option>}
              </select>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={handleSaveRole}
                className="flex-1 py-2.5 bg-brand-600 text-white rounded-xl font-bold text-xs hover:bg-brand-700 flex justify-center items-center gap-2 transition-all cursor-pointer"
              >
                <Save className="h-4 w-4" /> Guardar Cambios
              </button>
              <button
                type="button"
                onClick={() => setEditingAgent(null)}
                className="px-4 py-2.5 rounded-xl border border-border text-xs font-bold hover:bg-muted transition-all cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
