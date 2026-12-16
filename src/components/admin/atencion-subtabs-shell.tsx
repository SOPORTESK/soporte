"use client";

import React, { useState } from "react";
import { Users, Clock, FileText } from "lucide-react";

type AtencionSubTab = "ranking" | "resolucion" | "problemas";

interface AtencionSubTabsShellProps {
  rankingCount: number;
  problemasCount: number;
  rankingSlot: React.ReactNode;
  resolucionSlot: React.ReactNode;
  problemasSlot: React.ReactNode;
}

export function AtencionSubTabsShell({
  rankingCount,
  problemasCount,
  rankingSlot,
  resolucionSlot,
  problemasSlot,
}: AtencionSubTabsShellProps) {
  const [activeSubTab, setActiveSubTab] = useState<AtencionSubTab>("ranking");

  const tabs: Array<{ id: AtencionSubTab; label: string; badge?: number; icon: React.ReactNode }> = [
    {
      id: "ranking",
      label: "Ranking de Agentes",
      badge: rankingCount,
      icon: <Users className="h-3.5 w-3.5" />,
    },
    {
      id: "resolucion",
      label: "Resolución & Canales",
      icon: <Clock className="h-3.5 w-3.5" />,
    },
    ...(problemasCount > 0
      ? [
          {
            id: "problemas" as const,
            label: "Problemas por Agente",
            badge: problemasCount,
            icon: <FileText className="h-3.5 w-3.5" />,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-3.5">
      <div
        role="tablist"
        aria-label="Vistas de rendimiento"
        className="inline-flex items-center gap-1 p-1 rounded-xl border border-border/60 bg-muted/30 overflow-x-auto max-w-full"
      >
        {tabs.map((t) => {
          const isActive = activeSubTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                isActive
                  ? "bg-card text-foreground border border-border/70 shadow-xs"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {typeof t.badge === "number" && (
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-muted text-muted-foreground">
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div>
        {activeSubTab === "ranking" && rankingSlot}
        {activeSubTab === "resolucion" && resolucionSlot}
        {activeSubTab === "problemas" && problemasSlot}
      </div>
    </div>
  );
}
