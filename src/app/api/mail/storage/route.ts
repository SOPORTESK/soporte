import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  formatFriendlyMailError,
  getMailAccountConfig,
  mapAddresses,
  mapFolderMeta,
  withImapClient,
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
    const data = await withImapClient(cfg, async (client) => {
      const rawQuota = await client.getQuota("INBOX").catch(() => null);
      const quota =
        rawQuota && typeof rawQuota === "object" && rawQuota.storage?.limit
          ? {
              usage: Number(rawQuota.storage.usage) || 0,
              limit: Number(rawQuota.storage.limit) || 0,
            }
          : null;

      const list = await client.list();
      const folderStats: Array<{
        path: string;
        label: string;
        role: string;
        messages: number;
        unseen: number;
        bytes: number;
      }> = [];
      const heavyCandidates: Array<{
        folder: string;
        folderLabel: string;
        uid: number;
        size: number;
      }> = [];

      let totalCalculatedBytes = 0;

      for (const box of list) {
        if (box.flags?.has("\\Noselect")) continue;
        const meta = mapFolderMeta(box);
        const st = await client
          .status(box.path, { messages: true, unseen: true })
          .catch(() => null);
        const messages = st ? Number(st.messages) || 0 : 0;
        const unseen = st ? Number(st.unseen) || 0 : 0;
        let bytes = 0;

        if (messages > 0) {
          const lock = await client.getMailboxLock(box.path);
          try {
            for await (const msg of client.fetch("1:*", {
              uid: true,
              size: true,
            })) {
              const sz = Number(msg.size) || 0;
              bytes += sz;
              if (sz > 200 * 1024) {
                heavyCandidates.push({
                  folder: box.path,
                  folderLabel: meta.label,
                  uid: msg.uid,
                  size: sz,
                });
              }
            }
          } catch {}
          finally {
            lock.release();
          }
        }

        totalCalculatedBytes += bytes;
        folderStats.push({
          path: box.path,
          label: meta.label,
          role: meta.role,
          messages,
          unseen,
          bytes,
        });
      }

      folderStats.sort((a, b) => b.bytes - a.bytes || b.messages - a.messages);

      // Enriquecer los 15 correos más pesados globalmente
      const topCandidates = heavyCandidates
        .sort((a, b) => b.size - a.size)
        .slice(0, 15);

      const byFolder = new Map<string, typeof topCandidates>();
      for (const c of topCandidates) {
        const arr = byFolder.get(c.folder) || [];
        arr.push(c);
        byFolder.set(c.folder, arr);
      }

      const largestMessages: Array<{
        folder: string;
        folderLabel: string;
        uid: number;
        subject: string;
        from: string;
        date: string | null;
        size: number;
      }> = [];

      for (const [folderPath, entries] of Array.from(byFolder.entries())) {
        const lock = await client.getMailboxLock(folderPath);
        try {
          const uids = entries.map((e) => e.uid);
          const labelByUid = new Map(entries.map((e) => [e.uid, e.folderLabel]));
          for await (const msg of client.fetch(
            uids,
            { uid: true, envelope: true, internalDate: true, size: true },
            { uid: true }
          )) {
            const env = msg.envelope;
            const fromArr = mapAddresses(env?.from);
            const fromStr = fromArr[0]?.name
              ? `${fromArr[0].name} <${fromArr[0].address}>`
              : fromArr[0]?.address || "Remitente";
            const dateRaw = env?.date || msg.internalDate || null;
            largestMessages.push({
              folder: folderPath,
              folderLabel: labelByUid.get(msg.uid) || folderPath,
              uid: msg.uid,
              subject: env?.subject || "(Sin asunto)",
              from: fromStr,
              date: dateRaw ? new Date(dateRaw).toISOString() : null,
              size: Number(msg.size) || 0,
            });
          }
        } catch {}
        finally {
          lock.release();
        }
      }

      largestMessages.sort((a, b) => b.size - a.size);

      return {
        quota,
        totalCalculatedBytes,
        folders: folderStats,
        largestMessages,
      };
    });

    return NextResponse.json(data);
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
