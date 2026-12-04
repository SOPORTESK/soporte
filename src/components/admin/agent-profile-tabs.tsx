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

  return (
    <div className="space-y-5">
      <div className="inline-flex items-center gap-1 p-1 rounded-xl border border-border bg-card/80 overflow-x-auto max-w-full">
        <button
          type="button"
          onClick={() => handleTabChange("rendimiento")}
          className={`flex items-center gap-2 px-3.5 py-2 font-bold text-xs tracking-tight transition-all cursor-pointer shrink-0 rounded-lg ${
            activeTab === "rendimiento"
              ? "bg-brand-600 text-white shadow-xs"
              : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
          }`}
        >
          <TrendingUp className="h-3.5 w-3.5" />
          <span>Rendimiento</span>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange("historial")}
          className={`flex items-center gap-2 px-3.5 py-2 font-bold text-xs tracking-tight transition-all cursor-pointer shrink-0 rounded-lg ${
            activeTab === "historial"
              ? "bg-brand-600 text-white shadow-xs"
              : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
          }`}
        >
          <History className="h-3.5 w-3.5" />
          <span>Historial de Casos</span>
          {typeof casosCount === "number" && (
            <span
              className={`text-[10px] font-bold px-1.5 py-0.2 rounded-md ${
                activeTab === "historial"
                  ? "bg-white/20 text-white"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {casosCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => handleTabChange("gestion")}
          className={`flex items-center gap-2 px-3.5 py-2 font-bold text-xs tracking-tight transition-all cursor-pointer shrink-0 rounded-lg ${
            activeTab === "gestion"
              ? "bg-brand-600 text-white shadow-xs"
              : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
          }`}
        >
          <Clock className="h-3.5 w-3.5" />
          <span>Gestión de Trabajo</span>
        </button>
      </div>

      {activeTab === "rendimiento" && (
        <div className="space-y-5 animate-in fade-in-50 duration-150">
          {rendimientoContent}
        </div>
      )}

      {activeTab === "historial" && (
        <div className="space-y-5 animate-in fade-in-50 duration-150">
          {historialContent}
        </div>
      )}

      {activeTab === "gestion" && (
        <div className="space-y-5 animate-in fade-in-50 duration-150">
          {gestionContent}
        </div>
      )}
    </div>
  );
}
