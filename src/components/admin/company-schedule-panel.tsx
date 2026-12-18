"use client";

import React, { useState, useEffect } from "react";
import {
  Clock,
  CheckCircle2,
  Calendar,
  CalendarOff,
  Sparkles,
  Briefcase,
  SlidersHorizontal,
  Plus,
  Trash2,
  Save,
} from "lucide-react";
import { toast } from "sonner";
import {
  HolidayItem,
  getCostaRicaHolidays,
  normalizeHolidays,
  getCurrentYearCR,
  getDateStrCR,
} from "@/lib/cr-holidays";

const DAYS_LIST = [
  { id: 1, label: "Lun", full: "Lunes" },
  { id: 2, label: "Mar", full: "Martes" },
  { id: 3, label: "Mié", full: "Miércoles" },
  { id: 4, label: "Jue", full: "Jueves" },
  { id: 5, label: "Vie", full: "Viernes" },
  { id: 6, label: "Sáb", full: "Sábado" },
  { id: 0, label: "Dom", full: "Domingo" },
];

export function CompanySchedulePanel() {
  const [scheduleStart, setScheduleStart] = useState<string>("08:00");
  const [scheduleEnd, setScheduleEnd] = useState<string>("17:00");
  const [scheduleEnabled, setScheduleEnabled] = useState<boolean>(true);
  const [workDays, setWorkDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [targetDailyHours, setTargetDailyHours] = useState<number>(10);
  const [toleranceMinutes, setToleranceMinutes] = useState<number>(3);
  const [holidays, setHolidays] = useState<HolidayItem[]>(() => getCostaRicaHolidays(getCurrentYearCR()));
  const [addingHoliday, setAddingHoliday] = useState<boolean>(false);
  const [newHolidayDate, setNewHolidayDate] = useState<string>("");
  const [newHolidayName, setNewHolidayName] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [savedSuccess, setSavedSuccess] = useState<boolean>(false);

  useEffect(() => {
    fetch("/api/activity/schedule")
      .then((r) => r.json())
      .then((data) => {
        if (data?.success) {
          if (data.scheduleStart) setScheduleStart(data.scheduleStart);
          if (data.scheduleEnd) setScheduleEnd(data.scheduleEnd);
          if (data.scheduleEnabled !== undefined) setScheduleEnabled(Boolean(data.scheduleEnabled));
          if (Array.isArray(data.workDays) && data.workDays.length > 0) setWorkDays(data.workDays);
          if (data.targetDailyHours) setTargetDailyHours(Number(data.targetDailyHours));
          if (data.toleranceMinutes) setToleranceMinutes(Number(data.toleranceMinutes));
          if (Array.isArray(data.holidays)) setHolidays(normalizeHolidays(data.holidays));
        }
      })
      .catch((err) => console.error("Error loading schedule:", err))
      .finally(() => setLoading(false));
  }, []);

  const handleToggleDay = (id: number) => {
    setWorkDays((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((d) => d !== id);
      }
      return [...prev, id].sort((a, b) => a - b);
    });
  };

  const handlePresetDays = (type: "lv" | "ls" | "all") => {
    if (type === "lv") setWorkDays([1, 2, 3, 4, 5]);
    if (type === "ls") setWorkDays([1, 2, 3, 4, 5, 6]);
    if (type === "all") setWorkDays([1, 2, 3, 4, 5, 6, 0]);
  };

  const handlePresetHours = (start: string, end: string) => {
    setScheduleStart(start);
    setScheduleEnd(end);
  };

  const handleCalculateDailyFromSchedule = () => {
    const parseMin = (t: string) => {
      const parts = (t || "").split(":");
      return (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
    };
    const diffMin = Math.max(0, parseMin(scheduleEnd) - parseMin(scheduleStart));
    const effectiveMin = diffMin > 300 ? diffMin - 60 : diffMin;
    const hours = Math.round((effectiveMin / 60) * 2) / 2;
    setTargetDailyHours(Math.max(1, Math.min(16, hours)));
  };

  const persistSchedule = async (overrides?: { holidays?: HolidayItem[]; toastMessage?: string }) => {
    setSaving(true);
    try {
      const res = await fetch("/api/activity/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scheduleStart,
          scheduleEnd,
          scheduleEnabled,
          workDays,
          targetDailyHours,
          toleranceMinutes,
          holidays: overrides?.holidays ?? holidays,
        }),
      });

      if (res.ok) {
        setSavedSuccess(true);
        toast.success(overrides?.toastMessage || "Rango de horario operativo guardado con éxito en el servidor");
        try {
          localStorage.setItem("sekunet_activity_schedule_start", scheduleStart);
          localStorage.setItem("sekunet_activity_schedule_end", scheduleEnd);
          localStorage.setItem("sekunet_activity_schedule_enabled", String(scheduleEnabled));
          localStorage.setItem("sekunet_activity_target_daily_hours", String(targetDailyHours));
          localStorage.setItem("sekunet_activity_tolerance_minutes", String(toleranceMinutes));
          window.dispatchEvent(new Event("storage"));
        } catch {}
        setTimeout(() => setSavedSuccess(false), 3000);
      } else {
        toast.error("Error al guardar la configuración");
      }
    } catch (e: any) {
      toast.error(e.message || "Error al conectar con el servidor");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleHoliday = (id: string) => {
    const nextHolidays = holidays.map((h) => (h.id === id ? { ...h, enabled: !h.enabled } : h));
    setHolidays(nextHolidays);
    void persistSchedule({ holidays: nextHolidays, toastMessage: "Feriados guardados en el servidor" });
  };

  const handleUpdateHolidayDate = (id: string, nextDate: string) => {
    if (!nextDate) return;
    const nextHolidays = holidays
      .map((h) => (h.id === id ? { ...h, date: nextDate } : h))
      .sort((a, b) => a.date.localeCompare(b.date));
    setHolidays(nextHolidays);
    void persistSchedule({ holidays: nextHolidays, toastMessage: "Fecha de feriado guardada en el servidor" });
  };

  const handleHolidayPreset = (mode: "all" | "mandatory") => {
    const nextHolidays = holidays.map((h) => ({
      ...h,
      enabled: mode === "all" ? true : h.mandatory || Boolean(h.isCustom),
    }));
    setHolidays(nextHolidays);
    void persistSchedule({ holidays: nextHolidays, toastMessage: "Preset de feriados guardado en el servidor" });
  };

  const handleAddCustomHoliday = () => {
    const cleanName = newHolidayName.trim();
    if (!newHolidayDate || !cleanName) {
      toast.error("Indicá la fecha y el nombre del día festivo");
      return;
    }
    if (newHolidayDate < getDateStrCR()) {
      toast.error("La fecha especial no puede ser anterior a hoy");
      return;
    }
    const item: HolidayItem = {
      id: `custom-${newHolidayDate}-${Date.now().toString(36)}`,
      name: cleanName,
      date: newHolidayDate,
      enabled: true,
      mandatory: false,
      isCustom: true,
    };
    const nextHolidays = [...holidays, item].sort((a, b) => a.date.localeCompare(b.date));
    setHolidays(nextHolidays);
    setNewHolidayDate("");
    setNewHolidayName("");
    setAddingHoliday(false);
    void persistSchedule({ holidays: nextHolidays, toastMessage: `Feriado "${cleanName}" guardado en el servidor` });
  };

  const handleRemoveCustomHoliday = (id: string) => {
    const nextHolidays = holidays.filter((h) => h.id !== id);
    setHolidays(nextHolidays);
    void persistSchedule({ holidays: nextHolidays, toastMessage: "Feriado eliminado del servidor" });
  };

  const handleSave = () => persistSchedule();

  const currentYearCR = getCurrentYearCR();
  const todayCR = getDateStrCR();
  const activeHolidaysCount = holidays.filter((h) => h.enabled).length;
  const todayHoliday = holidays.find((h) => h.enabled && h.date === todayCR);

  return (
    <section className="rounded-2xl border border-border/60 bg-card shadow-sm overflow-hidden">
      {/* ── HEADER TOOLBAR FIJA CON BOTÓN GUARDAR SIEMPRE VISIBLE ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-border/60 bg-muted/20">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-violet-500/15 border border-violet-500/30 text-violet-500 grid place-items-center shrink-0">
            <Clock className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-black text-foreground">Horario Operativo & Feriados</h2>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-500/10 text-violet-500 border border-violet-500/25">
                Activity Tracker
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Ventana laboral para cálculo de metas, captura de actividad y calendario oficial de Costa Rica.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 ml-auto flex-wrap">
          <button
            type="button"
            onClick={() => setScheduleEnabled(!scheduleEnabled)}
            className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
              scheduleEnabled
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                : "bg-muted text-muted-foreground border-border/60"
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${scheduleEnabled ? "bg-emerald-500 animate-pulse" : "bg-muted-foreground"}`} />
            {scheduleEnabled ? "Filtro Activo" : "Filtro 24h (Off)"}
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold shadow-sm shadow-violet-500/20 transition-all cursor-pointer disabled:opacity-50"
          >
            {savedSuccess ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            {saving ? "Guardando..." : savedSuccess ? "Guardado" : "Guardar Horario"}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="py-10 text-center text-xs text-muted-foreground">Cargando configuración de jornada y feriados...</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12">
          {/* ── COLUMNA IZQUIERDA: JORNADA, HORAS Y TOLERANCIA ── */}
          <div className="lg:col-span-6 p-4 sm:p-5 space-y-4 border-b lg:border-b-0 lg:border-r border-border/60">
            {/* Días laborables */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-violet-500" />
                  Días Laborables
                </label>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { k: "lv", label: "L-V" },
                      { k: "ls", label: "L-S" },
                      { k: "all", label: "Todos" },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.k}
                      type="button"
                      onClick={() => handlePresetDays(p.k)}
                      className="px-2 py-0.5 rounded bg-muted/60 hover:bg-violet-600 hover:text-white font-mono text-[10px] font-bold text-muted-foreground transition-colors cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1.5">
                {DAYS_LIST.map((day) => {
                  const active = workDays.includes(day.id);
                  return (
                    <button
                      key={day.id}
                      type="button"
                      onClick={() => handleToggleDay(day.id)}
                      className={`py-2 px-1 rounded-xl border text-center transition-all cursor-pointer ${
                        active
                          ? "bg-violet-600 text-white border-violet-500 shadow-xs"
                          : "bg-muted/30 text-muted-foreground border-border/50 hover:bg-muted/60"
                      }`}
                    >
                      <span className="text-xs font-black block">{day.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Horario Desde / Hasta */}
            <div className="space-y-2 pt-3 border-t border-border/50">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-xs font-bold text-foreground">Ventana Horaria (CR UTC-6)</label>
                <div className="flex items-center gap-1">
                  {[
                    { label: "6a-6p", s: "06:00", e: "18:00" },
                    { label: "8a-5p", s: "08:00", e: "17:00" },
                    { label: "7:30a-4:30p", s: "07:30", e: "16:30" },
                  ].map((h) => (
                    <button
                      key={h.label}
                      type="button"
                      onClick={() => handlePresetHours(h.s, h.e)}
                      className="px-2 py-0.5 rounded bg-muted/60 hover:bg-violet-600 hover:text-white font-mono text-[10px] font-bold text-muted-foreground transition-colors cursor-pointer"
                    >
                      {h.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-muted/20 border border-border/60">
                  <span className="text-[11px] font-semibold text-muted-foreground">Desde</span>
                  <input
                    type="time"
                    value={scheduleStart}
                    onChange={(e) => setScheduleStart(e.target.value)}
                    className="bg-background px-2 py-1 rounded-lg border border-border text-foreground font-mono font-bold text-xs focus:outline-none focus:border-violet-500"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-muted/20 border border-border/60">
                  <span className="text-[11px] font-semibold text-muted-foreground">Hasta</span>
                  <input
                    type="time"
                    value={scheduleEnd}
                    onChange={(e) => setScheduleEnd(e.target.value)}
                    className="bg-background px-2 py-1 rounded-lg border border-border text-foreground font-mono font-bold text-xs focus:outline-none focus:border-violet-500"
                  />
                </div>
              </div>
            </div>

            {/* Meta Diaria y Proyección */}
            <div className="space-y-2.5 pt-3 border-t border-border/50">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <Briefcase className="h-3.5 w-3.5 text-violet-500" />
                  Meta Diaria & Proyección
                </label>
                <div className="flex items-center gap-1">
                  {[8, 8.5, 9, 10].map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTargetDailyHours(val)}
                      className={`px-2 py-0.5 rounded font-mono text-[10px] transition-colors cursor-pointer ${
                        targetDailyHours === val
                          ? "bg-violet-600 text-white font-bold"
                          : "bg-muted/60 hover:bg-muted text-muted-foreground"
                      }`}
                    >
                      {val}h
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={handleCalculateDailyFromSchedule}
                    className="px-2 py-0.5 rounded bg-violet-500/15 hover:bg-violet-500/25 text-violet-500 font-mono text-[10px] font-bold flex items-center gap-1 border border-violet-500/30 cursor-pointer"
                    title="Calcular según ventana horaria descontando 1h de almuerzo si supera 5h"
                  >
                    <Sparkles className="h-2.5 w-2.5" /> Auto
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="flex items-center justify-between p-3 rounded-xl bg-muted/20 border border-border/60">
                  <div>
                    <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider block">
                      Meta Diaria
                    </span>
                    <span className="text-lg font-black text-foreground font-mono">
                      {targetDailyHours.toFixed(1)}h
                    </span>
                  </div>
                  <div className="flex items-center gap-1 bg-background p-1 rounded-lg border border-border">
                    <button
                      type="button"
                      onClick={() => setTargetDailyHours((prev) => Math.max(1, prev - 0.5))}
                      className="h-6 w-6 rounded hover:bg-muted font-bold text-sm cursor-pointer"
                    >
                      -
                    </button>
                    <span className="w-9 text-center font-mono font-bold text-[11px]">{targetDailyHours}h</span>
                    <button
                      type="button"
                      onClick={() => setTargetDailyHours((prev) => Math.min(16, prev + 0.5))}
                      className="h-6 w-6 rounded hover:bg-muted font-bold text-sm cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-violet-500/[0.06] border border-violet-500/25 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider block">
                      Semanal ({workDays.length}d)
                    </span>
                    <span className="text-lg font-black text-violet-500 font-mono">
                      {(targetDailyHours * workDays.length).toFixed(1)}h
                    </span>
                  </div>
                  <Sparkles className="h-4 w-4 text-violet-500/70" />
                </div>
              </div>
            </div>

            {/* Tolerancia de Inactividad */}
            <div className="p-3 rounded-xl bg-muted/20 border border-border/60 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-8 w-8 rounded-lg bg-amber-500/15 text-amber-500 grid place-items-center shrink-0">
                  <SlidersHorizontal className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-xs font-bold text-foreground">Tolerancia de Inactividad</p>
                  <p className="text-[10px] text-muted-foreground">Pausas menores cuentan como activas</p>
                </div>
              </div>

              <div className="flex items-center gap-2 ml-auto">
                <div className="flex items-center rounded-lg border border-border bg-background p-0.5">
                  <button
                    type="button"
                    onClick={() => setToleranceMinutes((prev) => Math.max(1, prev - 1))}
                    className="h-6 w-6 rounded hover:bg-muted font-black text-xs text-muted-foreground cursor-pointer"
                  >
                    −
                  </button>
                  <span className="px-2 font-mono font-black text-xs text-amber-500 min-w-[46px] text-center">
                    {toleranceMinutes}m
                  </span>
                  <button
                    type="button"
                    onClick={() => setToleranceMinutes((prev) => Math.min(60, prev + 1))}
                    className="h-6 w-6 rounded hover:bg-muted font-black text-xs text-muted-foreground cursor-pointer"
                  >
                    +
                  </button>
                </div>
                <div className="hidden sm:flex items-center gap-1">
                  {[3, 5, 10, 15].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setToleranceMinutes(preset)}
                      className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                        toleranceMinutes === preset
                          ? "bg-amber-500 text-white"
                          : "bg-card border border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {preset}m
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* ── COLUMNA DERECHA: FERIADOS DE LEY COSTA RICA (SIEMPRE VISIBLE) ── */}
          <div className="lg:col-span-6 p-4 sm:p-5 bg-muted/[0.06] flex flex-col justify-between space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <CalendarOff className="h-4 w-4 text-violet-500" />
                <span className="text-xs font-black text-foreground">
                  Feriados de Costa Rica ({currentYearCR})
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-500">
                  {activeHolidaysCount}/{holidays.length} activos
                </span>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleHolidayPreset("all")}
                  className="px-2 py-0.5 rounded bg-muted hover:bg-violet-600 hover:text-white font-mono text-[10px] font-bold text-muted-foreground transition-colors cursor-pointer"
                >
                  Todos
                </button>
                <button
                  type="button"
                  onClick={() => handleHolidayPreset("mandatory")}
                  className="px-2 py-0.5 rounded bg-muted hover:bg-violet-600 hover:text-white font-mono text-[10px] font-bold text-muted-foreground transition-colors cursor-pointer"
                >
                  Obligatorios
                </button>
              </div>
            </div>

            {todayHoliday && (
              <div className="px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 text-[11px] font-bold flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                Hoy es feriado activo: {todayHoliday.name}
              </div>
            )}

            <div className="rounded-xl border border-border/60 bg-card overflow-hidden flex-1 flex flex-col">
              <div className="max-h-[340px] overflow-y-auto divide-y divide-border/40">
                {holidays.map((h) => {
                  const isTodayRow = h.date === todayCR;
                  return (
                    <div
                      key={h.id}
                      className={`flex items-center justify-between gap-2.5 px-3 py-2 transition-colors ${
                        h.enabled ? "hover:bg-muted/20" : "bg-muted/15 opacity-65"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <input
                          type="date"
                          value={h.date}
                          onChange={(e) => handleUpdateHolidayDate(h.id, e.target.value)}
                          className="bg-background px-1.5 py-0.5 rounded border border-border text-foreground font-mono font-bold text-[10px] shrink-0"
                          title="Fecha editable por traslado legal"
                        />
                        <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[11px] font-bold truncate ${h.enabled ? "text-foreground" : "text-muted-foreground line-through"}`}>
                            {h.name}
                          </span>
                          {h.isCustom ? (
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-500 border border-sky-500/25">
                              Especial
                            </span>
                          ) : (
                            <span
                              className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full border ${
                                h.mandatory
                                  ? "bg-violet-500/10 text-violet-500 border-violet-500/25"
                                  : "bg-muted text-muted-foreground border-border/60"
                              }`}
                            >
                              {h.mandatory ? "Oblig." : "Opc."}
                            </span>
                          )}
                          {isTodayRow && h.enabled && (
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                              Hoy
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {h.isCustom && (
                          <button
                            type="button"
                            onClick={() => handleRemoveCustomHoliday(h.id)}
                            className="h-6 w-6 rounded text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 grid place-items-center cursor-pointer"
                            title="Eliminar fecha especial"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={h.enabled}
                          aria-label={`${h.enabled ? "Desactivar" : "Activar"} feriado ${h.name}`}
                          onClick={() => handleToggleHoliday(h.id)}
                          className={`relative inline-flex h-4.5 w-8 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors ${
                            h.enabled ? "bg-violet-600" : "bg-muted-foreground/30"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                              h.enabled ? "translate-x-3.5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="px-3 py-2 border-t border-border/50 bg-muted/15">
                {!addingHoliday ? (
                  <button
                    type="button"
                    onClick={() => setAddingHoliday(true)}
                    className="w-full py-1 text-[11px] font-bold text-violet-500 hover:text-violet-400 flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Agregar fecha especial o asueto
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="date"
                      min={todayCR}
                      value={newHolidayDate}
                      onChange={(e) => setNewHolidayDate(e.target.value)}
                      className="bg-background px-2 py-1 rounded border border-border font-mono text-[11px]"
                    />
                    <input
                      type="text"
                      placeholder="Nombre (ej. Cierre anual)"
                      value={newHolidayName}
                      onChange={(e) => setNewHolidayName(e.target.value)}
                      className="flex-1 min-w-[130px] bg-background px-2 py-1 rounded border border-border text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomHoliday}
                      className="px-2.5 py-1 rounded bg-violet-600 text-white text-[11px] font-bold cursor-pointer"
                    >
                      Agregar
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddingHoliday(false)}
                      className="px-2 py-1 rounded bg-muted text-muted-foreground text-[11px] font-bold cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
