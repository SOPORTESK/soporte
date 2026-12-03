import "@/lib/dns-boost";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getUserWithTimeout } from "@/lib/supabase/resilient";
import { broadcastAgentEvent, broadcastCaseEvents } from "@/lib/realtime-broadcast";
import { insertActivityLog } from "@/lib/activity-db";
import { POST as postEvolutionSend } from "@/app/api/evolution/send/route";

export const dynamic = "force-dynamic";

function isInvalidVendor(val: unknown): boolean {
  const s = String(val || "").trim().toLowerCase();
  if (!s) return true;
  return /^(n\/a|na|ninguno|ninguna|no\s+tengo|no\s+sé|no\s+se|sin\s+vendedor|pendiente|desconocido|\(vacío\)|null|undefined|-)$/i.test(s);
}

function buildWelcomeMessage(agentName: string, clienteRaw: any): string {
  const cli = clienteRaw && typeof clienteRaw === "object" ? clienteRaw : {};
  const rawName = String(cli.nombre || "").trim();
  const isRawPhone = /^[+\d\s()-]{6,}$/.test(rawName);
  const hasValidName = Boolean(rawName && !isRawPhone && rawName.toLowerCase() !== "cliente");

  const rawEmail = String(cli.correo || "").trim();
  const hasValidEmail = Boolean(
    rawEmail &&
      rawEmail.includes("@") &&
      !rawEmail.includes("(vacío)") &&
      !rawEmail.toLowerCase().includes("sin correo")
  );

  const rawCuenta = String(cli.cuenta || "").trim();
  const hasValidCuenta = Boolean(
    rawCuenta && !/^(n\/a|na|sin\s+cuenta|no\s+tengo|ninguna|cliente\s+final|\(vacío\)|null|-)$/i.test(rawCuenta)
  );

  const hasVendedor = Boolean(
    (cli.vendedor && !isInvalidVendor(cli.vendedor)) ||
      (cli.vendedor_asignado && !isInvalidVendor(cli.vendedor_asignado))
  );

  const missingFields: string[] = [];
  if (!hasValidName) missingFields.push("Nombre completo");
  if (!hasValidEmail) missingFields.push("Correo electrónico");
  if (!hasValidCuenta) missingFields.push("Nombre de la cuenta afiliada a Sekunet");
  if (!hasVendedor) missingFields.push("Nombre del vendedor encargado de su cuenta");

  if (hasValidName && hasValidCuenta) {
    if (hasVendedor) {
      return `Buen día. Gracias por contactarnos.\n\nMi nombre es ${agentName} y con gusto le asistiré con su caso.\n\nPara el registro, por favor indíquenos:\n\n-Marca y modelo del equipo a consultar\n-Motivo de la consulta o solicitud\n\nCon esta información podremos brindarle una atención más precisa.`;
    }
    return `Buen día. Gracias por contactarnos.\n\nMi nombre es ${agentName} y con gusto le asistiré con su caso.\n\nPara el registro, por favor indíquenos:\n\n-Marca y modelo del equipo a consultar\n-Motivo de la consulta o solicitud\n-Nombre del vendedor encargado de su cuenta\n\nCon esta información podremos brindarle una atención más precisa.`;
  }

  if (missingFields.length > 0 && missingFields.length < 3) {
    return `Buen día. Gracias por contactarnos.\n\nMi nombre es ${agentName} y con gusto le asistiré con su caso.\n\nPara complementar el registro de su atención, por favor facilítenos:\n\n${missingFields
      .map((f) => `-${f}`)
      .join("\n")}\n\nQuedamos atentos. Gracias.`;
  }

  if (hasVendedor) {
    return `Buen día. Gracias por contactarnos.\n\nMi nombre es ${agentName} y con gusto le asistiré con su caso.\n\nPara el registro, por favor facilítenos su:\n\nNombre completo\nCorreo electrónico\nNombre de la cuenta afiliada a Sekunet.\n\nQuedamos atentos. Gracias.`;
  }

  return `Buen día. Gracias por contactarnos.\n\nMi nombre es ${agentName} y con gusto le asistiré con su caso.\n\nPara el registro, por favor facilítenos su:\n\nNombre completo\nCorreo electrónico\nNombre de la cuenta afiliada a Sekunet.\nNombre del vendedor encargado de su cuenta\n\nQuedamos atentos. Gracias.`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const targetId = String(body.case_id || "").trim();
    const rawGroupIds: string[] = Array.isArray(body.group_ids) ? body.group_ids.map(String) : [];

    const validIds = Array.from(new Set([targetId, ...rawGroupIds]))
      .map((id) => id.trim())
      .filter((id) => id.length >= 8 && !id.startsWith("tel:") && !id.startsWith("case:"));

    if (validIds.length === 0) {
      return NextResponse.json({ ok: false, error: "ID de caso inválido" }, { status: 400 });
    }
    const primaryId = validIds[0];

    const supabase = createClient();
    const { user } = await getUserWithTimeout(supabase);
    const agentEmail = user?.email?.trim();
    if (!agentEmail) {
      return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
    }

    const serviceClient = createServiceClient();
    const { data: agentCfg } = await serviceClient
      .from("sek_agent_config")
      .select("email, nombre, apellido")
      .ilike("email", agentEmail)
      .maybeSingle();

    if (!agentCfg) {
      return NextResponse.json({ ok: false, error: "Agente no registrado" }, { status: 403 });
    }

    const effectiveEmail = agentCfg.email || agentEmail;
    const effectiveAgentName =
      [agentCfg.nombre, agentCfg.apellido].filter(Boolean).join(" ").trim() ||
      effectiveEmail
        .split("@")[0]
        .replace(/[._]/g, " ")
        .replace(/\b\w/g, (l: string) => l.toUpperCase());

    const nowIso = new Date().toISOString();

    // 1. Reclamo atómico en servidor (no se cancela aunque el navegador cambie de ruta)
    const { data: updatedRows, error: claimErr } = await serviceClient
      .from("sek_cases")
      .update({
        estado: "abierto",
        assigned_to: effectiveEmail,
        accepted_at: nowIso,
        updated_at: nowIso,
      })
      .in("id", validIds)
      .or("assigned_to.is.null,estado.in.(escalado,pendiente,ia_atendiendo)")
      .select("id, canal, customer_phone, cliente, estado, assigned_to");

    if (claimErr) {
      console.error("[cases/accept] Error reclamando caso:", claimErr.message);
      return NextResponse.json({ ok: false, error: claimErr.message }, { status: 500 });
    }

    if (!updatedRows || updatedRows.length === 0) {
      const { data: freshCase } = await serviceClient
        .from("sek_cases")
        .select("id, estado, assigned_to")
        .eq("id", primaryId)
        .maybeSingle();

      // Si ya estaba asignado al mismo agente (doble clic), devolver éxito limpio
      if (freshCase?.assigned_to?.toLowerCase() === effectiveEmail.toLowerCase()) {
        return NextResponse.json({
          ok: true,
          alreadyMine: true,
          case_id: primaryId,
          assigned_to: effectiveEmail,
          accepted_at: nowIso,
          agentName: effectiveAgentName,
        });
      }

      await broadcastCaseEvents([
        {
          eventType: "UPDATE",
          action: "meta",
          caseId: primaryId,
          new: {
            id: primaryId,
            estado: freshCase?.estado || "abierto",
            assigned_to: freshCase?.assigned_to || null,
            updated_at: nowIso,
          },
        },
      ]);

      return NextResponse.json({
        ok: false,
        alreadyTaken: true,
        alreadyTakenBy: freshCase?.assigned_to || "otro técnico",
      });
    }

    const primaryRow = updatedRows.find((r: any) => String(r.id) === primaryId) || updatedRows[0];
    const claimedIds = updatedRows.map((r: any) => String(r.id));

    // 2. Invalidar cachés de servidor y emitir evento Realtime de asignación inmediatamente
    await broadcastCaseEvents(
      claimedIds.map((cid) => ({
        eventType: "UPDATE" as const,
        action: "meta" as const,
        caseId: cid,
        new: {
          id: cid,
          estado: "abierto",
          assigned_to: effectiveEmail,
          accepted_at: nowIso,
          updated_at: nowIso,
        },
        old: { estado: "escalado", assigned_to: null },
      }))
    );

    // 3. Actualizar estado del agente a "busy" y registrar actividad en paralelo (sin bloquear)
    Promise.allSettled([
      serviceClient
        .from("sek_agent_config")
        .update({ status: "busy", last_seen_at: nowIso })
        .ilike("email", effectiveEmail)
        .then(() =>
          broadcastAgentEvent({
            eventType: "UPDATE",
            email: effectiveEmail.toLowerCase(),
            status: "busy",
            last_seen_at: nowIso,
          })
        ),
      insertActivityLog({
        agent_email: effectiveEmail,
        agent_name: effectiveAgentName,
        action: `Tomó el caso ${primaryRow.customer_phone || primaryId} del estado "escalado" y lo movió a "abierto"`,
        category: "Gestión de casos",
        case_id: primaryId,
        metadata: { previous_state: "escalado", new_state: "abierto", channel: primaryRow.canal },
      }),
    ]).catch(() => {});

    // 4. Enviar mensaje de bienvenida oficial del agente por WhatsApp desde el servidor
    const canalLower = String(primaryRow.canal || "").toLowerCase();
    const isWhatsApp =
      canalLower === "whatsapp" ||
      (!canalLower && Boolean(primaryRow.customer_phone || primaryRow.cliente?.telefono));

    let welcomeDelivered = false;
    let welcomeQueued = false;
    let welcomeEntryOut: Record<string, any> | null = null;
    let sendToJid: string | null = null;
    let sendError: string | null = null;

    if (isWhatsApp && effectiveAgentName) {
      const welcomeMsg = buildWelcomeMessage(effectiveAgentName, primaryRow.cliente);
      const welcomeEntry = {
        role: "tecnico",
        author: effectiveAgentName,
        time: new Date().toISOString(),
        content: welcomeMsg,
      };

      try {
        const internalReq = new NextRequest("http://127.0.0.1:3100/api/evolution/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            case_id: primaryId,
            text: welcomeMsg,
            entry: welcomeEntry,
          }),
        });
        const sendRes = await postEvolutionSend(internalReq);
        const sendData = await sendRes.json().catch(() => ({}));

        if (sendRes.ok && sendData?.ok) {
          welcomeDelivered = !sendData.queued;
          welcomeQueued = Boolean(sendData.queued);
          sendToJid = sendData.to || null;
          welcomeEntryOut = {
            ...welcomeEntry,
            fromMe: true,
            ...(sendData.messageId ? { messageId: sendData.messageId } : {}),
            ...(welcomeQueued ? { queued: true } : {}),
          };
        } else {
          sendError = sendData?.error || `HTTP ${sendRes.status}`;
          console.error("[cases/accept] Fallo enviando bienvenida WhatsApp:", sendError);
        }
      } catch (err: any) {
        sendError = err?.message || "send_exception";
        console.error("[cases/accept] Excepción enviando bienvenida WhatsApp:", sendError);
      }
    }

    return NextResponse.json({
      ok: true,
      case_id: primaryId,
      assigned_to: effectiveEmail,
      accepted_at: nowIso,
      agentName: effectiveAgentName,
      welcomeDelivered,
      welcomeQueued,
      welcomeEntry: welcomeEntryOut,
      to: sendToJid,
      sendError,
    });
  } catch (e: any) {
    console.error("[cases/accept] Error general:", e?.message || e);
    return NextResponse.json({ ok: false, error: e?.message || "Error inesperado" }, { status: 500 });
  }
}
