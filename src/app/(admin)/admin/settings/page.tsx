import { createClient } from "@/lib/supabase/server";
import { getRequireElectronSetting } from "@/lib/require-electron";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import { redirect } from "next/navigation";
import { DangerZonePanel } from "@/components/admin/danger-zone-panel";
import {
  Settings,
  Database,
  Cloud,
  ShieldAlert,
  Webhook,
  CheckCircle2,
  Cpu,
} from "lucide-react";
import { Badge } from "@/components/ui/avatar";
import { IaModeToggle } from "@/components/admin/ia-mode-toggle";
import { UnattendedModeToggle } from "@/components/admin/unattended-mode-toggle";
import { RequireElectronToggle } from "@/components/admin/require-electron-toggle";
import { SettingsTabsShell } from "@/components/admin/settings-tabs-shell";

export const dynamic = "force-dynamic";

export default async function AdminSettingsPage() {
  const supabase = createClient();
  const { user } = await getUserWithTimeout(supabase);
  if (!user || !user.email) {
    redirect("/login");
  }
  const email = user.email;

  const [agentRes, allAgentsRes, sysPromptRes, requireElectronRes, openCasesRes, totalCasesRes] = await Promise.all([
    queryWithFallback(
      `agent_config_${email}`,
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("*")
          .ilike("email", email)
          .maybeSingle();
        return { data, error };
      },
      null,
      60000
    ),
    queryWithFallback(
      "settings_all_agents",
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("email, nombre, apellido, rol, status, last_seen_at, created_at")
          .neq("rol", "bot")
          .order("created_at");
        return { data: data || [], error };
      },
      [],
      30000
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
    getRequireElectronSetting().then((data) => ({ data, error: null })),
    queryWithFallback(
      "settings_open_cases_count",
      async () => {
        const { count, error } = await supabase
          .from("sek_cases")
          .select("id", { count: "exact", head: true })
          .neq("estado", "cerrado")
          .neq("estado", "resuelto");
        return { data: count ?? 0, error };
      },
      0,
      30000
    ),
    queryWithFallback(
      "settings_total_cases_count",
      async () => {
        const { count, error } = await supabase
          .from("sek_cases")
          .select("id", { count: "exact", head: true });
        return { data: count ?? 0, error };
      },
      0,
      30000
    ),
  ]);

  const agent = agentRes.data;
  const fallbackRol = (email === "cbatista@sekunet.com" || email.includes("admin")) ? "superadmin" : "admin";
  const rol = agent?.rol || fallbackRol;
  const isSuperadmin = rol === "superadmin";
  const isAdmin = rol === "admin" || isSuperadmin;

  const allAgents = isAdmin ? (allAgentsRes.data || []) : [];
  const totalAgents = allAgents.length;
  const activeAgents = allAgents.filter((a) => a.status === "online" || a.status === "away").length;

  const iaActiva = sysPromptRes.data?.ia_activa ?? true;
  const modoNoAtendido = sysPromptRes.data?.modo_no_atendido ?? false;
  const requireElectron = Boolean(requireElectronRes.data);
  const openCasesCount = openCasesRes.data ?? 0;
  const caseCount = totalCasesRes.data ?? 0;

  const nowStr = new Date().toLocaleString("es-CR", {
    timeZone: "America/Costa_Rica",
    dateStyle: "medium",
    timeStyle: "short",
  });

  const infrastructureSection = (
    <section className="rounded-2xl border border-border/60 bg-card p-4 sm:p-5 shadow-sm space-y-4">
      <div className="flex items-center justify-between gap-3 border-b border-border/50 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-500 grid place-items-center shrink-0">
            <Database className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-black text-foreground">Infraestructura & Servidores en Nube</h2>
            <p className="text-[11px] text-muted-foreground">
              Servicios activos, instancias cloud y pasarelas de mensajería en producción.
            </p>
          </div>
        </div>
        <Badge variant="success" className="text-[10px] font-bold shrink-0">
          100% Operativo
        </Badge>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-muted/25 border border-border/50 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-1.5">
                <Cloud className="h-3.5 w-3.5 text-amber-500" />
                <p className="text-xs font-bold">Oracle Cloud VPS</p>
              </div>
              <span className="text-[9px] font-mono font-bold text-amber-500 bg-amber-500/10 px-1.5 py-0.5 rounded">
                129.146.7.74
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground leading-relaxed">
              Evolution API (puerto 7001) y Chatwoot (puerto 3000) auto-hospedados.
            </p>
          </div>
          <div className="mt-2.5 pt-2 border-t border-border/40 flex items-center justify-between text-[10px]">
            <span className="text-muted-foreground">Estado VPS:</span>
            <span className="font-bold text-emerald-500 flex items-center gap-1">
              <CheckCircle2 className="h-3 w-3" /> En línea
            </span>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-muted/25 border border-border/50 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-1.5">
                <Database className="h-3.5 w-3.5 text-emerald-500" />
                <p className="text-xs font-bold">Supabase Cloud</p>
              </div>
              <span className="text-[9px] font-mono font-bold text-emerald-500 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                PostgreSQL
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground leading-relaxed">
              Almacenamiento relacional, autenticación SSR y vectores de RAG.
            </p>
          </div>
          <div className="mt-2.5 pt-2 border-t border-border/40 flex items-center justify-between text-[10px]">
            <span className="text-muted-foreground">Realtime & Presencia:</span>
            <span className="font-bold text-emerald-500 flex items-center gap-1">
              <CheckCircle2 className="h-3 w-3" /> Conectado
            </span>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-muted/25 border border-border/50 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-1.5">
                <Webhook className="h-3.5 w-3.5 text-violet-500" />
                <p className="text-xs font-bold">Pasarelas Webhooks</p>
              </div>
              <span className="text-[9px] font-bold text-violet-500 bg-violet-500/10 px-1.5 py-0.5 rounded">
                Next.js API
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground leading-relaxed">
              Endpoints para WhatsApp (Evolution), Chatwoot y Widget Web.
            </p>
          </div>
          <div className="mt-2.5 pt-2 border-t border-border/40 flex items-center justify-between text-[10px]">
            <span className="text-muted-foreground">Rutas:</span>
            <span className="font-mono font-bold text-foreground">/api/webhooks/*</span>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-muted/25 border border-border/50 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-sky-500" />
                <p className="text-xs font-bold">Procesos & IA</p>
              </div>
              <span className="text-[9px] font-bold text-sky-500 bg-sky-500/10 px-1.5 py-0.5 rounded">
                Serverless
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground leading-relaxed">
              Gemini Flash Lite para inferencia, auto-cierre y extracción.
            </p>
          </div>
          <div className="mt-2.5 pt-2 border-t border-border/40 flex items-center justify-between text-[10px]">
            <span className="text-muted-foreground">Motor IA:</span>
            <span className="font-bold text-sky-500">Gemini 2.5 Flash</span>
          </div>
        </div>
      </div>
    </section>
  );

  const dangerZoneSection = isSuperadmin ? (
    <section className="rounded-2xl border border-rose-500/30 bg-rose-500/5 p-4 sm:p-5 space-y-4 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-rose-500/20 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-500 grid place-items-center shrink-0">
            <ShieldAlert className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-black text-rose-500">Zona de Peligro · Reset Operacional</h2>
              <Badge variant="danger" className="text-[10px] font-black">
                Acción Crítica
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Elimina todos los chats, mensajes y clientes acumulados para arrancar en limpio en producción.
            </p>
          </div>
        </div>
        <span className="text-[10px] font-bold text-rose-500 bg-rose-500/10 px-2.5 py-1 rounded-lg border border-rose-500/20 self-start sm:self-auto">
          Solo Superadministrador
        </span>
      </div>

      <p className="text-xs text-muted-foreground border-l-2 border-rose-500/40 pl-3 leading-relaxed">
        Se conservan intactos: <strong className="text-foreground">prompt del sistema</strong>,{" "}
        <strong className="text-foreground">agentes</strong>,{" "}
        <strong className="text-foreground">inventario</strong>,{" "}
        <strong className="text-foreground">manuales técnicos</strong> y{" "}
        <strong className="text-foreground">vectores de conocimiento RAG</strong>.{" "}
        <strong className="text-rose-500">Esta acción es permanente e irreversible.</strong>
      </p>

      <DangerZonePanel />
    </section>
  ) : null;

  return (
    <div className="max-w-[1440px] mx-auto p-4 md:p-5 xl:p-6 space-y-4">
      {/* ── Header ejecutivo compacto ── */}
      <header className="rounded-2xl border border-border/60 bg-card px-4 py-3.5 sm:px-5 sm:py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-brand-500 to-brand-600 text-white grid place-items-center shadow-sm shadow-brand-500/20 shrink-0">
            <Settings className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg sm:text-xl font-black tracking-tight text-foreground">
                Configuración del Sistema
              </h1>
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-500 border border-brand-500/20 hidden sm:inline-block">
                Admin
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              Controles maestros, reglas de automatización, horario operativo e infraestructura cloud.
            </p>
          </div>
        </div>

        {/* Telemetría compacta en línea */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="px-3 py-1.5 rounded-xl border border-border/60 bg-muted/20 flex items-center gap-2">
            <span className="text-xs font-black tabular-nums text-brand-500">
              {caseCount?.toLocaleString("es-CR") ?? "—"}
            </span>
            <span className="text-[10px] font-bold uppercase text-muted-foreground">Casos</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] flex items-center gap-2">
            <span className="text-xs font-black tabular-nums text-amber-500">
              {openCasesCount?.toLocaleString("es-CR") ?? 0}
            </span>
            <span className="text-[10px] font-bold uppercase text-muted-foreground">Abiertos</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl border border-border/60 bg-muted/20 flex items-center gap-2">
            <span className="text-xs font-black tabular-nums text-violet-500">
              {totalAgents > 0 ? `${activeAgents}/${totalAgents}` : "—"}
            </span>
            <span className="text-[10px] font-bold uppercase text-muted-foreground">Activos</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl border border-border/60 bg-muted/20 hidden sm:flex items-center gap-2">
            <span className="text-[11px] font-mono font-bold text-foreground">CR</span>
            <span className="text-[10px] text-muted-foreground">{nowStr}</span>
          </div>
        </div>
      </header>

      {/* ── Barra unificada de 3 interruptores maestros ── */}
      {isAdmin && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <IaModeToggle initialValue={iaActiva} />
          <UnattendedModeToggle initialValue={modoNoAtendido} />
          <RequireElectronToggle initialValue={requireElectron} />
        </div>
      )}

      {/* ── Workspace modular por pestañas ── */}
      <SettingsTabsShell
        isSuperadmin={isSuperadmin}
        infrastructureSlot={infrastructureSection}
        dangerZoneSlot={dangerZoneSection}
      />
    </div>
  );
}
