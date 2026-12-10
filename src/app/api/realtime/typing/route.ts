import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { publishOracleEvent } from "@/lib/oracle-realtime";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const now = Date.now();

    if (body.kind === "internal_nudge") {
      const channelId = String(body.channelId || "").trim();
      if (!channelId) {
        return NextResponse.json({ error: "Missing channelId" }, { status: 400 });
      }
      const delivered = publishOracleEvent({
        kind: "internal_nudge",
        channelId,
        senderEmail: String(body.senderEmail || user.email).trim().toLowerCase(),
        senderName: String(body.senderName || user.email.split("@")[0]).trim(),
        ts: now,
      });
      return NextResponse.json({ ok: true, delivered });
    }

    if (body.kind === "internal_typing") {
      const channelId = String(body.channelId || "").trim();
      if (!channelId) {
        return NextResponse.json({ error: "Missing channelId" }, { status: 400 });
      }
      const delivered = publishOracleEvent({
        kind: "internal_typing",
        channelId,
        senderEmail: String(body.senderEmail || user.email).trim().toLowerCase(),
        senderName: String(body.senderName || user.email.split("@")[0]).trim(),
        typing: Boolean(body.typing),
        ts: now,
      });
      return NextResponse.json({ ok: true, delivered });
    }

    const state = String(body.state || "composing").toLowerCase();
    const allowedStates = new Set(["composing", "recording", "available", "paused", "unavailable"]);
    const safeState = allowedStates.has(state) ? state : "composing";
    const phone = body.phone ? String(body.phone).replace(/[^0-9]/g, "") : undefined;
    const lid = body.lid ? String(body.lid).replace(/[^0-9]/g, "") : undefined;
    const caseId = body.caseId ? String(body.caseId).trim() : undefined;

    if (!phone && !lid && !caseId) {
      return NextResponse.json({ error: "Missing typing target" }, { status: 400 });
    }

    const delivered = publishOracleEvent({
      kind: "typing",
      ...(phone ? { phone } : {}),
      ...(lid ? { lid } : {}),
      ...(caseId ? { caseId } : {}),
      state: safeState,
      role: body.role === "cliente" ? "cliente" : "agente",
      ts: now,
    });

    return NextResponse.json({ ok: true, delivered });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Typing publish failed" }, { status: 500 });
  }
}
