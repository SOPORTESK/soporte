import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  formatFriendlyMailError,
  getMailAccountConfig,
  mapFolderMeta,
  withImapClient,
  type MailFolderItem,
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
  if (!cfg) {
    return NextResponse.json(
      { error: "Buzón no configurado", needsConfig: true },
      { status: 400 }
    );
  }

  try {
    const payload = await withImapClient(cfg, async (client) => {
      const list = await client.list();
      const results: MailFolderItem[] = [];

      for (const box of list) {
        if (box.flags?.has("\\Noselect")) continue;
        const meta = mapFolderMeta(box);
        let messages = 0;
        let unseen = 0;
        try {
          const st = await client.status(box.path, {
            messages: true,
            unseen: true,
          });
          if (st) {
            messages = Number(st.messages) || 0;
            unseen = Number(st.unseen) || 0;
          }
        } catch {}

        results.push({
          path: box.path,
          name: box.name || box.path,
          label: meta.label,
          role: meta.role,
          order: meta.order,
          messages,
          unseen,
          delimiter: box.delimiter || ".",
        });
      }

      results.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
      const rawQuota = await client.getQuota("INBOX").catch(() => null);
      const quota =
        rawQuota && typeof rawQuota === "object" && rawQuota.storage?.limit
          ? {
              usage: Number(rawQuota.storage.usage) || 0,
              limit: Number(rawQuota.storage.limit) || 0,
            }
          : null;
      return { folders: results, quota };
    });

    return NextResponse.json(payload);
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}

const PROTECTED_ROLES = new Set(["inbox", "drafts", "sent", "junk", "trash"]);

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
    const rawName = String(body.name || "").trim().replace(/[\\/]/g, "-");
    const parentPath = String(body.parentPath || "").trim();
    if (!rawName) {
      return NextResponse.json(
        { error: "Ingresa un nombre válido para la carpeta." },
        { status: 400 }
      );
    }

    const createdPath = await withImapClient(cfg, async (client) => {
      const list = await client.list();
      const parentBox = parentPath ? list.find((b) => b.path === parentPath) : null;
      const delimiter = parentBox?.delimiter || list[0]?.delimiter || ".";
      const fullPath = parentPath ? `${parentPath}${delimiter}${rawName}` : rawName;
      await client.mailboxCreate(fullPath);
      return fullPath;
    });

    return NextResponse.json({ success: true, path: createdPath });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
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
    const oldPath = String(body.oldPath || "").trim();
    const newName = String(body.newName || "").trim().replace(/[\\/]/g, "-");
    if (!oldPath || !newName) {
      return NextResponse.json(
        { error: "Datos incompletos para renombrar la carpeta." },
        { status: 400 }
      );
    }

    const meta = mapFolderMeta({ path: oldPath, name: oldPath });
    if (PROTECTED_ROLES.has(meta.role)) {
      return NextResponse.json(
        { error: "No se pueden renombrar carpetas del sistema." },
        { status: 400 }
      );
    }

    const renamedPath = await withImapClient(cfg, async (client) => {
      const list = await client.list();
      const match = list.find((b) => b.path === oldPath);
      const delim = match?.delimiter || ".";
      const parts = oldPath.split(delim);
      parts[parts.length - 1] = newName;
      const newPath = parts.join(delim);
      await client.mailboxRename(oldPath, newPath);
      return newPath;
    });

    return NextResponse.json({ success: true, path: renamedPath });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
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

  const { searchParams } = new URL(req.url);
  const folderPath = (searchParams.get("path") || "").trim();
  if (!folderPath) {
    return NextResponse.json(
      { error: "Indica la carpeta a eliminar." },
      { status: 400 }
    );
  }

  const meta = mapFolderMeta({ path: folderPath, name: folderPath });
  if (PROTECTED_ROLES.has(meta.role)) {
    return NextResponse.json(
      { error: "No se pueden eliminar carpetas del sistema." },
      { status: 400 }
    );
  }

  try {
    await withImapClient(cfg, async (client) => {
      await client.mailboxDelete(folderPath);
    });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
