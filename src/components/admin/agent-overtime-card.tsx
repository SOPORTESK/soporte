"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Plus,
  RefreshCw,
  Calendar,
  FileText,
  Check,
  X,
  RotateCcw,
  History,
  ChevronDown,
  Moon,
} from "lucide-react";
import { toast } from "sonner";
import type { OvertimeAuditEntry, OvertimeStatus } from "@/lib/activity-db";

interface OffScheduleSegment {
  startHHMM: string;
  endHHMM: string;
  minutes: number;
  kind: string;
  multiplier: number;
  legalRef: string;
}

interface ManualTaskOption {
  id: string;
  label: string;
  category?: string;
}

interface OvertimeItem {
  id: string;
  agent_email: string;
  agent_name?: string;
  date: string;
  overtime_minutes: number;
  total_active_minutes: number;
  status: OvertimeStatus;
  requested_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
  notes: string | null;
  manual_task?: string | null;
  off_schedule_type?: string | null;
  equivalent_minutes?: number;
  compensated_minutes?: number;
  compensated_dates?: Array<{ date: string; minutes: number }>;
  applied_to_dates?: Array<{ date: string; dateFormatted: string; minutes: number }>;
  audit_log?: OvertimeAuditEntry[];
  off_schedule?: {
    totalActiveOffScheduleMinutes?: number;
    redMinutes?: number;
    dayExtraMinutes?: number;
    equivalentCompensationMinutes?: number;
    segments?: OffScheduleSegment[];
  };
}

interface CompensationSummary {
  rawIdleMinutes: number;
  compensatedIdleMinutes: number;
  netIdleMinutes: number;
  poolRealMinutes: number;
  poolEquivalentMinutes: number;
  remainingPoolMinutes: number;
  idleDays: Array<{
    date: string;
    dateFormatted: string;
    rawIdleMinutes: number;
    compensatedIdleMinutes: number;
    idleMinutes: number;
  }>;
}

interface AgentOvertimeCardProps {
  agentEmail: string;
  agentName?: string;
  days?: string;
  startDate?: string;
  endDate?: string;
  onOvertimeUpdated?: () => void;
}

