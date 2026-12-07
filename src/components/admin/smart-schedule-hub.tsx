"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Clock,
  Users,
  Calendar,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ArrowLeft,
  ArrowRight,
  Sliders,
  ShieldCheck,
  TrendingUp,
  Search,
  Timer,
  Check,
  Building2,
  Moon,
} from "lucide-react";
import { toast } from "sonner";
import { AgentWorkManagement } from "@/components/admin/agent-work-management";
import { AgentScheduleCard } from "@/components/admin/agent-schedule-card";
import { CompanySchedulePanel } from "@/components/admin/company-schedule-panel";
import type { ScheduleTeamAgentItem } from "@/app/api/schedule/overview/route";
import type { PeriodCalendarStatus } from "@/lib/schedule-engine";

type HubTab = "radar" | "asistencia" | "turnos" | "global";

interface OverviewResponse {
  success: boolean;
  days: number;
  startDate: string;
  endDate: string;
  todayCR: string;
  hrIntegrationEnabled?: boolean;
  generatedAt: string;
  monthCalendar?: PeriodCalendarStatus;
  globalSchedule: {
    scheduleStart: string;
    scheduleEnd: string;
    scheduleEnabled: boolean;
    workDays: number[];
    targetDailyHours: number;
    toleranceMinutes: number;
    todayHoliday: { name: string; date: string } | null;
    nextHoliday: { name: string; date: string } | null;
  };
  teamKpis: {
    totalCollaborators: number;
    activeNowCount: number;
    onTimeTodayCount: number;
    compensatedTodayCount: number;
    pendingLateTodayCount: number;
    shiftChangedTodayCount: number;
    absentTodayCount: number;
    teamPunctualityRate: number;
    teamDailyGoalComplianceRate: number;
    totalPendingOvertimeMin: number;
    totalRedHoursMin?: number;
    redHoursAgentsTodayCount?: number;
  };
  agents: ScheduleTeamAgentItem[];
  smartFeed: Array<{
    agentEmail: string;
    agentName: string;
    severity: "info" | "warning" | "critical";
    kind: string;
    title: string;
    detail: string;
    suggestion: ScheduleTeamAgentItem["insights"]["shiftSuggestion"];
  }>;
}

