"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Bot, WifiOff } from "lucide-react";

export function IaModeToggle({ initialValue }: { initialValue: boolean }) {
  const [iaActiva, setIaActiva] = useState(initialValue);
  const [loading, setLoading] = useState(false);

  const toggle = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/ia-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ia_activa: !iaActiva }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error");
      setIaActiva(data.ia_activa);
      toast.success(data.ia_activa ? "Agente IA activado — el Asistente Virtual responde automáticamente." : "Modo Manual activado — todos los chats requieren atención humana.");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className={`rounded-xl border p-3.5 transition-all flex items-center justify-between gap-3 ${
        iaActiva
          ? "border-emerald-500/30 bg-emerald-500/[0.04]"
          : "border-red-500/40 bg-red-500/[0.06]"
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={`h-8 w-8 rounded-lg grid place-items-center shrink-0 ${
            iaActiva ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-red-500/15 text-red-500"
          }`}
        >
          {iaActiva ? <Bot className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className={`text-xs font-bold truncate ${iaActiva ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
              {iaActiva ? "Agente IA Activo" : "Modo Manual (IA Off)"}
            </span>
            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${iaActiva ? "bg-emerald-500 animate-pulse" : "bg-red-500"}`} />
          </div>
          <p className="text-[11px] text-muted-foreground truncate mt-0.5" title={iaActiva ? "El Asistente Virtual responde automáticamente a todos los chats entrantes." : "Todos los chats nuevos requieren atención de un agente humano."}>
            {iaActiva
              ? "Responde automáticamente chats entrantes"
              : "Requiere atención humana en cada chat"}
          </p>
        </div>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={iaActiva}
        onClick={toggle}
        disabled={loading}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none disabled:opacity-50 ${
          iaActiva ? "bg-emerald-500" : "bg-red-500"
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${
            iaActiva ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}
