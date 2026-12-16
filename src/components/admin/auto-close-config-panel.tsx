"use client";

import React, { useState, useEffect } from "react";
import {
  Clock,
  MessageSquare,
  ChevronDown,
  CheckCircle2,
  RotateCcw,
  AlertCircle,
  Sparkles,
  Moon,
  LogOut,
  Star,
  SlidersHorizontal,
  UserCheck,
  Calendar,
} from "lucide-react";
import { toast } from "sonner";
import {
  AfterHoursMode,
  DEFAULT_AFTER_HOURS_MSG,
  DEFAULT_SEASONAL_CLOSURE_MSG,
} from "@/lib/after-hours";
import { DEFAULT_HOLIDAY_MESSAGE } from "@/lib/cr-holidays";

const DEFAULT_CLOSE_MESSAGE =
  "Debido a que no hemos recibido respuesta, vamos a cerrar esta conversación. Si necesita ayuda, con gusto le atendemos. ¡Que tenga un buen día!";

const DEFAULT_PRE_WARNING_MESSAGE =
  "Estimado cliente, si no recibimos respuesta de su parte durante los próximos 2 minutos, daremos por finalizada esta conversación.\n\nRecuerde que puede contactarnos nuevamente cuando lo necesite. Con gusto le atenderemos.";

const DEFAULT_DAILY_CLOSE_MSG =
  "Estimado cliente, informamos que nuestra jornada de atención ha finalizado por hoy. Procedemos al cierre de esta sesión. Si requiere asistencia adicional, por favor escríbanos en nuestro horario habitual y con gusto le atenderemos.";

const DEFAULT_SURVEY_MSG =
  "¿Cómo calificaría la atención recibida? Responda con un número del 1 al 5, donde 1 es muy mala y 5 es excelente.";

const TIME_PRESETS = [
  { label: "5 min", value: 5 },
  { label: "10 min", value: 10 },
  { label: "15 min", value: 15 },
  { label: "30 min", value: 30 },
  { label: "1 hora", value: 60 },
  { label: "2 horas", value: 120 },
];

const DAILY_TIME_PRESETS = ["17:00", "17:30", "18:00", "18:30", "19:00", "20:00"];