function fmtMin(min: number): string {
  const abs = Math.abs(Math.round(min));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h === 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function fmt12(hhmm: string | null | undefined): string {
  if (!hhmm || !hhmm.includes(":")) return "—";
  const [hStr, mStr] = hhmm.split(":");
  const h = parseInt(hStr, 10);
  if (!Number.isFinite(h)) return hhmm;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, "0")}:${mStr.slice(0, 2)} ${suffix}`;
}

export function SmartScheduleHub({
  canEditGlobal = true,
  initialTab = "radar",
  initialAgent = "",
}: {
  canEditGlobal?: boolean;
  initialTab?: HubTab;
  initialAgent?: string;
}) {
  const [activeTab, setActiveTab] = useState<HubTab>(initialTab);
  const [daysWindow, setDaysWindow] = useState<7 | 15 | 30>(7);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedAgentEmail, setSelectedAgentEmail] = useState<string>(initialAgent);
  const [applyingEmail, setApplyingEmail] = useState<string | null>(null);

  const loadOverview = useCallback(
    async (force = false) => {
      try {
        if (!data) setLoading(true);
        setRefreshing(true);
        const params = new URLSearchParams({ days: String(daysWindow) });
        if (force) params.set("force", "true");
        const res = await fetch(`/api/schedule/overview?${params.toString()}`);
        const json = await res.json();
        if (json?.success) {
          setData(json);
          if (!selectedAgentEmail && Array.isArray(json.agents) && json.agents.length > 0) {
            setSelectedAgentEmail(json.agents[0].email);
          }
        } else {
          toast.error(json?.error || "No se pudo cargar el resumen de horarios");
        }
      } catch (e: any) {
        toast.error(e.message || "Error consultando el motor de horarios");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [daysWindow] // intentionally omit selectedAgentEmail / data so changing agent doesn't refetch Supabase
  );

  useEffect(() => {
    loadOverview(false);
  }, [loadOverview]);

  const agents = data?.agents || [];

  const filteredAgents = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return agents;
    return agents.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        a.role.toLowerCase().includes(q)
    );
  }, [agents, searchTerm]);

  const selectedAgent = useMemo(() => {
    if (!agents.length) return null;
    return (
      agents.find((a) => a.email.toLowerCase() === selectedAgentEmail.toLowerCase()) || agents[0]
    );
  }, [agents, selectedAgentEmail]);

  const handleApplySuggestedShift = async (agent: ScheduleTeamAgentItem) => {
    const sug = agent.insights.shiftSuggestion;
    if (!sug) return;
    try {
      setApplyingEmail(agent.email);
      const res = await fetch("/api/schedule/overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "apply_suggested_shift",
          agentEmail: agent.email,
          scheduleStart: sug.detectedStart,
          scheduleEnd: sug.detectedEnd,
          targetDailyHours: sug.targetDailyHours,
          workDays: agent.schedule.workDays,
        }),
      });
      const json = await res.json();
      if (json?.success) {
        toast.success(
          `Turno de ${agent.name} actualizado a ${fmt12(sug.detectedStart)} – ${fmt12(sug.detectedEnd)}`
        );
        await loadOverview(true);
      } else {
        toast.error(json?.error || "No se pudo actualizar el turno");
      }
    } catch (e: any) {
      toast.error(e.message || "Error aplicando turno");
    } finally {
      setApplyingEmail(null);
    }
  };

  const openAgentSection = (email: string, tab: "asistencia" | "turnos") => {
    setSelectedAgentEmail(email);
    setActiveTab(tab);
  };

  const kpis = data?.teamKpis;

  return (
    <div className="p-3 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full space-y-5 sm:space-y-6">
      <div>
        <Link
          href="/admin/equipo"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Volver a Equipo
        </Link>
      </div>

      {/* Encabezado Unificado */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-border/60 pb-5">
        <div className="flex items-start gap-3.5">
          <div className="h-11 w-11 rounded-2xl bg-brand-500/15 border border-brand-500/30 text-brand-400 grid place-items-center shrink-0">
            <Clock className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl font-black tracking-tight text-foreground">
                Control de Horario y Jornada
              </h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25">
                <Sparkles className="h-3 w-3" /> Motor Único Inteligente
              </span>
              {data?.hrIntegrationEnabled && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-teal-500/12 text-teal-700 dark:text-teal-300 border border-teal-500/25">
                  <CheckCircle2 className="h-3 w-3" /> Acción de Personal HR
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
              Detecta cambios de entrada, compensa tardías con ahorro en almuerzo o extensión de salida y calcula el cumplimiento de horas diarias apoyado en el Activity Tracker.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {data?.globalSchedule.todayHoliday && (
            <div className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5" />
              Feriado hoy: {data.globalSchedule.todayHoliday.name}
            </div>
          )}

          <div className="flex items-center rounded-xl border border-border bg-card p-1">
            {([7, 15, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDaysWindow(d)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  daysWindow === d
                    ? "bg-brand-600 text-white"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {d} días
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => loadOverview(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border bg-card hover:bg-muted/60 text-xs font-bold text-foreground transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Actualizar
          </button>
        </div>
      </div>

      {/* Barra de Navegación Arquitectónica de Pestañas */}
      <div className="border-b border-border/80 flex items-center gap-6 overflow-x-auto scrollbar-none">
        <button
          type="button"
          onClick={() => setActiveTab("radar")}
          className={`relative py-3 text-xs font-bold whitespace-nowrap inline-flex items-center gap-2 transition-colors cursor-pointer focus:outline-none ${
            activeTab === "radar" ? "text-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <TrendingUp className={`h-3.5 w-3.5 ${activeTab === "radar" ? "text-brand-600 dark:text-brand-400" : ""}`} />
          <span>Radar del Equipo ({kpis?.totalCollaborators || agents.length})</span>
          {activeTab === "radar" && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand-600 dark:bg-brand-400" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("asistencia")}
          className={`relative py-3 text-xs font-bold whitespace-nowrap inline-flex items-center gap-2 transition-colors cursor-pointer focus:outline-none ${
            activeTab === "asistencia" ? "text-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <ShieldCheck className={`h-3.5 w-3.5 ${activeTab === "asistencia" ? "text-brand-600 dark:text-brand-400" : ""}`} />
          <span>Asistencia, Compensación y Horas Extras</span>
          {activeTab === "asistencia" && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand-600 dark:bg-brand-400" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("turnos")}
          className={`relative py-3 text-xs font-bold whitespace-nowrap inline-flex items-center gap-2 transition-colors cursor-pointer focus:outline-none ${
            activeTab === "turnos" ? "text-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Sliders className={`h-3.5 w-3.5 ${activeTab === "turnos" ? "text-brand-600 dark:text-brand-400" : ""}`} />
          <span>Turnos por Técnico</span>
          {activeTab === "turnos" && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand-600 dark:bg-brand-400" />
          )}
        </button>

        {canEditGlobal && (
          <button
            type="button"
            onClick={() => setActiveTab("global")}
            className={`relative py-3 text-xs font-bold whitespace-nowrap inline-flex items-center gap-2 transition-colors cursor-pointer focus:outline-none ${
              activeTab === "global" ? "text-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Building2 className={`h-3.5 w-3.5 ${activeTab === "global" ? "text-brand-600 dark:text-brand-400" : ""}`} />
            <span>Horario Global y Feriados CR</span>
            {activeTab === "global" && (
              <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand-600 dark:bg-brand-400" />
            )}
          </button>
        )}
      </div>

      {/* ── PESTAÑA 1: RADAR DEL EQUIPO EN VIVO E INTELIGENTE ── */}
      {activeTab === "radar" && (
        <div className="space-y-6">
          {/* Indicador Mensual de Días Hábiles Faltantes y Feriados */}
          {data?.monthCalendar && (
            <div className="rounded-2xl border border-border bg-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 flex-wrap">
                <Calendar className="h-4 w-4 text-brand-400 shrink-0" />
                <span className="text-xs font-black text-foreground">
                  {data.monthCalendar.monthLabel}:{" "}
                  {data.monthCalendar.remainingWorkDaysInMonth === 1
                    ? "Falta 1 día laboral por completar"
                    : `Faltan ${data.monthCalendar.remainingWorkDaysInMonth} días laborales por completar`}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  ({data.monthCalendar.elapsedWorkDaysInMonth} de {data.monthCalendar.totalWorkDaysInMonth} hábiles transcurridos ·{" "}
                  {data.monthCalendar.remainingRestDaysInMonth} libres)
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {data.monthCalendar.remainingHolidaysInMonth.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-bold">
                    {data.monthCalendar.remainingHolidaysInMonth.map((h) => `${h.dateFormatted}: ${h.name}`).join(" · ")}
                    {" "}(descontado{data.monthCalendar.remainingHolidaysInMonth.length > 1 ? "s" : ""})
                  </span>
                )}
                {data.monthCalendar.nextHoliday && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-sky-500/10 border border-sky-500/25 text-sky-400 text-[11px] font-bold">
                    {data.monthCalendar.nextHoliday.daysUntil === 0
                      ? `Hoy feriado: ${data.monthCalendar.nextHoliday.name}`
                      : `Próximo feriado en ${data.monthCalendar.nextHoliday.daysUntil} días · ${data.monthCalendar.nextHoliday.name} (${data.monthCalendar.nextHoliday.dateFormatted})`}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* 4 KPIs de Jornada */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-border bg-card p-5 space-y-1.5">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                Jornada Hoy
              </span>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {kpis ? kpis.onTimeTodayCount : "—"}
                </span>
                <span className="text-xs font-semibold text-muted-foreground">
                  de {kpis?.totalCollaborators || 0} al día
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {kpis?.activeNowCount || 0} activos en este momento · {kpis?.compensatedTodayCount || 0} tardías repuestas
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-card p-5 space-y-1.5">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                Cambios de Horario Hoy
              </span>
              <div className="flex items-baseline gap-2">
                <span
                  className={`text-3xl font-black tabular-nums ${
                    (kpis?.shiftChangedTodayCount || 0) > 0 ? "text-sky-600 dark:text-sky-400" : "text-foreground"
                  }`}
                >
                  {kpis ? kpis.shiftChangedTodayCount : "—"}
                </span>
                <span className="text-xs font-semibold text-muted-foreground">detectados</span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Diferencia mayor a 20m respecto al turno asignado
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-card p-5 space-y-1.5">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                Cumplimiento de Horas ({daysWindow}d)
              </span>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-black text-foreground tabular-nums">
                  {kpis ? `${kpis.teamDailyGoalComplianceRate}%` : "—"}
                </span>
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  {kpis ? `${kpis.teamPunctualityRate}% punt.` : ""}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Meta diaria efectiva (incluyendo reposiciones)
              </p>
            </div>

            <div className="rounded-2xl border border-border bg-card p-5 space-y-1.5">
              <span className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                Incidencias y Extras Pendientes
              </span>
              <div className="flex items-baseline gap-2">
                <span
                  className={`text-3xl font-black tabular-nums ${
                    (kpis?.pendingLateTodayCount || 0) > 0 ? "text-amber-600 dark:text-amber-400" : "text-foreground"
                  }`}
                >
                  {kpis ? kpis.pendingLateTodayCount : "—"}
                </span>
                <span className="text-xs font-semibold text-muted-foreground">
                  tardías por reponer hoy
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {kpis && kpis.totalPendingOvertimeMin > 0
                  ? `${fmtMin(kpis.totalPendingOvertimeMin)} fuera de turno por revisar`
                  : "Sin extras pendientes de revisión"}
              </p>
              {(kpis?.totalRedHoursMin || 0) >= 5 && (
                <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1 pt-0.5">
                  <Moon className="h-3 w-3 shrink-0" />
                  <span>
                    {fmtMin(kpis?.totalRedHoursMin || 0)} horas rojas (2×)
                    {(kpis?.redHoursAgentsTodayCount || 0) > 0
                      ? ` · ${kpis?.redHoursAgentsTodayCount} hoy`
                      : ""}
                  </span>
                </p>
              )}
            </div>
          </div>

          {/* Hallazgos Inteligentes del Motor (Cambios de turno detectados y compensaciones) */}
          {data?.smartFeed && data.smartFeed.length > 0 && (
            <section className="rounded-2xl border border-sky-500/30 bg-sky-500/5 p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-sky-400" />
                  <h2 className="text-sm font-black text-foreground">
                    Detecciones Inteligentes de Horario y Compensaciones
                  </h2>
                </div>
                <span className="text-[11px] text-muted-foreground font-medium">
                  Cálculo local en memoria · sin consumo extra de cuota
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data.smartFeed.slice(0, 6).map((item, idx) => {
                  const agentObj = agents.find((a) => a.email === item.agentEmail);
                  const borderColor =
                    item.severity === "critical"
                      ? "border-rose-500/40 bg-rose-500/10"
                      : item.severity === "warning"
                      ? "border-amber-500/35 bg-amber-500/10"
                      : "border-sky-500/30 bg-card";
                  return (
                    <div
                      key={`${item.agentEmail}-${idx}`}
                      className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 ${borderColor}`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-foreground">
                            {item.agentName}
                          </span>
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-md ${
                              item.kind === "red_hours"
                                ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30"
                                : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {item.kind === "red_hours"
                              ? "Hora Roja · 2×"
                              : item.kind === "shift_change"
                              ? "Cambio de horario"
                              : item.kind === "compensated_late"
                              ? "Repuesto"
                              : item.kind === "uncompensated_late"
                              ? "Por reponer"
                              : item.kind === "goal_completed"
                              ? "Meta cumplida"
                              : "Atención"}
                          </span>
                        </div>
                        <p className="text-xs font-bold text-foreground/95">{item.title}</p>
                        <p className="text-[11px] text-muted-foreground leading-relaxed">
                          {item.detail}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap pt-1">
                        {item.suggestion && agentObj && (
                          <button
                            type="button"
                            disabled={applyingEmail === item.agentEmail}
                            onClick={() => handleApplySuggestedShift(agentObj)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" />
                            {applyingEmail === item.agentEmail
                              ? "Aplicando..."
                              : `Fijar turno ${fmt12(item.suggestion.detectedStart)}–${fmt12(item.suggestion.detectedEnd)}`}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openAgentSection(item.agentEmail, "asistencia")}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted text-[11px] font-bold text-foreground transition-colors cursor-pointer"
                        >
                          Administrar
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Tabla Maestra de Colaboradores */}
          <section className="rounded-2xl border border-border bg-card overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-brand-400" />
                <h2 className="text-sm font-black text-foreground">
                  Estado de Jornada por Colaborador (Hoy: {data?.todayCR || "..."})
                </h2>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Buscar técnico..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-border bg-background text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/40"
                />
              </div>
            </div>

            {loading ? (
              <div className="p-12 text-center text-sm text-muted-foreground animate-pulse">
                Calculando jornadas, compensaciones y detección de turnos...
              </div>
            ) : filteredAgents.length === 0 ? (
              <div className="p-10 text-center text-sm text-muted-foreground">
                No hay colaboradores que coincidan con el filtro.
              </div>
            ) : (
              <>
                {/* Vista en tarjetas para móvil (< md) */}
                <div className="md:hidden divide-y divide-border/50">
                  {filteredAgents.map((ag) => {
                    const today = ag.today;
                    const reqMin = today?.requiredDailyMinutes || Math.round(ag.schedule.targetDailyHours * 60);
                    const actMin = today?.activeMinutes || 0;
                    const pct = reqMin > 0 ? Math.min(100, Math.round((actMin / reqMin) * 100)) : 100;
                    const balMin = ag.summary.netHoursBalanceMinutes || 0;
                    const sug = ag.insights.shiftSuggestion;
                    return (
                      <div key={`mob-sched-${ag.email}`} className="p-3.5 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                                ag.presenceStatus === "active"
                                  ? "bg-emerald-400 animate-pulse"
                                  : ag.presenceStatus === "away"
                                  ? "bg-amber-400"
                                  : "bg-muted-foreground/40"
                              }`}
                            />
                            <div className="min-w-0">
                              <p className="font-bold text-sm text-foreground truncate">{ag.name}</p>
                              <p className="text-[11px] text-muted-foreground">
                                {ag.schedule.isWorkDayToday
                                  ? `${fmt12(ag.schedule.scheduledStart)} – ${fmt12(ag.schedule.scheduledEnd)} (${ag.schedule.targetDailyHours}h)`
                                  : ag.schedule.isHolidayToday
                                  ? `Feriado (${ag.schedule.holidayNameToday})`
                                  : "Día libre"}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`font-mono font-bold text-xs shrink-0 ${
                              balMin >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"
                            }`}
                          >
                            {balMin >= 0 ? `+${fmtMin(balMin)}` : `-${fmtMin(Math.abs(balMin))}`}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-xs">
                          <span className="text-muted-foreground">
                            Entrada: <strong className="font-mono text-foreground">{today?.firstLoginHHMM ? fmt12(today.firstLoginHHMM) : "Sin registro"}</strong>
                          </span>
                          <span className="font-mono font-bold text-foreground">
                            {fmtMin(actMin)} / {fmtMin(reqMin)} ({pct}%)
                          </span>
                        </div>

                        <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                          <div
                            className={`h-full rounded-full ${pct >= 100 ? "bg-emerald-500" : ag.insights.shiftChangeDetectedToday ? "bg-sky-500" : "bg-brand-500"}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>

                        {today?.offSchedule && today.offSchedule.totalActiveOffScheduleMinutes >= 5 && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {today.offSchedule.redMinutes >= 5 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                                <span className="h-1.5 w-1.5 rounded-full bg-rose-500 shrink-0" />
                                Rojas 2× · {fmtMin(today.offSchedule.redMinutes)}
                                <span className="font-mono opacity-80">
                                  (= {fmtMin(today.offSchedule.equivalentCompensationMinutes)} eq.)
                                </span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-violet-500/12 text-violet-700 dark:text-violet-300 border border-violet-500/25">
                                Extra 1.5× · {fmtMin(today.offSchedule.dayExtraMinutes)}
                              </span>
                            )}
                          </div>
                        )}

                        <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                          {sug && (
                            <button
                              type="button"
                              disabled={applyingEmail === ag.email}
                              onClick={() => handleApplySuggestedShift(ag)}
                              className="px-2.5 py-1.5 rounded-lg bg-sky-600 text-white text-[11px] font-bold disabled:opacity-50"
                            >
                              Adoptar {fmt12(sug.detectedStart)}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openAgentSection(ag.email, "asistencia")}
                            className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-[11px] font-bold text-foreground"
                          >
                            Bitácora
                          </button>
                          <button
                            type="button"
                            onClick={() => openAgentSection(ag.email, "turnos")}
                            className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-[11px] font-bold text-foreground"
                          >
                            Turno
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-muted/30 border-b border-border text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                      <th className="py-3.5 px-4">Colaborador</th>
                      <th className="py-3.5 px-4">Turno Asignado</th>
                      <th className="py-3.5 px-4">Entrada Real Hoy</th>
                      <th className="py-3.5 px-4 min-w-[210px]">Meta Diaria y Proyección</th>
                      <th className="py-3.5 px-4">Compensación / Balance</th>
                      <th className="py-3.5 px-4 text-right">Administrar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {filteredAgents.map((ag) => {
                      const today = ag.today;
                      const reqMin = today?.requiredDailyMinutes || Math.round(ag.schedule.targetDailyHours * 60);
                      const actMin = today?.activeMinutes || 0;
                      const pct = reqMin > 0 ? Math.min(100, Math.round((actMin / reqMin) * 100)) : 100;
                      const balMin = ag.summary.netHoursBalanceMinutes || 0;
                      const sug = ag.insights.shiftSuggestion;

                      return (
                        <tr key={ag.email} className="hover:bg-muted/20 transition-colors">
                          {/* Colaborador + Presencia */}
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                                  ag.presenceStatus === "active"
                                    ? "bg-emerald-400 animate-pulse"
                                    : ag.presenceStatus === "away"
                                    ? "bg-amber-400"
                                    : "bg-muted-foreground/40"
                                }`}
                                title={ag.presenceStatus}
                              />
                              <div>
                                <div className="font-bold text-foreground">{ag.name}</div>
                                <div className="text-[10px] text-muted-foreground">
                                  {ag.summary.punctualityRate}% punt. · Racha {ag.insights.streakPunctualDays}d
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Turno Asignado */}
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            {ag.schedule.isWorkDayToday ? (
                              <div className="space-y-0.5">
                                <span className="font-mono font-bold text-foreground block">
                                  {fmt12(ag.schedule.scheduledStart)} – {fmt12(ag.schedule.scheduledEnd)}
                                </span>
                                <span className="text-[10px] text-muted-foreground">
                                  Meta {ag.schedule.targetDailyHours}h · {ag.schedule.isCustom ? "Turno propio" : "Global"}
                                </span>
                              </div>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-muted text-[10px] font-bold text-muted-foreground">
                                {ag.schedule.isHolidayToday
                                  ? `Feriado (${ag.schedule.holidayNameToday})`
                                  : "Día libre"}
                              </span>
                            )}
                          </td>

                          {/* Entrada Real Hoy */}
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            {today?.firstLoginHHMM ? (
                              <div className="space-y-1">
                                <span className="font-mono font-black text-foreground block">
                                  {fmt12(today.firstLoginHHMM)}
                                </span>
                                {(today.offSchedule?.redNightMinutes || 0) >= 5 ? (
                                  <span
                                    title={today.offSchedule?.segments.map((s) => `${fmt12(s.startHHMM)}–${fmt12(s.endHHMM)} (${fmtMin(s.minutes)}) · ${s.legalRef}`).join("\n")}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/30"
                                  >
                                    <Moon className="h-2.5 w-2.5" />
                                    Franja Nocturna 2×
                                  </span>
                                ) : ag.insights.shiftChangeDetectedToday ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-500/15 text-sky-400 border border-sky-500/30">
                                    <Timer className="h-2.5 w-2.5" />
                                    Cambio {(today.entryDeltaMinutes || 0) < 0 ? "-" : "+"}
                                    {fmtMin(Math.abs(today.entryDeltaMinutes || 0))}
                                  </span>
                                ) : (today.compensatedLateMinutes || 0) > 0 && (today.netLateMinutes || 0) === 0 ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-teal-500/15 text-teal-400 border border-teal-500/30">
                                    <CheckCircle2 className="h-2.5 w-2.5" />
                                    Tardía +{today.rawLateMinutes}m repuesta
                                  </span>
                                ) : (today.netLateMinutes || 0) > 0 ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                                    <AlertTriangle className="h-2.5 w-2.5" />
                                    +{today.netLateMinutes}m por reponer
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                                    <CheckCircle2 className="h-2.5 w-2.5" /> Puntual
                                  </span>
                                )}
                              </div>
                            ) : today?.status === "vacaciones" || today?.status === "permiso" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-teal-500/15 text-teal-600 dark:text-teal-300 border border-teal-500/30">
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                {today.status === "vacaciones" ? "Vacaciones HR" : "Permiso Aprobado"}
                              </span>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">Sin entrada aún</span>
                            )}
                          </td>

                          {/* Progreso de Horas Diarias + Proyección Inteligente */}
                          <td className="py-3.5 px-4">
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="font-mono font-bold text-foreground">
                                  {fmtMin(actMin)} / {fmtMin(reqMin)}
                                </span>
                                <span className="font-mono font-bold text-muted-foreground">
                                  {pct}%
                                </span>
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    pct >= 100
                                      ? "bg-emerald-500"
                                      : ag.insights.shiftChangeDetectedToday
                                      ? "bg-sky-500"
                                      : "bg-brand-500"
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                {(today?.remainingDailyMinutes || 0) === 0 && actMin > 0
                                  ? "Meta diaria completada"
                                  : today?.projectedEndHHMM && today.isShiftActive
                                  ? `Faltan ${fmtMin(today.remainingDailyMinutes || 0)} · cumple aprox. ${fmt12(today.projectedEndHHMM)}`
                                  : ag.insights.todayDynamicEndHHMM && ag.insights.shiftChangeDetectedToday
                                  ? `Salida ajustada para ${ag.schedule.targetDailyHours}h: ${fmt12(ag.insights.todayDynamicEndHHMM)}`
                                  : `Almuerzo/pausa hoy: ${fmtMin(today?.breakMinutes || 0)}`}
                              </div>
                            </div>
                          </td>

                          {/* Compensación y Balance Acumulado */}
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="space-y-1">
                              <span
                                className={`font-mono font-bold text-xs block ${
                                  balMin >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"
                                }`}
                              >
                                {balMin >= 0 ? `+${fmtMin(balMin)}` : `-${fmtMin(Math.abs(balMin))}`} ({daysWindow}d)
                              </span>
                              {today?.offSchedule && today.offSchedule.totalActiveOffScheduleMinutes >= 5 && (
                                <div className="pt-0.5 space-y-0.5">
                                  {today.offSchedule.redMinutes >= 5 ? (
                                    <span
                                      title={today.offSchedule.segments
                                        .map((s) => `${fmt12(s.startHHMM)}–${fmt12(s.endHHMM)} (${fmtMin(s.minutes)}) · ${s.legalRef}`)
                                        .join("\n")}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/30"
                                    >
                                      <span className="h-1.5 w-1.5 rounded-full bg-rose-500 shrink-0" />
                                      Rojas 2× · {fmtMin(today.offSchedule.redMinutes)}
                                      <span className="font-mono font-semibold opacity-80">
                                        (= {fmtMin(today.offSchedule.equivalentCompensationMinutes)} eq.)
                                      </span>
                                    </span>
                                  ) : (
                                    <span
                                      title={today.offSchedule.segments
                                        .map((s) => `${fmt12(s.startHHMM)}–${fmt12(s.endHHMM)} (${fmtMin(s.minutes)}) · ${s.legalRef}`)
                                        .join("\n")}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-500/25"
                                    >
                                      Fuera turno 1.5× · {fmtMin(today.offSchedule.dayExtraMinutes)}
                                    </span>
                                  )}
                                </div>
                              )}
                              {today?.compensationDetail ? (
                                <span className="text-[10px] text-teal-400 block max-w-[200px] whitespace-normal">
                                  {today.compensationDetail}
                                </span>
                              ) : ag.summary.compensatedDaysCount > 0 ? (
                                <span className="text-[10px] text-muted-foreground block">
                                  {ag.summary.compensatedDaysCount} día(s) repuesto(s) en período
                                </span>
                              ) : (
                                <span className="text-[10px] text-muted-foreground block">
                                  Prom. entrada: {fmt12(ag.insights.typicalEntryHHMM)}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Acciones */}
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {sug && (
                                <button
                                  type="button"
                                  disabled={applyingEmail === ag.email}
                                  onClick={() => handleApplySuggestedShift(ag)}
                                  title={sug.reason}
                                  className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  Adoptar {fmt12(sug.detectedStart)}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openAgentSection(ag.email, "asistencia")}
                                className="px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted text-[11px] font-bold text-foreground transition-colors cursor-pointer"
                              >
                                Bitácora
                              </button>
                              <button
                                type="button"
                                onClick={() => openAgentSection(ag.email, "turnos")}
                                className="px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted text-[11px] font-bold text-foreground transition-colors cursor-pointer"
                              >
                                Turno
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* Selector compartido para Pestañas 2 y 3 */}
      {(activeTab === "asistencia" || activeTab === "turnos") && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-border bg-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                Colaborador:
              </span>
              <select
                value={selectedAgent?.email || ""}
                onChange={(e) => setSelectedAgentEmail(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-border bg-background text-xs font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/40"
              >
                {agents.map((a) => (
                  <option key={a.email} value={a.email}>
                    {a.name} ({a.schedule.scheduledStart} – {a.schedule.scheduledEnd})
                  </option>
                ))}
              </select>
            </div>

            {selectedAgent?.insights.shiftSuggestion && (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-semibold text-sky-400">
                  Sugerencia inteligente: {fmt12(selectedAgent.insights.shiftSuggestion.detectedStart)} –{" "}
                  {fmt12(selectedAgent.insights.shiftSuggestion.detectedEnd)}
                </span>
                <button
                  type="button"
                  disabled={applyingEmail === selectedAgent.email}
                  onClick={() => handleApplySuggestedShift(selectedAgent)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                >
                  <Check className="h-3 w-3" />
                  Aplicar turno detectado
                </button>
              </div>
            )}
          </div>

          {selectedAgent && activeTab === "asistencia" && (
            <AgentWorkManagement
              key={`work-${selectedAgent.email}`}
              agentEmail={selectedAgent.email}
              agentName={selectedAgent.name}
            />
          )}

          {selectedAgent && activeTab === "turnos" && (
            <AgentScheduleCard
              key={`sched-${selectedAgent.email}`}
              agentEmail={selectedAgent.email}
              agentName={selectedAgent.name}
            />
          )}
        </div>
      )}

      {/* ── PESTAÑA 4: HORARIO GLOBAL Y FERIADOS CR ── */}
      {activeTab === "global" && canEditGlobal && <CompanySchedulePanel />}
    </div>
  );
}
