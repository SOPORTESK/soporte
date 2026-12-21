import { createClient } from "@/lib/supabase/server";
import { cacheGet, cacheGetFresh, cacheSet, cacheDelete, cacheDeletePrefix } from "@/lib/supabase/cache";
import {
  ALL_PERMISSION_MODULE_KEYS,
  DEFAULT_GROUPS,
  countUserOverrides,
  normalizePermissionEmail,
  resolveHybridPermissions,
  sanitizeUserOverridesMap,
  type GroupPermissions,
  type ModuleKey,
  type ModulePermissionOverride,
  type PermissionActionKey,
  type PermissionGroup,
  type UserPermissionOverride,
  type UserPermissionOverridesMap,
} from "@/lib/permissions-shared";

export {
  ALL_PERMISSION_MODULE_KEYS,
  DEFAULT_GROUPS,
  countUserOverrides,
  normalizePermissionEmail,
  resolveHybridPermissions,
  sanitizeUserOverridesMap,
};
export type {
  GroupPermissions,
  ModuleKey,
  ModulePermissionOverride,
  PermissionActionKey,
  PermissionGroup,
  UserPermissionOverride,
  UserPermissionOverridesMap,
};

export function invalidatePermissionsCache(): void {
  cacheDelete("app_permission_groups");
  cacheDelete("app_user_permission_overrides");
  cacheDeletePrefix("mi_gestion_cases_");
}

export async function getUserPermissionOverrides(): Promise<UserPermissionOverridesMap> {
  const cached = cacheGetFresh("app_user_permission_overrides", 60000);
  if (cached) return cached;

  try {
    const supabase = createClient();
    const { data } = await supabase
      .from("sek_app_settings")
      .select("value")
      .eq("key", "user_permission_overrides")
      .maybeSingle();

    if (data?.value) {
      const parsed = JSON.parse(data.value);
      const clean = sanitizeUserOverridesMap(parsed);
      cacheSet("app_user_permission_overrides", clean);
      return clean;
    }
    cacheSet("app_user_permission_overrides", {});
    return {};
  } catch (e) {
    console.error("Error loading user permission overrides:", e);
    return cacheGet("app_user_permission_overrides") || {};
  }
}

export async function getActiveGroups(): Promise<PermissionGroup[]> {
  const cached = cacheGetFresh("app_permission_groups", 60000);
  if (cached) return cached;

  try {
    const supabase = createClient();
    const { data } = await supabase
      .from("sek_app_settings")
      .select("value")
      .eq("key", "permission_groups")
      .maybeSingle();

    if (data?.value) {
      const parsed = JSON.parse(data.value);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const groups = parsed.map((g: any) => {
          const defaultRef = DEFAULT_GROUPS.find((dg) => dg.id === g.id) || DEFAULT_GROUPS[2];
          const mergedPermissions: any = {};

          for (const modKey of ALL_PERMISSION_MODULE_KEYS) {
            const defMod = defaultRef.permissions[modKey];
            const userMod = g.permissions?.[modKey];
            if (!userMod) {
              mergedPermissions[modKey] = defMod;
            } else {
              mergedPermissions[modKey] = {
                ...defMod,
                ...userMod,
                subcategories: {
                  ...(defMod?.subcategories || {}),
                  ...(userMod?.subcategories || {}),
                },
              };
            }
          }

          return {
            ...g,
            permissions: mergedPermissions,
          };
        });
        cacheSet("app_permission_groups", groups);
        return groups;
      }
    }
  } catch (e) {
    console.error("Error loading permission groups:", e);
    const stale = cacheGet("app_permission_groups");
    if (stale) return stale;
    return DEFAULT_GROUPS;
  }
  const staleFallback = cacheGet("app_permission_groups");
  if (staleFallback) return staleFallback;
  return DEFAULT_GROUPS;
}

export async function getAgentGroupPermissions(
  agentRolOrRow: string | { rol?: string | null; email?: string | null },
  agentEmail?: string | null
): Promise<PermissionGroup["permissions"]> {
  const agentRol =
    typeof agentRolOrRow === "object" && agentRolOrRow !== null
      ? String(agentRolOrRow.rol || "tecnico")
      : String(agentRolOrRow || "tecnico");
  const rawEmail =
    agentEmail ??
    (typeof agentRolOrRow === "object" && agentRolOrRow !== null ? agentRolOrRow.email : undefined);
  const emailNorm = normalizePermissionEmail(rawEmail);

  if (agentRol === "superadmin") {
    return DEFAULT_GROUPS[0].permissions;
  }

  const [groups, overrides] = await Promise.all([
    getActiveGroups(),
    emailNorm ? getUserPermissionOverrides() : Promise.resolve({} as UserPermissionOverridesMap),
  ]);
  const matched = groups.find((g) => g.id === agentRol) || groups.find((g) => g.id === "tecnico") || DEFAULT_GROUPS[2];
  if (!emailNorm || !overrides[emailNorm]) {
    return matched.permissions;
  }
  return resolveHybridPermissions(matched.permissions, overrides[emailNorm]);
}
