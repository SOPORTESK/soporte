import { createServiceClient } from "@/lib/supabase/service";

export type MailRuleConditionField = "from" | "subject" | "to" | "any";
export type MailRuleActionType = "move" | "markRead" | "flag" | "forward" | "delete";

export interface MailRule {
  id: string;
  name: string;
  enabled: boolean;
  field: MailRuleConditionField;
  match: string;
  action: MailRuleActionType;
  targetFolder?: string;
  forwardTo?: string;
}

export interface MailContactGroup {
  id: string;
  name: string;
  emails: string[];
}

export interface MailForwardingConfig {
  enabled: boolean;
  forwardTo: string;
  keepCopy: boolean;
}

export interface MailTypographyConfig {
  fontFamily: string;
  fontSize: string;
  textColor: string;
  signatureHtml: string;
  autoAppendSignature: boolean;
}

export interface MailUserPreferences {
  blockedSenders: string[];
  rules: MailRule[];
  groups: MailContactGroup[];
  forwarding: MailForwardingConfig;
  typography: MailTypographyConfig;
  pinnedMessages: string[];
  processedRuleUids: number[];
  outlookImportedAt?: string;
  outlookImportedEmail?: string;
  hideLocalArchive?: boolean;
  updatedAt?: string;
}

export const DEFAULT_MAIL_PREFERENCES: MailUserPreferences = {
  blockedSenders: [],
  rules: [],
  groups: [],
  forwarding: {
    enabled: false,
    forwardTo: "",
    keepCopy: true,
  },
  typography: {
    fontFamily: "Segoe UI",
    fontSize: "14px",
    textColor: "#1f2937",
    signatureHtml: "",
    autoAppendSignature: false,
  },
  pinnedMessages: [],
  processedRuleUids: [],
};

export function getMailPrefsKey(agentEmail: string): string {
  return `mail_prefs_${String(agentEmail || "").trim().toLowerCase()}`;
}

export function sanitizeMailPreferences(
  raw: Partial<MailUserPreferences> | null | undefined
): MailUserPreferences {
  const src = raw || {};
  const blockedSenders = Array.isArray(src.blockedSenders)
    ? Array.from(
        new Set(
          src.blockedSenders
            .map((v) => String(v || "").trim().toLowerCase())
            .filter(Boolean)
        )
      )
    : [];

  const rules: MailRule[] = Array.isArray(src.rules)
    ? src.rules
        .filter((r) => r && r.match && r.action)
        .map((r) => ({
          id: String(r.id || `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
          name: String(r.name || "Regla").trim(),
          enabled: r.enabled !== false,
          field: (["from", "subject", "to", "any"].includes(r.field)
            ? r.field
            : "from") as MailRuleConditionField,
          match: String(r.match || "").trim(),
          action: (["move", "markRead", "flag", "forward", "delete"].includes(r.action)
            ? r.action
            : "move") as MailRuleActionType,
          ...(r.targetFolder ? { targetFolder: String(r.targetFolder).trim() } : {}),
          ...(r.forwardTo ? { forwardTo: String(r.forwardTo).trim() } : {}),
        }))
    : [];

  const groups: MailContactGroup[] = Array.isArray(src.groups)
    ? src.groups
        .filter((g) => g && g.name)
        .map((g) => ({
          id: String(g.id || `grp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
          name: String(g.name).trim(),
          emails: Array.isArray(g.emails)
            ? Array.from(
                new Set(
                  g.emails
                    .map((e) => String(e || "").trim().toLowerCase())
                    .filter((e) => e.includes("@"))
                )
              )
            : [],
        }))
    : [];

  const forwarding: MailForwardingConfig = {
    enabled: Boolean(src.forwarding?.enabled),
    forwardTo: String(src.forwarding?.forwardTo || "").trim(),
    keepCopy: src.forwarding?.keepCopy !== false,
  };

  const typography: MailTypographyConfig = {
    fontFamily: String(src.typography?.fontFamily || "Segoe UI").trim() || "Segoe UI",
    fontSize: String(src.typography?.fontSize || "14px").trim() || "14px",
    textColor: String(src.typography?.textColor || "#1f2937").trim() || "#1f2937",
    signatureHtml: String(src.typography?.signatureHtml || ""),
    autoAppendSignature: Boolean(src.typography?.autoAppendSignature),
  };

  const processedRuleUids = Array.isArray(src.processedRuleUids)
    ? Array.from(
        new Set(
          src.processedRuleUids
            .map((u) => Number(u))
            .filter((u) => Number.isFinite(u) && u > 0)
        )
      )
        .sort((a, b) => b - a)
        .slice(0, 300)
    : [];

  const pinnedMessages = Array.isArray(src.pinnedMessages)
    ? Array.from(
        new Set(
          src.pinnedMessages
            .map((k) => String(k || "").trim())
            .filter(Boolean)
        )
      ).slice(0, 200)
    : [];

  return {
    blockedSenders,
    rules,
    groups,
    forwarding,
    typography,
    pinnedMessages,
    processedRuleUids,
    ...(src.outlookImportedAt ? { outlookImportedAt: String(src.outlookImportedAt) } : {}),
    ...(src.outlookImportedEmail
      ? { outlookImportedEmail: String(src.outlookImportedEmail).trim().toLowerCase() }
      : {}),
    ...(src.hideLocalArchive ? { hideLocalArchive: true } : {}),
    updatedAt: src.updatedAt,
  };
}

export async function getMailUserPreferences(
  agentEmail: string
): Promise<MailUserPreferences> {
  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from("sek_app_settings")
    .select("value")
    .eq("key", getMailPrefsKey(agentEmail))
    .maybeSingle();

  if (error || !data?.value) {
    return sanitizeMailPreferences(DEFAULT_MAIL_PREFERENCES);
  }

  try {
    const parsed = JSON.parse(data.value) as Partial<MailUserPreferences>;
    return sanitizeMailPreferences(parsed);
  } catch {
    return sanitizeMailPreferences(DEFAULT_MAIL_PREFERENCES);
  }
}

export async function saveMailUserPreferences(
  agentEmail: string,
  prefs: Partial<MailUserPreferences>
): Promise<MailUserPreferences> {
  const clean = sanitizeMailPreferences({
    ...prefs,
    updatedAt: new Date().toISOString(),
  });
  const supabase = createServiceClient();
  const { error } = await supabase.from("sek_app_settings").upsert(
    {
      key: getMailPrefsKey(agentEmail),
      value: JSON.stringify(clean),
      iv: "none",
      tag: "none",
      updated_at: clean.updatedAt,
    },
    { onConflict: "key" }
  );
  if (error) throw error;
  return clean;
}

export function isSenderBlocked(
  senderAddresses: string[],
  blockedSenders: string[]
): boolean {
  if (!blockedSenders.length || !senderAddresses.length) return false;
  for (const addrRaw of senderAddresses) {
    const addr = String(addrRaw || "").trim().toLowerCase();
    if (!addr) continue;
    for (const ruleRaw of blockedSenders) {
      const rule = String(ruleRaw || "").trim().toLowerCase();
      if (!rule) continue;
      if (rule.startsWith("@") && addr.endsWith(rule)) return true;
      if (addr === rule) return true;
      if (!rule.includes("@") && addr.endsWith(`@${rule}`)) return true;
    }
  }
  return false;
}
