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

function normalizeMatchText(value: string): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function matchesRule(
  rule: MailRule,
  fromText: string,
  toText: string,
  subjectText: string
): boolean {
  const needle = normalizeMatchText(rule.match || "");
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
  forceRunOnAll = false,
  sourceFolder = "INBOX"
) {
  const prefs = await getMailUserPreferences(agentEmail);
  const activeRules = prefs.rules.filter((r) => r.enabled);
  const hasForwarding =
    !forceRunOnAll && prefs.forwarding.enabled && Boolean(prefs.forwarding.forwardTo);
  const hasAnyAutomation =
    prefs.blockedSenders.length > 0 || hasForwarding || activeRules.length > 0;

  if (!hasAnyAutomation) {
    return {
      processedCount: 0,
      movedCount: 0,
      forwardedCount: 0,
      flaggedCount: 0,
      markedReadCount: 0,
      errorCount: 0,
      lastError: null as string | null,
    };
  }

  const seenSet = new Set(prefs.processedRuleUids || []);
  let processedCount = 0;
  let movedCount = 0;
  let forwardedCount = 0;
  let flaggedCount = 0;
  let markedReadCount = 0;
  let errorCount = 0;
  let lastError: string | null = null;
  let prefsDirty = false;

  await withImapClient(cfg, async (client) => {
    const mailboxes = await client.list();
    const delimiter = mailboxes[0]?.delimiter || ".";
    const inboxPrefixLower = `inbox${delimiter}`.toLowerCase();
    const folderLookup = new Map<string, string>();
    for (const box of mailboxes) {
      folderLookup.set(normalizeMatchText(box.path), box.path);
      const relPath = box.path.toLowerCase().startsWith(inboxPrefixLower)
        ? box.path.slice(inboxPrefixLower.length)
        : box.path;
      const normRel = normalizeMatchText(relPath);
      if (normRel && !folderLookup.has(normRel)) {
        folderLookup.set(normRel, box.path);
      }
      const shortName = normalizeMatchText(String(box.name || box.path));
      if (shortName && !folderLookup.has(shortName)) {
        folderLookup.set(shortName, box.path);
      }
    }

    const resolveTargetFolder = (rawTarget?: string): string | null => {
      if (!rawTarget) return null;
      const norm = normalizeMatchText(rawTarget);
      if (folderLookup.has(norm)) return folderLookup.get(norm)!;
      const parts = rawTarget.split(/[\/.]+/).map((p) => p.trim()).filter(Boolean);
      const normLeaf = normalizeMatchText(parts[parts.length - 1] || "");
      if (normLeaf && folderLookup.has(normLeaf)) return folderLookup.get(normLeaf)!;
      return rawTarget;
    };

    const junkPath = await findSpecialFolderPath(client, "junk");
    const trashPath = await findSpecialFolderPath(client, "trash");
    const archivePath = await findSpecialFolderPath(client, "archive");

    const effectiveSource = sourceFolder.trim() || "INBOX";
    const lock = await client.getMailboxLock(effectiveSource);
    try {
      const criteria = forceRunOnAll ? { all: true } : { seen: false };
      const rawUids = await client.search(criteria, { uid: true });
      const sortedUids = (Array.isArray(rawUids) ? rawUids : []).sort((a, b) => b - a);
      const candidates = forceRunOnAll
        ? sortedUids.slice(0, 5000)
        : sortedUids.filter((uid) => !seenSet.has(uid)).slice(0, 100);

      if (candidates.length === 0) return;

      // Batch-fetch únicamente envelope + flags en lotes de 400 (rápido y seguro en IMAP)
      const fetchedList: Array<{
        uid: number;
        fromAddrs: string[];
        fromText: string;
        toText: string;
        subjectText: string;
      }> = [];

      for (let i = 0; i < candidates.length; i += 400) {
        const chunk = candidates.slice(i, i + 400);
        for await (const fetched of client.fetch(
          chunk,
          { uid: true, envelope: true, flags: true },
          { uid: true }
        )) {
          const env = fetched.envelope;
          const fromArr = mapAddresses(env?.from);
          const toArr = mapAddresses(env?.to);
          const fromAddrs = fromArr.map((a) => a.address.toLowerCase()).filter(Boolean);
          const fromText = normalizeMatchText(
            fromArr.map((a) => `${a.name} ${a.address}`).join(" ")
          );
          const toText = normalizeMatchText(
            toArr.map((a) => `${a.name} ${a.address}`).join(" ")
          );
          const subjectText = normalizeMatchText(String(env?.subject || ""));
          fetchedList.push({
            uid: fetched.uid,
            fromAddrs,
            fromText,
            toText,
            subjectText,
          });
        }
      }

      let transporter: ReturnType<typeof createSmtpTransporter> | null = null;
      const getTransporter = () => {
        if (!transporter) transporter = createSmtpTransporter(cfg);
        return transporter;
      };

      const movesByTarget = new Map<string, number[]>();
      const markReadUids: number[] = [];
      const flagUids: number[] = [];

      const queueMove = (target: string, uid: number) => {
        if (!target) return;
        const targetLower = target.trim().toLowerCase();
        const sourceLower = effectiveSource.trim().toLowerCase();
        if (targetLower === sourceLower) return;
        if (sourceLower === "inbox" && target.trim().toUpperCase() === "INBOX") return;
        const arr = movesByTarget.get(target);
        if (arr) arr.push(uid);
        else movesByTarget.set(target, [uid]);
      };

      for (const item of fetchedList) {
        const { uid, fromAddrs, fromText, toText, subjectText } = item;
        seenSet.add(uid);
        prefsDirty = true;
        processedCount++;

        // 1. Bloqueo de remitentes → Correo no deseado
        if (isSenderBlocked(fromAddrs, prefs.blockedSenders)) {
          if (junkPath) {
            queueMove(junkPath, uid);
          }
          continue;
        }

        // 2. Desvío automático global (solo para correos nuevos no procesados)
        let movedAway = false;
        if (hasForwarding) {
          try {
            const rawMsg = await client.fetchOne(
              String(uid),
              { source: true },
              { uid: true }
            );
            if (rawMsg && rawMsg.source) {
              const parsed = await simpleParser(rawMsg.source);
              await getTransporter().sendMail({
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
                queueMove((archivePath || trashPath)!, uid);
                movedAway = true;
              }
            }
          } catch (fwdErr: any) {
            errorCount++;
            lastError = fwdErr?.message || "Error al desviar correo";
            console.warn("[mail/sync] Error forwarding UID", uid, fwdErr);
          }
        }

        if (movedAway) continue;

        // 3. Reglas personalizadas del usuario
        for (const rule of activeRules) {
          if (!matchesRule(rule, fromText, toText, subjectText)) continue;

          try {
            if (rule.action === "markRead") {
              markReadUids.push(uid);
            } else if (rule.action === "flag") {
              flagUids.push(uid);
            } else if (rule.action === "forward" && rule.forwardTo) {
              const rawMsg = await client.fetchOne(
                String(uid),
                { source: true },
                { uid: true }
              );
              if (rawMsg && rawMsg.source) {
                const parsed = await simpleParser(rawMsg.source);
                await getTransporter().sendMail({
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
              }
            } else if (rule.action === "move" && rule.targetFolder) {
              const resolved = resolveTargetFolder(rule.targetFolder);
              if (
                resolved &&
                resolved.trim().toLowerCase() !== effectiveSource.trim().toLowerCase()
              ) {
                queueMove(resolved, uid);
                break;
              }
            } else if (rule.action === "delete" && trashPath) {
              queueMove(trashPath, uid);
              break;
            }
          } catch (ruleErr: any) {
            errorCount++;
            lastError = ruleErr?.message || `Error en regla "${rule.name}"`;
            console.warn("[mail/sync] Error applying rule", rule.name, ruleErr);
          }
        }
      }

      // Ejecutar flags en lote (chunks de 200)
      if (markReadUids.length > 0) {
        try {
          for (let i = 0; i < markReadUids.length; i += 200) {
            await client.messageFlagsAdd(markReadUids.slice(i, i + 200), ["\\Seen"], { uid: true });
          }
          markedReadCount += markReadUids.length;
        } catch (err: any) {
          errorCount++;
          lastError = err?.message || "Error al marcar correos como leídos";
        }
      }
      if (flagUids.length > 0) {
        try {
          for (let i = 0; i < flagUids.length; i += 200) {
            await client.messageFlagsAdd(flagUids.slice(i, i + 200), ["\\Flagged"], { uid: true });
          }
          flaggedCount += flagUids.length;
        } catch (err: any) {
          errorCount++;
          lastError = err?.message || "Error al destacar correos";
        }
      }

      // Ejecutar movimientos en lote por carpeta destino (chunks de 200)
      for (const [targetPath, uids] of Array.from(movesByTarget.entries())) {
        try {
          for (let i = 0; i < uids.length; i += 200) {
            await client.messageMove(uids.slice(i, i + 200), targetPath, { uid: true });
          }
          movedCount += uids.length;
        } catch (moveErr: any) {
          errorCount++;
          lastError = `No se pudo mover a "${targetPath}": ${moveErr?.message || "error IMAP"}`;
          console.warn("[mail/sync] Error moving UIDs to", targetPath, moveErr);
        }
      }
    } finally {
      lock.release();
    }
  });

  if (prefsDirty) {
    // Limitar processedRuleUids a los 2000 más recientes para no inflar el JSON
    const trimmedUids = Array.from(seenSet)
      .sort((a, b) => b - a)
      .slice(0, 2000);
    await saveMailUserPreferences(agentEmail, {
      ...prefs,
      processedRuleUids: trimmedUids,
    });
  }

  return {
    processedCount,
    movedCount,
    forwardedCount,
    flaggedCount,
    markedReadCount,
    errorCount,
    lastError,
  };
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
    const body = await req.json().catch(() => null);
    const folder =
      typeof body?.folder === "string" && body.folder.trim()
        ? body.folder.trim()
        : "INBOX";
    const result = await processInboxRules(user.email, cfg, true, folder);
    return NextResponse.json({ success: true, folder, ...result });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  }
}
