import { createClient } from "@/lib/supabase/server";
import { InboxClient } from "@/components/chat/inbox-client";
import { getUserWithTimeout, queryWithFallback } from "@/lib/supabase/resilient";
import { cacheSet } from "@/lib/supabase/cache";
import { getAgentGroupPermissions } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function MiGestionPage({ searchParams }: { searchParams: { c?: string } }) {
  const supabase = createClient();

  const { user } = await getUserWithTimeout(supabase);
  const agentEmail = user?.email;

  const { data: agentConfig } = agentEmail
    ? await queryWithFallback(
        `agent_config_${agentEmail}`,
        async () => {
          const { data, error } = await supabase.from("sek_agent_config").select("nombre,apellido,rol").ilike("email", agentEmail).maybeSingle();
          return { data, error };
        },
        null,
        60000 // 1 min TTL
      )
    : { data: null };

  const agentName = agentConfig?.nombre || "";
  const agentFullName = [agentConfig?.nombre, agentConfig?.apellido].filter(Boolean).join(" ").toLowerCase();
  const userPerms = await getAgentGroupPermissions(agentConfig?.rol || "tecnico", agentEmail);
  const inboxSubs: Record<string, boolean> = ((userPerms as any)?.inbox?.subcategories || {}) as Record<string, boolean>;
  const isSuperadmin = agentConfig?.rol === "superadmin";
  const isAdmin =
    isSuperadmin ||
    Boolean(inboxSubs.supervision_en_vivo || inboxSubs.supervision_filtrar_tecnico);

  if (!agentEmail) {
    return (
      <InboxClient
        initialCases={[]}
        initialSelectedId={null}
        containerType={"mi-gestion" as const}
        initialInboxPerms={inboxSubs}
      />
    );
  }

  const CASE_LIST_FIELDS = "id,estado,canal,cliente,assigned_to,last_message_at,last_message_preview,unread_count,created_at,updated_at,title,prioridad,tags,customer_phone,es_test";
  
  const cacheKey = isAdmin ? `mi_gestion_cases_admin_${agentEmail}` : `mi_gestion_cases_${agentEmail}`;

  // Siempre traer TODOS los casos del agente (abiertos y cerrados, sin perder historial)
  // Y si tiene permiso de supervisión, traer también los casos activos asignados a otros agentes
  const { data: myCases, error: casesError } = await queryWithFallback(
    cacheKey,
    async () => {
      const myCasesPromise = supabase
        .from("sek_cases")
        .select(CASE_LIST_FIELDS)
        .neq("canal", "simulator")
        .neq("es_test", true)
        .eq("assigned_to", agentEmail)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(80);

      if (!isAdmin) {
        const { data, error } = await myCasesPromise;
        return { data: data || [], error };
      }

      // Para usuarios con supervisión: además traer casos activos de los demás técnicos
      const othersActivePromise = supabase
        .from("sek_cases")
        .select(CASE_LIST_FIELDS)
        .neq("canal", "simulator")
        .neq("es_test", true)
        .not("assigned_to", "is", null)
        .neq("assigned_to", agentEmail)
        .neq("estado", "cerrado")
        .neq("estado", "resuelto")
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(100);

      const [mineRes, othersRes] = await Promise.all([myCasesPromise, othersActivePromise]);
      const combined = [...(mineRes.data || []), ...(othersRes.data || [])];
      return { data: combined, error: mineRes.error || othersRes.error };
    },
    [],
    60000 // 60s TTL (invalidado por broadcastCaseEvents al cambiar un caso)
  );

  if (casesError) console.error("[mi-gestion] sek_cases error:", casesError);

  let myCasesArray = [...(myCases || [])];
  if (searchParams.c && !String(searchParams.c).startsWith("tel:") && !String(searchParams.c).startsWith("case:")) {
    const requestedId = String(searchParams.c);
    const existingRequested = myCasesArray.find((c: any) => String(c.id) === requestedId);
    const needsFreshTarget =
      !existingRequested ||
      String(existingRequested.estado || "").toLowerCase() === "escalado" ||
      String(existingRequested.assigned_to || "").toLowerCase() !== agentEmail.toLowerCase();
    if (needsFreshTarget) {
      const { data: freshTarget } = await supabase
        .from("sek_cases")
        .select(CASE_LIST_FIELDS)
        .eq("id", requestedId)
        .maybeSingle();
      if (freshTarget && freshTarget.canal !== "simulator" && !(freshTarget as any).es_test) {
        myCasesArray = [freshTarget, ...myCasesArray.filter((c: any) => String(c.id) !== requestedId)];
        cacheSet(cacheKey, myCasesArray);
      }
    }
  }
  console.log(`[mi-gestion] Agente: ${agentEmail} (${agentFullName}), Rol: ${agentConfig?.rol || 'tecnico'}, Supervisión: ${isAdmin}, Casos cargados: ${myCasesArray.length}`);

  const selectedId = searchParams.c || (myCasesArray[0]?.id ? String(myCasesArray[0].id) : null);
  const fullAgentName = [agentConfig?.nombre, agentConfig?.apellido].filter(Boolean).join(" ") || agentName;

  return (
    <InboxClient
      initialCases={myCasesArray as any[]}
      initialSelectedId={selectedId}
      containerType={"mi-gestion" as const}
      initialIsAdmin={isAdmin}
      initialAgentEmail={agentEmail}
      initialAgentName={fullAgentName}
      initialAgentRole={agentConfig?.rol || "tecnico"}
      initialInboxPerms={inboxSubs}
    />
  );
}
