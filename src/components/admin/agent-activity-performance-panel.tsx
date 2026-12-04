"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  PauseCircle,
  Coffee,
  Droplets,
  Calendar,
  RefreshCw,
  Clock,
  FileText,
  ArrowUpRight,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import type {
  AttendanceDayRecord,
  AttendanceSummary,
  AgentSmartInsights,
  PeriodCalendarStatus,
} from "@/lib/schedule-engine";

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
  const [resolvedWindow, setResolvedWindow] = useState<{ start: string; end: string }>({
    start: todayCR.slice(0, 8) + "01",
    end: todayCR,
  });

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
  const activeRecords = records.filter(
    (r) =>
      r.activeMinutes > 0 ||
      r.idleMinutes > 0 ||
      r.breakMinutes > 0 ||
      r.justifiedMinutes > 0 ||
      r.isToday
  );

  return (
    <section className="rounded-2xl border border-border bg-card overflow-hidden">
      {/* Header + Barra Compacta de Filtros de Tiempo */}
      <div className="p-4 sm:p-5 border-b border-border/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-xl bg-brand-500/15 border border-brand-500/30 text-brand-500 grid place-items-center shrink-0">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-black text-foreground tracking-tight">
                Actividad, Descansos y Variaciones de Horario
              </h2>
              <span className="text-[10px] font-mono text-muted-foreground bg-muted px-2 py-0.5 rounded-md">
                {resolvedWindow.start} → {resolvedWindow.end}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Desglose de actividad, inactividad, descansos, pausas sanitarias y justificaciones de {agentName}.
            </p>
          </div>
        </div>

        {/* Selector de Filtros: Por Día | Por Mes | 7d | 15d | Rango */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex items-center rounded-xl border border-border bg-muted/40 p-1">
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
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  mode === opt.id
                    ? "bg-card text-foreground shadow-xs border border-border/80"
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
              className="px-2.5 py-1 rounded-xl border border-border bg-background text-xs font-mono font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/40"
            />
          )}

          {mode === "month" && (
            <input
              type="month"
              value={selectedMonth}
              max={todayCR.slice(0, 7)}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-2.5 py-1 rounded-xl border border-border bg-background text-xs font-mono font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/40"
            />
          )}

          {mode === "range" && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={rangeStart}
                max={todayCR}
                onChange={(e) => setRangeStart(e.target.value)}
                className="px-2 py-1 rounded-xl border border-border bg-background text-[11px] font-mono font-bold text-foreground"
              />
              <span className="text-[11px] text-muted-foreground">–</span>
              <input
                type="date"
                value={rangeEnd}
                min={rangeStart}
                max={todayCR}
                onChange={(e) => setRangeEnd(e.target.value)}
                className="px-2 py-1 rounded-xl border border-border bg-background text-[11px] font-mono font-bold text-foreground"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => fetchActivity(true)}
            disabled={refreshing}
            title="Actualizar métricas"
            className="p-1.5 rounded-xl border border-border bg-background hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-brand-500" : ""}`} />
          </button>

          <Link
            href={`/admin/horario?tab=asistencia&agent=${encodeURIComponent(agentEmail)}`}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-border bg-background hover:bg-muted text-[11px] font-bold text-foreground transition-colors"
          >
            Control de Horario
            <ArrowUpRight className="h-3 w-3" />
          </Link>
        </div>
      </div>

      {/* Contenido Principal */}
      <div className="p-4 sm:p-5 space-y-5">
        {loading ? (
          <div className="py-10 text-center text-xs text-muted-foreground animate-pulse">
            Cargando métricas de actividad y control de horario...
          </div>
        ) : (
          <>
            {/* Indicador de Días Faltantes y Feriados */}
            {periodCalendar && (
              <div className="rounded-xl border border-border/80 bg-muted/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <Calendar className="h-3.5 w-3.5 text-brand-500 shrink-0" />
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
                  {periodCalendar.remainingHolidaysInMonth.length > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[10px] font-bold">
                      {periodCalendar.remainingHolidaysInMonth.length === 1
                        ? `1 feriado descontado: ${periodCalendar.remainingHolidaysInMonth[0].name} (${periodCalendar.remainingHolidaysInMonth[0].dateFormatted})`
                        : `${periodCalendar.remainingHolidaysInMonth.length} feriados descontados este mes`}
                    </span>
                  )}
                  {periodCalendar.nextHoliday && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/25 text-sky-400 text-[10px] font-bold">
                      {periodCalendar.nextHoliday.daysUntil === 0
                        ? `Hoy es feriado: ${periodCalendar.nextHoliday.name}`
                        : `Próximo feriado: ${periodCalendar.nextHoliday.name} en ${periodCalendar.nextHoliday.daysUntil}d (${periodCalendar.nextHoliday.dateFormatted})`}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* 4 Tarjetas Compactas: Actividad | Inactividad | Descanso | Pausas Sanitarias */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                    Actividad
                  </span>
                  <Activity className="h-3.5 w-3.5 text-emerald-500" />
                </div>
                <p className="text-2xl font-black text-emerald-500 tabular-nums mt-1">
                  {fmtMin(totals.active)}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  {totals.grandTotal > 0
                    ? `${Math.round((totals.active / totals.grandTotal) * 100)}% del tiempo registrado`
                    : "Sin tiempo activo"}
                </p>
              </div>

              <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                    Inactividad
                  </span>
                  <PauseCircle className="h-3.5 w-3.5 text-amber-500" />
                </div>
                <p className="text-2xl font-black text-amber-500 tabular-nums mt-1">
                  {fmtMin(totals.idle)}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  {totals.grandTotal > 0
                    ? `${Math.round((totals.idle / totals.grandTotal) * 100)}% del tiempo registrado`
                    : "Sin inactividad"}
                </p>
              </div>

              <div className="rounded-xl border border-sky-500/25 bg-sky-500/5 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                    Tiempo Descanso
                  </span>
                  <Coffee className="h-3.5 w-3.5 text-sky-500" />
                </div>
                <p className="text-2xl font-black text-sky-500 tabular-nums mt-1">
                  {fmtMin(totals.rest)}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  Almuerzo y descansos de turno
                </p>
              </div>

              <div className="rounded-xl border border-violet-500/25 bg-violet-500/5 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                    Pausas Sanitarias
                  </span>
                  <Droplets className="h-3.5 w-3.5 text-violet-400" />
                </div>
                <p className="text-2xl font-black text-violet-400 tabular-nums mt-1">
                  {fmtMin(totals.sanitary)}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  Registradas por categoría sanitaria
                </p>
              </div>
            </div>

            {/* Grid 2 columnas: Desglose diario + Variaciones/Justificaciones de Horario */}
            <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
              {/* Tabla compacta diaria (3 cols) */}
              <div className="xl:col-span-3 rounded-xl border border-border/80 bg-background/40 overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-border/60 flex items-center justify-between">
                  <span className="text-[11px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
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
                  <div className="overflow-x-auto max-h-[290px]">
                    <table className="w-full text-left text-[11px] border-collapse">
                      <thead className="sticky top-0 bg-card/95 backdrop-blur-xs border-b border-border text-[9px] uppercase font-black tracking-wider text-muted-foreground">
                        <tr>
                          <th className="py-2 px-3">Fecha</th>
                          <th className="py-2 px-2">Entrada / Salida</th>
                          <th className="py-2 px-2 text-emerald-500">Act.</th>
                          <th className="py-2 px-2 text-amber-500">Inact.</th>
                          <th className="py-2 px-2 text-sky-500">Desc.</th>
                          <th className="py-2 px-2 text-violet-400">Sanit.</th>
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
                            <td className="py-2 px-2 font-mono font-bold text-emerald-500">
                              {fmtMin(r.activeMinutes)}
                            </td>
                            <td className="py-2 px-2 font-mono text-amber-500">
                              {fmtMin(r.idleMinutes)}
                            </td>
                            <td className="py-2 px-2 font-mono text-sky-500">
                              {fmtMin(r.restBreakMinutes ?? r.breakMinutes)}
                            </td>
                            <td className="py-2 px-2 font-mono text-violet-400">
                              {fmtMin(r.sanitaryMinutes ?? 0)}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              {r.status === "compensado" ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-400 text-[10px] font-bold">
                                  <CheckCircle2 className="h-2.5 w-2.5" /> Repuso
                                </span>
                              ) : r.status === "tardia" ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px] font-bold">
                                  <AlertTriangle className="h-2.5 w-2.5" /> +{r.lateMinutes}m
                                </span>
                              ) : r.status === "en_curso" ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 text-[10px] font-bold">
                                  <Clock className="h-2.5 w-2.5" /> Activo
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[10px] font-bold">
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
                  <span className="text-[11px] font-black uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5 text-sky-500" />
                    Variaciones y Justificaciones ({variationLogs.length})
                  </span>
                </div>

                {variationLogs.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground my-auto">
                    Sin variaciones de horario, reposiciones ni horas extras registradas en este período.
                  </div>
                ) : (
                  <div className="divide-y divide-border/40 overflow-y-auto max-h-[290px]">
                    {variationLogs.map((v) => (
                      <div key={v.id} className="p-3 space-y-1 hover:bg-muted/20">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-foreground">
                            {v.dayLabel} {v.dateFormatted} · {v.summary}
                          </span>
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-muted text-muted-foreground shrink-0">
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
          </>
        )}
      </div>
    </section>
  );
}
