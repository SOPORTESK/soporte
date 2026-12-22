import { NextRequest, NextResponse } from "next/server";
import MailComposer from "nodemailer/lib/mail-composer";
import { createClient } from "@/lib/supabase/server";
import {
  findSpecialFolderPath,
  formatFriendlyMailError,
  getMailAccountConfig,
  withImapClient,
} from "@/lib/mail-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function textToHtml(text: string): string {
  const escaped = String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.5;color:#1e293b;">${escaped.replace(/\n/g, "<br/>")}</div>`;
}

export async function POST(req: NextRequest) {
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

  try {
    const body = await req.json();
    const to = String(body.to || "").trim();
    const cc = String(body.cc || "").trim();
    const bcc = String(body.bcc || "").trim();
    const subject = String(body.subject || "").trim();
    const text = String(body.text || "");
    const html = String(body.html || "");

    const fromHeader = cfg.displayName
      ? `"${cfg.displayName.replace(/"/g, "")}" <${cfg.email}>`
      : cfg.email;

    const mailOptions: Record<string, any> = {
      from: fromHeader,
      ...(to ? { to } : {}),
      ...(cc ? { cc } : {}),
      ...(bcc ? { bcc } : {}),
      subject: subject || "(Sin asunto)",
      text: text || "",
      html: html || textToHtml(text),
    };

    const composer = new MailComposer(mailOptions);
    const rawMessage = await composer.compile().build();

    const savedFolder = await withImapClient(cfg, async (client) => {
      const draftsPath = (await findSpecialFolderPath(client, "drafts")) || "Drafts";
      await client.append(draftsPath, rawMessage, ["\\Draft", "\\Seen"]);
      return draftsPath;
    });

    return NextResponse.json({ success: true, folder: savedFolder });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
