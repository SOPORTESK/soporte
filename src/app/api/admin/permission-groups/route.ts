import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import {
  getActiveGroups,
  getUserPermissionOverrides,
  invalidatePermissionsCache,
  sanitizeUserOverridesMap,
} from "@/lib/permissions";
import { broadcastAgentEvent } from "@/lib/realtime-broadcast";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

    const [groups, userOverrides, { data: agents }] = await Promise.all([
      getActiveGroups(),
      getUserPermissionOverrides(),
      supabase.from("sek_agent_config").select("email, nombre, apellido, rol, avatar_url").neq("email", "system_prompt@sekunet.com"),
    ]);

    return NextResponse.json({ groups, userOverrides, agents: agents || [] });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

    const { data: caller } = await supabase
      .from("sek_agent_config")
      .select("rol")
      .ilike("email", user.email!)
      .single();

    if (!caller || !["admin", "superadmin"].includes(caller.rol)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const hasGroups = Array.isArray(body?.groups);
    const hasOverrides = body?.userOverrides && typeof body.userOverrides === "object" && !Array.isArray(body.userOverrides);

    if (!hasGroups && !hasOverrides) {
      return NextResponse.json({ error: "Formato inválido" }, { status: 400 });
    }

    const nowIso = new Date().toISOString();

    if (hasGroups) {
      const { error } = await supabase
        .from("sek_app_settings")
        .upsert({
          key: "permission_groups",
          value: JSON.stringify(body.groups),
          iv: "none",
          tag: "none",
          updated_at: nowIso,
        }, { onConflict: "key" });

      if (error) throw error;
    }

    let cleanOverrides: Record<string, any> | undefined;
    if (hasOverrides) {
      cleanOverrides = sanitizeUserOverridesMap(body.userOverrides);
      const { error } = await supabase
        .from("sek_app_settings")
        .upsert({
          key: "user_permission_overrides",
          value: JSON.stringify(cleanOverrides),
          iv: "none",
          tag: "none",
          updated_at: nowIso,
        }, { onConflict: "key" });

      if (error) throw error;
    }

    invalidatePermissionsCache();
    try {
      revalidatePath("/", "layout");
      revalidatePath("/admin", "layout");
      revalidatePath("/inbox", "layout");
    } catch {}

    try {
      await broadcastAgentEvent({
        eventType: "UPDATE",
        email: "*",
        fullReload: true,
      });
    } catch {}

    return NextResponse.json({
      success: true,
      ...(hasGroups ? { groups: body.groups } : {}),
      ...(cleanOverrides ? { userOverrides: cleanOverrides } : {}),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}