import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  getMailUserPreferences,
  saveMailUserPreferences,
} from "@/lib/mail-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user?.email) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const preferences = await getMailUserPreferences(user.email);
    return NextResponse.json({ preferences });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "No se pudieron cargar las preferencias." },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user?.email) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const existing = await getMailUserPreferences(user.email);
    const merged = {
      ...existing,
      ...(body.preferences || body),
      // Preservar processedRuleUids salvo que venga explícito
      processedRuleUids: Array.isArray((body.preferences || body)?.processedRuleUids)
        ? (body.preferences || body).processedRuleUids
        : existing.processedRuleUids,
    };
    const preferences = await saveMailUserPreferences(user.email, merged);
    return NextResponse.json({ success: true, preferences });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "No se pudieron guardar las preferencias." },
      { status: 500 }
    );
  }
}
