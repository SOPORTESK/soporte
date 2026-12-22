export interface GroupPermissions {
  view: boolean;
  edit: boolean;
  create: boolean;
  delete: boolean;
  subcategories?: Record<string, boolean>;
}

export type PermissionActionKey = "view" | "edit" | "create" | "delete";

export interface ModulePermissionOverride {
  view?: boolean;
  edit?: boolean;
  create?: boolean;
  delete?: boolean;
  subcategories?: Record<string, boolean>;
}

export type ModuleKey = keyof PermissionGroup["permissions"];

export interface UserPermissionOverride {
  permissions?: Partial<Record<ModuleKey, ModulePermissionOverride>>;
  updatedAt?: string;
  updatedBy?: string;
}

export type UserPermissionOverridesMap = Record<string, UserPermissionOverride>;

export interface PermissionGroup {
  id: string;
  name: string;
  description: string;
  isSystem?: boolean;
  permissions: {
    team: GroupPermissions;
    inbox: GroupPermissions;
    stats: GroupPermissions;
    activity: GroupPermissions;
    garantias: GroupPermissions;
    inventory: GroupPermissions;
    manuals: GroupPermissions;
    ai: GroupPermissions;
    settings: GroupPermissions;
  };
}

export const ALL_PERMISSION_MODULE_KEYS: ModuleKey[] = [
  "team",
  "inbox",
  "stats",
  "activity",
  "garantias",
  "inventory",
  "manuals",
  "ai",
  "settings",
];

