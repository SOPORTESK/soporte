import { NextRequest, NextResponse } from "next/server";
import { createClient as createSupabaseAdmin } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getAgentGroupPermissions } from "@/lib/permissions";
import { broadcastAgentEvent } from "@/lib/realtime-broadcast";
import { invalidateAllAgentCaches } from "@/lib/agent-cache";

function normalizeEmail(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // quitar tildes
    .replace(/ñ/g, "n")
    .replace(/[^a-z0-9._%+-@]/g, ""); // mantener caracteres válidos de email
}

export async function POST(req: NextRequest) {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user?.email) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const body = await req.json();
    const email = normalizeEmail(body.email || "");
    const nombre = typeof body.nombre === "string" ? body.nombre.trim() : "";
    const apellido = typeof body.apellido === "string" ? body.apellido.trim() : "";
    const rol = typeof body.rol === "string" && body.rol.trim() ? body.rol.trim() : "tecnico";
    if (!email || !email.includes("@")) return NextResponse.json({ error: "El email es obligatorio o tiene formato inválido" }, { status: 400 });

    // Usar SERVICE ROLE KEY para gestionar Auth
    const supabaseAdmin = createSupabaseAdmin(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      }
    );

    const { data: callerAgent } = await supabaseAdmin
      .from("sek_agent_config")
      .select("rol")
      .ilike("email", user.email)
      .maybeSingle();

    const callerRol = callerAgent?.rol || "";
    const callerPerms = await getAgentGroupPermissions(callerRol, user.email);
    const canAddAgent =
      callerRol === "superadmin" ||
      callerRol === "admin" ||
      callerPerms?.team?.subcategories?.add_agent === true;

    if (!canAddAgent) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (rol === "superadmin" && callerRol !== "superadmin") {
      return NextResponse.json(
        { error: "Solo un Superadministrador puede asignar el rol de Superadmin." },
        { status: 403 }
      );
    }

    const { password } = body;
    if (!password || password.length < 6) {
      return NextResponse.json({ error: "La contraseña inicial es obligatoria y debe tener al menos 6 caracteres" }, { status: 400 });
    }

    const fullName = [nombre, apellido].filter(Boolean).join(" ").trim();
    const assignedRole = rol;

    // 1. Crear usuario en Auth directamente (flujo original que funciona sin SMTP)
    const { data: authUser, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        nombre,
        apellido: apellido || null,
        full_name: fullName || email,
        rol: assignedRole,
      }
    });

    if (authError) {
      // Si ya existe, solo registramos/actualizamos en sek_agent_config
      const msg = authError.message || "";
      if (msg.toLowerCase().includes("already been registered") || msg.toLowerCase().includes("user already registered")) {
        const { data: usersData } = await supabaseAdmin.auth.admin.listUsers({});
        const existingUser = (usersData?.users || []).find((u: any) => u.email?.toLowerCase() === email);
        if (!existingUser) return NextResponse.json({ error: "No se pudo encontrar el usuario existente" }, { status: 500 });
      } else {
        throw authError;
      }
    }

    // 2. Crear/actualizar entrada en sek_agent_config
    const { error: dbError } = await supabaseAdmin
      .from("sek_agent_config")
      .upsert({
        email,
        nombre,
        apellido: apellido || null,
        rol: assignedRole,
        status: "offline",
        modo_no_atendido: false,
        updated_at: new Date().toISOString()
      }, { onConflict: "email" });

    if (dbError) throw dbError;

    invalidateAllAgentCaches(email);

    await broadcastAgentEvent({
      eventType: "INSERT",
      email,
      nombre,
      apellido: apellido || undefined,
      rol: assignedRole,
      status: "offline",
      modo_no_atendido: false,
      fullReload: true,
    });

    return NextResponse.json({ success: true, user: authUser?.user || null });

  } catch (error: any) {
    console.error("Invite error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
