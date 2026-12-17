"use client";

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, Settings, BookOpen, Bot, Package,
  Users, MessageCircle, X, Menu, ShieldCheck, Activity,
  Workflow, Clock, User,
} from "lucide-react";
import { MobileProfileDrawer, type MobileAgentData, type OnlineAgent } from "@/components/mobile-bottom-nav";
import { getManualTaskStorageKey, normalizeAgentEmail, readScopedManualTask } from "@/lib/manual-task-storage";

export interface AdminMobileNavProps {
  isAdmin?: boolean;
  isTecnico?: boolean;
  canViewResumen?: boolean;
  canViewActividad?: boolean;
  canViewEquipo?: boolean;
  canViewInventario?: boolean;
  canViewGarantias?: boolean;
  canViewManuales?: boolean;
  canViewCanales?: boolean;
  canViewIA?: boolean;
  canViewFlujos?: boolean;
  canViewSettings?: boolean;
  agent?: MobileAgentData;
  agentName?: string;
  onlineAgents?: OnlineAgent[];
  canViewActivityTracker?: boolean;
  canViewAgenda?: boolean;
  canViewMisGarantias?: boolean;
  canCreateGarantias?: boolean;
  canEditGarantias?: boolean;
  canManageManualTasks?: boolean;
  canViewInternalChat?: boolean;
}

