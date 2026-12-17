"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { subscribeCasesRealtime } from "@/lib/cases-realtime-bus";
import { AlertTriangle } from "lucide-react";
import type { SekCase } from "@/lib/types";

/**
 * Banner persistente que muestra casos escalados sin agente asignado.
 * Se renderiza en los layouts principales para estar visible en todos los paneles.
 */
export function EscalatedCasesBanner() {
  const router = useRouter();
  const supabase = React.useMemo(() => createClient(), []);
  const [escalated, setEscalated] = React.useState<any[]>([]);

  React.useEffect(() => {
    let dirtyWhileHidden = false;
    const fetchEscalated = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        dirtyWhileHidden = true;
        return;
      }
      dirtyWhileHidden = false;
      const { data, error } = await supabase
        .from("sek_cases")
        .select("id")
        .eq("estado", "escalado")
        .is("assigned_to", null)
        .neq("es_test", true)
        .neq("canal", "simulator")
        .order("escalado_at", { ascending: false });

      if (error) {
        console.error("[EscalatedCasesBanner] Error fetching escalated cases:", error);
        return;
      }
      setEscalated(data || []);
    };

    fetchEscalated();

    // Solo reconsultar si el evento Realtime involucra el estado "escalado" o eliminación
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedFetch = (payload?: any) => {
      if (payload?.action === "typing") return;
      if (payload?.eventType === "UPDATE") {
        if (payload.action === "deltaEntry" && String(payload.new?.estado || "").toLowerCase() !== "escalado") return;
        const newEst = payload.new?.estado !== undefined ? String(payload.new.estado || "").toLowerCase() : null;
        const oldEst = payload.old?.estado !== undefined ? String(payload.old.estado || "").toLowerCase() : null;
        if (newEst !== null && oldEst !== "escalado" && oldEst !== null && newEst !== "escalado") return;
      } else if (payload?.eventType === "INSERT") {
        const newEst = String(payload.new?.estado || "").toLowerCase();
        if (newEst !== "escalado") return;
      }
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(fetchEscalated, 800);
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible" && dirtyWhileHidden) fetchEscalated();
    };
    const onReconnected = () => fetchEscalated();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("cases_realtime_reconnected", onReconnected);

    const unsubscribe = subscribeCasesRealtime(supabase, debouncedFetch);

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("cases_realtime_reconnected", onReconnected);
      unsubscribe();
    };
  }, [supabase]);

  if (escalated.length === 0) return null;

  return (
    <div className="shrink-0 bg-orange-500/10 border-b border-orange-500/20 px-3 sm:px-4 py-1.5 sm:py-2.5 flex items-center justify-between gap-2.5 z-40 relative">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        <div className="h-7 w-7 sm:h-8 sm:w-8 rounded-full bg-orange-500/20 text-orange-500 flex items-center justify-center shrink-0">
          <AlertTriangle className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
        </div>
        <div className="min-w-0">
          <p className="text-xs sm:text-sm font-bold text-orange-600 dark:text-orange-400 truncate">
            {escalated.length === 1
              ? "1 caso esperando agente"
              : `${escalated.length} casos sin atender`}
          </p>
          <p className="hidden sm:block text-xs text-orange-600/80 dark:text-orange-400/80 truncate">
            {escalated.length === 1
              ? "Esperando asignación de agente"
              : "Varios clientes requieren atención inmediata de un agente"}
          </p>
        </div>
      </div>
      <button
        onClick={() => router.push("/soporte-avanzado")}
        className="shrink-0 px-3 py-1.5 sm:px-4 sm:py-2 bg-orange-500 hover:bg-orange-600 text-white text-[11px] sm:text-xs font-bold rounded-lg transition-colors shadow-sm whitespace-nowrap"
      >
        Ver buzón
      </button>
    </div>
  );
}
