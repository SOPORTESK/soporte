import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Users, Package, BookOpen, MessageCircle,
  TrendingUp, Bot, Settings, ChevronRight,
  ShieldAlert, BarChart3, Shield
} from "lucide-react";
import { CloseStaleCases } from "@/components/admin/close-stale-cases";
import { LiveDashboardStats } from "@/components/admin/live-dashboard-stats";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import { LogoutButton } from "@/components/logout-button";
import { isSystemOrBotAgent } from "@/lib/agent-cache";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const supabase = createClient();
  const { user, timedOut } = await getUserWithTimeout(supabase);
  if (!user) {
    if (timedOut) {
      return (
        <div className="min-h-dvh grid place-items-center p-6 px-safe">
          <div className="max-w-md text-center space-y-4">
            <h1 className="text-2xl font-bold">Reconectando...</h1>
            <p className="text-muted-foreground">
              No se pudo conectar con el servidor. Reintentando autom&aacute;ticamente.
            </p>
            <script dangerouslySetInnerHTML={{ __html: `
              setTimeout(function() { window.location.reload(); }, 5000);
            `}} />
            <LogoutButton />
          </div>
        </div>
      );
    }
    redirect("/login");
  }

  const agentRes = await queryWithFallback(
    `agent_config_${user.email!}`,
    async () => {
      const { data, error } = await supabase
        .from("sek_agent_config")
        .select("rol, nombre")
        .ilike("email", user.email!)
        .maybeSingle();
      return { data, error };
    },
    { rol: "admin", nombre: "Admin" },
    60000
  );
  const currentAgent = agentRes.data;

  const isAdmin = ["admin", "superadmin"].includes(currentAgent?.rol);
  if (currentAgent?.rol === "tecnico") redirect("/admin/equipo");
  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4 p-8 text-center">
        <div className="h-14 w-14 rounded-2xl bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 grid place-items-center">
          <ShieldAlert className="h-7 w-7" />
        </div>
        <h1 className="text-2xl font-bold">Acceso restringido</h1>
        <p className="text-muted-foreground max-w-sm">
          Este panel es exclusivo para <strong>administradores</strong> del sistema.
        </p>
        <Link href="/inbox" className="mt-2 px-4 py-2 rounded-xl bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 transition-colors">
          Ir al inbox
        </Link>
      </div>
    );
  }
  const isSuperadmin = currentAgent?.rol === "superadmin";

  // ── Queries paralelas con cache de alta velocidad (30s) ────────────────────
  const [dashboardSummaryRes, allCasosResult] = await Promise.all([
    queryWithFallback(
      "admin_dashboard_summary",
      async () => {
        const [
          agentesRes,
          casosRes,
          resueltosRes,
          abiertosRes,
          escaladosRes,
          iaRes,
          canalesRes,
          docChunksRes,
          inventarioRes,
          recientesRes,
          allAgentesRes,
          agentConfigRes,
        ] = await Promise.all([
          supabase.from("sek_agent_config").select("*", { count: "exact", head: true }),
          supabase.from("sek_cases").select("*", { count: "exact", head: true }).neq("canal", "simulator").neq("es_test", true),
          supabase.from("sek_cases").select("*", { count: "exact", head: true }).or("estado.in.(resuelto,cerrado),closed_at.not.is.null").neq("canal", "simulator").neq("es_test", true),
          supabase.from("sek_cases").select("*", { count: "exact", head: true }).in("estado", ["ia_atendiendo", "abierto", "escalado", "pendiente"]).neq("canal", "simulator").neq("es_test", true),
          supabase.from("sek_cases").select("*", { count: "exact", head: true }).eq("estado", "escalado").neq("canal", "simulator").neq("es_test", true),
          supabase.from("sek_cases").select("*", { count: "exact", head: true }).eq("estado", "ia_atendiendo").neq("canal", "simulator").neq("es_test", true),
          supabase.from("sek_channels").select("*", { count: "exact", head: true }),
          supabase.from("sek_doc_chunks").select("doc_id, doc_name"),
          supabase.from("sek_inventario").select("*", { count: "exact", head: true }),
          supabase.from("sek_cases").select("id, title, estado, canal, created_at, assigned_to").neq("canal", "simulator").neq("es_test", true).order("created_at", { ascending: false }).limit(6),
          supabase.from("sek_agent_config").select("email, nombre, apellido, rol").neq("email", "system_prompt@sekunet.com"),
          supabase.from("sek_agent_config").select("system_prompt, ia_activa, modo_no_atendido").eq("email", "system_prompt@sekunet.com").maybeSingle(),
        ]);

        const summaryError =
          agentesRes.error ||
          casosRes.error ||
          resueltosRes.error ||
          abiertosRes.error ||
          escaladosRes.error ||
          iaRes.error ||
          canalesRes.error ||
          docChunksRes.error ||
          inventarioRes.error ||
          recientesRes.error ||
          allAgentesRes.error;
        if (summaryError) {
          return { data: null, error: summaryError };
        }

        const humanAgentsList = (allAgentesRes.data || []).filter(
          (a: any) => !isSystemOrBotAgent(a)
        );

        return {
          data: {
            totalAgentes: humanAgentsList.length,
            totalCasos: casosRes.count,
            countResueltos: resueltosRes.count,
            casosAbiertos: abiertosRes.count,
            casosEscalados: escaladosRes.count,
            casosIa: iaRes.count,
            totalCanales: canalesRes.count,
            docChunks: docChunksRes.data,
            totalInventario: inventarioRes.count,
            casosRecientes: recientesRes.data,
            agentes: humanAgentsList,
            agentConfig: agentConfigRes.data,
          },
          error: null,
        };
      },
      {
        totalAgentes: 0,
        totalCasos: 0,
        countResueltos: 0,
        casosAbiertos: 0,
        casosEscalados: 0,
        casosIa: 0,
        totalCanales: 0,
        docChunks: [],
        totalInventario: 0,
        casosRecientes: [],
        agentes: [],
        agentConfig: null,
      },
      30000 // 30s TTL
    ),
    queryWithFallback(
      "admin_all_casos_kpi",
      async () => {
        const loaded: any[] = [];
        let pageOffset = 0;
        const PAGE_SIZE = 1000;
        let fetchError: any = null;
        while (true) {
          const { data, error } = await supabase
            .from("sek_cases")
            .select("id, estado, created_at, updated_at, closed_at, cliente, assigned_to, accepted_at, escalado_at")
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
      30000 // 30 segundos de cache: instantáneo para cambios de pestaña
    )
  ]);

  const {
    totalAgentes,
    totalCasos,
    countResueltos,
    casosAbiertos,
    casosEscalados,
    casosIa,
    totalCanales,
    docChunks,
    totalInventario,
    casosRecientes,
    agentes,
    agentConfig,
  } = dashboardSummaryRes.data;

  const allCasos = allCasosResult.data ?? [];

  // Manuales unicos: contar por doc_id distinto (no por cantidad de chunks)
  const manualesUnicos = new Set(docChunks?.map((d: any) => d.doc_id).filter(Boolean)).size;

  // ── Calcular KPIs ──────────────────────────────────────────────────────────
  const totalCasosN = totalCasos ?? 0;
  const totalResueltos = countResueltos ?? (allCasos.filter(c => c.estado === "resuelto" || c.estado === "cerrado" || (c as any).closed_at).length ?? 0);
  const tasaResolucion = totalCasosN > 0 ? Math.round((totalResueltos / totalCasosN) * 100) : 100;

  // Tiempo de resolución global: created_at → closed_at
  const tiempos: number[] = [];
  allCasos.forEach((c: any) => {
    const closedAt = c.closed_at || c.updated_at;
    if ((c.estado === "resuelto" || c.estado === "cerrado") && c.created_at && closedAt) {
      const diff = Math.round((new Date(closedAt).getTime() - new Date(c.created_at).getTime()) / 60000);
      if (diff >= 0 && diff < 10080) tiempos.push(diff);
    }
  });
  const avgResolucion = tiempos.length > 0 ? Math.round(tiempos.reduce((a, b) => a + b, 0) / tiempos.length) : 0;

  // Handle time por tipo de agente
  // IA: desde created_at hasta escalado_at o closed_at
  // Humano: desde accepted_at (o fallback a 1er mensaje/created_at) hasta closed_at
  const handleTimes: Record<string, { ia: number[]; humano: number[] }> = {};
  agentes?.forEach(a => { handleTimes[a.email] = { ia: [], humano: [] }; });
  // También incluir system_prompt para IA
  handleTimes["system_prompt@sekunet.com"] = { ia: [], humano: [] };
  allCasos.forEach((c: any) => {
    const email = c.assigned_to;
    if (!email || !handleTimes[email]) return;
    if (email === "system_prompt@sekunet.com") {
      // IA: created_at → escalado_at o closed_at
      const end = c.escalado_at || c.closed_at;
      if (c.created_at && end) {
        const diff = Math.round((new Date(end).getTime() - new Date(c.created_at).getTime()) / 60000);
        if (diff >= 0 && diff < 10080) handleTimes[email].ia.push(diff);
      }
    } else {
      // Humano: accepted_at → closed_at (con fallback consistente con /admin/equipo)
      if (c.estado === "resuelto" || c.estado === "cerrado") {
        const startTimestamp = c.accepted_at || c.created_at;
        const start = new Date(startTimestamp);
        const endTimestamp = c.closed_at || c.updated_at;
        if (endTimestamp) {
          const end = new Date(endTimestamp);
          if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
            const diff = Math.round((end.getTime() - start.getTime()) / 60000);
            if (diff >= 0 && diff < 10080) handleTimes[email].humano.push(diff);
          }
        }
      }
    }
  });

  // Calificaciones del CLIENTE: calificacion_cliente que el cliente envía desde el widget al cerrar el chat.
  const cals = (allCasos ?? []).flatMap(c => {
    const cl = typeof c.cliente === "object" && c.cliente ? c.cliente as any : null;
    const vals: number[] = [];
    if (cl?.calificacion_cliente && !isNaN(Number(cl.calificacion_cliente))) vals.push(Number(cl.calificacion_cliente));
    return vals;
  });
  const MIN_CALIFICACIONES = 20;
  const avgSat = cals.length >= MIN_CALIFICACIONES ? (cals.reduce((a, b) => a + b, 0) / cals.length).toFixed(1) : null;

  // Actividad últimos 7 días
  const hace7 = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const casosUltSemana = allCasos?.filter(c => c.created_at > hace7).length ?? 0;

  // Mapa de agentes
  const agenteMap: Record<string, string> = {};
  agentes?.forEach(a => { agenteMap[a.email] = `${a.nombre || ""} ${a.apellido || ""}`.trim() || a.email; });

  const promptLen = agentConfig?.system_prompt?.length ?? 0;
  const iaActiva = agentConfig?.ia_activa ?? true;
  const modoNoAtendido = agentConfig?.modo_no_atendido ?? false;

  const now = new Date().toLocaleString("es-CR", { timeZone: "America/Costa_Rica", dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="p-4 md:p-5 xl:p-6 max-w-[1440px] mx-auto space-y-4">

      {/* ── HEADER EJECUTIVO COMPACTO ──────────────────────────────────────── */}
      <header className="rounded-2xl border border-border/60 bg-card px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-brand-500/12 border border-brand-500/25 text-brand-600 dark:text-brand-400 grid place-items-center shrink-0">
            <Shield className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-black tracking-tight text-foreground">Centro de Operaciones</h1>
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-600 dark:text-brand-400 border border-brand-500/20">
                {isSuperadmin ? "Superadmin" : "Admin"}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground truncate mt-0.5">{now} · Sekunet Soporte</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <Link href="/admin/equipo"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-background hover:bg-muted text-xs font-bold text-foreground transition-colors">
            <Users className="h-3.5 w-3.5 text-brand-600 dark:text-brand-400" /> Equipo
          </Link>
          <Link href="/admin/estadisticas/atencion"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-brand-600 text-white text-xs font-bold hover:bg-brand-500 transition-colors shadow-xs">
            <BarChart3 className="h-3.5 w-3.5" /> Reporte completo
          </Link>
        </div>
      </header>

      <LiveDashboardStats initial={{
        casosAbiertos: casosAbiertos ?? 0,
        casosEscalados: casosEscalados ?? 0,
        casosIa: casosIa ?? 0,
        totalCasos: totalCasosN,
        casosRecientes: (casosRecientes as any[]) ?? [],
        totalResueltos,
        tasaResolucion,
        avgResolucion,
        avgHandleTimes: handleTimes,
        avgSat: avgSat as string | null,
        calsCount: cals.length,
        casosUltSemana,
        totalAgentes: totalAgentes ?? 0,
        totalInventario: totalInventario ?? 0,
        totalDocs: manualesUnicos,
        totalCanales: totalCanales ?? 0,
        promptLen,
        iaActiva,
        modoNoAtendido,
        agentes: agentes ?? [],
        allCasos: allCasos ?? [],
      }} />

      {/* ── ACCESOS RÁPIDOS ─────────────────────────────────────────────────── */}
      <section className="rounded-2xl border border-border/60 bg-card p-4 space-y-3 shadow-xs">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Accesos rápidos</h2>
          <CloseStaleCases hoursThreshold={0.5} />
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { title: "Equipo", desc: "Agentes y permisos", href: "/admin/equipo", icon: Users, color: "text-brand-600 dark:text-brand-400", bg: "bg-brand-500/10" },
            { title: "Inventario", desc: "Equipos y marcas", href: "/admin/inventario", icon: Package, color: "text-teal-600 dark:text-teal-400", bg: "bg-teal-500/10" },
            { title: "Manuales", desc: "Base RAG del agente IA", href: "/admin/manuales", icon: BookOpen, color: "text-sky-600 dark:text-sky-400", bg: "bg-sky-500/10" },
            { title: "Canales", desc: "WhatsApp, Messenger", href: "/admin/canales", icon: MessageCircle, color: "text-rose-600 dark:text-rose-400", bg: "bg-rose-500/10" },
            { title: "Estadísticas", desc: "Analítica detallada", href: "/admin/estadisticas", icon: TrendingUp, color: "text-emerald-600 dark:text-emerald-400", bg: "bg-emerald-500/10" },
            { title: "Agente IA", desc: "Entrenamiento del bot", href: "/admin/agente-ia", icon: Bot, color: "text-violet-600 dark:text-violet-400", bg: "bg-violet-500/10" },
            { title: "Configuración", desc: "Ajustes del sistema", href: "/admin/settings", icon: Settings, color: "text-zinc-600 dark:text-zinc-400", bg: "bg-zinc-500/10" },
          ].map(q => (
            <Link key={q.title} href={q.href}
              className="group flex items-center gap-2.5 rounded-xl border border-border/60 bg-background/70 p-3 hover:border-brand-500/40 hover:bg-muted/40 transition-all">
              <div className={`h-8 w-8 rounded-lg ${q.bg} ${q.color} grid place-items-center shrink-0`}>
                <q.icon className="h-4 w-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-bold text-xs text-foreground">{q.title}</p>
                <p className="text-[11px] text-muted-foreground truncate">{q.desc}</p>
              </div>
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/40 group-hover:text-foreground transition-colors" />
            </Link>
          ))}
        </div>
      </section>

    </div>
  );
}
