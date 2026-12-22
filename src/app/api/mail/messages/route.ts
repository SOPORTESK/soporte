import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  bodyStructureHasAttachments,
  formatFriendlyMailError,
  getMailAccountConfig,
  mapAddresses,
  withImapClient,
  type MailMessageSummary,
} from "@/lib/mail-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
  const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
  const limit = Math.min(80, Math.max(10, parseInt(searchParams.get("limit") || "40", 10) || 40));
  const q = (searchParams.get("q") || "").trim();
  const filter = (searchParams.get("filter") || "all").toLowerCase();

  try {
    const result = await withImapClient(cfg, async (client) => {
      const lock = await client.getMailboxLock(folder);
      try {
        const criteria: Record<string, any> = {};
        if (filter === "unread") criteria.seen = false;
        if (filter === "flagged") criteria.flagged = true;
        if (q) {
          criteria.or = [
            { subject: q },
            { from: q },
            { to: q },
            { body: q },
          ];
        }

        const searchCriteria = Object.keys(criteria).length > 0 ? criteria : { all: true };
        const matched = await client.search(searchCriteria, { uid: true });
        const allUids = Array.isArray(matched) ? matched : [];
        allUids.sort((a, b) => b - a);

        const total = allUids.length;
        const start = (page - 1) * limit;
        const pageUids = allUids.slice(start, start + limit);

        if (pageUids.length === 0) {
          return { messages: [] as MailMessageSummary[], total, page, limit };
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
          const env = msg.envelope;
          const dateRaw = env?.date || msg.internalDate || null;
          items.push({
            uid: msg.uid,
            folder,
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
          });
        }

        items.sort((a, b) => b.uid - a.uid);
        return { messages: items, total, page, limit };
      } finally {
        lock.release();
      }
    });

    return NextResponse.json({ folder, ...result });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
