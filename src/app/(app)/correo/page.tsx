import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import { getAgentGroupPermissions } from "@/lib/permissions";
import { OutlookMailClient } from "@/components/mail/outlook-mail-client";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Correo | Sekunet",
  description: "Cliente de correo corporativo estilo Outlook integrado en Sekunet",
};

export default async function CorreoPage() {
  const supabase = createClient();
  const { user } = await getUserWithTimeout(supabase);

  if (!user?.email) {
    redirect("/login");
  }

  const email = user.email.toLowerCase();
  const { data: agentConfig } = await queryWithFallback(
    `agent_config_${email}`,
    async () => {
      const { data, error } = await supabase
        .from("sek_agent_config")
        .select("nombre, apellido, rol")
        .ilike("email", email)
        .maybeSingle();
      return { data, error };
    },
    null
  );

  const rol = agentConfig?.rol || "tecnico";
  const isSuperadmin = rol === "superadmin";
  const userPerms = await getAgentGroupPermissions(rol, email);
  const inboxSubs: Record<string, boolean> = ((userPerms as any)?.inbox?.subcategories ||
    {}) as Record<string, boolean>;
  const canViewCorreo = isSuperadmin || Boolean(inboxSubs.correo_electronico);

  if (!canViewCorreo) {
    redirect("/inbox");
  }

  const fullName =
    [agentConfig?.nombre, agentConfig?.apellido].filter(Boolean).join(" ").trim() ||
    email;

  return <OutlookMailClient agentEmail={email} agentName={fullName} />;
}
