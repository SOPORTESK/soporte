import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import {
  Users, Shield, Activity, UserCheck,
  BarChart3, Brain, Zap, ArrowUpRight, Lock, Wrench, Crown
} from "lucide-react";
import { TeamPerformance } from "@/components/admin/team-performance";
import { DataAuditBadge } from "@/components/admin/data-audit-badge";

import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";

export const dynamic = "force-dynamic";

export default async function AdminEquipoPage() {
  const supabase = createClient();

  const { user } = await getUserWithTimeout(supabase);
  const email = user?.email || "";

  const [currentAgentRes, agentsRes, casosRes] = await Promise.all([
    queryWithFallback(
      `agent_config_${email}`,
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("rol")
          .ilike("email", email)
          .single();
        return { data, error };
      },
      { rol: "admin" },
      60000
    ),
    queryWithFallback(
      "all_agents_config",
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("*")
          .order("created_at", { ascending: false });
        return { data, error };
      },
      [],
      60000
    ),
    queryWithFallback(
      "equipo_all_casos",
      async () => {
        const loaded: any[] = [];
        let pageOffset = 0;
        const PAGE_SIZE = 1000;
        let fetchError: any = null;
        while (true) {
          const { data, error } = await supabase
            .from("sek_cases")
            .select("id, assigned_to, created_at, updated_at, closed_at, estado, cliente, canal, accepted_at, escalado_at")
            .neq("canal", "simulator")
            .neq("es_test", true)
            .order("created_at", { ascending: false })
            .range(pageOffset, pageOffset + PAGE_SIZE - 1);
          if (error) {
            fetchError = error;
            break;
          }
          if (!data || data.length === 0) break;
          loaded.push(...data);
          if (data.length < PAGE_SIZE) break;
          pageOffset += PAGE_SIZE;
        }
        if (fetchError) return { data: null, error: fetchError };
        return { data: loaded, error: null };
      },
      [],
      120000 // 2 min fresh cache para navegación instantánea
    )
  ]);

  const currentAgent = currentAgentRes.data;
  const isSuperadmin = currentAgent?.rol === "superadmin";
  const agents = agentsRes.data || [];
  const sekaAgent = agents.find(a => a.email === "system_prompt@sekunet.com");
  const humanAgents = agents.filter(a => a.email !== "system_prompt@sekunet.com");

  const todosCasos = casosRes.data || [];
  const casos = todosCasos.filter(c => c.assigned_to != null);

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay()).toISOString();

  // Build per-agent stats
  const statsMap: Record<string, {
    totalAtendidos: number;
    resueltos: number;
    calificaciones: number[];
    tiempos: number[];
    casosHoy: number;
    casosEstaSemana: number;
    resueltosRecientes: number;
    totalRecientes: number;
  }> = {};

  (casos || []).forEach(c => {
    const email = c.assigned_to ? String(c.assigned_to).toLowerCase() : null;
    if (!email) return;
    if (!statsMap[email]) {
      statsMap[email] = { totalAtendidos: 0, resueltos: 0, calificaciones: [], tiempos: [], casosHoy: 0, casosEstaSemana: 0, resueltosRecientes: 0, totalRecientes: 0 };
    }
    const s = statsMap[email];
    s.totalAtendidos++;

    if (c.estado === "resuelto" || c.estado === "cerrado" || (c as any).closed_at) {
      s.resueltos++;
      if (c.updated_at) {
        // Handle time: humano = accepted_at → closed_at, IA = created_at → escalado_at/closed_at
        let startTimestamp: string | null = null;
        let endTimestamp: string | null = (c as any).closed_at;
        if (email === "system_prompt@sekunet.com") {
          startTimestamp = c.created_at;
          endTimestamp = c.escalado_at || (c as any).closed_at;
        } else {
          startTimestamp = c.accepted_at || c.created_at;
        }
        
        const start = startTimestamp ? new Date(startTimestamp as string) : new Date(c.created_at);
        if (endTimestamp) {
          const end = new Date(endTimestamp);
          if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
            const diff = Math.round((end.getTime() - start.getTime()) / (1000 * 60));
            if (diff >= 0 && diff < 10080) s.tiempos.push(diff);
          }
        }
      }
    }
    const cl = typeof c.cliente === "object" && c.cliente ? c.cliente as any : null;
    const cal = cl?.calificacion_cliente;
    const calNum = Number(cal);
    if (cal != null && !isNaN(calNum) && calNum >= 1 && calNum <= 5) s.calificaciones.push(calNum);
    if (c.created_at >= todayStart) s.casosHoy++;
    if (c.created_at >= weekStart) {
      s.casosEstaSemana++;
      s.totalRecientes++;
      if (c.estado === "resuelto" || c.estado === "cerrado" || (c as any).closed_at) s.resueltosRecientes++;
    }
  });

  // Merge agent data with stats
  const agentsWithPerformance = humanAgents.map(a => {
    const s = statsMap[a.email.toLowerCase()] || { totalAtendidos: 0, resueltos: 0, calificaciones: [], tiempos: [], casosHoy: 0, casosEstaSemana: 0, resueltosRecientes: 0, totalRecientes: 0 };
    const avgCal = s.calificaciones.length >= 4
      ? (s.calificaciones.reduce((x, y) => x + y, 0) / s.calificaciones.length).toFixed(1)
      : "N/A";
    const avgSLA = s.tiempos.length > 0
      ? Math.round(s.tiempos.reduce((x, y) => x + y, 0) / s.tiempos.length)
      : 0;
    const tasa = s.totalAtendidos > 0 ? Math.floor((s.resueltos / s.totalAtendidos) * 100) : 0;
    const tasaReciente = s.totalRecientes > 0 ? Math.floor((s.resueltosRecientes / s.totalRecientes) * 100) : 0;
    const tendencia: "up" | "down" | "stable" = tasaReciente > tasa ? "up" : tasaReciente < tasa ? "down" : "stable";

    return {
      email: a.email,
      nombre: a.nombre,
      apellido: a.apellido,
      rol: a.rol,
      telefono: a.telefono || null,
      last_login: a.last_login || null,
      totalAtendidos: s.totalAtendidos,
      resueltos: s.resueltos,
      tasaResolucion: tasa,
      avgSLA,
      avgCalificacionCliente: avgCal,
      calificacionesClienteCount: s.calificaciones.length,  // csat_rating del widget
      casosHoy: s.casosHoy,
      casosEstaSemana: s.casosEstaSemana,
      tendencia,
    };
  });

  // Global stats (TODOS los casos: IA + humanos)
  const allCasos = todosCasos || [];
  const allResueltos = allCasos.filter(c => c.estado === "resuelto" || c.estado === "cerrado" || (c as any).closed_at);
  const allTiemposGlobal = allResueltos
    .filter(c => (c as any).closed_at)
    .map(c => {
      const st = c.accepted_at || c.created_at;
      const start = st ? new Date(st as string) : new Date(c.created_at);
      const end = new Date((c as any).closed_at);
      if (isNaN(start.getTime()) || isNaN(end.getTime())) return 0;
      return Math.round((end.getTime() - start.getTime()) / 60000);
    })
    .filter(t => t >= 0 && t < 10080);
  const getCal = (c: any): number | null => {
    const cl = typeof c.cliente === "object" && c.cliente ? c.cliente as any : null;
    const v = cl?.calificacion_cliente;
    const n = Number(v);
    return v != null && !isNaN(n) && n >= 1 && n <= 5 ? n : null;
  };
  const allCalsGlobal = allCasos.map(getCal).filter((v): v is number => v !== null);
  const totalIA = allCasos.filter(c => !c.assigned_to || (c.assigned_to as string).includes("system_prompt")).length;
  const pctIA = allCasos.length > 0 ? Math.round((totalIA / allCasos.length) * 100) : 0;
  const MIN_CALS_GLOBAL = 20;
  const globalStats = {
    totalCasos: allCasos.length,
    totalResueltos: allResueltos.length,
    tasaResolucion: allCasos.length > 0 ? Math.floor((allResueltos.length / allCasos.length) * 100) : 0,
    avgSLA: allTiemposGlobal.length > 0 ? Math.round(allTiemposGlobal.reduce((a, b) => a + b, 0) / allTiemposGlobal.length) : 0,
    avgCalificacionClienteGlobal: allCalsGlobal.length >= MIN_CALS_GLOBAL
      ? (allCalsGlobal.reduce((a, b) => a + b, 0) / allCalsGlobal.length).toFixed(1)
      : "N/A",
    calsCount: allCalsGlobal.length,
    minCalsGlobal: MIN_CALS_GLOBAL,
    casosHoy: allCasos.filter(c => c.created_at >= todayStart).length,
    casosEstaSemana: allCasos.filter(c => c.created_at >= weekStart).length,
    cargaPromedio: humanAgents.length > 0 ? Math.round((allCasos.length) / humanAgents.length) : 0,
    pctIA,
    totalIA,
    casosHumanos: (casos || []).length,
  };

  const totalAgents     = humanAgents.length;
  const superadmins     = humanAgents.filter(a => a.rol === "superadmin").length;
  const admins          = humanAgents.filter(a => a.rol === "admin").length;
  const soporteAvanzado = humanAgents.filter(a => a.rol === "tecnico").length;

  const nowStr = new Date().toLocaleString("es-CR", { timeZone: "America/Costa_Rica", dateStyle: "long", timeStyle: "short" });

  return (
    <div className="max-w-6xl mx-auto w-full p-4 sm:p-6 space-y-5">
      {/* ── CABECERA EJECUTIVA COMPACTA ─────────────────────────────────── */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/70 pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="h-8 w-8 rounded-xl bg-brand-500/12 border border-brand-500/25 text-brand-600 dark:text-brand-400 grid place-items-center shrink-0">
              <Crown className="h-4 w-4" />
            </div>
            <h1 className="text-2xl font-black tracking-tight text-foreground">
              Equipo &amp; Rendimiento
            </h1>
            <DataAuditBadge
              label="Auditado"
              totalEsperado={globalStats.totalCasos}
              totalCalculado={(globalStats.totalIA ?? 0) + (globalStats.casosHumanos ?? 0)}
              detalle={`Casos IA (${globalStats.totalIA ?? 0}) + Casos Humanos (${globalStats.casosHumanos ?? 0}) = Total (${globalStats.totalCasos}).`}
              size="xs"
            />
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {nowStr} · {totalAgents} colaboradores ({superadmins} SA · {admins} Adm · {soporteAvanzado} Técnicos) · {globalStats.totalCasos} casos gestionados
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <Link
            href="/admin/horario"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-xs font-bold text-foreground transition-colors"
          >
            <Users className="h-3.5 w-3.5 text-brand-600 dark:text-brand-400" />
            Control de Horario
          </Link>
          <Link
            href="/admin/estadisticas/atencion"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-bold transition-colors"
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Estadísticas
            <ArrowUpRight className="h-3.5 w-3.5 opacity-80" />
          </Link>
        </div>
      </header>

      {/* ── ASISTENTE VIRTUAL COMPACTO (SIN DUMP DEL PROMPT) ───────────── */}
      {sekaAgent && (
        <section className="rounded-2xl border border-border bg-card px-4 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative h-10 w-10 rounded-xl bg-violet-600 text-white grid place-items-center shrink-0">
              <Brain className="h-5 w-5" />
              <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-card" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-foreground">Asistente Virtual</span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-500/12 text-violet-600 dark:text-violet-300 border border-violet-500/20">
                  Sistema
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/12 px-2 py-0.5 rounded-full">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" /> En línea
                </span>
                <span className="text-[11px] text-muted-foreground truncate hidden sm:inline">
                  · {sekaAgent.email}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap mt-1">
                {["Gemini 3.1 Flash-Lite", "Vision", "RAG Manuales", "Web"].map((tag) => (
                  <span
                    key={tag}
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-muted text-muted-foreground"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <Link
            href="/admin/agente-ia"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-violet-500/30 bg-violet-500/10 hover:bg-violet-500/15 text-violet-700 dark:text-violet-300 text-xs font-bold transition-colors shrink-0 self-start md:self-center"
          >
            <Zap className="h-3.5 w-3.5" />
            Gestionar IA
            <ArrowUpRight className="h-3 w-3 opacity-70" />
          </Link>
        </section>
      )}

      {/* ── PERFORMANCE DASHBOARD ──────────────────────────────────────── */}
      <TeamPerformance
        agents={agentsWithPerformance}
        isSuperadmin={isSuperadmin}
        globalStats={globalStats}
      />

      {/* ── JERARQUÍA DE ROLES COMPACTA ────────────────────────────────── */}
      <section className="rounded-2xl border border-border bg-card p-4">
        <div className="flex items-center gap-2 mb-3">
          <Shield className="h-3.5 w-3.5 text-muted-foreground" />
          <h2 className="font-bold text-[11px] uppercase tracking-wider text-muted-foreground">
            Jerarquía de Roles
          </h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { role: "Superadmin", count: superadmins, icon: Lock, color: "text-rose-600 dark:text-rose-400", bg: "bg-rose-500/10", desc: "Control total, configuración global, IA y gestión del equipo." },
            { role: "Admin", count: admins, icon: UserCheck, color: "text-amber-600 dark:text-amber-400", bg: "bg-amber-500/10", desc: "Supervisión de equipo, horarios, inventario y manuales." },
            { role: "Soporte Avanzado", count: soporteAvanzado, icon: Activity, color: "text-emerald-600 dark:text-emerald-400", bg: "bg-emerald-500/10", desc: "Técnicos de atención de casos y escalamientos." },
          ].map((r) => (
            <div key={r.role} className="rounded-xl border border-border/80 bg-background/50 p-3.5 flex items-start gap-3">
              <div className={`h-8 w-8 rounded-lg ${r.bg} ${r.color} grid place-items-center shrink-0`}>
                <r.icon className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className={`font-bold text-xs ${r.color}`}>{r.role}</p>
                  <span className="text-[10px] font-mono font-bold text-muted-foreground">({r.count})</span>
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">{r.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
