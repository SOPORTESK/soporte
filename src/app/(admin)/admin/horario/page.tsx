import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import { getAgentGroupPermissions } from "@/lib/permissions";
import { SmartScheduleHub } from "@/components/admin/smart-schedule-hub";

export const dynamic = "force-dynamic";

export default async function AdminHorarioPage({
  searchParams,
}: {
  searchParams: { tab?: string; agent?: string };
}) {
  const supabase = createClient();
  const { user } = await getUserWithTimeout(supabase);
  if (!user) redirect("/login");

  const { data: agentRow } = await queryWithFallback(
    `agent_config_${user.email || ""}`,
    async () => {
      const { data, error } = await supabase
        .from("sek_agent_config")
        .select("*")
        .ilike("email", user.email || "")
        .maybeSingle();
      return { data, error };
    },
    null,
    60000
  );

  const rol = agentRow?.rol || "tecnico";
  const isSuperadmin = rol === "superadmin";
  const isAdmin = rol === "admin" || isSuperadmin;
  const userPerms = await getAgentGroupPermissions(agentRow as any);

  const canViewHorario =
    isSuperadmin ||
    isAdmin ||
    Boolean(userPerms.team?.view) ||
    Boolean(userPerms.settings?.subcategories?.horarios_jornada) ||
    Boolean((userPerms.activity?.subcategories as any)?.gestion_horas_extras);

  if (!canViewHorario) {
    redirect("/admin");
  }

  const canEditGlobal =
    isSuperadmin ||
    Boolean(userPerms.settings?.view && userPerms.settings?.subcategories?.horarios_jornada !== false);

  const rawTab = searchParams?.tab;
  const initialTab =
    rawTab === "asistencia" || rawTab === "turnos" || (rawTab === "global" && canEditGlobal)
      ? rawTab
      : "radar";

  return (
    <SmartScheduleHub
      canEditGlobal={canEditGlobal}
      initialTab={initialTab}
      initialAgent={searchParams?.agent || ""}
    />
  );
}