export function MobileNav({
  isAdmin = true,
  isTecnico = false,
  canViewResumen,
  canViewActividad,
  canViewEquipo,
  canViewInventario,
  canViewGarantias,
  canViewManuales,
  canViewCanales,
  canViewIA,
  canViewFlujos,
  canViewSettings,
  agent,
  agentName,
  onlineAgents = [],
  canViewActivityTracker = true,
  canViewAgenda = true,
  canViewMisGarantias = true,
  canCreateGarantias = true,
  canEditGarantias = true,
  canManageManualTasks = false,
  canViewInternalChat = true,
}: AdminMobileNavProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [hubOpen, setHubOpen] = useState(false);
  const [hasActiveTask, setHasActiveTask] = useState(false);
  const pathname = usePathname();
  const normEmail = normalizeAgentEmail(agent?.email);

  useEffect(() => {
    if (!normEmail) return;
    const scopedKey = getManualTaskStorageKey(normEmail);
    const sync = () => setHasActiveTask(Boolean(readScopedManualTask(normEmail)?.label));
    sync();
    const onStorage = (e: StorageEvent) => { if (!e.key || e.key === scopedKey) sync(); };
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.email && normalizeAgentEmail(detail.email) !== normEmail) return;
      setHasActiveTask(Boolean(detail?.task?.label));
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("sek-mobile-manual-task-sync", onCustom);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("sek-mobile-manual-task-sync", onCustom);
    };
  }, [normEmail]);

  const showResumen = canViewResumen ?? !isTecnico;
  const showActividad = canViewActividad ?? !isTecnico;
  const showEquipo = canViewEquipo ?? true;
  const showInventario = canViewInventario ?? isAdmin;
  const showGarantias = canViewGarantias ?? isAdmin;
  const showManuales = canViewManuales ?? isAdmin;
  const showCanales = canViewCanales ?? isAdmin;
  const showIA = canViewIA ?? isAdmin;
  const showFlujos = canViewFlujos ?? isAdmin;
  const showSettings = canViewSettings ?? isAdmin;

  const generalItems = [
    ...(showResumen ? [{ href: "/admin", label: "Resumen", icon: LayoutDashboard }] : []),
    ...(showActividad ? [{ href: "/admin/actividad", label: "Actividad", icon: Activity }] : []),
  ];
  const gestionItems = [
    ...(showEquipo ? [{ href: "/admin/equipo", label: "Equipo", icon: Users }] : []),
    ...(showEquipo ? [{ href: "/admin/horario", label: "Control de Horario", icon: Clock }] : []),
    ...(showInventario ? [{ href: "/admin/inventario", label: "Inventario", icon: Package }] : []),
    ...(showGarantias ? [{ href: "/admin/garantias", label: "Garantías", icon: ShieldCheck }] : []),
    ...(showManuales ? [{ href: "/admin/manuales", label: "Manuales", icon: BookOpen }] : []),
  ];
  const platformItems = [
    ...(showCanales ? [{ href: "/admin/canales", label: "Canales", icon: MessageCircle }] : []),
    ...(showIA ? [{ href: "/admin/agente-ia", label: "Agente IA", icon: Bot }] : []),
    ...(showFlujos ? [{ href: "/admin/flujos-bot", label: "Flujos del Bot", icon: Workflow }] : []),
    ...(showSettings ? [{ href: "/admin/settings", label: "Configuración", icon: Settings }] : []),
  ];

  const navItems = [
    ...(generalItems.length > 0 ? [{ section: "General", items: generalItems }] : []),
    ...(gestionItems.length > 0 ? [{ section: "Gestión", items: gestionItems }] : []),
    ...(platformItems.length > 0 ? [{ section: "Plataforma", items: platformItems }] : []),
  ];

  const isRouteActive = (href: string) =>
    href === "/admin"
      ? pathname === "/admin"
      : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="lg:hidden flex items-center justify-center h-10 w-10 rounded-xl bg-muted/50 hover:bg-muted transition-colors touch-target"
        aria-label="Abrir menú"
      >
        <Menu className="h-5 w-5" />
      </button>

      {agent && (
        <button
          type="button"
          onClick={() => setHubOpen(true)}
          className="relative lg:hidden flex items-center gap-1.5 px-2.5 h-9 rounded-xl bg-brand-500/10 text-brand-700 dark:text-brand-300 border border-brand-500/20 text-xs font-bold touch-target"
          aria-label="Mi Hub y Labores"
        >
          <User className="h-3.5 w-3.5" />
          <span className="hidden xs:inline">Mi Hub</span>
          {hasActiveTask && (
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
          )}
        </button>
      )}

      {isOpen && typeof document !== "undefined" && createPortal(
        <div className="lg:hidden fixed inset-0 z-[95]">
          <div
            className="absolute inset-0 bg-black/65 backdrop-blur-sm"
            onClick={() => setIsOpen(false)}
          />

          <div
            className="absolute left-0 top-0 bottom-0 w-[285px] max-w-[85vw] bg-card text-foreground border-r border-border shadow-2xl flex flex-col animate-in slide-in-from-left"
            style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
          >
            {/* Header */}
            <div className="relative px-5 py-5 pt-safe border-b border-border gradient-brand text-white overflow-hidden shrink-0">
              <div
                className="absolute inset-0 opacity-30"
                aria-hidden
                style={{
                  backgroundImage:
                    "radial-gradient(circle at 20% 0%, rgba(255,255,255,.4), transparent 50%), radial-gradient(circle at 90% 100%, rgba(255,180,80,.5), transparent 50%)",
                }}
              />
              <div className="relative flex items-center justify-between pt-1">
                <div className="flex items-center gap-3">
                  <div className="bg-white rounded-lg p-1 shadow-lg">
                    <ShieldCheck className="h-6 w-6 text-brand-700" />
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-[0.2em] text-white/80 font-semibold">Sekunet</p>
                    <p className="font-bold leading-tight">Panel Admin</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="p-2 rounded-lg bg-white/20 hover:bg-white/30 transition-colors"
                  aria-label="Cerrar menú"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Navegación */}
            <nav className="flex-1 p-4 space-y-5 overflow-y-auto scrollbar-none">
              {navItems.map((section) => (
                <div key={section.section} className="space-y-1.5">
                  <p className="px-3 text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground/70">
                    {section.section}
                  </p>
                  <div className="space-y-1">
                    {section.items.map((item) => {
                      const active = isRouteActive(item.href);
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setIsOpen(false)}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                            active
                              ? "bg-brand-500/10 text-brand-600 dark:text-brand-300 border border-brand-500/20 font-semibold"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted"
                          }`}
                        >
                          <Icon className={`h-4 w-4 ${active ? "text-brand-500" : ""}`} />
                          {item.label}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>

            {/* Footer */}
            <div className="p-3 border-t border-border space-y-1.5 shrink-0">
              {agent && (
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    setHubOpen(true);
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold text-brand-600 dark:text-brand-300 bg-brand-500/10 hover:bg-brand-500/15 transition-colors"
                >
                  <User className="h-4 w-4" />
                  Mi Cuenta, Labores y Agenda
                </button>
              )}
              <Link
                href="/mi-gestion"
                onClick={() => setIsOpen(false)}
                className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              >
                <MessageCircle className="h-4 w-4" />
                Volver a Bandejas
              </Link>
            </div>
          </div>
        </div>,
        document.body
      )}

      {hubOpen && agent && typeof document !== "undefined" && createPortal(
        <MobileProfileDrawer
          agent={agent}
          agentName={agentName || agent.email}
          avatarUrl={agent.avatar_url || null}
          onlineAgents={onlineAgents}
          onClose={() => setHubOpen(false)}
          isAdmin={true}
          adminHref="/admin"
          canViewActivityTracker={canViewActivityTracker}
          canViewAgenda={canViewAgenda}
          canViewMisGarantias={canViewMisGarantias}
          canCreateGarantias={canCreateGarantias}
          canEditGarantias={canEditGarantias}
          canManageManualTasks={canManageManualTasks}
          canViewInternalChat={canViewInternalChat}
        />,
        document.body
      )}
    </>
  );
}
