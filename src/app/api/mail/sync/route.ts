import { NextRequest, NextResponse } from "next/server";
import { simpleParser } from "mailparser";
import { createClient } from "@/lib/supabase/server";
import {
  bodyStructureHasAttachments,
  createSmtpTransporter,
  findSpecialFolderPath,
  formatFriendlyMailError,
  getMailAccountConfig,
  mapAddresses,
  withImapClient,
  type MailMessageSummary,
} from "@/lib/mail-client";
import {
  getMailUserPreferences,
  isSenderBlocked,
  saveMailUserPreferences,
  type MailRule,
} from "@/lib/mail-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function matchesRule(
  rule: MailRule,
  fromText: string,
  toText: string,
  subjectText: string
): boolean {
  const needle = String(rule.match || "").trim().toLowerCase();
  if (!needle) return false;
  if (rule.field === "from") return fromText.includes(needle);
  if (rule.field === "to") return toText.includes(needle);
  if (rule.field === "subject") return subjectText.includes(needle);
  return (
    fromText.includes(needle) ||
    toText.includes(needle) ||
    subjectText.includes(needle)
  );
}

async function processInboxRules(
  agentEmail: string,
  cfg: NonNullable<Awaited<ReturnType<typeof getMailAccountConfig>>>,
  forceRunOnUnread = false
) {
  const prefs = await getMailUserPreferences(agentEmail);
  const hasAnyAutomation =
    prefs.blockedSenders.length > 0 ||
    (prefs.forwarding.enabled && Boolean(prefs.forwarding.forwardTo)) ||
    prefs.rules.some((r) => r.enabled);

  if (!hasAnyAutomation) {
    return { processedCount: 0, movedCount: 0, forwardedCount: 0 };
  }

  const seenSet = new Set(prefs.processedRuleUids || []);
  let processedCount = 0;
  let movedCount = 0;
  let forwardedCount = 0;
  let prefsDirty = false;

  await withImapClient(cfg, async (client) => {
    const junkPath = await findSpecialFolderPath(client, "junk");
    const trashPath = await findSpecialFolderPath(client, "trash");
    const archivePath = await findSpecialFolderPath(client, "archive");

    const lock = await client.getMailboxLock("INBOX");
    try {
      const criteria = forceRunOnUnread ? { all: true } : { seen: false };
      const rawUids = await client.search(criteria, { uid: true });
      const candidates = (Array.isArray(rawUids) ? rawUids : [])
        .sort((a, b) => b - a)
        .slice(0, forceRunOnUnread ? 60 : 25)
        .filter((uid) => forceRunOnUnread || !seenSet.has(uid));

      if (candidates.length === 0) return;

      const transporter = createSmtpTransporter(cfg);

      for (const uid of candidates) {
        const fetched = await client.fetchOne(
          String(uid),
          { uid: true, envelope: true, flags: true, source: true },
          { uid: true }
        );
        if (!fetched) continue;

        const env = fetched.envelope;
        const fromArr = mapAddresses(env?.from);
        const toArr = mapAddresses(env?.to);
        const fromAddrs = fromArr.map((a) => a.address.toLowerCase()).filter(Boolean);
        const fromText = fromArr
          .map((a) => `${a.name} ${a.address}`.toLowerCase())
          .join(" ");
        const toText = toArr
          .map((a) => `${a.name} ${a.address}`.toLowerCase())
          .join(" ");
        const subjectText = String(env?.subject || "").toLowerCase();

        seenSet.add(uid);
        prefsDirty = true;
        processedCount++;

        // 1. Bloqueo de remitentes → Correo no deseado
        if (isSenderBlocked(fromAddrs, prefs.blockedSenders)) {
          if (junkPath) {
            try {
              await client.messageMove(String(uid), junkPath, { uid: true });
              movedCount++;
            } catch {}
          }
          continue;
        }

        // 2. Desvío automático global (solo para correos nuevos no procesados)
        let movedAway = false;
        if (
          !forceRunOnUnread &&
          prefs.forwarding.enabled &&
          prefs.forwarding.forwardTo &&
          fetched.source
        ) {
          try {
            const parsed = await simpleParser(fetched.source);
            await transporter.sendMail({
              from: cfg.email,
              to: prefs.forwarding.forwardTo,
              subject: `[Desviado] ${parsed.subject || "(Sin asunto)"}`,
              text: parsed.text || "",
              html: typeof parsed.html === "string" ? parsed.html : parsed.textAsHtml || "",
              attachments: (parsed.attachments || []).map((a) => ({
                filename: a.filename || "adjunto",
                content: a.content,
                contentType: a.contentType,
              })),
            });
            forwardedCount++;
            if (!prefs.forwarding.keepCopy && (archivePath || trashPath)) {
              await client.messageMove(String(uid), (archivePath || trashPath)!, {
                uid: true,
              });
              movedCount++;
              movedAway = true;
            }
          } catch (fwdErr) {
            console.warn("[mail/sync] Error forwarding UID", uid, fwdErr);
          }
        }

        if (movedAway) continue;

        // 3. Reglas personalizadas del usuario
        for (const rule of prefs.rules) {
          if (!rule.enabled) continue;
          if (!matchesRule(rule, fromText, toText, subjectText)) continue;

          try {
            if (rule.action === "markRead") {
              await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
            } else if (rule.action === "flag") {
              await client.messageFlagsAdd(String(uid), ["\\Flagged"], { uid: true });
            } else if (rule.action === "forward" && rule.forwardTo && fetched.source) {
              const parsed = await simpleParser(fetched.source);
              await transporter.sendMail({
                from: cfg.email,
                to: rule.forwardTo,
                subject: `[Regla: ${rule.name}] ${parsed.subject || "(Sin asunto)"}`,
                text: parsed.text || "",
                html: typeof parsed.html === "string" ? parsed.html : parsed.textAsHtml || "",
                attachments: (parsed.attachments || []).map((a) => ({
                  filename: a.filename || "adjunto",
                  content: a.content,
                  contentType: a.contentType,
                })),
              });
              forwardedCount++;
            } else if (rule.action === "move" && rule.targetFolder) {
              await client.messageMove(String(uid), rule.targetFolder, { uid: true });
              movedCount++;
              break;
            } else if (rule.action === "delete" && trashPath) {
              await client.messageMove(String(uid), trashPath, { uid: true });
              movedCount++;
              break;
            }
          } catch (ruleErr) {
            console.warn("[mail/sync] Error applying rule", rule.name, ruleErr);
          }
        }
      }
    } finally {
      lock.release();
    }
  });

  if (prefsDirty) {
    await saveMailUserPreferences(agentEmail, {
      ...prefs,
      processedRuleUids: Array.from(seenSet),
    });
  }

  return { processedCount, movedCount, forwardedCount };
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
    return NextResponse.json({ configured: false, unseen: 0, newMessages: [] });
  }

  const { searchParams } = new URL(req.url);
  const folder = searchParams.get("folder") || "INBOX";
  const lastUid = parseInt(searchParams.get("lastUid") || "0", 10) || 0;
  const summaryOnly = searchParams.get("summaryOnly") === "1";
  const runRules = searchParams.get("runRules") === "1";

  try {
    let automation = { processedCount: 0, movedCount: 0, forwardedCount: 0 };
    if (runRules) {
      automation = await processInboxRules(user.email, cfg, false);
    }

    const syncData = await withImapClient(cfg, async (client) => {
      const inboxStatus = await client.status("INBOX", {
        messages: true,
        unseen: true,
        uidNext: true,
      });

      const unseen = inboxStatus ? Number(inboxStatus.unseen) || 0 : 0;
      const totalInbox = inboxStatus ? Number(inboxStatus.messages) || 0 : 0;
      const uidNext = inboxStatus ? Number(inboxStatus.uidNext) || 0 : 0;

      let latestUnread: {
        uid: number;
        subject: string;
        from: string;
        date: string | null;
      } | null = null;
      let newMessages: MailMessageSummary[] = [];

      if (summaryOnly && unseen > 0) {
        const lock = await client.getMailboxLock("INBOX");
        try {
          const unreadUids = await client.search({ seen: false }, { uid: true });
          const list = Array.isArray(unreadUids) ? unreadUids : [];
          if (list.length > 0) {
            const topUid = Math.max(...list);
            const msg = await client.fetchOne(
              String(topUid),
              { uid: true, envelope: true, internalDate: true },
              { uid: true }
            );
            if (msg && msg.envelope) {
              const fromArr = mapAddresses(msg.envelope.from);
              latestUnread = {
                uid: msg.uid,
                subject: msg.envelope.subject || "(Sin asunto)",
                from: fromArr[0]?.name || fromArr[0]?.address || "Remitente",
                date: (msg.envelope.date || msg.internalDate)
                  ? new Date((msg.envelope.date || msg.internalDate) as any).toISOString()
                  : null,
              };
            }
          }
        } finally {
          lock.release();
        }
      }

      if (!summaryOnly && lastUid > 0) {
        const lock = await client.getMailboxLock(folder);
        try {
          const matched = await client.search({ uid: `${lastUid + 1}:*` }, { uid: true });
          const freshUids = (Array.isArray(matched) ? matched : []).filter(
            (u) => u > lastUid
          );
          if (freshUids.length > 0) {
            for await (const msg of client.fetch(
              freshUids,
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
              newMessages.push({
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
            newMessages.sort((a, b) => b.uid - a.uid);
          }
        } finally {
          lock.release();
        }
      }

      return { unseen, totalInbox, uidNext, latestUnread, newMessages };
    });

    return NextResponse.json({
      configured: true,
      ...syncData,
      automation,
      ts: Date.now(),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err), configured: true },
      { status: 500 }
    );
  }
}

export async function POST() {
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
    const result = await processInboxRules(user.email, cfg, true);
    return NextResponse.json({ success: true, ...result });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
