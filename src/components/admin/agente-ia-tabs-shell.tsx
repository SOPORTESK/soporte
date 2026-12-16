"use client";

import React, { useState } from "react";
import { Cpu, Sparkles, Layers } from "lucide-react";

type AgenteIaTab = "models" | "training" | "capabilities";

interface AgenteIaTabsShellProps {
  modelsSlot: React.ReactNode;
  trainingSlot: React.ReactNode;
  capabilitiesSlot: React.ReactNode;
}

export function AgenteIaTabsShell({
  modelsSlot,
  trainingSlot,
  capabilitiesSlot,
}: AgenteIaTabsShellProps) {
  const [activeTab, setActiveTab] = useState<AgenteIaTab>("models");

  const tabs: Array<{ id: AgenteIaTab; label: string; icon: React.ReactNode }> = [
    { id: "models", label: "Proveedores & Modelos", icon: <Cpu className="h-3.5 w-3.5" /> },
    { id: "training", label: "Entrenamiento & Prompt", icon: <Sparkles className="h-3.5 w-3.5" /> },
    { id: "capabilities", label: "Capacidades & Funciones", icon: <Layers className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Secciones del Agente IA"
        className="inline-flex items-center gap-1 p-1 rounded-xl border border-border/60 bg-muted/30 overflow-x-auto max-w-full"
      >
        {tabs.map((t) => {
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                isActive
                  ? "bg-card text-foreground border border-border/70 shadow-xs"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      <div>
        {activeTab === "models" && <div className="space-y-4">{modelsSlot}</div>}
        {activeTab === "training" && trainingSlot}
        {activeTab === "capabilities" && capabilitiesSlot}
      </div>
    </div>
  );
}
