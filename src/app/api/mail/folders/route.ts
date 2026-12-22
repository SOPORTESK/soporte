import { NextResponse } from "next/server";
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
    const folders = await withImapClient(cfg, async (client) => {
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
        });
      }

      results.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
      return results;
    });

    return NextResponse.json({ folders });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