export const DEFAULT_GROUPS: PermissionGroup[] = [
  {
    id: "superadmin",
    name: "Superadmin",
    description: "Acceso total y sin restricciones a todos los módulos y la plataforma.",
    isSystem: true,
    permissions: {
      team: { view: true, edit: true, create: true, delete: true, subcategories: { view_team_list: true, view_agent_profile: true, impersonate_agent: true, add_agent: true, edit_agent: true, reset_password: true, delete_agent: true, manage_groups: true } },
      inbox: { view: true, edit: true, create: true, delete: true, subcategories: { inbox_principal: true, smart_inbox: true, soporte_avanzado: true, mi_gestion: true, supervision_en_vivo: true, supervision_filtrar_tecnico: true, supervision_intervenir_chat: true, supervision_tomar_reasignar: true, supervision_cierre_eliminacion: true, supervision_modo_dios: true, ver_todos_casos: true, responder_mensajes: true, chat_saliente_outbound: true, reasignar_casos: true, notas_internas: true, historial_cliente_drawer: true, cerrar_casos: true, chat_interno_equipo: true, asistente_tecnico_ia: true, web_preview: true, correo_electronico: true } },
      stats: { view: true, edit: true, create: true, delete: true, subcategories: { resumen_general: true, estadisticas_detalladas: true, estadisticas_atencion: true, volumen_mensajes: true, analitica_equipos_fallas: true, analitica_clientes: true, auditoria_matematica_badges: true, exportar_reportes: true } },
      activity: { view: true, edit: true, create: true, delete: true, subcategories: { registro_actividad: true, auditoria_pantalla: true, ranking_apps_sitios: true, categorizar_apps_sitios: true, heatmap_intensidad: true, dictamen_ejecutivo_ia: true, panel_externo_visibilidad: true, panel_externo_gestion: true, agenda_calendario: true, agenda_gestion_global: true, gestion_horas_extras: true, auditoria_pausas_inactividad: true, gestionar_labores_manuales: true, auditor_integridad_datos: true } },
      garantias: { view: true, edit: true, create: true, delete: true, subcategories: { view_garantias: true, create_garantias: true, edit_garantias: true, delete_garantias: true, mis_garantias_modal: true, export_garantias: true, compare_excel: true } },
      inventory: { view: true, edit: true, create: true, delete: true, subcategories: { view_inventory: true, create_edit_models: true, bulk_upload: true, delete_models: true } },
      manuals: { view: true, edit: true, create: true, delete: true, subcategories: { view_manuals: true, upload_manuals: true, delete_manuals: true } },
      ai: { view: true, edit: true, create: true, delete: true, subcategories: { view_ai_panel: true, flujos_bot: true, toggle_ai_modes: true, train_prompt: true, restore_prompt_versions: true, ai_models_config: true } },
      settings: { view: true, edit: true, create: true, delete: true, subcategories: { view_settings: true, gestionar_categorias: true, horarios_jornada: true, google_drive_backup: true, manage_channels: true, whatsapp_qr_connect: true, evolution_api_config: true, edge_functions_status: true, gatekeeper_electron_app: true, danger_zone: true } },
    },
  },
  {
    id: "admin",
    name: "Admin",
    description: "Gestión de equipo, supervisión de chats, métricas, inventario, manuales y canales.",
    isSystem: true,
    permissions: {
      team: { view: true, edit: true, create: true, delete: true, subcategories: { view_team_list: true, view_agent_profile: true, impersonate_agent: true, add_agent: true, edit_agent: true, reset_password: true, delete_agent: true, manage_groups: true } },
      inbox: { view: true, edit: true, create: true, delete: false, subcategories: { inbox_principal: true, smart_inbox: true, soporte_avanzado: true, mi_gestion: true, supervision_en_vivo: true, supervision_filtrar_tecnico: true, supervision_intervenir_chat: true, supervision_tomar_reasignar: true, supervision_cierre_eliminacion: true, supervision_modo_dios: true, ver_todos_casos: true, responder_mensajes: true, chat_saliente_outbound: true, reasignar_casos: true, notas_internas: true, historial_cliente_drawer: true, cerrar_casos: true, chat_interno_equipo: true, asistente_tecnico_ia: true, web_preview: true, correo_electronico: true } },
      stats: { view: true, edit: true, create: true, delete: false, subcategories: { resumen_general: true, estadisticas_detalladas: true, estadisticas_atencion: true, volumen_mensajes: true, analitica_equipos_fallas: true, analitica_clientes: true, auditoria_matematica_badges: true, exportar_reportes: true } },
      activity: { view: true, edit: true, create: true, delete: false, subcategories: { registro_actividad: true, auditoria_pantalla: true, ranking_apps_sitios: true, categorizar_apps_sitios: true, heatmap_intensidad: true, dictamen_ejecutivo_ia: true, panel_externo_visibilidad: true, panel_externo_gestion: true, agenda_calendario: true, agenda_gestion_global: true, gestion_horas_extras: true, auditoria_pausas_inactividad: true, gestionar_labores_manuales: true, auditor_integridad_datos: true } },
      garantias: { view: true, edit: true, create: true, delete: true, subcategories: { view_garantias: true, create_garantias: true, edit_garantias: true, delete_garantias: true, mis_garantias_modal: true, export_garantias: true, compare_excel: true } },
      inventory: { view: true, edit: true, create: true, delete: true, subcategories: { view_inventory: true, create_edit_models: true, bulk_upload: true, delete_models: true } },
      manuals: { view: true, edit: true, create: true, delete: true, subcategories: { view_manuals: true, upload_manuals: true, delete_manuals: true } },
      ai: { view: true, edit: true, create: true, delete: false, subcategories: { view_ai_panel: true, flujos_bot: true, toggle_ai_modes: true, train_prompt: true, restore_prompt_versions: true, ai_models_config: true } },
      settings: { view: true, edit: true, create: true, delete: false, subcategories: { view_settings: true, gestionar_categorias: true, horarios_jornada: true, google_drive_backup: true, manage_channels: true, whatsapp_qr_connect: true, evolution_api_config: true, edge_functions_status: true, gatekeeper_electron_app: true, danger_zone: false } },
    },
  },
  {
    id: "tecnico",
    name: "Soporte Avanzado",
    description: "Técnicos de soporte para atender chats asignados y consultar inventario/manuales.",
    isSystem: true,
    permissions: {
      team: { view: false, edit: false, create: false, delete: false, subcategories: { view_team_list: false, view_agent_profile: false, impersonate_agent: false, add_agent: false, edit_agent: false, reset_password: false, delete_agent: false, manage_groups: false } },
      inbox: { view: true, edit: true, create: true, delete: false, subcategories: { inbox_principal: true, smart_inbox: false, soporte_avanzado: true, mi_gestion: true, supervision_en_vivo: false, supervision_filtrar_tecnico: false, supervision_intervenir_chat: false, supervision_tomar_reasignar: false, supervision_cierre_eliminacion: false, supervision_modo_dios: false, ver_todos_casos: false, responder_mensajes: true, chat_saliente_outbound: true, reasignar_casos: false, notas_internas: true, historial_cliente_drawer: true, cerrar_casos: true, chat_interno_equipo: true, asistente_tecnico_ia: true, web_preview: false, correo_electronico: false } },
      stats: { view: false, edit: false, create: false, delete: false, subcategories: { resumen_general: false, estadisticas_detalladas: false, estadisticas_atencion: false, volumen_mensajes: false, analitica_equipos_fallas: false, analitica_clientes: false, auditoria_matematica_badges: false, exportar_reportes: false } },
      activity: { view: false, edit: false, create: false, delete: false, subcategories: { registro_actividad: false, auditoria_pantalla: false, ranking_apps_sitios: false, categorizar_apps_sitios: false, heatmap_intensidad: false, dictamen_ejecutivo_ia: false, panel_externo_visibilidad: true, panel_externo_gestion: false, agenda_calendario: true, agenda_gestion_global: false, gestion_horas_extras: false, auditoria_pausas_inactividad: false, gestionar_labores_manuales: false, auditor_integridad_datos: false } },
      garantias: { view: true, edit: true, create: true, delete: false, subcategories: { view_garantias: true, create_garantias: true, edit_garantias: true, delete_garantias: false, mis_garantias_modal: true, export_garantias: false, compare_excel: false } },
      inventory: { view: true, edit: false, create: false, delete: false, subcategories: { view_inventory: true, create_edit_models: false, bulk_upload: false, delete_models: false } },
      manuals: { view: true, edit: false, create: false, delete: false, subcategories: { view_manuals: true, upload_manuals: false, delete_manuals: false } },
      ai: { view: false, edit: false, create: false, delete: false, subcategories: { view_ai_panel: false, flujos_bot: false, toggle_ai_modes: false, train_prompt: false, restore_prompt_versions: false, ai_models_config: false } },
      settings: { view: false, edit: false, create: false, delete: false, subcategories: { view_settings: false, gestionar_categorias: false, horarios_jornada: false, google_drive_backup: false, manage_channels: false, whatsapp_qr_connect: false, evolution_api_config: false, edge_functions_status: false, gatekeeper_electron_app: false, danger_zone: false } },
    },
  },
];

