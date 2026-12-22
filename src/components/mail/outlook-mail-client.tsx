"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileEdit,
  Flag,
  Folder,
  FolderInput,
  Forward,
  Inbox,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MailOpen,
  Paperclip,
  Plus,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type {
  MailAccountPublicConfig,
  MailAddressItem,
  MailFolderItem,
  MailFolderRole,
  MailMessageDetail,
  MailMessageSummary,
} from "@/lib/mail-client";

interface OutlookMailClientProps {
  agentEmail: string;
  agentName: string;
}

interface ConfigDefaults {
  email: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
}

interface ComposeState {
  mode: "new" | "reply" | "replyAll" | "forward";
  to: string;
  cc: string;
  bcc: string;
  showCcBcc: boolean;
  subject: string;
  text: string;
  inReplyTo?: string;
  references?: string;
  files: File[];
}

function getFolderIcon(role: MailFolderRole) {
  switch (role) {
    case "inbox":
      return Inbox;
    case "drafts":
      return FileEdit;
    case "sent":
      return Send;
    case "junk":
      return ShieldAlert;
    case "trash":
      return Trash2;
    case "archive":
      return Archive;
    default:
      return Folder;
  }
}

function formatAddrPrimary(list: MailAddressItem[] | undefined): string {
  if (!list || list.length === 0) return "(Desconocido)";
  return list[0].name || list[0].address || "(Desconocido)";
}

function formatAddrFull(list: MailAddressItem[] | undefined): string {
  if (!list || list.length === 0) return "—";
  return list
    .map((a) => (a.name ? `${a.name} <${a.address}>` : a.address))
    .join(", ");
}

