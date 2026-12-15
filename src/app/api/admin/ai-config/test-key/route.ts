import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { testProviderKeyAndListModels } from "@/lib/ai/discovery";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function admin() {
  return createAdminClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

async function requireAdmin() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, res: NextResponse.json({ error: "No autenticado" }, { status: 401 }) };
  const { data: agent } = await supabase.from("sek_agent_config").select("rol").ilike("email", user.email!).maybeSingle();
  if (!["admin", "superadmin"].includes(agent?.rol ?? "")) {
    return { ok: false as const, res: NextResponse.json({ error: "Sin permisos" }, { status: 403 }) };
  }
  return { ok: true as const };
}

// POST: validar la API KEY de un proveedor listando sus modelos disponibles
export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.res;

  const { provider_id } = await req.json();
  if (!provider_id) return NextResponse.json({ error: "provider_id requerido" }, { status: 400 });

  const { data: p } = await admin()
    .from("sek_ai_providers")
    .select("id, nombre, api_key, base_url, activo")
    .eq("id", provider_id)
    .maybeSingle();

  if (!p) return NextResponse.json({ error: "Proveedor no encontrado" }, { status: 404 });
  const result = await testProviderKeyAndListModels(p);
  return NextResponse.json(result);
}
