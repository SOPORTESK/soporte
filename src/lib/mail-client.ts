import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { encrypt, decrypt } from "@/lib/crypto-config";
import { createServiceClient } from "@/lib/supabase/service";

export const DEFAULT_IMAP_HOST = "mx.sekunet.com";
export const DEFAULT_IMAP_PORT = 993;
export const DEFAULT_SMTP_HOST = "mx.sekunet.com";
export const DEFAULT_SMTP_PORT = 465;

export interface MailAccountConfig {
  email: string;
  password: string;
  displayName?: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  updatedAt?: string;
}

export interface MailAccountPublicConfig {
  email: string;
  displayName: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  updatedAt?: string;
}

export type MailFolderRole =
  | "inbox"
  | "drafts"
  | "sent"
  | "junk"
  | "trash"
  | "archive"
  | "custom";

export interface MailFolderItem {
  path: string;
  name: string;
  label: string;
  role: MailFolderRole;
  order: number;
  messages: number;
  unseen: number;
  delimiter?: string;
}

export interface MailAddressItem {
  name: string;
  address: string;
}

export interface MailMessageSummary {
  uid: number;
  folder: string;
  subject: string;
  from: MailAddressItem[];
  to: MailAddressItem[];
  cc: MailAddressItem[];
  date: string | null;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  hasAttachments: boolean;
  size: number;
}

export interface MailAttachmentMeta {
  index: number;
  filename: string;
  contentType: string;
  size: number;
  cid?: string;
  isInline?: boolean;
}

export interface MailMessageDetail extends MailMessageSummary {
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  replyTo: MailAddressItem[];
  html: string;
  text: string;
  attachments: MailAttachmentMeta[];
}

export function getMailConfigSettingKey(agentEmail: string): string {
  return `mail_account_${String(agentEmail || "").trim().toLowerCase()}`;
}

export function toPublicMailConfig(cfg: MailAccountConfig): MailAccountPublicConfig {
  return {
    email: cfg.email,
    displayName: cfg.displayName || cfg.email,
    imapHost: cfg.imapHost,
    imapPort: cfg.imapPort,
    smtpHost: cfg.smtpHost,
    smtpPort: cfg.smtpPort,
    updatedAt: cfg.updatedAt,
  };
}

export async function getMailAccountConfig(
  agentEmail: string
): Promise<MailAccountConfig | null> {
  const key = getMailConfigSettingKey(agentEmail);
  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from("sek_app_settings")
    .select("value, iv, tag")
    .eq("key", key)
    .maybeSingle();

  if (error || !data?.value) return null;

  try {
    const raw = decrypt(data.value, data.iv, data.tag);
    const parsed = JSON.parse(raw) as Partial<MailAccountConfig>;
    if (!parsed?.email || !parsed?.password) return null;
    return {
      email: String(parsed.email).trim().toLowerCase(),
      password: String(parsed.password),
      displayName: parsed.displayName ? String(parsed.displayName).trim() : "",
      imapHost: String(parsed.imapHost || DEFAULT_IMAP_HOST).trim(),
      imapPort: Number(parsed.imapPort) || DEFAULT_IMAP_PORT,
      smtpHost: String(parsed.smtpHost || DEFAULT_SMTP_HOST).trim(),
      smtpPort: Number(parsed.smtpPort) || DEFAULT_SMTP_PORT,
      updatedAt: parsed.updatedAt,
    };
  } catch (err) {
    console.error("[mail-client] Error decrypting config for", agentEmail, err);
    return null;
  }
}

export async function saveMailAccountConfig(
  agentEmail: string,
  cfg: MailAccountConfig
): Promise<MailAccountPublicConfig> {
  const key = getMailConfigSettingKey(agentEmail);
  const normalized: MailAccountConfig = {
    email: String(cfg.email).trim().toLowerCase(),
    password: String(cfg.password),
    displayName: cfg.displayName ? String(cfg.displayName).trim() : "",
    imapHost: String(cfg.imapHost || DEFAULT_IMAP_HOST).trim(),
    imapPort: Number(cfg.imapPort) || DEFAULT_IMAP_PORT,
    smtpHost: String(cfg.smtpHost || DEFAULT_SMTP_HOST).trim(),
    smtpPort: Number(cfg.smtpPort) || DEFAULT_SMTP_PORT,
    updatedAt: new Date().toISOString(),
  };

  const { encrypted, iv, tag } = encrypt(JSON.stringify(normalized));
  const supabase = createServiceClient();
  const { error } = await supabase.from("sek_app_settings").upsert(
    {
      key,
      value: encrypted,
      iv,
      tag,
      updated_at: normalized.updatedAt,
    },
    { onConflict: "key" }
  );

  if (error) throw error;
  return toPublicMailConfig(normalized);
}

export async function deleteMailAccountConfig(agentEmail: string): Promise<void> {
  const key = getMailConfigSettingKey(agentEmail);
  const supabase = createServiceClient();
  const { error } = await supabase.from("sek_app_settings").delete().eq("key", key);
  if (error) throw error;
}

export function createImapClient(cfg: MailAccountConfig): ImapFlow {
  const port = Number(cfg.imapPort) || DEFAULT_IMAP_PORT;
  return new ImapFlow({
    host: cfg.imapHost || DEFAULT_IMAP_HOST,
    port,
    secure: port === 993,
    auth: {
      user: cfg.email,
      pass: cfg.password,
    },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 30000,
    tls: {
      rejectUnauthorized: false,
    },
  });
}

