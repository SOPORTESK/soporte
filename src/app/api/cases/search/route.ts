import "@/lib/dns-boost";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getAgentGroupPermissions } from "@/lib/permissions";
import { asText, clienteInfo } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const CASE_LIST_FIELDS =
  "id,estado,canal,cliente,assigned_to,last_message_at,last_message_preview,unread_count,created_at,updated_at,title,prioridad,tags,customer_phone,es_test,marca,modelo";

function normalizeSearchText(val: unknown): string {
  return String(val ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function buildSqlIlikePattern(token: string): string {
  const safe = token.replace(/[,()%*_\\]/g, "").trim();
  if (!safe) return "";
  // Sustituir vocales ASCII por '_' solo si hay suficientes consonantes para capturar tildes en Postgres (Díaz, José, Vásquez)
  const consonants = safe.replace(/[aeiou]/gi, "").length;
  const pattern = safe.length >= 3 && consonants >= 2 ? safe.replace(/[aeiou]/gi, "_") : safe;
  return `%${pattern}%`;
}

function caseMatchesTokens(c: any, tokens: string[], qDigits: string): boolean {
  const ci = clienteInfo(c.cliente);
  const haystack = normalizeSearchText(
    [
      ci.displayName,
      ci.nombre,
      ci.whatsapp_name,
      ci.telefono,
      c.customer_phone,
      ci.correo,
      ci.cedula,
      ci.cuenta,
      ci.vendedor,
      ci.ticket,
      asText(c.title),
      asText(c.last_message_preview),
      c.marca,
      c.modelo,
      c.assigned_to,
    ].join(" ")
  );

  const phoneDigits = `${ci.telefono || ""} ${c.customer_phone || ""}`.replace(/[^0-9]/g, "");

  return tokens.every((tok) => {
    if (haystack.includes(tok)) return true;
    const tokDigits = tok.replace(/[^0-9]/g, "");
    if (tokDigits.length >= 3 && phoneDigits.includes(tokDigits)) return true;
    if (qDigits.length >= 3 && tok === qDigits && phoneDigits.includes(qDigits)) return true;
    return false;
  });
}

export async function GET(req: NextRequest) {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }

    const serviceClient = createServiceClient();
    const { data: agentCfg } = await serviceClient
      .from("sek_agent_config")
      .select("email,rol")
      .ilike("email", user.email)
      .maybeSingle();
    if (!agentCfg) {
      return NextResponse.json({ error: "Acceso denegado" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const rawQ = String(searchParams.get("q") || "");
    const qNorm = normalizeSearchText(rawQ);
    if (qNorm.length < 2) {
      return NextResponse.json({ ok: true, cases: [] });
    }

    const tokens = qNorm.split(" ").filter(Boolean).slice(0, 6);
    if (tokens.length === 0) {
      return NextResponse.json({ ok: true, cases: [] });
    }
    const qDigits = qNorm.replace(/[^0-9]/g, "");

    // Usar el token más largo para filtrar rápido en Postgres antes de refinar en memoria
    const primaryToken = [...tokens].sort((a, b) => b.length - a.length)[0];
    const likePattern = buildSqlIlikePattern(primaryToken);
    if (!likePattern) {
      return NextResponse.json({ ok: true, cases: [] });
    }

    const containerType = String(searchParams.get("container") || "inbox").toLowerCase();
    const adminFilterMode = String(searchParams.get("adminFilterMode") || "mine");

    const role = String(agentCfg.rol || "tecnico");
    const perms = await getAgentGroupPermissions(role, user.email);
    const inboxSubs = ((perms as any)?.inbox?.subcategories || {}) as Record<string, boolean>;
    const canSupervise = Boolean(
      role === "superadmin" ||
        inboxSubs.supervision_en_vivo ||
        inboxSubs.supervision_filtrar_tecnico ||
        role === "admin"
    );

    let query = serviceClient
      .from("sek_cases")
      .select(CASE_LIST_FIELDS)
      .neq("canal", "simulator")
      .neq("es_test", true);

    if (containerType === "mi-gestion") {
      if (!canSupervise || adminFilterMode === "mine") {
        query = query.ilike("assigned_to", user.email);
      } else if (adminFilterMode === "all") {
        query = query.not("assigned_to", "is", null).not("estado", "in", '("cerrado","resuelto")');
      } else {
        query = query.ilike("assigned_to", adminFilterMode).not("estado", "in", '("cerrado","resuelto")');
      }
    } else if (containerType === "inbox") {
      query = query.in("estado", ["cerrado", "resuelto"]);
    } else if (containerType === "smart-inbox") {
      query = query.in("estado", ["ia_atendiendo", "pendiente"]);
    } else if (containerType === "soporte-avanzado") {
      query = query.eq("estado", "escalado");
    }

    const orClauses = [
      `title.ilike.${likePattern}`,
      `customer_phone.ilike.${likePattern}`,
      `last_message_preview.ilike.${likePattern}`,
      `marca.ilike.${likePattern}`,
      `modelo.ilike.${likePattern}`,
      `cliente->>nombre.ilike.${likePattern}`,
      `cliente->>whatsapp_name.ilike.${likePattern}`,
      `cliente->>displayName.ilike.${likePattern}`,
      `cliente->>cuenta.ilike.${likePattern}`,
      `cliente->>vendedor.ilike.${likePattern}`,
      `cliente->>ticket.ilike.${likePattern}`,
      `cliente->>correo.ilike.${likePattern}`,
      `cliente->>telefono.ilike.${likePattern}`,
    ];

    const { data, error } = await query
      .or(orClauses.join(","))
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(120);

    if (error) throw error;

    const matched = (data || []).filter((c: any) => caseMatchesTokens(c, tokens, qDigits)).slice(0, 60);
    return NextResponse.json(
      { ok: true, cases: matched },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } }
    );
  } catch (err: any) {
    console.error("[cases/search] error:", err?.message || err);
    return NextResponse.json({ error: err?.message || "Error al buscar casos" }, { status: 500 });
  }
}
