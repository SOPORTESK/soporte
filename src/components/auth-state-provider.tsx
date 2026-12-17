"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

/**
 * Provider que escucha cambios de estado de auth de Supabase.
 *
 * Sin este listener, la app no se entera de que la sesión expiró hasta
 * que hace una petición al server y el middleware/layout la redirige.
 * Con el listener, podemos:
 *  - Refrescar el token proactivamente antes de que expire
 *  - Redirigir a login solo cuando la sesión REALMENTE expira (SIGNED_OUT)
 *  - Evitar redirecciones falsas por timeouts temporales
 */
export function AuthStateProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const redirectingRef = useRef(false);

  useEffect(() => {
    const supabase = createClient();
    let lastRefreshAttempt = 0;

    const ensureFreshSession = async (force = false) => {
      if (redirectingRef.current) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const nowMs = Date.now();
      if (!force && nowMs - lastRefreshAttempt < 20_000) return;
      lastRefreshAttempt = nowMs;

      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;
        const expiresAt = session.expires_at ?? 0;
        const nowSec = Math.floor(nowMs / 1000);
        // En móvil, los timers se congelan en segundo plano; refrescamos si falta <25 min o ya venció
        if (force || expiresAt - nowSec < 1500) {
          await supabase.auth.refreshSession().catch(() => {});
        }
      } catch {
        // Error de red temporal en móvil; conservar cookies para el siguiente intento online
      }
    };

    // 1. Listener para cambios de estado de auth
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        if (redirectingRef.current) return;

        if (event === "SIGNED_OUT" && !session) {
          let explicitLogout = false;
          try {
            explicitLogout = sessionStorage.getItem("sek_explicit_logout") === "1";
          } catch {}

          if (!explicitLogout) {
            if (typeof navigator !== "undefined" && navigator.onLine === false) return;
            try {
              const { data } = await supabase.auth.refreshSession();
              if (data?.session) return;
            } catch {
              if (typeof navigator !== "undefined" && navigator.onLine === false) return;
            }
          } else {
            try {
              sessionStorage.removeItem("sek_explicit_logout");
            } catch {}
          }

          redirectingRef.current = true;
          router.replace("/login");
        }
      }
    );

    // 2. Activar auto-refresh y dispararlo al volver de suspensión / bloqueo / cambio de app en móvil
    try {
      (supabase.auth as any).startAutoRefresh?.();
    } catch {}
    ensureFreshSession(false);

    const handleResume = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        (supabase.auth as any).startAutoRefresh?.();
      } catch {}
      ensureFreshSession(false);
    };

    const handleOnline = () => {
      ensureFreshSession(true);
    };

    window.addEventListener("focus", handleResume);
    window.addEventListener("pageshow", handleResume);
    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleResume);

    // 3. Respaldo periódico cada 5 minutos cuando la app sigue activa
    const refreshInterval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      ensureFreshSession(false);
    }, 5 * 60 * 1000);

    return () => {
      subscription?.unsubscribe();
      window.removeEventListener("focus", handleResume);
      window.removeEventListener("pageshow", handleResume);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleResume);
      clearInterval(refreshInterval);
    };
  }, [router]);

  return <>{children}</>;
}
