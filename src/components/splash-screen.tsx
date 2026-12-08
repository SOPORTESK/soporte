"use client";

import { useState, useEffect } from "react";

export function SplashScreen() {
  const [phase, setPhase] = useState<"visible" | "exiting" | "gone">("visible");

  useEffect(() => {
    const isElectron =
      typeof window !== "undefined" &&
      (Boolean((window as any).electronAPI?.isElectron) ||
        navigator.userAgent.toLowerCase().includes("electron"));
    const isPopout =
      typeof window !== "undefined" &&
      window.location.pathname.startsWith("/popout");
    if (isElectron || isPopout || (typeof window !== "undefined" && sessionStorage.getItem("splash_shown") === "1")) {
      setPhase("gone");
      return;
    }

    const t1 = setTimeout(() => {
      setPhase("exiting");
    }, 1550);

    const t2 = setTimeout(() => {
      setPhase("gone");
      try {
        sessionStorage.setItem("splash_shown", "1");
        document.documentElement.classList.add("splash-dismissed");
      } catch {}
    }, 2050);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  if (phase === "gone") return null;

  const dismissNow = () => {
    setPhase("exiting");
    setTimeout(() => {
      setPhase("gone");
      try {
        sessionStorage.setItem("splash_shown", "1");
        document.documentElement.classList.add("splash-dismissed");
      } catch {}
    }, 320);
  };

  return (
    <div
      id="sekunet-splash-root"
      onClick={dismissNow}
      className={`splash-root ${phase === "exiting" ? "splash-exit" : ""}`}
      aria-label="Cargando Sekunet"
    >
      {/* Grid arquitectónico sutil */}
      <div className="splash-grid" aria-hidden />

      {/* Luminarias volumétricas azul zafiro y cobre */}
      <div className="splash-orb splash-orb-1" aria-hidden />
      <div className="splash-orb splash-orb-2" aria-hidden />
      <div className="splash-orb splash-orb-3" aria-hidden />

      {/* Partículas deterministas (SSR safe) */}
      <div className="splash-particles" aria-hidden>
        {Array.from({ length: 16 }).map((_, i) => (
          <div
            key={i}
            className="splash-particle"
            style={{
              left: `${(i * 41 + 9) % 94 + 3}%`,
              width: `${2 + (i % 3) * 1.2}px`,
              height: `${2 + (i % 3) * 1.2}px`,
              animationDelay: `${(i * 0.45) % 4}s`,
              animationDuration: `${4.5 + (i % 4) * 1.4}s`,
              opacity: 0.28 + (i % 3) * 0.16,
            }}
          />
        ))}
      </div>

      {/* Escena 3D con perspectiva */}
      <div className="splash-stage-3d">
        <div className="splash-orbit-3d splash-orbit-outer" aria-hidden />
        <div className="splash-orbit-3d splash-orbit-inner" aria-hidden />

        <div className="splash-logo-wrap">
          <div className="splash-logo-sheen" aria-hidden />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/icon-app-512.png"
            alt="Sekunet 3D"
            className="splash-logo-img"
            draggable={false}
          />
        </div>

        <div className="splash-pedestal" aria-hidden />
      </div>

      {/* Tipografía de marca */}
      <div className="splash-brand">
        <div className="splash-brand-name">SEKUNET</div>
      </div>
      <div className="splash-tagline">Soporte Inteligente</div>

      {/* Barra de progreso 3D */}
      <div className="splash-progress-track" aria-hidden>
        <div className="splash-progress-bar" />
      </div>

      <div className="splash-bottom">
        <span className="splash-bottom-text">Centro Omnicanal de Atención</span>
      </div>
    </div>
  );
}