export function normalizePermissionEmail(email?: string | null): string {
  return String(email || "").trim().toLowerCase();
}

/**
 * Resuelve permisos efectivos combinando el grupo/rol base con las excepciones personales del usuario.
 */
export function resolveHybridPermissions(
  rolePerms: PermissionGroup["permissions"],
  userOverride?: UserPermissionOverride | null
): PermissionGroup["permissions"] {
  if (!userOverride?.permissions) return rolePerms;

  const resolved: any = {};
  for (const modKey of ALL_PERMISSION_MODULE_KEYS) {
    const baseMod = rolePerms[modKey] || {
      view: false,
      edit: false,
      create: false,
      delete: false,
      subcategories: {},
    };
    const ov = userOverride.permissions[modKey];
    if (!ov) {
      resolved[modKey] = baseMod;
      continue;
    }

    const mergedSubs: Record<string, boolean> = { ...(baseMod.subcategories || {}) };
    if (ov.subcategories) {
      for (const [subKey, val] of Object.entries(ov.subcategories)) {
        if (typeof val === "boolean") mergedSubs[subKey] = val;
      }
    }

    const view = typeof ov.view === "boolean" ? ov.view : baseMod.view;
    const edit = typeof ov.edit === "boolean" ? ov.edit : baseMod.edit;
    const create = typeof ov.create === "boolean" ? ov.create : baseMod.create;
    const del = typeof ov.delete === "boolean" ? ov.delete : baseMod.delete;

    const hasExplicitPositive =
      ov.edit === true ||
      ov.create === true ||
      ov.delete === true ||
      Object.values(ov.subcategories || {}).some((v) => v === true);

    if (ov.view === false && !hasExplicitPositive) {
      for (const k of Object.keys(mergedSubs)) {
        if (ov.subcategories?.[k] === undefined) mergedSubs[k] = false;
      }
      resolved[modKey] = {
        view: false,
        edit: ov.edit ?? false,
        create: ov.create ?? false,
        delete: ov.delete ?? false,
        subcategories: mergedSubs,
      };
    } else {
      resolved[modKey] = {
        view: view || hasExplicitPositive,
        edit,
        create,
        delete: del,
        subcategories: mergedSubs,
      };
    }
  }

  return resolved as PermissionGroup["permissions"];
}

