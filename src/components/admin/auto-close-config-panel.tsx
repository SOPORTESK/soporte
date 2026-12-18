"use client";

import React, { useState, useEffect } from "react";
import {
  Clock,
  CheckCircle2,
  RotateCcw,
  Sparkles,
  Moon,
  LogOut,
  Star,
  SlidersHorizontal,
  UserCheck,
  Calendar,
  AlertTriangle,
  BellRing,
  Save,
} from "lucide-react";
import { toast } from "sonner";
import {
  AfterHoursMode,
  DEFAULT_AFTER_HOURS_MSG,
  DEFAULT_SEASONAL_CLOSURE_MSG,
} from "@/lib/after-hours";
import { DEFAULT_HOLIDAY_MESSAGE, getDateStrCR } from "@/lib/cr-holidays";

const DEFAULT_CLOSE_MESSAGE =
  "Debido a que no hemos recibido respuesta, vamos a cerrar esta conversación. Si necesita ayuda, con gusto le atendemos. ¡Que tenga un buen día!";

const DEFAULT_PRE_WARNING_MESSAGE =
  "Estimado cliente, si no recibimos respuesta de su parte durante los próximos 2 minutos, daremos por finalizada esta conversación.\n\nRecuerde que puede contactarnos nuevamente cuando lo necesite. Con gusto le atenderemos.";

const DEFAULT_DAILY_CLOSE_MSG =
  "Estimado cliente, informamos que nuestra jornada de atención ha finalizado por hoy. Procedemos al cierre de esta sesión. Si requiere asistencia adicional, por favor escríbanos en nuestro horario habitual y con gusto le atenderemos.";

const DEFAULT_SURVEY_MSG =
  "¿Cómo calificaría la atención recibida? Responda con un número del 1 al 5, donde 1 es muy mala y 5 es excelente.";

const TIME_PRESETS = [
  { label: "5m", value: 5 },
  { label: "10m", value: 10 },
  { label: "15m", value: 15 },
  { label: "30m", value: 30 },
  { label: "1h", value: 60 },
  { label: "2h", value: 120 },
];

const DAILY_TIME_PRESETS = ["17:00", "17:30", "18:00", "18:30", "19:00", "20:00"];

type RuleTab = "autoclose" | "afterhours" | "dailyclose" | "survey" | "agentrating";

