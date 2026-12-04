"use client";

import React, { useState } from "react";
import { TrendingUp, Clock, History } from "lucide-react";

interface AgentProfileTabsProps {
  rendimientoContent: React.ReactNode;
  historialContent: React.ReactNode;
  gestionContent: React.ReactNode;
  casosCount?: number;
  defaultTab?: "rendimiento" | "historial" | "gestion";
}

export function AgentProfileTabs({
  rendimientoContent,
  historialContent,
  gestionContent,
  casosCount,
  defaultTab = "rendimiento",
}: AgentProfileTabsProps) {
  const [activeTab, setActiveTab] = useState<"rendimiento" | "historial" | "gestion">(defaultTab);

  const handleTabChange = (tab: "rendimiento" | "historial" | "gestion") => {
    setActiveTab(tab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", tab);
      window.history.replaceState({}, "", url.toString());
    }
  };

  const tabs: Array<{
    id: "rendimiento" | "historial" | "gestion";
    label: string;
    icon: React.ElementType;
    badge?: number;
  }> = [
    { id: "rendimiento", label: "Rendimiento", icon: TrendingUp },
    { id: "historial", label: "Historial de Casos", icon: History, badge: casosCount },
    { id: "gestion", label: "Gestión de Trabajo", icon: Clock },
  ];

  return (
    <div className="space-y-6">
      <div className="border-b border-border/80 flex items-center gap-6 overflow-x-auto scrollbar-none">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleTabChange(tab.id)}
              className={`group relative inline-flex items-center gap-2 py-3 text-xs font-bold tracking-tight transition-colors whitespace-nowrap shrink-0 cursor-pointer focus:outline-none ${
                isActive
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon
                className={`h-3.5 w-3.5 transition-colors ${
                  isActive ? "text-brand-600 dark:text-brand-400" : "text-muted-foreground group-hover:text-foreground"
                }`}
              />
              <span>{tab.label}</span>
              {typeof tab.badge === "number" && (
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full tabular-nums ${
                    isActive
                      ? "bg-brand-500/15 text-brand-700 dark:text-brand-300"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {tab.badge}
                </span>
              )}
              {isActive && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand-600 dark:bg-brand-400" />
              )}
            </button>
          );
        })}
      </div>

      {activeTab === "rendimiento" && (
        <div className="space-y-6 animate-in fade-in-50 duration-150">
          {rendimientoContent}
        </div>
      )}

      {activeTab === "historial" && (
        <div className="space-y-6 animate-in fade-in-50 duration-150">
          {historialContent}
        </div>
      )}

      {activeTab === "gestion" && (
        <div className="space-y-6 animate-in fade-in-50 duration-150">
          {gestionContent}
        </div>
      )}
    </div>
  );
}