export function sanitizeUserOverridesMap(raw: unknown): UserPermissionOverridesMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean: UserPermissionOverridesMap = {};
  for (const [rawEmail, rawEntry] of Object.entries(raw as Record<string, any>)) {
    const email = normalizePermissionEmail(rawEmail);
    if (!email || !rawEntry || typeof rawEntry !== "object") continue;
    const srcPerms = rawEntry.permissions;
    if (!srcPerms || typeof srcPerms !== "object") continue;

    const modOut: Partial<Record<ModuleKey, ModulePermissionOverride>> = {};
    for (const modKey of ALL_PERMISSION_MODULE_KEYS) {
      const m = srcPerms[modKey];
      if (!m || typeof m !== "object") continue;
      const entry: ModulePermissionOverride = {};
      if (typeof m.view === "boolean") entry.view = m.view;
      if (typeof m.edit === "boolean") entry.edit = m.edit;
      if (typeof m.create === "boolean") entry.create = m.create;
      if (typeof m.delete === "boolean") entry.delete = m.delete;
      if (m.subcategories && typeof m.subcategories === "object") {
        const subs: Record<string, boolean> = {};
        for (const [sk, sv] of Object.entries(m.subcategories)) {
          if (typeof sv === "boolean") subs[sk] = sv;
        }
        if (Object.keys(subs).length > 0) entry.subcategories = subs;
      }
      if (
        entry.view !== undefined ||
        entry.edit !== undefined ||
        entry.create !== undefined ||
        entry.delete !== undefined ||
        (entry.subcategories && Object.keys(entry.subcategories).length > 0)
      ) {
        modOut[modKey] = entry;
      }
    }

    if (Object.keys(modOut).length > 0) {
      clean[email] = {
        permissions: modOut,
        ...(typeof rawEntry.updatedAt === "string" ? { updatedAt: rawEntry.updatedAt } : {}),
        ...(typeof rawEntry.updatedBy === "string" ? { updatedBy: rawEntry.updatedBy } : {}),
      };
    }
  }
  return clean;
}

export function countUserOverrides(override?: UserPermissionOverride | null): number {
  if (!override?.permissions) return 0;
  let total = 0;
  for (const modKey of ALL_PERMISSION_MODULE_KEYS) {
    const m = override.permissions[modKey];
    if (!m) continue;
    if (typeof m.view === "boolean") total++;
    if (typeof m.edit === "boolean") total++;
    if (typeof m.create === "boolean") total++;
    if (typeof m.delete === "boolean") total++;
    if (m.subcategories) total += Object.keys(m.subcategories).length;
  }
  return total;
}
