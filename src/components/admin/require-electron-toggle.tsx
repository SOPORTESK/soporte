"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Monitor, Globe, ShieldAlert, Download, Laptop } from "lucide-react";

export function RequireElectronToggle({ initialValue }: { initialValue: boolean }) {
  const router = useRouter();
  const [requireElectron, setRequireElectron] = useState(initialValue);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setRequireElectron(initialValue);
  }, [initialValue]);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/require-electron?fresh=1", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data && typeof data.require_electron === "boolean") {
          setRequireElectron(data.require_electron);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const toggle = async () => {
    setLoading(true);
    const newValue = !requireElectron;
    try {
      const res = await fetch("/api/admin/require-electron", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ require_electron: newValue }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al actualizar la configuración");
      
      setRequireElectron(data.require_electron);
      router.refresh();
      toast.success(
        data.require_electron
          ? "Obligatoriedad activada: Solo usuarios en la app de escritorio (o localhost / superadmins) podrán acceder."
          : "Obligatoriedad desactivada: Los usuarios pueden ingresar desde cualquier navegador web."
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
        requireElectron
          ? "border-brand-500/40 bg-brand-500/[0.04]"
          : "border-border/60 bg-card"
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={`h-8 w-8 rounded-lg grid place-items-center shrink-0 transition-colors ${
            requireElectron
              ? "bg-brand-500/15 text-brand-600 dark:text-brand-400"
              : "bg-muted text-muted-foreground"
          }`}
        >
          {requireElectron ? <Laptop className="h-4 w-4" /> : <Globe className="h-4 w-4" />}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span
              className={`text-xs font-bold truncate ${
                requireElectron ? "text-brand-600 dark:text-brand-400" : "text-foreground"
              }`}
            >
              {requireElectron ? "Exigir App Desktop" : "Acceso Web & App"}
            </span>
            <span
              title="Localhost y Superadmins quedan exonerados"
              className="text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border/60 shrink-0"
            >
              .exe
            </span>
          </div>
          <p className="text-[11px] text-muted-foreground truncate mt-0.5" title={requireElectron ? "Acceso web restringido en producción (Localhost y Superadmin exonerados)." : "Permite acceso desde navegador web y app de escritorio."}>
            {requireElectron
              ? "Solo app Windows (superadmins exonerados)"
              : "Web y escritorio habilitados"}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <a
          href="/api/download/electron"
          target="_blank"
          rel="noopener noreferrer"
          title="Descargar instalador Windows (.exe)"
          className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold rounded-lg border border-border/70 bg-background hover:bg-muted text-foreground transition-colors"
        >
          <Download className="h-3 w-3 text-brand-500" />
          <span className="hidden xl:inline">.exe</span>
        </a>

        <button
          type="button"
          role="switch"
          aria-checked={requireElectron}
          onClick={toggle}
          disabled={loading}
          aria-label="Alternar obligatoriedad de app de escritorio"
          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none disabled:opacity-50 ${
            requireElectron ? "bg-brand-600" : "bg-muted-foreground/30"
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${
              requireElectron ? "translate-x-4" : "translate-x-0"
            }`}
          />
        </button>
      </div>
    </div>
  );
}
