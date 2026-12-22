import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  formatFriendlyMailError,
  getMailAccountConfig,
  withImapClient,
} from "@/lib/mail-client";
import {
  getMailUserPreferences,
  saveMailUserPreferences,
  type MailContactGroup,
  type MailRule,
  type MailRuleActionType,
  type MailRuleConditionField,
} from "@/lib/mail-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const inFlightImports = new Set<string>();

function normalizeKey(str: string): string {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

const SYSTEM_FOLDER_ALIASES = new Set<string>([
  "inbox",
  "bandeja de entrada",
  "drafts",
  "borrador",
  "borradores",
  "sent",
  "sent items",
  "sent messages",
  "enviados",
  "elementos enviados",
  "trash",
  "deleted",
  "deleted items",
  "papelera",
  "elementos eliminados",
  "spam",
  "junk",
  "junk e-mail",
  "correo no deseado",
  "outbox",
  "bandeja de salida",
  "archive",
  "archivo",
  "notes",
  "notas",
  "calendar",
  "calendario",
  "contacts",
  "contactos",
  "tasks",
  "tareas",
  "journal",
  "diario",
  "conversation history",
  "historial de conversaciones",
  "sync issues",
  "problemas de sincronizacion",
  "rss feeds",
  "fuentes rss",
  "suggested contacts",
  "contactos sugeridos",
  "quick step settings",
  "social activity notifications",
]);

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

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Solicitud inválida" }, { status: 400 });
  }

  const reqEmail = String(body?.email || "").trim().toLowerCase();
  const cfgEmail = cfg.email.trim().toLowerCase();

  // Seguridad estricta: solo importar el perfil del correo que inició sesión
  if (!reqEmail || reqEmail !== cfgEmail) {
    return NextResponse.json(
      { error: "El correo de importación no coincide con la sesión activa." },
      { status: 403 }
    );
  }

  const prefs = await getMailUserPreferences(user.email);
  const brokenRelativeImgRe =
    /<img[^>]+src=["'](?!https?:|data:|cid:)[^"']+["']/i;

  if (body?.repairSignatureOnly === true) {
    const incomingSig =
      typeof body?.signatureHtml === "string" ? body.signatureHtml.trim() : "";
    if (!incomingSig || brokenRelativeImgRe.test(incomingSig)) {
      return NextResponse.json({
        success: false,
        signatureRepaired: false,
        preferences: prefs,
      });
    }
    const savedPrefs = await saveMailUserPreferences(user.email, {
      ...prefs,
      typography: {
        ...prefs.typography,
        signatureHtml: incomingSig,
        autoAppendSignature: true,
      },
    });
    return NextResponse.json({
      success: true,
      signatureRepaired: true,
      preferences: savedPrefs,
    });
  }

  const alreadyImported =
    prefs.outlookImportedEmail?.trim().toLowerCase() === cfgEmail &&
    !body?.force;

  if (inFlightImports.has(cfgEmail) || alreadyImported) {
    return NextResponse.json({
      success: true,
      alreadyImported: true,
      createdFolders: 0,
      addedRules: 0,
      addedGroups: 0,
      signatureImported: false,
      preferences: prefs,
    });
  }

  inFlightImports.add(cfgEmail);

  try {
    const rawFolders: string[] = Array.isArray(body?.folders)
      ? body.folders.map((f: unknown) => String(f || "").trim()).filter(Boolean)
      : [];
    const rawRules: Array<Record<string, any>> = Array.isArray(body?.rules)
      ? body.rules
      : [];
    const rawGroups: Array<Record<string, any>> = Array.isArray(body?.groups)
      ? body.groups
      : [];
    const signatureHtml =
      typeof body?.signatureHtml === "string" ? body.signatureHtml.trim() : "";

    // 1. Crear carpetas/subcarpetas faltantes en el servidor IMAP (sin duplicar)
    let createdFolders = 0;
    const folderNameToPath = new Map<string, string>();
    const hasMoveRule = rawRules.some(
      (r) => String(r?.action || "").toLowerCase() === "move"
    );

    if (rawFolders.length > 0 || hasMoveRule) {
      await withImapClient(cfg, async (client) => {
        const existingList = await client.list();
        const delimiter = existingList[0]?.delimiter || ".";
        const inboxPrefixLower = `inbox${delimiter}`.toLowerCase();
        const hasInboxPrefix = existingList.some((b) =>
          b.path.toLowerCase().startsWith(inboxPrefixLower)
        );
        const inboxPrefix = hasInboxPrefix ? `INBOX${delimiter}` : "";

        const existingFullPaths = new Map<string, string>();
        const existingRelativePaths = new Map<string, string>();
        const existingTopLevelNames = new Map<string, string>();

        for (const box of existingList) {
          const normFull = normalizeKey(box.path);
          existingFullPaths.set(normFull, box.path);
          folderNameToPath.set(normFull, box.path);

          const relPath = box.path.toLowerCase().startsWith(inboxPrefixLower)
            ? box.path.slice(inboxPrefixLower.length)
            : box.path;
          const normRel = normalizeKey(relPath);
          if (normRel) {
            existingRelativePaths.set(normRel, box.path);
            folderNameToPath.set(normRel, box.path);
          }

          const relParts = relPath.split(delimiter).filter(Boolean);
          if (relParts.length === 1) {
            const normTop = normalizeKey(relParts[0]);
            if (normTop && normTop !== "inbox") {
              existingTopLevelNames.set(normTop, box.path);
            }
          }
          if (relParts.length > 0) {
            folderNameToPath.set(relParts.map(normalizeKey).join("/"), box.path);
            const normLeaf = normalizeKey(relParts[relParts.length - 1]);
            if (normLeaf && !folderNameToPath.has(normLeaf)) {
              folderNameToPath.set(normLeaf, box.path);
            }
          }

          const shortName = normalizeKey(String(box.name || box.path));
          if (shortName && !folderNameToPath.has(shortName)) {
            folderNameToPath.set(shortName, box.path);
          }
        }

        const dedupedFolders: Array<{ parts: string[]; rawLower: string }> = [];
        const seenNormPaths = new Set<string>();

        for (const rawPath of rawFolders.slice(0, 120)) {
          const parts = rawPath
            .split("/")
            .map((p) => p.replace(/[\\/]/g, "-").trim())
            .filter(Boolean);
          while (
            parts.length > 1 &&
            ["inbox", "bandeja de entrada"].includes(normalizeKey(parts[0]))
          ) {
            parts.shift();
          }
          if (parts.length === 0) continue;
          if (SYSTEM_FOLDER_ALIASES.has(normalizeKey(parts[0]))) continue;

          const normSlashPath = parts.map(normalizeKey).join("/");
          if (seenNormPaths.has(normSlashPath)) continue;
          seenNormPaths.add(normSlashPath);

          dedupedFolders.push({
            parts,
            rawLower: normalizeKey(rawPath),
          });
        }

        for (const { parts, rawLower } of dedupedFolders) {
          const relativeImapPath = parts.join(delimiter);
          const targetImapPath = inboxPrefix
            ? `${inboxPrefix}${relativeImapPath}`
            : relativeImapPath;

          const normTarget = normalizeKey(targetImapPath);
          const normRel = normalizeKey(relativeImapPath);
          const normLeaf = normalizeKey(parts[parts.length - 1]);
          const normSlashPath = parts.map(normalizeKey).join("/");

          const existingMatch =
            existingFullPaths.get(normTarget) ||
            existingFullPaths.get(normRel) ||
            existingRelativePaths.get(normRel) ||
            (parts.length === 1 ? existingTopLevelNames.get(normLeaf) : undefined);

          if (existingMatch) {
            folderNameToPath.set(normLeaf, existingMatch);
            folderNameToPath.set(normSlashPath, existingMatch);
            folderNameToPath.set(rawLower, existingMatch);
            continue;
          }

          try {
            await client.mailboxCreate(targetImapPath);
            existingFullPaths.set(normTarget, targetImapPath);
            existingRelativePaths.set(normRel, targetImapPath);
            if (parts.length === 1) {
              existingTopLevelNames.set(normLeaf, targetImapPath);
            }
            folderNameToPath.set(normTarget, targetImapPath);
            folderNameToPath.set(normRel, targetImapPath);
            folderNameToPath.set(normLeaf, targetImapPath);
            folderNameToPath.set(normSlashPath, targetImapPath);
            folderNameToPath.set(rawLower, targetImapPath);
            createdFolders++;
          } catch {}
        }
      });
    }

    // 2. Combinar reglas, grupos y firma en preferencias del usuario (sin duplicados)
    const existingRuleKeys = new Set(
      prefs.rules.map(
        (r) =>
          `${normalizeKey(r.field)}|${normalizeKey(r.match)}|${normalizeKey(r.action)}|${normalizeKey(r.targetFolder || "")}|${normalizeKey(r.forwardTo || "")}`
      )
    );
    const addedRulesList: MailRule[] = [];
    const ts = Date.now();

    for (let i = 0; i < rawRules.length; i++) {
      const rr = rawRules[i];
      const fieldRaw = normalizeKey(String(rr?.field || "from"));
      const field: MailRuleConditionField = [
        "from",
        "subject",
        "to",
        "any",
      ].includes(fieldRaw)
        ? (fieldRaw as MailRuleConditionField)
        : "from";
      const match = String(rr?.match || "").trim();
      const actionRaw = normalizeKey(String(rr?.action || ""));
      const action: MailRuleActionType = [
        "move",
        "markRead",
        "flag",
        "forward",
        "delete",
      ].includes(actionRaw)
        ? (actionRaw as MailRuleActionType)
        : "move";

      if (!match) continue;

      let targetFolder: string | undefined;
      if (action === "move") {
        const tfRaw = normalizeKey(
          String(rr?.targetFolderName || rr?.targetFolder || "")
        );
        targetFolder = tfRaw
          ? folderNameToPath.get(tfRaw) || String(rr?.targetFolderName || rr?.targetFolder || "").trim()
          : undefined;
        if (!targetFolder) continue;
      }

      const forwardTo =
        action === "forward" ? String(rr?.forwardTo || "").trim() : undefined;
      if (action === "forward" && !forwardTo) continue;

      const dedupeKey = `${normalizeKey(field)}|${normalizeKey(match)}|${normalizeKey(action)}|${normalizeKey(targetFolder || "")}|${normalizeKey(forwardTo || "")}`;
      if (existingRuleKeys.has(dedupeKey)) continue;
      existingRuleKeys.add(dedupeKey);

      addedRulesList.push({
        id: `ol-rule-${ts}-${i}`,
        name: String(rr?.name || `Regla Outlook: ${match}`).trim(),
        enabled: true,
        field,
        match,
        action,
        ...(targetFolder ? { targetFolder } : {}),
        ...(forwardTo ? { forwardTo } : {}),
      });
    }

    const existingGroupNames = new Set(
      prefs.groups.map((g) => normalizeKey(g.name))
    );
    const addedGroupsList: MailContactGroup[] = [];

    for (let i = 0; i < rawGroups.length; i++) {
      const rg = rawGroups[i];
      const name = String(rg?.name || "").trim();
      const normName = normalizeKey(name);
      const emails = Array.isArray(rg?.emails)
        ? (Array.from(
            new Set(
              rg.emails
                .map((e: unknown) => String(e || "").trim().toLowerCase())
                .filter((e: string) => e.includes("@"))
            )
          ) as string[])
        : [];
      if (!name || emails.length === 0) continue;
      if (existingGroupNames.has(normName)) continue;
      existingGroupNames.add(normName);
      addedGroupsList.push({
        id: `ol-grp-${ts}-${i}`,
        name,
        emails,
      });
    }

    let signatureImported = false;
    const nextTypography = { ...prefs.typography };
    const existingSigBroken = brokenRelativeImgRe.test(
      nextTypography.signatureHtml || ""
    );
    const incomingSigValid =
      Boolean(signatureHtml) && !brokenRelativeImgRe.test(signatureHtml);
    if (
      signatureHtml &&
      (!nextTypography.signatureHtml.trim() ||
        (existingSigBroken && incomingSigValid))
    ) {
      nextTypography.signatureHtml = signatureHtml;
      nextTypography.autoAppendSignature = true;
      signatureImported = true;
    }

    const savedPrefs = await saveMailUserPreferences(user.email, {
      ...prefs,
      rules: [...prefs.rules, ...addedRulesList],
      groups: [...prefs.groups, ...addedGroupsList],
      typography: nextTypography,
      outlookImportedAt: new Date().toISOString(),
      outlookImportedEmail: cfgEmail,
    });

    return NextResponse.json({
      success: true,
      createdFolders,
      addedRules: addedRulesList.length,
      addedGroups: addedGroupsList.length,
      signatureImported,
      preferences: savedPrefs,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: formatFriendlyMailError(err) },
      { status: 500 }
    );
  } finally {
    inFlightImports.delete(cfgEmail);
  }
}
