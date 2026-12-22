import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  bodyStructureHasAttachments,
  formatFriendlyMailError,
  getMailAccountConfig,
  mapAddresses,
  mapFolderMeta,
  withImapClient,
  type MailMessageSummary,
} from "@/lib/mail-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SortMode = "date_desc" | "date_asc" | "size_desc" | "sender_asc";

function parseDateParam(val: string | null, addDay = false): Date | null {
  if (!val || !/^\d{4}-\d{2}-\d{2}$/.test(val.trim())) return null;
  const dt = new Date(`${val.trim()}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return null;
  if (addDay) dt.setUTCDate(dt.getUTCDate() + 1);
  return dt;
}

function getPrimarySenderKey(msg: MailMessageSummary): string {
  const first = msg.from?.[0];
  return String(first?.name || first?.address || "").trim().toLowerCase();
}

function sortMessages(items: MailMessageSummary[], sort: SortMode): MailMessageSummary[] {
  const copy = [...items];
  copy.sort((a, b) => {
    if (sort === "size_desc") {
      return (b.size || 0) - (a.size || 0) || b.uid - a.uid;
    }
    if (sort === "sender_asc") {
      const cmp = getPrimarySenderKey(a).localeCompare(getPrimarySenderKey(b), "es");
      if (cmp !== 0) return cmp;
    }
    const ta = a.date ? new Date(a.date).getTime() : 0;
    const tb = b.date ? new Date(b.date).getTime() : 0;
    if (sort === "date_asc") {
      return ta - tb || a.uid - b.uid;
    }
    return tb - ta || b.uid - a.uid;
  });
  return copy;
}

export async function GET(req: NextRequest) {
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
  const folder = searchParams.get("folder") || "INBOX";
  const scope = searchParams.get("scope") === "all" ? "all" : "folder";
  const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
  const limit = Math.min(80, Math.max(10, parseInt(searchParams.get("limit") || "40", 10) || 40));
  const q = (searchParams.get("q") || "").trim();
  const fromFilter = (searchParams.get("from") || "").trim();
  const toFilter = (searchParams.get("to") || "").trim();
  const subjectFilter = (searchParams.get("subject") || "").trim();
  const sinceDate = parseDateParam(searchParams.get("since"), false);
  const beforeDate = parseDateParam(searchParams.get("before"), true);
  const hasAttachment = searchParams.get("hasAttachment") === "1";
  const minSizeMb = Math.max(0, parseFloat(searchParams.get("minSizeMb") || "0") || 0);
  const filter = (searchParams.get("filter") || "all").toLowerCase();
  const sortRaw = (searchParams.get("sort") || "date_desc").toLowerCase();
  const sort: SortMode =
    sortRaw === "date_asc" || sortRaw === "size_desc" || sortRaw === "sender_asc"
      ? (sortRaw as SortMode)
      : "date_desc";

  const criteria: Record<string, any> = {};
  if (filter === "unread") criteria.seen = false;
  if (filter === "flagged") criteria.flagged = true;
  if (fromFilter) criteria.from = fromFilter;
  if (toFilter) criteria.to = toFilter;
  if (subjectFilter) criteria.subject = subjectFilter;
  if (sinceDate) criteria.since = sinceDate;
  if (beforeDate) criteria.before = beforeDate;
  if (minSizeMb > 0) criteria.larger = Math.round(minSizeMb * 1024 * 1024);
  if (q) {
    criteria.or = [
      { subject: q },
      { from: q },
      { to: q },
      { body: q },
    ];
  }
  const searchCriteria = Object.keys(criteria).length > 0 ? criteria : { all: true };

  const buildSummary = (msg: any, targetFolder: string): MailMessageSummary => {
    const env = msg.envelope;
    const dateRaw = env?.date || msg.internalDate || null;
    return {
      uid: msg.uid,
      folder: targetFolder,
      subject: env?.subject || "(Sin asunto)",
      from: mapAddresses(env?.from),
      to: mapAddresses(env?.to),
      cc: mapAddresses(env?.cc),
      date: dateRaw ? new Date(dateRaw).toISOString() : null,
      seen: Boolean(msg.flags?.has("\\Seen")),
      flagged: Boolean(msg.flags?.has("\\Flagged")),
      answered: Boolean(msg.flags?.has("\\Answered")),
      hasAttachments: bodyStructureHasAttachments(msg.bodyStructure),
      size: Number(msg.size) || 0,
    };
  };

  try {
    const result = await withImapClient(cfg, async (client) => {
      if (scope === "all") {
        const mailboxes = await client.list();
        const activeMeta = mapFolderMeta({ path: folder, name: folder });
        const includeTrashJunk = activeMeta.role === "trash" || activeMeta.role === "junk";

        const targets = mailboxes.filter((box) => {
          if (box.flags?.has("\\Noselect")) return false;
          const meta = mapFolderMeta(box);
          if (!includeTrashJunk && (meta.role === "trash" || meta.role === "junk")) {
            return false;
          }
          return true;
        });

        const collected: MailMessageSummary[] = [];
        for (const box of targets) {
          if (collected.length >= 200) break;
          const st = await client.status(box.path, { messages: true }).catch(() => null);
          if (!st || (Number(st.messages) || 0) === 0) continue;

          const lock = await client.getMailboxLock(box.path);
          try {
            const matched = await client.search(searchCriteria, { uid: true }).catch(() => []);
            const uids = (Array.isArray(matched) ? matched : [])
              .sort((a, b) => b - a)
              .slice(0, 40);
            if (uids.length === 0) continue;

            for await (const msg of client.fetch(
              uids,
              {
                uid: true,
                envelope: true,
                flags: true,
                bodyStructure: true,
                size: true,
                internalDate: true,
              },
              { uid: true }
            )) {
              const summary = buildSummary(msg, box.path);
              if (hasAttachment && !summary.hasAttachments) continue;
              collected.push(summary);
              if (collected.length >= 200) break;
            }
          } finally {
            lock.release();
          }
        }

        const sortedAll = sortMessages(collected, sort);
        const total = sortedAll.length;
        const start = (page - 1) * limit;
        return {
          folder: "__ALL__",
          scope: "all",
          messages: sortedAll.slice(start, start + limit),
          total,
          page,
          limit,
        };
      }

      // Single-folder mode with real date / size / sender sorting
      const lock = await client.getMailboxLock(folder);
      try {
        const matched = await client.search(searchCriteria, { uid: true });
        const allUids = Array.isArray(matched) ? matched : [];
        if (allUids.length === 0) {
          return { folder, scope: "folder", messages: [] as MailMessageSummary[], total: 0, page, limit };
        }

        // Filtros que requieren bodyStructure / envelope completo sobre ventana reciente
        if (hasAttachment || sort === "sender_asc") {
          const scanUids = [...allUids].sort((a, b) => b - a).slice(0, 600);
          const scanned: MailMessageSummary[] = [];
          for await (const msg of client.fetch(
            scanUids,
            {
              uid: true,
              envelope: true,
              flags: true,
              bodyStructure: true,
              size: true,
              internalDate: true,
            },
            { uid: true }
          )) {
            const summary = buildSummary(msg, folder);
            if (hasAttachment && !summary.hasAttachments) continue;
            scanned.push(summary);
          }
          const sortedItems = sortMessages(scanned, sort);
          const total = sortedItems.length;
          const start = (page - 1) * limit;
          return {
            folder,
            scope: "folder",
            messages: sortedItems.slice(start, start + limit),
            total,
            page,
            limit,
          };
        }

        let orderedUids: number[];
        if (allUids.length <= 1500) {
          // Fetch ligero de internalDate + size para ordenar realmente por fecha/peso
          const metaRows: Array<{ uid: number; ts: number; size: number }> = [];
          for await (const msg of client.fetch(
            allUids,
            { uid: true, internalDate: true, size: true },
            { uid: true }
          )) {
            const ts = msg.internalDate ? new Date(msg.internalDate).getTime() : 0;
            metaRows.push({
              uid: msg.uid,
              ts: Number.isFinite(ts) ? ts : 0,
              size: Number(msg.size) || 0,
            });
          }
          metaRows.sort((a, b) => {
            if (sort === "size_desc") return b.size - a.size || b.uid - a.uid;
            if (sort === "date_asc") return a.ts - b.ts || a.uid - b.uid;
            return b.ts - a.ts || b.uid - a.uid;
          });
          orderedUids = metaRows.map((r) => r.uid);
        } else {
          orderedUids = [...allUids].sort((a, b) =>
            sort === "date_asc" ? a - b : b - a
          );
        }

        const total = orderedUids.length;
        const start = (page - 1) * limit;
        const pageUids = orderedUids.slice(start, start + limit);

        if (pageUids.length === 0) {
          return { folder, scope: "folder", messages: [] as MailMessageSummary[], total, page, limit };
        }

        const items: MailMessageSummary[] = [];
        for await (const msg of client.fetch(
          pageUids,
          {
            uid: true,
            envelope: true,
            flags: true,
            bodyStructure: true,
            size: true,
            internalDate: true,
          },
          { uid: true }
        )) {
          items.push(buildSummary(msg, folder));
        }

        return {
          folder,
          scope: "folder",
          messages: sortMessages(items, sort),
          total,
          page,
          limit,
        };
      } finally {
        lock.release();
      }
    });

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
