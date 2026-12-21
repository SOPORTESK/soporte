import { createClient } from "@/lib/supabase/server";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import { getAgentGroupPermissions } from "@/lib/permissions";
import { redirect } from "next/navigation";
import { PopoutActividadClient } from "@/components/popout/popout-actividad-client";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Mi Actividad Diaria | Sekunet",
};

export default async function PopoutActividadPage() {
  const supabase = createClient();
  const { user } = await getUserWithTimeout(supabase);

  if (!user?.email) {
    redirect("/login");
  }

  const { data: agentConfig } = await queryWithFallback(
    `agent_config_${user.email}`,
    async () => {
      const { data, error } = await supabase
        .from("sek_agent_config")
        .select("nombre, apellido, rol")
        .ilike("email", user.email!)
        .maybeSingle();
      return { data, error };
    },
    null
  );

  const rol = agentConfig?.rol || "tecnico";
  const isSuperadmin = rol === "superadmin";
  const userPerms = await getAgentGroupPermissions(rol, user.email);
  const canViewActivity = isSuperadmin || (
    (userPerms as any).activity?.subcategories?.panel_externo_visibilidad === true
  );

  if (!canViewActivity) {
    redirect("/inbox");
  }

  const fullName = [agentConfig?.nombre, agentConfig?.apellido].filter(Boolean).join(" ") || user.email;

  return <PopoutActividadClient agentEmail={user.email} agentName={fullName} />;
}
