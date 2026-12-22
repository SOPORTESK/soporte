import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  findSpecialFolderPath,
  formatFriendlyMailError,
  getMailAccountConfig,
  withImapClient,
  type MailFolderRole,
} from "@/lib/mail-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type BulkAction =
  | "markRead"
  | "markUnread"
  | "flag"
  | "unflag"
  | "move"
  | "delete";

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
    const folder = String(body.folder || "INBOX").trim();
    const action = String(body.action || "") as BulkAction;
    const rawUids = Array.isArray(body.uids) ? body.uids : [];
    const uids = Array.from(
      new Set(
        rawUids
          .map((u: unknown) => parseInt(String(u), 10))
          .filter((u: number) => Number.isFinite(u) && u > 0)
      )
    );

    if (uids.length === 0) {
      return NextResponse.json(
        { error: "No hay correos seleccionados." },
        { status: 400 }
      );
    }

    const uidSet = uids.join(",");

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
          await client.messageFlagsAdd(uidSet, ["\\Seen"], { uid: true });
          return { action, count: uids.length };
        }
        if (action === "markUnread") {
          await client.messageFlagsRemove(uidSet, ["\\Seen"], { uid: true });
          return { action, count: uids.length };
        }
        if (action === "flag") {
          await client.messageFlagsAdd(uidSet, ["\\Flagged"], { uid: true });
          return { action, count: uids.length };
        }
        if (action === "unflag") {
          await client.messageFlagsRemove(uidSet, ["\\Flagged"], { uid: true });
          return { action, count: uids.length };
        }
        if (action === "move" && targetPath) {
          await client.messageMove(uidSet, targetPath, { uid: true });
          return { action, count: uids.length, targetFolder: targetPath };
        }
        if (action === "delete") {
          if (targetPath) {
            await client.messageMove(uidSet, targetPath, { uid: true });
            return {
              action: "moved_to_trash",
              count: uids.length,
              targetFolder: targetPath,
            };
          }
          await client.messageDelete(uidSet, { uid: true });
          return { action: "deleted_permanently", count: uids.length };
        }
        throw new Error("Acción masiva no válida.");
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