export async function withImapClient<T>(
  cfg: MailAccountConfig,
  fn: (client: ImapFlow) => Promise<T>
): Promise<T> {
  const client = createImapClient(cfg);
  try {
    await client.connect();
    return await fn(client);
  } finally {
    try {
      await client.logout();
    } catch {
      try {
        client.close();
      } catch {}
    }
  }
}

export function createSmtpTransporter(cfg: MailAccountConfig) {
  const port = Number(cfg.smtpPort) || DEFAULT_SMTP_PORT;
  return nodemailer.createTransport({
    host: cfg.smtpHost || DEFAULT_SMTP_HOST,
    port,
    secure: port === 465,
    auth: {
      user: cfg.email,
      pass: cfg.password,
    },
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 30000,
    tls: {
      rejectUnauthorized: false,
    },
  });
}

export function mapFolderMeta(mailbox: {
  path: string;
  name?: string;
  specialUse?: string;
}): { label: string; role: MailFolderRole; order: number } {
  const su = String(mailbox.specialUse || "").toLowerCase();
  const pathLower = String(mailbox.path || "").toLowerCase();
  const nameLower = String(mailbox.name || "").toLowerCase();
  const baseName = mailbox.name || mailbox.path;

  if (su === "\\inbox" || pathLower === "inbox") {
    return { label: "Bandeja de entrada", role: "inbox", order: 1 };
  }
  if (
    su === "\\drafts" ||
    nameLower === "drafts" ||
    nameLower === "borradores" ||
    pathLower.endsWith(".drafts") ||
    pathLower.endsWith("/drafts")
  ) {
    return { label: "Borradores", role: "drafts", order: 2 };
  }
  if (
    su === "\\sent" ||
    nameLower === "sent" ||
    nameLower === "sent items" ||
    nameLower === "sent messages" ||
    nameLower === "enviados" ||
    pathLower.endsWith(".sent") ||
    pathLower.endsWith("/sent")
  ) {
    return { label: "Enviados", role: "sent", order: 3 };
  }
  if (
    su === "\\junk" ||
    nameLower === "spam" ||
    nameLower === "junk" ||
    nameLower === "junk e-mail" ||
    nameLower === "correo no deseado" ||
    pathLower.endsWith(".spam") ||
    pathLower.endsWith(".junk")
  ) {
    return { label: "Correo no deseado", role: "junk", order: 4 };
  }
  if (
    su === "\\trash" ||
    nameLower === "trash" ||
    nameLower === "deleted items" ||
    nameLower === "deleted" ||
    nameLower === "papelera" ||
    nameLower === "elementos eliminados" ||
    pathLower.endsWith(".trash") ||
    pathLower.endsWith("/trash")
  ) {
    return { label: "Elementos eliminados", role: "trash", order: 5 };
  }
  if (
    su === "\\archive" ||
    nameLower === "archive" ||
    nameLower === "archivo" ||
    pathLower.endsWith(".archive")
  ) {
    return { label: "Archivo", role: "archive", order: 6 };
  }

  return { label: baseName, role: "custom", order: 20 };
}

export async function findSpecialFolderPath(
  client: ImapFlow,
  role: MailFolderRole
): Promise<string | null> {
  const list = await client.list();
  for (const box of list) {
    const meta = mapFolderMeta(box);
    if (meta.role === role) {
      return box.path;
    }
  }
  return null;
}

export function bodyStructureHasAttachments(node: any): boolean {
  if (!node || typeof node !== "object") return false;
  const disp = String(node.disposition || "").toLowerCase();
  if (disp === "attachment") return true;
  if (Array.isArray(node.childNodes)) {
    return node.childNodes.some((child: any) => bodyStructureHasAttachments(child));
  }
  return false;
}

export function mapAddresses(list: any): MailAddressItem[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((entry: any) => ({
      name: String(entry?.name || "").trim(),
      address: String(entry?.address || "").trim(),
    }))
    .filter((entry) => entry.address || entry.name);
}

export function sanitizeMailHtml(rawHtml: string): string {
  if (!rawHtml) return "";
  let clean = rawHtml;
  clean = clean.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
  clean = clean.replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "");
  clean = clean.replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, "");
  clean = clean.replace(/<embed\b[^>]*>/gi, "");
  clean = clean.replace(/<form\b[^<]*(?:(?!<\/form>)<[^<]*)*<\/form>/gi, "");
  clean = clean.replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "");
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  clean = clean.replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1=$2#$2');
  clean = clean.replace(/(href|src)\s*=\s*javascript:[^\s>]+/gi, '$1="#"');
  return clean;
}

export function formatFriendlyMailError(err: any): string {
  const msg = String(err?.responseText || err?.message || err || "").trim();
  const lower = msg.toLowerCase();
  if (
    lower.includes("authentication failed") ||
    lower.includes("invalid login") ||
    lower.includes("invalid credentials") ||
    lower.includes("535") ||
    lower.includes("auth")
  ) {
    return "Credenciales incorrectas. Verifica tu correo y contraseña de webmail.";
  }
  if (lower.includes("timeout") || lower.includes("timed out")) {
    return "El servidor de correo no respondió a tiempo. Verifica host y puertos.";
  }
  if (lower.includes("enotfound") || lower.includes("econnrefused")) {
    return "No se pudo conectar al servidor de correo especificado.";
  }
  return msg || "Error al conectar con el servidor de correo.";
}
