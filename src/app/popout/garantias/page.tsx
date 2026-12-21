import { createClient } from "@/lib/supabase/server";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import { getAgentGroupPermissions } from "@/lib/permissions";
import { redirect } from "next/navigation";
import { PopoutGarantiasClient } from "@/components/popout/popout-garantias-client";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Mis Garantías | Sekunet",
};

export default async function PopoutGarantiasPage() {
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

  const canViewMisGarantias = isSuperadmin || (
    (userPerms as any).garantias?.subcategories?.mis_garantias_modal !== false
  );
  if (!canViewMisGarantias) {
    redirect("/inbox");
  }

  const canCreate = isSuperadmin || (
    (userPerms as any).garantias?.create === true &&
    (userPerms as any).garantias?.subcategories?.create_garantias !== false
  );
  const canEdit = isSuperadmin || (
    (userPerms as any).garantias?.edit === true &&
    (userPerms as any).garantias?.subcategories?.edit_garantias !== false
  );

  return (
    <PopoutGarantiasClient
      agent={{
        email: user.email,
        nombre: agentConfig?.nombre || "",
        apellido: agentConfig?.apellido || "",
      }}
      canCreate={canCreate}
      canEdit={canEdit}
    />
  );
}
