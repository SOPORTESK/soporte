"use client";

import React, { useState, useEffect } from "react";
import { Clock, CheckCircle2, Calendar, CalendarOff, ChevronDown, ShieldCheck, Sparkles, Briefcase, SlidersHorizontal, Plus, Trash2, MessageSquare, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import {
  HolidayItem,
  DEFAULT_HOLIDAY_MESSAGE,
  getCostaRicaHolidays,
  normalizeHolidays,
  getCurrentYearCR,
  getDateStrCR,
} from "@/lib/cr-holidays";
import { DEFAULT_SEASONAL_CLOSURE_MSG } from "@/lib/after-hours";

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
  const [holidayMessage, setHolidayMessage] = useState<string>(DEFAULT_HOLIDAY_MESSAGE);
  const [holidayMsgDirty, setHolidayMsgDirty] = useState<boolean>(false);
  const [seasonalMessage, setSeasonalMessage] = useState<string>(DEFAULT_SEASONAL_CLOSURE_MSG);
  const [seasonalMsgDirty, setSeasonalMsgDirty] = useState<boolean>(false);
  const [holidaysOpen, setHolidaysOpen] = useState<boolean>(false);
  const [showHolidayMsgEditor, setShowHolidayMsgEditor] = useState<boolean>(false);
  const [showSeasonalMsgEditor, setShowSeasonalMsgEditor] = useState<boolean>(false);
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
          if (typeof data.holidayMessage === "string" && data.holidayMessage.trim()) setHolidayMessage(data.holidayMessage);
          if (typeof data.seasonalMessage === "string" && data.seasonalMessage.trim()) setSeasonalMessage(data.seasonalMessage);
        }
      })
      .catch((err) => console.error("Error loading schedule:", err))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const onSync = (e: Event) => {
      const detail = (e as CustomEvent<{ source?: string; holidayMessage?: string; seasonalMessage?: string }>).detail;
      if (!detail || detail.source === "left") return;
      if (typeof detail.holidayMessage === "string" && !holidayMsgDirty) {
        setHolidayMessage(detail.holidayMessage);
      }
      if (typeof detail.seasonalMessage === "string" && !seasonalMsgDirty) {
        setSeasonalMessage(detail.seasonalMessage);
      }
    };
    window.addEventListener("sekunet-schedule-sync", onSync);
    return () => window.removeEventListener("sekunet-schedule-sync", onSync);
  }, [holidayMsgDirty, seasonalMsgDirty]);

  const handleToggleDay = (id: number) => {
    setWorkDays((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((d) => d !== id);
      } else {
        return [...prev, id].sort((a, b) => a - b);
      }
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
    // Si la jornada supera 5 horas, se asume 1 hora de descanso/almuerzo por defecto
    const effectiveMin = diffMin > 300 ? diffMin - 60 : diffMin;
    const hours = Math.round((effectiveMin / 60) * 2) / 2; // redondear a 0.5h
    setTargetDailyHours(Math.max(1, Math.min(16, hours)));
  };

  const handleToggleHoliday = (id: string) => {
    setHolidays((prev) => prev.map((h) => (h.id === id ? { ...h, enabled: !h.enabled } : h)));
  };

  const handleUpdateHolidayDate = (id: string, nextDate: string) => {
    if (!nextDate) return;
    setHolidays((prev) =>
      prev
        .map((h) => (h.id === id ? { ...h, date: nextDate } : h))
        .sort((a, b) => a.date.localeCompare(b.date))
    );
  };

  const handleHolidayPreset = (mode: "all" | "mandatory") => {
    setHolidays((prev) =>
      prev.map((h) => ({
        ...h,
        enabled: mode === "all" ? true : h.mandatory || Boolean(h.isCustom),
      }))
    );
  };

  const handleAddCustomHoliday = () => {
    const cleanName = newHolidayName.trim();
    if (!newHolidayDate || !cleanName) {
      toast.error("Indicá la fecha y el nombre del día festivo");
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
    setHolidays((prev) => [...prev, item].sort((a, b) => a.date.localeCompare(b.date)));
    setNewHolidayDate("");
    setNewHolidayName("");
    setAddingHoliday(false);
  };

  const handleRemoveCustomHoliday = (id: string) => {
    setHolidays((prev) => prev.filter((h) => h.id !== id));
  };

  const handleSave = async () => {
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
          holidays,
          holidayMessage,
          ...(seasonalMsgDirty ? { seasonalMessage } : {}),
        }),
      });

      if (res.ok) {
        setSavedSuccess(true);
        setHolidayMsgDirty(false);
        setSeasonalMsgDirty(false);
        window.dispatchEvent(
          new CustomEvent("sekunet-schedule-sync", {
            detail: {
              source: "left",
              holidayMessage,
              ...(seasonalMsgDirty ? { seasonalMessage } : {}),
            },
          })
        );
        toast.success("Rango de horario operativo guardado con éxito en el servidor");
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

  return (
    <section className="rounded-2xl border border-border/60 bg-card p-5 lg:p-6 shadow-sm h-full flex flex-col justify-between space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/60 pb-4">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="h-9 w-9 rounded-xl bg-violet-500/15 border border-violet-500/30 text-violet-400 grid place-items-center shrink-0">
            <Clock className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-black text-foreground whitespace-nowrap">Rango de Horario Operativo</h2>
              <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-400 border border-violet-500/30 shrink-0 whitespace-nowrap">
                Activity Tracker
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
              Delimita la ventana de captura del Activity Tracker para evitar conteos de tiempo fantasma.
            </p>
          </div>
        </div>

        <div className="shrink-0 self-start sm:self-center">
          <button
            type="button"
            onClick={() => setScheduleEnabled(!scheduleEnabled)}
            className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-2 shrink-0 whitespace-nowrap cursor-pointer ${
              scheduleEnabled
                ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                : "bg-muted text-muted-foreground border-border/60"
            }`}
          >
            <span className={`h-2 w-2 rounded-full shrink-0 ${scheduleEnabled ? "bg-emerald-400 animate-pulse" : "bg-muted-foreground"}`} />
            {scheduleEnabled ? "Filtro Operativo Activo" : "Filtro Desactivado (24h)"}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="py-6 text-center text-xs text-muted-foreground">Cargando configuración oficial...</div>
      ) : (
        <div className="space-y-5 flex-1 flex flex-col justify-between">
          {/* DÍAS LABORALES */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-violet-400" />
                Días de la Semana Laborables:
              </label>
              <div className="flex items-center gap-1 text-[11px]">
                <span className="text-muted-foreground text-[10px] mr-1">Rápido:</span>
                <button
                  type="button"
                  onClick={() => handlePresetDays("lv")}
                  className="px-1.5 py-0.5 rounded bg-muted/60 hover:bg-violet-600 hover:text-white font-mono text-[10px] text-muted-foreground transition-colors"
                >
                  L-V
                </button>
                <button
                  type="button"
                  onClick={() => handlePresetDays("ls")}
                  className="px-1.5 py-0.5 rounded bg-muted/60 hover:bg-violet-600 hover:text-white font-mono text-[10px] text-muted-foreground transition-colors"
                >
                  L-S
                </button>
                <button
                  type="button"
                  onClick={() => handlePresetDays("all")}
                  className="px-1.5 py-0.5 rounded bg-muted/60 hover:bg-violet-600 hover:text-white font-mono text-[10px] text-muted-foreground transition-colors"
                >
                  Todos
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 sm:gap-2">
              {DAYS_LIST.map((day) => {
                const active = workDays.includes(day.id);
                return (
                  <button
                    key={day.id}
                    type="button"
                    onClick={() => handleToggleDay(day.id)}
                    className={`py-2 px-0.5 sm:px-1 rounded-xl border text-center transition-all flex flex-col items-center justify-center gap-0.5 ${
                      active
                        ? "bg-violet-600 text-white border-violet-500 shadow-sm"
                        : "bg-muted/30 text-muted-foreground border-border/50 hover:bg-muted/60"
                    }`}
                  >
                    <span className="text-[11px] sm:text-xs font-black">{day.label}</span>
                    <span className="text-[9px] opacity-80 hidden sm:inline">{day.full}</span>
                  </button>
                );
              })}
            </div>

            {/* DÍAS FERIADOS DE LEY (COSTA RICA) */}
            {(() => {
              const currentYearCR = getCurrentYearCR();
              const todayCR = getDateStrCR();
              const activeHolidaysCount = holidays.filter((h) => h.enabled).length;
              const todayHoliday = holidays.find((h) => h.enabled && h.date === todayCR);

              return (
                <div className="rounded-xl border border-border/60 bg-muted/20 overflow-hidden mt-2">
                  <button
                    type="button"
                    onClick={() => setHolidaysOpen((v) => !v)}
                    className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-muted/35 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                      <div className="h-7 w-7 rounded-lg bg-violet-500/15 border border-violet-500/30 text-violet-400 grid place-items-center shrink-0">
                        <CalendarOff className="h-3.5 w-3.5" />
                      </div>
                      <span className="text-xs font-bold text-foreground whitespace-nowrap">
                        Feriados de Ley (Costa Rica)
                      </span>
                      <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-400 border border-violet-500/30 whitespace-nowrap">
                        {activeHolidaysCount}/{holidays.length} activos · {currentYearCR}
                      </span>
                      {todayHoliday && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 whitespace-nowrap">
                          Hoy: {todayHoliday.name}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground shrink-0">
                      <span className="hidden sm:inline">{holidaysOpen ? "Ocultar" : "Configurar"}</span>
                      <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${holidaysOpen ? "rotate-180 text-foreground" : ""}`} />
                    </div>
                  </button>

                  {holidaysOpen && (
                    <div className="border-t border-border/50 bg-background/40">
                      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-border/40 bg-muted/15 flex-wrap">
                        <span className="text-[11px] text-muted-foreground">
                          Desactivá el interruptor si se trabaja normal. Los días ESPECIAL envían la plantilla de Temporada festiva.
                        </span>
                        <div className="flex items-center gap-1 text-[10px]">
                          <span className="text-muted-foreground mr-1">Rápido:</span>
                          <button
                            type="button"
                            onClick={() => handleHolidayPreset("all")}
                            className="px-1.5 py-0.5 rounded bg-muted/60 hover:bg-violet-600 hover:text-white font-mono text-muted-foreground transition-colors cursor-pointer"
                          >
                            Todos ({holidays.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => handleHolidayPreset("mandatory")}
                            className="px-1.5 py-0.5 rounded bg-muted/60 hover:bg-violet-600 hover:text-white font-mono text-muted-foreground transition-colors cursor-pointer"
                          >
                            Solo obligatorios
                          </button>
                        </div>
                      </div>

                      <div className="max-h-[290px] overflow-y-auto divide-y divide-border/40">
                        {holidays.map((h) => {
                          const isTodayRow = h.date === todayCR;
                          return (
                            <div
                              key={h.id}
                              className={`flex items-center justify-between gap-3 px-3.5 py-2 transition-colors ${
                                h.enabled ? "hover:bg-muted/20" : "bg-muted/10 opacity-75"
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <input
                                  type="date"
                                  value={h.date}
                                  onChange={(e) => handleUpdateHolidayDate(h.id, e.target.value)}
                                  className="bg-card px-2 py-1 rounded-lg border border-border text-foreground font-mono font-bold text-[11px] focus:outline-none focus:border-violet-500 shrink-0"
                                  title="Fecha del feriado (editable si se traslada de día)"
                                />

                                <div className="min-w-0 flex items-center gap-2 flex-wrap">
                                  <span
                                    className={`text-xs font-bold truncate ${
                                      h.enabled ? "text-foreground" : "text-muted-foreground line-through"
                                    }`}
                                  >
                                    {h.name}
                                  </span>
                                  {h.isCustom ? (
                                    <span
                                      title="Sincronizado automáticamente con la plantilla de Temporada festiva"
                                      className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/25 shrink-0"
                                    >
                                      Especial
                                    </span>
                                  ) : (
                                    <span
                                      className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full border shrink-0 ${
                                        h.mandatory
                                          ? "bg-violet-500/10 text-violet-400 border-violet-500/25"
                                          : "bg-muted text-muted-foreground border-border/60"
                                      }`}
                                    >
                                      {h.mandatory ? "Obligatorio" : "No oblig."}
                                    </span>
                                  )}
                                  {isTodayRow && h.enabled && (
                                    <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shrink-0">
                                      Hoy
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                {!h.enabled && (
                                  <span className="text-[10px] font-bold text-amber-500 hidden sm:inline">
                                    Se trabaja
                                  </span>
                                )}
                                {h.isCustom && (
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveCustomHoliday(h.id)}
                                    className="h-6 w-6 rounded-md text-muted-foreground hover:text-rose-400 hover:bg-rose-500/10 grid place-items-center transition-colors cursor-pointer"
                                    title="Eliminar fecha especial"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={h.enabled}
                                  aria-label={`${h.enabled ? "Desactivar" : "Activar"} feriado ${h.name}`}
                                  onClick={() => handleToggleHoliday(h.id)}
                                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                                    h.enabled ? "bg-violet-600" : "bg-muted-foreground/30"
                                  }`}
                                >
                                  <span
                                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                                      h.enabled ? "translate-x-4" : "translate-x-0"
                                    }`}
                                  />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="px-3.5 py-2 border-t border-border/40 bg-muted/15">
                        {!addingHoliday ? (
                          <button
                            type="button"
                            onClick={() => setAddingHoliday(true)}
                            className="inline-flex items-center gap-1.5 text-[11px] font-bold text-violet-400 hover:text-violet-300 transition-colors cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>Agregar fecha especial o asueto</span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            <input
                              type="date"
                              value={newHolidayDate}
                              onChange={(e) => setNewHolidayDate(e.target.value)}
                              className="bg-card px-2 py-1 rounded-lg border border-border text-foreground font-mono font-bold text-[11px] focus:outline-none focus:border-violet-500"
                            />
                            <input
                              type="text"
                              value={newHolidayName}
                              onChange={(e) => setNewHolidayName(e.target.value)}
                              placeholder="Ej: Cierre por inventario"
                              className="flex-1 min-w-[160px] bg-card px-2.5 py-1 rounded-lg border border-border text-foreground text-xs focus:outline-none focus:border-violet-500"
                            />
                            <button
                              type="button"
                              onClick={handleAddCustomHoliday}
                              className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              Agregar
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAddingHoliday(false);
                                setNewHolidayDate("");
                                setNewHolidayName("");
                              }}
                              className="px-2 py-1 rounded-lg bg-muted text-muted-foreground hover:text-foreground text-[11px] font-semibold transition-colors cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        )}
                      </div>

                      {/* MENSAJE AUTOMÁTICO EXCLUSIVO PARA DÍAS FERIADOS */}
                      <div className="border-t border-border/40 bg-muted/10">
                        <button
                          type="button"
                          onClick={() => setShowHolidayMsgEditor((v) => !v)}
                          className="w-full flex items-center justify-between px-3.5 py-2 text-left text-xs font-semibold text-foreground hover:bg-muted/30 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <MessageSquare className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                            <span className="truncate">Mensaje automático en días feriados</span>
                            <span className="text-[10px] text-muted-foreground font-normal shrink-0">
                              ({holidayMessage.length} caracteres)
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground shrink-0">
                            <span>{showHolidayMsgEditor ? "Ocultar" : "Personalizar"}</span>
                            <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${showHolidayMsgEditor ? "rotate-180" : ""}`} />
                          </div>
                        </button>

                        {showHolidayMsgEditor && (
                          <div className="px-3.5 pb-3 pt-1.5 border-t border-border/30 space-y-2">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="text-[10px] text-muted-foreground font-semibold">
                                Usá <code className="px-1 py-0.5 rounded bg-muted font-mono text-violet-400">{`{feriado}`}</code> para insertar automáticamente el nombre del día festivo.
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setHolidayMessage(DEFAULT_HOLIDAY_MESSAGE);
                                  setHolidayMsgDirty(true);
                                  toast.info("Mensaje de feriados restablecido");
                                }}
                                className="inline-flex items-center gap-1 text-[10px] font-bold text-muted-foreground hover:text-foreground px-2 py-0.5 rounded-md hover:bg-muted transition-colors cursor-pointer"
                              >
                                <RotateCcw className="h-2.5 w-2.5" />
                                Restablecer
                              </button>
                            </div>
                            <textarea
                              value={holidayMessage}
                              onChange={(e) => {
                                setHolidayMessage(e.target.value);
                                setHolidayMsgDirty(true);
                              }}
                              rows={4}
                              className="w-full text-xs rounded-lg border border-border bg-card p-2.5 focus:outline-none focus:border-violet-500 resize-none leading-relaxed"
                              placeholder="Escriba el mensaje para días feriados..."
                            />
                          </div>
                        )}
                      </div>

                      {/* MENSAJE AUTOMÁTICO PARA FECHAS ESPECIALES (SINCRONIZADO CON TEMPORADA FESTIVA) */}
                      <div className="border-t border-border/40 bg-amber-500/5">
                        <button
                          type="button"
                          onClick={() => setShowSeasonalMsgEditor((v) => !v)}
                          className="w-full flex items-center justify-between px-3.5 py-2 text-left text-xs font-semibold text-foreground hover:bg-muted/30 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Sparkles className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                            <span className="truncate">Mensaje fechas ESPECIAL (Temporada festiva)</span>
                            <span className="text-[10px] text-muted-foreground font-normal shrink-0">
                              ({seasonalMessage.length} caracteres)
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground shrink-0">
                            <span>{showSeasonalMsgEditor ? "Ocultar" : "Personalizar"}</span>
                            <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${showSeasonalMsgEditor ? "rotate-180" : ""}`} />
                          </div>
                        </button>

                        {showSeasonalMsgEditor && (
                          <div className="px-3.5 pb-3 pt-1.5 border-t border-border/30 space-y-2">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="text-[10px] text-muted-foreground font-semibold">
                                Sincronizado con &quot;Temporada festiva&quot;: se envía en todos los días marcados como <span className="text-sky-400 font-bold">ESPECIAL</span>.
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setSeasonalMessage(DEFAULT_SEASONAL_CLOSURE_MSG);
                                  setSeasonalMsgDirty(true);
                                  toast.info("Mensaje de temporada festiva restablecido");
                                }}
                                className="inline-flex items-center gap-1 text-[10px] font-bold text-muted-foreground hover:text-foreground px-2 py-0.5 rounded-md hover:bg-muted transition-colors cursor-pointer"
                              >
                                <RotateCcw className="h-2.5 w-2.5" />
                                Restablecer
                              </button>
                            </div>
                            <textarea
                              value={seasonalMessage}
                              onChange={(e) => {
                                setSeasonalMessage(e.target.value);
                                setSeasonalMsgDirty(true);
                              }}
                              rows={4}
                              className="w-full text-xs rounded-lg border border-border bg-card p-2.5 focus:outline-none focus:border-amber-500 resize-none leading-relaxed"
                              placeholder="Escriba el mensaje para fechas ESPECIAL / temporada festiva..."
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* RANGO HORARIO */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-violet-400" />
                Ventana Horaria de Operación:
              </label>
              <div className="flex items-center gap-1 text-[11px]">
                <span className="text-muted-foreground text-[10px] mr-1">Rápido:</span>
                <button
                  type="button"
                  onClick={() => handlePresetHours("06:00", "18:00")}
                  className="px-1.5 py-0.5 rounded bg-muted/60 hover:bg-violet-600 hover:text-white font-mono text-[10px] text-muted-foreground transition-colors"
                >
                  6a-6p
                </button>
                <button
                  type="button"
                  onClick={() => handlePresetHours("08:00", "17:00")}
                  className="px-1.5 py-0.5 rounded bg-muted/60 hover:bg-violet-600 hover:text-white font-mono text-[10px] text-muted-foreground transition-colors"
                >
                  8a-5p
                </button>
                <button
                  type="button"
                  onClick={() => handlePresetHours("07:30", "16:30")}
                  className="px-1.5 py-0.5 rounded bg-muted/60 hover:bg-violet-600 hover:text-white font-mono text-[10px] text-muted-foreground transition-colors"
                >
                  7:30a-4:30p
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3 p-3 rounded-xl bg-muted/20 border border-border/60">
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground font-semibold">Desde:</span>
                <input
                  type="time"
                  value={scheduleStart}
                  onChange={(e) => setScheduleStart(e.target.value)}
                  className="bg-card px-3 py-1.5 rounded-lg border border-border text-foreground font-mono font-bold text-xs focus:outline-none focus:border-violet-500"
                />
              </div>

              <span className="text-xs text-muted-foreground font-bold">hasta</span>

              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground font-semibold">Hasta:</span>
                <input
                  type="time"
                  value={scheduleEnd}
                  onChange={(e) => setScheduleEnd(e.target.value)}
                  className="bg-card px-3 py-1.5 rounded-lg border border-border text-foreground font-mono font-bold text-xs focus:outline-none focus:border-violet-500"
                />
              </div>
            </div>
          </div>

          {/* JORNADA LABORAL (META DE HORAS HÁBILES / EFECTIVAS) */}
          <div className="space-y-3 pt-3 border-t border-border/40">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <Briefcase className="h-3.5 w-3.5 text-violet-400" />
                  Límite Diario de Medición (Horas Operativas Meta):
                </label>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Base matemática para medir productividad y cortar el registro automático fuera de la ventana operativa.
                </p>
              </div>

              {/* Presets rápidos */}
              <div className="flex items-center gap-1 text-[11px] flex-wrap">
                <span className="text-muted-foreground text-[10px] mr-1">Rápido:</span>
                {[
                  { label: "8h", val: 8 },
                  { label: "8.5h", val: 8.5 },
                  { label: "9h", val: 9 },
                  { label: "10h", val: 10 },
                ].map((p) => (
                  <button
                    key={p.val}
                    type="button"
                    onClick={() => setTargetDailyHours(p.val)}
                    className={`px-2 py-0.5 rounded font-mono text-[10px] transition-colors ${
                      targetDailyHours === p.val
                        ? "bg-violet-600 text-white font-bold shadow-xs"
                        : "bg-muted/60 hover:bg-muted text-muted-foreground"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleCalculateDailyFromSchedule}
                  className="px-2 py-0.5 rounded bg-violet-500/15 hover:bg-violet-500/25 text-violet-400 font-mono text-[10px] transition-colors flex items-center gap-1 border border-violet-500/30"
                  title="Calcular horas efectivas según hora de inicio y fin (descontando 1h de descanso si aplica)"
                >
                  <Sparkles className="h-2.5 w-2.5" />
                  Auto
                </button>
              </div>
            </div>

            {/* Stepper numérico y Resumen de Proyección */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Selector interactivo con Stepper */}
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-muted/20 border border-border/60">
                <div className="space-y-0.5">
                  <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                    Meta Diaria Asignada
                  </span>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-black text-foreground font-mono">
                      {targetDailyHours.toFixed(1)}
                    </span>
                    <span className="text-xs font-bold text-violet-400">horas / día</span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 bg-background p-1 rounded-xl border border-border shadow-xs">
                  <button
                    type="button"
                    onClick={() => setTargetDailyHours((prev) => Math.max(1, prev - 0.5))}
                    className="h-8 w-8 rounded-lg hover:bg-muted text-foreground font-bold text-base flex items-center justify-center transition-colors"
                    title="Reducir 30 minutos"
                  >
                    -
                  </button>
                  <span className="w-12 text-center font-mono font-bold text-xs text-foreground">
                    {targetDailyHours}h
                  </span>
                  <button
                    type="button"
                    onClick={() => setTargetDailyHours((prev) => Math.min(16, prev + 0.5))}
                    className="h-8 w-8 rounded-lg hover:bg-muted text-foreground font-bold text-base flex items-center justify-center transition-colors"
                    title="Aumentar 30 minutos"
                  >
                    +
                  </button>
                </div>
              </div>

              {/* Tarjeta de Proyección Semanal */}
              <div className="p-3.5 rounded-xl bg-gradient-to-br from-violet-500/10 via-card to-card border border-violet-500/25 flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">
                    Proyección Semanal Total
                  </span>
                  <div className="flex items-baseline gap-1.5 mt-0.5">
                    <span className="text-2xl font-black text-violet-400 font-mono">
                      {(targetDailyHours * workDays.length).toFixed(1)}
                    </span>
                    <span className="text-xs font-bold text-muted-foreground">horas / semana</span>
                  </div>
                  <p className="text-[10px] text-muted-foreground/80 mt-1">
                    {workDays.length} días laborales ({workDays.length === 5 ? "Lunes a Viernes" : workDays.length === 6 ? "Lunes a Sábado" : `${workDays.length} días`})
                  </p>
                </div>
                <div className="h-10 w-10 rounded-2xl bg-violet-500/15 border border-violet-500/30 text-violet-400 grid place-items-center shrink-0">
                  <Sparkles className="h-5 w-5" />
                </div>
              </div>

              {/* ── GESTIÓN DE TOLERANCIA OFICIAL (ACTIVITY TRACKER) ── */}
              <div className="p-4 rounded-xl bg-muted/20 border border-border/60 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs sm:col-span-2 shadow-xs">
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <div className="h-9 w-9 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-500 flex items-center justify-center shrink-0">
                    <SlidersHorizontal className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-foreground text-xs whitespace-nowrap">Tolerancia de Inactividad:</span>
                      <span className="text-[10px] font-mono font-black text-amber-500 bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded-full shrink-0">
                        {toleranceMinutes} min
                      </span>
                    </div>
                    <p className="text-muted-foreground text-[11px] mt-0.5 leading-relaxed">
                      Pausas menores a este límite cuentan como trabajo activo dentro de la jornada laboral.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 self-start sm:self-center shrink-0">
                  <div className="flex items-center rounded-xl border border-border bg-background p-0.5 shadow-xs">
                    <button
                      type="button"
                      onClick={() => setToleranceMinutes((prev) => Math.max(1, prev - 1))}
                      className="h-7 w-7 rounded-lg hover:bg-muted active:bg-muted/80 flex items-center justify-center font-black text-sm text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                      title="Bajar tolerancia en 1 minuto"
                    >
                      −
                    </button>
                    <div className="px-3 font-mono font-black text-xs text-amber-500 min-w-[55px] text-center select-none">
                      {toleranceMinutes} min
                    </div>
                    <button
                      type="button"
                      onClick={() => setToleranceMinutes((prev) => Math.min(60, prev + 1))}
                      className="h-7 w-7 rounded-lg hover:bg-muted active:bg-muted/80 flex items-center justify-center font-black text-sm text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                      title="Subir tolerancia en 1 minuto"
                    >
                      +
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    {[3, 5, 10, 15].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setToleranceMinutes(preset)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                          toleranceMinutes === preset
                            ? "bg-amber-500 text-white shadow-xs font-black ring-1 ring-amber-400"
                            : "bg-card border border-border text-muted-foreground hover:text-foreground hover:bg-muted"
                        }`}
                      >
                        {preset}m
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* BOTÓN DE GUARDADO */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-border/60 mt-auto">
            <p className="text-[11px] text-muted-foreground">
              Esta delimitación horaria aplica a toda la telemetría del sistema y al Activity Tracker.
            </p>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className={`px-5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shadow-md ${
                savedSuccess
                  ? "bg-emerald-600 text-white shadow-emerald-600/20"
                  : "bg-violet-600 hover:bg-violet-500 text-white shadow-violet-600/20"
              }`}
            >
              {saving ? (
                <span>Guardando cambios...</span>
              ) : savedSuccess ? (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Guardado en Servidor</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  <span>Guardar Rango Operativo</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
