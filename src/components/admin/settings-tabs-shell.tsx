"use client";

import React, { useState } from "react";
import { SlidersHorizontal, Clock, Server, ShieldAlert } from "lucide-react";
import { AutoCloseConfigPanel } from "@/components/admin/auto-close-config-panel";
import { CompanySchedulePanel } from "@/components/admin/company-schedule-panel";

type SettingsTabId = "automations" | "schedule" | "infrastructure" | "danger";

interface SettingsTabsShellProps {
  isSuperadmin: boolean;
  infrastructureSlot: React.ReactNode;
  dangerZoneSlot?: React.ReactNode;
}

export function SettingsTabsShell({
  isSuperadmin,
  infrastructureSlot,
  dangerZoneSlot,
}: SettingsTabsShellProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>("automations");

  const tabs: Array<{
    id: SettingsTabId;
    label: string;
    icon: React.ReactNode;
    danger?: boolean;
  }> = [
    {
      id: "automations",
      label: "Automatizaciones & Cierres",
      icon: <SlidersHorizontal className="h-3.5 w-3.5" />,
    },
    {
      id: "schedule",
      label: "Horario & Feriados CR",
      icon: <Clock className="h-3.5 w-3.5" />,
    },
    {
      id: "infrastructure",
      label: "Infraestructura & Nube",
      icon: <Server className="h-3.5 w-3.5" />,
    },
    ...(isSuperadmin
      ? [
          {
            id: "danger" as const,
            label: "Zona de Peligro",
            icon: <ShieldAlert className="h-3.5 w-3.5" />,
            danger: true,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-3.5">
      {/* Navegación por pestañas limpia */}
      <div
        role="tablist"
        aria-label="Secciones de configuración del sistema"
        className="flex items-center gap-1.5 p-1 rounded-xl border border-border/60 bg-muted/30 overflow-x-auto"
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
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                isActive
                  ? t.danger
                    ? "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 shadow-xs"
                    : "bg-card text-foreground border border-border/70 shadow-xs"
                  : t.danger
                    ? "text-rose-500/75 hover:text-rose-500 hover:bg-rose-500/10 border border-transparent"
                    : "text-muted-foreground hover:text-foreground hover:bg-card/60 border border-transparent"
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Contenido activo */}
      <div>
        {activeTab === "automations" && <AutoCloseConfigPanel />}
        {activeTab === "schedule" && <CompanySchedulePanel />}
        {activeTab === "infrastructure" && infrastructureSlot}
        {activeTab === "danger" && isSuperadmin && dangerZoneSlot}
      </div>
    </div>
  );
}
