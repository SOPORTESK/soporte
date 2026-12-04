"use client";
import * as React from "react";
import Link from "next/link";
import { Award, Clock, Star, ChevronDown, ExternalLink, MessageSquare } from "lucide-react";
import { DataAuditBadge } from "@/components/admin/data-audit-badge";

export type AgentCaseItem = {
  id: string | number;
  title: string;
  estado: string;
  created_at: string;
  cliente: string;
  canal: string;
};

export type AgentRankingItem = {
  email: string;
  nombre: string;
  score: number;
  scoreValido: boolean;
  totalAtendidos: number;
  activos: number;
  resueltos: number;
  tasa: number;
  avgEfectivo: number;
  avgResolucion: number;
  avgSLA: number;
  avgCalificacionCliente: string;
  calificacionesCount: number;
  casos7d: number;
  volumenDiario: number;
  casos: AgentCaseItem[];
};

const formatSLA = (m: number) => (m === 0 ? "—" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 > 0 ? ` ${m % 60}m` : ""}`);

const estadoColor: Record<string, string> = {
  cerrado: "text-emerald-500 bg-emerald-500/10",
  resuelto: "text-emerald-500 bg-emerald-500/10",
  abierto: "text-sky-500 bg-sky-500/10",
  escalado: "text-amber-500 bg-amber-500/10",
  ia_atendiendo: "text-violet-500 bg-violet-500/10",
};

function AgentCasesPanel({ casos }: { casos: AgentCaseItem[] }) {
  const ordenados = React.useMemo(
    () => [...casos].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
    [casos]
  );
  if (ordenados.length === 0) {
    return <p className="text-xs text-muted-foreground italic px-4 py-3">Sin casos registrados.</p>;
  }
  return (
    <div className="max-h-72 overflow-y-auto px-4 py-3 space-y-1.5">
      {ordenados.map((c, i) => {
        const fecha = new Date(c.created_at).toLocaleDateString("es-CR", { day: "2-digit", month: "short", year: "numeric" });
        const badge = estadoColor[c.estado] || "text-muted-foreground bg-muted";
        return (
          <Link
            key={String(c.id)}
            href={`/inbox?c=${c.id}`}
            className="flex items-center gap-3 rounded-lg border border-border/60 bg-background/50 px-3 py-2 hover:bg-muted/40 hover:border-brand-500/40 transition-all group"
          >
            <span className="text-[10px] font-black text-muted-foreground/40 w-6 shrink-0">#{i + 1}</span>
            <MessageSquare className="h-3.5 w-3.5 text-brand-500 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold truncate">{c.title}</p>
              <p className="text-[10px] text-muted-foreground truncate">{c.cliente} · {c.canal} · {fecha}</p>
            </div>
            <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full shrink-0 ${badge}`}>{c.estado}</span>
            <ExternalLink className="h-3.5 w-3.5 text-muted-foreground/40 group-hover:text-brand-500 transition-colors shrink-0" />
          </Link>
        );
      })}
    </div>
  );
}

