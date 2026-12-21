import { createClient } from "@/lib/supabase/server";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import { getAgentGroupPermissions } from "@/lib/permissions";
import { redirect } from "next/navigation";
import { AgendaView } from "@/components/agenda/agenda-view";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Agenda & Tareas | Sekunet",
};

export default async function PopoutAgendaPage() {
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
        .select("nombre, apellido, rol, avatar_url")
        .ilike("email", user.email!)
        .maybeSingle();
      return { data, error };
    },
    null
  );

  const currentAgent = {
    email: user.email,
    nombre: agentConfig?.nombre || "",
    apellido: agentConfig?.apellido || "",
    rol: agentConfig?.rol || "agente",
    avatar_url: agentConfig?.avatar_url || null,
  };

  const isSuperadmin = currentAgent.rol === "superadmin";
  const userPerms = await getAgentGroupPermissions(currentAgent.rol, currentAgent.email);
  const canViewAgenda = isSuperadmin || (
    (userPerms as any).activity?.subcategories?.agenda_calendario ?? true
  );

  if (!canViewAgenda) {
    redirect("/inbox");
  }

  const canManageGlobal = isSuperadmin || (
    (userPerms as any).activity?.subcategories?.agenda_gestion_global ?? false
  );

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-card">
      <AgendaView currentAgent={currentAgent} canManageGlobal={canManageGlobal} />
    </div>
  );
}
