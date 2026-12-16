import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { Package, Search, Database, Sparkles, Brain, Filter, ChevronLeft, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/avatar";
import Link from "next/link";
import { InventoryClient } from "@/components/admin/inventory-client";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";

export const dynamic = "force-dynamic";

export default async function AdminInventarioPage() {
  const supabase = createClient();
  
  // Verificar rol del usuario
  const { user } = await getUserWithTimeout(supabase);
  const email = user?.email || "";

  const { data: currentAgent } = await queryWithFallback(
    `agent_config_${email}`,
    async () => {
      const { data, error } = await supabase
        .from("sek_agent_config")
        .select("rol")
        .ilike("email", email)
        .maybeSingle();
      return { data, error };
    },
    { rol: "admin" },
    60000
  );
  
  const isAdmin = currentAgent?.rol === "admin" || currentAgent?.rol === "superadmin";
  const isSuperadmin = currentAgent?.rol === "superadmin";
  
  // Obtener items de inventario con paginación completa y cliente de servicio (sin límite de RLS)
  const { data: items } = await queryWithFallback(
    "admin_inventario_items_full_v2",
    async () => {
      const sb = createServiceClient();
      const all: any[] = [];
      let offset = 0;
      while (true) {
        const { data, error } = await sb
          .from("sek_inventario")
          .select("*")
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(offset, offset + 999);
        if (error) {
          console.error("[inventario] Error paginando en offset", offset, error.message);
          return { data: all, error };
        }
        if (!data || data.length === 0) break;
        all.push(...data);
        if (data.length < 1000) break;
        offset += 1000;
      }
      // Deduplicar estrictamente por ID para evitar colisiones en paginación
      const seen = new Set<string>();
      const unique = all.filter((item) => {
        if (!item.id || seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
      return { data: unique, error: null };
    },
    [],
    60000
  );

  const allItems = items || [];
  const totalItems = allItems.length;
  const totalEquipos = allItems.reduce((sum: number, i: any) => sum + (i.cantidad || 0), 0);
  const categoriasUnicas = Array.from(new Set(allItems.map((i: any) => (i.categoria || "").trim()).filter(Boolean))).sort();
  
  // Normalizar marcas para evitar colisiones de mayúsculas/minúsculas
  const brandCountMap = allItems.reduce((acc: Record<string, number>, item: any) => {
    const marca = (item.marca || "GENÉRICO").trim().toUpperCase();
    acc[marca] = (acc[marca] || 0) + 1;
    return acc;
  }, {});

  const statsPorMarca = Object.entries(brandCountMap).sort(([a], [b]) => a.localeCompare(b));
  const marcasUnicas = statsPorMarca.map(([marca]) => marca);
  
  const formatNumber = (num: number) => new Intl.NumberFormat('en-US').format(num);

  return (
    <div className="max-w-[1440px] mx-auto p-4 md:p-5 xl:p-6 space-y-4">
      {/* Header Ejecutivo Compacto */}
      <header className="rounded-2xl border border-border/60 bg-card px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-teal-500/12 border border-teal-500/25 text-teal-600 dark:text-teal-400 grid place-items-center shrink-0">
            <Package className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-black tracking-tight text-foreground">
                Inventario Inteligente
              </h1>
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
                {formatNumber(totalItems)} artículos
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground truncate mt-0.5">
              Base de equipos con búsqueda fuzzy consultada por el Asistente Virtual para diagnósticos.
            </p>
          </div>
        </div>
      </header>

      {/* Stats Grid Compacto */}
      <section className="grid gap-2.5 grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Total Items</p>
            <p className="text-xl font-black tabular-nums mt-0.5">{formatNumber(totalItems)}</p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-blue-500/12 text-blue-600 dark:text-blue-400 grid place-items-center shrink-0">
            <Database className="h-4 w-4" />
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Existencias</p>
            <p className="text-xl font-black tabular-nums mt-0.5 text-emerald-600 dark:text-emerald-400">{formatNumber(totalEquipos)}</p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 grid place-items-center shrink-0">
            <Package className="h-4 w-4" />
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Categorías</p>
            <p className="text-xl font-black tabular-nums mt-0.5 text-violet-600 dark:text-violet-400">{categoriasUnicas.length}</p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-violet-500/12 text-violet-600 dark:text-violet-400 grid place-items-center shrink-0">
            <Filter className="h-4 w-4" />
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Marcas</p>
            <p className="text-xl font-black tabular-nums mt-0.5 text-amber-600 dark:text-amber-400">{marcasUnicas.length}</p>
          </div>
          <div className="h-8 w-8 rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400 grid place-items-center shrink-0">
            <Sparkles className="h-4 w-4" />
          </div>
        </div>
      </section>

      {/* Tabla de Inventario */}
      <section className="rounded-2xl border border-border/60 bg-card p-4 shadow-xs space-y-3">
        {(!items || items.length === 0) ? (
          <div className="p-10 text-center text-xs text-muted-foreground">
            Sin items en inventario.
          </div>
        ) : (
          <InventoryClient 
            items={items || []} 
            statsPorMarca={statsPorMarca}
            totalModelos={totalItems}
            isAdmin={isAdmin} 
            isSuperadmin={isSuperadmin}
            categorias={categoriasUnicas}
          />
        )}
      </section>
    </div>
  );
}
