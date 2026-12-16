"use client";

import React, { useState } from "react";
import { UploadCloud, Brain } from "lucide-react";

type ManualesTab = "library" | "rag";

export function ManualesTabsShell({
  librarySlot,
  ragSlot,
}: {
  librarySlot: React.ReactNode;
  ragSlot: React.ReactNode;
}) {
  const [activeTab, setActiveTab] = useState<ManualesTab>("library");

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Secciones de manuales RAG"
        className="inline-flex items-center gap-1 p-1 rounded-xl border border-border/60 bg-muted/30"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "library"}
          onClick={() => setActiveTab("library")}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
            activeTab === "library"
              ? "bg-card text-foreground border border-border/70 shadow-xs"
              : "text-muted-foreground hover:text-foreground border border-transparent"
          }`}
        >
          <UploadCloud className="h-3.5 w-3.5" />
          <span>Gestión Documental</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "rag"}
          onClick={() => setActiveTab("rag")}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
            activeTab === "rag"
              ? "bg-card text-foreground border border-border/70 shadow-xs"
              : "text-muted-foreground hover:text-foreground border border-transparent"
          }`}
        >
          <Brain className="h-3.5 w-3.5" />
          <span>Arquitectura &amp; Chunks RAG</span>
        </button>
      </div>

      <div>{activeTab === "library" ? librarySlot : ragSlot}</div>
    </div>
  );
}
