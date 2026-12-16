import { createClient } from "@/lib/supabase/server";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import {
  Bot, Brain, FileText, Clock, AlertCircle, Zap, Globe, Eye, Package,
  ArrowUpRight, CheckCircle2, Activity, Sparkles, TrendingUp,
} from "lucide-react";
import nextDynamic from "next/dynamic";
import { AiConfigPanel } from "@/components/admin/ai-config-panel";
import { UnattendedModeToggle } from "@/components/admin/unattended-mode-toggle";
import { AgenteIaTabsShell } from "@/components/admin/agente-ia-tabs-shell";

const MetaAgentChat = nextDynamic(
  () => import("@/components/admin/meta-agent-chat").then(m => m.MetaAgentChat),
  { ssr: false }
);

export const dynamic = "force-dynamic";

export default async function AdminAgenteIAPage() {
  const supabase = createClient();

  const { user } = await getUserWithTimeout(supabase);
  const email = user?.email || "";
  const hoy = new Date();
  const inicioHoy = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()).toISOString();

  const [currentAgentRes, agentConfigRes, activeCasesRes, casosHoyRes] = await Promise.all([
    queryWithFallback(
      `agent_config_${email}`,
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("rol")
          .ilike("email", email)
          .maybeSingle();
        return { data, error };
      },
      { rol: "superadmin" },
      60000
    ),
    queryWithFallback(
      "system_prompt_agent_config",
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("system_prompt, nombre, apellido, ia_activa, modo_no_atendido")
          .eq("email", "system_prompt@sekunet.com")
          .maybeSingle();
        return { data, error };
      },
      null,
      30000
    ),
    queryWithFallback(
      "agente_ia_active_cases",
      async () => {
        const { data, error } = await supabase
          .from("sek_cases")
          .select("estado")
          .in("estado", ["ia_atendiendo", "escalado"]);
        return { data: data || [], error };
      },
      [],
      15000
    ),
    queryWithFallback(
      `agente_ia_casos_hoy_${inicioHoy.slice(0, 10)}`,
      async () => {
        const { data, error } = await supabase
          .from("sek_cases")
          .select("id, estado, escalado_at, closed_at, assigned_to")
          .gte("created_at", inicioHoy)
          .neq("canal", "simulator")
          .neq("es_test", true);
        return { data: data || [], error };
      },
      [],
      15000
    ),
  ]);

  const currentAgent = currentAgentRes.data;
  const isSuperadmin = currentAgent?.rol === "superadmin";
  const agentConfig = agentConfigRes.data;

  const iaActiva = agentConfig?.ia_activa ?? true;
  const modoNoAtendido = agentConfig?.modo_no_atendido ?? false;
  const promptLen = agentConfig?.system_prompt?.length ?? 0;

  const cases = activeCasesRes.data || [];
  const iaAtendiendo = cases.filter(c => c.estado === "ia_atendiendo").length || 0;
  const escalados = cases.filter(c => c.estado === "escalado").length || 0;

  const casosHoy = casosHoyRes.data || [];

  const casosHoyTotal = casosHoy?.length || 0;
  const casosHoyIa = casosHoy?.filter(c => c.assigned_to === "system_prompt@sekunet.com" || c.assigned_to === "whatsapp_agent@sekunet.com").length || 0;
  const casosHoyEscalados = casosHoy?.filter(c => c.estado === "escalado" || c.escalado_at).length || 0;
  const casosHoyResueltos = casosHoy?.filter(c => c.estado === "cerrado" || c.estado === "resuelto" || c.closed_at).length || 0;
  const tasaEscalacion = casosHoyTotal > 0 ? Math.floor((casosHoyEscalados / casosHoyTotal) * 100) : 0;

  const estado = modoNoAtendido
    ? { label: "Modo No Atendido", cls: "bg-amber-500/10 border-amber-500/20 text-amber-600", dot: "bg-amber-500", pulse: false }
    : iaActiva
      ? { label: "Sistema Operativo", cls: "bg-emerald-500/10 border-emerald-500/20 text-emerald-500", dot: "bg-emerald-500", pulse: true }
      : { label: "IA Pausada", cls: "bg-rose-500/10 border-rose-500/20 text-rose-500", dot: "bg-rose-500", pulse: false };

  const kpis = [
    { label: "Activos IA", value: iaAtendiendo, sub: "Atendiendo ahora", icon: Brain, color: "violet", subIcon: Activity },
    { label: "Escalados", value: escalados, sub: "Esperando agente", icon: AlertCircle, color: "amber", subIcon: AlertCircle },
    { label: "Casos hoy", value: casosHoyTotal, sub: `${casosHoyIa} por IA`, icon: TrendingUp, color: "brand", subIcon: TrendingUp },
    { label: "Resueltos hoy", value: casosHoyResueltos, sub: `${tasaEscalacion}% escalación`, icon: CheckCircle2, color: "emerald", subIcon: CheckCircle2 },
  ];

  const kpiColor: Record<string, { border: string; bg: string; text: string; grad: string }> = {
    violet:  { border: "hover:border-violet-500/40",  bg: "bg-violet-500/10 border-violet-500/20 text-violet-500",   text: "text-violet-500",  grad: "from-violet-500/5" },
    amber:   { border: "hover:border-amber-500/40",   bg: "bg-amber-500/10 border-amber-500/20 text-amber-500",      text: "text-amber-500",   grad: "from-amber-500/5" },
    brand:   { border: "hover:border-brand-500/40",   bg: "bg-brand-500/10 border-brand-500/20 text-brand-500",      text: "text-brand-500",   grad: "from-brand-500/5" },
    emerald: { border: "hover:border-emerald-500/40", bg: "bg-emerald-500/10 border-emerald-500/20 text-emerald-500", text: "text-emerald-500", grad: "from-emerald-500/5" },
  };

  const capabilities = [
    { icon: FileText, title: "RAG sobre Manuales", desc: "Búsqueda semántica con embeddings", color: "violet" },
    { icon: Globe, title: "Búsqueda Web", desc: "Google Search Grounding en tiempo real", color: "blue" },
    { icon: Eye, title: "Visión de Archivos", desc: "Analiza imágenes, video y documentos", color: "cyan" },
    { icon: Package, title: "Inventario Inteligente", desc: "Búsqueda fuzzy en cartera Sekunet", color: "emerald" },
    { icon: ArrowUpRight, title: "Escalación N2", desc: "Detección automática y etiquetado", color: "amber" },
    { icon: Clock, title: "Horario de Atención", desc: "Costa Rica · L-V 7:30–17:00", color: "rose" },
    { icon: Sparkles, title: "Aprendizaje Continuo", desc: "Resume y guarda en RAG cada caso al cerrar", color: "indigo" },
    { icon: Brain, title: "Prompt del Sistema", desc: `${promptLen.toLocaleString()} caracteres activos`, color: "violet" },
  ];

  const edgeFunctions = [
    { name: "ia-agent", desc: "Procesa mensajes · RAG · escalación" },
    { name: "seka-whatsapp", desc: "Recibe y responde WhatsApp" },
    { name: "seka-widget", desc: "Atiende el widget web" },
    { name: "auto-close", desc: "Cierra casos por inactividad" },
    { name: "learn-case", desc: "Aprendizaje obligatorio al cerrar" },
    { name: "send-transcript", desc: "Transcripción por email al cerrar" },
  ];

  const colorMap: Record<string, string> = {
    violet: "bg-violet-500/10 text-violet-500 border-violet-500/20",
    blue:   "bg-blue-500/10 text-blue-500 border-blue-500/20",
    cyan:   "bg-cyan-500/10 text-cyan-500 border-cyan-500/20",
    emerald:"bg-emerald-500/10 text-emerald-500 border-emerald-500/20",
    amber:  "bg-amber-500/10 text-amber-500 border-amber-500/20",
    rose:   "bg-rose-500/10 text-rose-500 border-rose-500/20",
    indigo: "bg-indigo-500/10 text-indigo-500 border-indigo-500/20",
  };

  const modelsSection = (
    <>
      <UnattendedModeToggle initialValue={modoNoAtendido} />
      <AiConfigPanel />
    </>
  );

  const trainingSection = (
    <MetaAgentChat
      isSuperadmin={isSuperadmin}
      initialPrompt={agentConfig?.system_prompt || `Usted es el Asistente Virtual, agente de soporte técnico especializado de Sekunet.
Atienda al cliente de forma profesional, breve y sin emojis.
Trate siempre de usted. No invente información técnica.

TAGS DEL SISTEMA:
- [BUSCAR_INVENTARIO: marca modelo]
- [BUSCAR_WEB: consulta]

FLUJO:
1. Pida marca y modelo
2. Use [BUSCAR_INVENTARIO: marca modelo] exactamente
3. Si se encuentra: continúe con diagnóstico
4. Si NO se encuentra: "Lamentablemente [marca/modelo] no se encuentra entre los equipos a los que brindamos soporte técnico."
5. Cierre con: "Que tenga un excelente día."`}
    />
  );

  const capabilitiesSection = (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5 shadow-xs">
        <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3.5 flex items-center gap-2">
          <Brain className="h-3.5 w-3.5" /> Capacidades del Asistente
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {capabilities.map((cap, i) => (
            <div key={i} className={`flex items-start gap-2.5 p-3 rounded-xl border ${colorMap[cap.color]}`}>
              <cap.icon className="h-4 w-4 mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-bold leading-tight">{cap.title}</p>
                <p className="text-[11px] opacity-80 mt-0.5 leading-tight">{cap.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5 shadow-xs">
        <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground mb-3.5 flex items-center gap-2">
          <Zap className="h-3.5 w-3.5" /> Edge Functions
        </h2>
        <div className="space-y-2">
          {edgeFunctions.map((fn, i) => (
            <div key={i} className="flex items-center justify-between p-3 rounded-xl bg-muted/30 border border-border/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-7 w-7 rounded-lg bg-emerald-500/10 border border-emerald-500/20 grid place-items-center shrink-0">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold font-mono truncate">{fn.name}</p>
                  <p className="text-[11px] text-muted-foreground truncate">{fn.desc}</p>
                </div>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 shrink-0">
                Activa
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );

  return (
    <div className="max-w-[1440px] mx-auto p-4 md:p-5 xl:p-6 space-y-4">

      {/* ── HEADER EJECUTIVO COMPACTO ──────────────────────────────────────── */}
      <header className="rounded-2xl border border-border/60 bg-card px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 text-white grid place-items-center shadow-sm shadow-violet-500/20 shrink-0">
            <Bot className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-black tracking-tight text-foreground">Asistente Virtual IA</h1>
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-violet-500/12 text-violet-600 dark:text-violet-400 border border-violet-500/25">
                RAG &amp; Visión
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground truncate mt-0.5">
              Proveedores, modelos activos, entrenamiento del prompt y funciones en la nube.
            </p>
          </div>
        </div>
        <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-bold shrink-0 self-start sm:self-center ${estado.cls}`}>
          <span className={`h-2 w-2 rounded-full ${estado.dot} ${estado.pulse ? "animate-pulse" : ""}`} />
          {estado.label}
        </div>
      </header>

      {/* ── KPIs COMPACTOS ──────────────────────────────────────────────────── */}
      <section className="grid gap-2.5 grid-cols-2 lg:grid-cols-4">
        {kpis.map(k => {
          const c = kpiColor[k.color];
          return (
            <div key={k.label}
              className={`rounded-xl border border-border/60 bg-card px-3.5 py-3 flex items-center justify-between gap-2 shadow-xs ${c.border} transition-colors`}>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{k.label}</p>
                <p className="text-xl font-black mt-0.5 tabular-nums">{k.value}</p>
                <p className="text-[11px] text-muted-foreground truncate flex items-center gap-1 mt-0.5">
                  <k.subIcon className={`h-3 w-3 shrink-0 ${c.text}`} /> {k.sub}
                </p>
              </div>
              <div className={`h-8 w-8 rounded-lg border grid place-items-center shrink-0 ${c.bg}`}>
                <k.icon className="h-4 w-4" />
              </div>
            </div>
          );
        })}
      </section>

      {/* ── PESTAÑAS MODULARES ──────────────────────────────────────────────── */}
      <AgenteIaTabsShell
        modelsSlot={modelsSection}
        trainingSlot={trainingSection}
        capabilitiesSlot={capabilitiesSection}
      />
    </div>
  );
}