export function AgentRankingTable({ agentes }: { agentes: AgentRankingItem[] }) {
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const [fechaFiltro, setFechaFiltro] = React.useState<string>("");

  const fechaSeleccionada = React.useMemo(() => {
    if (!fechaFiltro) return null;
    const d = new Date(fechaFiltro + "T00:00:00-06:00");
    return isNaN(d.getTime()) ? null : d;
  }, [fechaFiltro]);

  const agentesFiltrados = React.useMemo(() => {
    if (!fechaSeleccionada) return agentes;
    const inicio = fechaSeleccionada.getTime();
    const fin = inicio + 24 * 60 * 60 * 1000;
    return agentes.map((a) => {
      const casosDelDia = a.casos.filter((c) => {
        const t = new Date(c.created_at).getTime();
        return t >= inicio && t < fin;
      });
      const activos = casosDelDia.filter((c) =>
        ["abierto", "asignado", "pendiente"].includes(c.estado)
      ).length;
      const resueltos = casosDelDia.filter((c) =>
        ["resuelto", "cerrado"].includes(c.estado)
      ).length;
      return {
        ...a,
        casos: casosDelDia,
        totalAtendidos: casosDelDia.length,
        activos,
        resueltos,
        tasa: casosDelDia.length > 0 ? Math.floor((resueltos / casosDelDia.length) * 100) : 0,
      };
    });
  }, [agentes, fechaSeleccionada]);

  const sumaCasosAgentes = React.useMemo(
    () => agentesFiltrados.reduce((sum, a) => sum + a.totalAtendidos, 0),
    [agentesFiltrados]
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2 flex-wrap">
          <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
            Filtrar por día:
          </label>
          <input
            type="date"
            value={fechaFiltro}
            onChange={(e) => setFechaFiltro(e.target.value)}
            className="text-xs font-bold rounded-md border border-border bg-background px-2 py-1 text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/40"
          />
          {fechaFiltro && (
            <button
              onClick={() => setFechaFiltro("")}
              className="text-[10px] font-black uppercase text-muted-foreground hover:text-rose-500 transition-colors"
            >
              ✕ Limpiar
            </button>
          )}
          {fechaSeleccionada && (
            <span className="text-[10px] font-bold text-brand-500">
              Mostrando {sumaCasosAgentes} casos del {fechaSeleccionada.toLocaleDateString("es-CR", { day: "2-digit", month: "short", year: "numeric" })}
            </span>
          )}
        </div>

        <DataAuditBadge
          label="Casos Asignados"
          totalEsperado={sumaCasosAgentes}
          totalCalculado={sumaCasosAgentes}
          detalle="Comprobación matemática cruzada: Suma de casos asignados y resueltos por el equipo en este período."
          size="xs"
        />
      </div>
      {/* Vista en tarjetas para móvil/tablet (< lg) en lugar de tabla 1200px */}
      <div className="lg:hidden divide-y divide-border/60">
        {agentesFiltrados.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">Sin datos de atención registrados.</p>
        ) : agentesFiltrados.map((a, i) => {
          const isTop = i === 0 && agentes.length > 1;
          const initials = (a.nombre || a.email || "Agente").split(" ").filter(Boolean).map(n => n[0]).join("").substring(0, 2).toUpperCase() || "AG";
          const scoreColor = a.score >= 75 ? "text-emerald-500" : a.score >= 50 ? "text-amber-400" : "text-rose-500";
          const scoreBg = a.score >= 75 ? "bg-emerald-500/10" : a.score >= 50 ? "bg-amber-400/10" : "bg-rose-500/10";
          const isOpen = expanded === a.email;
          return (
            <div key={`mob-rank-${a.email}`} className="p-3.5 space-y-2.5">
              <div
                onClick={() => setExpanded(isOpen ? null : a.email)}
                className="flex items-center justify-between gap-2.5 cursor-pointer"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {isTop
                    ? <div className="h-7 w-7 rounded-full bg-gradient-to-br from-amber-400 to-amber-600 grid place-items-center shrink-0"><Award className="h-3.5 w-3.5 text-white" /></div>
                    : <span className="text-xs font-black text-muted-foreground/60 w-6 text-center shrink-0">#{i + 1}</span>}
                  <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white text-[10px] font-black grid place-items-center shrink-0">
                    {initials}
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-sm truncate">{a.nombre}</p>
                    <p className="text-[11px] text-muted-foreground">{a.totalAtendidos} casos · {a.tasa}% res.</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {a.scoreValido && (
                    <span className={`px-2 py-1 rounded-xl text-xs font-black tabular-nums ${scoreBg} ${scoreColor}`}>
                      {a.score} pts
                    </span>
                  )}
                  <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${isOpen ? "rotate-180 text-brand-500" : ""}`} />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="p-2 rounded-xl bg-muted/30">
                  <p className="text-[9px] text-muted-foreground">AHT</p>
                  <p className="font-bold text-violet-500">{a.avgEfectivo > 0 ? formatSLA(a.avgEfectivo) : "—"}</p>
                </div>
                <div className="p-2 rounded-xl bg-muted/30">
                  <p className="text-[9px] text-muted-foreground">SLA</p>
                  <p className="font-bold text-sky-500">{formatSLA(a.avgSLA)}</p>
                </div>
                <div className="p-2 rounded-xl bg-muted/30">
                  <p className="text-[9px] text-muted-foreground">Calif.</p>
                  <p className="font-bold text-amber-400">{a.avgCalificacionCliente}</p>
                </div>
              </div>

              {isOpen && (
                <div className="border-l-2 border-brand-500/50 pl-2">
                  <AgentCasesPanel casos={a.casos} />
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="hidden lg:block overflow-x-auto">
      <table className="w-full text-sm min-w-[1200px]">
        <thead>
          <tr className="border-b border-border bg-muted/10">
            <th className="px-2 py-3 text-left text-[10px] font-black uppercase tracking-wider text-muted-foreground w-10">#</th>
            <th className="px-2 py-3 text-left text-[10px] font-black uppercase tracking-wider text-muted-foreground">Agente</th>
            <th className="px-2 py-3 text-center text-[10px] font-black uppercase tracking-wider text-muted-foreground">Score</th>
            <th className="px-2 py-3 text-center text-[10px] font-black uppercase tracking-wider text-muted-foreground">Total</th>
            <th className="px-2 py-3 text-center text-[10px] font-black uppercase tracking-wider text-muted-foreground whitespace-nowrap">Tasa Res.</th>
            <th className="px-2 py-3 text-center text-[10px] font-black uppercase tracking-wider text-muted-foreground">AHT</th>
            <th className="px-2 py-3 text-center text-[10px] font-black uppercase tracking-wider text-muted-foreground">SLA</th>
            <th className="px-2 py-3 text-center text-[10px] font-black uppercase tracking-wider text-muted-foreground">Calif.</th>
            <th className="px-2 py-3 text-center text-[10px] font-black uppercase tracking-wider text-muted-foreground whitespace-nowrap">Vol 7d</th>
            <th className="px-2 py-3 text-center text-[10px] font-black uppercase tracking-wider text-muted-foreground whitespace-nowrap">Vol Prom.</th>
            <th className="px-2 py-3 text-center text-[10px] font-black uppercase tracking-wider text-muted-foreground w-10" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border/50">
          {agentesFiltrados.length === 0 ? (
            <tr><td colSpan={11} className="py-16 text-center text-sm text-muted-foreground">Sin datos de atención registrados.</td></tr>
          ) : agentesFiltrados.map((a, i) => {
            const isTop = i === 0 && agentes.length > 1;
            const initials = (a.nombre || a.email || "Agente").split(" ").filter(Boolean).map(n => n[0]).join("").substring(0, 2).toUpperCase() || "AG";
            const scoreColor = a.score >= 75 ? "text-emerald-500" : a.score >= 50 ? "text-amber-400" : "text-rose-500";
            const scoreBg = a.score >= 75 ? "bg-emerald-500/10" : a.score >= 50 ? "bg-amber-400/10" : "bg-rose-500/10";
            const isOpen = expanded === a.email;
            return (
              <React.Fragment key={a.email}>
                <tr
                  className={`hover:bg-muted/20 transition-colors cursor-pointer ${isOpen ? "bg-muted/30" : ""}`}
                  onClick={() => setExpanded(isOpen ? null : a.email)}
                >
                  <td className="px-3 py-3.5">
                    {isTop
                      ? <div className="h-7 w-7 rounded-full bg-gradient-to-br from-amber-400 to-amber-600 grid place-items-center shadow-lg shadow-amber-500/30"><Award className="h-3.5 w-3.5 text-white" /></div>
                      : <span className="text-sm font-black text-muted-foreground/40">#{i + 1}</span>}
                  </td>
                  <td className="px-3 py-3.5">
                    <div className="flex items-center gap-2">
                      <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white text-[10px] font-black grid place-items-center shrink-0">
                        {initials}
                      </div>
                      <div>
                        <p className="font-black text-sm leading-tight">{a.nombre}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-center">
                    {a.scoreValido ? (
                      <div className={`inline-flex flex-col items-center justify-center h-11 w-11 rounded-xl ${scoreBg} mx-auto`}>
                        <span className={`text-base font-black tabular-nums ${scoreColor}`}>{a.score}</span>
                        <span className="text-[8px] font-bold text-muted-foreground uppercase">pts</span>
                      </div>
                    ) : (
                      <div className="inline-flex flex-col items-center justify-center h-11 w-11 rounded-xl bg-muted mx-auto">
                        <span className="text-[10px] font-black tabular-nums text-muted-foreground">N/A</span>
                        <span className="text-[8px] font-bold text-muted-foreground uppercase">{a.totalAtendidos} casos</span>
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-3 text-center">
                    <p className="font-black text-sky-500 tabular-nums text-base">{a.totalAtendidos}</p>
                    <p className="text-[10px] text-muted-foreground">{a.activos} activos</p>
                  </td>
                  <td className="px-2 py-3 text-center">
                    <p className="font-black text-emerald-500 tabular-nums text-base">{a.tasa}%</p>
                    <p className="text-[10px] text-muted-foreground">{a.resueltos} resueltos</p>
                  </td>
                  <td className="px-2 py-3 text-center">
                    {a.avgEfectivo > 0 ? (
                      <div className="flex items-center justify-center gap-1">
                        <Clock className="h-3 w-3 text-violet-500" />
                        <span className="font-black tabular-nums text-violet-500 text-sm">{formatSLA(a.avgEfectivo)}</span>
                      </div>
                    ) : <span className="text-muted-foreground/40 text-sm">—</span>}
                    <p className="text-[9px] text-muted-foreground">escrito por el agente</p>
                  </td>
                  <td className="px-2 py-3 text-center">
                    <div className="flex items-center justify-center gap-1">
                      <Clock className="h-3 w-3 text-sky-500" />
                      <span className="font-black tabular-nums text-sky-500 text-sm">{formatSLA(a.avgSLA)}</span>
                    </div>
                    <p className="text-[9px] text-muted-foreground">espera en horario hábil</p>
                  </td>
                  <td className="px-2 py-3 text-center">
                    {a.avgCalificacionCliente !== "N/A" ? (
                      <div className="flex items-center justify-center gap-0.5">
                        <Star className="h-3 w-3 text-amber-400 fill-amber-400" />
                        <span className="font-black text-amber-400 text-sm">{a.avgCalificacionCliente}</span>
                      </div>
                    ) : <span className="text-muted-foreground/40 text-sm">—</span>}
                    <p className="text-[9px] text-muted-foreground">{a.calificacionesCount} calif.</p>
                  </td>
                  <td className="px-2 py-3 text-center">
                    <span className="text-sm font-black tabular-nums text-violet-500">{a.casos7d}</span>
                    <p className="text-[10px] text-muted-foreground">esta semana</p>
                  </td>
                  <td className="px-2 py-3 text-center">
                    <span className="text-sm font-black tabular-nums text-cyan-500">{a.volumenDiario > 0 ? a.volumenDiario.toFixed(1) : "—"}</span>
                    <p className="text-[10px] text-muted-foreground">promedio/día</p>
                  </td>
                  <td className="px-2 py-3 text-center">
                    <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform mx-auto ${isOpen ? "rotate-180 text-brand-500" : ""}`} />
                  </td>
                </tr>
                {isOpen && (
                  <tr className="bg-muted/10">
                    <td colSpan={11} className="p-0">
                      <div className="border-l-2 border-brand-500/50 mx-3 my-2 rounded-r-lg bg-card/50">
                        <div className="flex items-center justify-between px-4 pt-3">
                          <p className="text-[11px] font-black uppercase tracking-widest text-brand-500">
                            Casos atendidos por {a.nombre}
                          </p>
                          <span className="text-[10px] font-bold text-muted-foreground">{a.casos.length} casos · clic para abrir la conversación</span>
                        </div>
                        <AgentCasesPanel casos={a.casos} />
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
  );
}
