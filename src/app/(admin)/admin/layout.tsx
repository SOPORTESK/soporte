import { redirect } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { ThemeToggle } from "@/components/theme-toggle";
import { LogoutButton } from "@/components/logout-button";
import { Avatar, Badge } from "@/components/ui/avatar";
import { SidebarLink } from "@/components/sidebar-link";
import { LayoutDashboard, Settings, BookOpen, Bot, Package,
  ArrowLeft, Users, ShieldCheck, MessageCircle, Workflow, Activity
} from "lucide-react";
import type { SekAgent } from "@/lib/types";
import { MobileNav } from "@/components/admin/mobile-nav";
import { GodModeAdminWrapper } from "@/components/god-mode-admin-wrapper";
import { GodModeGuard } from "@/components/god-mode-guard";
import { EscalatedCasesBanner } from "@/components/escalated-cases-banner";
import { DataIntegrityBanner } from "@/components/admin/data-integrity-banner";
import { FloatingTechAssistant } from "@/components/floating-tech-assistant";
import { ActivityTrackerProvider } from "@/components/activity-tracker-provider";
import { ElectronReminderListener } from "@/components/agenda/electron-reminder-listener";
import { ElectronGatekeeper } from "@/components/electron-gatekeeper";
import { GlobalInternalAlerts } from "@/components/internal-chat/global-internal-alerts";
import { getRequireElectronSetting } from "@/lib/require-electron";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import { getAgentGroupPermissions } from "@/lib/permissions";
import { SidebarUserPanel } from "@/components/sidebar-user-panel";

export const dynamic = 'force-dynamic';


