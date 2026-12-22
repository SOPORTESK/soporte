import { revalidatePath } from "next/cache";
import { cacheDelete } from "@/lib/supabase/cache";

export const BOT_AGENT_EMAILS = new Set<string>([
  "system_prompt@sekunet.com",
  "whatsapp_agent@sekunet.com",
  "technician_assistant@sekunet.com",
]);

export function isSystemOrBotAgent(agent: {
  email?: string | null;
  rol?: string | null;
}): boolean {
  const emailLower = String(agent?.email || "").trim().toLowerCase();
  if (!emailLower) return true;
  if (BOT_AGENT_EMAILS.has(emailLower)) return true;
  const rolLower = String(agent?.rol || "").trim().toLowerCase();
  return rolLower === "bot" || rolLower === "sistema";
}

const VERSION_KEY = "__sekAgentsCacheVersion";

export function getAgentsCacheVersion(): number {
  const g = globalThis as Record<string, any>;
  if (typeof g[VERSION_KEY] !== "number") {
    g[VERSION_KEY] = 0;
  }
  return g[VERSION_KEY];
}

export function bumpAgentsCacheVersion(): number {
  const next = getAgentsCacheVersion() + 1;
  (globalThis as Record<string, any>)[VERSION_KEY] = next;
  return next;
}

export function invalidateAllAgentCaches(email?: string): void {
  bumpAgentsCacheVersion();

  cacheDelete("all_agents_config");
  cacheDelete("atencion_agentes_config");
  cacheDelete("settings_all_agents");
  cacheDelete("online_agents");
  cacheDelete("online_agents_admin");
  cacheDelete("popout_team_agents");
  cacheDelete("admin_dashboard_summary");
  cacheDelete("app_work_schedule");
  cacheDelete("app_overtime_all");
  cacheDelete("equipo_all_casos");
  cacheDelete("agent_config");

  if (email) {
    const trimmed = String(email).trim();
    const norm = trimmed.toLowerCase();
    cacheDelete(`agent_config_${trimmed}`);
    cacheDelete(`agent_config_${norm}`);
    cacheDelete(`agent_full_${trimmed}`);
    cacheDelete(`agent_full_${norm}`);
    cacheDelete(`agent_casos_${trimmed}`);
    cacheDelete(`agent_casos_${norm}`);
    cacheDelete(`active_manual_${trimmed}`);
    cacheDelete(`active_manual_${norm}`);
  }

  try {
    revalidatePath("/", "layout");
    revalidatePath("/inbox", "layout");
    revalidatePath("/admin", "layout");
    revalidatePath("/admin");
    revalidatePath("/admin/equipo");
    revalidatePath("/admin/equipo/perfil");
    revalidatePath("/admin/actividad");
    revalidatePath("/admin/estadisticas/atencion");
    revalidatePath("/admin/horario");
    revalidatePath("/admin/garantias");
    revalidatePath("/admin/settings");
  } catch {}
}
