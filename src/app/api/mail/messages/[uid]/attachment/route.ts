import { NextRequest, NextResponse } from "next/server";
import { simpleParser } from "mailparser";
import { createClient } from "@/lib/supabase/server";
import {
  formatFriendlyMailError,
  getMailAccountConfig,
  withImapClient,
} from "@/lib/mail-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: { uid: string } }
) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user?.email) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const cfg = await getMailAccountConfig(user.email);
  if (!cfg) {
    return NextResponse.json(
      { error: "Buzón no configurado", needsConfig: true },
      { status: 400 }
    );
  }

  const uid = parseInt(params.uid, 10);
  const { searchParams } = new URL(req.url);
  const folder = searchParams.get("folder") || "INBOX";
  const index = parseInt(searchParams.get("index") || "0", 10);
  const inline = searchParams.get("inline") === "1";

  if (!Number.isFinite(uid) || uid <= 0 || !Number.isFinite(index) || index < 0) {
    return NextResponse.json({ error: "Parámetros inválidos" }, { status: 400 });
  }

  try {
    const attachment = await withImapClient(cfg, async (client) => {
      const lock = await client.getMailboxLock(folder);
      try {
        const fetched = await client.fetchOne(
          String(uid),
          { source: true },
          { uid: true }
        );
        if (!fetched || !fetched.source) return null;
        const parsed = await simpleParser(fetched.source);
        const att = parsed.attachments?.[index];
        if (!att) return null;
        return {
          filename: att.filename || `adjunto-${index + 1}`,
          contentType: att.contentType || "application/octet-stream",
          content: att.content,
        };
      } finally {
        lock.release();
      }
    });

    if (!attachment) {
      return NextResponse.json({ error: "Adjunto no encontrado" }, { status: 404 });
    }

    const safeName = attachment.filename.replace(/[\r\n"]/g, "_");
    const cTypeLower = String(attachment.contentType || "").toLowerCase();
    const isSafeInlineType =
      cTypeLower.startsWith("image/") ||
      cTypeLower === "application/pdf" ||
      cTypeLower.startsWith("text/") ||
      cTypeLower === "application/json" ||
      cTypeLower === "application/xml" ||
      cTypeLower.startsWith("audio/") ||
      cTypeLower.startsWith("video/");
    const useInline = inline && isSafeInlineType;

    return new NextResponse(new Uint8Array(attachment.content), {
      status: 200,
      headers: {
        "Content-Type": attachment.contentType || "application/octet-stream",
        "Content-Disposition": `${useInline ? "inline" : "attachment"}; filename="${safeName}"`,
        ...(useInline ? { "X-Content-Type-Options": "nosniff" } : {}),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
