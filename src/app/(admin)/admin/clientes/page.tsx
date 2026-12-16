"use client";
import * as React from "react";
import { createClient } from "@/lib/supabase/client";
import { ShieldBan, ShieldCheck, AlertTriangle, User, Search } from "lucide-react";
import { toast } from "sonner";

interface ClienteBloqueado {
  id: string;
  cedula: string | null;
  nombre: string;
  correo: string | null;
  telefono: string | null;
  bloqueo_contador: number;
  fecha_bloqueo: string | null;
  motivo_bloqueo: string | null;
  blocked_by?: string | null;
}

export default function ClientesBloqueadosPage() {
  const supabase = React.useMemo(() => createClient(), []);
  const [clientes, setClientes] = React.useState<ClienteBloqueado[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [rol, setRol] = React.useState<string | null>(null);
  const [desbloqueando, setDesbloqueando] = React.useState<string | null>(null);
  const [searchTerm, setSearchTerm] = React.useState("");
  const [filterType, setFilterType] = React.useState<"todos" | "auto" | "manual">("todos");

  React.useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user?.email) return;

      const { data: agent } = await supabase
        .from("sek_agent_config")
        .select("rol")
        .ilike("email", user.email)
        .maybeSingle();
      setRol(agent?.rol ?? null);

      const [{ data: dbClientes }, manualRes] = await Promise.all([
        supabase
          .from("sek_clientes")
          .select("id, cedula, nombre, correo, telefono, bloqueo_contador, fecha_bloqueo, motivo_bloqueo")
          .eq("bloqueado", true)
          .order("fecha_bloqueo", { ascending: false }),
        fetch("/api/contacts/block?list=1").then(r => (r.ok ? r.json() : { contacts: [] })).catch(() => ({ contacts: [] })),
      ]);

      const merged: ClienteBloqueado[] = ((dbClientes as any[]) || []).map((c) => ({
        ...c,
        cedula: c.cedula || null,
      }));
      const seenCedulas = new Set(merged.map((c) => String(c.cedula || "").trim().toLowerCase()).filter(Boolean));
      const seenPhones = new Set(merged.map((c) => String(c.telefono || "").replace(/[^0-9]/g, "").slice(-8)).filter(Boolean));

      const manualContacts: any[] = Array.isArray(manualRes?.contacts) ? manualRes.contacts : [];
      for (const m of manualContacts) {
        const mCed = String(m.cedula || "").trim().toLowerCase();
        const mPhoneDigits = String(m.phone || "").replace(/[^0-9]/g, "");
        const mPhoneTail = mPhoneDigits.slice(-8);
        if ((mCed && seenCedulas.has(mCed)) || (mPhoneTail && seenPhones.has(mPhoneTail))) {
          continue;
        }
        if (mCed) seenCedulas.add(mCed);
        if (mPhoneTail) seenPhones.add(mPhoneTail);
        merged.push({
          id: `manual-${mPhoneDigits || mCed || m.blocked_at}`,
          cedula: m.cedula || null,
          nombre: m.name || m.phone || m.cedula || "Contacto bloqueado",
          correo: null,
          telefono: m.phone || null,
          bloqueo_contador: 0,
          fecha_bloqueo: m.blocked_at || null,
          motivo_bloqueo: m.reason || "Bloqueo manual",
          blocked_by: m.blocked_by || null,
        });
      }

      merged.sort((a, b) => new Date(b.fecha_bloqueo || 0).getTime() - new Date(a.fecha_bloqueo || 0).getTime());
      setClientes(merged);
      setLoading(false);
    })();
  }, [supabase]);

  const puedeDesbloquear = rol === "admin" || rol === "superadmin";

  async function desbloquear(c: ClienteBloqueado) {
    setDesbloqueando(c.id);
    try {
      const res = await fetch("/api/admin/clientes/desbloquear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cedula: c.cedula || undefined, phone: c.telefono || undefined }),
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.error || "Error al desbloquear");
      }
      setClientes(prev => prev.filter(item => item.id !== c.id));
      toast.success("Contacto desbloqueado correctamente");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setDesbloqueando(null);
    }
  }

  const filteredClientes = React.useMemo(() => {
    return clientes.filter((c) => {
      if (filterType === "auto" && c.bloqueo_contador <= 0) return false;
      if (filterType === "manual" && c.bloqueo_contador > 0) return false;
      if (!searchTerm.trim()) return true;
      const q = searchTerm.toLowerCase();
      return (
        (c.nombre || "").toLowerCase().includes(q) ||
        (c.cedula || "").toLowerCase().includes(q) ||
        (c.telefono || "").toLowerCase().includes(q) ||
        (c.correo || "").toLowerCase().includes(q)
      );
    });
  }, [clientes, filterType, searchTerm]);

  return (
    <div className="p-4 md:p-5 xl:p-6 max-w-[1440px] mx-auto space-y-4">
      <header className="rounded-2xl border border-border/60 bg-card px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-rose-500/12 border border-rose-500/25 text-rose-600 dark:text-rose-400 grid place-items-center shrink-0">
            <ShieldBan className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-black tracking-tight text-foreground">Clientes Bloqueados</h1>
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                {clientes.length} registros
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground truncate mt-0.5">
              Bloqueo automático por 5 calificaciones menores a 2 estrellas o restricción manual.
            </p>
          </div>
        </div>
      </header>

      {!puedeDesbloquear && (
        <div className="flex items-center gap-2 rounded-xl bg-amber-500/10 border border-amber-500/20 px-4 py-2.5 text-xs font-medium text-amber-700 dark:text-amber-400">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Solo administradores pueden desbloquear clientes.
        </div>
      )}

      {/* Filtros + Buscador */}
      {clientes.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl border border-border/60 bg-muted/30">
            {(
              [
                { id: "todos", label: `Todos (${clientes.length})` },
                { id: "auto", label: `Automático (${clientes.filter(c => c.bloqueo_contador > 0).length})` },
                { id: "manual", label: `Manual (${clientes.filter(c => c.bloqueo_contador <= 0).length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilterType(t.id)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  filterType === t.id
                    ? "bg-card text-foreground border border-border/70 shadow-xs"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar nombre, cédula o teléfono..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-border bg-card text-xs focus:outline-none focus:ring-2 focus:ring-brand-500/30"
            />
          </div>
        </div>
      )}

      {loading ? (
        <div className="text-xs text-muted-foreground py-10 text-center">Cargando...</div>
      ) : clientes.length === 0 ? (
        <div className="rounded-2xl border border-border/60 bg-card flex flex-col items-center gap-2 py-14 text-center">
          <ShieldCheck className="h-9 w-9 text-emerald-500" />
          <p className="text-sm font-bold">No hay clientes bloqueados</p>
          <p className="text-xs text-muted-foreground">Todos los clientes tienen acceso activo al soporte.</p>
        </div>
      ) : filteredClientes.length === 0 ? (
        <div className="rounded-2xl border border-border/60 bg-card py-10 text-center text-xs text-muted-foreground">
          No hay coincidencias con el filtro actual.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {filteredClientes.map(c => (
            <div key={c.id} className="rounded-xl border border-border/60 bg-card p-3.5 flex flex-col sm:flex-row sm:items-start gap-3 shadow-xs">
              <div className="flex items-start gap-2.5 flex-1 min-w-0">
                <div className="h-9 w-9 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 grid place-items-center shrink-0">
                  <User className="h-4 w-4" />
                </div>
                <div className="flex-1 min-w-0 space-y-0.5">
                  <p className="font-bold text-xs sm:text-sm truncate text-foreground">{c.nombre}</p>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                    {c.cedula && <span>Cédula: {c.cedula}</span>}
                    {c.telefono && <span>Tel: {c.telefono}</span>}
                    {c.correo && <span className="truncate">{c.correo}</span>}
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                      <ShieldBan className="h-3 w-3" /> {c.bloqueo_contador > 0 ? `${c.bloqueo_contador} calif. negativas` : "Bloqueo manual"}
                    </span>
                    {c.fecha_bloqueo && (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                        {new Date(c.fecha_bloqueo).toLocaleDateString("es-CR", { day: "2-digit", month: "short", year: "numeric" })}
                      </span>
                    )}
                  </div>
                  {c.motivo_bloqueo && (
                    <p className="text-[11px] text-muted-foreground italic mt-1 line-clamp-2">{c.motivo_bloqueo}</p>
                  )}
                </div>
              </div>
              {puedeDesbloquear && (
                <button
                  onClick={() => desbloquear(c)}
                  disabled={desbloqueando === c.id}
                  className="shrink-0 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 px-3 py-1.5 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {desbloqueando === c.id ? "Desbloqueando..." : "Desbloquear"}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