function getInitials(label: string): string {
  const clean = label.replace(/<[^>]+>/g, "").trim();
  if (!clean) return "?";
  const parts = clean.split(/[\s.@_-]+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function formatListDate(iso: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  const now = new Date();
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  if (sameDay) {
    return dt.toLocaleTimeString("es-CR", { hour: "2-digit", minute: "2-digit" });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    dt.getFullYear() === yesterday.getFullYear() &&
    dt.getMonth() === yesterday.getMonth() &&
    dt.getDate() === yesterday.getDate();
  if (isYesterday) return "Ayer";
  if (dt.getFullYear() === now.getFullYear()) {
    return dt.toLocaleDateString("es-CR", { day: "2-digit", month: "short" });
  }
  return dt.toLocaleDateString("es-CR", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

function formatDetailDate(iso: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString("es-CR", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildIframeSrcDoc(html: string, text: string): string {
  const bodyContent = html
    ? html
    : `<pre style="white-space:pre-wrap;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;line-height:1.55;margin:0;color:#1e293b;">${String(
        text || ""
      )
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")}</pre>`;

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <base target="_blank" />
  <style>
    html, body {
      margin: 0;
      padding: 18px 22px;
      background: #ffffff;
      color: #1f2937;
      font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
      font-size: 14px;
      line-height: 1.55;
      word-break: break-word;
    }
    img { max-width: 100%; height: auto; }
    table { max-width: 100%; border-collapse: collapse; }
    a { color: #0f6cbd; }
    blockquote {
      margin: 12px 0 0 0;
      padding-left: 12px;
      border-left: 3px solid #cbd5e1;
      color: #475569;
    }
  </style>
</head>
<body>${bodyContent}</body>
</html>`;
}

export function OutlookMailClient({
  agentEmail,
  agentName,
}: OutlookMailClientProps) {
  const [booting, setBooting] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [accountConfig, setAccountConfig] = useState<MailAccountPublicConfig | null>(null);
  const [defaults, setDefaults] = useState<ConfigDefaults>({
    email: agentEmail.toLowerCase(),
    imapHost: "mx.sekunet.com",
    imapPort: 993,
    smtpHost: "mx.sekunet.com",
    smtpPort: 465,
  });

  // Formulario de conexión
  const [formEmail, setFormEmail] = useState(agentEmail.toLowerCase());
  const [formPassword, setFormPassword] = useState("");
  const [formDisplayName, setFormDisplayName] = useState(agentName);
  const [formImapHost, setFormImapHost] = useState("mx.sekunet.com");
  const [formImapPort, setFormImapPort] = useState("993");
  const [formSmtpHost, setFormSmtpHost] = useState("mx.sekunet.com");
  const [formSmtpPort, setFormSmtpPort] = useState("465");
  const [showPassword, setShowPassword] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Estado del buzón
  const [folders, setFolders] = useState<MailFolderItem[]>([]);
  const [foldersLoading, setFoldersLoading] = useState(false);
  const [activeFolder, setActiveFolder] = useState("INBOX");

  const [messages, setMessages] = useState<MailMessageSummary[]>([]);
  const [totalMessages, setTotalMessages] = useState(0);
  const [page, setPage] = useState(1);
  const limit = 40;
  const [filter, setFilter] = useState<"all" | "unread" | "flagged">("all");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [messagesLoading, setMessagesLoading] = useState(false);

  const [selectedUid, setSelectedUid] = useState<number | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<MailMessageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);

  // Redactor
  const [compose, setCompose] = useState<ComposeState | null>(null);
  const [sending, setSending] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeFolderObj = useMemo(
    () => folders.find((f) => f.path === activeFolder) || null,
    [folders, activeFolder]
  );

  const loadFolders = useCallback(async () => {
    setFoldersLoading(true);
    try {
      const res = await fetch("/api/mail/folders", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        if (data?.needsConfig) {
          setConfigured(false);
          return;
        }
        toast.error(data?.error || "No se pudieron cargar las carpetas.");
        return;
      }
      const list = Array.isArray(data.folders) ? data.folders : [];
      setFolders(list);
      if (list.length > 0 && !list.some((f: MailFolderItem) => f.path === activeFolder)) {
        const inbox = list.find((f: MailFolderItem) => f.role === "inbox") || list[0];
        setActiveFolder(inbox.path);
      }
    } catch {
      toast.error("Error de red al cargar carpetas de correo.");
    } finally {
      setFoldersLoading(false);
    }
  }, [activeFolder]);

  const loadMessages = useCallback(
    async (opts?: { folder?: string; page?: number; filter?: string; q?: string }) => {
      const targetFolder = opts?.folder ?? activeFolder;
      const targetPage = opts?.page ?? page;
      const targetFilter = opts?.filter ?? filter;
      const targetQ = opts?.q ?? searchQuery;
      setMessagesLoading(true);
      try {
        const qs = new URLSearchParams({
          folder: targetFolder,
          page: String(targetPage),
          limit: String(limit),
          filter: targetFilter,
        });
        if (targetQ) qs.set("q", targetQ);
        const res = await fetch(`/api/mail/messages?${qs.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) {
          if (data?.needsConfig) {
            setConfigured(false);
            return;
          }
          toast.error(data?.error || "No se pudieron cargar los correos.");
          return;
        }
        setMessages(Array.isArray(data.messages) ? data.messages : []);
        setTotalMessages(Number(data.total) || 0);
      } catch {
        toast.error("Error de red al consultar correos.");
      } finally {
        setMessagesLoading(false);
      }
    },
    [activeFolder, page, filter, searchQuery]
  );

  const loadConfig = useCallback(async () => {
    setBooting(true);
    try {
      const res = await fetch("/api/mail/config", { cache: "no-store" });
      if (!res.ok) {
        setBooting(false);
        return;
      }
      const data = await res.json();
      if (data?.defaults) {
        setDefaults(data.defaults);
        setFormEmail(data.defaults.email || agentEmail.toLowerCase());
        setFormImapHost(data.defaults.imapHost || "mx.sekunet.com");
        setFormImapPort(String(data.defaults.imapPort || 993));
        setFormSmtpHost(data.defaults.smtpHost || "mx.sekunet.com");
        setFormSmtpPort(String(data.defaults.smtpPort || 465));
      }
      if (data?.configured && data?.config) {
        setConfigured(true);
        setAccountConfig(data.config);
        setFormEmail(data.config.email);
        setFormDisplayName(data.config.displayName || agentName);
        setFormImapHost(data.config.imapHost);
        setFormImapPort(String(data.config.imapPort));
        setFormSmtpHost(data.config.smtpHost);
        setFormSmtpPort(String(data.config.smtpPort));
      } else {
        setConfigured(false);
        setAccountConfig(null);
      }
    } catch {
      toast.error("No se pudo verificar la configuración del correo.");
    } finally {
      setBooting(false);
    }
  }, [agentEmail, agentName]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    if (!configured) return;
    loadFolders();
  }, [configured, loadFolders]);

  useEffect(() => {
    if (!configured) return;
    loadMessages();
  }, [configured, activeFolder, page, filter, searchQuery, loadMessages]);

  const handleOpenMessage = async (msg: MailMessageSummary) => {
    setCompose(null);
    setSelectedUid(msg.uid);
    setDetailLoading(true);
    setMoveMenuOpen(false);
    try {
      const qs = new URLSearchParams({
        folder: activeFolder,
        markRead: "true",
      });
      const res = await fetch(`/api/mail/messages/${msg.uid}?${qs.toString()}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "No se pudo abrir el correo.");
        return;
      }
      setSelectedDetail(data.message);
      if (!msg.seen) {
        setMessages((prev) =>
          prev.map((m) => (m.uid === msg.uid ? { ...m, seen: true } : m))
        );
        setFolders((prev) =>
          prev.map((f) =>
            f.path === activeFolder ? { ...f, unseen: Math.max(0, f.unseen - 1) } : f
          )
        );
      }
    } catch {
      toast.error("Error de red al abrir el correo.");
    } finally {
      setDetailLoading(false);
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnectError(null);
    if (!formEmail.trim() || !formPassword) {
      setConnectError("Ingresa tu correo y contraseña de webmail.");
      return;
    }
    setConnecting(true);
    try {
      const res = await fetch("/api/mail/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: formEmail.trim(),
          password: formPassword,
          displayName: formDisplayName.trim(),
          imapHost: formImapHost.trim() || defaults.imapHost,
          imapPort: Number(formImapPort) || defaults.imapPort,
          smtpHost: formSmtpHost.trim() || defaults.smtpHost,
          smtpPort: Number(formSmtpPort) || defaults.smtpPort,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setConnectError(data?.error || "No se pudo conectar al servidor de correo.");
        return;
      }
      toast.success("Buzón conectado correctamente");
      setFormPassword("");
      setSettingsOpen(false);
      setAccountConfig(data.config);
      setConfigured(true);
      setActiveFolder("INBOX");
      setPage(1);
    } catch {
      setConnectError("Error de conexión al validar credenciales.");
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    if (!confirm("¿Desconectar las credenciales de correo guardadas para tu usuario?")) {
      return;
    }
    try {
      const res = await fetch("/api/mail/config", { method: "DELETE" });
      if (res.ok) {
        toast.success("Cuenta de correo desconectada");
        setConfigured(false);
        setAccountConfig(null);
        setFolders([]);
        setMessages([]);
        setSelectedUid(null);
        setSelectedDetail(null);
        setCompose(null);
        setSettingsOpen(false);
      } else {
        toast.error("No se pudo desconectar el buzón.");
      }
    } catch {
      toast.error("Error de red al desconectar.");
    }
  };

  const runMessageAction = async (
    uid: number,
    action: "markRead" | "markUnread" | "flag" | "unflag" | "move" | "delete",
    extra?: { targetFolder?: string; targetRole?: MailFolderRole }
  ) => {
    setActionBusy(true);
    setMoveMenuOpen(false);
    try {
      const res = await fetch(`/api/mail/messages/${uid}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: activeFolder, action, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "No se pudo completar la acción.");
        return;
      }

      if (action === "markRead") {
        setMessages((prev) =>
          prev.map((m) => (m.uid === uid ? { ...m, seen: true } : m))
        );
        if (selectedDetail?.uid === uid) {
          setSelectedDetail({ ...selectedDetail, seen: true });
        }
        loadFolders();
      } else if (action === "markUnread") {
        setMessages((prev) =>
          prev.map((m) => (m.uid === uid ? { ...m, seen: false } : m))
        );
        if (selectedDetail?.uid === uid) {
          setSelectedDetail({ ...selectedDetail, seen: false });
        }
        loadFolders();
      } else if (action === "flag" || action === "unflag") {
        const nextFlag = action === "flag";
        setMessages((prev) =>
          prev.map((m) => (m.uid === uid ? { ...m, flagged: nextFlag } : m))
        );
        if (selectedDetail?.uid === uid) {
          setSelectedDetail({ ...selectedDetail, flagged: nextFlag });
        }
      } else if (action === "move" || action === "delete") {
        toast.success(
          action === "delete"
            ? data?.action === "deleted_permanently"
              ? "Correo eliminado definitivamente"
              : "Movido a Elementos eliminados"
            : "Correo movido"
        );
        setMessages((prev) => prev.filter((m) => m.uid !== uid));
        setTotalMessages((prev) => Math.max(0, prev - 1));
        if (selectedUid === uid) {
          setSelectedUid(null);
          setSelectedDetail(null);
        }
        loadFolders();
      }
    } catch {
      toast.error("Error de red al ejecutar la acción.");
    } finally {
      setActionBusy(false);
    }
  };

  const openComposeNew = () => {
    setSelectedUid(null);
    setSelectedDetail(null);
    setCompose({
      mode: "new",
      to: "",
      cc: "",
      bcc: "",
      showCcBcc: false,
      subject: "",
      text: "",
      files: [],
    });
  };

  const openComposeFromDetail = (mode: "reply" | "replyAll" | "forward") => {
    if (!selectedDetail) return;
    const replyTarget =
      selectedDetail.replyTo?.length > 0
        ? selectedDetail.replyTo.map((a) => a.address).join(", ")
        : selectedDetail.from.map((a) => a.address).join(", ");
    const myEmail = (accountConfig?.email || "").toLowerCase();
    const allCc =
      mode === "replyAll"
        ? [...selectedDetail.to, ...selectedDetail.cc]
            .map((a) => a.address)
            .filter((addr) => addr && addr.toLowerCase() !== myEmail && !replyTarget.toLowerCase().includes(addr.toLowerCase()))
            .filter((v, i, arr) => arr.indexOf(v) === i)
            .join(", ")
        : "";
    const subjectBase = selectedDetail.subject || "";
    const prefix = mode === "forward" ? "RV: " : "RE: ";
    const subject = subjectBase.toLowerCase().startsWith(prefix.trim().toLowerCase())
      ? subjectBase
      : `${prefix}${subjectBase}`;
    const quoteHeader = `\n\n----------------------------------------\nDe: ${formatAddrFull(
      selectedDetail.from
    )}\nEnviado: ${formatDetailDate(selectedDetail.date)}\nPara: ${formatAddrFull(
      selectedDetail.to
    )}\nAsunto: ${selectedDetail.subject}\n\n`;
    const quoteBody = selectedDetail.text || "";
    const refs = [
      ...(selectedDetail.references || []),
      ...(selectedDetail.messageId ? [selectedDetail.messageId] : []),
    ]
      .filter(Boolean)
      .join(" ");

    setCompose({
      mode,
      to: mode === "forward" ? "" : replyTarget,
      cc: allCc,
      bcc: "",
      showCcBcc: Boolean(allCc),
      subject,
      text: `${quoteHeader}${quoteBody}`,
      inReplyTo: mode === "forward" ? undefined : selectedDetail.messageId,
      references: mode === "forward" ? undefined : refs || undefined,
      files: [],
    });
  };

  const handleSend = async () => {
    if (!compose) return;
    if (!compose.to.trim()) {
      toast.error("Indica al menos un destinatario en 'Para'.");
      return;
    }
    setSending(true);
    try {
      let res: Response;
      if (compose.files.length > 0) {
        const form = new FormData();
        form.append("to", compose.to.trim());
        if (compose.cc.trim()) form.append("cc", compose.cc.trim());
        if (compose.bcc.trim()) form.append("bcc", compose.bcc.trim());
        form.append("subject", compose.subject.trim());
        form.append("text", compose.text);
        if (compose.inReplyTo) form.append("inReplyTo", compose.inReplyTo);
        if (compose.references) form.append("references", compose.references);
        compose.files.forEach((f) => form.append("attachments", f));
        res = await fetch("/api/mail/send", { method: "POST", body: form });
      } else {
        res = await fetch("/api/mail/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            to: compose.to.trim(),
            cc: compose.cc.trim(),
            bcc: compose.bcc.trim(),
            subject: compose.subject.trim(),
            text: compose.text,
            inReplyTo: compose.inReplyTo,
            references: compose.references,
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "No se pudo enviar el correo.");
        return;
      }
      toast.success("Correo enviado");
      setCompose(null);
      loadFolders();
      if (activeFolderObj?.role === "sent") loadMessages();
    } catch {
      toast.error("Error de red al enviar el correo.");
    } finally {
      setSending(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!compose) return;
    setSavingDraft(true);
    try {
      const res = await fetch("/api/mail/drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: compose.to.trim(),
          cc: compose.cc.trim(),
          bcc: compose.bcc.trim(),
          subject: compose.subject.trim(),
          text: compose.text,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "No se pudo guardar el borrador.");
        return;
      }
      toast.success("Borrador guardado en el servidor");
      setCompose(null);
      loadFolders();
      if (activeFolderObj?.role === "drafts") loadMessages();
    } catch {
      toast.error("Error de red al guardar el borrador.");
    } finally {
      setSavingDraft(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalMessages / limit));
  const showDetailOnMobile = Boolean(selectedUid || compose);

  if (booting) {
    return (
      <div className="flex-1 flex items-center justify-center bg-background">
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-[#0f6cbd]" />
          Verificando buzón de correo...
        </div>
      </div>
    );
  }

  // ── Pantalla de conexión rápida estilo Outlook Desktop ───────────────────
  if (!configured || settingsOpen) {
    return (
      <div className="flex-1 flex items-center justify-center p-4 sm:p-6 bg-gradient-to-br from-slate-100 via-background to-sky-50/40 dark:from-slate-950 dark:via-background dark:to-slate-900 overflow-y-auto">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card shadow-xl overflow-hidden">
          <div className="bg-[#0f6cbd] text-white px-6 py-5 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-white/15 border border-white/25 grid place-items-center">
                <Mail className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-base font-bold leading-tight">Correo Sekunet</h1>
                <p className="text-[11px] text-white/80">
                  Acceso IMAP/SMTP directo · estilo Outlook
                </p>
              </div>
            </div>
            {configured && settingsOpen && (
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/15 transition-colors cursor-pointer"
                title="Volver al buzón"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <form onSubmit={handleConnect} className="p-6 space-y-4">
            <p className="text-xs text-muted-foreground leading-relaxed">
              Ingresa las credenciales de tu webmail corporativo. Se almacenan cifradas con AES-256-GCM y solo las usa tu sesión.
            </p>

            {connectError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-600 dark:text-rose-400">
                {connectError}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Correo electrónico
              </label>
              <input
                type="email"
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                placeholder="usuario@sekunet.com"
                required
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-[#0f6cbd]/35"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Contraseña del webmail
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  placeholder="••••••••••••"
                  required
                  className="w-full px-3 py-2 pr-10 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-[#0f6cbd]/35"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Nombre para mostrar (al enviar)
              </label>
              <input
                type="text"
                value={formDisplayName}
                onChange={(e) => setFormDisplayName(e.target.value)}
                placeholder={agentName}
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-[#0f6cbd]/35"
              />
            </div>

            <div className="border border-border/70 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="w-full flex items-center justify-between px-3 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted/50 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Settings2 className="h-3.5 w-3.5" />
                  Configuración del servidor ({formImapHost})
                </span>
                <ChevronDown
                  className={cn("h-3.5 w-3.5 transition-transform", showAdvanced && "rotate-180")}
                />
              </button>
              {showAdvanced && (
                <div className="p-3 border-t border-border/60 bg-muted/20 grid grid-cols-3 gap-2.5">
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                      Servidor IMAP
                    </label>
                    <input
                      type="text"
                      value={formImapHost}
                      onChange={(e) => setFormImapHost(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                      Puerto
                    </label>
                    <input
                      type="number"
                      value={formImapPort}
                      onChange={(e) => setFormImapPort(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                      Servidor SMTP
                    </label>
                    <input
                      type="text"
                      value={formSmtpHost}
                      onChange={(e) => setFormSmtpHost(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                      Puerto
                    </label>
                    <input
                      type="number"
                      value={formSmtpPort}
                      onChange={(e) => setFormSmtpPort(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={connecting}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#0f6cbd] hover:bg-[#115ea3] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer"
              >
                {connecting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Verificando...
                  </>
                ) : (
                  <>
                    <Lock className="h-4 w-4" /> Conectar buzón
                  </>
                )}
              </button>
              {configured && (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="py-2.5 px-3 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  title="Desconectar buzón"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    );
  }

  // ── Workspace estilo Outlook Desktop (3 paneles) ─────────────────────────
  return (
    <div className="flex-1 min-h-0 flex flex-col bg-background overflow-hidden">
      {/* Ribbon superior estilo Outlook */}
      <header className="shrink-0 border-b border-border bg-card px-3 py-2 flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={openComposeNew}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0f6cbd] hover:bg-[#115ea3] text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer shrink-0"
        >
          <Plus className="h-3.5 w-3.5" />
          Correo nuevo
        </button>

        <div className="h-5 w-px bg-border mx-0.5 hidden sm:block" />

        {selectedUid && !compose && (
          <div className="flex items-center gap-1 flex-wrap">
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => runMessageAction(selectedUid, "delete")}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-muted text-xs text-foreground transition-colors cursor-pointer"
              title="Eliminar"
            >
              <Trash2 className="h-3.5 w-3.5 text-rose-500" />
              <span className="hidden md:inline">Eliminar</span>
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => runMessageAction(selectedUid, "move", { targetRole: "junk" })}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-muted text-xs text-foreground transition-colors cursor-pointer"
              title="Marcar como correo no deseado"
            >
              <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
              <span className="hidden md:inline">No deseado</span>
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => runMessageAction(selectedUid, "move", { targetRole: "archive" })}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-muted text-xs text-foreground transition-colors cursor-pointer"
              title="Archivar"
            >
              <Archive className="h-3.5 w-3.5 text-sky-500" />
              <span className="hidden xl:inline">Archivar</span>
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() =>
                runMessageAction(
                  selectedUid,
                  selectedDetail?.seen ? "markUnread" : "markRead"
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-muted text-xs text-foreground transition-colors cursor-pointer"
              title={selectedDetail?.seen ? "Marcar como no leído" : "Marcar como leído"}
            >
              {selectedDetail?.seen ? (
                <Mail className="h-3.5 w-3.5" />
              ) : (
                <MailOpen className="h-3.5 w-3.5" />
              )}
              <span className="hidden xl:inline">
                {selectedDetail?.seen ? "No leído" : "Leído"}
              </span>
            </button>
            <button
              type="button"
              disabled={actionBusy}
              onClick={() =>
                runMessageAction(
                  selectedUid,
                  selectedDetail?.flagged ? "unflag" : "flag"
                )
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-muted text-xs text-foreground transition-colors cursor-pointer"
              title="Marcar / Destacar"
            >
              <Flag
                className={cn(
                  "h-3.5 w-3.5",
                  selectedDetail?.flagged && "fill-rose-500 text-rose-500"
                )}
              />
            </button>

            {/* Mover a carpeta */}
            <div className="relative">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setMoveMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-muted text-xs text-foreground transition-colors cursor-pointer"
                title="Mover a carpeta"
              >
                <FolderInput className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Mover a</span>
                <ChevronDown className="h-3 w-3 opacity-60" />
              </button>
              {moveMenuOpen && (
                <div className="absolute left-0 top-full mt-1 w-52 rounded-xl border border-border bg-popover shadow-lg py-1 z-30">
                  {folders
                    .filter((f) => f.path !== activeFolder)
                    .map((f) => {
                      const FIcon = getFolderIcon(f.role);
                      return (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() =>
                            runMessageAction(selectedUid, "move", {
                              targetFolder: f.path,
                            })
                          }
                          className="w-full px-3 py-1.5 text-left text-xs hover:bg-muted flex items-center gap-2 cursor-pointer"
                        >
                          <FIcon className="h-3.5 w-3.5 text-muted-foreground" />
                          <span className="truncate">{f.label}</span>
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="ml-auto flex items-center gap-2 min-w-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setSearchQuery(searchInput.trim());
            }}
            className="relative hidden sm:block w-52 md:w-64"
          >
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Buscar en esta carpeta..."
              className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-border bg-muted/40 text-xs focus:outline-none focus:bg-background focus:ring-2 focus:ring-[#0f6cbd]/30"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput("");
                  setSearchQuery("");
                  setPage(1);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </form>

          <button
            type="button"
            onClick={() => {
              loadFolders();
              loadMessages();
            }}
            disabled={messagesLoading || foldersLoading}
            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            title="Sincronizar correo"
          >
            <RefreshCw
              className={cn(
                "h-4 w-4",
                (messagesLoading || foldersLoading) && "animate-spin"
              )}
            />
          </button>

          <button
            type="button"
            onClick={() => {
              setConnectError(null);
              setSettingsOpen(true);
            }}
            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            title={`Cuenta conectada: ${accountConfig?.email || ""}`}
          >
            <Settings2 className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Selector horizontal de carpetas en móvil */}
      <div className="lg:hidden shrink-0 border-b border-border bg-card/70 px-2 py-1.5 flex items-center gap-1 overflow-x-auto">
        {folders.map((f) => {
          const Icon = getFolderIcon(f.role);
          const active = f.path === activeFolder;
          return (
            <button
              key={f.path}
              type="button"
              onClick={() => {
                setActiveFolder(f.path);
                setPage(1);
                setSelectedUid(null);
                setSelectedDetail(null);
                setCompose(null);
              }}
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors shrink-0",
                active
                  ? "bg-[#0f6cbd]/12 text-[#0f6cbd]"
                  : "text-muted-foreground hover:bg-muted"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {f.label}
              {f.unseen > 0 && (
                <span className="px-1.5 py-0 rounded-full bg-[#0f6cbd] text-white text-[10px]">
                  {f.unseen}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Área principal de 3 columnas estilo Outlook Desktop */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Columna 1: Carpetas (desktop) */}
        <aside className="hidden lg:flex lg:flex-col w-[228px] shrink-0 border-r border-border bg-card/60">
          <div className="px-3.5 pt-3 pb-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground truncate">
              {accountConfig?.email}
            </p>
          </div>
          <nav className="flex-1 overflow-y-auto px-2 pb-3 space-y-0.5">
            {foldersLoading && folders.length === 0 ? (
              <div className="px-3 py-4 text-xs text-muted-foreground flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Cargando carpetas...
              </div>
            ) : (
              folders.map((f) => {
                const Icon = getFolderIcon(f.role);
                const active = f.path === activeFolder;
                return (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => {
                      setActiveFolder(f.path);
                      setPage(1);
                      setSelectedUid(null);
                      setSelectedDetail(null);
                      setCompose(null);
                    }}
                    className={cn(
                      "w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors cursor-pointer",
                      active
                        ? "bg-[#0f6cbd]/12 text-[#0f6cbd] font-semibold"
                        : "text-foreground/85 hover:bg-muted/70"
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-4 w-4 shrink-0",
                        active ? "text-[#0f6cbd]" : "text-muted-foreground"
                      )}
                    />
                    <span className="truncate flex-1 text-left">{f.label}</span>
                    {f.unseen > 0 ? (
                      <span
                        className={cn(
                          "text-[11px] font-bold tabular-nums",
                          active ? "text-[#0f6cbd]" : "text-[#0f6cbd]"
                        )}
                      >
                        {f.unseen}
                      </span>
                    ) : f.role === "drafts" && f.messages > 0 ? (
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {f.messages}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </nav>
        </aside>

        {/* Columna 2: Lista de correos */}
        <section
          className={cn(
            "w-full lg:w-[340px] xl:w-[370px] shrink-0 border-r border-border bg-background flex flex-col min-h-0",
            showDetailOnMobile && "hidden lg:flex"
          )}
        >
          {/* Header de carpeta + tabs */}
          <div className="shrink-0 px-3 pt-2.5 pb-2 border-b border-border flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold truncate">
              {activeFolderObj?.label || activeFolder}
            </h2>
            <div className="flex items-center gap-0.5 bg-muted/60 p-0.5 rounded-lg">
              {(
                [
                  { id: "all", label: "Todos" },
                  { id: "unread", label: "No leídos" },
                  { id: "flagged", label: "Marc." },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setFilter(tab.id);
                    setPage(1);
                  }}
                  className={cn(
                    "px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer",
                    filter === tab.id
                      ? "bg-background text-[#0f6cbd] shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Lista */}
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-border/60">
            {messagesLoading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin text-[#0f6cbd]" />
                Sincronizando mensajes...
              </div>
            ) : messages.length === 0 ? (
              <div className="py-14 px-6 text-center text-muted-foreground">
                <MailOpen className="h-8 w-8 mx-auto mb-2 opacity-30" />
                <p className="text-sm font-medium">Sin correos en esta vista</p>
                <p className="text-xs mt-1 opacity-75">
                  {searchQuery
                    ? "Prueba con otro término de búsqueda."
                    : "Esta carpeta está vacía por ahora."}
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isSelected = selectedUid === msg.uid && !compose;
                const senderLabel =
                  activeFolderObj?.role === "sent"
                    ? `Para: ${formatAddrPrimary(msg.to)}`
                    : formatAddrPrimary(msg.from);
                return (
                  <button
                    key={`${msg.folder}-${msg.uid}`}
                    type="button"
                    onClick={() => handleOpenMessage(msg)}
                    className={cn(
                      "w-full text-left px-3 py-2.5 flex items-start gap-2.5 relative transition-colors cursor-pointer",
                      isSelected
                        ? "bg-[#0f6cbd]/12"
                        : "hover:bg-muted/50",
                      !msg.seen && !isSelected && "bg-[#0f6cbd]/[0.03]"
                    )}
                  >
                    {!msg.seen && (
                      <span
                        className="absolute left-0 top-1 bottom-1 w-[3px] rounded-r bg-[#0f6cbd]"
                        aria-hidden
                      />
                    )}
                    <div
                      className={cn(
                        "h-8 w-8 rounded-full grid place-items-center text-[11px] font-bold shrink-0 mt-0.5",
                        isSelected
                          ? "bg-[#0f6cbd] text-white"
                          : "bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                      )}
                    >
                      {getInitials(senderLabel.replace(/^Para:\s*/, ""))}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            "text-[13px] truncate",
                            !msg.seen ? "font-bold text-foreground" : "font-medium text-foreground/85"
                          )}
                        >
                          {senderLabel}
                        </span>
                        <span
                          className={cn(
                            "text-[11px] shrink-0 tabular-nums",
                            !msg.seen ? "font-semibold text-[#0f6cbd]" : "text-muted-foreground"
                          )}
                        >
                          {formatListDate(msg.date)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <p
                          className={cn(
                            "text-xs truncate flex-1",
                            !msg.seen ? "font-semibold text-[#0f6cbd]" : "text-muted-foreground"
                          )}
                        >
                          {msg.subject}
                        </p>
                        {msg.hasAttachments && (
                          <Paperclip className="h-3 w-3 text-muted-foreground shrink-0" />
                        )}
                        {msg.flagged && (
                          <Flag className="h-3 w-3 fill-rose-500 text-rose-500 shrink-0" />
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-muted-foreground">
                        {msg.answered && <span>Respondido</span>}
                        {msg.size > 0 && <span>{formatBytes(msg.size)}</span>}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Paginación */}
          <div className="shrink-0 px-3 py-2 border-t border-border bg-card/50 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              {totalMessages.toLocaleString("es-CR")} correo{totalMessages === 1 ? "" : "s"}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={page <= 1 || messagesLoading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1 rounded hover:bg-muted disabled:opacity-35 cursor-pointer"
                title="Página anterior"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="tabular-nums px-1">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages || messagesLoading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1 rounded hover:bg-muted disabled:opacity-35 cursor-pointer"
                title="Página siguiente"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* Columna 3: Panel de lectura / redactor */}
        <section
          className={cn(
            "flex-1 min-w-0 min-h-0 flex flex-col bg-muted/20",
            !showDetailOnMobile && "hidden lg:flex"
          )}
        >
          {compose ? (
            <div className="flex-1 min-h-0 flex flex-col bg-card">
              <div className="shrink-0 px-4 py-2.5 border-b border-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCompose(null)}
                    className="lg:hidden p-1.5 rounded-lg hover:bg-muted cursor-pointer"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <h3 className="text-sm font-bold">
                    {compose.mode === "new"
                      ? "Correo nuevo"
                      : compose.mode === "forward"
                      ? "Reenviar correo"
                      : compose.mode === "replyAll"
                      ? "Responder a todos"
                      : "Responder"}
                  </h3>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSend}
                    disabled={sending}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0f6cbd] hover:bg-[#115ea3] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                  >
                    {sending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Enviar
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveDraft}
                    disabled={savingDraft}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border hover:bg-muted text-xs font-semibold cursor-pointer"
                  >
                    {savingDraft ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileEdit className="h-3.5 w-3.5" />
                    )}
                    <span className="hidden sm:inline">Borrador</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border hover:bg-muted text-xs font-semibold cursor-pointer"
                    title="Adjuntar archivos"
                  >
                    <Paperclip className="h-3.5 w-3.5" />
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const picked = Array.from(e.target.files || []);
                      if (picked.length > 0) {
                        setCompose((prev) =>
                          prev ? { ...prev, files: [...prev.files, ...picked] } : prev
                        );
                      }
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setCompose(null)}
                    className="p-1.5 rounded-lg hover:bg-rose-500/10 text-muted-foreground hover:text-rose-500 cursor-pointer"
                    title="Descartar"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="shrink-0 divide-y divide-border/70 px-4">
                <div className="flex items-center gap-2 py-2">
                  <span className="text-xs font-semibold text-muted-foreground w-14 shrink-0">
                    Para
                  </span>
                  <input
                    type="text"
                    value={compose.to}
                    onChange={(e) => setCompose({ ...compose, to: e.target.value })}
                    placeholder="destinatario@dominio.com (separa varios con coma)"
                    className="flex-1 text-sm bg-transparent focus:outline-none"
                  />
                  {!compose.showCcBcc && (
                    <button
                      type="button"
                      onClick={() => setCompose({ ...compose, showCcBcc: true })}
                      className="text-[11px] font-semibold text-[#0f6cbd] hover:underline cursor-pointer"
                    >
                      CC / CCO
                    </button>
                  )}
                </div>
                {compose.showCcBcc && (
                  <>
                    <div className="flex items-center gap-2 py-2">
                      <span className="text-xs font-semibold text-muted-foreground w-14 shrink-0">
                        CC
                      </span>
                      <input
                        type="text"
                        value={compose.cc}
                        onChange={(e) => setCompose({ ...compose, cc: e.target.value })}
                        placeholder="copia@dominio.com"
                        className="flex-1 text-sm bg-transparent focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-2 py-2">
                      <span className="text-xs font-semibold text-muted-foreground w-14 shrink-0">
                        CCO
                      </span>
                      <input
                        type="text"
                        value={compose.bcc}
                        onChange={(e) => setCompose({ ...compose, bcc: e.target.value })}
                        placeholder="copia.oculta@dominio.com"
                        className="flex-1 text-sm bg-transparent focus:outline-none"
                      />
                    </div>
                  </>
                )}
                <div className="flex items-center gap-2 py-2">
                  <span className="text-xs font-semibold text-muted-foreground w-14 shrink-0">
                    Asunto
                  </span>
                  <input
                    type="text"
                    value={compose.subject}
                    onChange={(e) => setCompose({ ...compose, subject: e.target.value })}
                    placeholder="Asunto del correo"
                    className="flex-1 text-sm font-medium bg-transparent focus:outline-none"
                  />
                </div>
              </div>

              {compose.files.length > 0 && (
                <div className="shrink-0 px-4 py-2 border-b border-border bg-muted/30 flex items-center gap-2 flex-wrap">
                  {compose.files.map((f, idx) => (
                    <span
                      key={`${f.name}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-border bg-background text-xs"
                    >
                      <Paperclip className="h-3 w-3 text-[#0f6cbd]" />
                      <span className="max-w-[180px] truncate">{f.name}</span>
                      <span className="text-[10px] text-muted-foreground">
                        {formatBytes(f.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setCompose((prev) =>
                            prev
                              ? { ...prev, files: prev.files.filter((_, i) => i !== idx) }
                              : prev
                          )
                        }
                        className="text-muted-foreground hover:text-rose-500 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <textarea
                value={compose.text}
                onChange={(e) => setCompose({ ...compose, text: e.target.value })}
                placeholder="Escribe tu mensaje aquí..."
                className="flex-1 min-h-[240px] p-4 text-sm leading-relaxed bg-transparent resize-none focus:outline-none"
              />
            </div>
          ) : detailLoading ? (
            <div className="flex-1 flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-[#0f6cbd]" />
              Abriendo correo...
            </div>
          ) : !selectedDetail ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
              <div className="h-16 w-16 rounded-2xl bg-[#0f6cbd]/10 text-[#0f6cbd] grid place-items-center mb-4">
                <Mail className="h-8 w-8" />
              </div>
              <p className="text-base font-semibold text-foreground">
                Selecciona un elemento para leer
              </p>
              <p className="text-xs mt-1 max-w-xs">
                Haz clic en cualquier correo de la lista o presiona &quot;Correo nuevo&quot; para redactar.
              </p>
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col bg-card">
              {/* Header del mensaje abierto */}
              <div className="shrink-0 px-4 sm:px-6 pt-4 pb-3 border-b border-border space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedUid(null);
                        setSelectedDetail(null);
                      }}
                      className="lg:hidden mt-0.5 p-1.5 rounded-lg hover:bg-muted cursor-pointer shrink-0"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                    <h2 className="text-base sm:text-lg font-bold leading-snug break-words">
                      {selectedDetail.subject}
                    </h2>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="h-9 w-9 rounded-full bg-[#0f6cbd] text-white grid place-items-center text-xs font-bold shrink-0">
                      {getInitials(formatAddrPrimary(selectedDetail.from))}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">
                        {formatAddrFull(selectedDetail.from)}
                      </p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        Para: {formatAddrFull(selectedDetail.to)}
                        {selectedDetail.cc.length > 0
                          ? ` · CC: ${formatAddrFull(selectedDetail.cc)}`
                          : ""}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        {formatDetailDate(selectedDetail.date)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openComposeFromDetail("reply")}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border hover:bg-muted text-xs font-semibold cursor-pointer"
                      title="Responder"
                    >
                      <Reply className="h-3.5 w-3.5 text-[#0f6cbd]" />
                      Responder
                    </button>
                    <button
                      type="button"
                      onClick={() => openComposeFromDetail("replyAll")}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-border hover:bg-muted text-xs font-semibold cursor-pointer"
                      title="Responder a todos"
                    >
                      <ReplyAll className="h-3.5 w-3.5 text-[#0f6cbd]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openComposeFromDetail("forward")}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-border hover:bg-muted text-xs font-semibold cursor-pointer"
                      title="Reenviar"
                    >
                      <Forward className="h-3.5 w-3.5 text-[#0f6cbd]" />
                    </button>
                  </div>
                </div>

                {selectedDetail.attachments.length > 0 && (
                  <div className="flex items-center gap-2 flex-wrap pt-1">
                    {selectedDetail.attachments.map((att) => {
                      const dlUrl = `/api/mail/messages/${selectedDetail.uid}/attachment?folder=${encodeURIComponent(
                        selectedDetail.folder
                      )}&index=${att.index}`;
                      return (
                        <a
                          key={`${att.index}-${att.filename}`}
                          href={dlUrl}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border bg-muted/40 hover:bg-muted text-xs transition-colors"
                        >
                          <Paperclip className="h-3.5 w-3.5 text-[#0f6cbd] shrink-0" />
                          <span className="max-w-[200px] truncate font-medium">
                            {att.filename}
                          </span>
                          <span className="text-[10px] text-muted-foreground">
                            {formatBytes(att.size)}
                          </span>
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Cuerpo HTML aislado */}
              <div className="flex-1 min-h-0 bg-white">
                <iframe
                  title={selectedDetail.subject}
                  sandbox="allow-popups allow-popups-to-escape-sandbox"
                  srcDoc={buildIframeSrcDoc(selectedDetail.html, selectedDetail.text)}
                  className="w-full h-full border-0 bg-white"
                />
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