export function AgentOvertimeCard({
  agentEmail,
  agentName,
  days,
  startDate,
  endDate,
  onOvertimeUpdated,
}: AgentOvertimeCardProps) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [records, setRecords] = useState<OvertimeItem[]>([]);
  const [manualTasks, setManualTasks] = useState<ManualTaskOption[]>([]);
  const [compSummary, setCompSummary] = useState<CompensationSummary | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [inlineDecision, setInlineDecision] = useState<{
    id: string;
    status: "approved" | "compensated" | "rejected";
    manualTask: string;
    reason: string;
  } | null>(null);
  const [expandedAuditId, setExpandedAuditId] = useState<string | null>(null);

  // Formulario para registro manual de horas extras del usuario actual del perfil
  const [showAddModal, setShowAddModal] = useState(false);
  const [manualDate, setManualDate] = useState(() => {
    const d = new Date();
    return d.toISOString().split("T")[0];
  });
  const [manualMinutes, setManualMinutes] = useState(60);
  const [manualModalTask, setManualModalTask] = useState("");
  const [manualNotes, setManualNotes] = useState("Autorizado por supervisor");
  const [savingManual, setSavingManual] = useState(false);

  const formatMin = (m: number) => {
    if (!m || m <= 0) return "0m";
    const h = Math.floor(m / 60);
    const rem = m % 60;
    if (h === 0) return `${rem}m`;
    return `${h}h ${rem > 0 ? `${rem}m` : ""}`.trim();
  };

  const fetchOvertimeRecords = useCallback(async (force = false) => {
    if (!agentEmail) return;
    try {
      setRefreshing(true);
      const params = new URLSearchParams({ agent: agentEmail });
      if (startDate && endDate) {
        params.set("startDate", startDate);
        params.set("endDate", endDate);
      } else if (days) {
        params.set("days", days);
      }
      if (force) params.set("force", "true");

      const res = await fetch(`/api/activity/overtime?${params.toString()}`);
      const data = await res.json();
      if (data?.success && Array.isArray(data.requests)) {
        const sorted = [...data.requests].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
        setRecords(sorted);
        setCompSummary(data.compensation_summary || null);
      }
    } catch (err) {
      console.error("[AgentOvertimeCard] Error loading records:", err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [agentEmail, days, startDate, endDate]);

  useEffect(() => {
    fetchOvertimeRecords();
  }, [fetchOvertimeRecords]);

  useEffect(() => {
    try {
      const cached = localStorage.getItem("sek_manual_tasks_list");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) setManualTasks(parsed);
      }
    } catch {}
    fetch("/api/activity/manual-tasks", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && Array.isArray(d.tasks)) {
          setManualTasks(d.tasks);
          try {
            localStorage.setItem("sek_manual_tasks_list", JSON.stringify(d.tasks));
          } catch {}
        }
      })
      .catch(() => {});
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent<ManualTaskOption[]>).detail;
      if (Array.isArray(detail)) setManualTasks(detail);
    };
    window.addEventListener("sekunet_manual_tasks_updated", onUpdated);
    return () => window.removeEventListener("sekunet_manual_tasks_updated", onUpdated);
  }, []);

  const formatDateCR = (iso?: string | null) => {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleString("es-CR", {
        timeZone: "America/Costa_Rica",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return iso;
    }
  };

  const format24To12 = (hhmm: string) => {
    const [hStr, mStr] = (hhmm || "").split(":");
    const h = parseInt(hStr, 10);
    if (isNaN(h)) return hhmm;
    const ampm = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 || 12;
    return `${h12}:${mStr || "00"} ${ampm}`;
  };

  const defaultReasonFor = (item: OvertimeItem, status: "approved" | "compensated" | "rejected") => {
    const typeText = item.off_schedule_type || "tiempo fuera de horario";
    const equiv = item.equivalent_minutes || item.overtime_minutes;
    if (status === "compensated") {
      return `Repone inactividad acumulada usando ${typeText} (+${formatMin(item.overtime_minutes)} reales = ${formatMin(equiv)} eq.)`;
    }
    if (status === "approved") {
      return `Tiempo extra autorizado (${typeText}, +${formatMin(item.overtime_minutes)})`;
    }
    return `Excluido del cómputo (${typeText})`;
  };

  const handleReview = async (
    item: OvertimeItem,
    status: "approved" | "compensated" | "rejected",
    notes?: string,
    manualTask?: string
  ) => {
    try {
      setProcessingId(item.id);
      const res = await fetch("/api/activity/overtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "review",
          id: item.id,
          status,
          notes: (notes || "").trim() || defaultReasonFor(item, status),
          manualTask: (manualTask ?? "").trim() || null,
          agentEmail: item.agent_email || agentEmail,
          agentName: item.agent_name || agentName || agentEmail,
          date: item.date,
          overtimeMinutes: item.overtime_minutes,
          totalActiveMinutes: item.total_active_minutes,
          offScheduleType: item.off_schedule_type || null,
          equivalentMinutes: item.equivalent_minutes || item.overtime_minutes,
          ...(startDate && endDate ? { startDate, endDate } : {}),
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Error al actualizar estado");
      }

      toast.success(
        status === "approved"
          ? "Tiempo extra AUTORIZADO y sumado a la jornada."
          : status === "compensated"
          ? "Tiempo asignado al banco global para REPONER INACTIVIDAD."
          : "Tiempo extra RECHAZADO (no se sumará a la jornada)."
      );
      setInlineDecision(null);
      await fetchOvertimeRecords(true);
      onOvertimeUpdated?.();
    } catch (err: any) {
      toast.error(err.message || "Error al procesar solicitud");
    } finally {
      setProcessingId(null);
    }
  };

  const handleCreateManualOvertime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualDate || manualMinutes <= 0) {
      toast.error("Ingresa una fecha válida y minutos mayores a 0");
      return;
    }

    try {
      setSavingManual(true);
      const resReq = await fetch("/api/activity/overtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request",
          agentEmail,
          agentName: agentName || agentEmail,
          date: manualDate,
          overtimeMinutes: manualMinutes,
          totalActiveMinutes: manualMinutes,
        }),
      });
      const dataReq = await resReq.json();
      if (!resReq.ok || !dataReq.success) {
        throw new Error(dataReq.error || "Error al registrar tiempo extra");
      }

      const reqId = dataReq.request.id;
      await fetch("/api/activity/overtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "review",
          id: reqId,
          status: "approved",
          manualTask: manualModalTask.trim() || null,
          notes: manualNotes.trim() || "Autorizado manualmente",
        }),
      });

      toast.success("Tiempo extra registrado y aprobado.");
      setShowAddModal(false);
      await fetchOvertimeRecords(true);
      onOvertimeUpdated?.();
    } catch (err: any) {
      toast.error(err.message || "Error al registrar");
    } finally {
      setSavingManual(false);
    }
  };

  const totalApprovedMinutes = records
    .filter((r) => r.status === "approved")
    .reduce((acc, r) => acc + (r.overtime_minutes || 0), 0);

  const totalCompensatedRealMinutes = records
    .filter((r) => r.status === "compensated")
    .reduce((acc, r) => acc + (r.overtime_minutes || 0), 0);

  const totalCompensatedEquivMinutes = records
    .filter((r) => r.status === "compensated")
    .reduce((acc, r) => acc + (r.equivalent_minutes || r.overtime_minutes || 0), 0);

  const totalPendingMinutes = records
    .filter((r) => r.status === "pending")
    .reduce((acc, r) => acc + (r.overtime_minutes || 0), 0);

  const totalRejectedMinutes = records
    .filter((r) => r.status === "rejected")
    .reduce((acc, r) => acc + (r.overtime_minutes || 0), 0);

  return (
    <div className="rounded-2xl border border-border bg-card p-6 lg:p-8 space-y-6 shadow-xs">
      {/* ── HEADER ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/70 pb-5">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="h-11 w-11 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-500 grid place-items-center shrink-0">
            <Clock className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-lg font-black tracking-tight text-foreground">
                Control y Autorización de Horas Extras
              </h2>
              {totalPendingMinutes > 0 && (
                <span className="text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30 animate-pulse flex items-center gap-1">
                  <AlertCircle className="h-3 w-3" /> {formatMin(totalPendingMinutes)} por revisar
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Revisa, aprueba, asigna a reposición de inactividad o rechaza el tiempo fuera de horario para{" "}
              <span className="font-semibold text-foreground">{agentName || agentEmail}</span>.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          <button
            type="button"
            onClick={() => fetchOvertimeRecords(true)}
            disabled={refreshing}
            className="p-2 rounded-xl border border-border bg-background hover:bg-muted text-muted-foreground hover:text-foreground transition-all cursor-pointer"
            title="Refrescar lista"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin text-amber-400" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs shadow-sm transition-all cursor-pointer active:scale-95"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Añadir Tiempo Extra</span>
          </button>
        </div>
      </div>

      {/* ── TARJETAS KPI DE RESUMEN ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between gap-2">
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400 block">
              Tiempo Extra Aprobado
            </span>
            <span className="text-2xl font-black text-emerald-700 dark:text-emerald-300 font-mono tracking-tight mt-0.5 block">
              +{formatMin(totalApprovedMinutes)}
            </span>
            <span className="text-[10.5px] text-emerald-700/80 dark:text-emerald-400/80 font-medium">Autorizado en nómina/jornada</span>
          </div>
          <div className="h-10 w-10 rounded-xl bg-emerald-500/20 text-emerald-500 grid place-items-center shrink-0">
            <CheckCircle2 className="h-5 w-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-between gap-2">
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-sky-700 dark:text-sky-400 block">
              Para Reponer Inactividad
            </span>
            <span className="text-2xl font-black text-sky-700 dark:text-sky-300 font-mono tracking-tight mt-0.5 block">
              +{formatMin(compSummary?.poolEquivalentMinutes ?? totalCompensatedEquivMinutes)}
            </span>
            <span className="text-[10.5px] text-sky-700/80 dark:text-sky-400/80 font-medium">
              {totalCompensatedRealMinutes > 0
                ? `${formatMin(totalCompensatedRealMinutes)} reales eq. 2×/1.5×`
                : "Banco global disponible"}
            </span>
          </div>
          <div className="h-10 w-10 rounded-xl bg-sky-500/20 text-sky-500 grid place-items-center shrink-0">
            <RotateCcw className="h-5 w-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-between gap-2">
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-400 block">
              Pendientes de Revisión
            </span>
            <span className="text-2xl font-black text-amber-700 dark:text-amber-300 font-mono tracking-tight mt-0.5 block">
              +{formatMin(totalPendingMinutes)}
            </span>
            <span className="text-[10.5px] text-amber-700/80 dark:text-amber-400/80 font-medium">Detectadas fuera de turno</span>
          </div>
          <div className="h-10 w-10 rounded-xl bg-amber-500/20 text-amber-500 grid place-items-center shrink-0">
            <Clock className="h-5 w-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-between gap-2">
          <div>
            <span className="text-[10px] font-black uppercase tracking-wider text-rose-700 dark:text-rose-400 block">
              Rechazadas / No Válidas
            </span>
            <span className="text-2xl font-black text-rose-700 dark:text-rose-300 font-mono tracking-tight mt-0.5 block">
              {formatMin(totalRejectedMinutes)}
            </span>
            <span className="text-[10.5px] text-rose-700/80 dark:text-rose-400/80 font-medium">Excluidas del cómputo</span>
          </div>
          <div className="h-10 w-10 rounded-xl bg-rose-500/20 text-rose-500 grid place-items-center shrink-0">
            <XCircle className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* ── BALANCE GLOBAL DE REPOSICIÓN DE INACTIVIDAD ── */}
      {compSummary && (compSummary.rawIdleMinutes > 0 || compSummary.poolEquivalentMinutes > 0) && (
        <div className="rounded-xl border border-sky-500/25 bg-sky-500/5 px-4 py-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-bold text-foreground">
              <RotateCcw className="h-3.5 w-3.5 text-sky-500" />
              <span>Balance Global de Reposición de Inactividad</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
              <span className="text-muted-foreground">
                Inactividad original: <strong className="text-foreground">{formatMin(compSummary.rawIdleMinutes)}</strong>
              </span>
              <span className="text-sky-600 dark:text-sky-400 font-bold">
                Repuesto: -{formatMin(compSummary.compensatedIdleMinutes)}
              </span>
              <span className={compSummary.netIdleMinutes > 0 ? "text-amber-600 dark:text-amber-400 font-bold" : "text-emerald-600 dark:text-emerald-400 font-bold"}>
                Restante: {formatMin(compSummary.netIdleMinutes)}
              </span>
              {compSummary.remainingPoolMinutes > 0 && (
                <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                  Saldo a favor: +{formatMin(compSummary.remainingPoolMinutes)}
                </span>
              )}
            </div>
          </div>
          {compSummary.rawIdleMinutes > 0 && (
            <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full bg-sky-500 transition-all duration-300"
                style={{
                  width: `${Math.min(100, Math.round((compSummary.compensatedIdleMinutes / compSummary.rawIdleMinutes) * 100))}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* ── TABLA / LISTA DE REGISTROS ── */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <span className="text-xs font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5" />
            Historial de Horas Extras ({records.length})
          </span>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-muted-foreground">
            Cargando registros de tiempo extra...
          </div>
        ) : records.length === 0 ? (
          <div className="p-8 text-center rounded-xl bg-muted/20 border border-border/60 space-y-1.5">
            <Clock className="h-6 w-6 text-muted-foreground/60 mx-auto" />
            <p className="text-xs font-bold text-foreground">Sin horas extras registradas</p>
            <p className="text-[11px] text-muted-foreground">
              Cuando el colaborador supere las horas de su jornada o puedes añadirlas manualmente con el botón superior.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-border overflow-hidden bg-card">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/50 border-b border-border/80 text-[10px] uppercase font-black tracking-wider text-muted-foreground">
                  <tr>
                    <th className="py-3 px-4 whitespace-nowrap">Fecha</th>
                    <th className="py-3 px-4 whitespace-nowrap">Tiempo y Tipo</th>
                    <th className="py-3 px-4 whitespace-nowrap">Estado</th>
                    <th className="py-3 px-4 whitespace-nowrap">Registro / Motivo y Aplicación</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {records.map((r) => {
                    const isProcessing = processingId === r.id;
                    const equivMin = r.equivalent_minutes || r.off_schedule?.equivalentCompensationMinutes || r.overtime_minutes;
                    const hasRed = (r.off_schedule?.redMinutes || 0) >= 5;
                    const appliedDates =
                      r.applied_to_dates && r.applied_to_dates.length > 0
                        ? r.applied_to_dates.map((d) => `${d.dateFormatted} (-${formatMin(d.minutes)})`).join(", ")
                        : r.compensated_dates && r.compensated_dates.length > 0
                        ? r.compensated_dates.map((d) => `${d.date} (-${formatMin(d.minutes)})`).join(", ")
                        : null;
                    const auditList = Array.isArray(r.audit_log) ? r.audit_log : [];
                    const isInlineOpen = inlineDecision?.id === r.id;
                    const isAuditExpanded = expandedAuditId === r.id;

                    return (
                      <React.Fragment key={r.id}>
                        <tr className="hover:bg-muted/30 transition-colors">
                          <td className="py-3 px-4 font-mono font-semibold text-foreground whitespace-nowrap align-top">
                            <div className="flex items-center gap-2">
                              <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                              <span>{r.date}</span>
                            </div>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap align-top">
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5 font-mono font-bold">
                                <span className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                                  +{formatMin(r.overtime_minutes)}
                                </span>
                                {equivMin > r.overtime_minutes && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                                    Eq. {formatMin(equivMin)}
                                  </span>
                                )}
                              </div>
                              {r.off_schedule_type && (
                                <div className="flex items-center gap-1 text-[10px] font-semibold">
                                  {hasRed && <Moon className="h-2.5 w-2.5 text-rose-500 shrink-0" />}
                                  <span className={hasRed ? "text-rose-600 dark:text-rose-400" : "text-violet-600 dark:text-violet-400"}>
                                    {r.off_schedule_type}
                                  </span>
                                </div>
                              )}
                              {r.off_schedule?.segments && r.off_schedule.segments.length > 0 && (
                                <div className="text-[10px] font-mono text-muted-foreground">
                                  {r.off_schedule.segments
                                    .map((s) => `${format24To12(s.startHHMM)}–${format24To12(s.endHHMM)} (${s.multiplier}×)`)
                                    .join(" · ")}
                                </div>
                              )}
                            </div>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap align-top">
                            {r.status === "approved" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                                <CheckCircle2 className="h-3 w-3" /> Aprobada
                              </span>
                            )}
                            {r.status === "compensated" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-600 dark:text-sky-400 border border-sky-500/30">
                                <RotateCcw className="h-3 w-3" /> Repone Inact.
                              </span>
                            )}
                            {r.status === "pending" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                                <Clock className="h-3 w-3 animate-pulse" /> En Revisión
                              </span>
                            )}
                            {r.status === "rejected" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">
                                <XCircle className="h-3 w-3" /> Rechazada
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-muted-foreground text-[11px] max-w-md align-top">
                            <div className="space-y-1">
                              {r.manual_task && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-violet-500/10 border border-violet-500/25 text-violet-600 dark:text-violet-300 text-[10px] font-bold">
                                  Tarea: {r.manual_task}
                                </span>
                              )}
                              <div className="text-foreground/90 leading-snug">
                                {r.notes || "Pendiente de revisión administrativa"}
                              </div>
                              {r.status === "compensated" && appliedDates && (
                                <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/20 text-sky-700 dark:text-sky-300 text-[10px] font-semibold">
                                  <span>Aplicado a: {appliedDates}</span>
                                </div>
                              )}
                              <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
                                {r.reviewed_by && (
                                  <span>
                                    Por <strong className="text-foreground">{r.reviewed_by}</strong>
                                    {r.reviewed_at ? ` · ${formatDateCR(r.reviewed_at)}` : ""}
                                  </span>
                                )}
                                {auditList.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setExpandedAuditId(isAuditExpanded ? null : r.id)}
                                    className="inline-flex items-center gap-1 text-brand-600 dark:text-brand-400 hover:underline font-semibold cursor-pointer"
                                  >
                                    <History className="h-2.5 w-2.5" />
                                    <span>Historial ({auditList.length})</span>
                                    <ChevronDown className={`h-2.5 w-2.5 transition-transform ${isAuditExpanded ? "rotate-180" : ""}`} />
                                  </button>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap align-top">
                            <div className="flex items-center justify-end gap-1.5 flex-wrap">
                              {r.status !== "approved" && (
                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() =>
                                    setInlineDecision(
                                      isInlineOpen && inlineDecision?.status === "approved"
                                        ? null
                                        : { id: r.id, status: "approved", manualTask: r.manual_task || "", reason: defaultReasonFor(r, "approved") }
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] transition-all inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Autorizar este tiempo extra para pago/nómina"
                                >
                                  <Check className="h-3 w-3" />
                                  <span>Autorizar</span>
                                </button>
                              )}
                              {r.status !== "compensated" && (
                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() =>
                                    setInlineDecision(
                                      isInlineOpen && inlineDecision?.status === "compensated"
                                        ? null
                                        : { id: r.id, status: "compensated", manualTask: r.manual_task || "", reason: defaultReasonFor(r, "compensated") }
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold text-[11px] transition-all inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Sumar al banco global para reponer tiempo de inactividad"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  <span>Reponer inact.</span>
                                </button>
                              )}
                              {r.status !== "rejected" && (
                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() =>
                                    setInlineDecision(
                                      isInlineOpen && inlineDecision?.status === "rejected"
                                        ? null
                                        : { id: r.id, status: "rejected", manualTask: r.manual_task || "", reason: defaultReasonFor(r, "rejected") }
                                    )
                                  }
                                  className="px-2 py-1 rounded-lg border border-border bg-background hover:bg-rose-500/10 text-muted-foreground hover:text-rose-500 font-semibold text-[11px] transition-all inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Rechazar este tiempo extra"
                                >
                                  <X className="h-3 w-3" />
                                  <span>Rechazar</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>

                        {isInlineOpen && inlineDecision && (
                          <tr className="bg-muted/35">
                            <td colSpan={5} className="px-4 py-2.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`text-[10px] font-black uppercase px-2 py-1 rounded-md shrink-0 ${
                                    inlineDecision.status === "compensated"
                                      ? "bg-sky-500/15 text-sky-600 dark:text-sky-400"
                                      : inlineDecision.status === "approved"
                                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                      : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                  }`}
                                >
                                  {inlineDecision.status === "compensated"
                                    ? `Reponer (+${formatMin(equivMin)} eq.)`
                                    : inlineDecision.status === "approved"
                                    ? `Autorizar (+${formatMin(r.overtime_minutes)})`
                                    : "Rechazar"}
                                </span>
                                <select
                                  value={inlineDecision.manualTask}
                                  onChange={(e) =>
                                    setInlineDecision((prev) => (prev ? { ...prev, manualTask: e.target.value } : null))
                                  }
                                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground font-medium focus:outline-none focus:ring-1 focus:ring-brand-500 max-w-[230px]"
                                  aria-label="Tarea manual asociada"
                                >
                                  <option value="">Tarea manual (opcional)...</option>
                                  {manualTasks.map((t) => (
                                    <option key={t.id} value={t.label}>
                                      {t.label}{t.category ? ` · ${t.category}` : ""}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  value={inlineDecision.reason}
                                  onChange={(e) =>
                                    setInlineDecision((prev) => (prev ? { ...prev, reason: e.target.value } : null))
                                  }
                                  placeholder="Comentario manual / motivo adicional..."
                                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-brand-500"
                                />
                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() =>
                                    handleReview(
                                      r,
                                      inlineDecision.status,
                                      inlineDecision.reason,
                                      inlineDecision.manualTask
                                    )
                                  }
                                  className="px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-500 text-white text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  {isProcessing ? "Guardando..." : "Confirmar"}
                                </button>
                                <button
                                  type="button"
                                  disabled={isProcessing}
                                  onClick={() => setInlineDecision(null)}
                                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-muted-foreground hover:text-foreground text-[11px] font-semibold cursor-pointer"
                                >
                                  Cancelar
                                </button>
                              </div>
                            </td>
                          </tr>
                        )}

                        {isAuditExpanded && auditList.length > 0 && (
                          <tr className="bg-muted/20">
                            <td colSpan={5} className="px-4 py-2.5">
                              <div className="space-y-1.5">
                                <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground block">
                                  Bitácora de Decisiones ({r.date})
                                </span>
                                <div className="divide-y divide-border/50 rounded-lg border border-border/60 bg-background/70">
                                  {auditList.map((ev, idx) => (
                                    <div key={idx} className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-mono text-[10px] text-muted-foreground">{formatDateCR(ev.at)}</span>
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                            ev.action === "compensated"
                                              ? "bg-sky-500/15 text-sky-600 dark:text-sky-400"
                                              : ev.action === "approved"
                                              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                                              : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                          }`}
                                        >
                                          {ev.action === "compensated"
                                            ? "Repuso inactividad"
                                            : ev.action === "approved"
                                            ? "Aprobado"
                                            : "Rechazado"}
                                        </span>
                                        {ev.task && (
                                          <span className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-600 dark:text-violet-300 text-[10px] font-bold">
                                            {ev.task}
                                          </span>
                                        )}
                                        <span className="text-foreground">{ev.reason}</span>
                                        {ev.applied_to && (
                                          <span className="text-sky-600 dark:text-sky-400 font-semibold">
                                            ({ev.applied_to})
                                          </span>
                                        )}
                                      </div>
                                      <span className="text-[10px] text-muted-foreground font-semibold">
                                        {ev.by}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* ── MODAL PARA AÑADIR TIEMPO EXTRA MANUAL ── */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-violet-500/15 text-violet-400 grid place-items-center">
                  <Plus className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-foreground">
                    Añadir y Autorizar Tiempo Extra
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    {agentName || agentEmail}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateManualOvertime} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground block">Fecha de la Jornada</label>
                <input
                  type="date"
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-border bg-background text-sm font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-violet-500/40"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground block">
                  Minutos de Tiempo Extra
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={15}
                    max={720}
                    step={15}
                    value={manualMinutes}
                    onChange={(e) => setManualMinutes(Number(e.target.value) || 0)}
                    className="flex-1 px-3.5 py-2 rounded-xl border border-border bg-background text-sm font-mono font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-violet-500/40"
                    required
                  />
                  {[30, 60, 120, 180].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setManualMinutes(m)}
                      className={`px-2.5 py-2 rounded-xl border text-xs font-mono font-bold transition-all cursor-pointer ${
                        manualMinutes === m
                          ? "bg-violet-600 text-white border-violet-500"
                          : "bg-muted/50 text-muted-foreground border-border hover:text-foreground"
                      }`}
                    >
                      {formatMin(m)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground block">Tarea Manual (opcional)</label>
                <select
                  value={manualModalTask}
                  onChange={(e) => setManualModalTask(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-violet-500/40"
                >
                  <option value="">Sin tarea manual específica...</option>
                  {manualTasks.map((t) => (
                    <option key={t.id} value={t.label}>
                      {t.label}{t.category ? ` · ${t.category}` : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground block">Comentario / Autorización</label>
                <input
                  type="text"
                  value={manualNotes}
                  onChange={(e) => setManualNotes(e.target.value)}
                  placeholder="Ej. Atención de soporte fuera de horario"
                  className="w-full px-3.5 py-2 rounded-xl border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-violet-500/40"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl border border-border text-xs font-bold text-muted-foreground hover:text-foreground"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingManual}
                  className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {savingManual ? "Guardando..." : "Registrar y Autorizar"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
