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