export function AutoCloseConfigPanel() {
  // Sección 1: Auto-cierre por inactividad
  const [enabled, setEnabled] = useState<boolean>(true);
  const [inactivityMinutes, setInactivityMinutes] = useState<number>(10);
  const [closeMessage, setCloseMessage] = useState<string>(DEFAULT_CLOSE_MESSAGE);
  const [showMessageEditor, setShowMessageEditor] = useState<boolean>(false);
  const [preWarningEnabled, setPreWarningEnabled] = useState<boolean>(true);
  const [preWarningMessage, setPreWarningMessage] = useState<string>(DEFAULT_PRE_WARNING_MESSAGE);
  const [showPreWarningEditor, setShowPreWarningEditor] = useState<boolean>(false);

  // Sección 2: Respuestas fuera de horario
  const [afterHoursEnabled, setAfterHoursEnabled] = useState<boolean>(false);
  const [afterHoursMode, setAfterHoursMode] = useState<AfterHoursMode>("normal");
  const [afterHoursMsg, setAfterHoursMsg] = useState<string>(DEFAULT_AFTER_HOURS_MSG);
  const [holidayMsg, setHolidayMsg] = useState<string>(DEFAULT_HOLIDAY_MESSAGE);
  const [holidayMsgDirty, setHolidayMsgDirty] = useState<boolean>(false);
  const [seasonalMsg, setSeasonalMsg] = useState<string>(DEFAULT_SEASONAL_CLOSURE_MSG);
  const [seasonalMsgDirty, setSeasonalMsgDirty] = useState<boolean>(false);
  const [seasonalStart, setSeasonalStart] = useState<string>("");
  const [seasonalEnd, setSeasonalEnd] = useState<string>("");
  const [showAfterHoursEditor, setShowAfterHoursEditor] = useState<boolean>(false);

  // Sección 3: Cierre general al fin de jornada
  const [dailyCloseEnabled, setDailyCloseEnabled] = useState<boolean>(false);
  const [dailyCloseTime, setDailyCloseTime] = useState<string>("18:00");
  const [dailyCloseMsg, setDailyCloseMsg] = useState<string>(DEFAULT_DAILY_CLOSE_MSG);
  const [showDailyCloseEditor, setShowDailyCloseEditor] = useState<boolean>(false);

  // Sección 4: Encuesta de Satisfacción (WhatsApp)
  const [surveyEnabled, setSurveyEnabled] = useState<boolean>(false);
  const [surveyMsg, setSurveyMsg] = useState<string>(DEFAULT_SURVEY_MSG);
  const [showSurveyEditor, setShowSurveyEditor] = useState<boolean>(false);

  // Sección 5: Calificación del Cliente por el Agente
  const [agentRatingEnabled, setAgentRatingEnabled] = useState<boolean>(true);
  const [agentRatingAllowSkip, setAgentRatingAllowSkip] = useState<boolean>(true);
  const [agentRatingRequireComment, setAgentRatingRequireComment] = useState<boolean>(false);
  const [showAgentRatingEditor, setShowAgentRatingEditor] = useState<boolean>(false);

  // Estado general
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [hasChanges, setHasChanges] = useState<boolean>(false);

  // Cargar configuración actual desde la API
  useEffect(() => {
    fetch("/api/admin/auto-close-config")
      .then((r) => r.json())
      .then((data) => {
        if (data?.success) {
          if (data.config) {
            setEnabled(Boolean(data.config.enabled));
            setInactivityMinutes(Number(data.config.inactivity_minutes) || 10);
            if (data.config.close_message) setCloseMessage(data.config.close_message);
            setPreWarningEnabled(
              data.config.pre_warning_enabled !== undefined
                ? Boolean(data.config.pre_warning_enabled)
                : true
            );
            if (data.config.pre_warning_message) {
              setPreWarningMessage(data.config.pre_warning_message);
            }
          }
          if (data.after_hours) {
            setAfterHoursEnabled(Boolean(data.after_hours.enabled));
            const rawMode = data.after_hours.mode;
            setAfterHoursMode(
              rawMode === "holiday_season"
                ? "holiday_season"
                : rawMode === "holidays"
                  ? "holidays"
                  : "normal"
            );
            if (data.after_hours.message) setAfterHoursMsg(data.after_hours.message);
            if (data.after_hours.holiday_message) setHolidayMsg(data.after_hours.holiday_message);
            if (data.after_hours.seasonal_message) setSeasonalMsg(data.after_hours.seasonal_message);
            setSeasonalStart(typeof data.after_hours.seasonal_start === "string" ? data.after_hours.seasonal_start : "");
            setSeasonalEnd(typeof data.after_hours.seasonal_end === "string" ? data.after_hours.seasonal_end : "");
          }
          if (data.daily_close) {
            setDailyCloseEnabled(Boolean(data.daily_close.enabled));
            if (data.daily_close.close_time) setDailyCloseTime(data.daily_close.close_time);
            if (data.daily_close.message) setDailyCloseMsg(data.daily_close.message);
          }
          if (data.survey) {
            setSurveyEnabled(Boolean(data.survey.enabled));
            if (data.survey.message) setSurveyMsg(data.survey.message);
          }
          if (data.agent_rating) {
            setAgentRatingEnabled(Boolean(data.agent_rating.enabled));
            setAgentRatingAllowSkip(data.agent_rating.allow_skip !== undefined ? Boolean(data.agent_rating.allow_skip) : true);
            setAgentRatingRequireComment(Boolean(data.agent_rating.require_comment));
          }
        }
      })
      .catch((err) => console.error("Error cargando configuración de auto-close:", err))
      .finally(() => setLoading(false));
  }, []);

  const handleToggle = () => {
    setEnabled((prev) => !prev);
    setHasChanges(true);
  };

  const handleSelectPreset = (minutes: number) => {
    setInactivityMinutes(minutes);
    setHasChanges(true);
  };

  const handleMinutesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseInt(e.target.value, 10);
    if (!isNaN(val) && val >= 1) {
      setInactivityMinutes(val);
      setHasChanges(true);
    } else if (e.target.value === "") {
      setInactivityMinutes(0);
      setHasChanges(true);
    }
  };

  const handleSave = async () => {
    const finalMinutes = Math.max(1, inactivityMinutes || 10);
    setSaving(true);
    try {
      const res = await fetch("/api/admin/auto-close-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          inactivity_minutes: finalMinutes,
          close_message: closeMessage,
          pre_warning_enabled: preWarningEnabled,
          pre_warning_message: preWarningMessage,
          after_hours: {
            enabled: afterHoursEnabled,
            mode: afterHoursMode,
            message: afterHoursMsg,
            ...(holidayMsgDirty ? { holiday_message: holidayMsg } : {}),
            ...(seasonalMsgDirty ? { seasonal_message: seasonalMsg } : {}),
            seasonal_start: seasonalStart || null,
            seasonal_end: seasonalEnd || null,
          },
          daily_close: {
            enabled: dailyCloseEnabled,
            close_time: dailyCloseTime,
            message: dailyCloseMsg,
          },
          survey: {
            enabled: surveyEnabled,
            message: surveyMsg,
          },
          agent_rating: {
            enabled: agentRatingEnabled,
            allow_skip: agentRatingAllowSkip,
            require_comment: agentRatingRequireComment,
          },
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error || "Error al guardar");
      }

      setHasChanges(false);
      setHolidayMsgDirty(false);
      setSeasonalMsgDirty(false);
      toast.success("Configuración guardada exitosamente.");
    } catch (err: any) {
      toast.error(err.message || "Error al guardar configuración");
    } finally {
      setSaving(false);
    }
  };

  const activeRulesCount = [enabled, afterHoursEnabled, dailyCloseEnabled, surveyEnabled, agentRatingEnabled].filter(Boolean).length;

  return (
    <section className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5 lg:p-6 shadow-sm h-full flex flex-col justify-between space-y-4">
      {/* ── HEADER MAESTRO (SIMÉTRICO CON EL PANEL DE HORARIOS) ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/60 pb-4">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="h-9 w-9 rounded-xl bg-brand-500/15 border border-brand-500/30 text-brand-400 grid place-items-center shrink-0">
            <SlidersHorizontal className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-black text-foreground whitespace-nowrap">Automatizaciones & Cierres</h2>
              <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-brand-500/15 text-brand-400 border border-brand-500/30 shrink-0 whitespace-nowrap">
                Reglas del Chat
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
              Gestión centralizada de auto-cierre, fuera de horario, fin de jornada, encuesta y evaluación de clientes.
            </p>
          </div>
        </div>

        <div className="shrink-0 self-start sm:self-center">
          <span
            className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-2 whitespace-nowrap shrink-0 ${
              activeRulesCount > 0
                ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                : "bg-muted text-muted-foreground border-border/60"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                activeRulesCount > 0 ? "bg-emerald-400 animate-pulse" : "bg-muted-foreground"
              }`}
            />
            {activeRulesCount} de 5 Activas
          </span>
        </div>
      </div>

      {/* ── CONTENIDO PRINCIPAL: 5 HERRAMIENTAS MODULARES EN TARJETAS INDEPENDIENTES ── */}
      <div className="space-y-3 flex-1 flex flex-col justify-between">
        {/* ── TARJETA 1: AUTO-CIERRE POR INACTIVIDAD ── */}
        <div
          className={`p-3.5 sm:p-4 rounded-xl border transition-all space-y-3 ${
            enabled
              ? "bg-muted/20 border-border/80 shadow-xs ring-1 ring-emerald-500/15"
              : "bg-muted/10 border-border/40"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`h-9 w-9 rounded-xl grid place-items-center shrink-0 transition-colors ${
                  enabled ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30" : "bg-muted text-muted-foreground"
                }`}
              >
                <Clock className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-black tracking-tight text-foreground whitespace-nowrap">
                    Auto-Cierre por Inactividad
                  </h3>
                  <span
                    className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ${
                      enabled
                        ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                        : "bg-muted text-muted-foreground border border-border"
                    }`}
                  >
                    {enabled ? "Activado" : "Apagado"}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {enabled
                    ? `Cierra automáticamente los chats que tengan más de ${inactivityMinutes} min sin respuesta del cliente.`
                    : "El auto-cierre está apagado. Ningún chat se cerrará de manera automática."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
              <span className="text-xs font-bold text-muted-foreground">
                {enabled ? "ON" : "OFF"}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                onClick={handleToggle}
                disabled={loading}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  enabled ? "bg-emerald-500" : "bg-muted-foreground/30"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                    enabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Controles cuando está habilitado */}
          {enabled && (
            <div className="pt-3 border-t border-border/40 space-y-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                    Tiempo de espera sin respuesta del cliente:
                  </label>
                  <span className="text-xs font-black tabular-nums text-emerald-400">
                    {inactivityMinutes} min
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {TIME_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => handleSelectPreset(preset.value)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        inactivityMinutes === preset.value
                          ? "bg-emerald-600 text-white shadow-xs ring-1 ring-emerald-500"
                          : "bg-background/60 hover:bg-muted text-muted-foreground hover:text-foreground border border-border/40"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}

                  <div className="flex items-center gap-1.5 ml-auto">
                    <span className="text-[11px] text-muted-foreground font-medium">Personalizado:</span>
                    <input
                      type="number"
                      min="1"
                      max="1440"
                      value={inactivityMinutes || ""}
                      onChange={handleMinutesChange}
                      className="w-16 h-8 rounded-lg border border-border bg-background px-2 text-center text-xs font-bold tabular-nums focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                    <span className="text-[11px] text-muted-foreground font-medium">min</span>
                  </div>
                </div>
              </div>

              {/* Aviso automático 2 minutos antes del cierre */}
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => setShowPreWarningEditor((prev) => !prev)}
                    className="flex-1 flex items-center justify-between text-left text-xs font-bold text-foreground hover:text-amber-500 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertCircle className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                      <span className="truncate">Aviso previo 2 min antes del cierre</span>
                      <span className="text-[10px] text-muted-foreground font-normal shrink-0">
                        {inactivityMinutes > 2
                          ? `(al min ${inactivityMinutes - 2} · ${preWarningMessage.length} caracteres)`
                          : "(requiere > 2 min)"}
                      </span>
                    </div>
                    <ChevronDown
                      className={`h-3.5 w-3.5 mr-2 shrink-0 transition-transform duration-200 ${
                        showPreWarningEditor ? "rotate-180 text-foreground" : ""
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={preWarningEnabled}
                    onClick={() => {
                      setPreWarningEnabled((p) => !p);
                      setHasChanges(true);
                    }}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                      preWarningEnabled ? "bg-amber-500" : "bg-muted-foreground/30"
                    }`}
                    title={preWarningEnabled ? "Desactivar aviso previo" : "Activar aviso previo"}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${
                        preWarningEnabled ? "translate-x-4" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {showPreWarningEditor && (
                  <div className="p-3.5 pt-2 border-t border-amber-500/20 space-y-2 bg-background/60">
                    <p className="text-[11px] text-muted-foreground">
                      Se envía en automático 2 minutos antes del cierre configurado (no aplica para chats Saliente ni pausados).
                    </p>
                    <textarea
                      value={preWarningMessage}
                      onChange={(e) => {
                        setPreWarningMessage(e.target.value);
                        setHasChanges(true);
                      }}
                      rows={4}
                      className="w-full rounded-lg border border-border bg-background p-2.5 text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-amber-500 resize-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setPreWarningMessage(DEFAULT_PRE_WARNING_MESSAGE);
                          setHasChanges(true);
                          toast.info("Aviso previo restablecido al predeterminado");
                        }}
                        className="flex items-center gap-1 text-[10px] font-bold text-muted-foreground hover:text-foreground"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        Restablecer aviso original
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Mensaje de despedida */}
              <div className="rounded-xl border border-border/40 bg-background/60 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowMessageEditor((prev) => !prev)}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-bold text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <MessageSquare className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Mensaje de despedida enviado al cerrar el caso</span>
                    <span className="text-[10px] text-muted-foreground font-normal">
                      ({closeMessage.length} caracteres)
                    </span>
                  </div>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      showMessageEditor ? "rotate-180 text-foreground" : ""
                    }`}
                  />
                </button>

                {showMessageEditor && (
                  <div className="p-3.5 pt-1 border-t border-border/30 space-y-2">
                    <textarea
                      value={closeMessage}
                      onChange={(e) => {
                        setCloseMessage(e.target.value);
                        setHasChanges(true);
                      }}
                      rows={3}
                      className="w-full rounded-lg border border-border bg-background p-2.5 text-xs leading-relaxed focus:outline-none focus:ring-1 focus:ring-emerald-500 resize-none"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setCloseMessage(DEFAULT_CLOSE_MESSAGE);
                          setHasChanges(true);
                          toast.info("Mensaje restablecido al predeterminado");
                        }}
                        className="flex items-center gap-1 text-[10px] font-bold text-muted-foreground hover:text-foreground"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        Restablecer mensaje original
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {!enabled && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-center gap-2 text-amber-500 text-xs">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>El sistema no cerrará tickets por inactividad. Los agentes deben cerrarlos manualmente.</span>
            </div>
          )}
        </div>

        {/* ── TARJETA 2: RESPUESTAS FUERA DE HORARIO ── */}
        <div
          className={`p-3.5 sm:p-4 rounded-xl border transition-all space-y-3 ${
            afterHoursEnabled
              ? "bg-muted/20 border-border/80 shadow-xs ring-1 ring-indigo-500/15"
              : "bg-muted/10 border-border/40"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`h-9 w-9 rounded-xl grid place-items-center shrink-0 transition-colors ${
                  afterHoursEnabled ? "bg-indigo-500/15 text-indigo-400 border border-indigo-500/30" : "bg-muted text-muted-foreground"
                }`}
              >
                <Moon className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-black tracking-tight text-foreground whitespace-nowrap">
                    Respuestas Fuera de Horario
                  </h3>
                  <span
                    className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ${
                      !afterHoursEnabled
                        ? "bg-muted text-muted-foreground border border-border"
                        : afterHoursMode === "holiday_season"
                          ? "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                          : afterHoursMode === "holidays"
                            ? "bg-purple-500/15 text-purple-400 border border-purple-500/30"
                            : "bg-indigo-500/15 text-indigo-400 border border-indigo-500/30"
                    }`}
                  >
                    {afterHoursEnabled
                      ? afterHoursMode === "holiday_season"
                        ? "Temporada festiva"
                        : afterHoursMode === "holidays"
                          ? "Feriados"
                          : "Activado"
                      : "Apagado"}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {afterHoursEnabled
                    ? afterHoursMode === "holiday_season"
                      ? (seasonalStart || seasonalEnd
                          ? "Envía el aviso festivo todo el día dentro del rango Desde/Hasta configurado."
                          : "Usa la plantilla festiva en tus Feriados / Fechas especiales activos (mantiene normal el resto de días).")
                      : afterHoursMode === "holidays"
                        ? "Usa la plantilla de feriados en los días marcados a la izquierda (reemplaza {feriado})."
                        : "Envía respuestas automáticas fuera de horario L-V, fines de semana y feriados activos."
                    : "Desactivado. No se enviará respuesta automática si un cliente escribe fuera de horario."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
              <span className="text-xs font-bold text-muted-foreground">
                {afterHoursEnabled ? "ON" : "OFF"}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={afterHoursEnabled}
                onClick={() => {
                  setAfterHoursEnabled((v) => !v);
                  setHasChanges(true);
                }}
                disabled={loading}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  afterHoursEnabled ? "bg-indigo-500" : "bg-muted-foreground/30"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                    afterHoursEnabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Selector de Tipo de Mensaje (3 tipos) */}
          <div className="space-y-2 pt-0.5">
            <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
              Tipo de mensaje activo:
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setAfterHoursMode("normal");
                  setShowAfterHoursEditor(true);
                  setHasChanges(true);
                }}
                disabled={loading}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-left text-xs font-bold transition-all cursor-pointer ${
                  afterHoursMode === "normal"
                    ? "bg-indigo-500/15 border-indigo-500/50 text-indigo-400 shadow-xs"
                    : "bg-background/50 border-border/50 text-muted-foreground hover:text-foreground hover:bg-muted/40"
                }`}
              >
                <Moon className="h-3.5 w-3.5 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate">Fuera de horario</div>
                  <div className="text-[10px] font-normal opacity-80 truncate">Noches L-V y fines de semana</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAfterHoursMode("holidays");
                  setShowAfterHoursEditor(true);
                  setHasChanges(true);
                }}
                disabled={loading}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-left text-xs font-bold transition-all cursor-pointer ${
                  afterHoursMode === "holidays"
                    ? "bg-purple-500/15 border-purple-500/50 text-purple-400 shadow-xs"
                    : "bg-background/50 border-border/50 text-muted-foreground hover:text-foreground hover:bg-muted/40"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate">Feriados</div>
                  <div className="text-[10px] font-normal opacity-80 truncate">Días feriados ({`{feriado}`})</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAfterHoursMode("holiday_season");
                  setShowAfterHoursEditor(true);
                  setHasChanges(true);
                }}
                disabled={loading}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-left text-xs font-bold transition-all cursor-pointer ${
                  afterHoursMode === "holiday_season"
                    ? "bg-amber-500/15 border-amber-500/50 text-amber-400 shadow-xs"
                    : "bg-background/50 border-border/50 text-muted-foreground hover:text-foreground hover:bg-muted/40"
                }`}
              >
                <Calendar className="h-3.5 w-3.5 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate">Temporada festiva</div>
                  <div className="text-[10px] font-normal opacity-80 truncate">Fechas especiales o rango</div>
                </div>
              </button>
            </div>

            {afterHoursMode === "holiday_season" && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="font-semibold text-muted-foreground">Desde:</span>
                    <input
                      type="date"
                      value={seasonalStart}
                      onChange={(e) => {
                        setSeasonalStart(e.target.value);
                        setHasChanges(true);
                      }}
                      className="bg-background px-2 py-1 rounded-md border border-border text-foreground font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="font-semibold text-muted-foreground">Hasta:</span>
                    <input
                      type="date"
                      value={seasonalEnd}
                      onChange={(e) => {
                        setSeasonalEnd(e.target.value);
                        setHasChanges(true);
                      }}
                      className="bg-background px-2 py-1 rounded-md border border-border text-foreground font-mono text-[11px] focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  {(seasonalStart || seasonalEnd) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSeasonalStart("");
                        setSeasonalEnd("");
                        setHasChanges(true);
                      }}
                      className="text-[10px] font-semibold text-muted-foreground hover:text-foreground px-2 py-1 rounded-md hover:bg-muted transition-colors cursor-pointer"
                    >
                      Limpiar fechas
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-muted-foreground leading-snug">
                  {seasonalStart || seasonalEnd
                    ? "Mientras la fecha actual (hora Costa Rica) esté dentro del rango, responderá con esta plantilla todo el día; fuera del rango vuelve al horario normal."
                    : "Con fechas vacías: las fechas marcadas como ESPECIAL en el panel izquierdo usan esta plantilla automáticamente, y los feriados OBLIGATORIO/NO OBLIG. usan la plantilla de Feriados."}
                </p>
              </div>
            )}
          </div>

          {/* Editor de plantilla del mensaje según el tipo seleccionado */}
          <div className="rounded-xl border border-border/40 bg-background/60 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAfterHoursEditor((v) => !v)}
              className="flex items-center justify-between w-full text-left p-2.5 text-xs font-semibold text-foreground hover:bg-muted/40 transition-colors group"
            >
              <div className="flex items-center gap-2 min-w-0">
                <MessageSquare
                  className={`h-3.5 w-3.5 shrink-0 ${
                    afterHoursMode === "holiday_season"
                      ? "text-amber-400"
                      : afterHoursMode === "holidays"
                        ? "text-purple-400"
                        : "text-indigo-400"
                  }`}
                />
                <span className="truncate">
                  {afterHoursMode === "holiday_season"
                    ? "Plantilla: Cierre por temporada festiva"
                    : afterHoursMode === "holidays"
                      ? "Plantilla: Feriados"
                      : "Plantilla: Fuera de horario"}
                </span>
                <span className="text-[10px] text-muted-foreground font-normal shrink-0">
                  ({(afterHoursMode === "holiday_season" ? seasonalMsg : afterHoursMode === "holidays" ? holidayMsg : afterHoursMsg).length} caracteres)
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground group-hover:text-foreground shrink-0">
                <span>{showAfterHoursEditor ? "Ocultar" : "Personalizar"}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                    showAfterHoursEditor ? "rotate-180" : ""
                  }`}
                />
              </div>
            </button>

            {showAfterHoursEditor && (
              <div className="p-3.5 pt-1 border-t border-border/30 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    {afterHoursMode === "holiday_season"
                      ? "Texto del mensaje para cierre por temporada festiva:"
                      : afterHoursMode === "holidays"
                        ? "Texto en días feriados (usa {feriado} para el nombre):"
                        : "Texto del mensaje al recibir chat fuera de turno:"}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (afterHoursMode === "holiday_season") {
                        setSeasonalMsg(DEFAULT_SEASONAL_CLOSURE_MSG);
                        setSeasonalMsgDirty(true);
                      } else if (afterHoursMode === "holidays") {
                        setHolidayMsg(DEFAULT_HOLIDAY_MESSAGE);
                        setHolidayMsgDirty(true);
                      } else {
                        setAfterHoursMsg(DEFAULT_AFTER_HOURS_MSG);
                      }
                      setHasChanges(true);
                      toast.info("Plantilla restablecida a la predeterminada");
                    }}
                    className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors px-2 py-0.5 rounded-md hover:bg-muted shrink-0"
                  >
                    <RotateCcw className="h-2.5 w-2.5" /> Restablecer
                  </button>
                </div>

                <textarea
                  value={
                    afterHoursMode === "holiday_season"
                      ? seasonalMsg
                      : afterHoursMode === "holidays"
                        ? holidayMsg
                        : afterHoursMsg
                  }
                  onChange={(e) => {
                    if (afterHoursMode === "holiday_season") {
                      setSeasonalMsg(e.target.value);
                      setSeasonalMsgDirty(true);
                    } else if (afterHoursMode === "holidays") {
                      setHolidayMsg(e.target.value);
                      setHolidayMsgDirty(true);
                    } else {
                      setAfterHoursMsg(e.target.value);
                    }
                    setHasChanges(true);
                  }}
                  rows={4}
                  className={`w-full text-xs rounded-lg border border-border bg-background p-2.5 focus:outline-none focus:ring-1 resize-none leading-relaxed ${
                    afterHoursMode === "holiday_season"
                      ? "focus:ring-amber-500"
                      : afterHoursMode === "holidays"
                        ? "focus:ring-purple-500"
                        : "focus:ring-indigo-500"
                  }`}
                  placeholder={
                    afterHoursMode === "holiday_season"
                      ? "Escriba la plantilla de cierre por temporada festiva..."
                      : afterHoursMode === "holidays"
                        ? "Escriba la plantilla para días feriados (puede incluir {feriado})..."
                        : "Escriba el mensaje para el cliente..."
                  }
                />
              </div>
            )}
          </div>
        </div>

        {/* ── TARJETA 3: CIERRE GENERAL AL FIN DE JORNADA ── */}
        <div
          className={`p-3.5 sm:p-4 rounded-xl border transition-all space-y-3 ${
            dailyCloseEnabled
              ? "bg-muted/20 border-border/80 shadow-xs ring-1 ring-amber-500/15"
              : "bg-muted/10 border-border/40"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`h-9 w-9 rounded-xl grid place-items-center shrink-0 transition-colors ${
                  dailyCloseEnabled ? "bg-amber-500/15 text-amber-400 border border-amber-500/30" : "bg-muted text-muted-foreground"
                }`}
              >
                <LogOut className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-black tracking-tight text-foreground whitespace-nowrap">
                    Cierre General al Fin de Jornada
                  </h3>
                  <span
                    className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ${
                      dailyCloseEnabled
                        ? "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                        : "bg-muted text-muted-foreground border border-border"
                    }`}
                  >
                    {dailyCloseEnabled ? `Corte a las ${dailyCloseTime}` : "Apagado"}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {dailyCloseEnabled
                    ? `Cierra automáticamente los chats que sigan abiertos a las ${dailyCloseTime} y envía mensaje de cierre.`
                    : "Desactivado. Los casos abiertos no se cerrarán masivamente al finalizar la jornada."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
              <span className="text-xs font-bold text-muted-foreground">
                {dailyCloseEnabled ? "ON" : "OFF"}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={dailyCloseEnabled}
                onClick={() => {
                  setDailyCloseEnabled((v) => !v);
                  setHasChanges(true);
                }}
                disabled={loading}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  dailyCloseEnabled ? "bg-amber-500" : "bg-muted-foreground/30"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                    dailyCloseEnabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Configuración de hora y mensaje */}
          <div className="space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-2.5 rounded-xl bg-background/60 border border-border/40">
              <div className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 text-amber-500" />
                <span className="text-xs font-bold">Hora de corte general:</span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1">
                  {DAILY_TIME_PRESETS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setDailyCloseTime(t);
                        setHasChanges(true);
                      }}
                      className={`px-2 py-0.5 text-[10px] font-bold rounded-md transition-colors ${
                        dailyCloseTime === t
                          ? "bg-amber-500 text-white shadow-xs"
                          : "bg-muted hover:bg-muted/80 text-muted-foreground"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>

                <input
                  type="time"
                  value={dailyCloseTime}
                  onChange={(e) => {
                    setDailyCloseTime(e.target.value);
                    setHasChanges(true);
                  }}
                  className="text-xs font-mono font-bold bg-background border border-border rounded-md px-2 py-1 focus:outline-none focus:ring-1 focus:ring-amber-500"
                />
              </div>
            </div>

            <div className="rounded-xl border border-border/40 bg-background/60 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowDailyCloseEditor((v) => !v)}
                className="flex items-center justify-between w-full text-left p-2.5 text-xs font-semibold text-foreground hover:bg-muted/40 transition-colors group"
              >
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-3.5 w-3.5 text-amber-500" />
                  <span>Mensaje enviado al cerrar los casos</span>
                  <span className="text-[10px] text-muted-foreground font-normal">
                    ({dailyCloseMsg.length} caracteres)
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground group-hover:text-foreground">
                  <span>{showDailyCloseEditor ? "Ocultar" : "Personalizar"}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      showDailyCloseEditor ? "rotate-180" : ""
                    }`}
                  />
                </div>
              </button>

              {showDailyCloseEditor && (
                <div className="p-3.5 pt-1 border-t border-border/30 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                      Texto del mensaje al cerrar los casos por fin de jornada:
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setDailyCloseMsg(DEFAULT_DAILY_CLOSE_MSG);
                        setHasChanges(true);
                        toast.info("Mensaje restablecido al predeterminado");
                      }}
                      className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors px-2 py-0.5 rounded-md hover:bg-muted"
                    >
                      <RotateCcw className="h-2.5 w-2.5" /> Restablecer
                    </button>
                  </div>

                  <textarea
                    value={dailyCloseMsg}
                    onChange={(e) => {
                      setDailyCloseMsg(e.target.value);
                      setHasChanges(true);
                    }}
                    rows={3}
                    className="w-full text-xs rounded-lg border border-border bg-background p-2.5 focus:outline-none focus:ring-1 focus:ring-amber-500 resize-none leading-relaxed"
                    placeholder="Escriba el mensaje de fin de jornada..."
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ── TARJETA 4: ENCUESTA DE SATISFACCIÓN (WHATSAPP) ── */}
        <div
          className={`p-3.5 sm:p-4 rounded-xl border transition-all space-y-3 ${
            surveyEnabled
              ? "bg-muted/20 border-border/80 shadow-xs ring-1 ring-sky-500/15"
              : "bg-muted/10 border-border/40"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`h-9 w-9 rounded-xl grid place-items-center shrink-0 transition-colors ${
                  surveyEnabled ? "bg-sky-500/15 text-sky-400 border border-sky-500/30" : "bg-muted text-muted-foreground"
                }`}
              >
                <Star className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-black tracking-tight text-foreground whitespace-nowrap">
                    Encuesta de Satisfacción (WhatsApp)
                  </h3>
                  <span
                    className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ${
                      surveyEnabled
                        ? "bg-sky-500/15 text-sky-400 border border-sky-500/30"
                        : "bg-muted text-muted-foreground border border-border"
                    }`}
                  >
                    {surveyEnabled ? "Activado" : "Apagado"}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {surveyEnabled
                    ? "Envía automáticamente una encuesta de satisfacción (calificación 1 al 5) por WhatsApp al cliente al cerrarse un caso."
                    : "Desactivado. Al cerrar un caso no se enviará encuesta y finalizará directamente sin esperar calificación."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
              <span className="text-xs font-bold text-muted-foreground">
                {surveyEnabled ? "ON" : "OFF"}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={surveyEnabled}
                onClick={() => {
                  setSurveyEnabled((v) => !v);
                  setHasChanges(true);
                }}
                disabled={loading}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  surveyEnabled ? "bg-sky-500" : "bg-muted-foreground/30"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                    surveyEnabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Plantilla de texto predeterminada para la encuesta */}
          <div className="rounded-xl border border-border/40 bg-background/60 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowSurveyEditor((v) => !v)}
              className="flex items-center justify-between w-full text-left p-2.5 text-xs font-semibold text-foreground hover:bg-muted/40 transition-colors group"
            >
              <div className="flex items-center gap-2">
                <MessageSquare className="h-3.5 w-3.5 text-sky-400" />
                <span>Plantilla de texto predeterminada para la encuesta</span>
                <span className="text-[10px] text-muted-foreground font-normal">
                  ({surveyMsg.length} caracteres)
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground group-hover:text-foreground">
                <span>{showSurveyEditor ? "Ocultar" : "Personalizar"}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                    showSurveyEditor ? "rotate-180" : ""
                  }`}
                />
              </div>
            </button>

            {showSurveyEditor && (
              <div className="p-3.5 pt-1 border-t border-border/30 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Texto enviado solicitando la calificación del cliente (1 al 5):
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setSurveyMsg(DEFAULT_SURVEY_MSG);
                      setHasChanges(true);
                      toast.info("Mensaje restablecido a la plantilla original");
                    }}
                    className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors px-2 py-0.5 rounded-md hover:bg-muted"
                  >
                    <RotateCcw className="h-2.5 w-2.5" /> Restablecer
                  </button>
                </div>

                <textarea
                  value={surveyMsg}
                  onChange={(e) => {
                    setSurveyMsg(e.target.value);
                    setHasChanges(true);
                  }}
                  rows={3}
                  className="w-full text-xs rounded-lg border border-border bg-background p-2.5 focus:outline-none focus:ring-1 focus:ring-sky-500 resize-none leading-relaxed"
                  placeholder="Escriba el texto para solicitar la calificación..."
                />
              </div>
            )}
          </div>

          {!surveyEnabled && (
            <div className="p-2.5 rounded-lg bg-muted/30 border border-border/40 flex items-center gap-2 text-muted-foreground text-xs">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-sky-500/70" />
              <span>La encuesta está apagada. Al cerrar los casos se finalizarán directamente sin solicitar calificación por WhatsApp.</span>
            </div>
          )}
        </div>

        {/* ── TARJETA 5: CALIFICACIÓN DEL CLIENTE POR EL AGENTE ── */}
        <div
          className={`p-3.5 sm:p-4 rounded-xl border transition-all space-y-3 ${
            agentRatingEnabled
              ? "bg-muted/20 border-border/80 shadow-xs ring-1 ring-violet-500/15"
              : "bg-muted/10 border-border/40"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div
                className={`h-9 w-9 rounded-xl grid place-items-center shrink-0 transition-colors ${
                  agentRatingEnabled ? "bg-violet-500/15 text-violet-400 border border-violet-500/30" : "bg-muted text-muted-foreground"
                }`}
              >
                <UserCheck className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-black tracking-tight text-foreground whitespace-nowrap">
                    Calificación del Cliente por el Agente
                  </h3>
                  <span
                    className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ${
                      agentRatingEnabled
                        ? "bg-violet-500/15 text-violet-400 border border-violet-500/30"
                        : "bg-muted text-muted-foreground border border-border"
                    }`}
                  >
                    {agentRatingEnabled ? "Activado" : "Apagado"}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {agentRatingEnabled
                    ? "Muestra al técnico una ventana modal para evaluar al cliente (1 al 5) antes de cerrar el ticket."
                    : "Desactivado. Al cerrar un caso, el ticket se cierra de inmediato sin solicitar calificación al agente."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
              <span className="text-xs font-bold text-muted-foreground">
                {agentRatingEnabled ? "ON" : "OFF"}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={agentRatingEnabled}
                onClick={() => {
                  setAgentRatingEnabled((v) => !v);
                  setHasChanges(true);
                }}
                disabled={loading}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  agentRatingEnabled ? "bg-violet-500" : "bg-muted-foreground/30"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                    agentRatingEnabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Ajustes adicionales cuando está activado */}
          {agentRatingEnabled && (
            <div className="rounded-xl border border-border/40 bg-background/60 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAgentRatingEditor((v) => !v)}
                className="flex items-center justify-between w-full text-left p-2.5 text-xs font-semibold text-foreground hover:bg-muted/40 transition-colors group"
              >
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-violet-400" />
                  <span>Ajustes de evaluación al cliente</span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground group-hover:text-foreground">
                  <span>{showAgentRatingEditor ? "Ocultar" : "Personalizar"}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      showAgentRatingEditor ? "rotate-180" : ""
                    }`}
                  />
                </div>
              </button>

              {showAgentRatingEditor && (
                <div className="p-3.5 pt-1 border-t border-border/30 space-y-3">
                  {/* Opción 1: Permitir omitir */}
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-foreground">Permitir omitir calificación</p>
                      <p className="text-[10px] text-muted-foreground">Muestra la opción Cerrar caso sin calificar para no demorar al técnico.</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={agentRatingAllowSkip}
                      onClick={() => {
                        setAgentRatingAllowSkip((v) => !v);
                        setHasChanges(true);
                      }}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                        agentRatingAllowSkip ? "bg-violet-500" : "bg-muted-foreground/30"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition duration-200 ease-in-out ${
                          agentRatingAllowSkip ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Opción 2: Requerir comentario en notas bajas */}
                  <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-border/30">
                    <div>
                      <p className="text-xs font-bold text-foreground">Exigir notas si la calificación es baja (≤ 2 estrellas)</p>
                      <p className="text-[10px] text-muted-foreground">Obliga al agente a justificar por escrito el motivo de calificar negativamente al cliente.</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={agentRatingRequireComment}
                      onClick={() => {
                        setAgentRatingRequireComment((v) => !v);
                        setHasChanges(true);
                      }}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                        agentRatingRequireComment ? "bg-violet-500" : "bg-muted-foreground/30"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition duration-200 ease-in-out ${
                          agentRatingRequireComment ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {!agentRatingEnabled && (
            <div className="p-2.5 rounded-lg bg-muted/30 border border-border/40 flex items-center gap-2 text-muted-foreground text-xs">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-violet-500/70" />
              <span>Calificación del agente apagada. Los casos se cerrarán de inmediato sin solicitar calificación.</span>
            </div>
          )}
        </div>
      </div>

      {/* ── FOOTER UNIFICADO (SIMÉTRICO CON EL PANEL DE HORARIOS) ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-border/60 mt-auto">
        <p className="text-[11px] text-muted-foreground">
          {hasChanges ? (
            <span className="flex items-center gap-1.5 text-amber-500 font-medium">
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
              Hay cambios pendientes por guardar.
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-emerald-500 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              Configuración sincronizada con la base de datos.
            </span>
          )}
        </p>

        <button
          type="button"
          onClick={handleSave}
          disabled={saving || loading || !hasChanges}
          className={`flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold transition-all shadow-md ${
            hasChanges
              ? "bg-brand-600 hover:bg-brand-500 text-white shadow-brand-500/20 cursor-pointer"
              : "bg-muted text-muted-foreground cursor-not-allowed opacity-60"
          }`}
        >
          {saving ? (
            <span>Guardando cambios...</span>
          ) : (
            <>
              <CheckCircle2 className="h-4 w-4" />
              <span>Guardar Configuración</span>
            </>
          )}
        </button>
      </div>
    </section>
  );
}
