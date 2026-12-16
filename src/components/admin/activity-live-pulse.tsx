"use client";

import React from "react";
import {
  Circle,
  Monitor,
  Clock,
  TrendingUp,
  AlertCircle,
  Laptop,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";

export interface LiveAgent {
  email: string;
  name: string;
  role: string;
  avatar_url?: string;
  status: "active" | "away" | "idle" | "offline";
  currentApp: string;
  secondsAgo: number;
  lastSeen: string | null;
  activeMinutes: number;
  idleMinutes: number;
  breakMinutes?: number;
  sanitaryMinutes?: number;
  workdayMinutes?: number;
  productivityScore: number;
  todayEventsCount: number;
  hasDesktopApp: boolean;
}

interface Props {
  agents: LiveAgent[];
  selectedAgent?: string;
  onSelectAgent: (email: string) => void;
  loading?: boolean;
  targetDailyHours?: number;
}

function formatMinutes(min: number): string {
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}h ${m}m`;
}

function formatRelativeTime(seconds: number): string {
  if (seconds < 60) return `hace ${seconds}s`;
  const min = Math.floor(seconds / 60);
  if (min < 60) return `hace ${min}m`;
  const h = Math.floor(min / 60);
  return `hace ${h}h`;
}

function ActivityLivePulseComponent({
  agents,
  selectedAgent,
  onSelectAgent,
  targetDailyHours = 10,
}: Props) {
  const activeCount = agents.filter((a) => a.status === "active").length;
  const awayCount = agents.filter((a) => a.status === "away").length;
  const offlineCount = agents.filter((a) => a.status === "offline" || a.status === "idle").length;
  const avgProductivity =
    agents.length > 0
      ? Math.round(agents.reduce((acc, a) => acc + a.productivityScore, 0) / agents.length)
      : 100;

  return (
    <div className="space-y-3">
      {/* Resumen Global Compacto del Equipo */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="px-3.5 py-2.5 rounded-xl bg-card border border-border/60 flex items-center justify-between shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">En Línea</p>
            <p className="text-lg font-black text-emerald-600 dark:text-emerald-400 tabular-nums leading-tight">{activeCount}</p>
          </div>
          <div className="h-7 w-7 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 grid place-items-center">
            <Circle className="h-3.5 w-3.5 fill-current animate-pulse" />
          </div>
        </div>

        <div className="px-3.5 py-2.5 rounded-xl bg-card border border-border/60 flex items-center justify-between shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">En otra app</p>
            <p className="text-lg font-black text-amber-600 dark:text-amber-400 tabular-nums leading-tight">{awayCount}</p>
          </div>
          <div className="h-7 w-7 rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400 grid place-items-center">
            <Clock className="h-3.5 w-3.5" />
          </div>
        </div>

        <div className="px-3.5 py-2.5 rounded-xl bg-card border border-border/60 flex items-center justify-between shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Inactivos</p>
            <p className="text-lg font-black text-muted-foreground tabular-nums leading-tight">{offlineCount}</p>
          </div>
          <div className="h-7 w-7 rounded-lg bg-muted text-muted-foreground grid place-items-center">
            <AlertCircle className="h-3.5 w-3.5" />
          </div>
        </div>

        <div className="px-3.5 py-2.5 rounded-xl bg-card border border-border/60 flex items-center justify-between shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Productividad Prom.</p>
            <p className="text-lg font-black text-violet-600 dark:text-violet-400 tabular-nums leading-tight">{avgProductivity}%</p>
          </div>
          <div className="h-7 w-7 rounded-lg bg-violet-500/12 text-violet-600 dark:text-violet-400 grid place-items-center">
            <TrendingUp className="h-3.5 w-3.5" />
          </div>
        </div>
      </div>

      {/* Grid Compacto de Agentes */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
        {agents.map((ag) => {
          const isSelected = selectedAgent?.toLowerCase() === ag.email.toLowerCase();
          const isOnline = ag.status === "active";
          const isAway = ag.status === "away";

          let statusBadgeColor = "bg-muted text-muted-foreground border-border/60";
          let statusText = "Desconectado";
          if (isOnline) {
            statusBadgeColor = "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30";
            statusText = "En vivo";
          } else if (isAway) {
            statusBadgeColor = "bg-amber-500/12 text-amber-700 dark:text-amber-400 border-amber-500/30";
            statusText = `Ausente ${formatRelativeTime(ag.secondsAgo)}`;
          }

          const targetMins = Math.round(targetDailyHours * 60);
          const workdayMins = ag.workdayMinutes || ((ag.activeMinutes || 0) + (ag.breakMinutes || 0));
          const compliancePercent = targetMins > 0 ? Math.min(100, Math.round((workdayMins / targetMins) * 100)) : 0;
          const isGoalReached = workdayMins >= targetMins;

          return (
            <div
              key={ag.email}
              onClick={() => onSelectAgent(ag.email)}
              className={`p-3 rounded-xl border transition-all cursor-pointer group ${
                isSelected
                  ? "border-violet-500 bg-violet-500/[0.04] shadow-sm ring-1 ring-violet-500/25"
                  : "border-border/60 bg-card hover:border-violet-500/40 hover:bg-muted/20"
              }`}
            >
              {/* Fila 1: Avatar + Nombre + Estado */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="relative shrink-0">
                    <Avatar src={ag.avatar_url} name={ag.name} size={34} className="ring-1 ring-border/60" />
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-card ${
                        isOnline ? "bg-emerald-500" : isAway ? "bg-amber-500" : "bg-zinc-400"
                      }`}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <p className="font-bold text-xs truncate text-foreground group-hover:text-violet-600 dark:group-hover:text-violet-400 transition-colors">
                        {ag.name}
                      </p>
                      {ag.hasDesktopApp && (
                        <span title="App de Escritorio Conectada">
                          <Laptop className="h-3 w-3 text-sky-500 shrink-0" />
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-muted-foreground truncate">{ag.email}</p>
                  </div>
                </div>

                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${statusBadgeColor}`}>
                  {statusText}
                </span>
              </div>

              {/* Fila 2: App actual en uso (compacta) */}
              <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-muted/35 border border-border/40 flex items-center gap-1.5">
                <Monitor className="h-3 w-3 text-muted-foreground shrink-0" />
                <p className="text-[11px] font-medium text-foreground/85 truncate" title={ag.currentApp}>
                  {ag.currentApp}
                </p>
              </div>

              {/* Fila 3: Progreso Jornada + Métricas clave compactas */}
              <div className="mt-2.5 space-y-2">
                <div className="flex items-center justify-between text-[10px] font-bold">
                  <span className="text-muted-foreground">
                    Jornada ({targetDailyHours}h): <span className={isGoalReached ? "text-emerald-600 dark:text-emerald-400" : "text-violet-600 dark:text-violet-400"}>{compliancePercent}%</span>
                  </span>
                  <span className="text-muted-foreground">
                    Activo <span className="text-emerald-600 dark:text-emerald-400 font-mono">{formatMinutes(ag.activeMinutes)}</span> · Score <span className="text-violet-600 dark:text-violet-400 font-mono">{ag.productivityScore}%</span>
                  </span>
                </div>

                <div className="h-1.5 w-full bg-muted/60 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      isGoalReached
                        ? "bg-gradient-to-r from-emerald-500 to-teal-400"
                        : "bg-gradient-to-r from-violet-600 to-indigo-500"
                    }`}
                    style={{ width: `${Math.min(100, compliancePercent)}%` }}
                  />
                </div>

                {/* Fila 4: Micro-badges Perdido / Descanso / Sanitaria */}
                <div className="grid grid-cols-3 gap-1.5 text-center pt-0.5">
                  <div className="px-1.5 py-1 rounded-lg bg-muted/25 border border-border/40 flex items-center justify-between">
                    <span className="text-[9px] font-bold uppercase text-muted-foreground">Perd.</span>
                    <span className={`text-[11px] font-black font-mono ${(ag.idleMinutes || 0) > 30 ? "text-rose-600 dark:text-rose-400" : (ag.idleMinutes || 0) > 0 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>
                      {formatMinutes(ag.idleMinutes || 0)}
                    </span>
                  </div>
                  <div className="px-1.5 py-1 rounded-lg bg-muted/25 border border-border/40 flex items-center justify-between">
                    <span className="text-[9px] font-bold uppercase text-muted-foreground">Desc.</span>
                    <span className={`text-[11px] font-black font-mono ${(ag.breakMinutes || 0) > 0 ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>
                      {formatMinutes(ag.breakMinutes || 0)}
                    </span>
                  </div>
                  <div className="px-1.5 py-1 rounded-lg bg-muted/25 border border-border/40 flex items-center justify-between">
                    <span className="text-[9px] font-bold uppercase text-muted-foreground">Sanit.</span>
                    <span className={`text-[11px] font-black font-mono ${(ag.sanitaryMinutes || 0) > 0 ? "text-teal-600 dark:text-teal-400" : "text-muted-foreground"}`}>
                      {formatMinutes(ag.sanitaryMinutes || 0)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export const ActivityLivePulse = React.memo(ActivityLivePulseComponent);
