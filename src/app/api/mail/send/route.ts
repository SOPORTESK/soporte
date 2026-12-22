import { NextRequest, NextResponse } from "next/server";
import MailComposer from "nodemailer/lib/mail-composer";
import { createClient } from "@/lib/supabase/server";
import {
  createSmtpTransporter,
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
    const contentType = req.headers.get("content-type") || "";
    let to = "";
    let cc = "";
    let bcc = "";
    let subject = "";
    let text = "";
    let html = "";
    let inReplyTo = "";
    let references = "";
    const attachments: Array<{
      filename: string;
      content: Buffer;
      contentType?: string;
      cid?: string;
      contentDisposition?: "inline" | "attachment";
    }> = [];

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      to = String(form.get("to") || "").trim();
      cc = String(form.get("cc") || "").trim();
      bcc = String(form.get("bcc") || "").trim();
      subject = String(form.get("subject") || "").trim();
      text = String(form.get("text") || "");
      html = String(form.get("html") || "");
      inReplyTo = String(form.get("inReplyTo") || "").trim();
      references = String(form.get("references") || "").trim();

      const files = form.getAll("attachments");
      for (const f of files) {
        if (f instanceof File && f.size > 0) {
          const buf = Buffer.from(await f.arrayBuffer());
          attachments.push({
            filename: f.name || "adjunto",
            content: buf,
            contentType: f.type || undefined,
          });
        }
      }
    } else {
      const body = await req.json();
      to = String(body.to || "").trim();
      cc = String(body.cc || "").trim();
      bcc = String(body.bcc || "").trim();
      subject = String(body.subject || "").trim();
      text = String(body.text || "");
      html = String(body.html || "");
      inReplyTo = String(body.inReplyTo || "").trim();
      references = String(body.references || "").trim();
    }

    if (!to) {
      return NextResponse.json(
        { error: "Debes indicar al menos un destinatario en 'Para'." },
        { status: 400 }
      );
    }

    const fromHeader = cfg.displayName
      ? `"${cfg.displayName.replace(/"/g, "")}" <${cfg.email}>`
      : cfg.email;

    // Convertir imágenes data:image/...;base64,... en adjuntos inline cid: para máxima compatibilidad
    let outgoingHtml = html || textToHtml(text);
    const inlineTs = Date.now();
    let inlineIdx = 0;
    outgoingHtml = outgoingHtml.replace(
      /src=(["'])data:(image\/[a-z0-9.+-]+);base64,([^"']+)\1/gi,
      (_match, quote, mimeRaw, b64) => {
        try {
          const mime = String(mimeRaw).toLowerCase();
          const rawExt = mime.split("/")[1] || "png";
          const ext = rawExt.includes("jpeg") ? "jpg" : rawExt.replace(/[^a-z0-9]/g, "") || "png";
          const cid = `inline-${inlineTs}-${inlineIdx}@sekunet.local`;
          attachments.push({
            filename: `inline-${inlineIdx}.${ext}`,
            content: Buffer.from(b64, "base64"),
            contentType: mime,
            cid,
            contentDisposition: "inline",
          });
          inlineIdx++;
          return `src=${quote}cid:${cid}${quote}`;
        } catch {
          return _match;
        }
      }
    );

    const mailOptions: Record<string, any> = {
      from: fromHeader,
      to,
      ...(cc ? { cc } : {}),
      ...(bcc ? { bcc } : {}),
      subject: subject || "(Sin asunto)",
      text: text || "",
      html: outgoingHtml,
      ...(inReplyTo ? { inReplyTo } : {}),
      ...(references ? { references } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
    };

    const transporter = createSmtpTransporter(cfg);
    const info = await transporter.sendMail(mailOptions);

    // Guardar copia en carpeta Enviados (no bloquea el éxito del envío)
    try {
      const composer = new MailComposer(mailOptions);
      const rawMessage = await composer.compile().build();
      await withImapClient(cfg, async (client) => {
        const sentPath = await findSpecialFolderPath(client, "sent");
        if (sentPath) {
          await client.append(sentPath, rawMessage, ["\\Seen"]);
        }
      });
    } catch (appendErr) {
      console.warn("[mail/send] Could not append copy to Sent:", appendErr);
    }

    return NextResponse.json({
      success: true,
      messageId: info.messageId,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
