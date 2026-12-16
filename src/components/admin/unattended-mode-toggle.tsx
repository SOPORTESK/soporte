"use client";

import { useState } from "react";
import { toast } from "sonner";
import { EyeOff, MessageSquare } from "lucide-react";

export function UnattendedModeToggle({ initialValue }: { initialValue: boolean }) {
  const [unattended, setUnattended] = useState(initialValue);
  const [loading, setLoading] = useState(false);

  const toggle = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/unattended-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modo_no_atendido: !unattended }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error");
      setUnattended(data.modo_no_atendido);
      toast.success(
        data.modo_no_atendido
          ? "Modo No Atendido activado — solo bienvenida y registro de mensajes."
          : "Modo No Atendido desactivado — funcionalidad normal restaurada."
      );
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className={`rounded-xl border p-3.5 transition-all flex items-center justify-between gap-3 ${
        unattended
          ? "border-amber-500/40 bg-amber-500/[0.06]"
          : "border-border/60 bg-card"
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={`h-8 w-8 rounded-lg grid place-items-center shrink-0 ${
            unattended ? "bg-amber-500/15 text-amber-600 dark:text-amber-400" : "bg-muted text-muted-foreground"
          }`}
        >
          {unattended ? <EyeOff className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className={`text-xs font-bold truncate ${unattended ? "text-amber-600 dark:text-amber-400" : "text-foreground"}`}>
              {unattended ? "Modo No Atendido Activo" : "Modo No Atendido"}
            </span>
            {unattended && <span className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0 animate-pulse" />}
          </div>
          <p className="text-[11px] text-muted-foreground truncate mt-0.5" title={unattended ? "Solo bienvenida y registro de mensajes. Sin IA, sin auto-close, sin encuestas, sin escalado." : "Desactiva todas las funcionalidades automáticas. WhatsApp queda solo como buzón."}>
            {unattended
              ? "Solo bienvenida y buzón (sin IA ni cierres)"
              : "Desactiva reglas y deja WhatsApp como buzón"}
          </p>
        </div>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={unattended}
        onClick={toggle}
        disabled={loading}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none disabled:opacity-50 ${
          unattended ? "bg-amber-500" : "bg-muted-foreground/30"
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${
            unattended ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}
