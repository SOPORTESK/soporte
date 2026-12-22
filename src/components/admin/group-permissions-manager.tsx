"use client";

import * as React from "react";
import {
  Shield, Plus, Trash2, Save, Users, UserPlus, X, Search,
  MessageSquare, BarChart3, Package, BookOpen, Bot, Settings,
  Loader2, ChevronDown, ChevronRight, Sliders, Activity,
  Lock, ShieldCheck, RotateCcw, Check, Minus, UserCog, Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { toCachedMediaUrl } from "@/lib/media-proxy";
import {
  countUserOverrides,
  normalizePermissionEmail,
  resolveHybridPermissions,
  type ModuleKey,
  type PermissionActionKey,
  type PermissionGroup,
  type UserPermissionOverridesMap,
} from "@/lib/permissions-shared";

interface AgentItem {
  email: string;
  nombre: string | null;
  apellido: string | null;
  rol: string;
  avatar_url?: string | null;
}

interface SubcategoryDef {
  key: string;
  label: string;
  desc: string;
}

interface ModuleDef {
  key: keyof PermissionGroup["permissions"];
  label: string;
  icon: any;
  color: string;
  desc: string;
  subcategories: SubcategoryDef[];
}

export const COMPLETE_MODULE_DEFINITIONS: ModuleDef[] = [
  {
    key: "activity",
    label: "Suite de Actividad & Productividad",
    icon: Activity,
    color: "text-violet-400 bg-violet-500/10 border-violet-500/20",
    desc: "Monitoreo en tiempo real de colaboradores, apps, capturas, agenda y control de Activity Tracker",
    subcategories: [
      { key: "registro_actividad", label: "Suite de Auditoría & Actividad (/admin/actividad)", desc: "Monitoreo en tiempo real de espacios de trabajo, apps y colaboradores" },
      { key: "auditoria_pantalla", label: "Galería de Capturas de Pantalla (HD)", desc: "Inspección visual de escritorios capturados por la app Electron" },
      { key: "ranking_apps_sitios", label: "Ranking de Apps & Sitios Web", desc: "Tiempos de uso en WhatsApp, Softphone, Odoo, Office y sitios" },
      { key: "categorizar_apps_sitios", label: "Categorización de Apps y Dominios", desc: "Clasificar aplicaciones y sitios web como productivos, neutros o no productivos" },
      { key: "heatmap_intensidad", label: "Mapa de Calor Horario (Intensidad)", desc: "Visualización de picos de concentración e inactividad (8am - 6pm)" },
      { key: "dictamen_ejecutivo_ia", label: "Dictamen Ejecutivo de Auditoría con IA", desc: "Generación de informes de jornada con Gemini y exportación PDF/Excel" },
      { key: "panel_externo_visibilidad", label: "Visibilidad de Panel Activity Tracker (Consola 3D de Labores)", desc: "Habilita o deshabilita la pestaña de Activity Tracker en el panel lateral del usuario (cápsulas 3D de labores manuales y pausas)" },
      { key: "panel_externo_gestion", label: "Gestión y Control de Paneles de Técnicos", desc: "Potestad para habilitar o inhabilitar la visibilidad del Activity Tracker para otros colaboradores" },
      { key: "agenda_calendario", label: "Agenda & Calendario de Tareas (/agenda)", desc: "Visibilidad de pestaña de agenda en la barra lateral y acceso al calendario y lista de tareas" },
      { key: "agenda_gestion_global", label: "Gestión Global de Eventos & Asignación de Tareas", desc: "Crear eventos corporativos, programar reuniones de equipo y asignar tareas a otros colaboradores" },
      { key: "gestion_horas_extras", label: "Control y Aprobación de Horas Extras", desc: "Revisar, autorizar o rechazar solicitudes de tiempo extraordinario en la suite de actividad" },
      { key: "auditoria_pausas_inactividad", label: "Auditoría de Inactividad y Justificaciones", desc: "Supervisión de pausas operativas, descansos y validación de justificaciones presenciales" },
      { key: "gestionar_labores_manuales", label: "Gestión de Tareas Manuales & Cajón de Íconos", desc: "Crear, editar, eliminar tareas manuales del taller y configurar sus íconos/colores en el dock rápido" },
      { key: "auditor_integridad_datos", label: "Guardián de Integridad de Datos (Tracker ↔ Base de Datos)", desc: "Verificar la paridad exacta entre los eventos de activity_log en PostgreSQL y las analíticas del Tracker" },
    ],
  },
  {
    key: "stats",
    label: "Estadísticas, Analítica & CRM",
    icon: BarChart3,
    color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/20",
    desc: "Métricas globales, KPIs de atención, SLAs, volumen, auditoría matemática y analítica de clientes",
    subcategories: [
      { key: "resumen_general", label: "Centro de Operaciones (/admin)", desc: "Panel de control principal con tarjetas y actividad en vivo" },
      { key: "estadisticas_detalladas", label: "Estadísticas Detalladas (/admin/estadisticas)", desc: "Analítica profunda, gráficos de volumen histórico y estados" },
      { key: "estadisticas_atencion", label: "Estadísticas de Atención & SLAs (/admin/estadisticas/atencion)", desc: "Ranking de agentes, tiempos de respuesta (AHT) y SLAs" },
      { key: "volumen_mensajes", label: "Pestaña Volumen de Mensajes", desc: "Conteo exacto de mensajes de clientes, técnicos e IA" },
      { key: "analitica_equipos_fallas", label: "Analítica de Equipos & Fallas Frecuentes", desc: "Métricas por marca, modelo y árbol de diagnósticos frecuentes (/admin/estadisticas)" },
      { key: "analitica_clientes", label: "Analítica de Clientes & CRM (/admin/clientes)", desc: "Directorio de clientes, historial de contacto y desbloqueo" },
      { key: "auditoria_matematica_badges", label: "Insignias de Auditoría Matemática en Vivo (DataAuditBadge)", desc: "Visualizar validaciones matemáticas en tiempo real en tarjetas de KPIs y conteos" },
      { key: "exportar_reportes", label: "Exportación de Reportes", desc: "Descarga de métricas en formatos Excel, CSV e Imprimir PDF" },
    ],
  },
  {
    key: "team",
    label: "Equipo, Desempeño & Supervisión de Personal",
    icon: Users,
    color: "text-amber-400 bg-amber-500/10 border-amber-500/20",
    desc: "Gestión de agentes, perfiles, supervisión por suplantación, rendimiento, contraseñas y permisos",
    subcategories: [
      { key: "view_team_list", label: "Tabla Rendimiento por Agente (/admin/equipo)", desc: "Ver técnicos, scores individuales y estado de actividad" },
      { key: "view_agent_profile", label: "Perfiles Detallados (/admin/equipo/perfil)", desc: "Ver ficha completa, métricas y casos atendidos por agente" },
      { key: "impersonate_agent", label: "Supervisión por Modo Dios desde Equipo", desc: "Entrar en modo vista de agente desde el perfil del técnico para auditar su bandeja" },
      { key: "add_agent", label: "Invitar / Agregar Nuevos Agentes", desc: "Crear cuentas de técnicos y administradores" },
      { key: "edit_agent", label: "Modificar Perfiles y Roles", desc: "Editar nombres, teléfonos y asignación de rol" },
      { key: "reset_password", label: "Restablecer Contraseñas", desc: "Cambiar o generar nuevas claves de acceso para técnicos" },
      { key: "delete_agent", label: "Eliminar Cuentas de Técnicos", desc: "Borrar agentes de la plataforma" },
      { key: "manage_groups", label: "Pestaña Permisos y Grupos", desc: "Crear grupos de trabajo y configurar la matriz de accesos" },
    ],
  },
  {
    key: "inbox",
    label: "Bandeja de Entrada, Atención & Supervisión de Chats",
    icon: MessageSquare,
    color: "text-sky-400 bg-sky-500/10 border-sky-500/20",
    desc: "Bandejas de chat, supervisión en vivo de conversaciones del equipo, intervención, notas internas y gestión de tickets",
    subcategories: [
      { key: "inbox_principal", label: "Bandeja Principal (/inbox)", desc: "Acceso al archivo general de conversaciones cerradas y resueltas" },
      { key: "smart_inbox", label: "Smart Inbox (/smart-inbox)", desc: "Bandeja inteligente en vivo de chats atendidos por el Agente IA" },
      { key: "soporte_avanzado", label: "Soporte Avanzado N2 (/soporte-avanzado)", desc: "Casos escalados por la IA que requieren diagnóstico técnico humano" },
      { key: "mi_gestion", label: "Mi Bandeja de Gestión (/mi-gestion)", desc: "Vista operativa de los casos asignados al técnico actual" },
      { key: "supervision_en_vivo", label: "Supervisión en Vivo de Chats del Equipo (/mi-gestion)", desc: "Habilita la pestaña 'Supervisión' en Mi Gestión para monitorear en tiempo real todos los chats abiertos de todos los técnicos" },
      { key: "supervision_filtrar_tecnico", label: "Supervisión Filtrada por Técnico Específico", desc: "Inspeccionar la carga activa de chats filtrando por cada técnico individual en la barra de supervisión" },
      { key: "supervision_intervenir_chat", label: "Intervenir en Chats de Otros Técnicos (Modo Supervisor)", desc: "Escribir respuestas al cliente, enviar adjuntos o dejar directrices dentro de un chat asignado a otro agente sin quitárselo" },
      { key: "supervision_tomar_reasignar", label: "Tomar Control o Reasignar Chats en Supervisión", desc: "Asumir la titularidad de un chat ajeno o transferirlo forzosamente a otro miembro del equipo" },
      { key: "supervision_cierre_eliminacion", label: "Cierre Forzado y Eliminación en Supervisión", desc: "Cerrar o resolver tickets asignados a otros técnicos y eliminar conversaciones o mensajes específicos" },
      { key: "supervision_modo_dios", label: "Modo Dios en Bandejas de Chat (Impersonación Activa)", desc: "Operar la bandeja de entrada viendo exactamente la sesión y cola de otro técnico en tiempo real" },
      { key: "ver_todos_casos", label: "Ver Historial Completo de Todos los Técnicos", desc: "Permite consultar e inspeccionar cualquier conversación del sistema sin restricción de titularidad" },
      { key: "responder_mensajes", label: "Responder, Editar, Reaccionar y Enviar Archivos", desc: "Escribir respuestas, editar/eliminar mensajes propios, reaccionar y enviar fotos, videos, audios y documentos" },
      { key: "chat_saliente_outbound", label: "Iniciar Nuevos Chats Salientes (Outbound WhatsApp)", desc: "Abrir conversaciones nuevas hacia números de clientes desde el botón '+' de la bandeja" },
      { key: "reasignar_casos", label: "Reasignar / Transferir Casos Propios", desc: "Transferir chats propios a otros compañeros de equipo" },
      { key: "notas_internas", label: "Notas Internas Privadas y Fijado de Mensajes", desc: "Crear notas amarillas internas visibles solo para técnicos y fijar conversaciones/mensajes" },
      { key: "historial_cliente_drawer", label: "Historial de Cliente, Ficha CRM y Conteo de Mensajes", desc: "Abrir cajón lateral con histórico completo de tickets y métricas del cliente" },
      { key: "cerrar_casos", label: "Cerrar / Resolver Casos y Encuesta de Satisfacción", desc: "Marcar tickets como resueltos o cerrados y disparar encuesta de calificación al cliente" },
      { key: "chat_interno_equipo", label: "Chat Interno del Equipo (# General y Mensajes Directos)", desc: "Acceso al canal grupal del equipo técnico y chats directos entre compañeros en la barra lateral" },
      { key: "asistente_tecnico_ia", label: "Asistente Técnico IA Flotante", desc: "Uso del copiloto técnico flotante para consultas de modelos, garantías y manuales" },
      { key: "web_preview", label: "Vista Previa Web (/inbox/web-preview)", desc: "Simulador de chat web en vivo para pruebas de atención" },
      { key: "correo_electronico", label: "Correo Electrónico Corporativo (/correo)", desc: "Acceso al cliente de correo estilo Outlook (Entrada, Enviados, Borradores, Spam y Papelera)" },
    ],
  },
  {
    key: "garantias",
    label: "Gestión de Garantías & RMA",
    icon: ShieldCheck,
    color: "text-teal-400 bg-teal-500/10 border-teal-500/20",
    desc: "Recepción de equipos, seguimiento de casos de garantía, diagnósticos, boletas RMA y resoluciones",
    subcategories: [
      { key: "view_garantias", label: "Consultar Bandeja de Garantías (/admin/garantias)", desc: "Visualización del listado completo de casos, filtros, estados y expedientes" },
      { key: "create_garantias", label: "Recepción y Registro de Garantías", desc: "Ingresar nuevos casos con consecutivo automático, cliente y detalles de ingreso" },
      { key: "edit_garantias", label: "Diagnóstico, Estado y Actualización", desc: "Modificar estado operativo, solución técnica, entrega y registrar historial" },
      { key: "delete_garantias", label: "Eliminar Casos de Garantía", desc: "Borrado permanente de expedientes de garantía del sistema" },
      { key: "mis_garantias_modal", label: "Ventana 'Mis Garantías' (Panel lateral)", desc: "Acceso directo del colaborador a sus garantías asignadas desde el cajón lateral" },
      { key: "export_garantias", label: "Exportar Reportes (Excel / PDF)", desc: "Descarga de auditoría completa, vistas filtradas y reportes analíticos de RMA" },
      { key: "compare_excel", label: "Comparativa de Boletas Excel vs Sistema", desc: "Herramienta para subir archivo Excel y contrastar boletas faltantes o duplicadas" },
    ],
  },
  {
    key: "inventory",
    label: "Inventario de Equipos",
    icon: Package,
    color: "text-orange-400 bg-orange-500/10 border-orange-500/20",
    desc: "Catálogo de marcas, modelos, series y compatibilidad técnica",
    subcategories: [
      { key: "view_inventory", label: "Consultar Catálogo (/admin/inventario)", desc: "Búsqueda y visualización de modelos y marcas" },
      { key: "create_edit_models", label: "Crear y Editar Modelos", desc: "Agregar o modificar información de equipos en el catálogo" },
      { key: "bulk_upload", label: "Carga Masiva de Archivos", desc: "Importar inventario desde planillas Excel / CSV" },
      { key: "delete_models", label: "Eliminar Equipos del Catálogo", desc: "Borrar registros de inventario" },
    ],
  },
  {
    key: "manuals",
    label: "Manuales & Base de Conocimiento",
    icon: BookOpen,
    color: "text-indigo-400 bg-indigo-500/10 border-indigo-500/20",
    desc: "Guías técnicas, esquemáticos y documentos de soporte",
    subcategories: [
      { key: "view_manuals", label: "Consultar y Descargar Manuales (/admin/manuales)", desc: "Acceso a la biblioteca de documentos técnicos" },
      { key: "upload_manuals", label: "Subir Nuevos Documentos PDF", desc: "Cargar manuales al repositorio y procesamiento RAG" },
      { key: "delete_manuals", label: "Eliminar Documentos", desc: "Borrar manuales de la base de conocimiento" },
    ],
  },
  {
    key: "ai",
    label: "Agente IA & Flujos del Bot",
    icon: Bot,
    color: "text-purple-400 bg-purple-500/10 border-purple-500/20",
    desc: "Configuración del bot, entrenamiento, simulador y árboles de decisión",
    subcategories: [
      { key: "view_ai_panel", label: "Panel Agente IA (/admin/agente-ia)", desc: "Monitor de actividad y estado del asistente virtual" },
      { key: "flujos_bot", label: "Flujos del Bot (/admin/flujos-bot)", desc: "Árboles de decisión y respuestas automáticas del bot" },
      { key: "toggle_ai_modes", label: "Modo IA & Modo No Atendido", desc: "Encender/Apagar el bot y configurar horario nocturno" },
      { key: "train_prompt", label: "Entrenamiento del Prompt y Reglas", desc: "Modificar instrucciones y directrices del asistente" },
      { key: "restore_prompt_versions", label: "Historial y Restauración de Prompt", desc: "Revertir a versiones anteriores del sistema" },
      { key: "ai_models_config", label: "Proveedores y Modelos de IA", desc: "Configuración de Gemini, OpenAI y API keys" },
    ],
  },
  {
    key: "settings",
    label: "Configuración & Plataforma",
    icon: Settings,
    color: "text-rose-400 bg-rose-500/10 border-rose-500/20",
    desc: "Canales de mensajería, categorías operativas, horarios de jornada, Google Drive, WhatsApp QR y base de datos",
    subcategories: [
      { key: "view_settings", label: "Configuración General (/admin/settings)", desc: "Ajustes de la aplicación y perfil corporativo" },
      { key: "gestionar_categorias", label: "Gestor de Categorías y Labores Manuales", desc: "Configuración del árbol de categorías operativas, subcategorías y selección de labores manuales de taller para la barra lateral" },
      { key: "horarios_jornada", label: "Horarios Laborales & Jornada Laboral (/admin/settings)", desc: "Configuración de horarios de atención, días hábiles y meta de horas efectivas" },
      { key: "google_drive_backup", label: "Almacenamiento Google Drive & Respaldos", desc: "Conexión OAuth con Google Drive, cuota y sincronización automática" },
      { key: "manage_channels", label: "Canales de Atención (/admin/canales)", desc: "Parametrizar WhatsApp, Web Widget, etc." },
      { key: "whatsapp_qr_connect", label: "Conexión WhatsApp QR", desc: "Escanear QR de Evolution API en tiempo real" },
      { key: "evolution_api_config", label: "Configuración de Servidor Evolution API", desc: "Instancia, URL base y API keys de WhatsApp" },
      { key: "edge_functions_status", label: "Monitor de Infraestructura & Edge Functions", desc: "Verificación de estado de funciones serverless activas (Gemini, Webhooks, Auto-close, Learn)" },
      { key: "gatekeeper_electron_app", label: "Control de Acceso Exclusivo por App Electron", desc: "Exigir el uso de la aplicación de escritorio oficial para técnicos e impedir el acceso desde navegador web" },
      { key: "danger_zone", label: "Zona de Peligro (Reset de Base de Datos)", desc: "Reinicio operacional de datos (Exclusivo Superadmin)" },
    ],
  },
];

const ACTION_COLUMNS: Array<{ key: PermissionActionKey; short: string; label: string }> = [
  { key: "view", short: "Ver", label: "Ver (Lectura)" },
  { key: "edit", short: "Edit", label: "Editar" },
  { key: "create", short: "Crear", label: "Crear" },
  { key: "delete", short: "Elim", label: "Eliminar" },
];

const HIDDEN_BOT_EMAILS = new Set([
  "technician_assistant@sekunet.com",
  "whatsapp_agent@sekunet.com",
  "system_prompt@sekunet.com",
]);

function isHumanAgent(a: AgentItem): boolean {
  const email = normalizePermissionEmail(a.email);
  if (!email || HIDDEN_BOT_EMAILS.has(email)) return false;
  return !["bot", "sistema"].includes(String(a.rol || "").toLowerCase());
}

function getAgentDisplayName(a: AgentItem): string {
  return [a.nombre, a.apellido].filter(Boolean).join(" ").trim() || a.email;
}

function BinaryTogglePill({
  checked,
  disabled,
  label,
  onClick,
}: {
  checked: boolean;
  disabled?: boolean;
  label?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      className={cn(
        "h-7 min-w-[30px] px-2 rounded-lg border inline-flex items-center justify-center transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
        checked
          ? "bg-brand-600/15 border-brand-500/45 text-brand-500 shadow-2xs"
          : "bg-muted/30 border-border/60 text-muted-foreground/60 hover:bg-muted/60"
      )}
    >
      {checked ? <Check className="h-3.5 w-3.5 stroke-[2.75]" /> : <Minus className="h-3 w-3 opacity-60" />}
    </button>
  );
}

function TriStateActionButton({
  baseValue,
  overrideValue,
  effectiveValue,
  disabled,
  onCycle,
}: {
  baseValue: boolean;
  overrideValue: boolean | undefined;
  effectiveValue: boolean;
  disabled?: boolean;
  onCycle: () => void;
}) {
  const stateLabel =
    overrideValue === true
      ? "Excepción personal: Permitido siempre (clic para volver al rol)"
      : overrideValue === false
      ? "Excepción personal: Denegado siempre (clic para volver al rol)"
      : `Heredado del rol (${baseValue ? "Permitido" : "Denegado"}) · clic para excepción personal`;

  return (
    <button
      type="button"
      onClick={onCycle}
      disabled={disabled}
      title={stateLabel}
      className={cn(
        "h-7 min-w-[44px] px-2 rounded-lg border inline-flex items-center justify-center gap-1 text-[10px] font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
        overrideValue === true
          ? "bg-emerald-500/15 border-emerald-500/50 text-emerald-500 shadow-2xs"
          : overrideValue === false
          ? "bg-rose-500/15 border-rose-500/50 text-rose-500 shadow-2xs"
          : effectiveValue
          ? "bg-muted/40 border-border/70 text-foreground/85 hover:border-brand-500/40"
          : "bg-muted/20 border-border/50 text-muted-foreground/55 hover:border-brand-500/40"
      )}
    >
      {overrideValue === true ? (
        <>
          <span>+</span>
          <Check className="h-3 w-3 stroke-[2.75]" />
        </>
      ) : overrideValue === false ? (
        <>
          <span>−</span>
          <X className="h-3 w-3 stroke-[2.75]" />
        </>
      ) : (
        <>
          <span className="text-[9px] uppercase opacity-70">R</span>
          {effectiveValue ? <Check className="h-3 w-3 text-emerald-500" /> : <Minus className="h-2.5 w-2.5 opacity-60" />}
        </>
      )}
    </button>
  );
}

function TriStateSegmented({
  baseValue,
  overrideValue,
  disabled,
  onChange,
}: {
  baseValue: boolean;
  overrideValue: boolean | undefined;
  disabled?: boolean;
  onChange: (next: boolean | undefined) => void;
}) {
  return (
    <div
      className="inline-flex items-center rounded-lg border border-border/70 bg-muted/30 p-0.5 shrink-0"
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(undefined)}
        title={`Heredar del rol (${baseValue ? "Activo" : "Inactivo"})`}
        className={cn(
          "px-1.5 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50",
          overrideValue === undefined
            ? "bg-background text-foreground shadow-2xs border border-border/60"
            : "text-muted-foreground hover:text-foreground"
        )}
      >
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            baseValue ? "bg-emerald-500" : "bg-muted-foreground/45"
          )}
        />
        <span>Rol</span>
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(true)}
        title="Permitir personalmente siempre"
        className={cn(
          "px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-all cursor-pointer disabled:opacity-50",
          overrideValue === true
            ? "bg-emerald-600 text-white shadow-2xs"
            : "text-muted-foreground hover:text-emerald-500"
        )}
      >
        +Sí
      </button>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(false)}
        title="Bloquear personalmente siempre"
        className={cn(
          "px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-all cursor-pointer disabled:opacity-50",
          overrideValue === false
            ? "bg-rose-600 text-white shadow-2xs"
            : "text-muted-foreground hover:text-rose-500"
        )}
      >
        −No
      </button>
    </div>
  );
}