export default async function AdminLayout({ children }: { children: React.ReactNode }) {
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

  const email = user.email!;

  const [agentResult, onlineAgentsResult, requireElectronResult] = await Promise.all([
    queryWithFallback(
      `agent_full_${email.toLowerCase()}`,
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config").select("*").ilike("email", email).maybeSingle();
        return { data, error };
      },
      null,
      60000 // 1 min TTL
    ),
    queryWithFallback(
      "online_agents_admin",
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("email, nombre, apellido, avatar_url, status, last_seen_at, rol")
          .neq("status", "offline")
          .not("rol", "in", "(bot,sistema)")
          .not("email", "in", "(technician_assistant@sekunet.com,whatsapp_agent@sekunet.com,system_prompt@sekunet.com)");
        return { data, error };
      },
      [],
      15000 // 15s TTL
    ),
    getRequireElectronSetting().then((data) => ({ data, error: null })),
  ]);

  let agent = agentResult.data;

  if (!agent) {
    // Fallback de contingencia si Supabase tarda en responder
    const fallbackRol = (email === "cbatista@sekunet.com" || email.includes("admin")) ? "superadmin" : "admin";
    agent = {
      id: "admin-fallback",
      email,
      nombre: "César Andrés",
      apellido: "Batista",
      rol: fallbackRol,
      activo: true,
      color: "#6366f1",
      created_at: new Date().toISOString(),
    } as any;
  }

  const a = {
    ...(agent as SekAgent),
    email: (agent as SekAgent).email || email,
  } as SekAgent;

  if (!a) {
    return (
      <div className="min-h-dvh grid place-items-center p-6 px-safe">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-2xl font-bold">Reconectando...</h1>
          <p className="text-muted-foreground">
            No se pudo verificar tu acceso. Reintentando autom&aacute;ticamente.
          </p>
          <script dangerouslySetInnerHTML={{ __html: `
            setTimeout(function() { window.location.reload(); }, 5000);
          `}} />
          <LogoutButton />
        </div>
      </div>
    );
  }

  const userPerms = await getAgentGroupPermissions(a.rol, email);
  const isSuperadmin = a.rol === "superadmin";
  const isAdmin = ["admin", "superadmin"].includes(a.rol);
  const isTecnico = a.rol === "tecnico";
  
  const canAccessAdmin = isSuperadmin || isAdmin || userPerms.inventory.view || userPerms.manuals.view || userPerms.stats.view || userPerms.ai.view || userPerms.settings.view || (userPerms as any).activity?.view || (userPerms as any).garantias?.view;
  if (!canAccessAdmin) redirect("/inbox");

  const canViewActivityTracker = isSuperadmin || (
    (userPerms as any).activity?.subcategories?.panel_externo_visibilidad === true
  );

  const canViewAgenda = isSuperadmin || (
    (userPerms as any).activity?.subcategories?.agenda_calendario === true
  );

  const canViewMisGarantias = isSuperadmin || (
    (userPerms as any).garantias?.subcategories?.mis_garantias_modal !== false
  );
  const canCreateGarantias = isSuperadmin || (
    (userPerms as any).garantias?.create === true &&
    (userPerms as any).garantias?.subcategories?.create_garantias !== false
  );
  const canEditGarantias = isSuperadmin || (
    (userPerms as any).garantias?.edit === true &&
    (userPerms as any).garantias?.subcategories?.edit_garantias !== false
  );
  const canManageManualTasks = isSuperadmin || (
    (userPerms as any).activity?.subcategories?.gestionar_labores_manuales === true
  );
  const inboxSubs: Record<string, boolean> = ((userPerms as any)?.inbox?.subcategories || {}) as Record<string, boolean>;
  const canViewInternalChat = isSuperadmin || inboxSubs.chat_interno_equipo !== false;
  const canUseTechAssistant = isSuperadmin || inboxSubs.asistente_tecnico_ia !== false;

  const fullName = [a.nombre, a.apellido].filter(Boolean).join(" ") || user.email!;
  const onlineAgents = (onlineAgentsResult.data || []) as any[];

  return (
    <GodModeGuard>
      <GodModeAdminWrapper originalAgent={a}>
        <div className="min-h-dvh grid grid-cols-1 lg:grid-cols-[340px_1fr] bg-muted/30">
          <aside className="hidden lg:flex lg:flex-col border-r border-border bg-card sticky top-0 h-dvh z-30 shrink-0">
            {/* Header con gradiente */}
            <div className="shrink-0 relative px-5 py-5 border-b border-border gradient-brand text-white overflow-hidden">
              <div className="absolute inset-0 opacity-30" aria-hidden style={{
                backgroundImage:
                  "radial-gradient(circle at 20% 0%, rgba(255,255,255,.4), transparent 50%), radial-gradient(circle at 90% 100%, rgba(255,180,80,.5), transparent 50%)"
              }} />
              <div className="relative flex items-center gap-3">
                <div className="relative group/logo">
                  <div className="absolute -inset-1 bg-gradient-to-r from-white/40 via-blue-400/40 to-orange-400/40 rounded-2xl blur opacity-60 group-hover/logo:opacity-80 transition duration-500" />
                  <div className="relative w-11 h-11 rounded-xl bg-white/10 backdrop-blur-md p-0.5 shadow-2xl shadow-black/30 border border-white/20 group-hover:scale-105 transition-all duration-300">
                    <div className="w-full h-full rounded-[10px] bg-slate-950/50 flex items-center justify-center overflow-hidden">
                      <Image src="/logoTienda3D.png" alt="Sekunet" width={40} height={40} className="object-contain drop-shadow-[0_0_20px_rgba(255,255,255,0.3)]" />
                    </div>
                  </div>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-white/80 font-semibold">Sekunet</p>
                  <p className="font-bold leading-tight flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4" /> Panel Admin
                  </p>
                </div>
              </div>
            </div>

            <nav className="flex-1 min-h-0 p-3 space-y-4 overflow-y-auto">
              <Link
                href="/inbox"
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              >
                <ArrowLeft className="h-4 w-4" /> Volver a Bandeja
              </Link>

              {(isSuperadmin || userPerms.stats?.subcategories?.resumen_general === true || (userPerms as any).activity?.subcategories?.registro_actividad === true) && (
                <NavSection title="General">
                  {(isSuperadmin || userPerms.stats?.subcategories?.resumen_general === true) && (
                    <SidebarLink href="/admin" icon={<LayoutDashboard className="h-4 w-4" />}>Resumen</SidebarLink>
                  )}
                  {(isSuperadmin || (userPerms as any).activity?.subcategories?.registro_actividad === true) && (
                    <SidebarLink href="/admin/actividad" icon={<Activity className="h-4 w-4" />}>Actividad</SidebarLink>
                  )}
                </NavSection>
              )}

              {(isSuperadmin || isAdmin || userPerms.team?.view || userPerms.inventory?.view || (userPerms as any).garantias?.view || userPerms.manuals?.view) && (
                <NavSection title="Gestión">
                  {(isSuperadmin || userPerms.team?.view) && (
                    <SidebarLink href="/admin/equipo" icon={<Users className="h-4 w-4" />}>Equipo</SidebarLink>
                  )}
                  {(isSuperadmin || userPerms.inventory?.view) && (
                    <SidebarLink href="/admin/inventario" icon={<Package className="h-4 w-4" />}>Inventario</SidebarLink>
                  )}
                  {(isSuperadmin || (userPerms as any).garantias?.view === true || (isAdmin && (userPerms as any).garantias?.view !== false)) && (
                    <SidebarLink href="/admin/garantias" icon={<ShieldCheck className="h-4 w-4" />}>Garantías</SidebarLink>
                  )}
                  {(isSuperadmin || userPerms.manuals?.view) && (
                    <SidebarLink href="/admin/manuales" icon={<BookOpen className="h-4 w-4" />}>Manuales</SidebarLink>
                  )}
                </NavSection>
              )}

              {(isSuperadmin || userPerms.settings?.view || userPerms.ai?.view) && (
                <NavSection title="Plataforma">
                  {(isSuperadmin || userPerms.settings?.subcategories?.manage_channels || (userPerms.settings?.view && isAdmin)) && (
                    <SidebarLink href="/admin/canales" icon={<MessageCircle className="h-4 w-4" />}>Canales</SidebarLink>
                  )}
                  {(isSuperadmin || userPerms.ai?.view) && (
                    <SidebarLink href="/admin/agente-ia" icon={<Bot className="h-4 w-4" />}>Agente IA</SidebarLink>
                  )}
                  {(isSuperadmin || userPerms.ai?.subcategories?.flujos_bot || (userPerms.ai?.view && isAdmin)) && (
                    <SidebarLink href="/admin/flujos-bot" icon={<Workflow className="h-4 w-4" />}>Flujos del Bot</SidebarLink>
                  )}
                  {(isSuperadmin || userPerms.settings?.view) && (
                    <SidebarLink href="/admin/settings" icon={<Settings className="h-4 w-4" />}>Configuración</SidebarLink>
                  )}
                </NavSection>
              )}
            </nav>

            <div className="mt-auto shrink-0 border-t border-border/50 bg-card">
              <div className="flex items-center gap-1 px-4 pb-2 pt-2">
                <ThemeToggle />
              </div>
              <SidebarUserPanel agent={a as any} onlineAgents={onlineAgents || []} canViewActivityTracker={canViewActivityTracker} canViewAgenda={canViewAgenda} canViewMisGarantias={canViewMisGarantias} canCreateGarantias={canCreateGarantias} canEditGarantias={canEditGarantias} canManageManualTasks={canManageManualTasks} canViewInternalChat={canViewInternalChat} />
            </div>
          </aside>

          <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between gap-2 px-3 py-2.5 pt-safe px-safe border-b border-border bg-card">
            <div className="flex items-center gap-1.5 min-w-0">
              <MobileNav
                isAdmin={isAdmin}
                isTecnico={isTecnico}
                canViewResumen={isSuperadmin || userPerms.stats?.subcategories?.resumen_general === true}
                canViewActividad={isSuperadmin || (userPerms as any).activity?.subcategories?.registro_actividad === true}
                canViewEquipo={isSuperadmin || userPerms.team?.view === true || isTecnico}
                canViewInventario={isSuperadmin || userPerms.inventory?.view === true}
                canViewGarantias={isSuperadmin || (userPerms as any).garantias?.view === true || (isAdmin && (userPerms as any).garantias?.view !== false)}
                canViewManuales={isSuperadmin || userPerms.manuals?.view === true}
                canViewCanales={isSuperadmin || Boolean(userPerms.settings?.subcategories?.manage_channels) || (userPerms.settings?.view === true && isAdmin)}
                canViewIA={isSuperadmin || userPerms.ai?.view === true}
                canViewFlujos={isSuperadmin || Boolean(userPerms.ai?.subcategories?.flujos_bot) || (userPerms.ai?.view === true && isAdmin)}
                canViewSettings={isSuperadmin || userPerms.settings?.view === true}
                agent={{ email: a.email, nombre: a.nombre, apellido: a.apellido, rol: a.rol, avatar_url: a.avatar_url, status: a.status }}
                agentName={fullName}
                onlineAgents={onlineAgents || []}
                canViewActivityTracker={canViewActivityTracker}
                canViewAgenda={canViewAgenda}
                canViewMisGarantias={canViewMisGarantias}
                canCreateGarantias={canCreateGarantias}
                canEditGarantias={canEditGarantias}
                canManageManualTasks={canManageManualTasks}
                canViewInternalChat={canViewInternalChat}
              />
          <Link href="/mi-gestion" className="flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground px-2 py-1.5 rounded-lg hover:bg-muted shrink-0">
            <ArrowLeft className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">Bandejas</span>
          </Link>
        </div>
        <div className="flex items-center gap-1.5 font-bold text-sm min-w-0 truncate">
          <ShieldCheck className="h-4 w-4 text-brand-700 dark:text-brand-300 shrink-0" />
          <span className="truncate">Panel Admin</span>
        </div>
        <div className="hidden sm:flex items-center gap-1.5 shrink-0">
          <ThemeToggle />
          <LogoutButton />
        </div>
          </header>

          <main id="main" className="min-w-0 min-h-0 flex flex-col">
            <EscalatedCasesBanner />
            <DataIntegrityBanner />
            {children}
          </main>
        </div>
        {canUseTechAssistant && <FloatingTechAssistant />}
        <ActivityTrackerProvider agentEmail={a.email} agentName={fullName} />
        <ElectronReminderListener currentAgentEmail={a.email} currentAgentName={fullName} />
        <GlobalInternalAlerts agentEmail={a.email} />
        <ElectronGatekeeper requireElectron={Boolean(requireElectronResult?.data)} userRole={a.rol} />
      </GodModeAdminWrapper>
    </GodModeGuard>
  );
}

function NavSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="px-3 text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground/80">{title}</p>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}
