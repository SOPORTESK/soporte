"use client";

import { X, ExternalLink } from "lucide-react";
import { AgendaView } from "@/components/agenda/agenda-view";
import { openSekunetPopout } from "@/lib/popout";

interface ModalAgendaProps {
  isOpen: boolean;
  onClose: () => void;
  currentAgent: {
    email: string;
    nombre?: string | null;
    apellido?: string | null;
    rol?: string | null;
    avatar_url?: string | null;
  };
}

export function ModalAgenda({ isOpen, onClose, currentAgent }: ModalAgendaProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-6 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl h-[94dvh] sm:h-[92dvh] bg-card border border-border rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden relative pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="absolute top-3 right-3 sm:top-4 sm:right-4 z-20 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              openSekunetPopout("agenda");
              onClose();
            }}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-background/85 hover:bg-muted text-muted-foreground hover:text-violet-400 border border-border shadow-sm transition-colors cursor-pointer text-xs font-semibold"
            title="Sacar Agenda a ventana independiente"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Ventana aparte</span>
          </button>
          <button
            onClick={onClose}
            className="p-2 rounded-xl bg-background/80 hover:bg-muted text-muted-foreground hover:text-foreground border border-border shadow-sm transition-colors cursor-pointer"
            title="Cerrar calendario"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <AgendaView currentAgent={currentAgent} />
        </div>
      </div>
    </div>
  );
}
