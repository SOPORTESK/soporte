import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  UserCheck,
  Activity,
  Clock,
  Star,
  CheckCircle,
  MessageSquare,
  Mail,
  Phone,
  Calendar,
  Lock,
  ArrowUpRight,
} from "lucide-react";
import { AgentCasesHistory } from "@/components/admin/agent-cases-history";
import { AgentWorkManagement } from "@/components/admin/agent-work-management";
import { AgentProfileTabs } from "@/components/admin/agent-profile-tabs";
import { AgentActivityPerformancePanel } from "@/components/admin/agent-activity-performance-panel";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";

export const dynamic = "force-dynamic";

export default async function AgentProfilePage({
  searchParams,
}: {
  searchParams: { email?: string; tab?: "rendimiento" | "historial" | "gestion" };
}) {
  const supabase = createClient();

  const { user } = await getUserWithTimeout(supabase);
  const targetEmail = searchParams.email;
  if (!targetEmail) redirect("/admin/equipo");

  const [currentAgentRes, agentRes, casosRes] = await Promise.all([
    queryWithFallback(
      `agent_config_${user?.email || ""}`,
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("rol")
          .ilike("email", user?.email || "")
          .maybeSingle();
        return { data, error };
      },
      { rol: "admin" },
      60000
    ),
    queryWithFallback(
      `agent_full_${targetEmail}`,
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("*")
          .ilike("email", targetEmail)
          .maybeSingle();
        return { data, error };
      },
      null,
      60000
    ),
    queryWithFallback(
      `agent_casos_${targetEmail}`,
      async () => {
        const { data, error } = await supabase
          .from("sek_cases")
          .select("id, estado, calificacion, created_at, updated_at, closed_at, accepted_at, escalado_at, title, canal, cat, last_message_at, cliente, customer_phone")
          .ilike("assigned_to", targetEmail)
          .neq("canal", "simulator")
          .neq("es_test", true)
          .order("created_at", { ascending: false })
          .limit(1000);
        return { data: data || [], error };
      },
      [],
      60000
    ),
  ]);

  const currentAgent = currentAgentRes.data;
  const isAdmin = ["admin", "superadmin"].includes(currentAgent?.rol);
  if (!isAdmin) redirect("/admin/equipo");

  const agent = agentRes.data;
  if (!agent) redirect("/admin/equipo");

  const casos = casosRes.data || [];

  const resueltos = (casos || []).filter(
    (c) => c.estado === "resuelto" || c.estado === "cerrado" || (c as any).closed_at
  );
  const abiertos = (casos || []).filter(
    (c) => c.estado === "abierto" || c.estado === "asignado" || c.estado === "pendiente"
  );
  const cals = (casos || []).filter((c) => c.calificacion).map((c) => c.calificacion as number);
  const isSystemIa = targetEmail.toLowerCase() === "system_prompt@sekunet.com";
  const tiempos = resueltos
    .map((c: any) => {
      const startTs = isSystemIa ? c.created_at : (c.accepted_at || c.created_at);
      const endTs = isSystemIa ? (c.escalado_at || c.closed_at) : c.closed_at;
      if (!startTs || !endTs) return null;
      const diff = Math.round((new Date(endTs).getTime() - new Date(startTs).getTime()) / 60000);
      return diff >= 0 && diff < 10080 ? diff : null;
    })
    .filter((t): t is number => t !== null);

  const avgCal = cals.length > 0 ? (cals.reduce((a, b) => a + b, 0) / cals.length).toFixed(1) : null;
  const avgSLA = tiempos.length > 0 ? Math.round(tiempos.reduce((a, b) => a + b, 0) / tiempos.length) : 0;
  const tasa = (casos || []).length > 0 ? Math.floor((resueltos.length / (casos || []).length) * 100) : 0;

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const casosHoy = (casos || []).filter((c) => c.created_at >= todayStart).length;

  const fullName = [agent.nombre, agent.apellido].filter(Boolean).join(" ") || agent.email;
  const initials = fullName
    .split(" ")
    .map((n: string) => n[0])
    .join("")
    .substring(0, 2)
    .toUpperCase();

  const rolConfig: Record<
    string,
    { label: string; color: string; bg: string; border: string; icon: React.ElementType }
  > = {
    superadmin: {
      label: "Superadmin",
      color: "text-rose-500",
      bg: "bg-rose-500/10",
      border: "border-rose-500/30",
      icon: Lock,
    },
    admin: {
      label: "Admin",
      color: "text-amber-500",
      bg: "bg-amber-500/10",
      border: "border-amber-500/30",
      icon: UserCheck,
    },
    tecnico: {
      label: "Soporte Avanzado",
      color: "text-emerald-500",
      bg: "bg-emerald-500/10",
      border: "border-emerald-500/30",
      icon: Activity,
    },
  };
  const rol = rolConfig[agent.rol] || rolConfig["tecnico"];
  const RolIcon = rol.icon;

  const formatSLA = (m: number) => {
    if (m === 0) return "—";
    if (m < 60) return `${m} min`;
    return `${Math.floor(m / 60)}h ${m % 60 > 0 ? `${m % 60}m` : ""}`.trim();
  };

  return (
    <div className="max-w-7xl mx-auto w-full p-4 sm:p-6 space-y-5">
      {/* Barra superior compacta */}
      <header className="flex items-center justify-between gap-3 flex-wrap">
        <Link
          href="/admin/equipo"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Volver a Equipo
        </Link>
        <Link
          href={`/admin/horario?tab=asistencia&agent=${encodeURIComponent(targetEmail)}`}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-xs font-bold text-foreground transition-colors"
        >
          <Clock className="h-3.5 w-3.5 text-brand-500" />
          Control de Horario
          <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
        </Link>
      </header>

      {/* Cabecera Ejecutiva Compacta */}
      <section className="rounded-2xl border border-border bg-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white grid place-items-center text-lg font-black shrink-0 shadow-sm">
            {initials}
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-black tracking-tight text-foreground truncate">
                {fullName}
              </h1>
              <span
                className={`inline-flex items-center gap-1 ${rol.bg} ${rol.color} border ${rol.border} text-[10px] font-black uppercase px-2 py-0.5 rounded-md`}
              >
                <RolIcon className="h-3 w-3" />
                {rol.label}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Mail className="h-3 w-3" />
                {agent.email}
              </span>
              {agent.telefono && (
                <span className="inline-flex items-center gap-1">
                  <Phone className="h-3 w-3" />
                  {agent.telefono}
                </span>
              )}
              {agent.created_at && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3 w-3" />
                  Desde{" "}
                  {new Date(agent.created_at).toLocaleDateString("es-CR", {
                    year: "numeric",
                    month: "short",
                  })}
                </span>
              )}
              {agent.last_login && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  Último acceso:{" "}
                  {new Date(agent.last_login).toLocaleDateString("es-CR", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Tabs Compactas: Rendimiento (incluye Actividad/Descansos/Filtros) | Historial | Gestión */}
      <AgentProfileTabs
        defaultTab={searchParams.tab || "rendimiento"}
        casosCount={(casos || []).length}
        rendimientoContent={
          <>
            {/* 4 KPIs de Atención compactos */}
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  label: "Casos Totales",
                  value: (casos || []).length.toString(),
                  icon: MessageSquare,
                  color: "text-brand-500",
                  bg: "bg-brand-500/10",
                  sub: `${abiertos.length} activos ahora`,
                },
                {
                  label: "Resueltos",
                  value: resueltos.length.toString(),
                  icon: CheckCircle,
                  color: "text-emerald-500",
                  bg: "bg-emerald-500/10",
                  sub: `${tasa}% tasa de resolución`,
                },
                {
                  label: "SLA Promedio",
                  value: formatSLA(avgSLA),
                  icon: Clock,
                  color: "text-sky-500",
                  bg: "bg-sky-500/10",
                  sub: "Solo casos asignados",
                },
                {
                  label: "Satisfacción",
                  value: avgCal ? `${avgCal}/5` : "—",
                  icon: Star,
                  color: "text-amber-500 dark:text-amber-400",
                  bg: "bg-amber-400/10",
                  sub: `${cals.length} calificaciones`,
                },
              ].map((k) => (
                <div
                  key={k.label}
                  className="rounded-xl border border-border bg-card p-4 flex items-start justify-between gap-3"
                >
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                      {k.label}
                    </p>
                    <p className={`text-2xl font-black mt-1 tracking-tight tabular-nums ${k.color}`}>
                      {k.value}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">{k.sub}</p>
                  </div>
                  <div
                    className={`h-8 w-8 rounded-lg ${k.bg} ${k.color} grid place-items-center shrink-0`}
                  >
                    <k.icon className="h-4 w-4" />
                  </div>
                </div>
              ))}
            </section>

            {/* Panel integrado de Actividad, Inactividad, Descansos, Pausas Sanitarias y Variaciones de Horario */}
            <AgentActivityPerformancePanel agentEmail={targetEmail} agentName={fullName} />

            {/* Métricas complementarias de casos compactas */}
            <section className="grid gap-3 lg:grid-cols-3">
              <div className="rounded-xl border border-border bg-card p-4 flex items-center gap-4">
                <div className="relative h-20 w-20 shrink-0">
                  <svg className="h-20 w-20 -rotate-90" viewBox="0 0 36 36">
                    <circle
                      cx="18"
                      cy="18"
                      r="15"
                      fill="none"
                      className="stroke-muted/30"
                      strokeWidth="3"
                    />
                    <circle
                      cx="18"
                      cy="18"
                      r="15"
                      fill="none"
                      className={
                        tasa >= 80
                          ? "stroke-emerald-500"
                          : tasa >= 60
                          ? "stroke-amber-500"
                          : "stroke-rose-500"
                      }
                      strokeWidth="3"
                      strokeDasharray={`${tasa * 0.942} 100`}
                      strokeLinecap="round"
                    />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="text-base font-black tabular-nums">{tasa}%</span>
                  </div>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                    Efectividad Global
                  </p>
                  <p className="text-xs font-semibold text-foreground mt-1">
                    {tasa >= 80
                      ? "Rendimiento sobresaliente"
                      : tasa >= 60
                      ? "Rendimiento estable"
                      : "Con margen de mejora"}
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {resueltos.length} resueltos de {(casos || []).length}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card p-4 space-y-2.5">
                <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                  Distribución de Casos
                </p>
                {[
                  {
                    label: "Resueltos / Cerrados",
                    count: resueltos.length,
                    total: (casos || []).length,
                    color: "bg-emerald-500",
                  },
                  {
                    label: "Activos",
                    count: abiertos.length,
                    total: (casos || []).length,
                    color: "bg-brand-500",
                  },
                  {
                    label: "Hoy",
                    count: casosHoy,
                    total: (casos || []).length,
                    color: "bg-violet-500",
                  },
                ].map((row) => (
                  <div key={row.label} className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-muted-foreground font-medium">{row.label}</span>
                      <span className="font-bold tabular-nums">{row.count}</span>
                    </div>
                    <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                      <div
                        className={`h-full ${row.color} rounded-full`}
                        style={{
                          width: row.total > 0 ? `${Math.round((row.count / row.total) * 100)}%` : "0%",
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground mb-2">
                  Calificaciones Recibidas
                </p>
                {cals.length > 0 ? (
                  <div className="flex items-center gap-4">
                    <div>
                      <span className="text-3xl font-black text-amber-500 dark:text-amber-400 tabular-nums">{avgCal}</span>
                      <span className="text-xs text-muted-foreground">/5.0</span>
                    </div>
                    <div className="flex-1 space-y-1">
                      {[5, 4, 3, 2, 1].map((star) => {
                        const count = cals.filter((c) => Math.round(c) === star).length;
                        return (
                          <div key={star} className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold text-amber-400 w-2.5">{star}</span>
                            <div className="flex-1 h-1 bg-muted rounded-full overflow-hidden">
                              <div
                                className="h-full bg-amber-400 rounded-full"
                                style={{
                                  width: cals.length > 0 ? `${(count / cals.length) * 100}%` : "0%",
                                }}
                              />
                            </div>
                            <span className="text-[10px] text-muted-foreground w-4 text-right tabular-nums">
                              {count}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground italic mt-2">Sin calificaciones aún</p>
                )}
              </div>
            </section>
          </>
        }
        historialContent={<AgentCasesHistory cases={(casos as any[]) || []} />}
        gestionContent={<AgentWorkManagement agentEmail={targetEmail} agentName={fullName} />}
      />
    </div>
  );
}