export function GroupPermissionsManager({ isSuperadmin }: { isSuperadmin?: boolean }) {
  const [groups, setGroups] = React.useState<PermissionGroup[]>([]);
  const [agents, setAgents] = React.useState<AgentItem[]>([]);
  const [userOverrides, setUserOverrides] = React.useState<UserPermissionOverridesMap>({});

  const [scopeMode, setScopeMode] = React.useState<"roles" | "personal">("roles");
  const [selectedGroupId, setSelectedGroupId] = React.useState<string>("admin");
  const [selectedAgentEmail, setSelectedAgentEmail] = React.useState<string>("");

  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = React.useState(false);

  const [assigningAgent, setAssigningAgent] = React.useState<string>("");
  const [showMembersPanel, setShowMembersPanel] = React.useState<boolean>(false);
  const [expandedModules, setExpandedModules] = React.useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = React.useState("");
  const [personSearch, setPersonSearch] = React.useState("");
  const [filterMode, setFilterMode] = React.useState<"all" | "active" | "overrides">("all");

  // Crear nuevo grupo
  const [isCreating, setIsCreating] = React.useState(false);
  const [newGroupName, setNewGroupName] = React.useState("");
  const [newGroupDesc, setNewGroupDesc] = React.useState("");

  const loadData = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/permission-groups", { cache: "no-store" });
      if (!res.ok) throw new Error("Error al cargar datos");
      const data = await res.json();
      if (data.groups && Array.isArray(data.groups)) {
        setGroups(data.groups);
        setSelectedGroupId((prev) =>
          prev && data.groups.some((g: PermissionGroup) => g.id === prev)
            ? prev
            : data.groups[0]?.id || "admin"
        );
      }
      if (data.userOverrides && typeof data.userOverrides === "object") {
        setUserOverrides(data.userOverrides);
      }
      if (data.agents && Array.isArray(data.agents)) {
        setAgents(data.agents);
        const humans = data.agents.filter(isHumanAgent);
        const defaultPerson = humans.find((a: AgentItem) => a.rol !== "superadmin") || humans[0];
        if (defaultPerson?.email) {
          setSelectedAgentEmail((prev) => prev || normalizePermissionEmail(defaultPerson.email));
        }
      }
      setHasUnsavedChanges(false);
    } catch (e: any) {
      toast.error("Error cargando permisos", { description: e.message });
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadData();
  }, [loadData]);

  const humanAgents = React.useMemo(
    () =>
      agents
        .filter(isHumanAgent)
        .sort((a, b) => getAgentDisplayName(a).localeCompare(getAgentDisplayName(b), "es")),
    [agents]
  );

  const selectedGroup = groups.find((g) => g.id === selectedGroupId) || groups[0];
  const groupMembers = React.useMemo(
    () => humanAgents.filter((a) => a.rol === selectedGroup?.id),
    [humanAgents, selectedGroup?.id]
  );
  const availableAgents = React.useMemo(
    () => humanAgents.filter((a) => a.rol !== selectedGroup?.id),
    [humanAgents, selectedGroup?.id]
  );

  const selectedAgent = React.useMemo(() => {
    const norm = normalizePermissionEmail(selectedAgentEmail);
    return humanAgents.find((a) => normalizePermissionEmail(a.email) === norm) || humanAgents[0] || null;
  }, [humanAgents, selectedAgentEmail]);

  const selectedAgentEmailNorm = normalizePermissionEmail(selectedAgent?.email);
  const selectedAgentBaseGroup = React.useMemo(() => {
    if (!selectedAgent) return groups[0];
    return groups.find((g) => g.id === selectedAgent.rol) || groups.find((g) => g.id === "tecnico") || groups[0];
  }, [groups, selectedAgent]);

  const selectedAgentOverride = selectedAgentEmailNorm ? userOverrides[selectedAgentEmailNorm] : undefined;
  const selectedAgentEffectivePerms = React.useMemo(() => {
    if (!selectedAgentBaseGroup) return null;
    if (selectedAgent?.rol === "superadmin") return selectedAgentBaseGroup.permissions;
    return resolveHybridPermissions(selectedAgentBaseGroup.permissions, selectedAgentOverride);
  }, [selectedAgent?.rol, selectedAgentBaseGroup, selectedAgentOverride]);

  const totalPeopleWithOverrides = React.useMemo(
    () => Object.values(userOverrides).filter((ov) => countUserOverrides(ov) > 0).length,
    [userOverrides]
  );

  const filteredAgentsList = React.useMemo(() => {
    const q = personSearch.trim().toLowerCase();
    if (!q) return humanAgents;
    return humanAgents.filter((a) => {
      const name = getAgentDisplayName(a).toLowerCase();
      return name.includes(q) || a.email.toLowerCase().includes(q) || String(a.rol || "").toLowerCase().includes(q);
    });
  }, [humanAgents, personSearch]);

  const isEditingLocked =
    scopeMode === "roles"
      ? selectedGroup?.id === "superadmin"
      : selectedAgent?.rol === "superadmin";

  function toggleAccordion(moduleKey: string) {
    setExpandedModules((prev) => ({ ...prev, [moduleKey]: !prev[moduleKey] }));
  }

  function setAllExpanded(open: boolean) {
    const next: Record<string, boolean> = {};
    if (open) {
      COMPLETE_MODULE_DEFINITIONS.forEach((m) => {
        next[m.key] = true;
      });
    }
    setExpandedModules(next);
  }

  // ── Mutadores para Modo ROL / GRUPO ──
  function toggleGroupPerm(moduleKey: ModuleKey, actionKey: PermissionActionKey) {
    if (!selectedGroup) return;
    if (selectedGroup.id === "superadmin") {
      toast.warning("El grupo Superadmin cuenta con acceso total fijo.");
      return;
    }

    setGroups((prev) =>
      prev.map((g) => {
        if (g.id !== selectedGroup.id) return g;
        const currentModule = {
          ...(g.permissions[moduleKey] || { view: false, edit: false, create: false, delete: false, subcategories: {} }),
        };
        currentModule[actionKey] = !currentModule[actionKey];

        if (actionKey === "view") {
          if (!currentModule.view) {
            currentModule.edit = false;
            currentModule.create = false;
            currentModule.delete = false;
            const subs = { ...(currentModule.subcategories || {}) };
            Object.keys(subs).forEach((k) => {
              subs[k] = false;
            });
            currentModule.subcategories = subs;
          } else {
            const modDef = COMPLETE_MODULE_DEFINITIONS.find((m) => m.key === moduleKey);
            const subs = { ...(currentModule.subcategories || {}) };
            modDef?.subcategories.forEach((s) => {
              subs[s.key] = true;
            });
            currentModule.subcategories = subs;
          }
        }

        if (actionKey !== "view" && currentModule[actionKey]) {
          currentModule.view = true;
        }

        return {
          ...g,
          permissions: {
            ...g.permissions,
            [moduleKey]: currentModule,
          },
        };
      })
    );
    setHasUnsavedChanges(true);
  }

  function toggleGroupSubcategory(moduleKey: ModuleKey, subKey: string) {
    if (!selectedGroup) return;
    if (selectedGroup.id === "superadmin") {
      toast.warning("El grupo Superadmin cuenta con acceso total fijo.");
      return;
    }

    setGroups((prev) =>
      prev.map((g) => {
        if (g.id !== selectedGroup.id) return g;
        const currentModule = {
          ...(g.permissions[moduleKey] || { view: false, edit: false, create: false, delete: false, subcategories: {} }),
        };
        const currentSubs = { ...(currentModule.subcategories || {}) };
        currentSubs[subKey] = !currentSubs[subKey];
        currentModule.subcategories = currentSubs;

        if (Object.values(currentSubs).some(Boolean)) {
          currentModule.view = true;
        }

        return {
          ...g,
          permissions: {
            ...g.permissions,
            [moduleKey]: currentModule,
          },
        };
      })
    );
    setHasUnsavedChanges(true);
  }

  // ── Mutadores para Modo PERSONAL (HÍBRIDO) ──
  function setPersonalActionOverride(moduleKey: ModuleKey, actionKey: PermissionActionKey, value: boolean | undefined) {
    if (!selectedAgentEmailNorm || !selectedAgentBaseGroup) return;
    if (selectedAgent?.rol === "superadmin") {
      toast.warning("Un Superadmin tiene acceso total protegido.");
      return;
    }

    const baseMod = selectedAgentBaseGroup.permissions[moduleKey];
    const baseVal = Boolean(baseMod?.[actionKey]);
    const normalizedVal = value === baseVal ? undefined : value;

    setUserOverrides((prev) => {
      const next = { ...prev };
      const curUser = { ...(next[selectedAgentEmailNorm] || {}) };
      const curPerms = { ...(curUser.permissions || {}) };
      const curMod = { ...(curPerms[moduleKey] || {}) };

      if (normalizedVal === undefined) {
        delete curMod[actionKey];
      } else {
        curMod[actionKey] = normalizedVal;
        if (actionKey !== "view" && normalizedVal === true && baseMod?.view === false && curMod.view === undefined) {
          curMod.view = true;
        }
      }

      const hasSubs = Boolean(curMod.subcategories && Object.keys(curMod.subcategories).length > 0);
      if (
        curMod.view === undefined &&
        curMod.edit === undefined &&
        curMod.create === undefined &&
        curMod.delete === undefined &&
        !hasSubs
      ) {
        delete curPerms[moduleKey];
      } else {
        curPerms[moduleKey] = curMod;
      }

      if (Object.keys(curPerms).length === 0) {
        delete next[selectedAgentEmailNorm];
      } else {
        next[selectedAgentEmailNorm] = { ...curUser, permissions: curPerms, updatedAt: new Date().toISOString() };
      }
      return next;
    });
    setHasUnsavedChanges(true);
  }

  function cyclePersonalActionOverride(moduleKey: ModuleKey, actionKey: PermissionActionKey) {
    if (!selectedAgentBaseGroup) return;
    const baseVal = Boolean(selectedAgentBaseGroup.permissions[moduleKey]?.[actionKey]);
    const curOverride = selectedAgentOverride?.permissions?.[moduleKey]?.[actionKey];
    // 1 clic -> excepción contraria al rol; 2do clic -> vuelve a Heredar del rol
    const nextVal = curOverride === undefined ? !baseVal : undefined;
    setPersonalActionOverride(moduleKey, actionKey, nextVal);
  }

  function setPersonalSubcategoryOverride(moduleKey: ModuleKey, subKey: string, value: boolean | undefined) {
    if (!selectedAgentEmailNorm || !selectedAgentBaseGroup) return;
    if (selectedAgent?.rol === "superadmin") {
      toast.warning("Un Superadmin tiene acceso total protegido.");
      return;
    }

    const baseMod = selectedAgentBaseGroup.permissions[moduleKey];
    const baseSub = baseMod?.subcategories?.[subKey] ?? Boolean(baseMod?.view);
    const normalizedVal = value === baseSub ? undefined : value;

    setUserOverrides((prev) => {
      const next = { ...prev };
      const curUser = { ...(next[selectedAgentEmailNorm] || {}) };
      const curPerms = { ...(curUser.permissions || {}) };
      const curMod = { ...(curPerms[moduleKey] || {}) };
      const curSubs = { ...(curMod.subcategories || {}) };

      if (normalizedVal === undefined) {
        delete curSubs[subKey];
      } else {
        curSubs[subKey] = normalizedVal;
      }

      if (Object.keys(curSubs).length > 0) {
        curMod.subcategories = curSubs;
      } else {
        delete curMod.subcategories;
      }

      if (
        curMod.view === undefined &&
        curMod.edit === undefined &&
        curMod.create === undefined &&
        curMod.delete === undefined &&
        !curMod.subcategories
      ) {
        delete curPerms[moduleKey];
      } else {
        curPerms[moduleKey] = curMod;
      }

      if (Object.keys(curPerms).length === 0) {
        delete next[selectedAgentEmailNorm];
      } else {
        next[selectedAgentEmailNorm] = { ...curUser, permissions: curPerms, updatedAt: new Date().toISOString() };
      }
      return next;
    });
    setHasUnsavedChanges(true);
  }

  function resetSelectedAgentOverrides() {
    if (!selectedAgentEmailNorm) return;
    setUserOverrides((prev) => {
      const next = { ...prev };
      delete next[selectedAgentEmailNorm];
      return next;
    });
    setHasUnsavedChanges(true);
    toast.info("Excepciones personales limpiadas (recuerda Guardar Cambios)");
  }

  async function handleSaveAll() {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/permission-groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groups, userOverrides }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Error al guardar cambios");
      if (data.userOverrides) setUserOverrides(data.userOverrides);
      setHasUnsavedChanges(false);
      toast.success("Matriz híbrida de roles y permisos personales guardada");
    } catch (e: any) {
      toast.error("Error al guardar", { description: e.message });
    } finally {
      setSaving(false);
    }
  }

  function handleCreateGroup() {
    if (!newGroupName.trim()) {
      toast.error("El nombre del grupo es obligatorio");
      return;
    }
    const newId =
      newGroupName.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-") +
      "-" +
      Date.now().toString().slice(-4);

    const initialPermissions: any = {};
    COMPLETE_MODULE_DEFINITIONS.forEach((m) => {
      const subs: Record<string, boolean> = {};
      m.subcategories.forEach((s) => {
        subs[s.key] = false;
      });
      initialPermissions[m.key] = {
        view: false,
        edit: false,
        create: false,
        delete: false,
        subcategories: subs,
      };
    });

    const newGroup: PermissionGroup = {
      id: newId,
      name: newGroupName.trim(),
      description: newGroupDesc.trim() || "Grupo personalizado",
      isSystem: false,
      permissions: initialPermissions,
    };

    setGroups((prev) => [...prev, newGroup]);
    setSelectedGroupId(newId);
    setScopeMode("roles");
    setIsCreating(false);
    setNewGroupName("");
    setNewGroupDesc("");
    setHasUnsavedChanges(true);
    toast.success(`Grupo "${newGroup.name}" creado`);
  }

  function handleDeleteGroup(id: string) {
    if (["superadmin", "admin", "tecnico"].includes(id)) {
      toast.error("No se pueden eliminar los roles base del sistema");
      return;
    }
    setGroups((prev) => prev.filter((g) => g.id !== id));
    if (selectedGroupId === id) {
      setSelectedGroupId("admin");
    }
    setHasUnsavedChanges(true);
    toast.success("Grupo eliminado (recuerda guardar)");
  }

  async function handleAssignMember(emailToAssign: string, targetGroupId: string) {
    if (!emailToAssign) return;
    try {
      const res = await fetch("/api/admin/permission-groups/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailToAssign, groupId: targetGroupId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error al asignar rol");

      const targetLower = normalizePermissionEmail(emailToAssign);
      setAgents((prev) =>
        prev.map((a) => (normalizePermissionEmail(a.email) === targetLower ? { ...a, rol: targetGroupId } : a))
      );
      setAssigningAgent("");
      const roleLabel = groups.find((g) => g.id === targetGroupId)?.name || targetGroupId;
      toast.success(`Rol actualizado a ${roleLabel}`);
    } catch (e: any) {
      toast.error("Error al asignar rol", { description: e.message });
    }
  }

  // Cálculo filtrado de módulos y subcategorías según búsqueda + modo de filtro
  const qNorm = searchQuery.trim().toLowerCase();
  const activePermissionsSource =
    scopeMode === "roles" ? selectedGroup?.permissions : selectedAgentEffectivePerms;

  const visibleModules = React.useMemo(() => {
    if (!activePermissionsSource) return [];

    return COMPLETE_MODULE_DEFINITIONS.map((mod) => {
      const modPerms = activePermissionsSource[mod.key] || {
        view: false,
        edit: false,
        create: false,
        delete: false,
        subcategories: {},
      };
      const baseMod = selectedAgentBaseGroup?.permissions[mod.key];
      const ovMod = selectedAgentOverride?.permissions?.[mod.key];

      const moduleMatchesText =
        !qNorm ||
        mod.label.toLowerCase().includes(qNorm) ||
        mod.desc.toLowerCase().includes(qNorm);

      const matchingSubs = mod.subcategories.filter((sub) => {
        const subEffective = modPerms.subcategories?.[sub.key] ?? modPerms.view;
        const subOv = ovMod?.subcategories?.[sub.key];
        if (filterMode === "active" && !subEffective) return false;
        if (filterMode === "overrides" && scopeMode === "personal" && subOv === undefined) return false;
        if (!qNorm || moduleMatchesText) return true;
        return sub.label.toLowerCase().includes(qNorm) || sub.desc.toLowerCase().includes(qNorm);
      });

      const hasActionOverride =
        ovMod &&
        (ovMod.view !== undefined ||
          ovMod.edit !== undefined ||
          ovMod.create !== undefined ||
          ovMod.delete !== undefined);

      const modActiveCount = mod.subcategories.filter(
        (s) => modPerms.subcategories?.[s.key] ?? modPerms.view
      ).length;

      let plusCount = 0;
      let minusCount = 0;
      if (scopeMode === "personal" && ovMod) {
        for (const ak of ["view", "edit", "create", "delete"] as PermissionActionKey[]) {
          if (ovMod[ak] === true) plusCount++;
          if (ovMod[ak] === false) minusCount++;
        }
        if (ovMod.subcategories) {
          for (const v of Object.values(ovMod.subcategories)) {
            if (v === true) plusCount++;
            if (v === false) minusCount++;
          }
        }
      }

      if (qNorm && !moduleMatchesText && matchingSubs.length === 0) return null;
      if (filterMode === "active" && !modPerms.view && modActiveCount === 0) return null;
      if (filterMode === "overrides" && scopeMode === "personal" && !hasActionOverride && matchingSubs.length === 0) {
        return null;
      }

      return {
        mod,
        modPerms,
        baseMod,
        ovMod,
        subsToRender: matchingSubs,
        modActiveCount,
        plusCount,
        minusCount,
      };
    }).filter(Boolean) as Array<{
      mod: ModuleDef;
      modPerms: PermissionGroup["permissions"][ModuleKey];
      baseMod?: PermissionGroup["permissions"][ModuleKey];
      ovMod?: { view?: boolean; edit?: boolean; create?: boolean; delete?: boolean; subcategories?: Record<string, boolean> };
      subsToRender: SubcategoryDef[];
      modActiveCount: number;
      plusCount: number;
      minusCount: number;
    }>;
  }, [activePermissionsSource, selectedAgentBaseGroup, selectedAgentOverride, qNorm, filterMode, scopeMode]);

  const personalStats = React.useMemo(() => {
    if (scopeMode !== "personal" || !selectedAgentEffectivePerms || !selectedAgentBaseGroup) {
      return { activeSubs: 0, totalSubs: 0, grants: 0, blocks: 0 };
    }
    let activeSubs = 0;
    let totalSubs = 0;
    let grants = 0;
    let blocks = 0;
    for (const mod of COMPLETE_MODULE_DEFINITIONS) {
      const eff = selectedAgentEffectivePerms[mod.key];
      const ov = selectedAgentOverride?.permissions?.[mod.key];
      totalSubs += mod.subcategories.length;
      for (const s of mod.subcategories) {
        if (eff?.subcategories?.[s.key] ?? eff?.view) activeSubs++;
      }
      if (ov) {
        for (const ak of ["view", "edit", "create", "delete"] as PermissionActionKey[]) {
          if (ov[ak] === true) grants++;
          if (ov[ak] === false) blocks++;
        }
        if (ov.subcategories) {
          for (const v of Object.values(ov.subcategories)) {
            if (v === true) grants++;
            if (v === false) blocks++;
          }
        }
      }
    }
    return { activeSubs, totalSubs, grants, blocks };
  }, [scopeMode, selectedAgentEffectivePerms, selectedAgentBaseGroup, selectedAgentOverride]);

  if (loading) {
    return (
      <div className="py-16 text-center text-muted-foreground flex flex-col items-center justify-center gap-2">
        <Loader2 className="h-5 w-5 animate-spin text-brand-500" />
        <p className="text-xs font-semibold">Cargando matriz híbrida de roles y permisos...</p>
      </div>
    );
  }

  return (
    <div className="p-3 sm:p-5 space-y-4 animate-in fade-in-50 duration-150">
      {/* ── BARRA SUPERIOR COMPACTA ── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-border/60">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-brand-600/12 border border-brand-500/25 text-brand-500 grid place-items-center shrink-0">
            <Shield className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-black text-foreground tracking-tight">
                Matriz Híbrida de Roles y Permisos
              </h3>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-500/10 text-violet-400 border border-violet-500/25">
                <Sparkles className="h-2.5 w-2.5" /> Rol + Excepciones Personales
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground truncate">
              Define permisos base por rol o sobrescribe accesos puntuales por persona sin duplicar grupos.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Selector de Alcance */}
          <div className="inline-flex items-center rounded-xl bg-muted/40 border border-border/70 p-0.5">
            <button
              type="button"
              onClick={() => {
                setScopeMode("roles");
                if (filterMode === "overrides") setFilterMode("all");
              }}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer",
                scopeMode === "roles"
                  ? "bg-background text-foreground shadow-2xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <ShieldCheck className="h-3.5 w-3.5 text-brand-500" />
              <span>Por Rol</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-muted text-muted-foreground font-semibold">
                {groups.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setScopeMode("personal")}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer",
                scopeMode === "personal"
                  ? "bg-background text-foreground shadow-2xs border border-border/60"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <UserCog className="h-3.5 w-3.5 text-violet-400" />
              <span>Personal</span>
              {totalPeopleWithOverrides > 0 && (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-violet-500/20 text-violet-400 font-bold">
                  {totalPeopleWithOverrides}
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={handleSaveAll}
            disabled={saving}
            className={cn(
              "flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer disabled:opacity-50",
              hasUnsavedChanges
                ? "bg-amber-600 hover:bg-amber-500 text-white ring-2 ring-amber-500/30"
                : "bg-brand-600 hover:bg-brand-700 text-white"
            )}
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            <span>{saving ? "Guardando..." : hasUnsavedChanges ? "Guardar Cambios *" : "Guardar"}</span>
          </button>
        </div>
      </div>

      {/* ── ÁREA DE TRABAJO COMPACTA (3 + 9 COLS) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* ── COLUMNA IZQUIERDA: SELECTOR DE ROLES O COLABORADORES ── */}
        <aside className="lg:col-span-3 space-y-2.5 lg:sticky lg:top-3">
          {scopeMode === "roles" ? (
            <>
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                  Roles y Grupos
                </span>
                <button
                  type="button"
                  onClick={() => setIsCreating((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-brand-500 hover:text-brand-400 transition-colors cursor-pointer"
                >
                  <Plus className="h-3 w-3" /> Nuevo
                </button>
              </div>

              {isCreating && (
                <div className="p-2.5 rounded-xl border border-brand-500/35 bg-card space-y-2 animate-in fade-in-50">
                  <input
                    type="text"
                    placeholder="Nombre (ej: Garantías / N2)"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-border bg-background focus:outline-none focus:ring-1 focus:ring-brand-500"
                  />
                  <input
                    type="text"
                    placeholder="Descripción breve"
                    value={newGroupDesc}
                    onChange={(e) => setNewGroupDesc(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-border bg-background focus:outline-none focus:ring-1 focus:ring-brand-500"
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setIsCreating(false)}
                      className="px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleCreateGroup}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-brand-600 text-white hover:bg-brand-700 cursor-pointer"
                    >
                      Crear
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5">
                {groups.map((group) => {
                  const isSelected = group.id === selectedGroup?.id;
                  const count = humanAgents.filter((a) => a.rol === group.id).length;
                  return (
                    <div
                      key={group.id}
                      onClick={() => setSelectedGroupId(group.id)}
                      className={cn(
                        "px-3 py-2 rounded-xl border cursor-pointer transition-all flex items-center justify-between gap-2 group",
                        isSelected
                          ? "bg-brand-600/12 border-brand-500/45 shadow-2xs"
                          : "bg-muted/25 border-border/50 hover:bg-muted/55"
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {group.id === "superadmin" && <Lock className="h-3 w-3 text-rose-400 shrink-0" />}
                          <p className={cn("text-xs font-bold truncate", isSelected ? "text-brand-400" : "text-foreground")}>
                            {group.name}
                          </p>
                        </div>
                        <p className="text-[10px] text-muted-foreground truncate mt-0.5">{group.description}</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground font-bold tabular-nums">
                          {count}
                        </span>
                        {!group.isSystem && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteGroup(group.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-500/10 text-muted-foreground hover:text-red-500 transition-all cursor-pointer"
                            title="Eliminar grupo"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                  Colaboradores ({humanAgents.length})
                </span>
                {totalPeopleWithOverrides > 0 && (
                  <span className="text-[10px] font-bold text-violet-400">
                    {totalPeopleWithOverrides} con excep.
                  </span>
                )}
              </div>

              <div className="relative">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={personSearch}
                  onChange={(e) => setPersonSearch(e.target.value)}
                  placeholder="Filtrar persona o rol..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs rounded-xl border border-border/70 bg-background focus:outline-none focus:ring-1 focus:ring-brand-500"
                />
                {personSearch && (
                  <button
                    type="button"
                    onClick={() => setPersonSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5 max-h-[420px] lg:max-h-[64vh] overflow-y-auto pr-0.5">
                {filteredAgentsList.map((a) => {
                  const norm = normalizePermissionEmail(a.email);
                  const isSelected = norm === selectedAgentEmailNorm;
                  const ovCount = countUserOverrides(userOverrides[norm]);
                  const roleName = groups.find((g) => g.id === a.rol)?.name || a.rol;
                  const dispName = getAgentDisplayName(a);
                  const avatarSrc = toCachedMediaUrl(a.avatar_url);

                  return (
                    <button
                      key={a.email}
                      type="button"
                      onClick={() => setSelectedAgentEmail(norm)}
                      className={cn(
                        "w-full px-2.5 py-2 rounded-xl border text-left transition-all flex items-center gap-2.5 cursor-pointer",
                        isSelected
                          ? "bg-violet-500/12 border-violet-500/45 shadow-2xs"
                          : "bg-muted/20 border-border/50 hover:bg-muted/50"
                      )}
                    >
                      {avatarSrc ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={avatarSrc} alt={dispName} className="h-7 w-7 rounded-full object-cover shrink-0 border border-border" />
                      ) : (
                        <div className="h-7 w-7 rounded-full bg-brand-500/15 text-brand-400 grid place-items-center text-[10px] font-black shrink-0">
                          {dispName.substring(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className={cn("text-xs font-bold truncate", isSelected ? "text-violet-300" : "text-foreground")}>
                          {dispName}
                        </p>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="text-[10px] text-muted-foreground truncate">{roleName}</span>
                          {ovCount > 0 && (
                            <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-violet-500/20 text-violet-300 font-bold shrink-0">
                              {ovCount} excep.
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </aside>

        {/* ── COLUMNA DERECHA: CONTEXTO + MATRIZ COMPACTA ── */}
        <section className="lg:col-span-9 space-y-3 min-w-0">
          {/* Tarjeta de Contexto Compacta */}
          {scopeMode === "roles" && selectedGroup && (
            <div className="rounded-xl border border-border/60 bg-muted/20 p-3 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-xs font-black uppercase tracking-wider text-foreground">
                      Rol: <span className="text-brand-400">{selectedGroup.name}</span>
                    </h4>
                    {selectedGroup.id === "superadmin" && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20">
                        Acceso Total Fijo
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowMembersPanel((v) => !v)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-background border border-border/70 text-foreground hover:border-brand-500/40 cursor-pointer"
                    >
                      <Users className="h-3 w-3 text-brand-400" />
                      <span>{groupMembers.length} miembros</span>
                      {showMembersPanel ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">{selectedGroup.description}</p>
                </div>

                {/* Asignación rápida inline */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <select
                    value={assigningAgent}
                    onChange={(e) => setAssigningAgent(e.target.value)}
                    className="px-2 py-1.5 text-[11px] rounded-lg border border-border bg-background text-foreground focus:outline-none max-w-[190px]"
                  >
                    <option value="">+ Agregar miembro...</option>
                    {availableAgents.map((a) => (
                      <option key={a.email} value={a.email}>
                        {getAgentDisplayName(a)} ({a.rol})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => handleAssignMember(assigningAgent, selectedGroup.id)}
                    disabled={!assigningAgent}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-bold transition-all disabled:opacity-40 cursor-pointer"
                  >
                    <UserPlus className="h-3 w-3" /> Asignar
                  </button>
                </div>
              </div>

              {showMembersPanel && (
                <div className="pt-2 border-t border-border/50 flex flex-wrap gap-1.5 animate-in fade-in-50">
                  {groupMembers.length === 0 ? (
                    <span className="text-[11px] text-muted-foreground">Sin miembros asignados.</span>
                  ) : (
                    groupMembers.map((member) => {
                      const name = getAgentDisplayName(member);
                      const isProtected = member.rol === "superadmin" && !isSuperadmin;
                      return (
                        <div
                          key={member.email}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border/60 bg-background text-[11px] font-medium"
                        >
                          <span className="font-semibold text-foreground">{name}</span>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedAgentEmail(normalizePermissionEmail(member.email));
                              setScopeMode("personal");
                            }}
                            className="text-[10px] text-violet-400 hover:underline ml-0.5 cursor-pointer"
                            title="Editar excepciones personales"
                          >
                            Personal
                          </button>
                          {!isProtected && selectedGroup.id !== "tecnico" && (
                            <button
                              type="button"
                              onClick={() => handleAssignMember(member.email, "tecnico")}
                              className="text-muted-foreground hover:text-red-500 p-0.5 rounded transition-colors cursor-pointer"
                              title="Mover a Soporte Avanzado"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}

          {scopeMode === "personal" && selectedAgent && (
            <div className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-full bg-violet-500/20 text-violet-300 grid place-items-center text-xs font-black shrink-0 border border-violet-500/30">
                  {getAgentDisplayName(selectedAgent).substring(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-xs sm:text-sm font-bold text-foreground truncate">
                      {getAgentDisplayName(selectedAgent)}
                    </h4>
                    <span className="text-[10px] text-muted-foreground truncate">{selectedAgent.email}</span>
                  </div>
                  <div className="flex items-center gap-2 mt-1 flex-wrap text-[10px] font-semibold">
                    <span className="px-1.5 py-0.5 rounded bg-muted text-foreground">
                      {personalStats.activeSubs}/{personalStats.totalSubs} funciones activas
                    </span>
                    {personalStats.grants > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
                        +{personalStats.grants} otorgados
                      </span>
                    )}
                    {personalStats.blocks > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/25">
                        −{personalStats.blocks} bloqueados
                      </span>
                    )}
                    {personalStats.grants === 0 && personalStats.blocks === 0 && (
                      <span className="text-muted-foreground">Hereda 100% de su rol base</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground">Rol base:</span>
                  <select
                    value={selectedAgent.rol}
                    disabled={selectedAgent.rol === "superadmin" && !isSuperadmin}
                    onChange={(e) => handleAssignMember(selectedAgent.email, e.target.value)}
                    className="px-2 py-1 text-xs font-semibold rounded-lg border border-border bg-background text-foreground focus:outline-none disabled:opacity-50"
                  >
                    {groups.map((g) => (
                      <option
                        key={g.id}
                        value={g.id}
                        disabled={g.id === "superadmin" && !isSuperadmin}
                      >
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedAgent.rol !== "superadmin" && (personalStats.grants > 0 || personalStats.blocks > 0) && (
                  <button
                    type="button"
                    onClick={resetSelectedAgentOverrides}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-background hover:bg-muted text-[11px] font-semibold text-foreground transition-colors cursor-pointer"
                    title="Eliminar todas las excepciones personales y volver al rol base"
                  >
                    <RotateCcw className="h-3 w-3" /> Restaurar al rol
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ── BARRA DE HERRAMIENTAS DE LA MATRIZ + TABLA COMPACTA ── */}
          <div className="rounded-xl border border-border/60 bg-card overflow-hidden">
            <div className="px-3 py-2.5 border-b border-border/60 bg-muted/25 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="relative flex-1 max-w-sm">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar módulo o subfunción..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-border/70 bg-background focus:outline-none focus:ring-1 focus:ring-brand-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <div className="inline-flex items-center rounded-lg border border-border/60 bg-background p-0.5">
                  <button
                    type="button"
                    onClick={() => setFilterMode("all")}
                    className={cn(
                      "px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer",
                      filterMode === "all" ? "bg-brand-600 text-white" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode("active")}
                    className={cn(
                      "px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer",
                      filterMode === "active" ? "bg-brand-600 text-white" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    Activos
                  </button>
                  {scopeMode === "personal" && (
                    <button
                      type="button"
                      onClick={() => setFilterMode("overrides")}
                      className={cn(
                        "px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer",
                        filterMode === "overrides" ? "bg-violet-600 text-white" : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      Excepciones
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setAllExpanded(Object.values(expandedModules).filter(Boolean).length < visibleModules.length)
                  }
                  className="px-2 py-1 rounded-lg border border-border/60 bg-background hover:bg-muted text-[10px] font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {Object.values(expandedModules).filter(Boolean).length >= visibleModules.length && visibleModules.length > 0
                    ? "Colapsar"
                    : "Expandir todo"}
                </button>
              </div>
            </div>

            {scopeMode === "personal" && selectedAgent?.rol !== "superadmin" && (
              <div className="px-3 py-1.5 bg-muted/15 border-b border-border/40 flex flex-wrap items-center gap-3 text-[10px] text-muted-foreground">
                <span className="font-bold text-foreground/80">Leyenda híbrida:</span>
                <span className="inline-flex items-center gap-1">
                  <span className="px-1.5 py-0.2 rounded bg-muted border border-border text-foreground font-bold">R</span>
                  Heredado del rol
                </span>
                <span className="inline-flex items-center gap-1 text-emerald-500">
                  <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/40 font-bold">+Sí</span>
                  Otorgado personal
                </span>
                <span className="inline-flex items-center gap-1 text-rose-500">
                  <span className="px-1.5 py-0.2 rounded bg-rose-500/15 border border-rose-500/40 font-bold">−No</span>
                  Bloqueado personal
                </span>
              </div>
            )}

            {visibleModules.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted-foreground">
                No hay módulos o permisos que coincidan con el filtro actual.
              </div>
            ) : (
              <>
                {/* ── MÓVIL (< md) COMPACTO ── */}
                <div className="md:hidden divide-y divide-border/40">
                  {visibleModules.map(({ mod, modPerms, baseMod, ovMod, subsToRender, modActiveCount, plusCount, minusCount }) => {
                    const isExpanded = Boolean(expandedModules[mod.key]) || Boolean(qNorm && subsToRender.length > 0);
                    return (
                      <div key={`mob-${mod.key}`} className="p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => toggleAccordion(mod.key)}
                            className="flex items-center gap-2 text-left min-w-0 flex-1"
                          >
                            <div className={cn("h-7 w-7 rounded-lg border grid place-items-center shrink-0", mod.color)}>
                              <mod.icon className="h-3.5 w-3.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="font-bold text-foreground text-xs truncate">{mod.label}</p>
                                <span className="text-[10px] text-muted-foreground font-semibold">
                                  {modActiveCount}/{mod.subcategories.length}
                                </span>
                                {plusCount > 0 && <span className="text-[9px] text-emerald-400 font-bold">+{plusCount}</span>}
                                {minusCount > 0 && <span className="text-[9px] text-rose-400 font-bold">−{minusCount}</span>}
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleAccordion(mod.key)}
                            className="p-1.5 rounded-lg bg-muted/40 text-muted-foreground shrink-0"
                          >
                            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </button>
                        </div>

                        <div className="grid grid-cols-4 gap-1.5">
                          {ACTION_COLUMNS.map((col) => (
                            <div key={col.key} className="flex flex-col items-center gap-1 p-1.5 rounded-lg bg-muted/20 border border-border/40">
                              <span className="text-[9px] font-bold uppercase text-muted-foreground">{col.short}</span>
                              {scopeMode === "roles" ? (
                                <BinaryTogglePill
                                  checked={Boolean(modPerms[col.key])}
                                  disabled={isEditingLocked}
                                  label={col.label}
                                  onClick={() => toggleGroupPerm(mod.key, col.key)}
                                />
                              ) : (
                                <TriStateActionButton
                                  baseValue={Boolean(baseMod?.[col.key])}
                                  overrideValue={ovMod?.[col.key]}
                                  effectiveValue={Boolean(modPerms[col.key])}
                                  disabled={isEditingLocked}
                                  onCycle={() => cyclePersonalActionOverride(mod.key, col.key)}
                                />
                              )}
                            </div>
                          ))}
                        </div>

                        {isExpanded && subsToRender.length > 0 && (
                          <div className="pt-1.5 space-y-1.5 border-l-2 border-brand-500/35 pl-2.5">
                            {subsToRender.map((sub) => {
                              const effVal = modPerms.subcategories?.[sub.key] ?? modPerms.view;
                              const baseVal = baseMod?.subcategories?.[sub.key] ?? Boolean(baseMod?.view);
                              const ovVal = ovMod?.subcategories?.[sub.key];

                              return (
                                <div
                                  key={sub.key}
                                  onClick={() => {
                                    if (scopeMode === "roles") toggleGroupSubcategory(mod.key, sub.key);
                                  }}
                                  className={cn(
                                    "flex items-center justify-between gap-2 p-2 rounded-lg border text-xs",
                                    effVal
                                      ? "bg-brand-500/8 border-brand-500/25"
                                      : "bg-muted/15 border-border/40",
                                    scopeMode === "roles" && "cursor-pointer"
                                  )}
                                >
                                  <div className="min-w-0 flex-1">
                                    <p className="font-semibold text-[11px] leading-tight text-foreground">{sub.label}</p>
                                    <p className="text-[10px] text-muted-foreground leading-tight mt-0.5 line-clamp-2">{sub.desc}</p>
                                  </div>
                                  {scopeMode === "roles" ? (
                                    <BinaryTogglePill
                                      checked={effVal}
                                      disabled={isEditingLocked}
                                      onClick={() => {}}
                                    />
                                  ) : (
                                    <TriStateSegmented
                                      baseValue={baseVal}
                                      overrideValue={ovVal}
                                      disabled={isEditingLocked}
                                      onChange={(v) => setPersonalSubcategoryOverride(mod.key, sub.key, v)}
                                    />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* ── DESKTOP (>= md) TABLA DENSA Y LIMPIA ── */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border/50 bg-muted/15 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        <th className="py-2 px-3">Módulo / Sección</th>
                        {ACTION_COLUMNS.map((col) => (
                          <th key={col.key} className="py-2 px-2 text-center w-[72px]">
                            {col.short}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {visibleModules.map(({ mod, modPerms, baseMod, ovMod, subsToRender, modActiveCount, plusCount, minusCount }) => {
                        const isExpanded = Boolean(expandedModules[mod.key]) || Boolean(qNorm && subsToRender.length > 0);
                        return (
                          <React.Fragment key={mod.key}>
                            <tr className={cn("transition-colors", isExpanded ? "bg-muted/25" : "hover:bg-muted/15")}>
                              <td className="py-2 px-3">
                                <div className="flex items-center gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => toggleAccordion(mod.key)}
                                    className="p-1 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                                    title="Desplegar subfunciones"
                                  >
                                    {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                  </button>
                                  <div className={cn("h-7 w-7 rounded-lg border grid place-items-center shrink-0", mod.color)}>
                                    <mod.icon className="h-3.5 w-3.5" />
                                  </div>
                                  <div
                                    className="min-w-0 flex-1 cursor-pointer"
                                    onClick={() => toggleAccordion(mod.key)}
                                    title={mod.desc}
                                  >
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <p className="font-bold text-foreground text-xs">{mod.label}</p>
                                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-muted text-muted-foreground font-semibold tabular-nums">
                                        {modActiveCount}/{mod.subcategories.length}
                                      </span>
                                      {plusCount > 0 && (
                                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-400 font-bold">
                                          +{plusCount}
                                        </span>
                                      )}
                                      {minusCount > 0 && (
                                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-400 font-bold">
                                          −{minusCount}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[10px] text-muted-foreground truncate max-w-xl">{mod.desc}</p>
                                  </div>
                                </div>
                              </td>

                              {ACTION_COLUMNS.map((col) => (
                                <td key={col.key} className="py-2 px-2 text-center">
                                  {scopeMode === "roles" ? (
                                    <BinaryTogglePill
                                      checked={Boolean(modPerms[col.key])}
                                      disabled={isEditingLocked}
                                      label={col.label}
                                      onClick={() => toggleGroupPerm(mod.key, col.key)}
                                    />
                                  ) : (
                                    <TriStateActionButton
                                      baseValue={Boolean(baseMod?.[col.key])}
                                      overrideValue={ovMod?.[col.key]}
                                      effectiveValue={Boolean(modPerms[col.key])}
                                      disabled={isEditingLocked}
                                      onCycle={() => cyclePersonalActionOverride(mod.key, col.key)}
                                    />
                                  )}
                                </td>
                              ))}
                            </tr>

                            {isExpanded && subsToRender.length > 0 && (
                              <tr className="bg-muted/10">
                                <td colSpan={5} className="p-2 pl-10 border-b border-border/40">
                                  <div className="p-2.5 rounded-xl border border-border/50 bg-background/70 grid grid-cols-1 xl:grid-cols-2 gap-1.5">
                                    {subsToRender.map((sub) => {
                                      const effVal = modPerms.subcategories?.[sub.key] ?? modPerms.view;
                                      const baseVal = baseMod?.subcategories?.[sub.key] ?? Boolean(baseMod?.view);
                                      const ovVal = ovMod?.subcategories?.[sub.key];

                                      return (
                                        <div
                                          key={sub.key}
                                          onClick={() => {
                                            if (scopeMode === "roles" && !isEditingLocked) {
                                              toggleGroupSubcategory(mod.key, sub.key);
                                            }
                                          }}
                                          title={sub.desc}
                                          className={cn(
                                            "flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border transition-all",
                                            scopeMode === "personal" && ovVal === true
                                              ? "bg-emerald-500/8 border-emerald-500/35"
                                              : scopeMode === "personal" && ovVal === false
                                              ? "bg-rose-500/8 border-rose-500/35"
                                              : effVal
                                              ? "bg-brand-500/8 border-brand-500/25"
                                              : "bg-muted/15 border-border/40 hover:bg-muted/35",
                                            scopeMode === "roles" && !isEditingLocked && "cursor-pointer"
                                          )}
                                        >
                                          <div className="min-w-0 flex-1">
                                            <p
                                              className={cn(
                                                "text-[11px] font-bold leading-tight truncate",
                                                ovVal === true
                                                  ? "text-emerald-400"
                                                  : ovVal === false
                                                  ? "text-rose-400"
                                                  : effVal
                                                  ? "text-foreground"
                                                  : "text-muted-foreground"
                                              )}
                                            >
                                              {sub.label}
                                            </p>
                                            <p className="text-[10px] text-muted-foreground leading-tight mt-0.5 line-clamp-1">
                                              {sub.desc}
                                            </p>
                                          </div>

                                          {scopeMode === "roles" ? (
                                            <BinaryTogglePill
                                              checked={effVal}
                                              disabled={isEditingLocked}
                                              onClick={() => {}}
                                            />
                                          ) : (
                                            <TriStateSegmented
                                              baseValue={baseVal}
                                              overrideValue={ovVal}
                                              disabled={isEditingLocked}
                                              onChange={(v) => setPersonalSubcategoryOverride(mod.key, sub.key, v)}
                                            />
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
