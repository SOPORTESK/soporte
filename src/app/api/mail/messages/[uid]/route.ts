import { NextRequest, NextResponse } from "next/server";
import { simpleParser } from "mailparser";
import { createClient } from "@/lib/supabase/server";
import {
  findSpecialFolderPath,
  formatFriendlyMailError,
  getMailAccountConfig,
  sanitizeMailHtml,
  withImapClient,
  type MailFolderRole,
  type MailMessageDetail,
} from "@/lib/mail-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseAddressObj(addr: any) {
  const value = Array.isArray(addr?.value) ? addr.value : [];
  return value.map((v: any) => ({
    name: String(v?.name || "").trim(),
    address: String(v?.address || "").trim(),
  }));
}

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
  if (!Number.isFinite(uid) || uid <= 0) {
    return NextResponse.json({ error: "UID inválido" }, { status: 400 });
  }

  const { searchParams } = new URL(req.url);
  const folder = searchParams.get("folder") || "INBOX";
  const shouldMarkRead = searchParams.get("markRead") !== "false";

  try {
    const detail = await withImapClient(cfg, async (client) => {
      const lock = await client.getMailboxLock(folder);
      try {
        const fetched = await client.fetchOne(
          String(uid),
          { source: true, flags: true, uid: true, size: true },
          { uid: true }
        );
        if (!fetched || !fetched.source) return null;

        const parsed = await simpleParser(fetched.source);
        const alreadySeen = Boolean(fetched.flags?.has("\\Seen"));

        if (shouldMarkRead && !alreadySeen) {
          try {
            await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
          } catch {}
        }

        const refs = Array.isArray(parsed.references)
          ? parsed.references.map(String)
          : parsed.references
          ? [String(parsed.references)]
          : [];

        const rawHtml =
          typeof parsed.html === "string"
            ? parsed.html
            : parsed.textAsHtml || "";

        const result: MailMessageDetail = {
          uid,
          folder,
          subject: parsed.subject || "(Sin asunto)",
          from: parseAddressObj(parsed.from),
          to: parseAddressObj(parsed.to),
          cc: parseAddressObj(parsed.cc),
          replyTo: parseAddressObj(parsed.replyTo),
          date: parsed.date ? parsed.date.toISOString() : null,
          seen: shouldMarkRead ? true : alreadySeen,
          flagged: Boolean(fetched.flags?.has("\\Flagged")),
          answered: Boolean(fetched.flags?.has("\\Answered")),
          hasAttachments: Array.isArray(parsed.attachments) && parsed.attachments.length > 0,
          size: Number(fetched.size) || 0,
          messageId: parsed.messageId || undefined,
          inReplyTo: parsed.inReplyTo || undefined,
          references: refs,
          html: sanitizeMailHtml(rawHtml),
          text: parsed.text || "",
          attachments: (parsed.attachments || []).map((att, index) => ({
            index,
            filename: att.filename || `adjunto-${index + 1}`,
            contentType: att.contentType || "application/octet-stream",
            size: Number(att.size) || (att.content ? att.content.length : 0),
            cid: att.cid || undefined,
          })),
        };

        return result;
      } finally {
        lock.release();
      }
    });

    if (!detail) {
      return NextResponse.json({ error: "Correo no encontrado" }, { status: 404 });
    }

    return NextResponse.json({ message: detail });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}

export async function PATCH(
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
  if (!Number.isFinite(uid) || uid <= 0) {
    return NextResponse.json({ error: "UID inválido" }, { status: 400 });
  }

  try {
    const body = await req.json();
    const folder = String(body.folder || "INBOX");
    const action = String(body.action || "");

    const outcome = await withImapClient(cfg, async (client) => {
      let targetPath: string | null = null;
      if (action === "move") {
        if (body.targetFolder) {
          targetPath = String(body.targetFolder);
        } else if (body.targetRole) {
          targetPath = await findSpecialFolderPath(
            client,
            body.targetRole as MailFolderRole
          );
        }
        if (!targetPath) {
          throw new Error("No se encontró la carpeta de destino en el servidor.");
        }
      } else if (action === "delete") {
        const trashPath = await findSpecialFolderPath(client, "trash");
        if (trashPath && trashPath !== folder) {
          targetPath = trashPath;
        }
      }

      const lock = await client.getMailboxLock(folder);
      try {
        if (action === "markRead") {
          await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
          return { action };
        }
        if (action === "markUnread") {
          await client.messageFlagsRemove(String(uid), ["\\Seen"], { uid: true });
          return { action };
        }
        if (action === "flag") {
          await client.messageFlagsAdd(String(uid), ["\\Flagged"], { uid: true });
          return { action };
        }
        if (action === "unflag") {
          await client.messageFlagsRemove(String(uid), ["\\Flagged"], { uid: true });
          return { action };
        }
        if (action === "move" && targetPath) {
          await client.messageMove(String(uid), targetPath, { uid: true });
          return { action, targetFolder: targetPath };
        }
        if (action === "delete") {
          if (targetPath) {
            await client.messageMove(String(uid), targetPath, { uid: true });
            return { action: "moved_to_trash", targetFolder: targetPath };
          }
          await client.messageDelete(String(uid), { uid: true });
          return { action: "deleted_permanently" };
        }
        throw new Error("Acción no válida.");
      } finally {
        lock.release();
      }
    });

    return NextResponse.json({ success: true, ...outcome });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
