"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  PauseCircle,
  Coffee,
  Droplets,
  Calendar,
  RefreshCw,
  Clock,
  FileText,
  CheckCircle2,
  AlertTriangle,
  BarChart3,
  Check,
  X,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import type {
  AttendanceDayRecord,
  AttendanceSummary,
  AgentSmartInsights,
  PeriodCalendarStatus,
} from "@/lib/schedule-engine";

interface ManualTaskOption {
  id: string;
  label: string;
  category?: string;
  subcategory?: string | null;
}

type TimeFilterMode = "day" | "month" | "7" | "15" | "range";

function getTodayCRClient(): string {
  try {
    return new Date().toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function getMonthBounds(ym: string, todayCR: string): { start: string; end: string } {
  const [yStr, mStr] = (ym || todayCR.slice(0, 7)).split("-");
  const y = parseInt(yStr, 10) || new Date().getFullYear();
  const m = parseInt(mStr, 10) || new Date().getMonth() + 1;
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const monthEnd = `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const end = monthEnd > todayCR && ym === todayCR.slice(0, 7) ? todayCR : monthEnd;
  return { start, end };
}

function fmtMin(m: number): string {
  const v = Math.max(0, Math.round(m || 0));
  if (v === 0) return "0m";
  const h = Math.floor(v / 60);
  const rem = v % 60;
  if (h === 0) return `${rem}m`;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

function cleanTime(t: string | null): string {
  if (!t) return "—";
  return t.replace(/\s*a\.\s*m\./i, " AM").replace(/\s*p\.\s*m\./i, " PM");
}

export function AgentActivityPerformancePanel({
  agentEmail,
  agentName,
}: {
  agentEmail: string;
  agentName: string;
}) {
  const todayCR = useMemo(() => getTodayCRClient(), []);
  const [mode, setMode] = useState<TimeFilterMode>("month");
  const [selectedDay, setSelectedDay] = useState<string>(todayCR);
  const [selectedMonth, setSelectedMonth] = useState<string>(todayCR.slice(0, 7));
  const [rangeStart, setRangeStart] = useState<string>(todayCR.slice(0, 8) + "01");
  const [rangeEnd, setRangeEnd] = useState<string>(todayCR);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [records, setRecords] = useState<AttendanceDayRecord[]>([]);
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [insights, setInsights] = useState<AgentSmartInsights | null>(null);
  const [periodCalendar, setPeriodCalendar] = useState<PeriodCalendarStatus | null>(null);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [resolvedWindow, setResolvedWindow] = useState<{ start: string; end: string }>({
    start: todayCR.slice(0, 8) + "01",
    end: todayCR,
  });

  // Justificación administrativa masiva inline desde tarjeta Inactividad
  const [showJustifyPanel, setShowJustifyPanel] = useState<boolean>(false);
  const [manualTasks, setManualTasks] = useState<ManualTaskOption[]>([]);
  const [selectedJustDates, setSelectedJustDates] = useState<Set<string>>(new Set());
  const [justTask, setJustTask] = useState<string>("");
  const [justReason, setJustReason] = useState<string>("");
  const [savingJust, setSavingJust] = useState<boolean>(false);

  const fetchActivity = useCallback(
    async (force = false) => {
      if (!agentEmail) return;
      try {
        if (!summary) setLoading(true);
        setRefreshing(true);

        const params = new URLSearchParams({ agent: agentEmail });
        if (force) params.set("force", "true");

        if (mode === "day") {
          const d = selectedDay || todayCR;
          params.set("startDate", d);
          params.set("endDate", d);
        } else if (mode === "month") {
          const b = getMonthBounds(selectedMonth, todayCR);
          params.set("startDate", b.start);
          params.set("endDate", b.end);
        } else if (mode === "range") {
          const s = rangeStart || todayCR;
          const e = rangeEnd && rangeEnd >= s ? rangeEnd : s;
          params.set("startDate", s);
          params.set("endDate", e);
        } else {
          params.set("days", mode);
        }

        const res = await fetch(`/api/activity/attendance?${params.toString()}`);
        const json = await res.json();
        if (json?.success) {
          setRecords(Array.isArray(json.records) ? json.records : []);
          setSummary(json.summary || null);
          setInsights(json.insights || null);
          setPeriodCalendar(json.periodCalendar || null);
          if (json.startDate && json.endDate) {
            setResolvedWindow({ start: json.startDate, end: json.endDate });
          }
        }
      } catch (e) {
        console.error("[AgentActivityPerformancePanel] Error:", e);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [agentEmail, mode, selectedDay, selectedMonth, rangeStart, rangeEnd, todayCR] // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    fetchActivity(false);
  }, [fetchActivity]);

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

  const idleDays = useMemo(
    () =>
      [...records]
        .filter((r) => (r.idleMinutes || 0) > 0)
        .sort((a, b) => a.date.localeCompare(b.date)),
    [records]
  );

  useEffect(() => {
    setSelectedJustDates(new Set(idleDays.map((d) => d.date)));
    if (idleDays.length === 0) setShowJustifyPanel(false);
  }, [idleDays]);

  const selectedIdleMinutes = useMemo(
    () =>
      idleDays
        .filter((d) => selectedJustDates.has(d.date))
        .reduce((acc, d) => acc + (d.idleMinutes || 0), 0),
    [idleDays, selectedJustDates]
  );

  const toggleJustDate = (date: string) => {
    setSelectedJustDates((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  };

  const handleBulkJustifyIdle = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetDays = idleDays.filter((d) => selectedJustDates.has(d.date));
    if (targetDays.length === 0) {
      toast.error("Seleccioná al menos un día con inactividad para justificar.");
      return;
    }
    const matchedTask = manualTasks.find((t) => t.label === justTask);
    const reasonText = justReason.trim() || matchedTask?.label || "Justificación administrativa de inactividad";
    const detailSuffix = justTask && justReason.trim() ? ` — ${justReason.trim()}` : "";
    const mainLabel = justTask || reasonText;

    setSavingJust(true);
    try {
      const batchPayloads = targetDays.map((day) => {
        const createdAt =
          day.date === todayCR
            ? new Date().toISOString()
            : `${day.date}T12:00:00-06:00`;
        return {
          agent_email: agentEmail,
          agent_name: agentName || agentEmail,
          action: `Justificación Manual: ${mainLabel}${detailSuffix} (${day.date}) (${day.idleMinutes} min)`,
          category: "Justificación Manual",
          duration_ms: day.idleMinutes * 60 * 1000,
          created_at: createdAt,
          metadata: {
            justification: true,
            manual_justification: true,
            bulk_admin: true,
            reason: mainLabel,
            detail: justReason.trim(),
            task: matchedTask?.label || mainLabel,
            date: day.date,
            minutes: day.idleMinutes,
            original_category: matchedTask?.category || "Gestión del Taller",
            subcategory: matchedTask?.subcategory || undefined,
          },
        };
      });

      const res = await fetch("/api/activity/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batch_justifications: batchPayloads }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "No se pudo guardar la justificación");
      }

      toast.success(`Justificados ${fmtMin(selectedIdleMinutes)} en ${targetDays.length} día(s).`);
      setShowJustifyPanel(false);
      setJustReason("");
      await fetchActivity(true);
    } catch (err: any) {
      toast.error(err?.message || "Error al justificar inactividad");
    } finally {
      setSavingJust(false);
    }
  };

  const totals = useMemo(() => {
    const active = summary?.totalActiveMinutes ?? records.reduce((a, r) => a + r.activeMinutes, 0);
    const idle = summary?.totalIdleMinutes ?? records.reduce((a, r) => a + r.idleMinutes, 0);
    const rest =
      summary?.totalRestBreakMinutes ??
      records.reduce((a, r) => a + (r.restBreakMinutes ?? r.breakMinutes), 0);
    const sanitary =
      summary?.totalSanitaryMinutes ?? records.reduce((a, r) => a + (r.sanitaryMinutes ?? 0), 0);
    const grandTotal = active + idle + rest + sanitary;
    return { active, idle, rest, sanitary, grandTotal };
  }, [summary, records]);

  const variationLogs = insights?.variationLogs || [];
  const activeRecords = useMemo(
    () =>
      records.filter(
        (r) =>
          r.activeMinutes > 0 ||
          r.idleMinutes > 0 ||
          r.breakMinutes > 0 ||
          r.justifiedMinutes > 0 ||
          r.status === "vacaciones" ||
          r.status === "permiso" ||
          r.isToday
      ),
    [records]
  );

  // Serie cronológica (más antiguo -> más reciente) para la gráfica
  const chartSeries = useMemo(() => {
    const chron = [...records].reverse();
    const withDataOrWorkday = chron.filter(
      (r) =>
        r.isWorkDay ||
        r.status === "vacaciones" ||
        r.status === "permiso" ||
        r.activeMinutes > 0 ||
        r.idleMinutes > 0 ||
        r.breakMinutes > 0
    );
    return withDataOrWorkday.length > 0 ? withDataOrWorkday : chron;
  }, [records]);

  const maxDayTotalMin = useMemo(() => {
    let maxVal = 60;
    for (const r of chartSeries) {
      const sum =
        r.activeMinutes +
        (r.restBreakMinutes ?? r.breakMinutes) +
        (r.sanitaryMinutes ?? 0) +
        r.idleMinutes;
      const req = r.requiredDailyMinutes || 0;
      maxVal = Math.max(maxVal, sum, req);
    }
    return Math.ceil(maxVal / 60) * 60;
  }, [chartSeries]);

  const inspectedRecord = useMemo(() => {
    if (!hoveredDate) return activeRecords[0] || null;
    return chartSeries.find((r) => r.date === hoveredDate) || activeRecords[0] || null;
  }, [hoveredDate, chartSeries, activeRecords]);

  // Segmentos Donut SVG
  const donutSegments = useMemo(() => {
    const t = totals.grandTotal;
    const radius = 52;
    const circumference = 2 * Math.PI * radius;
    const items = [
      { key: "active", label: "Tiempo Activo", value: totals.active, color: "#10b981", textClass: "text-emerald-600 dark:text-emerald-400", dotClass: "bg-emerald-500" },
      { key: "rest", label: "Descanso", value: totals.rest, color: "#0ea5e9", textClass: "text-sky-600 dark:text-sky-400", dotClass: "bg-sky-500" },
      { key: "sanitary", label: "Pausa Sanitaria", value: totals.sanitary, color: "#8b5cf6", textClass: "text-violet-600 dark:text-violet-400", dotClass: "bg-violet-500" },
      { key: "idle", label: "Inactividad", value: totals.idle, color: "#f59e0b", textClass: "text-amber-600 dark:text-amber-400", dotClass: "bg-amber-500" },
    ];
    let cumulativeOffset = 0;
    return items.map((it) => {
      const pct = t > 0 ? it.value / t : 0;
      const dashLen = pct * circumference;
      const offset = -cumulativeOffset;
      cumulativeOffset += dashLen;
      return {
        ...it,
        pct: Math.round(pct * 100),
        dashArray: `${dashLen} ${circumference}`,
        dashOffset: offset,
      };
    });
  }, [totals]);

  return (
    <section className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
      {/* Cabecera en 2 bandas limpias sin compresión de columnas */}
      <div className="px-5 py-4 border-b border-border/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-brand-500/12 border border-brand-500/25 text-brand-600 dark:text-brand-400 grid place-items-center shrink-0">
            <BarChart3 className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-foreground tracking-tight truncate">
              Actividad, Descansos y Variaciones de Horario
            </h2>
            <p className="text-[11px] text-muted-foreground truncate">
              Tiempo activo, inactividad, descansos y pausas sanitarias de {agentName}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => fetchActivity(true)}
            disabled={refreshing}
            title="Actualizar métricas"
            className="p-1.5 rounded-lg border border-border bg-background hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-brand-500" : ""}`} />
          </button>
        </div>
      </div>

      {/* Barra dedicada de Filtros de Tiempo (1 sola fila limpia) */}
      <div className="px-5 py-2.5 bg-muted/20 border-b border-border/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center rounded-lg border border-border bg-muted/60 p-0.5">
            {(
              [
                { id: "day", label: "Por Día" },
                { id: "month", label: "Por Mes" },
                { id: "7", label: "7d" },
                { id: "15", label: "15d" },
                { id: "range", label: "Rango" },
              ] as { id: TimeFilterMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                  mode === opt.id
                    ? "bg-card text-foreground shadow-xs border border-border/60"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {mode === "day" && (
            <input
              type="date"
              value={selectedDay}
              max={todayCR}
              onChange={(e) => setSelectedDay(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-border bg-card text-xs font-mono font-bold text-foreground focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
          )}

          {mode === "month" && (
            <input
              type="month"
              value={selectedMonth}
              max={todayCR.slice(0, 7)}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-border bg-card text-xs font-mono font-bold text-foreground focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
          )}

          {mode === "range" && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={rangeStart}
                max={todayCR}
                onChange={(e) => setRangeStart(e.target.value)}
                className="px-2 py-1 rounded-lg border border-border bg-card text-[11px] font-mono font-bold text-foreground"
              />
              <span className="text-[11px] text-muted-foreground">–</span>
              <input
                type="date"
                value={rangeEnd}
                min={rangeStart}
                max={todayCR}
                onChange={(e) => setRangeEnd(e.target.value)}
                className="px-2 py-1 rounded-lg border border-border bg-card text-[11px] font-mono font-bold text-foreground"
              />
            </div>
          )}
        </div>

        <span className="text-[11px] font-mono font-semibold text-muted-foreground bg-card border border-border/70 px-2.5 py-1 rounded-lg whitespace-nowrap">
          {resolvedWindow.start} → {resolvedWindow.end}
        </span>
      </div>

      {/* Contenido */}
      <div className="p-5 space-y-5">
        {loading ? (
          <div className="py-12 text-center text-xs text-muted-foreground animate-pulse">
            Cargando gráficas de actividad, descansos y variaciones de horario...
          </div>
        ) : (
          <>
            {/* Indicador de Días Faltantes y Feriados */}
            {periodCalendar && (
              <div className="rounded-xl border border-border/80 bg-muted/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <Calendar className="h-3.5 w-3.5 text-brand-600 dark:text-brand-400 shrink-0" />
                  <span className="font-bold text-foreground">
                    {periodCalendar.monthLabel}:{" "}
                    {periodCalendar.remainingWorkDaysInMonth === 1
                      ? "Falta 1 día hábil"
                      : `Faltan ${periodCalendar.remainingWorkDaysInMonth} días hábiles`}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    ({periodCalendar.elapsedWorkDaysInMonth}/{periodCalendar.totalWorkDaysInMonth} laborales ·{" "}
                    {periodCalendar.remainingRestDaysInMonth} libres restantes)
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {(periodCalendar.approvedLeaveDaysRemaining ?? 0) > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-teal-500/12 border border-teal-500/25 text-teal-700 dark:text-teal-300 text-[10px] font-bold">
                      {periodCalendar.approvedLeaveDaysRemaining} día(s) vacaciones/permiso HR
                    </span>
                  )}
                  {periodCalendar.remainingHolidaysInMonth.length > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-500/12 border border-amber-500/25 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                      {periodCalendar.remainingHolidaysInMonth.length === 1
                        ? `1 feriado descontado: ${periodCalendar.remainingHolidaysInMonth[0].name} (${periodCalendar.remainingHolidaysInMonth[0].dateFormatted})`
                        : `${periodCalendar.remainingHolidaysInMonth.length} feriados descontados este mes`}
                    </span>
                  )}
                  {periodCalendar.nextHoliday && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-sky-500/12 border border-sky-500/25 text-sky-700 dark:text-sky-300 text-[10px] font-bold">
                      {periodCalendar.nextHoliday.daysUntil === 0
                        ? `Hoy es feriado: ${periodCalendar.nextHoliday.name}`
                        : `Próximo feriado: ${periodCalendar.nextHoliday.name} en ${periodCalendar.nextHoliday.daysUntil}d (${periodCalendar.nextHoliday.dateFormatted})`}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* 4 Tarjetas KPI Limpias */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-border bg-background/60 p-3.5 flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Tiempo Activo
                  </span>
                  <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                    {fmtMin(totals.active)}
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-0.5">
                    {totals.grandTotal > 0
                      ? `${Math.round((totals.active / totals.grandTotal) * 100)}% del total`
                      : "Sin actividad"}
                  </p>
                </div>
                <div className="h-7 w-7 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 grid place-items-center shrink-0">
                  <Activity className="h-3.5 w-3.5" />
                </div>
              </div>

              <div
                onClick={() => {
                  if (totals.idle > 0) setShowJustifyPanel((v) => !v);
                }}
                role={totals.idle > 0 ? "button" : undefined}
                tabIndex={totals.idle > 0 ? 0 : undefined}
                onKeyDown={(e) => {
                  if (totals.idle > 0 && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    setShowJustifyPanel((v) => !v);
                  }
                }}
                title={totals.idle > 0 ? "Justificar inactividad acumulada del período" : undefined}
                className={`group rounded-xl border bg-background/60 p-3.5 flex items-start justify-between gap-2 transition-all ${
                  totals.idle > 0 ? "cursor-pointer hover:border-amber-500/50 hover:shadow-xs" : ""
                } ${
                  showJustifyPanel
                    ? "border-amber-500/60 ring-2 ring-amber-500/15"
                    : "border-border"
                }`}
              >
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Inactividad
                  </span>
                  <p className="text-2xl font-black text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                    {fmtMin(totals.idle)}
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-1.5 flex-wrap">
                    <span>
                      {totals.grandTotal > 0
                        ? `${Math.round((totals.idle / totals.grandTotal) * 100)}% del total`
                        : "Sin inactividad"}
                    </span>
                    {totals.idle > 0 && (
                      <span className="text-amber-600 dark:text-amber-400 font-bold group-hover:underline">
                        · {showJustifyPanel ? "Ocultar" : "Justificar todo →"}
                      </span>
                    )}
                  </p>
                </div>
                <div className="h-7 w-7 rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400 grid place-items-center shrink-0">
                  <PauseCircle className="h-3.5 w-3.5" />
                </div>
              </div>

              <div className="rounded-xl border border-border bg-background/60 p-3.5 flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Descanso
                  </span>
                  <p className="text-2xl font-black text-sky-600 dark:text-sky-400 tabular-nums mt-0.5">
                    {fmtMin(totals.rest)}
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-0.5">Almuerzo y breaks</p>
                </div>
                <div className="h-7 w-7 rounded-lg bg-sky-500/12 text-sky-600 dark:text-sky-400 grid place-items-center shrink-0">
                  <Coffee className="h-3.5 w-3.5" />
                </div>
              </div>

              <div className="rounded-xl border border-border bg-background/60 p-3.5 flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Pausas Sanitarias
                  </span>
                  <p className="text-2xl font-black text-violet-600 dark:text-violet-400 tabular-nums mt-0.5">
                    {fmtMin(totals.sanitary)}
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-0.5">Categoría sanitaria</p>
                </div>
                <div className="h-7 w-7 rounded-lg bg-violet-500/12 text-violet-600 dark:text-violet-400 grid place-items-center shrink-0">
                  <Droplets className="h-3.5 w-3.5" />
                </div>
              </div>
            </div>

            {/* Panel compacto inline para justificar inactividad acumulada de una sola vez */}
            {showJustifyPanel && idleDays.length > 0 && (
              <form
                onSubmit={handleBulkJustifyIdle}
                className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <ShieldCheck className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="text-xs font-bold text-foreground">
                      Justificar Inactividad del Período
                    </span>
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                      {fmtMin(selectedIdleMinutes)} en {selectedJustDates.size}/{idleDays.length} día(s)
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedJustDates(new Set(idleDays.map((d) => d.date)))}
                      className="font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      Todos
                    </button>
                    <span className="text-muted-foreground">·</span>
                    <button
                      type="button"
                      onClick={() => setSelectedJustDates(new Set())}
                      className="font-semibold text-muted-foreground hover:text-foreground hover:underline cursor-pointer"
                    >
                      Ninguno
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowJustifyPanel(false)}
                      className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer ml-1"
                      title="Cerrar"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {idleDays.map((d) => {
                    const checked = selectedJustDates.has(d.date);
                    return (
                      <button
                        key={d.date}
                        type="button"
                        onClick={() => toggleJustDate(d.date)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono font-semibold transition-all cursor-pointer ${
                          checked
                            ? "bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-200"
                            : "bg-background/60 border-border text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <span
                          className={`h-3.5 w-3.5 rounded border grid place-items-center ${
                            checked ? "bg-amber-600 border-amber-600 text-white" : "border-border"
                          }`}
                        >
                          {checked && <Check className="h-2.5 w-2.5" />}
                        </span>
                        <span>{d.dateFormatted}</span>
                        <span className="font-bold">· {fmtMin(d.idleMinutes)}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={justTask}
                    onChange={(e) => setJustTask(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground font-medium focus:outline-none focus:ring-1 focus:ring-amber-500 max-w-[230px]"
                    aria-label="Tarea manual"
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
                    value={justReason}
                    onChange={(e) => setJustReason(e.target.value)}
                    placeholder="Comentario / motivo de justificación (ej. Capacitación, soporte en taller, fallo tracker)..."
                    className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                  <button
                    type="submit"
                    disabled={savingJust || selectedIdleMinutes <= 0}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {savingJust ? "Justificando..." : `Justificar ${fmtMin(selectedIdleMinutes)}`}
                  </button>
                </div>
              </form>
            )}

            {/* ── GRÁFICA VISUAL INTERACTIVA (BARRAS APILADAS POR DÍA + DONUT PROPORCIONAL) ── */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Gráfica de Barras Apiladas (8 columnas) */}
              <div className="lg:col-span-8 rounded-xl border border-border bg-background/50 p-4 flex flex-col justify-between gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-foreground">
                      {chartSeries.length <= 1
                        ? "Comparativa del Día por Categoría"
                        : `Gráfica Diaria de Tiempos (${chartSeries.length} días)`}
                    </h3>
                    {inspectedRecord && (
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        <span className="font-semibold text-foreground">
                          {inspectedRecord.dayLabel} {inspectedRecord.dateFormatted}:
                        </span>{" "}
                        {inspectedRecord.status === "vacaciones" || inspectedRecord.status === "permiso" ? (
                          <span className="font-bold text-teal-600 dark:text-teal-400">
                            {inspectedRecord.status === "vacaciones" ? "Vacaciones aprobadas (HR)" : "Permiso aprobado (HR)"}
                            {inspectedRecord.compensationDetail ? ` · ${inspectedRecord.compensationDetail}` : ""}
                          </span>
                        ) : (
                          <>
                            Activo <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">{fmtMin(inspectedRecord.activeMinutes)}</span> ·{" "}
                            Descanso <span className="font-mono font-bold text-sky-600 dark:text-sky-400">{fmtMin(inspectedRecord.restBreakMinutes ?? inspectedRecord.breakMinutes)}</span> ·{" "}
                            Sanitaria <span className="font-mono font-bold text-violet-600 dark:text-violet-400">{fmtMin(inspectedRecord.sanitaryMinutes ?? 0)}</span> ·{" "}
                            Inact. <span className="font-mono font-bold text-amber-600 dark:text-amber-400">{fmtMin(inspectedRecord.idleMinutes)}</span>
                          </>
                        )}
                      </p>
                    )}
                  </div>

                  {/* Leyenda Compacta */}
                  <div className="flex items-center gap-3 text-[10px] font-semibold text-muted-foreground flex-wrap">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-xs bg-emerald-500" /> Activo
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-xs bg-sky-500" /> Descanso
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-xs bg-violet-500" /> Sanitaria
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-xs bg-amber-500" /> Inactivo
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-xs bg-teal-400" /> Vacaciones/HR
                    </span>
                  </div>
                </div>

                {chartSeries.length === 0 || totals.grandTotal === 0 ? (
                  <div className="h-44 grid place-items-center text-xs text-muted-foreground">
                    Sin actividad registrada para graficar en este rango.
                  </div>
                ) : chartSeries.length === 1 ? (
                  /* Modo 1 solo día: barras horizontales comparativas de precisión */
                  <div className="space-y-3 py-2">
                    {[
                      { label: "Tiempo Activo", min: totals.active, color: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400" },
                      { label: "Descanso", min: totals.rest, color: "bg-sky-500", text: "text-sky-600 dark:text-sky-400" },
                      { label: "Pausas Sanitarias", min: totals.sanitary, color: "bg-violet-500", text: "text-violet-600 dark:text-violet-400" },
                      { label: "Inactividad", min: totals.idle, color: "bg-amber-500", text: "text-amber-600 dark:text-amber-400" },
                    ].map((bar) => {
                      const pct = totals.grandTotal > 0 ? Math.round((bar.min / totals.grandTotal) * 100) : 0;
                      const widthPct = maxDayTotalMin > 0 ? Math.min(100, Math.round((bar.min / maxDayTotalMin) * 100)) : pct;
                      return (
                        <div key={bar.label} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-foreground">{bar.label}</span>
                            <span className={`font-mono font-bold tabular-nums ${bar.text}`}>
                              {fmtMin(bar.min)} ({pct}%)
                            </span>
                          </div>
                          <div className="h-3 w-full rounded-full bg-muted overflow-hidden">
                            <div
                              className={`h-full ${bar.color} rounded-full transition-all duration-300`}
                              style={{ width: `${Math.max(bar.min > 0 ? 3 : 0, widthPct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  /* Modo multi-día: barras apiladas interactivas */
                  <div className="relative pt-2">
                    <div className="flex items-end gap-1.5 h-44 border-b border-border/80 pb-1 px-1">
                      {chartSeries.map((r) => {
                        const restMin = r.restBreakMinutes ?? r.breakMinutes;
                        const sanMin = r.sanitaryMinutes ?? 0;
                        const hActive = (r.activeMinutes / maxDayTotalMin) * 100;
                        const hRest = (restMin / maxDayTotalMin) * 100;
                        const hSan = (sanMin / maxDayTotalMin) * 100;
                        const hIdle = (r.idleMinutes / maxDayTotalMin) * 100;
                        const isHovered = hoveredDate === r.date;
                        const daySum = r.activeMinutes + restMin + sanMin + r.idleMinutes;

                        return (
                          <div
                            key={r.date}
                            onMouseEnter={() => setHoveredDate(r.date)}
                            onMouseLeave={() => setHoveredDate(null)}
                            className={`flex-1 min-w-[14px] h-full flex flex-col justify-end items-center gap-0.5 group cursor-pointer rounded-t-md transition-colors ${
                              isHovered ? "bg-muted/50" : "hover:bg-muted/30"
                            }`}
                          >
                            <div className="w-full max-w-[26px] h-full flex flex-col justify-end overflow-hidden rounded-t-md">
                              {r.status === "vacaciones" || r.status === "permiso" ? (
                                <div
                                  title={r.compensationDetail || "Vacaciones / Permiso HR"}
                                  className="w-full h-3 rounded-t-sm bg-teal-400/80 border-t-2 border-teal-500"
                                />
                              ) : daySum === 0 ? (
                                <div className="w-full h-1 rounded-full bg-muted/60" />
                              ) : (
                                <>
                                  {hIdle > 0 && (
                                    <div
                                      className="w-full bg-amber-500 transition-all"
                                      style={{ height: `${Math.max(1.5, hIdle)}%` }}
                                    />
                                  )}
                                  {hSan > 0 && (
                                    <div
                                      className="w-full bg-violet-500 transition-all"
                                      style={{ height: `${Math.max(1.5, hSan)}%` }}
                                    />
                                  )}
                                  {hRest > 0 && (
                                    <div
                                      className="w-full bg-sky-500 transition-all"
                                      style={{ height: `${Math.max(1.5, hRest)}%` }}
                                    />
                                  )}
                                  {hActive > 0 && (
                                    <div
                                      className="w-full bg-emerald-500 transition-all"
                                      style={{ height: `${Math.max(2, hActive)}%` }}
                                    />
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between px-1 pt-1.5 text-[10px] font-mono text-muted-foreground">
                      <span>{chartSeries[0]?.dateFormatted}</span>
                      <span>
                        Escala máx: {Math.round(maxDayTotalMin / 60)}h
                      </span>
                      <span>{chartSeries[chartSeries.length - 1]?.dateFormatted}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Gráfica Donut SVG de Proporciones (4 columnas) */}
              <div className="lg:col-span-4 rounded-xl border border-border bg-background/50 p-4 flex flex-col justify-between gap-3">
                <h3 className="text-xs font-bold text-foreground">Proporción Total del Período</h3>

                <div className="flex items-center justify-center my-1">
                  <div className="relative h-36 w-36">
                    <svg className="h-36 w-36 -rotate-90" viewBox="0 0 132 132">
                      <circle
                        cx="66"
                        cy="66"
                        r="52"
                        fill="none"
                        className="stroke-muted/40"
                        strokeWidth="15"
                      />
                      {totals.grandTotal > 0 &&
                        donutSegments.map((seg) =>
                          seg.value > 0 ? (
                            <circle
                              key={seg.key}
                              cx="66"
                              cy="66"
                              r="52"
                              fill="none"
                              stroke={seg.color}
                              strokeWidth="15"
                              strokeDasharray={seg.dashArray}
                              strokeDashoffset={seg.dashOffset}
                            />
                          ) : null
                        )}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                      <span className="text-lg font-black text-foreground tabular-nums leading-tight">
                        {fmtMin(totals.grandTotal)}
                      </span>
                      <span className="text-[10px] font-semibold text-muted-foreground">
                        Registrado
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {donutSegments.map((seg) => (
                    <div key={seg.key} className="flex items-center justify-between text-[11px]">
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground font-medium">
                        <span className={`h-2 w-2 rounded-full ${seg.dotClass}`} />
                        {seg.label}
                      </span>
                      <span className={`font-mono font-bold tabular-nums ${seg.textClass}`}>
                        {fmtMin(seg.value)} · {seg.pct}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Panel compacto inline para justificar inactividad acumulada de una sola vez */}
            {showJustifyPanel && idleDays.length > 0 && (
              <form
                onSubmit={handleBulkJustifyIdle}
                className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <ShieldCheck className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="text-xs font-bold text-foreground">
                      Justificar Inactividad del Período
                    </span>
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                      {fmtMin(selectedIdleMinutes)} en {selectedJustDates.size}/{idleDays.length} día(s)
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedJustDates(new Set(idleDays.map((d) => d.date)))}
                      className="font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      Todos
                    </button>
                    <span className="text-muted-foreground">·</span>
                    <button
                      type="button"
                      onClick={() => setSelectedJustDates(new Set())}
                      className="font-semibold text-muted-foreground hover:text-foreground hover:underline cursor-pointer"
                    >
                      Ninguno
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowJustifyPanel(false)}
                      className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer ml-1"
                      title="Cerrar"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {idleDays.map((d) => {
                    const checked = selectedJustDates.has(d.date);
                    return (
                      <button
                        key={d.date}
                        type="button"
                        onClick={() => toggleJustDate(d.date)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono font-semibold transition-all cursor-pointer ${
                          checked
                            ? "bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-200"
                            : "bg-background/60 border-border text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <span
                          className={`h-3.5 w-3.5 rounded border grid place-items-center ${
                            checked ? "bg-amber-600 border-amber-600 text-white" : "border-border"
                          }`}
                        >
                          {checked && <Check className="h-2.5 w-2.5" />}
                        </span>
                        <span>{d.dateFormatted}</span>
                        <span className="font-bold">· {fmtMin(d.idleMinutes)}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={justTask}
                    onChange={(e) => setJustTask(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground font-medium focus:outline-none focus:ring-1 focus:ring-amber-500 max-w-[230px]"
                    aria-label="Tarea manual"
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
                    value={justReason}
                    onChange={(e) => setJustReason(e.target.value)}
                    placeholder="Comentario / motivo de justificación (ej. Capacitación, soporte en taller, fallo tracker)..."
                    className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                  <button
                    type="submit"
                    disabled={savingJust || selectedIdleMinutes <= 0}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {savingJust ? "Justificando..." : `Justificar ${fmtMin(selectedIdleMinutes)}`}
                  </button>
                </div>
              </form>
            )}

            {/* Grid 2 columnas: Desglose diario + Variaciones/Justificaciones de Horario */}
            <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
              {/* Tabla compacta diaria (3 cols) */}
              <div className="xl:col-span-3 rounded-xl border border-border/80 bg-background/40 overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-border/60 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-brand-500" />
                    Detalle por Jornada ({activeRecords.length})
                  </span>
                  {summary && (
                    <span className="text-[10px] font-bold text-muted-foreground">
                      Puntualidad {summary.punctualityRate}% · Meta {summary.dailyGoalComplianceRate}%
                    </span>
                  )}
                </div>

                {activeRecords.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    No hay registros de actividad en el rango seleccionado.
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[270px]">
                    <table className="w-full text-left text-[11px] border-collapse">
                      <thead className="sticky top-0 bg-card/95 backdrop-blur-xs border-b border-border text-[9px] uppercase font-black tracking-wider text-muted-foreground">
                        <tr>
                          <th className="py-2 px-3">Fecha</th>
                          <th className="py-2 px-2">Entrada / Salida</th>
                          <th className="py-2 px-2 text-emerald-600 dark:text-emerald-400">Act.</th>
                          <th className="py-2 px-2 text-amber-600 dark:text-amber-400">Inact.</th>
                          <th className="py-2 px-2 text-sky-600 dark:text-sky-400">Desc.</th>
                          <th className="py-2 px-2 text-violet-600 dark:text-violet-400">Sanit.</th>
                          <th className="py-2 px-3 text-right">Estado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40">
                        {activeRecords.map((r) => (
                          <tr key={r.date} className="hover:bg-muted/20">
                            <td className="py-2 px-3 whitespace-nowrap font-bold text-foreground">
                              {r.dayLabel} {r.dateFormatted}
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap font-mono text-[10px] text-muted-foreground">
                              {cleanTime(r.firstLoginTime)} →{" "}
                              {r.isToday && r.isShiftActive ? "En curso" : cleanTime(r.lastLogoutTime)}
                            </td>
                            <td className="py-2 px-2 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                              {fmtMin(r.activeMinutes)}
                            </td>
                            <td className="py-2 px-2 font-mono text-amber-600 dark:text-amber-400">
                              {fmtMin(r.idleMinutes)}
                            </td>
                            <td className="py-2 px-2 font-mono text-sky-600 dark:text-sky-400">
                              {fmtMin(r.restBreakMinutes ?? r.breakMinutes)}
                            </td>
                            <td className="py-2 px-2 font-mono text-violet-600 dark:text-violet-400">
                              {fmtMin(r.sanitaryMinutes ?? 0)}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              {r.status === "vacaciones" ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 text-[10px] font-bold">
                                  Vacaciones
                                </span>
                              ) : r.status === "permiso" ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">
                                  Permiso HR
                                </span>
                              ) : r.status === "compensado" ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 text-[10px] font-bold">
                                  <CheckCircle2 className="h-2.5 w-2.5" /> Repuso
                                </span>
                              ) : r.status === "tardia" ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                                  <AlertTriangle className="h-2.5 w-2.5" /> +{r.lateMinutes}m
                                </span>
                              ) : r.status === "en_curso" ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-700 dark:text-sky-300 text-[10px] font-bold">
                                  <Clock className="h-2.5 w-2.5" /> Activo
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                                  Cumplida
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Variaciones, Logs y Justificaciones de Horario (2 cols) */}
              <div className="xl:col-span-2 rounded-xl border border-border/80 bg-background/40 overflow-hidden flex flex-col">
                <div className="px-3.5 py-2.5 border-b border-border/60 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5 text-sky-500" />
                    Variaciones y Justificaciones ({variationLogs.length})
                  </span>
                </div>

                {variationLogs.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground my-auto">
                    Sin variaciones de horario, reposiciones ni horas extras registradas en este período.
                  </div>
                ) : (
                  <div className="divide-y divide-border/40 overflow-y-auto max-h-[270px]">
                    {variationLogs.map((v) => (
                      <div key={v.id} className="p-3 space-y-1 hover:bg-muted/20">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-foreground">
                            {v.dayLabel} {v.dateFormatted} · {v.summary}
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-muted text-muted-foreground shrink-0">
                            {v.statusLabel}
                          </span>
                        </div>
                        <p className="text-[10px] text-muted-foreground leading-snug">
                          {v.justification}
                        </p>
                        <div className="text-[9px] font-mono text-muted-foreground/80">
                          Turno: {v.scheduledWindow} · Real: {v.actualWindow}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Panel compacto inline para justificar inactividad acumulada de una sola vez */}
            {showJustifyPanel && idleDays.length > 0 && (
              <form
                onSubmit={handleBulkJustifyIdle}
                className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <ShieldCheck className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="text-xs font-bold text-foreground">
                      Justificar Inactividad del Período
                    </span>
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                      {fmtMin(selectedIdleMinutes)} en {selectedJustDates.size}/{idleDays.length} día(s)
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedJustDates(new Set(idleDays.map((d) => d.date)))}
                      className="font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      Todos
                    </button>
                    <span className="text-muted-foreground">·</span>
                    <button
                      type="button"
                      onClick={() => setSelectedJustDates(new Set())}
                      className="font-semibold text-muted-foreground hover:text-foreground hover:underline cursor-pointer"
                    >
                      Ninguno
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowJustifyPanel(false)}
                      className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer ml-1"
                      title="Cerrar"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {idleDays.map((d) => {
                    const checked = selectedJustDates.has(d.date);
                    return (
                      <button
                        key={d.date}
                        type="button"
                        onClick={() => toggleJustDate(d.date)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono font-semibold transition-all cursor-pointer ${
                          checked
                            ? "bg-amber-500/15 border-amber-500/40 text-amber-800 dark:text-amber-200"
                            : "bg-background/60 border-border text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <span
                          className={`h-3.5 w-3.5 rounded border grid place-items-center ${
                            checked ? "bg-amber-600 border-amber-600 text-white" : "border-border"
                          }`}
                        >
                          {checked && <Check className="h-2.5 w-2.5" />}
                        </span>
                        <span>{d.dateFormatted}</span>
                        <span className="font-bold">· {fmtMin(d.idleMinutes)}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={justTask}
                    onChange={(e) => setJustTask(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground font-medium focus:outline-none focus:ring-1 focus:ring-amber-500 max-w-[230px]"
                    aria-label="Tarea manual"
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
                    value={justReason}
                    onChange={(e) => setJustReason(e.target.value)}
                    placeholder="Comentario / motivo de justificación (ej. Capacitación, soporte en taller, fallo tracker)..."
                    className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                  <button
                    type="submit"
                    disabled={savingJust || selectedIdleMinutes <= 0}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {savingJust ? "Justificando..." : `Justificar ${fmtMin(selectedIdleMinutes)}`}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </section>
  );
}
