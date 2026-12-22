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

        let rawHtml =
          typeof parsed.html === "string"
            ? parsed.html
            : parsed.textAsHtml || "";

        // Reemplazar imágenes inline cid: por data: URIs base64 (hasta 4 MB por imagen)
        const cidDataMap = new Map<string, { dataUri: string; index: number }>();
        const attachmentsList = Array.isArray(parsed.attachments)
          ? parsed.attachments
          : [];
        attachmentsList.forEach((att, index) => {
          const rawCid = String(att.cid || (att as any).contentId || "")
            .trim()
            .replace(/^<|>$/g, "")
            .toLowerCase();
          const cType = String(att.contentType || "").toLowerCase();
          if (
            !rawCid ||
            !cType.startsWith("image/") ||
            !att.content ||
            att.content.length > 4 * 1024 * 1024
          ) {
            return;
          }
          const dataUri = `data:${cType};base64,${att.content.toString("base64")}`;
          cidDataMap.set(rawCid, { dataUri, index });
          const localPart = rawCid.split("@")[0];
          if (localPart && !cidDataMap.has(localPart)) {
            cidDataMap.set(localPart, { dataUri, index });
          }
        });

        const inlinedIndices = new Set<number>();
        if (rawHtml && cidDataMap.size > 0) {
          rawHtml = rawHtml.replace(
            /src=(["'])cid:([^"']+)\1/gi,
            (match, quote, cidVal) => {
              const key = String(cidVal || "")
                .trim()
                .replace(/^<|>$/g, "")
                .toLowerCase();
              const entry =
                cidDataMap.get(key) || cidDataMap.get(key.split("@")[0]);
              if (!entry) return match;
              inlinedIndices.add(entry.index);
              return `src=${quote}${entry.dataUri}${quote}`;
            }
          );
        }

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
          hasAttachments: attachmentsList.length > 0,
          size: Number(fetched.size) || 0,
          messageId: parsed.messageId || undefined,
          inReplyTo: parsed.inReplyTo || undefined,
          references: refs,
          html: sanitizeMailHtml(rawHtml),
          text: parsed.text || "",
          attachments: attachmentsList.map((att, index) => ({
            index,
            filename: att.filename || `adjunto-${index + 1}`,
            contentType: att.contentType || "application/octet-stream",
            size: Number(att.size) || (att.content ? att.content.length : 0),
            cid: att.cid || undefined,
            isInline:
              inlinedIndices.has(index) ||
              (String(att.contentDisposition || "").toLowerCase() === "inline" &&
                Boolean(att.cid)),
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
