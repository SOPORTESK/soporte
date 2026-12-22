import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import {
  Users,
  BarChart3, Brain, Zap, ArrowUpRight, Crown
} from "lucide-react";
import { TeamPerformance } from "@/components/admin/team-performance";
import { DataAuditBadge } from "@/components/admin/data-audit-badge";

import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import { getAgentGroupPermissions } from "@/lib/permissions";
import { isSystemOrBotAgent } from "@/lib/agent-cache";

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
  const callerPerms = await getAgentGroupPermissions(currentAgent?.rol, email);
  const canAddAgent =
    isSuperadmin ||
    currentAgent?.rol === "admin" ||
    callerPerms?.team?.subcategories?.add_agent === true;
  const agents = agentsRes.data || [];
  const sekaAgent = agents.find(a => a.email === "system_prompt@sekunet.com");
  const humanAgents = agents.filter(a => !isSystemOrBotAgent(a));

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

  const nowStr = new Date().toLocaleString("es-CR", { timeZone: "America/Costa_Rica", dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="max-w-[1440px] mx-auto w-full p-4 md:p-5 xl:p-6 space-y-4">
      {/* ── CABECERA EJECUTIVA COMPACTA ─────────────────────────────────── */}
      <header className="rounded-2xl border border-border/60 bg-card px-4 py-3.5 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-brand-500/12 border border-brand-500/25 text-brand-600 dark:text-brand-400 grid place-items-center shrink-0">
            <Crown className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-black tracking-tight text-foreground">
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
            <p className="text-[11px] text-muted-foreground truncate mt-0.5">
              {nowStr} · {totalAgents} colaboradores ({superadmins} SA · {admins} Adm · {soporteAvanzado} Técnicos) · {globalStats.totalCasos.toLocaleString("es-CR")} casos
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <Link
            href="/admin/horario"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-background hover:bg-muted text-xs font-bold text-foreground transition-colors"
          >
            <Users className="h-3.5 w-3.5 text-brand-600 dark:text-brand-400" />
            Control de Horario
          </Link>
          <Link
            href="/admin/estadisticas/atencion"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white text-xs font-bold shadow-xs transition-colors"
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Estadísticas
            <ArrowUpRight className="h-3.5 w-3.5 opacity-80" />
          </Link>
        </div>
      </header>

      {/* ── ASISTENTE VIRTUAL EN LÍNEA SLIM ─────────────────────────────── */}
      {sekaAgent && (
        <section className="rounded-xl border border-border/60 bg-card px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-xs">
          <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
            <div className="relative h-8 w-8 rounded-lg bg-violet-600 text-white grid place-items-center shrink-0">
              <Brain className="h-4 w-4" />
              <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-card" />
            </div>
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <span className="text-xs font-black text-foreground">Asistente Virtual</span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-500/12 text-violet-700 dark:text-violet-300 border border-violet-500/20">
                Sistema
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-500/12 px-2 py-0.5 rounded-full">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" /> En línea
              </span>
              <span className="text-[11px] text-muted-foreground hidden md:inline">
                {sekaAgent.email}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap ml-auto">
            <div className="hidden sm:flex items-center gap-1">
              {["Gemini 3.1 Flash-Lite", "Vision", "RAG Manuales", "Web"].map((tag) => (
                <span
                  key={tag}
                  className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-muted/70 text-muted-foreground"
                >
                  {tag}
                </span>
              ))}
            </div>
            <Link
              href="/admin/agente-ia"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-violet-500/30 bg-violet-500/10 hover:bg-violet-500/15 text-violet-700 dark:text-violet-300 text-xs font-bold transition-colors shrink-0"
            >
              <Zap className="h-3 w-3" />
              Gestionar IA
              <ArrowUpRight className="h-3 w-3 opacity-70" />
            </Link>
          </div>
        </section>
      )}

      {/* ── PERFORMANCE, PERMISOS Y ROLES ────────────────────────────────── */}
      <TeamPerformance
        agents={agentsWithPerformance}
        isSuperadmin={isSuperadmin}
        canAddAgent={canAddAgent}
        globalStats={globalStats}
        rolesSummary={{ superadmins, admins, soporteAvanzado }}
      />
    </div>
  );
}
