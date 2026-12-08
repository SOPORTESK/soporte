"use client";

export type SekunetPopoutModule = "agenda" | "chat-interno" | "garantias" | "actividad";

interface PopoutOptions {
  channel?: string;
  compact?: boolean;
  /** Permite abrir otra instancia independiente aunque ya exista una abierta para el mismo módulo */
  allowMultiple?: boolean;
}

const DEFAULT_SIZES: Record<SekunetPopoutModule, { width: number; height: number }> = {
  agenda: { width: 1180, height: 800 },
  "chat-interno": { width: 940, height: 700 },
  garantias: { width: 1260, height: 820 },
  actividad: { width: 980, height: 780 },
};

let popoutOffsetIdx = 0;

/**
 * Abre un módulo de Sekunet en una ventana externa independiente (Electron BrowserWindow o ventana del navegador)
 * conservando la sesión actual y permitiendo moverlo a la par o a otro monitor.
 */
export function openSekunetPopout(module: SekunetPopoutModule, options?: PopoutOptions): Window | null {
  if (typeof window === "undefined") return null;

  try {
    sessionStorage.setItem("splash_shown", "1");
  } catch {}

  const params = new URLSearchParams();
  if (options?.channel) params.set("channel", options.channel);
  if (options?.compact) params.set("compact", "1");

  const qs = params.toString();
  const url = `/popout/${module}${qs ? `?${qs}` : ""}`;

  const isCompactChat = module === "chat-interno" && Boolean(options?.channel) && options?.compact !== false;
  const dims = isCompactChat ? { width: 460, height: 680 } : DEFAULT_SIZES[module];

  const screenW = window.screen?.availWidth || 1366;
  const screenH = window.screen?.availHeight || 768;
  const width = Math.min(dims.width, Math.max(380, screenW - 40));
  const height = Math.min(dims.height, Math.max(480, screenH - 60));

  const step = (popoutOffsetIdx++ % 6) * 28;
  const left = Math.max(20, Math.round((screenW - width) / 2) + step);
  const top = Math.max(20, Math.round((screenH - height) / 2) + step);

  const safeChannelSlug = (options?.channel || "all").replace(/[^a-zA-Z0-9_-]/g, "_");
  const windowName = options?.allowMultiple
    ? `sekunet_popout_${module}_${safeChannelSlug}_${Date.now()}`
    : module === "chat-interno"
    ? `sekunet_popout_chat_${safeChannelSlug}`
    : `sekunet_popout_${module}`;

  const features = [
    `width=${width}`,
    `height=${height}`,
    `left=${left}`,
    `top=${top}`,
    "resizable=yes",
    "scrollbars=yes",
    "toolbar=no",
    "menubar=no",
    "location=no",
    "status=no",
  ].join(",");

  const child = window.open(url, windowName, features);
  if (child && !child.closed) {
    try {
      child.focus();
    } catch {}
  }
  return child;
}
