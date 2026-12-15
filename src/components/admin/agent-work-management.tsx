"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Clock,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Download,
  Plus,
  Sliders,
  FileSpreadsheet,
  ArrowUpRight,
  LogIn,
  LogOut,
  Timer,
  ShieldCheck,
  Sparkles,
  Check,
  X,
  UserCheck,
  Building2,
  Moon,
} from "lucide-react";
import { toast } from "sonner";
import { AgentScheduleCard } from "@/components/admin/agent-schedule-card";
import { AgentOvertimeCard } from "@/components/admin/agent-overtime-card";
import type { AttendanceDayRecord } from "@/app/api/activity/attendance/route";
import { getTwoQuincenasRangeCR, summarizeAttendanceRecords } from "@/lib/attendance-summary";

interface AgentWorkManagementProps {
  agentEmail: string;
  agentName?: string;
}

interface AttendanceSummary {
  totalWorkDays: number;
  attendedDays: number;
  punctualDays: number;
  punctualityRate: number;
  lateDaysCount: number;
  totalLateMinutes: number;
  earlyLeaveCount: number;
  totalEarlyLeaveMinutes: number;
  absentDaysCount: number;
  totalOvertimeApprovedMin: number;
  totalOvertimePendingMin: number;
  totalRedHoursMinutes?: number;
  totalOffScheduleDayExtraMinutes?: number;
  totalEquivalentCompensationMinutes?: number;
  redHoursDaysCount?: number;
}

type SubTabKey = "asistencia" | "horas_extras" | "horario";
type PeriodPreset = "7" | "15" | "30" | "custom";
type RowFilter = "all" | "worked" | "late" | "overtime" | "red_hours" | "absent";

