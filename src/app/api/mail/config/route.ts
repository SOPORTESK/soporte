import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  DEFAULT_IMAP_HOST,
  DEFAULT_IMAP_PORT,
  DEFAULT_SMTP_HOST,
  DEFAULT_SMTP_PORT,
  createSmtpTransporter,
  deleteMailAccountConfig,
  formatFriendlyMailError,
  getMailAccountConfig,
  saveMailAccountConfig,
  toPublicMailConfig,
  withImapClient,
  type MailAccountConfig,
} from "@/lib/mail-client";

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

  const cfg = await getMailAccountConfig(user.email);
  return NextResponse.json({
    configured: Boolean(cfg),
    config: cfg ? toPublicMailConfig(cfg) : null,
    defaults: {
      email: user.email.toLowerCase(),
      imapHost: DEFAULT_IMAP_HOST,
      imapPort: DEFAULT_IMAP_PORT,
      smtpHost: DEFAULT_SMTP_HOST,
      smtpPort: DEFAULT_SMTP_PORT,
    },
  });
}

export async function POST(req: NextRequest) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user?.email) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const email = String(body.email || user.email).trim().toLowerCase();
    const password = String(body.password || "");
    const displayName = String(body.displayName || "").trim();
    const imapHost = String(body.imapHost || DEFAULT_IMAP_HOST).trim();
    const imapPort = Number(body.imapPort) || DEFAULT_IMAP_PORT;
    const smtpHost = String(body.smtpHost || DEFAULT_SMTP_HOST).trim();
    const smtpPort = Number(body.smtpPort) || DEFAULT_SMTP_PORT;

    if (!email || !email.includes("@")) {
      return NextResponse.json(
        { error: "Ingresa un correo electrónico válido." },
        { status: 400 }
      );
    }

    if (!password) {
      return NextResponse.json(
        { error: "Ingresa la contraseña del buzón de webmail." },
        { status: 400 }
      );
    }

    const candidate: MailAccountConfig = {
      email,
      password,
      displayName,
      imapHost,
      imapPort,
      smtpHost,
      smtpPort,
    };

    // Probar conexión IMAP
    try {
      await withImapClient(candidate, async (client) => {
        await client.list();
      });
    } catch (err) {
      return NextResponse.json(
        { error: `IMAP: ${formatFriendlyMailError(err)}` },
        { status: 400 }
      );
    }

    // Probar conexión SMTP
    try {
      const transporter = createSmtpTransporter(candidate);
      await transporter.verify();
    } catch (err) {
      return NextResponse.json(
        { error: `SMTP: ${formatFriendlyMailError(err)}` },
        { status: 400 }
      );
    }

    const saved = await saveMailAccountConfig(user.email, candidate);
    return NextResponse.json({ success: true, config: saved });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user?.email) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    await deleteMailAccountConfig(user.email);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "No se pudo desconectar el buzón." },
      { status: 500 }
    );
  }
}
