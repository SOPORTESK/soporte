import { createClient } from "@/lib/supabase/server";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import { getAgentGroupPermissions } from "@/lib/permissions";
import { redirect } from "next/navigation";
import { InternalChatPopout } from "@/components/internal-chat/internal-chat-popout";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Mensajería de Equipo | Sekunet",
};

export default async function PopoutInternalChatPage({
  searchParams,
}: {
  searchParams?: { channel?: string; compact?: string };
}) {
  const supabase = createClient();
  const { user } = await getUserWithTimeout(supabase);

  if (!user?.email) {
    redirect("/login");
  }

  const email = user.email;
  const [agentRes, teamRes] = await Promise.all([
    queryWithFallback(
      `agent_config_${email}`,
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("email, nombre, apellido, rol, avatar_url, status")
          .ilike("email", email)
          .maybeSingle();
        return { data, error };
      },
      null
    ),
    queryWithFallback(
      "popout_team_agents",
      async () => {
        const { data, error } = await supabase
          .from("sek_agent_config")
          .select("email, nombre, apellido, avatar_url, status, last_seen_at, rol")
          .not("rol", "in", "(bot,sistema)")
          .not("email", "in", "(technician_assistant@sekunet.com,whatsapp_agent@sekunet.com,system_prompt@sekunet.com)");
        return { data, error };
      },
      [],
      15000
    ),
  ]);

  const currentAgent = agentRes.data as any;
  const rol = currentAgent?.rol || "tecnico";
  const isSuperadmin = rol === "superadmin";
  const userPerms = await getAgentGroupPermissions(rol, email);
  const inboxSubs: Record<string, boolean> = ((userPerms as any)?.inbox?.subcategories || {}) as Record<string, boolean>;
  const canViewInternalChat = isSuperadmin || inboxSubs.chat_interno_equipo !== false;

  if (!canViewInternalChat) {
    redirect("/inbox");
  }

  const fullName = [currentAgent?.nombre, currentAgent?.apellido].filter(Boolean).join(" ") || email;

  return (
    <InternalChatPopout
      currentUserEmail={email}
      currentUserName={fullName}
      initialAgents={(teamRes.data as any[]) || []}
      initialChannelId={searchParams?.channel || null}
      compactInitial={searchParams?.compact === "1"}
    />
  );
}