export function AgentWorkManagement({ agentEmail, agentName }: AgentWorkManagementProps) {
  const [activeSubTab, setActiveSubTab] = useState<SubTabKey>("asistencia");
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>("15");
  const [customStart, setCustomStart] = useState<string>("");
  const [customEnd, setCustomEnd] = useState<string>("");
  const [rowFilter, setRowFilter] = useState<RowFilter>("all");
  const [currentPage, setCurrentPage] = useState<number>(1);

  const [agentsList, setAgentsList] = useState<Array<{ email: string; name: string }>>([]);
  const [selectedEmail, setSelectedEmail] = useState<string>(agentEmail);

  useEffect(() => {
    if (agentEmail) setSelectedEmail(agentEmail);
  }, [agentEmail]);

  useEffect(() => {
    let mounted = true;
    fetch("/api/admin/agentes")
      .then((r) => r.json())
      .then((d) => {
        const rawList = Array.isArray(d?.data) ? d.data : Array.isArray(d?.agents) ? d.agents : [];
        if (!mounted || !rawList.length) return;
        const mapped = rawList
          .filter((a: any) => a?.email)
          .map((a: any) => ({
            email: String(a.email).trim(),
            name:
              [a.nombre, a.apellido].filter(Boolean).join(" ").trim() ||
              String(a.email).split("@")[0],
          }));
        setAgentsList(mapped);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const selectedName = React.useMemo(() => {
    const found = agentsList.find(
      (a) => a.email.toLowerCase() === selectedEmail.toLowerCase()
    );
    if (found) return found.name;
    if (selectedEmail.toLowerCase() === agentEmail.toLowerCase() && agentName) {
      return agentName;
    }
    return selectedEmail;
  }, [agentsList, selectedEmail, agentEmail, agentName]);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [records, setRecords] = useState<AttendanceDayRecord[]>([]);
  const [summary, setSummary] = useState<AttendanceSummary>({
    totalWorkDays: 0,
    attendedDays: 0,
    punctualDays: 0,
    punctualityRate: 100,
    lateDaysCount: 0,
    totalLateMinutes: 0,
    earlyLeaveCount: 0,
    totalEarlyLeaveMinutes: 0,
    absentDaysCount: 0,
    totalOvertimeApprovedMin: 0,
    totalOvertimePendingMin: 0,
  });
  const [scheduleMeta, setScheduleMeta] = useState<{
    isCustom?: boolean;
    scheduleStart?: string;
    scheduleEnd?: string;
    useMixedSchedule?: boolean;
  }>({});
  const [processingDate, setProcessingDate] = useState<string | null>(null);

  // Modal rápido para añadir horas extras manuales
  const [showAddOtModal, setShowAddOtModal] = useState(false);
  const [manualOtDate, setManualOtDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [manualOtMinutes, setManualOtMinutes] = useState(60);
  const [manualOtNotes, setManualOtNotes] = useState("Autorizado por jefatura");
  const [savingManualOt, setSavingManualOt] = useState(false);

  const formatMin = (m: number) => {
    if (!m || m <= 0) return "0m";
    const h = Math.floor(m / 60);
    const rem = m % 60;
    if (h === 0) return `${rem}m`;
    return `${h}h ${rem > 0 ? `${rem}m` : ""}`.trim();
  };

  const fetchAttendance = useCallback(
    async (silent = false) => {
      if (!selectedEmail) return;
      try {
        if (!silent) setLoading(true);
        setRefreshing(true);

        const params = new URLSearchParams({ agent: selectedEmail });
        if (periodPreset === "custom" && customStart && customEnd) {
          params.set("startDate", customStart);
          params.set("endDate", customEnd);
        } else if (periodPreset === "15") {
          const qRange = getTwoQuincenasRangeCR();
          params.set("startDate", qRange.startDate);
          params.set("endDate", qRange.endDate);
        } else {
          params.set("days", periodPreset === "custom" ? "15" : periodPreset);
        }

        if (silent) params.set("force", "true");
        const res = await fetch(`/api/activity/attendance?${params.toString()}`);
        const data = await res.json();
        if (data?.success) {
          setRecords(Array.isArray(data.records) ? data.records : []);
          if (data.summary) setSummary(data.summary);
          if (data.schedule) setScheduleMeta(data.schedule);
          if (!customStart && data.startDate) setCustomStart(data.startDate);
          if (!customEnd && data.endDate) setCustomEnd(data.endDate);
        }
      } catch (err) {
        console.error("[AgentWorkManagement] Error fetching attendance:", err);
        toast.error("No se pudo cargar el historial de asistencia");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedEmail, periodPreset, customStart, customEnd]
  );

  useEffect(() => {
    fetchAttendance(false);
  }, [fetchAttendance]);

  const handleOvertimeDecision = async (
    row: AttendanceDayRecord,
    status: "approved" | "compensated" | "rejected"
  ) => {
    try {
      setProcessingDate(row.date);
      let reqId = row.overtimeRequestId;

      if (!reqId) {
        const resCreate = await fetch("/api/activity/overtime", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "request",
            agentEmail: selectedEmail,
            agentName: selectedName || selectedEmail,
            date: row.date,
            overtimeMinutes: row.overtimeMinutes,
            totalActiveMinutes: row.activeMinutes,
          }),
        });
        const dataCreate = await resCreate.json();
        if (!resCreate.ok || !dataCreate?.request?.id) {
          throw new Error(dataCreate?.error || "No se pudo registrar la solicitud de tiempo extra");
        }
        reqId = dataCreate.request.id;
      }

      const rangeForAlloc =
        periodPreset === "custom" && customStart && customEnd
          ? { startDate: customStart, endDate: customEnd }
          : periodPreset === "15"
          ? quincenaWindow
          : {};

      const resReview = await fetch("/api/activity/overtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "review",
          id: reqId,
          status,
          agentEmail: selectedEmail,
          agentName: selectedName || selectedEmail,
          date: row.date,
          overtimeMinutes: row.overtimeMinutes,
          totalActiveMinutes: row.activeMinutes,
          offScheduleType: row.overtimeTypeLabel || null,
          equivalentMinutes: row.overtimeEquivalentMinutes || row.offSchedule?.equivalentCompensationMinutes || row.overtimeMinutes,
          ...rangeForAlloc,
          notes:
            status === "approved"
              ? `Autorizado desde Bitácora (${row.overtimeTypeLabel || "fuera de horario"})`
              : status === "compensated"
              ? `Repone inactividad desde Bitácora (${row.overtimeTypeLabel || "fuera de horario"})`
              : `Rechazado desde Bitácora (${row.overtimeTypeLabel || "fuera de horario"})`,
        }),
      });
      const dataReview = await resReview.json();
      if (!resReview.ok || !dataReview?.success) {
        throw new Error(dataReview?.error || "Error al actualizar horas extras");
      }

      toast.success(
        status === "approved"
          ? `Horas extras del ${row.dateFormatted} autorizadas (+${formatMin(row.overtimeMinutes)})`
          : status === "compensated"
          ? `Horas extras del ${row.dateFormatted} aplicadas a reposición de inactividad`
          : `Horas extras del ${row.dateFormatted} rechazadas`
      );
      await fetchAttendance(true);
    } catch (err: any) {
      toast.error(err.message || "Error al procesar horas extras");
    } finally {
      setProcessingDate(null);
    }
  };

  const handleCreateManualOvertime = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualOtDate || manualOtMinutes <= 0) {
      toast.error("Selecciona una fecha válida y minutos mayores a 0");
      return;
    }
    try {
      setSavingManualOt(true);
      const resReq = await fetch("/api/activity/overtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request",
          agentEmail: selectedEmail,
          agentName: selectedName || selectedEmail,
          date: manualOtDate,
          overtimeMinutes: manualOtMinutes,
          totalActiveMinutes: manualOtMinutes,
        }),
      });
      const dataReq = await resReq.json();
      if (!resReq.ok || !dataReq?.request?.id) {
        throw new Error(dataReq?.error || "Error al crear registro");
      }

      await fetch("/api/activity/overtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "review",
          id: dataReq.request.id,
          status: "approved",
          reviewedBy: "Administración",
          notes: manualOtNotes.trim() || "Autorizado manualmente",
        }),
      });

      toast.success("Tiempo extra registrado y aprobado en la bitácora.");
      setShowAddOtModal(false);
      await fetchAttendance(true);
    } catch (err: any) {
      toast.error(err.message || "No se pudo guardar el tiempo extra");
    } finally {
      setSavingManualOt(false);
    }
  };

  const handleExportCSV = () => {
    if (records.length === 0) {
      toast.warning("No hay registros en el período seleccionado para exportar");
      return;
    }
    const headers = [
      "Fecha",
      "Dia",
      "Dia Laboral",
      "Horario Programado",
      "Meta Horas",
      "Entrada Real",
      "Tardia (min)",
      "Salida Real",
      "Salida Anticipada (min)",
      "Jornada Cumplida (min)",
      "Tiempo Activo (min)",
      "Pausas/Descanso (min)",
      "Inactivo en Turno (min)",
      "Horas Extras (min)",
      "Horas Rojas 2x (min)",
      "Extra Diurna 1.5x (min)",
      "Equivalente Compensacion (min)",
      "Ventana Fuera de Horario",
      "Base Legal CR",
      "Estado Horas Extras",
      "Estado Asistencia",
    ];
    const rows = records.map((r) => [
      r.date,
      r.dayLabel,
      r.isWorkDay ? "SI" : "NO",
      r.isWorkDay ? `${r.scheduledStart} - ${r.scheduledEnd}` : "Libre",
      r.isWorkDay ? r.targetDailyHours : 0,
      r.firstLoginTime || "—",
      r.lateMinutes,
      r.lastLogoutTime || "—",
      r.earlyLeaveMinutes,
      r.workdayMinutes,
      r.activeMinutes,
      r.breakMinutes,
      r.idleMinutes,
      r.overtimeMinutes,
      r.offSchedule?.redMinutes || 0,
      r.offSchedule?.dayExtraMinutes || 0,
      r.offSchedule?.equivalentCompensationMinutes || 0,
      r.offSchedule?.segments?.length
        ? r.offSchedule.segments.map((s) => `${s.startHHMM}-${s.endHHMM} (${s.multiplier}x)`).join(" | ")
        : "—",
      r.offSchedule?.segments?.length
        ? Array.from(new Set(r.offSchedule.segments.map((s) => s.legalRef))).join(" ; ")
        : "—",
      r.overtimeStatus === "approved"
        ? "Aprobada"
        : r.overtimeStatus === "compensated"
        ? "Repone Inactividad"
        : r.overtimeStatus === "pending"
        ? "Pendiente"
        : r.overtimeStatus === "rejected"
        ? "Rechazada"
        : "Sin extras",
      r.status,
    ]);

    const csvContent =
      "\uFEFF" +
      [headers.join(","), ...rows.map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))].join(
        "\n"
      );
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `planilla-asistencia-${selectedEmail.split("@")[0]}-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Reporte de asistencia y horas extras exportado a CSV");
  };

  const quincenaPages = React.useMemo(() => {
    const monthNames = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
    const groups = new Map<string, { key: string; shortLabel: string; fullLabel: string; rows: AttendanceDayRecord[] }>();
    for (const r of records) {
      const [yStr, mStr, dStr] = (r.date || "").split("-");
      const y = parseInt(yStr, 10);
      const m = parseInt(mStr, 10);
      const d = parseInt(dStr, 10);
      if (!y || !m || !d) continue;
      const isFirstHalf = d <= 15;
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const key = `${yStr}-${mStr}-${isFirstHalf ? "1" : "2"}`;
      const mon = monthNames[(m - 1) % 12] || mStr;
      const shortLabel = isFirstHalf ? `1–15 ${mon}` : `16–${lastDay} ${mon}`;
      const fullLabel = `${isFirstHalf ? "1ra Quincena" : "2da Quincena"} ${mon} ${y} (${shortLabel})`;
      let g = groups.get(key);
      if (!g) {
        g = { key, shortLabel, fullLabel, rows: [] };
        groups.set(key, g);
      }
      g.rows.push(r);
    }
    return Array.from(groups.values());
  }, [records]);

  useEffect(() => {
    setCurrentPage(1);
  }, [periodPreset, selectedEmail, records.length]);

  const totalPages = Math.max(1, quincenaPages.length);
  const safePage = Math.min(currentPage, totalPages);
  const activeQuincena = quincenaPages[safePage - 1] || null;
  const activeBaseRows = activeQuincena ? activeQuincena.rows : records;

  const paginatedRecords = React.useMemo(() => {
    return activeBaseRows.filter((r) => {
      if (rowFilter === "worked") return r.activeMinutes > 0 || r.justifiedMinutes > 0;
      if (rowFilter === "late") return r.lateMinutes > 0;
      if (rowFilter === "overtime") return r.overtimeMinutes >= 5;
      if (rowFilter === "red_hours") return (r.offSchedule?.redMinutes || 0) >= 5;
      if (rowFilter === "absent") return r.status === "ausente" || r.earlyLeaveMinutes > 0;
      return true;
    });
  }, [activeBaseRows, rowFilter]);

  const displaySummary = React.useMemo(() => {
    if (activeQuincena && quincenaPages.length > 1) {
      return summarizeAttendanceRecords(activeQuincena.rows);
    }
    return summary;
  }, [activeQuincena, quincenaPages.length, summary]);

  const quincenaWindow = React.useMemo(() => getTwoQuincenasRangeCR(), []);

  return (
    <div className="space-y-6">
      {/* ── BARRA EJECUTIVA SUPERIOR DE NAVEGACIÓN INTERNA ── */}
      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        <div className="px-4 sm:px-5 border-b border-border/70 flex items-center justify-between gap-4 overflow-x-auto scrollbar-none">
          <div className="flex items-center gap-6 shrink-0">
            <button
              type="button"
              onClick={() => setActiveSubTab("asistencia")}
              className={`relative py-3 text-xs font-bold tracking-tight transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer focus:outline-none ${
                activeSubTab === "asistencia"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Calendar className={`h-3.5 w-3.5 ${activeSubTab === "asistencia" ? "text-brand-600 dark:text-brand-400" : ""}`} />
              <span>Bitácora de Jornada</span>
              {activeSubTab === "asistencia" && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand-600 dark:bg-brand-400" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab("horas_extras")}
              className={`relative py-3 text-xs font-bold tracking-tight transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer focus:outline-none ${
                activeSubTab === "horas_extras"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Timer className={`h-3.5 w-3.5 ${activeSubTab === "horas_extras" ? "text-amber-600 dark:text-amber-400" : ""}`} />
              <span>Horas Extras</span>
              {summary.totalOvertimePendingMin > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                  +{formatMin(summary.totalOvertimePendingMin)}
                </span>
              )}
              {activeSubTab === "horas_extras" && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-amber-600 dark:bg-amber-400" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab("horario")}
              className={`relative py-3 text-xs font-bold tracking-tight transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer focus:outline-none ${
                activeSubTab === "horario"
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Sliders className={`h-3.5 w-3.5 ${activeSubTab === "horario" ? "text-violet-600 dark:text-violet-400" : ""}`} />
              <span>Horario Asignado</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase ${
                  scheduleMeta.isCustom
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25"
                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25"
                }`}
              >
                {scheduleMeta.isCustom
                  ? scheduleMeta.useMixedSchedule
                    ? "Personalizado · Mixto"
                    : "Personalizado"
                  : "Global"}
              </span>
              {activeSubTab === "horario" && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-violet-600 dark:bg-violet-400" />
              )}
            </button>
          </div>
        </div>

        {/* Barra de Filtros y Acciones en 1 fila limpia */}
        {activeSubTab === "asistencia" && (
          <div className="px-4 sm:px-5 py-3 bg-muted/20 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center bg-muted/70 p-0.5 rounded-lg border border-border/80">
              {(
                [
                  { id: "7", label: "7 Días" },
                  { id: "15", label: "Quincena" },
                  { id: "30", label: "Mes (30d)" },
                  { id: "custom", label: "Rango" },
                ] as { id: PeriodPreset; label: string }[]
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriodPreset(p.id)}
                  className={`px-3 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                    periodPreset === p.id
                      ? "bg-card text-foreground shadow-xs border border-border/60"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => fetchAttendance(true)}
                disabled={refreshing}
                className="p-1.5 rounded-lg border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                title="Actualizar registros"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-brand-500" : ""}`} />
              </button>

              <button
                type="button"
                onClick={handleExportCSV}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground font-bold text-xs transition-colors cursor-pointer"
                title="Exportar hoja de tiempo a Excel / CSV"
              >
                <Download className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Exportar Planilla</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAddOtModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-500 text-white font-bold text-xs transition-colors cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Añadir Extra</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Selector de fechas personalizadas si eligió Rango */}
      {activeSubTab === "asistencia" && periodPreset === "custom" && (
        <div className="rounded-xl border border-border bg-card p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-bold text-foreground">
            <Calendar className="h-4 w-4 text-brand-500" />
            <span>Rango de consulta personalizado:</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background text-xs">
              <span className="text-muted-foreground font-semibold">Desde:</span>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="bg-transparent font-mono font-bold text-foreground focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background text-xs">
              <span className="text-muted-foreground font-semibold">Hasta:</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="bg-transparent font-mono font-bold text-foreground focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => fetchAttendance(false)}
              className="px-3.5 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              Consultar
            </button>
          </div>
        </div>
      )}

{/* ── CONTENIDO DE PESTAÑA 1: BITÁCORA COMPACTA DE JORNADA ── */}
      {activeSubTab === "asistencia" && (
        <div className="space-y-4">
          {/* 4 TARJETAS KPI INTERACTIVAS CON ACCESO DIRECTO A SUS DATOS */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => {
                setRowFilter((prev) => (prev === "worked" ? "all" : "worked"));
                document.getElementById("bitacora-tabla")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
              }}
              className={`group text-left rounded-xl border bg-card p-4 flex items-start justify-between gap-2 transition-all cursor-pointer hover:border-emerald-500/40 hover:shadow-xs ${
                rowFilter === "worked"
                  ? "border-emerald-500/60 ring-2 ring-emerald-500/15"
                  : "border-border"
              }`}
              title="Filtrar días laborados en la bitácora"
            >
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                  Puntualidad
                </span>
                <div className="flex items-baseline gap-1.5 mt-1">
                  <span className="text-2xl font-black tracking-tight tabular-nums text-emerald-600 dark:text-emerald-400">
                    {displaySummary.punctualityRate}%
                  </span>
                  <span className="text-[11px] font-semibold text-muted-foreground">
                    ({displaySummary.attendedDays}/{displaySummary.totalWorkDays}d)
                  </span>
                </div>
                <p className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1">
                  <span>{displaySummary.punctualDays} días cumplidos</span>
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold opacity-0 group-hover:opacity-100 transition-opacity">
                    · Ver →
                  </span>
                </p>
              </div>
              <div className="h-8 w-8 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 grid place-items-center shrink-0">
                <ShieldCheck className="h-4 w-4" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setRowFilter((prev) => (prev === "late" ? "all" : "late"));
                document.getElementById("bitacora-tabla")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
              }}
              className={`group text-left rounded-xl border bg-card p-4 flex items-start justify-between gap-2 transition-all cursor-pointer hover:border-amber-500/40 hover:shadow-xs ${
                rowFilter === "late"
                  ? "border-amber-500/60 ring-2 ring-amber-500/15"
                  : "border-border"
              }`}
              title="Filtrar llegadas tardías en la bitácora"
            >
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                  Entradas Tardías
                </span>
                <div className="flex items-baseline gap-1.5 mt-1">
                  <span
                    className={`text-2xl font-black tracking-tight tabular-nums ${
                      displaySummary.lateDaysCount > 0 ? "text-amber-600 dark:text-amber-400" : "text-foreground"
                    }`}
                  >
                    {displaySummary.lateDaysCount}
                  </span>
                  <span className="text-[11px] font-semibold text-muted-foreground">por reponer</span>
                </div>
                <p className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1">
                  <span>
                    {displaySummary.totalLateMinutes > 0
                      ? `${formatMin(displaySummary.totalLateMinutes)} acumulado`
                      : "Sin tardías pendientes"}
                  </span>
                  <span className="text-amber-600 dark:text-amber-400 font-semibold opacity-0 group-hover:opacity-100 transition-opacity">
                    · Filtrar →
                  </span>
                </p>
              </div>
              <div className="h-8 w-8 rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400 grid place-items-center shrink-0">
                <LogIn className="h-4 w-4" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setRowFilter((prev) => (prev === "absent" ? "all" : "absent"));
                document.getElementById("bitacora-tabla")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
              }}
              className={`group text-left rounded-xl border bg-card p-4 flex items-start justify-between gap-2 transition-all cursor-pointer hover:border-rose-500/40 hover:shadow-xs ${
                rowFilter === "absent"
                  ? "border-rose-500/60 ring-2 ring-rose-500/15"
                  : "border-border"
              }`}
              title="Filtrar ausencias y salidas anticipadas en la bitácora"
            >
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                  Incidencias
                </span>
                <div className="flex items-baseline gap-1.5 mt-1">
                  <span
                    className={`text-2xl font-black tracking-tight tabular-nums ${
                      displaySummary.earlyLeaveCount + displaySummary.absentDaysCount > 0
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-foreground"
                    }`}
                  >
                    {displaySummary.earlyLeaveCount + displaySummary.absentDaysCount}
                  </span>
                  <span className="text-[11px] font-semibold text-muted-foreground">eventos</span>
                </div>
                <p className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1">
                  <span>
                    {displaySummary.absentDaysCount} ausencias · {displaySummary.earlyLeaveCount} salidas antes
                  </span>
                  <span className="text-rose-600 dark:text-rose-400 font-semibold opacity-0 group-hover:opacity-100 transition-opacity">
                    · Ver →
                  </span>
                </p>
              </div>
              <div className="h-8 w-8 rounded-lg bg-rose-500/12 text-rose-600 dark:text-rose-400 grid place-items-center shrink-0">
                <LogOut className="h-4 w-4" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveSubTab("horas_extras")}
              className="group text-left rounded-xl border border-border bg-card p-4 flex items-start justify-between gap-2 transition-all cursor-pointer hover:border-violet-500/40 hover:shadow-xs"
              title="Ir a la gestión y aprobación de horas extras"
            >
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                  Horas Extras
                </span>
                <div className="flex items-baseline gap-1.5 mt-1">
                  <span className="text-2xl font-black tracking-tight tabular-nums text-violet-600 dark:text-violet-400">
                    +{formatMin(displaySummary.totalOvertimeApprovedMin)}
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                    aprob.
                  </span>
                </div>
                <p className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1">
                  <span>
                    {displaySummary.totalOvertimePendingMin > 0
                      ? `+${formatMin(displaySummary.totalOvertimePendingMin)} por autorizar`
                      : "Sin horas pendientes"}
                  </span>
                  <span className="text-violet-600 dark:text-violet-400 font-semibold opacity-0 group-hover:opacity-100 transition-opacity">
                    · Abrir →
                  </span>
                </p>
                {(displaySummary.totalRedHoursMinutes || 0) >= 5 && (
                  <p className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 mt-0.5 flex items-center gap-1">
                    <Moon className="h-2.5 w-2.5 shrink-0" />
                    <span>
                      Rojas 2×: {formatMin(displaySummary.totalRedHoursMinutes || 0)}
                      {" · "}Eq. {formatMin(displaySummary.totalEquivalentCompensationMinutes || 0)}
                    </span>
                  </p>
                )}
              </div>
              <div className="h-8 w-8 rounded-lg bg-violet-500/12 text-violet-600 dark:text-violet-400 grid place-items-center shrink-0">
                <Timer className="h-4 w-4" />
              </div>
            </button>
          </div>
          {/* ── TABLA COMPACTA SIN RECORTE HORIZONTAL ── */}
          <section id="bitacora-tabla" className="scroll-mt-4 rounded-2xl border border-border bg-card overflow-hidden">
            <div className="px-4 sm:px-5 py-3 border-b border-border/80 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-7 w-7 rounded-lg bg-brand-500/12 text-brand-600 dark:text-brand-400 grid place-items-center shrink-0">
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                </div>
                <div>
                  <h3 className="text-xs font-bold tracking-tight text-foreground">
                    Historial Diario de Entradas, Salidas y Horas Extras
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Cumplimiento de turno, descansos, vacaciones HR y tiempo fuera de jornada
                  </p>
                </div>
              </div>

              <div className="inline-flex items-center p-0.5 rounded-lg bg-muted/60 border border-border/80 gap-0.5 overflow-x-auto max-w-full shrink-0">
                {(
                  [
                    { id: "all", label: "Todos" },
                    { id: "worked", label: "Laborados" },
                    { id: "late", label: `Tardías (${displaySummary.lateDaysCount})` },
                    { id: "overtime", label: "Extras" },
                    ...((displaySummary.totalRedHoursMinutes || 0) >= 5
                      ? [{ id: "red_hours" as RowFilter, label: `Horas Rojas (${displaySummary.redHoursDaysCount || 0})` }]
                      : []),
                    { id: "absent", label: "Incidencias" },
                  ] as { id: RowFilter; label: string }[]
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setRowFilter(f.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer ${
                      rowFilter === f.id
                        ? "bg-card text-foreground shadow-xs border border-border/70"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <div className="p-10 text-center text-xs text-muted-foreground animate-pulse">
                Calculando bitácora de entradas, salidas y horas extras...
              </div>
            ) : paginatedRecords.length === 0 ? (
              <div className="p-10 text-center space-y-1.5">
                <Calendar className="h-7 w-7 text-muted-foreground/50 mx-auto" />
                <p className="text-xs font-bold text-foreground">
                  No hay registros para el filtro seleccionado
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Cambia el filtro superior o amplía el rango de fechas para revisar más jornadas.
                </p>
              </div>
            ) : (
              <>
                {/* Vista en tarjetas para móvil (< md) */}
                <div className="md:hidden divide-y divide-border/50">
                  {paginatedRecords.map((row) => {
                    const isProcessing = processingDate === row.date;
                    const targetMins = Math.round(row.targetDailyHours * 60);
                    const cleanTime = (t: string | null) =>
                      t ? t.replace(/\s*a\.\s*m\./i, " AM").replace(/\s*p\.\s*m\./i, " PM") : "—";
                    return (
                      <div key={`mob-awm-${row.date}`} className="p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex items-center justify-center w-8 h-7 rounded-lg font-bold text-[10px] border ${
                                row.isToday
                                  ? "bg-brand-500/15 text-brand-600 dark:text-brand-400 border-brand-500/30"
                                  : "bg-muted/60 text-foreground border-border/70"
                              }`}
                            >
                              {row.dayLabel}
                            </span>
                            <div>
                              <span className="font-bold text-xs text-foreground">{row.dateFormatted}</span>
                              {row.isToday && (
                                <span className="ml-1.5 px-1.5 py-0.2 rounded text-[9px] font-bold uppercase bg-brand-600 text-white">Hoy</span>
                              )}
                              <p className="text-[10px] font-mono text-muted-foreground">
                                {row.isWorkDay ? `${row.scheduledStart} – ${row.scheduledEnd}` : row.isHoliday ? row.holidayName || "Feriado" : "Día libre"}
                              </p>
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-muted text-foreground">
                            {row.status === "puntual" ? "Cumplida" : row.status === "en_curso" ? "En Curso" : row.status === "tardia" ? "Tardía" : row.status === "compensado" ? "Repuesta" : row.status === "vacaciones" ? "Vacaciones" : row.status === "permiso" ? "Permiso" : row.status === "dia_libre" ? "Libre" : row.status}
                          </span>
                        </div>

                        {row.firstLoginTime && (
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span>{cleanTime(row.firstLoginTime)} → {row.isToday && row.isShiftActive ? "En curso" : cleanTime(row.lastLogoutTime)}</span>
                            <span className="font-bold">Act {formatMin(row.activeMinutes)}{row.isWorkDay ? ` / ${formatMin(targetMins)}` : ""}</span>
                          </div>
                        )}

                        {(row.overtimeMinutes >= 5 || (row.offSchedule?.totalActiveOffScheduleMinutes || 0) >= 5) && (
                          <div className="space-y-1.5 pt-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-mono font-bold text-violet-600 dark:text-violet-300">
                                Extra +{formatMin(row.overtimeMinutes)} ({row.overtimeStatus})
                              </span>
                              {row.overtimeStatus === "pending" && (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    disabled={isProcessing}
                                    onClick={() => handleOvertimeDecision(row, "approved")}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold disabled:opacity-50"
                                  >
                                    Autorizar
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isProcessing}
                                    onClick={() => handleOvertimeDecision(row, "compensated")}
                                    className="px-2.5 py-1 rounded-lg bg-sky-600 text-white text-[11px] font-bold disabled:opacity-50"
                                  >
                                    Reponer
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isProcessing}
                                    onClick={() => handleOvertimeDecision(row, "rejected")}
                                    className="px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-600 text-[11px] font-bold disabled:opacity-50"
                                  >
                                    Rechazar
                                  </button>
                                </div>
                              )}
                            </div>
                            {row.offSchedule && row.offSchedule.redMinutes >= 5 && (
                              <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                                  <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                                  Horas Rojas 2× · {formatMin(row.offSchedule.redMinutes)}
                                </span>
                                {row.offSchedule.dayExtraMinutes >= 5 && (
                                  <span className="font-mono text-muted-foreground">
                                    + Diurna 1.5× {formatMin(row.offSchedule.dayExtraMinutes)}
                                  </span>
                                )}
                                <span className="font-mono font-semibold text-foreground/80">
                                  · Eq. {formatMin(row.offSchedule.equivalentCompensationMinutes)}
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border/80 text-[10px] uppercase font-bold tracking-wider text-muted-foreground">
                      <th className="py-2.5 pl-4 pr-2 whitespace-nowrap">Fecha</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">Turno / Regla</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">Entrada → Salida</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">Jornada y Tiempos</th>
                      <th className="py-2.5 px-2 whitespace-nowrap">Horas Extras</th>
                      <th className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {paginatedRecords.map((row) => {
                      const isProcessing = processingDate === row.date;
                      const targetMins = Math.round(row.targetDailyHours * 60);
                      const cleanTime = (t: string | null) =>
                        t ? t.replace(/\s*a\.\s*m\./i, " AM").replace(/\s*p\.\s*m\./i, " PM") : "—";
                      const format24ToAmPm = (hhmm: string) => {
                        if (!hhmm || !hhmm.includes(":")) return hhmm;
                        const [hStr, mStr] = hhmm.split(":");
                        const h = parseInt(hStr, 10);
                        if (isNaN(h)) return hhmm;
                        const suffix = h >= 12 ? "PM" : "AM";
                        const h12 = h % 12 === 0 ? 12 : h % 12;
                        return `${String(h12).padStart(2, "0")}:${mStr} ${suffix}`;
                      };

                      const isOffOrLeave = !row.isWorkDay && row.activeMinutes === 0;
                      const hasRedHours = (row.offSchedule?.redMinutes || 0) >= 5;

                      return (
                        <tr
                          key={row.date}
                          className={`transition-colors ${
                            hasRedHours
                              ? "border-l-2 border-l-rose-500/80 bg-rose-500/[0.03] hover:bg-rose-500/[0.06]"
                              : isOffOrLeave
                              ? "bg-muted/10 text-muted-foreground"
                              : "hover:bg-muted/20"
                          }`}
                        >
                          {/* 1. Fecha compacta */}
                          <td className="py-2.5 pl-4 pr-2 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span
                                className={`inline-flex items-center justify-center w-8 h-7 rounded-lg font-bold text-[10px] border shrink-0 ${
                                  row.isToday
                                    ? "bg-brand-500/15 text-brand-600 dark:text-brand-400 border-brand-500/30"
                                    : "bg-muted/60 text-foreground border-border/70"
                                }`}
                              >
                                {row.dayLabel}
                              </span>
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-foreground text-xs">{row.dateFormatted}</span>
                                  {row.isToday && (
                                    <span className="px-1.5 py-0.2 rounded text-[9px] font-bold uppercase bg-brand-600 text-white">
                                      Hoy
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] font-mono text-muted-foreground">
                                  {row.date}
                                </span>
                              </div>
                            </div>
                          </td>

                          {/* 2. Turno / Regla */}
                          <td className="py-2.5 px-2 whitespace-nowrap">
                            {row.status === "vacaciones" ? (
                              <span className="text-[11px] font-bold text-teal-600 dark:text-teal-400">
                                Vacaciones (HR)
                              </span>
                            ) : row.status === "permiso" ? (
                              <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                                Permiso Aprobado
                              </span>
                            ) : row.isHoliday ? (
                              <div>
                                <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 block">
                                  Feriado CR
                                </span>
                                <span className="text-[10px] text-muted-foreground truncate max-w-[130px] block">
                                  {row.holidayName}
                                </span>
                              </div>
                            ) : row.isWorkDay ? (
                              <div>
                                <span className="font-mono font-semibold text-foreground text-[11px] block">
                                  {format24ToAmPm(row.scheduledStart)} – {format24ToAmPm(row.scheduledEnd)}
                                </span>
                                <span className="text-[10px] text-muted-foreground block">
                                  Meta {row.targetDailyHours}h diarias
                                </span>
                                {row.leaveInfo?.status === "pending" && (
                                  <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 block">
                                    Solicitud HR pendiente
                                  </span>
                                )}
                              </div>
                            ) : (
                              <div className="space-y-0.5">
                                <span className="text-[11px] font-medium text-muted-foreground block">
                                  Día libre
                                </span>
                                {row.leaveInfo?.status === "pending" && (
                                  <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 block">
                                    Solicitud HR pendiente
                                  </span>
                                )}
                              </div>
                            )}
                          </td>

                          {/* 3. Entrada -> Salida en una columna limpia */}
                          <td className="py-2.5 px-2 whitespace-nowrap">
                            {row.firstLoginTime ? (
                              <div className="space-y-0.5">
                                <div className="font-mono font-semibold text-foreground text-[11px] flex items-center gap-1.5">
                                  <span>{cleanTime(row.firstLoginTime)}</span>
                                  <span className="text-muted-foreground">→</span>
                                  {row.isToday && row.isShiftActive ? (
                                    <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-bold">
                                      <span className="h-1.5 w-1.5 rounded-full bg-sky-500 animate-pulse" />
                                      En curso
                                    </span>
                                  ) : (
                                    <span>{cleanTime(row.lastLogoutTime)}</span>
                                  )}
                                </div>
                                {row.isWorkDay && (
                                  <div className="text-[10px] font-semibold flex items-center gap-2">
                                    {row.status === "compensado" ? (
                                      <span className="text-teal-600 dark:text-teal-400">
                                        Repuso +{formatMin(row.rawLateMinutes || 0)}
                                      </span>
                                    ) : row.lateMinutes > 0 ? (
                                      <span className="text-amber-600 dark:text-amber-400">
                                        Tardía +{formatMin(row.lateMinutes)}
                                      </span>
                                    ) : row.scheduleChangeDetected ? (
                                      <span className="text-sky-600 dark:text-sky-400">
                                        Cambio {(row.entryDeltaMinutes || 0) < 0 ? "-" : "+"}
                                        {formatMin(Math.abs(row.entryDeltaMinutes || 0))}
                                      </span>
                                    ) : (
                                      <span className="text-emerald-600 dark:text-emerald-400">Puntual</span>
                                    )}
                                    {!(row.isToday && row.isShiftActive) && row.earlyLeaveMinutes > 0 && (
                                      <span className="text-rose-600 dark:text-rose-400">
                                        · Salida -{formatMin(row.earlyLeaveMinutes)}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">
                                {row.status === "vacaciones" || row.status === "permiso"
                                  ? row.compensationDetail || "Justificado HR"
                                  : "—"}
                              </span>
                            )}
                          </td>

                          {/* 4. Jornada y Tiempos (sin micro-píldoras neón ilegibles) */}
                          <td className="py-2.5 px-2 min-w-[175px]">
                            {row.workdayMinutes > 0 || row.activeMinutes > 0 ? (
                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="font-mono font-bold text-foreground tabular-nums">
                                    {formatMin(row.workdayMinutes)}
                                    {row.isWorkDay && (
                                      <span className="text-muted-foreground font-normal">
                                        {" "}/ {formatMin(targetMins)}
                                      </span>
                                    )}
                                  </span>
                                  <span
                                    className={`font-mono font-bold tabular-nums ${
                                      row.compliancePercent >= 95
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : row.isToday && row.isShiftActive
                                        ? "text-sky-600 dark:text-sky-400"
                                        : "text-amber-600 dark:text-amber-400"
                                    }`}
                                  >
                                    {row.compliancePercent}%
                                  </span>
                                </div>
                                <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all ${
                                      row.compliancePercent >= 95
                                        ? "bg-emerald-500"
                                        : row.isToday && row.isShiftActive
                                        ? "bg-sky-500"
                                        : "bg-amber-500"
                                    }`}
                                    style={{ width: `${Math.min(100, row.compliancePercent)}%` }}
                                  />
                                </div>
                                <div className="text-[10px] font-mono text-muted-foreground">
                                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                    Act {formatMin(row.activeMinutes)}
                                  </span>
                                  {" · "}
                                  <span className="text-sky-700 dark:text-sky-400 font-semibold">
                                    Desc {formatMin(row.restBreakMinutes ?? row.breakMinutes)}
                                  </span>
                                  {(row.sanitaryMinutes ?? 0) > 0 && (
                                    <>
                                      {" · "}
                                      <span className="text-violet-700 dark:text-violet-400 font-semibold">
                                        San {formatMin(row.sanitaryMinutes ?? 0)}
                                      </span>
                                    </>
                                  )}
                                  {(row.idleMinutes > 0 || (row.compensatedIdleMinutes || 0) > 0) && (
                                    <>
                                      {" · "}
                                      <span className="text-amber-700 dark:text-amber-400 font-semibold">
                                        Inact {formatMin(row.idleMinutes)}
                                      </span>
                                      {(row.compensatedIdleMinutes || 0) > 0 && (
                                        <span className="text-sky-600 dark:text-sky-400 font-semibold ml-1">
                                          (-{formatMin(row.compensatedIdleMinutes || 0)} rep.)
                                        </span>
                                      )}
                                    </>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <span className="text-[11px] text-muted-foreground font-mono">—</span>
                            )}
                          </td>

                          {/* 5. Horas Extras y Horas Rojas CR (>= 5m para evitar ruido) */}
                          <td className="py-2.5 px-2 whitespace-nowrap">
                            {row.overtimeMinutes >= 5 || (row.offSchedule?.totalActiveOffScheduleMinutes || 0) >= 5 ? (
                              <div className="space-y-1">
                                <div className="inline-flex items-center gap-1.5">
                                  <span
                                    className={`font-mono font-bold text-xs tabular-nums ${
                                      hasRedHours
                                        ? "text-rose-700 dark:text-rose-300"
                                        : "text-violet-700 dark:text-violet-300"
                                    }`}
                                  >
                                    +{formatMin(row.overtimeMinutes)}
                                  </span>
                                  {row.overtimeStatus === "approved" && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                                      Autorizada
                                    </span>
                                  )}
                                  {row.overtimeStatus === "compensated" && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-500/12 text-sky-700 dark:text-sky-300" title={row.overtimeNotes || "Repone inactividad"}>
                                      Repone Inact.
                                    </span>
                                  )}
                                  {row.overtimeStatus === "pending" && (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={isProcessing}
                                        onClick={() => handleOvertimeDecision(row, "approved")}
                                        className="p-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white transition-colors cursor-pointer disabled:opacity-50"
                                        title="Autorizar horas extras"
                                      >
                                        <Check className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isProcessing}
                                        onClick={() => handleOvertimeDecision(row, "compensated")}
                                        className="p-1 rounded bg-sky-600 hover:bg-sky-500 text-white transition-colors cursor-pointer disabled:opacity-50"
                                        title="Reponer inactividad con estas horas extras"
                                      >
                                        <RefreshCw className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isProcessing}
                                        onClick={() => handleOvertimeDecision(row, "rejected")}
                                        className="p-1 rounded border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-50"
                                        title="Rechazar horas extras"
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    </div>
                                  )}
                                  {row.overtimeStatus === "rejected" && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-500/12 text-rose-700 dark:text-rose-300">
                                      Rechazada
                                    </span>
                                  )}
                                </div>

                                {row.offSchedule && (
                                  <div
                                    className="space-y-0.5"
                                    title={row.offSchedule.segments
                                      .map(
                                        (s) =>
                                          `${format24ToAmPm(s.startHHMM)}–${format24ToAmPm(s.endHHMM)} (${formatMin(s.minutes)}) · ${s.legalRef}`
                                      )
                                      .join("\n")}
                                  >
                                    {row.offSchedule.redMinutes >= 5 && (
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-500/12 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                                          <span className="h-1.5 w-1.5 rounded-full bg-rose-500 shrink-0" />
                                          Rojas 2× · {formatMin(row.offSchedule.redMinutes)}
                                        </span>
                                        {row.offSchedule.segments
                                          .filter((s) => s.multiplier === 2.0)
                                          .slice(0, 2)
                                          .map((s, idx) => (
                                            <span key={idx} className="text-[10px] font-mono text-muted-foreground">
                                              {format24ToAmPm(s.startHHMM)}–{format24ToAmPm(s.endHHMM)}
                                            </span>
                                          ))}
                                      </div>
                                    )}
                                    {row.offSchedule.dayExtraMinutes >= 5 && (
                                      <div className="text-[10px] font-mono text-muted-foreground">
                                        Diurna 1.5× · {formatMin(row.offSchedule.dayExtraMinutes)}
                                        {row.offSchedule.segments
                                          .filter((s) => s.multiplier === 1.5)
                                          .slice(0, 1)
                                          .map((s, idx) => (
                                            <span key={idx}>
                                              {" "}({format24ToAmPm(s.startHHMM)}–{format24ToAmPm(s.endHHMM)})
                                            </span>
                                          ))}
                                      </div>
                                    )}
                                    {row.offSchedule.equivalentCompensationMinutes >= 5 && (
                                      <div className="text-[10px] font-mono font-semibold text-foreground/75">
                                        Eq. compensación: {formatMin(row.offSchedule.equivalentCompensationMinutes)}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] text-muted-foreground font-mono">—</span>
                            )}
                          </td>

                          {/* 6. Estado compacto siempre visible sin corte */}
                          <td className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap">
                            {row.status === "vacaciones" && (
                              <span
                                title={row.compensationDetail || "Vacaciones aprobadas en Acción de Personal"}
                                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-teal-500/12 text-teal-700 dark:text-teal-300"
                              >
                                Vacaciones HR
                              </span>
                            )}
                            {row.status === "permiso" && (
                              <span
                                title={row.compensationDetail || "Permiso aprobado en Acción de Personal"}
                                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-500/12 text-indigo-700 dark:text-indigo-300"
                              >
                                Permiso HR
                              </span>
                            )}
                            {row.status === "compensado" && (
                              <span
                                title={row.compensationDetail || "Tardía repuesta"}
                                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-teal-500/12 text-teal-700 dark:text-teal-300"
                              >
                                Repuesta
                              </span>
                            )}
                            {row.status === "puntual" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                                Cumplida
                              </span>
                            )}
                            {row.status === "en_curso" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-500/12 text-sky-700 dark:text-sky-300">
                                En Curso
                              </span>
                            )}
                            {row.status === "tardia" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/12 text-amber-700 dark:text-amber-300">
                                {row.isToday && row.isShiftActive ? "En Curso · Tardía" : "Con Tardía"}
                              </span>
                            )}
                            {row.status === "salida_anticipada" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/12 text-rose-700 dark:text-rose-300">
                                Anticipada
                              </span>
                            )}
                            {row.status === "justificado" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-500/12 text-indigo-700 dark:text-indigo-300">
                                Justificado
                              </span>
                            )}
                            {row.status === "extra_dia_libre" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-violet-500/12 text-violet-700 dark:text-violet-300">
                                Extra Libre
                              </span>
                            )}
                            {row.status === "ausente" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/12 text-rose-700 dark:text-rose-300">
                                Sin Registro
                              </span>
                            )}
                            {row.status === "dia_libre" && (
                              <span className="text-[11px] font-semibold text-muted-foreground">
                                {row.isHoliday ? "Feriado" : "Libre"}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}

            {activeBaseRows.length > 0 && activeQuincena && (
              <div className="px-4 sm:px-5 py-2.5 border-t border-border/70 bg-muted/20 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[11px] text-muted-foreground">
                  <span className="font-bold text-foreground">{activeQuincena.fullLabel}</span> ·{" "}
                  {paginatedRecords.length} de {activeBaseRows.length} días
                </span>

                {totalPages > 1 && (
                  <div className="inline-flex items-center gap-1 flex-wrap">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted text-[11px] font-bold text-foreground disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed transition-colors"
                    >
                      Anterior
                    </button>
                    {quincenaPages.map((qGroup, idx) => {
                      const pNum = idx + 1;
                      return (
                        <button
                          key={qGroup.key}
                          type="button"
                          onClick={() => setCurrentPage(pNum)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                            safePage === pNum
                              ? "bg-brand-600 text-white"
                              : "border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {qGroup.shortLabel}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted text-[11px] font-bold text-foreground disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed transition-colors"
                    >
                      Siguiente
                    </button>
                  </div>
                )}
              </div>
            )}          </section>
        </div>
      )}
      {/* ── CONTENIDO DE PESTAÑA 2: APROBACIÓN E HISTORIAL DE HORAS EXTRAS ── */}
      {activeSubTab === "horas_extras" && (
        <AgentOvertimeCard
          agentEmail={selectedEmail}
          agentName={selectedName}
          days={periodPreset === "custom" || periodPreset === "15" ? undefined : periodPreset}
          startDate={periodPreset === "custom" ? customStart : periodPreset === "15" ? quincenaWindow.startDate : undefined}
          endDate={periodPreset === "custom" ? customEnd : periodPreset === "15" ? quincenaWindow.endDate : undefined}
          onOvertimeUpdated={() => fetchAttendance(true)}
        />
      )}

      {/* ── CONTENIDO DE PESTAÑA 3: CONFIGURACIÓN DE HORARIO DE TRABAJO ── */}
      {activeSubTab === "horario" && (
        <AgentScheduleCard agentEmail={selectedEmail} agentName={selectedName} />
      )}

      {/* ── MODAL PARA AÑADIR TIEMPO EXTRA MANUAL ── */}
      {showAddOtModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-brand-500/15 text-brand-400 grid place-items-center">
                  <Plus className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-foreground">
                    Registrar y Autorizar Horas Extras
                  </h3>
                  <p className="text-[11px] text-muted-foreground">{selectedName || selectedEmail}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAddOtModal(false)}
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
                  value={manualOtDate}
                  onChange={(e) => setManualOtDate(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-border bg-background text-sm font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/40"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground block">
                  Tiempo Extra (en minutos)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={15}
                    max={720}
                    step={15}
                    value={manualOtMinutes}
                    onChange={(e) => setManualOtMinutes(Number(e.target.value) || 0)}
                    className="flex-1 px-3.5 py-2 rounded-xl border border-border bg-background text-sm font-mono font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/40"
                    required
                  />
                  {[30, 60, 120, 180].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setManualOtMinutes(m)}
                      className={`px-2.5 py-2 rounded-xl border text-xs font-mono font-bold transition-all cursor-pointer ${
                        manualOtMinutes === m
                          ? "bg-brand-500 text-white border-brand-500"
                          : "bg-muted/50 text-muted-foreground border-border hover:text-foreground"
                      }`}
                    >
                      {formatMin(m)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground block">Motivo / Observación</label>
                <input
                  type="text"
                  value={manualOtNotes}
                  onChange={(e) => setManualOtNotes(e.target.value)}
                  placeholder="Ej. Cierre de casos urgentes fuera de turno"
                  className="w-full px-3.5 py-2 rounded-xl border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/40"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddOtModal(false)}
                  className="px-4 py-2 rounded-xl border border-border text-xs font-bold text-muted-foreground hover:text-foreground"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingManualOt}
                  className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {savingManualOt ? "Guardando..." : "Guardar y Autorizar"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