function MiniSwitch({
  checked,
  onChange,
  color = "emerald",
  ariaLabel,
}: {
  checked: boolean;
  onChange: (e: React.MouseEvent) => void;
  color?: "emerald" | "indigo" | "amber" | "violet" | "sky";
  ariaLabel: string;
}) {
  const activeBg: Record<string, string> = {
    emerald: "bg-emerald-500",
    indigo: "bg-indigo-500",
    amber: "bg-amber-500",
    violet: "bg-violet-500",
    sky: "bg-sky-500",
  };
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={onChange}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none ${
        checked ? activeBg[color] : "bg-muted-foreground/30"
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${
          checked ? "translate-x-4" : "translate-x-0"
        }`}
      />
    </button>
  );
}

export function AutoCloseConfigPanel() {
  const [selectedRule, setSelectedRule] = useState<RuleTab>("autoclose");

  // Sección 1: Auto-cierre por inactividad
  const [enabled, setEnabled] = useState<boolean>(true);
  const [inactivityMinutes, setInactivityMinutes] = useState<number>(10);
  const [closeMessage, setCloseMessage] = useState<string>(DEFAULT_CLOSE_MESSAGE);
  const [preWarningEnabled, setPreWarningEnabled] = useState<boolean>(true);
  const [preWarningMessage, setPreWarningMessage] = useState<string>(DEFAULT_PRE_WARNING_MESSAGE);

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

  // Sección 3: Cierre general al fin de jornada
  const [dailyCloseEnabled, setDailyCloseEnabled] = useState<boolean>(false);
  const [dailyCloseTime, setDailyCloseTime] = useState<string>("18:00");
  const [dailyCloseMsg, setDailyCloseMsg] = useState<string>(DEFAULT_DAILY_CLOSE_MSG);

  // Sección 4: Encuesta de Satisfacción (WhatsApp)
  const [surveyEnabled, setSurveyEnabled] = useState<boolean>(false);
  const [surveyMsg, setSurveyMsg] = useState<string>(DEFAULT_SURVEY_MSG);

  // Sección 5: Calificación del Cliente por el Agente
  const [agentRatingEnabled, setAgentRatingEnabled] = useState<boolean>(true);
  const [agentRatingAllowSkip, setAgentRatingAllowSkip] = useState<boolean>(true);
  const [agentRatingRequireComment, setAgentRatingRequireComment] = useState<boolean>(false);

  // Estado general
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [hasChanges, setHasChanges] = useState<boolean>(false);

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
  const afterHoursLabel =
    afterHoursMode === "holiday_season"
      ? "Temporada festiva"
      : afterHoursMode === "holidays"
        ? "Feriados CR"
        : "Fuera de horario";

  const rules: Array<{
    id: RuleTab;
    title: string;
    subtitle: string;
    enabled: boolean;
    color: "emerald" | "indigo" | "amber" | "violet" | "sky";
    icon: React.ReactNode;
    onToggle: (e: React.MouseEvent) => void;
  }> = [
    {
      id: "autoclose",
      title: "Auto-Cierre Inactividad",
      subtitle: enabled ? `${inactivityMinutes || 10} min${preWarningEnabled ? " · Aviso -2m" : ""}` : "Desactivado",
      enabled,
      color: "emerald",
      icon: <Clock className="h-4 w-4" />,
      onToggle: (e) => {
        e.stopPropagation();
        setEnabled((p) => !p);
        setHasChanges(true);
      },
    },
    {
      id: "afterhours",
      title: "Fuera de Horario",
      subtitle: afterHoursEnabled ? afterHoursLabel : "Desactivado",
      enabled: afterHoursEnabled,
      color: "indigo",
      icon: <Moon className="h-4 w-4" />,
      onToggle: (e) => {
        e.stopPropagation();
        setAfterHoursEnabled((p) => !p);
        setHasChanges(true);
      },
    },
    {
      id: "dailyclose",
      title: "Cierre Fin de Jornada",
      subtitle: dailyCloseEnabled ? `Diario a las ${dailyCloseTime} CR` : "Desactivado",
      enabled: dailyCloseEnabled,
      color: "amber",
      icon: <LogOut className="h-4 w-4" />,
      onToggle: (e) => {
        e.stopPropagation();
        setDailyCloseEnabled((p) => !p);
        setHasChanges(true);
      },
    },
    {
      id: "survey",
      title: "Encuesta WhatsApp",
      subtitle: surveyEnabled ? "Escala 1 al 5 al cerrar" : "Desactivado",
      enabled: surveyEnabled,
      color: "violet",
      icon: <Star className="h-4 w-4" />,
      onToggle: (e) => {
        e.stopPropagation();
        setSurveyEnabled((p) => !p);
        setHasChanges(true);
      },
    },
    {
      id: "agentrating",
      title: "Evaluación del Agente",
      subtitle: agentRatingEnabled
        ? agentRatingRequireComment
          ? "Comentario obligatorio"
          : agentRatingAllowSkip
            ? "Con opción a omitir"
            : "Calificación requerida"
        : "Desactivado",
      enabled: agentRatingEnabled,
      color: "sky",
      icon: <UserCheck className="h-4 w-4" />,
      onToggle: (e) => {
        e.stopPropagation();
        setAgentRatingEnabled((p) => !p);
        setHasChanges(true);
      },
    },
  ];

  const iconAccentMap: Record<string, string> = {
    emerald: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    indigo: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
    amber: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
    violet: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
    sky: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
  };

  return (
    <section className="rounded-2xl border border-border/60 bg-card shadow-sm overflow-hidden">
      {/* ── TOOLBAR SUPERIOR FIJA CON BOTÓN GUARDAR SIEMPRE ACCESIBLE ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-border/60 bg-muted/20">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-brand-500/15 border border-brand-500/25 text-brand-500 grid place-items-center shrink-0">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-black text-foreground">Reglas de Chat & Automatización</h2>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  activeRulesCount > 0
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                    : "bg-muted text-muted-foreground border-border/60"
                }`}
              >
                {activeRulesCount}/5 activas
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Selecciona una regla a la izquierda para ajustar su horario y plantilla de mensaje.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 ml-auto">
          {loading ? (
            <span className="text-[11px] text-muted-foreground">Cargando...</span>
          ) : hasChanges ? (
            <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
              Cambios sin guardar
            </span>
          ) : (
            <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hidden sm:flex items-center gap-1">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Sincronizado
            </span>
          )}

          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
              hasChanges
                ? "bg-brand-600 hover:bg-brand-500 text-white shadow-sm shadow-brand-500/25"
                : "bg-muted hover:bg-muted/80 text-foreground border border-border/60"
            }`}
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Guardando..." : "Guardar Cambios"}
          </button>
        </div>
      </div>

      {/* ── WORKSPACE MAESTRO-DETALLE ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Lista lateral de 5 reglas */}
        <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-border/60 bg-muted/10 p-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5">
          {rules.map((r) => {
            const isSelected = selectedRule === r.id;
            return (
              <div
                key={r.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedRule(r.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedRule(r.id);
                  }
                }}
                className={`group flex items-center justify-between gap-2.5 p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                  isSelected
                    ? "bg-card border-brand-500/45 shadow-xs ring-1 ring-brand-500/20"
                    : "bg-transparent border-transparent hover:bg-card/70 hover:border-border/60"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`h-8 w-8 rounded-lg grid place-items-center shrink-0 transition-colors ${
                      r.enabled ? iconAccentMap[r.color] : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {r.icon}
                  </div>
                  <div className="min-w-0">
                    <p className={`text-xs font-bold truncate ${isSelected ? "text-foreground" : "text-foreground/85"}`}>
                      {r.title}
                    </p>
                    <p className="text-[11px] text-muted-foreground truncate">{r.subtitle}</p>
                  </div>
                </div>
                <MiniSwitch
                  checked={r.enabled}
                  onChange={r.onToggle}
                  color={r.color}
                  ariaLabel={`Alternar ${r.title}`}
                />
              </div>
            );
          })}
        </aside>

        {/* Panel derecho de detalle y plantillas directas */}
        <div className="lg:col-span-8 p-4 sm:p-5 space-y-4">
          {/* ─── REGLA 1: AUTO-CIERRE POR INACTIVIDAD ─── */}
          {selectedRule === "autoclose" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-border/50">
                <div>
                  <h3 className="text-sm font-black text-foreground flex items-center gap-2">
                    Auto-Cierre por Inactividad
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        enabled ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {enabled ? "Activo" : "Apagado"}
                    </span>
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Cierra chats tras superar el tiempo de espera cuando el último mensaje fue saliente (del agente/IA).
                  </p>
                </div>
              </div>

              {/* Tiempo de espera */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Tiempo de espera sin respuesta del cliente
                  </label>
                  <span className="text-xs font-black text-emerald-600 dark:text-emerald-400">
                    {inactivityMinutes || 0} min
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {TIME_PRESETS.map((p) => {
                    const active = inactivityMinutes === p.value;
                    return (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => {
                          setInactivityMinutes(p.value);
                          setHasChanges(true);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                          active
                            ? "bg-emerald-500 text-white border-emerald-500 shadow-xs"
                            : "bg-muted/30 text-muted-foreground border-border/60 hover:text-foreground hover:border-border"
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                  <div className="flex items-center gap-1.5 ml-auto bg-muted/30 border border-border/60 rounded-lg px-2.5 py-1">
                    <span className="text-[11px] text-muted-foreground">Otro:</span>
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={inactivityMinutes || ""}
                      onChange={handleMinutesChange}
                      className="w-12 bg-transparent text-xs font-bold text-foreground focus:outline-none text-center"
                    />
                    <span className="text-[11px] text-muted-foreground">min</span>
                  </div>
                </div>
              </div>

              {/* Aviso previo 2 minutos antes */}
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <BellRing className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                    <span className="text-xs font-bold text-foreground">Aviso automático 2 min antes del cierre</span>
                    {preWarningEnabled && inactivityMinutes > 2 && (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400">
                        min {inactivityMinutes - 2}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setPreWarningMessage(DEFAULT_PRE_WARNING_MESSAGE);
                        setHasChanges(true);
                      }}
                      className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" /> Default
                    </button>
                    <MiniSwitch
                      checked={preWarningEnabled}
                      onChange={() => {
                        setPreWarningEnabled((p) => !p);
                        setHasChanges(true);
                      }}
                      color="amber"
                      ariaLabel="Activar aviso previo 2 minutos"
                    />
                  </div>
                </div>
                {preWarningEnabled && (
                  <>
                    {inactivityMinutes <= 2 && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        Con espera menor o igual a 2 min se recomienda subir a 3+ min para dar margen de respuesta.
                      </p>
                    )}
                    <textarea
                      value={preWarningMessage}
                      onChange={(e) => {
                        setPreWarningMessage(e.target.value);
                        setHasChanges(true);
                      }}
                      rows={3}
                      placeholder="Mensaje automático de advertencia 2 minutos antes..."
                      className="w-full rounded-lg border border-border/70 bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-amber-500/40 resize-y"
                    />
                  </>
                )}
              </div>

              {/* Mensaje final de cierre */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Mensaje final al cerrar el caso
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setCloseMessage(DEFAULT_CLOSE_MESSAGE);
                      setHasChanges(true);
                    }}
                    className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" /> Restablecer
                  </button>
                </div>
                <textarea
                  value={closeMessage}
                  onChange={(e) => {
                    setCloseMessage(e.target.value);
                    setHasChanges(true);
                  }}
                  rows={3}
                  placeholder="Mensaje enviado al cliente al cerrar el chat..."
                  className="w-full rounded-lg border border-border/70 bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/40 resize-y"
                />
              </div>
            </div>
          )}

          {/* ─── REGLA 2: RESPUESTAS FUERA DE HORARIO ─── */}
          {selectedRule === "afterhours" && (
            <div className="space-y-4">
              <div className="pb-3 border-b border-border/50">
                <h3 className="text-sm font-black text-foreground flex items-center gap-2">
                  Respuestas Fuera de Horario
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      afterHoursEnabled ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {afterHoursEnabled ? "Activo" : "Apagado"}
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Elige qué plantilla responde cuando ingresan mensajes fuera de la jornada laboral configurada.
                </p>
              </div>

              {/* Selector de los 3 modos */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    { id: "normal", label: "Fuera de Horario", desc: "Jornada habitual" },
                    { id: "holidays", label: "Feriados de Ley", desc: "Días marcados en CR" },
                    { id: "holiday_season", label: "Temporada Festiva", desc: "Cierre por rango" },
                  ] as const
                ).map((modeOpt) => {
                  const selected = afterHoursMode === modeOpt.id;
                  return (
                    <button
                      key={modeOpt.id}
                      type="button"
                      onClick={() => {
                        setAfterHoursMode(modeOpt.id);
                        setHasChanges(true);
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        selected
                          ? "bg-indigo-500/10 border-indigo-500/50 text-foreground ring-1 ring-indigo-500/20"
                          : "bg-muted/20 border-border/60 text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <p className="text-xs font-bold">{modeOpt.label}</p>
                      <p className="text-[10px] opacity-80">{modeOpt.desc}</p>
                    </button>
                  );
                })}
              </div>

              {afterHoursMode === "normal" && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Plantilla de respuesta fuera de horario
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setAfterHoursMsg(DEFAULT_AFTER_HOURS_MSG);
                        setHasChanges(true);
                      }}
                      className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" /> Default
                    </button>
                  </div>
                  <textarea
                    value={afterHoursMsg}
                    onChange={(e) => {
                      setAfterHoursMsg(e.target.value);
                      setHasChanges(true);
                    }}
                    rows={5}
                    className="w-full rounded-lg border border-border/70 bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/40 resize-y"
                  />
                </div>
              )}

              {afterHoursMode === "holidays" && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Plantilla para Feriados de Costa Rica
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setHolidayMsg(DEFAULT_HOLIDAY_MESSAGE);
                        setHolidayMsgDirty(true);
                        setHasChanges(true);
                      }}
                      className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" /> Default
                    </button>
                  </div>
                  <textarea
                    value={holidayMsg}
                    onChange={(e) => {
                      setHolidayMsg(e.target.value);
                      setHolidayMsgDirty(true);
                      setHasChanges(true);
                    }}
                    rows={5}
                    className="w-full rounded-lg border border-border/70 bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/40 resize-y"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Sincronizado automáticamente con las fechas activas en la pestaña Horario & Feriados.
                  </p>
                </div>
              )}

              {afterHoursMode === "holiday_season" && (() => {
                const todayCR = getDateStrCR();
                const seasonalCoversToday = Boolean(
                  (seasonalStart || seasonalEnd) &&
                    (!seasonalStart || todayCR >= seasonalStart) &&
                    (!seasonalEnd || todayCR <= seasonalEnd)
                );
                return (
                <div className="space-y-3">
                  {seasonalCoversToday ? (
                    <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-[11px] font-semibold flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                      <span>Activo hoy ({todayCR}) — responderá con esta plantilla todo el día.</span>
                    </div>
                  ) : (seasonalStart || seasonalEnd) ? (
                    <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-[11px] font-semibold flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Rango programado ({seasonalStart || "..."} → {seasonalEnd || "..."}) — hoy ({todayCR}) está fuera del rango.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (seasonalStart && todayCR < seasonalStart) setSeasonalStart(todayCR);
                          if (seasonalEnd && todayCR > seasonalEnd) setSeasonalEnd(todayCR);
                          setHasChanges(true);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-amber-500 text-white text-[10px] font-bold hover:bg-amber-600 transition-colors cursor-pointer shrink-0"
                      >
                        Incluir hoy
                      </button>
                    </div>
                  ) : (
                    <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-[11px] font-semibold flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Sin fechas Desde/Hasta: solo responderá en días marcados como feriado/especial en Horario & Feriados CR.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSeasonalStart(todayCR);
                          setSeasonalEnd(todayCR);
                          setHasChanges(true);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[10px] font-bold hover:bg-indigo-500 transition-colors cursor-pointer shrink-0"
                      >
                        Activar hoy ({todayCR})
                      </button>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-muted/20 p-3 rounded-xl border border-border/60">
                    <div>
                      <label className="text-[10px] font-bold uppercase text-muted-foreground flex items-center gap-1 mb-1">
                        <Calendar className="h-3 w-3 text-indigo-500" /> Desde (Fecha inicio)
                      </label>
                      <input
                        type="date"
                        value={seasonalStart}
                        onChange={(e) => {
                          setSeasonalStart(e.target.value);
                          setHasChanges(true);
                        }}
                        className="w-full rounded-lg border border-border/70 bg-background px-2.5 py-1.5 text-xs text-foreground"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase text-muted-foreground flex items-center gap-1 mb-1">
                        <Calendar className="h-3 w-3 text-indigo-500" /> Hasta (Fecha fin)
                      </label>
                      <input
                        type="date"
                        value={seasonalEnd}
                        onChange={(e) => {
                          setSeasonalEnd(e.target.value);
                          setHasChanges(true);
                        }}
                        className="w-full rounded-lg border border-border/70 bg-background px-2.5 py-1.5 text-xs text-foreground"
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Plantilla de Temporada Festiva (Navidad / Cierre especial)
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setSeasonalMsg(DEFAULT_SEASONAL_CLOSURE_MSG);
                          setSeasonalMsgDirty(true);
                          setHasChanges(true);
                        }}
                        className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" /> Default
                      </button>
                    </div>
                    <textarea
                      value={seasonalMsg}
                      onChange={(e) => {
                        setSeasonalMsg(e.target.value);
                        setSeasonalMsgDirty(true);
                        setHasChanges(true);
                      }}
                      rows={4}
                      className="w-full rounded-lg border border-border/70 bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-500/40 resize-y"
                    />
                  </div>
                </div>
                );
              })()}
            </div>
          )}

          {/* ─── REGLA 3: CIERRE FIN DE JORNADA ─── */}
          {selectedRule === "dailyclose" && (
            <div className="space-y-4">
              <div className="pb-3 border-b border-border/50">
                <h3 className="text-sm font-black text-foreground flex items-center gap-2">
                  Cierre General al Fin de Jornada
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      dailyCloseEnabled ? "bg-amber-500/15 text-amber-600 dark:text-amber-400" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {dailyCloseEnabled ? `Programado ${dailyCloseTime}` : "Apagado"}
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Barrido diario automático que cierra todos los casos que sigan abiertos al terminar la jornada (UTC-6).
                </p>
              </div>

              <div className="space-y-2">
                <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground block">
                  Hora diaria de cierre masivo
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {DAILY_TIME_PRESETS.map((t) => {
                    const active = dailyCloseTime === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          setDailyCloseTime(t);
                          setHasChanges(true);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                          active
                            ? "bg-amber-500 text-white border-amber-500 shadow-xs"
                            : "bg-muted/30 text-muted-foreground border-border/60 hover:text-foreground"
                        }`}
                      >
                        {t}
                      </button>
                    );
                  })}
                  <input
                    type="time"
                    value={dailyCloseTime}
                    onChange={(e) => {
                      setDailyCloseTime(e.target.value);
                      setHasChanges(true);
                    }}
                    className="ml-auto rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1 text-xs font-bold text-foreground"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Mensaje de cierre al fin de jornada
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setDailyCloseMsg(DEFAULT_DAILY_CLOSE_MSG);
                      setHasChanges(true);
                    }}
                    className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" /> Default
                  </button>
                </div>
                <textarea
                  value={dailyCloseMsg}
                  onChange={(e) => {
                    setDailyCloseMsg(e.target.value);
                    setHasChanges(true);
                  }}
                  rows={4}
                  className="w-full rounded-lg border border-border/70 bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-amber-500/40 resize-y"
                />
              </div>
            </div>
          )}

          {/* ─── REGLA 4: ENCUESTA DE SATISFACCIÓN WHATSAPP ─── */}
          {selectedRule === "survey" && (
            <div className="space-y-4">
              <div className="pb-3 border-b border-border/50">
                <h3 className="text-sm font-black text-foreground flex items-center gap-2">
                  Encuesta de Satisfacción (WhatsApp)
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      surveyEnabled ? "bg-violet-500/15 text-violet-600 dark:text-violet-400" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {surveyEnabled ? "Activa" : "Apagada"}
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Envía una pregunta automática por WhatsApp tras cerrar el caso para capturar la puntuación del 1 al 5.
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Mensaje de la encuesta
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setSurveyMsg(DEFAULT_SURVEY_MSG);
                      setHasChanges(true);
                    }}
                    className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" /> Default
                  </button>
                </div>
                <textarea
                  value={surveyMsg}
                  onChange={(e) => {
                    setSurveyMsg(e.target.value);
                    setHasChanges(true);
                  }}
                  rows={5}
                  className="w-full rounded-lg border border-border/70 bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-violet-500/40 resize-y"
                />
              </div>

              <div className="flex items-start gap-2 rounded-xl bg-violet-500/[0.05] border border-violet-500/20 p-3 text-[11px] text-muted-foreground">
                <Sparkles className="h-4 w-4 text-violet-500 shrink-0 mt-0.5" />
                <span>
                  El sistema registra automáticamente respuestas numéricas del 1 al 5 asociadas al agente que atendió el caso.
                </span>
              </div>
            </div>
          )}

          {/* ─── REGLA 5: EVALUACIÓN DEL CLIENTE POR EL AGENTE ─── */}
          {selectedRule === "agentrating" && (
            <div className="space-y-4">
              <div className="pb-3 border-b border-border/50">
                <h3 className="text-sm font-black text-foreground flex items-center gap-2">
                  Calificación del Cliente por el Agente
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      agentRatingEnabled ? "bg-sky-500/15 text-sky-600 dark:text-sky-400" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {agentRatingEnabled ? "Activa" : "Apagada"}
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Solicita al agente evaluar el trato y complejidad del cliente al cerrar manualmente una conversación.
                </p>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between p-3 rounded-xl border border-border/60 bg-muted/15">
                  <div>
                    <p className="text-xs font-bold text-foreground">Permitir omitir evaluación</p>
                    <p className="text-[11px] text-muted-foreground">
                      El agente puede cerrar el caso rápido sin asignar estrellas.
                    </p>
                  </div>
                  <MiniSwitch
                    checked={agentRatingAllowSkip}
                    onChange={() => {
                      setAgentRatingAllowSkip((p) => !p);
                      setHasChanges(true);
                    }}
                    color="sky"
                    ariaLabel="Permitir omitir evaluación"
                  />
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl border border-border/60 bg-muted/15">
                  <div>
                    <p className="text-xs font-bold text-foreground">Exigir comentario obligatorio</p>
                    <p className="text-[11px] text-muted-foreground">
                      Requiere nota interna del agente cuando registra una calificación.
                    </p>
                  </div>
                  <MiniSwitch
                    checked={agentRatingRequireComment}
                    onChange={() => {
                      setAgentRatingRequireComment((p) => !p);
                      setHasChanges(true);
                    }}
                    color="sky"
                    ariaLabel="Exigir comentario obligatorio"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {hasChanges && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 border-t border-amber-500/30 bg-amber-500/[0.06]">
          <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
            Tienes cambios sin guardar
          </span>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-bold shadow-sm shadow-brand-500/25 transition-all cursor-pointer disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Guardando..." : "Guardar Cambios"}
          </button>
        </div>
      )}
    </section>
  );
}
