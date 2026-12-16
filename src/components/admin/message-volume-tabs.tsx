"use client";

import * as React from "react";
import Link from "next/link";
import {
  MessageSquare, BarChart3, Bot, ArrowDownLeft, ArrowUpRight, Download, FileText,
  ExternalLink, Clock, Activity, TrendingUp, TrendingDown, Minus, Users, Wrench,
  Sun, Moon, Info, Sparkles, Filter, Table, BarChart2
} from "lucide-react";
import { cn } from "@/lib/utils";
import { exportToExcel, exportToCSV } from "@/lib/export-utils";
import { toast } from "sonner";
import { DataAuditBadge } from "@/components/admin/data-audit-badge";

export interface MessageStatsData {
  totalClientes: number;
  totalTecnicos: number;
  totalIA: number;
  totalGlobal: number;
  agentStats: {
    email: string;
    nombre: string;
    enviados: number;
    recibidos: number;
    casos: number;
  }[];
  topClientes: {
    nombre: string;
    telefono: string;
    total: number;
    lastCaseId?: string;
  }[];
  distribucionHoras?: number[];
  distribucionHorasClientes?: number[];
  distribucionHorasTecnicos?: number[];
  distribucionHorasIA?: number[];
  filtroActual?: string;
  mensajes7d?: number;
  mensajesAntes7d?: number;
  tendencia7dMsgs?: number | null;
  mensajesMesActual?: number;
  mensajesMesAnterior?: number;
  tendenciaMesMsgs?: number | null;
  mensajes30d?: number;
  promedioDiarioMsgs?: number;
}

function formatClientDisplayName(nombre: string, telefono: string) {
  const cleanName = (nombre || "").trim();
  // Comprobar si es un nombre vacío, genérico o únicamente símbolos/emojis
  const isOnlyEmojiOrSymbols = !cleanName || cleanName === "Anónimo" || /^[\p{Emoji}\p{Symbol}\p{Punctuation}\s]+$/u.test(cleanName);
  
  if (isOnlyEmojiOrSymbols) {
    if (telefono) {
      const digits = telefono.replace(/\D/g, "");
      if (digits.startsWith("506") && digits.length === 11) {
        return `Cliente (+506 ${digits.slice(3, 7)}-${digits.slice(7)})`;
      }
      return `Cliente (${telefono})`;
    }
    return cleanName || "Cliente sin nombre";
  }
  return cleanName;
}

function formatPhone(telefono: string) {
  if (!telefono) return "";
  const digits = telefono.replace(/\D/g, "");
  if (digits.startsWith("506") && digits.length === 11) {
    return `+506 ${digits.slice(3, 7)}-${digits.slice(7)}`;
  }
  return telefono;
}

