import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  findSpecialFolderPath,
  formatFriendlyMailError,
  getMailAccountConfig,
  mapFolderMeta,
  withImapClient,
} from "@/lib/mail-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type FolderAction = "markAllRead" | "markAllUnread" | "emptyFolder";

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
    const folder = String(body.folder || "").trim();
    const action = String(body.action || "") as FolderAction;

    if (!folder) {
      return NextResponse.json(
        { error: "Carpeta no especificada." },
        { status: 400 }
      );
    }

    const result = await withImapClient(cfg, async (client) => {
      const meta = mapFolderMeta({ path: folder, name: folder });
      let trashPath: string | null = null;
      if (action === "emptyFolder" && meta.role !== "trash" && meta.role !== "junk") {
        trashPath = await findSpecialFolderPath(client, "trash");
      }

      const lock = await client.getMailboxLock(folder);
      try {
        if (action === "markAllRead") {
          const unread = await client.search({ seen: false }, { uid: true });
          const uids = Array.isArray(unread) ? unread : [];
          if (uids.length > 0) {
            await client.messageFlagsAdd(uids.join(","), ["\\Seen"], { uid: true });
          }
          return { action, affected: uids.length };
        }

        if (action === "markAllUnread") {
          const read = await client.search({ seen: true }, { uid: true });
          const uids = (Array.isArray(read) ? read : []).sort((a, b) => b - a).slice(0, 200);
          if (uids.length > 0) {
            await client.messageFlagsRemove(uids.join(","), ["\\Seen"], { uid: true });
          }
          return { action, affected: uids.length };
        }

        if (action === "emptyFolder") {
          const all = await client.search({ all: true }, { uid: true });
          const uids = Array.isArray(all) ? all : [];
          if (uids.length === 0) {
            return { action, affected: 0 };
          }
          if (meta.role === "trash" || meta.role === "junk" || !trashPath) {
            await client.messageDelete(uids.join(","), { uid: true });
            return { action: "deleted_permanently", affected: uids.length };
          }
          await client.messageMove(uids.join(","), trashPath, { uid: true });
          return { action: "moved_to_trash", affected: uids.length };
        }

        throw new Error("Acción de carpeta no válida.");
      } finally {
        lock.release();
      }
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