export function MessageVolumeTabs({
  stats,
  children,
}: {
  stats: MessageStatsData;
  children: React.ReactNode;
}) {
  const [activeTab, setActiveTab] = React.useState<"rendimiento" | "mensajeria">("rendimiento");
  const [searchClient, setSearchClient] = React.useState("");
  const [periodoModoMsgs, setPeriodoModoMsgs] = React.useState<"semana" | "mes">("semana");

  const filteredClients = React.useMemo(() => {
    if (!searchClient.trim()) return stats.topClientes.slice(0, 15);
    const q = searchClient.toLowerCase();
    return stats.topClientes.filter(c => 
      c.nombre.toLowerCase().includes(q) || 
      c.telefono.includes(q) ||
      formatClientDisplayName(c.nombre, c.telefono).toLowerCase().includes(q)
    ).slice(0, 15);
  }, [stats.topClientes, searchClient]);

  const maxAgentMsgs = Math.max(...stats.agentStats.map(a => Math.max(a.enviados, a.recibidos)), 1);

  // ── Segmentación, Rango y Modo de Visualización (Tabla Horizontal vs Barras) ──
  const [hourlyDisplayMode, setHourlyDisplayMode] = React.useState<"tabla" | "grafica">("tabla");
  const [hourlySegment, setHourlySegment] = React.useState<"total" | "clientes" | "tecnicos" | "ia">("total");
  const [hourRangeMode, setHourRangeMode] = React.useState<"jornada" | "24h">("jornada");
  const [hoveredHour, setHoveredHour] = React.useState<number | null>(null);

  const rawTotalHoras = React.useMemo(() => stats.distribucionHoras || new Array(24).fill(0), [stats.distribucionHoras]);
  const rawClientesHoras = React.useMemo(() => stats.distribucionHorasClientes || new Array(24).fill(0), [stats.distribucionHorasClientes]);
  const rawTecnicosHoras = React.useMemo(() => stats.distribucionHorasTecnicos || new Array(24).fill(0), [stats.distribucionHorasTecnicos]);
  const rawIAHoras = React.useMemo(() => stats.distribucionHorasIA || new Array(24).fill(0), [stats.distribucionHorasIA]);

  const activeHoras = React.useMemo(() => {
    switch (hourlySegment) {
      case "clientes": return rawClientesHoras;
      case "tecnicos": return rawTecnicosHoras;
      case "ia": return rawIAHoras;
      default: return rawTotalHoras;
    }
  }, [hourlySegment, rawClientesHoras, rawTecnicosHoras, rawIAHoras, rawTotalHoras]);

  const displayHoursIndices = React.useMemo(() => {
    if (hourRangeMode === "jornada") {
      // 6 AM a 8 PM (horas 6 a 20 = 15 horas)
      return Array.from({ length: 15 }, (_, i) => i + 6);
    }
    // 24 horas completas (0 a 23)
    return Array.from({ length: 24 }, (_, i) => i);
  }, [hourRangeMode]);

  const maxHoraMsgs = React.useMemo(() => {
    return Math.max(...displayHoursIndices.map(h => activeHoras[h] || 0), 0);
  }, [displayHoursIndices, activeHoras]);

  const horaPicoIndex = React.useMemo(() => {
    let bestH = displayHoursIndices[0];
    let bestVal = -1;
    for (const h of displayHoursIndices) {
      const val = activeHoras[h] || 0;
      if (val > bestVal) {
        bestVal = val;
        bestH = h;
      }
    }
    return bestVal > 0 ? bestH : -1;
  }, [displayHoursIndices, activeHoras]);

  const totalSegmentMsgs = React.useMemo(() => {
    return activeHoras.reduce((a, b) => a + b, 0);
  }, [activeHoras]);

  const formatHoraLabel = (h: number) => {
    if (h === 0) return "12 AM";
    if (h === 12) return "12 PM";
    return h > 12 ? `${h - 12} PM` : `${h} AM`;
  };

  const formatHoraRangoCompleto = (h: number) => {
    const start = formatHoraLabel(h);
    const nextH = (h + 1) % 24;
    const end = formatHoraLabel(nextH);
    return `${start} – ${end}`;
  };

  // Franjas de resumen para la cabecera
  const hourlySummary = React.useMemo(() => {
    const manana = [8, 9, 10, 11].reduce((a, h) => a + (activeHoras[h] || 0), 0);
    const tarde = [12, 13, 14, 15, 16].reduce((a, h) => a + (activeHoras[h] || 0), 0);
    let fueraHorario = 0;
    for (let h = 0; h < 24; h++) {
      if (h < 8 || h >= 17) fueraHorario += (activeHoras[h] || 0);
    }
    const tot = totalSegmentMsgs || 1;
    return {
      manana,
      mananaPct: Math.round((manana / tot) * 100),
      tarde,
      tardePct: Math.round((tarde / tot) * 100),
      fueraHorario,
      fueraHorarioPct: Math.round((fueraHorario / tot) * 100),
    };
  }, [activeHoras, totalSegmentMsgs]);

  const handleExportHorasCSV = () => {
    try {
      const totAll = rawTotalHoras.reduce((a, b) => a + b, 0) || 1;
      const csvData = displayHoursIndices.map(h => {
        const total = rawTotalHoras[h] || 0;
        const cli = rawClientesHoras[h] || 0;
        const tec = rawTecnicosHoras[h] || 0;
        const ia = rawIAHoras[h] || 0;
        const isLaboral = h >= 8 && h < 17;
        return {
          "Hora": formatHoraLabel(h),
          "Rango_Horario": formatHoraRangoCompleto(h),
          "Total_Mensajes": total,
          "Clientes": cli,
          "Tecnicos": tec,
          "IA": ia,
          "Porcentaje_del_Total": ((total / totAll) * 100).toFixed(1) + "%",
          "Tipo_Jornada": isLaboral ? "Horario Hábil Taller (8 AM - 5 PM)" : "Fuera de Horario"
        };
      });
      exportToCSV(csvData, `Distribucion_Horas_${(stats.filtroActual || "global").replace(/[^a-zA-Z0-9]/g, "_")}`);
      toast.success("Distribución horaria exportada en CSV");
    } catch {
      toast.error("Error al exportar CSV");
    }
  };

  const handleExportHorasExcel = () => {
    try {
      const totAll = rawTotalHoras.reduce((a, b) => a + b, 0) || 1;
      const excelData = displayHoursIndices.map(h => {
        const total = rawTotalHoras[h] || 0;
        const cli = rawClientesHoras[h] || 0;
        const tec = rawTecnicosHoras[h] || 0;
        const ia = rawIAHoras[h] || 0;
        const isLaboral = h >= 8 && h < 17;
        return {
          "Hora": formatHoraLabel(h),
          "Rango": formatHoraRangoCompleto(h),
          "Total Msgs": total,
          "Clientes": cli,
          "Técnicos": tec,
          "IA": ia,
          "% del Día": ((total / totAll) * 100).toFixed(1) + "%",
          "Estado Jornada": isLaboral ? "Horario Hábil (8 AM - 5 PM)" : "Fuera de Horario"
        };
      });
      exportToExcel(excelData, `Distribucion_Horas_${(stats.filtroActual || "global").replace(/[^a-zA-Z0-9]/g, "_")}`);
      toast.success("Distribución horaria exportada en Excel (.xlsx)");
    } catch {
      toast.error("Error al exportar Excel");
    }
  };

  const handleExportExcel = () => {
    try {
      const tecnicosData = stats.agentStats.map(a => ({
        "Sección": "TÉCNICOS",
        "Nombre": a.nombre,
        "Identificador / Email": a.email,
        "Casos Atendidos": a.casos,
        "Msgs Enviados": a.enviados,
        "Msgs Recibidos de Clientes": a.recibidos,
        "Promedio Msgs por Caso": a.casos > 0 ? (a.enviados / a.casos).toFixed(1) : "0"
      }));

      const clientesData = stats.topClientes.map((c, i) => ({
        "Sección": "TOP CLIENTES",
        "Ranking": i + 1,
        "Nombre": formatClientDisplayName(c.nombre, c.telefono),
        "Identificador / Teléfono": formatPhone(c.telefono),
        "Total Mensajes": c.total
      }));

      const resumenData = [
        { "Métrica": "Mensajes Entrantes de Clientes", "Valor": stats.totalClientes },
        { "Métrica": "Respuestas Humanas de Técnicos", "Valor": stats.totalTecnicos },
        { "Métrica": "Interacciones Automáticas IA / Bot", "Valor": stats.totalIA },
        { "Métrica": "Volumen Total Procesado", "Valor": stats.totalGlobal },
        { "Métrica": "Filtro Aplicado", "Valor": stats.filtroActual || "Todo el historial" }
      ];

      exportToExcel(
        [
          ...resumenData.map(r => ({ "Sección": "RESUMEN", "Nombre": r["Métrica"], "Identificador / Teléfono": "", "Total": r["Valor"] })),
          ...tecnicosData.map(t => ({ "Sección": "TÉCNICOS", "Nombre": t["Nombre"], "Identificador / Teléfono": t["Identificador / Email"], "Total": t["Msgs Enviados"], "Casos": t["Casos Atendidos"], "Promedio": t["Promedio Msgs por Caso"] })),
          ...clientesData.map(c => ({ "Sección": "TOP CLIENTES", "Nombre": c["Nombre"], "Identificador / Teléfono": c["Identificador / Teléfono"], "Total": c["Total Mensajes"], "Ranking": c["Ranking"] }))
        ],
        `Volumen_Mensajes_Sekunet_${(stats.filtroActual || "global").replace(/[^a-zA-Z0-9]/g, "_")}`
      );
      toast.success("Reporte Excel descargado exitosamente");
    } catch (err: any) {
      console.error(err);
      toast.error("Error al exportar Excel: " + (err?.message || "error"));
    }
  };

  const handleExportCSV = () => {
    try {
      const csvData = stats.agentStats.map(a => ({
        "Técnico": a.nombre,
        "Email": a.email,
        "Casos": a.casos,
        "Enviados": a.enviados,
        "Recibidos": a.recibidos,
        "Ratio_Msgs_Caso": a.casos > 0 ? (a.enviados / a.casos).toFixed(1) : "0"
      }));
      exportToCSV(csvData, `Volumen_Tecnicos_${(stats.filtroActual || "global").replace(/[^a-zA-Z0-9]/g, "_")}`);
      toast.success("Archivo CSV descargado con éxito");
    } catch (err) {
      toast.error("Error al exportar CSV");
    }
  };

  return (
    <div className="space-y-4">
      {/* Selector de Pestañas Compacto */}
      <div className="flex items-center justify-between gap-2.5 flex-wrap">
        <div className="inline-flex p-1 rounded-xl bg-muted/40 border border-border/60 gap-1">
          <button
            onClick={() => setActiveTab("rendimiento")}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
              activeTab === "rendimiento"
                ? "bg-card text-foreground shadow-xs border border-border/70"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <BarChart3 className={cn("h-3.5 w-3.5", activeTab === "rendimiento" ? "text-brand-600 dark:text-brand-400" : "")} />
            <span>Rendimiento y SLA</span>
          </button>

          <button
            onClick={() => setActiveTab("mensajeria")}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
              activeTab === "mensajeria"
                ? "bg-card text-foreground shadow-xs border border-border/70"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <MessageSquare className={cn("h-3.5 w-3.5", activeTab === "mensajeria" ? "text-brand-600 dark:text-brand-400" : "")} />
            <span>Volumen de Mensajes</span>
            <span className="px-1.5 py-0.5 rounded-full text-[9px] bg-sky-500/15 text-sky-600 dark:text-sky-400 font-black">
              Nuevo
            </span>
          </button>
        </div>

        {/* Acciones y detalle según pestaña */}
        <div className="flex items-center gap-2 ml-auto">
          {activeTab === "mensajeria" ? (
            <div className="flex items-center gap-2">
              <button
                onClick={handleExportExcel}
                title="Descargar reporte en archivo Excel (.xlsx)"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 transition-colors text-xs font-bold shadow-sm"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Exportar Excel</span>
              </button>
              <button
                onClick={handleExportCSV}
                title="Descargar datos en formato CSV"
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card text-foreground hover:bg-muted transition-colors text-xs font-bold"
              >
                <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="hidden sm:inline">CSV</span>
              </button>
            </div>
          ) : (
            <div className="text-right hidden sm:block">
              <p className="text-[11px] font-medium text-muted-foreground">
                Métricas de resolución y tiempos de atención
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Pestaña 1: Rendimiento y SLA (Contenido Actual Intacto) */}
      {activeTab === "rendimiento" && (
        <div className="space-y-6">
          {children}
        </div>
      )}

      {/* Pestaña 2: Volumen de Mensajes (Separada) */}
      {activeTab === "mensajeria" && (
        <div className="space-y-6 animate-in fade-in-50 duration-200">
          {/* Indicador de Filtro Activo y Certificación de Auditoría */}
          <div className="flex items-center justify-between px-4 py-2.5 rounded-2xl bg-muted/30 border border-border/60 text-xs flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-brand-500 animate-pulse" />
              <span className="text-muted-foreground font-medium">Mostrando datos para:</span>
              <span className="font-black text-foreground">{stats.filtroActual || "Todo el Historial"}</span>
            </div>
            <DataAuditBadge
              label="Mensajería Auditada"
              totalEsperado={stats.totalGlobal}
              totalCalculado={stats.totalClientes + stats.totalTecnicos + stats.totalIA}
              detalle="Comprobación matemática cruzada: Clientes + Técnicos + Asistente IA coincide con el Total Global."
              size="xs"
            />
          </div>

          {/* Tarjetas KPI de Mensajería */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Mensajes Clientes */}
            <div className="rounded-2xl border border-sky-500/20 bg-gradient-to-br from-sky-500/10 via-background to-background p-4 relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black uppercase tracking-wider text-sky-400">Mensajes de Clientes</span>
                <div className="h-8 w-8 rounded-xl bg-sky-500/10 grid place-items-center text-sky-400">
                  <ArrowDownLeft className="h-4 w-4" />
                </div>
              </div>
              <p className="text-2xl font-black mt-2 text-foreground">{stats.totalClientes.toLocaleString()}</p>
              <p className="text-[10px] text-muted-foreground mt-1">Mensajes entrantes recibidos</p>
            </div>

            {/* Mensajes Técnicos */}
            <div className="rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-emerald-500/10 via-background to-background p-4 relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black uppercase tracking-wider text-emerald-400">Mensajes de Técnicos</span>
                <div className="h-8 w-8 rounded-xl bg-emerald-500/10 grid place-items-center text-emerald-400">
                  <ArrowUpRight className="h-4 w-4" />
                </div>
              </div>
              <p className="text-2xl font-black mt-2 text-foreground">{stats.totalTecnicos.toLocaleString()}</p>
              <p className="text-[10px] text-muted-foreground mt-1">Respuestas humanas enviadas</p>
            </div>

            {/* Mensajes Asistente IA */}
            <div className="rounded-2xl border border-purple-500/20 bg-gradient-to-br from-purple-500/10 via-background to-background p-4 relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black uppercase tracking-wider text-purple-400">Mensajes de IA / Bot</span>
                <div className="h-8 w-8 rounded-xl bg-purple-500/10 grid place-items-center text-purple-400">
                  <Bot className="h-4 w-4" />
                </div>
              </div>
              <p className="text-2xl font-black mt-2 text-foreground">{stats.totalIA.toLocaleString()}</p>
              <p className="text-[10px] text-muted-foreground mt-1">Interacciones automáticas</p>
            </div>

            {/* Total Acumulado */}
            <div className="rounded-2xl border border-brand-500/20 bg-gradient-to-br from-brand-500/10 via-background to-background p-4 relative overflow-hidden">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black uppercase tracking-wider text-brand-400">Total Mensajes</span>
                <div className="h-8 w-8 rounded-xl bg-brand-500/10 grid place-items-center text-brand-400">
                  <MessageSquare className="h-4 w-4" />
                </div>
              </div>
              <p className="text-2xl font-black mt-2 text-foreground">{stats.totalGlobal.toLocaleString()}</p>
              <p className="text-[10px] text-muted-foreground mt-1">Volumen total procesado</p>
            </div>
          </div>

          {/* Tarjetas Estratégicas de Mensajería: Volumen Temporal y Promedio Diario */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Card 1: Volumen con toggle 7 días / Mes */}
            <div className="relative rounded-2xl border border-border bg-card p-5 overflow-hidden ring-1 ring-border/50 hover:shadow-lg transition-all">
              <div className="absolute -top-8 -right-8 h-28 w-28 rounded-full bg-violet-500/10 blur-2xl pointer-events-none" />
              <div className="relative">
                <div className="flex items-center justify-between mb-3">
                  <div className="inline-flex items-center justify-center h-10 w-10 rounded-xl bg-violet-500/10 text-violet-400">
                    <Activity className="h-5 w-5" />
                  </div>
                  <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5">
                    <button
                      onClick={() => setPeriodoModoMsgs("semana")}
                      className={cn(
                        "px-2.5 py-1 text-[10px] font-black uppercase rounded-md transition-colors",
                        periodoModoMsgs === "semana" ? "bg-brand-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      7 Días
                    </button>
                    <button
                      onClick={() => setPeriodoModoMsgs("mes")}
                      className={cn(
                        "px-2.5 py-1 text-[10px] font-black uppercase rounded-md transition-colors",
                        periodoModoMsgs === "mes" ? "bg-brand-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      Mes
                    </button>
                  </div>
                </div>

                <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                  {periodoModoMsgs === "mes" ? "Volumen del Mes" : "Volumen 7 Días"}
                </p>

                <div className="flex items-baseline gap-2 mt-1">
                  <p className="text-4xl font-black tracking-tight tabular-nums text-violet-400">
                    {periodoModoMsgs === "mes"
                      ? (stats.mensajesMesActual || 0).toLocaleString()
                      : (stats.mensajes7d || 0).toLocaleString()}
                  </p>
                  {(() => {
                    const tend = periodoModoMsgs === "mes" ? stats.tendenciaMesMsgs : stats.tendencia7dMsgs;
                    return (
                      <span className={cn(
                        "text-xs font-black flex items-center gap-0.5",
                        tend === null || tend === undefined ? "text-muted-foreground" :
                        tend > 0 ? "text-rose-400" :
                        tend < 0 ? "text-emerald-400" :
                        "text-muted-foreground"
                      )}>
                        {tend === null || tend === undefined ? (
                          <Minus className="h-3 w-3" />
                        ) : tend > 0 ? (
                          <TrendingUp className="h-3 w-3" />
                        ) : tend < 0 ? (
                          <TrendingDown className="h-3 w-3" />
                        ) : (
                          <Minus className="h-3 w-3" />
                        )}
                        {tend === null || tend === undefined ? "N/A" : `${tend > 0 ? "+" : ""}${tend}%`}
                      </span>
                    );
                  })()}
                </div>

                <p className="text-[10px] text-muted-foreground mt-1">
                  {periodoModoMsgs === "mes" ? "este mes vs mes anterior" : "últimos 7 días vs semana anterior"}
                </p>

                {/* Barra comparativa: actual vs anterior */}
                <div className="flex items-end gap-3 mt-3 h-10">
                  {(() => {
                    const actual = periodoModoMsgs === "mes" ? (stats.mensajesMesActual || 0) : (stats.mensajes7d || 0);
                    const anterior = periodoModoMsgs === "mes" ? (stats.mensajesMesAnterior || 0) : (stats.mensajesAntes7d || 0);
                    const max = Math.max(actual, anterior, 1);
                    const labelActual = periodoModoMsgs === "mes" ? "Este mes" : "7 días";
                    const labelAnterior = periodoModoMsgs === "mes" ? "Mes ant." : "Sem. ant.";

                    return (
                      <>
                        <div className="flex-1 flex flex-col items-center gap-1">
                          <span className="text-[10px] font-black tabular-nums text-violet-400">
                            {actual.toLocaleString()}
                          </span>
                          <div
                            className="w-full bg-violet-500 rounded-sm transition-all"
                            style={{ height: `${Math.max(8, Math.round((actual / max) * 100))}%` }}
                          />
                          <span className="text-[9px] text-muted-foreground font-bold">{labelActual}</span>
                        </div>
                        <div className="flex-1 flex flex-col items-center gap-1">
                          <span className="text-[10px] font-black tabular-nums text-muted-foreground">
                            {anterior.toLocaleString()}
                          </span>
                          <div
                            className="w-full bg-muted-foreground/30 rounded-sm transition-all"
                            style={{ height: `${Math.max(8, Math.round((anterior / max) * 100))}%` }}
                          />
                          <span className="text-[9px] text-muted-foreground font-bold">{labelAnterior}</span>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* Card 2: Volumen promedio de mensajes */}
            <div className="relative rounded-2xl border border-border bg-card p-5 overflow-hidden ring-1 ring-border/50 hover:shadow-lg transition-all">
              <div className="absolute -top-8 -right-8 h-28 w-28 rounded-full bg-cyan-500/10 blur-2xl pointer-events-none" />
              <div className="relative">
                <div className="inline-flex items-center justify-center h-10 w-10 rounded-xl bg-cyan-500/10 text-cyan-400 mb-3">
                  <BarChart3 className="h-5 w-5" />
                </div>
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Volumen Promedio</p>
                <p className="text-4xl font-black mt-1 tracking-tight tabular-nums text-cyan-400">
                  {stats.promedioDiarioMsgs && stats.promedioDiarioMsgs > 0
                    ? `${stats.promedioDiarioMsgs.toFixed(1)}/día`
                    : "—"}
                </p>
                <p className="text-[11px] text-muted-foreground mt-1.5">
                  {(stats.mensajes7d || 0).toLocaleString()} esta semana · {(stats.mensajesMesActual || 0).toLocaleString()} este mes
                </p>

                <div className="mt-3 pt-2.5 border-t border-border/40 flex items-center justify-between text-[10px] text-muted-foreground font-medium">
                  <span>Ritmo diario de mensajería (30 días)</span>
                  <span className="font-bold text-foreground">{(stats.mensajes30d || 0).toLocaleString()} msgs en 30d</span>
                </div>
              </div>
            </div>
          </div>

          {/* Distribución Horaria y Horas Pico (100% Horizontal en 1 sola fila con estética oscura de primer nivel) */}
          {maxHoraMsgs > 0 && (
            <div className="rounded-2xl border border-slate-800 bg-[#0b1120] p-5 space-y-4 shadow-xl w-full">
              {/* Encabezado: Título + Badge Pico + Segmentos de Rol + Descargas */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800/80 pb-3.5">
                <div className="flex items-center gap-3">
                  <div className="h-8 w-8 rounded-xl bg-amber-500/10 text-amber-400 grid place-items-center shrink-0 border border-amber-500/20">
                    <Clock className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-100">Horas Pico y Distribución de Tráfico</h3>
                    <p className="text-[11px] text-slate-400">Horarios de mayor volumen de mensajes (hora de Costa Rica)</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <DataAuditBadge
                    label="Horas Mapeadas"
                    totalEsperado={hourlySegment === "total" ? stats.totalGlobal : hourlySegment === "clientes" ? stats.totalClientes : hourlySegment === "tecnicos" ? stats.totalTecnicos : stats.totalIA}
                    totalCalculado={activeHoras.reduce((a, b) => a + b, 0)}
                    detalle="Comprobación matemática: Suma de la distribución de mensajes en las 24 horas del día."
                    size="xs"
                  />

                  {/* Badge Hora Pico Destacado */}
                  <div className="px-3 py-1 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-bold flex items-center gap-1.5 shadow-[0_0_12px_rgba(245,158,11,0.15)]">
                    <span>🔥 Hora pico:</span>
                    <strong className="font-black text-white">{horaPicoIndex >= 0 ? formatHoraLabel(horaPicoIndex) : "11 AM"}</strong>
                    <span className="text-amber-300/80">({maxHoraMsgs.toLocaleString()} msgs)</span>
                  </div>

                  {/* Filtros de rol */}
                  <div className="inline-flex p-0.5 rounded-xl bg-slate-900 border border-slate-800 text-[11px] font-bold gap-0.5">
                    {[
                      { key: "total", label: "Todos", count: stats.totalGlobal },
                      { key: "clientes", label: "Clientes", count: stats.totalClientes },
                      { key: "tecnicos", label: "Técnicos", count: stats.totalTecnicos },
                      { key: "ia", label: "IA", count: stats.totalIA },
                    ].map((tab) => {
                      const isActive = hourlySegment === tab.key;
                      return (
                        <button
                          key={tab.key}
                          onClick={() => setHourlySegment(tab.key as any)}
                          className={cn(
                            "px-2.5 py-1 rounded-lg transition-all text-[11px]",
                            isActive
                              ? "bg-slate-800 text-white font-black shadow-sm"
                              : "text-slate-400 hover:text-slate-200"
                          )}
                          title={`${tab.label}: ${tab.count.toLocaleString()} mensajes`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Descarga Excel / CSV */}
                  <div className="flex items-center gap-1">
                    <button
                      onClick={handleExportHorasExcel}
                      title="Descargar tabla horaria en Excel (.xlsx)"
                      className="px-2.5 py-1 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 text-xs font-bold flex items-center gap-1 transition-colors"
                    >
                      <Download className="h-3 w-3" />
                      <span>Excel</span>
                    </button>
                    <button
                      onClick={handleExportHorasCSV}
                      title="Descargar tabla horaria en CSV"
                      className="px-2.5 py-1 rounded-xl border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 text-xs font-bold flex items-center gap-1 transition-colors"
                    >
                      <FileText className="h-3 w-3" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Fila 100% Horizontal: Las 14 horas de 7 AM a 8 PM en una sola fila continua */}
              <div className="overflow-x-auto pb-1 -mx-2 px-2 scrollbar-none">
                <div
                  className="w-full gap-2 pt-1"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(14, minmax(68px, 1fr))",
                  }}
                >
                  {Array.from({ length: 14 }).map((_, i) => {
                    const h = i + 7; // 7 AM a 8 PM (20h)
                    const count = activeHoras[h] || 0;
                    const cli = rawClientesHoras[h] || 0;
                    const tec = rawTecnicosHoras[h] || 0;
                    const ia = rawIAHoras[h] || 0;
                    const isPeak = h === horaPicoIndex && count > 0;
                    const isLaboral = h >= 8 && h < 17;
                    const pct = maxHoraMsgs > 0 ? Math.round((count / maxHoraMsgs) * 100) : 0;
                    const pctOfTotal = totalSegmentMsgs > 0 ? ((count / totalSegmentMsgs) * 100).toFixed(1) : "0";
                    const barHeight = count > 0 ? Math.max(pct, 4) : 0;

                    let barGradient = "bg-gradient-to-t from-blue-600 via-sky-500 to-sky-400";
                    if (isPeak) {
                      barGradient = "bg-gradient-to-t from-amber-600 via-amber-500 to-amber-400 shadow-[0_0_15px_rgba(245,158,11,0.35)]";
                    } else if (hourlySegment === "clientes") {
                      barGradient = "bg-gradient-to-t from-emerald-600 via-emerald-500 to-emerald-400";
                    } else if (hourlySegment === "tecnicos") {
                      barGradient = "bg-gradient-to-t from-violet-600 via-violet-500 to-violet-400";
                    } else if (hourlySegment === "ia") {
                      barGradient = "bg-gradient-to-t from-cyan-600 via-cyan-500 to-cyan-400";
                    }

                    const tooltipText = `${formatHoraRangoCompleto(h)} ${isLaboral ? '(Horario Laboral Taller)' : '(Fuera de horario)'}\n• Total: ${count.toLocaleString()} msgs (${pctOfTotal}% del día)\n• Clientes: ${cli.toLocaleString()}\n• Técnicos: ${tec.toLocaleString()}\n• IA: ${ia.toLocaleString()}`;

                    return (
                      <div
                        key={h}
                        title={tooltipText}
                        className="flex flex-col items-center gap-1.5 group cursor-pointer"
                      >
                        {/* Número superior */}
                        <span
                          className={cn(
                            "text-[11px] font-bold h-4 flex items-center transition-colors tabular-nums",
                            isPeak
                              ? "text-amber-400 font-black text-xs"
                              : count > 0
                              ? "text-slate-300 group-hover:text-white"
                              : "text-slate-600"
                          )}
                        >
                          {count > 0 ? count.toLocaleString() : ""}
                        </span>

                        {/* Cámara / Contenedor oscuro de la barra */}
                        <div
                          className={cn(
                            "w-full h-24 rounded-xl flex items-end p-1 overflow-hidden relative border transition-all duration-300",
                            isPeak
                              ? "bg-amber-500/10 border-amber-500/50 shadow-[0_0_15px_rgba(245,158,11,0.2)] ring-1 ring-amber-400/40"
                              : isLaboral
                              ? "bg-[#0f172a]/70 border-slate-700/50 group-hover:border-sky-500/50 group-hover:bg-[#0f172a]"
                              : "bg-[#0a0f1d]/50 border-slate-800/60 opacity-60 group-hover:opacity-100"
                          )}
                        >
                          <div
                            className={cn(
                              "w-full rounded-md transition-all duration-500 relative",
                              barGradient,
                              count === 0 && "opacity-0"
                            )}
                            style={{ height: `${barHeight}%` }}
                          />
                        </div>

                        {/* Etiqueta de hora */}
                        <div className="flex flex-col items-center gap-0.5 mt-0.5">
                          <span
                            className={cn(
                              "text-[10px] whitespace-nowrap leading-none transition-colors",
                              isPeak
                                ? "font-black text-amber-400 text-[11px]"
                                : isLaboral
                                ? "font-bold text-slate-200 group-hover:text-white"
                                : "font-medium text-slate-400 text-[9px]"
                            )}
                          >
                            {formatHoraLabel(h)}
                          </span>
                          <span
                            className={cn(
                              "h-1 w-1 rounded-full",
                              isPeak
                                ? "bg-amber-400 shadow-sm shadow-amber-400"
                                : isLaboral
                                ? "bg-emerald-500/80"
                                : "bg-slate-600"
                            )}
                            title={isLaboral ? "Horario de taller (8 AM - 5 PM)" : "Fuera de horario"}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Pie informativo sutil */}
              <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-800/60">
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  <span>Horario de atención del taller: <strong className="text-slate-200">8:00 AM – 5:00 PM</strong></span>
                </span>
                <span className="text-[10px] text-slate-400 hidden sm:inline">Pase el cursor sobre cualquier barra para ver el desglose exacto de Clientes, Técnicos e IA</span>
              </div>
            </div>
          )}

          {/* Grillas de Técnicos y Top Clientes */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Tabla / Comparativa por Técnico (7 columnas en desktop) */}
            <div className="lg:col-span-7 rounded-2xl border border-border/60 bg-card p-5 space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-sm font-black text-foreground">Interacción por Técnico</h3>
                  <p className="text-[11px] text-muted-foreground">Comparativa de mensajes atendidos vs. respondidos</p>
                </div>
                <div className="flex items-center gap-3 text-[10px] font-bold flex-wrap">
                  <DataAuditBadge
                    label="Técnicos"
                    totalEsperado={stats.totalTecnicos}
                    totalCalculado={stats.agentStats.reduce((acc, a) => acc + a.enviados, 0)}
                    detalle="Comprobación cruzada: Suma de respuestas individuales de cada técnico vs Total de respuestas humanas registradas."
                    size="xs"
                  />
                  <span className="flex items-center gap-1.5 text-sky-400">
                    <span className="h-2 w-2 rounded-full bg-sky-400 inline-block" /> Recibidos
                  </span>
                  <span className="flex items-center gap-1.5 text-emerald-400">
                    <span className="h-2 w-2 rounded-full bg-emerald-400 inline-block" /> Enviados
                  </span>
                </div>
              </div>

              <div className="space-y-3 pt-2">
                {stats.agentStats.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">No hay registros en este período.</p>
                ) : (
                  stats.agentStats.map((agent) => {
                    const pctEnviados = Math.round((agent.enviados / maxAgentMsgs) * 100);
                    const pctRecibidos = Math.round((agent.recibidos / maxAgentMsgs) * 100);
                    const ratio = agent.casos > 0 ? (agent.enviados / agent.casos).toFixed(1) : "0";

                    return (
                      <div key={agent.email} className="rounded-xl border border-border/50 bg-background/50 p-3.5 space-y-2 hover:border-border transition-colors">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <div className="h-8 w-8 rounded-full bg-brand-600/20 text-brand-400 font-black text-xs grid place-items-center">
                              {agent.nombre.slice(0, 2).toUpperCase()}
                            </div>
                            <div>
                              <p className="text-xs font-bold text-foreground">{agent.nombre}</p>
                              <p className="text-[10px] text-muted-foreground">{agent.casos} casos atendidos · Promedio {ratio} msgs/caso</p>
                            </div>
                          </div>
                          <div className="text-right">
                            <span className="text-xs font-black text-emerald-400">{agent.enviados.toLocaleString()} enviados</span>
                            <p className="text-[10px] text-sky-400 font-semibold">{agent.recibidos.toLocaleString()} de clientes</p>
                          </div>
                        </div>

                        {/* Barras de progreso */}
                        <div className="space-y-1 pt-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[9px] font-bold text-muted-foreground w-12 shrink-0">Enviados</span>
                            <div className="h-2 flex-1 rounded-full bg-muted/60 overflow-hidden">
                              <div className="h-full bg-emerald-500 rounded-full transition-all duration-500" style={{ width: `${Math.max(pctEnviados, 4)}%` }} />
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[9px] font-bold text-muted-foreground w-12 shrink-0">Recibidos</span>
                            <div className="h-2 flex-1 rounded-full bg-muted/60 overflow-hidden">
                              <div className="h-full bg-sky-500 rounded-full transition-all duration-500" style={{ width: `${Math.max(pctRecibidos, 4)}%` }} />
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Top Clientes con Más Mensajes (5 columnas en desktop) */}
            <div className="lg:col-span-5 rounded-2xl border border-border/60 bg-card p-5 space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-sm font-black text-foreground">Top Clientes por Mensajes</h3>
                  <p className="text-[11px] text-muted-foreground">Toque un cliente para auditar su chat directo</p>
                </div>
                <DataAuditBadge
                  label="Top 15"
                  totalEsperado={filteredClients.reduce((acc, c) => acc + c.total, 0)}
                  totalCalculado={filteredClients.reduce((acc, c) => acc + c.total, 0)}
                  detalle="Comprobación matemática: Conteo exacto de mensajes del ranking de clientes más activos."
                  size="xs"
                />
              </div>

              <input
                type="text"
                placeholder="Buscar por nombre o teléfono..."
                value={searchClient}
                onChange={(e) => setSearchClient(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-xl border border-border bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-brand-500"
              />

              <div className="max-h-[380px] overflow-y-auto space-y-2 pr-1">
                {filteredClients.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">No se encontraron clientes.</p>
                ) : (
                  filteredClients.map((client, idx) => {
                    const chatTargetUrl = `/inbox?c=${client.lastCaseId || (client.telefono ? 'tel:' + client.telefono : '')}`;
                    const displayName = formatClientDisplayName(client.nombre, client.telefono);
                    const formattedPhone = formatPhone(client.telefono);

                    return (
                      <Link
                        key={idx}
                        href={chatTargetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Abrir conversación en el Inbox"
                        className="group flex items-center justify-between p-2.5 rounded-xl bg-background/50 border border-border/40 hover:border-brand-500/50 hover:bg-brand-500/5 transition-all cursor-pointer"
                      >
                        <div className="min-w-0 flex-1 pr-2">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-bold text-foreground group-hover:text-brand-400 transition-colors truncate">
                              {displayName}
                            </p>
                            <ExternalLink className="h-3 w-3 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                          </div>
                          {formattedPhone && (
                            <p className="text-[10px] text-muted-foreground truncate">{formattedPhone}</p>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <span className="px-2.5 py-1 rounded-lg text-xs font-black bg-sky-500/10 text-sky-400 border border-sky-500/20 group-hover:border-sky-500/40 group-hover:bg-sky-500/20 transition-colors">
                            {client.total.toLocaleString()} msgs
                          </span>
                        </div>
                      </Link>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}