"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Archive,
  ArrowLeft,
  ArrowUpDown,
  Ban,
  Bold,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileEdit,
  Filter,
  Flag,
  Folder,
  FolderInput,
  FolderPlus,
  Forward,
  HardDrive,
  Highlighter,
  Inbox,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MailOpen,
  Maximize2,
  Minimize2,
  Minus,
  MoreVertical,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Reply,
  ReplyAll,
  RotateCcw,
  Rows3,
  Search,
  Send,
  SendHorizontal,
  Settings2,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Underline,
  Upload,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type {
  MailAccountPublicConfig,
  MailAddressItem,
  MailAttachmentMeta,
  MailFolderItem,
  MailFolderRole,
  MailMessageDetail,
  MailMessageSummary,
} from "@/lib/mail-client";
import {
  DEFAULT_MAIL_PREFERENCES,
  type MailRule,
  type MailUserPreferences,
} from "@/lib/mail-settings-shared";
import {
  clearLocalMailsBySource,
  getAllLocalMails,
  parseSimpleEml,
  saveLocalMails,
  searchLocalMails,
  type LocalCachedMail,
} from "@/lib/mail-local-cache";
import { MailSettingsModal } from "@/components/mail/mail-settings-modal";
import { MailStorageModal } from "@/components/mail/mail-storage-modal";
import {
  QuickRuleModal,
  type QuickRuleSeedEmail,
} from "@/components/mail/quick-rule-modal";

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
  initialHtml: string;
  inReplyTo?: string;
  references?: string;
  files: File[];
}

interface DiscoveredPstFile {
  name: string;
  path: string;
  size: number;
  modifiedAt: string;
  dir: string;
}

interface PstFolderItem {
  path: string;
  name: string;
  contentCount: number;
  unreadCount: number;
}

interface OutboxItem {
  id: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  text: string;
  html: string;
  inReplyTo?: string;
  references?: string;
  status: "sending" | "error";
  error?: string;
  createdAt: string;
}

type ActiveSource =
  | { kind: "imap"; folder: string }
  | { kind: "outbox" }
  | { kind: "pst"; pstPath: string; pstName: string; folderPath: string; folderName: string }
  | { kind: "local"; source: "all" | "eml" };

const COMPOSER_FONTS = [
  "Segoe UI",
  "Calibri",
  "Arial",
  "Verdana",
  "Tahoma",
  "Georgia",
  "Times New Roman",
  "Consolas",
];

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
  if (
    dt.getFullYear() === yesterday.getFullYear() &&
    dt.getMonth() === yesterday.getMonth() &&
    dt.getDate() === yesterday.getDate()
  ) {
    return "Ayer";
  }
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
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function hasBrokenRelativeImg(html: string): boolean {
  if (!html) return false;
  return /<img[^>]+src=["'](?!https?:|data:|cid:)[^"']+["']/i.test(html);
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
  <meta name="referrer" content="no-referrer" />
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

function emitUnseenCount(unseen: number) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("sekunet:mail-unseen", { detail: { unseen } }));
  }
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

  // Preferencias (Reglas, Bloqueados, Desvío, Grupos, Tipografía)
  const [prefs, setPrefs] = useState<MailUserPreferences>(DEFAULT_MAIL_PREFERENCES);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const outlookImportAttemptedRef = useRef<string | null>(null);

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
  const [serverSettingsOpen, setServerSettingsOpen] = useState(false);

  // Estado del buzón
  const [folders, setFolders] = useState<MailFolderItem[]>([]);
  const [foldersLoading, setFoldersLoading] = useState(false);
  const [mailQuota, setMailQuota] = useState<{ usage: number; limit: number } | null>(null);
  const [activeSource, setActiveSource] = useState<ActiveSource>({
    kind: "imap",
    folder: "INBOX",
  });

  const [messages, setMessages] = useState<MailMessageSummary[]>([]);
  const [totalMessages, setTotalMessages] = useState(0);
  const [page, setPage] = useState(1);
  const limit = 40;
  const [filter, setFilter] = useState<"all" | "unread" | "flagged">("all");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState<"folder" | "all">("folder");
  const [searchFrom, setSearchFrom] = useState("");
  const [searchTo, setSearchTo] = useState("");
  const [searchSubject, setSearchSubject] = useState("");
  const [searchSince, setSearchSince] = useState("");
  const [searchBefore, setSearchBefore] = useState("");
  const [searchHasAttachment, setSearchHasAttachment] = useState(false);
  const [searchMinSizeMb, setSearchMinSizeMb] = useState(0);
  const [sortBy, setSortBy] = useState<"date_desc" | "date_asc" | "size_desc" | "sender_asc">("date_desc");
  const [advSearchOpen, setAdvSearchOpen] = useState(false);
  const [storageModalOpen, setStorageModalOpen] = useState(false);
  const [attachmentsExpanded, setAttachmentsExpanded] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedUid, setSelectedUid] = useState<number | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<MailMessageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);

  // Selección individual / masiva + Reglas rápidas/grupales + Menús contextuales + Árbol de carpetas
  const [selectedUids, setSelectedUids] = useState<Set<number>>(new Set());
  const [quickRuleSeeds, setQuickRuleSeeds] = useState<QuickRuleSeedEmail[] | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const [msgContextMenu, setMsgContextMenu] = useState<{
    x: number;
    y: number;
    msg: MailMessageSummary;
  } | null>(null);
  const [folderContextMenu, setFolderContextMenu] = useState<{
    x: number;
    y: number;
    folder: MailFolderItem;
  } | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<{
    att: MailAttachmentMeta;
    folder: string;
    uid: number;
  } | null>(null);
  const [previewTextContent, setPreviewTextContent] = useState<string>("");
  const [previewTextLoading, setPreviewTextLoading] = useState(false);
  const [previewImageZoom, setPreviewImageZoom] = useState(false);

  useEffect(() => {
    setPreviewImageZoom(false);
    setPreviewTextContent("");
    if (!previewAttachment) {
      setPreviewTextLoading(false);
      return;
    }
    const mime = String(previewAttachment.att.contentType || "").toLowerCase();
    const fname = String(previewAttachment.att.filename || "").toLowerCase();
    const isText =
      mime.startsWith("text/") ||
      mime === "application/json" ||
      mime === "application/xml" ||
      /\.(txt|csv|log|json|xml|md|ini|cfg|yaml|yml)$/i.test(fname);
    if (!isText) {
      setPreviewTextLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewTextLoading(true);
    const url = `/api/mail/messages/${previewAttachment.uid}/attachment?folder=${encodeURIComponent(
      previewAttachment.folder
    )}&index=${previewAttachment.att.index}&inline=1`;
    fetch(url, { cache: "no-store" })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error("read"))))
      .then((txt) => {
        if (!cancelled) setPreviewTextContent(txt.slice(0, 200000));
      })
      .catch(() => {
        if (!cancelled) setPreviewTextContent("No se pudo cargar la vista previa de texto.");
      })
      .finally(() => {
        if (!cancelled) setPreviewTextLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewAttachment]);

  // Diseño redimensionable y expandible (persistido en localStorage)
  const [sidebarWidth, setSidebarWidth] = useState(244);
  const [listWidth, setListWidth] = useState(368);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [readingExpanded, setReadingExpanded] = useState(false);
  const [listDensity, setListDensity] = useState<"comfortable" | "compact">("comfortable");
  const [mailboxSectionOpen, setMailboxSectionOpen] = useState(true);
  const [foldersSectionOpen, setFoldersSectionOpen] = useState(true);
  const [localSectionOpen, setLocalSectionOpen] = useState(true);
  const [resizingPane, setResizingPane] = useState<"sidebar" | "list" | null>(null);
  const resizeStartRef = useRef<{ x: number; width: number }>({ x: 0, width: 244 });
  const layoutLoadedRef = useRef(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("sekunet_mail_layout_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.sidebarWidth === "number") {
          setSidebarWidth(Math.min(360, Math.max(180, parsed.sidebarWidth)));
        }
        if (typeof parsed.listWidth === "number") {
          setListWidth(Math.min(560, Math.max(280, parsed.listWidth)));
        }
        if (typeof parsed.sidebarCollapsed === "boolean") {
          setSidebarCollapsed(parsed.sidebarCollapsed);
        }
        if (typeof parsed.readingExpanded === "boolean") {
          setReadingExpanded(parsed.readingExpanded);
        }
        if (parsed.listDensity === "compact" || parsed.listDensity === "comfortable") {
          setListDensity(parsed.listDensity);
        }
      }
    } catch {}
    layoutLoadedRef.current = true;
  }, []);

  useEffect(() => {
    if (!layoutLoadedRef.current) return;
    try {
      localStorage.setItem(
        "sekunet_mail_layout_v1",
        JSON.stringify({
          sidebarWidth,
          listWidth,
          sidebarCollapsed,
          readingExpanded,
          listDensity,
        })
      );
    } catch {}
  }, [sidebarWidth, listWidth, sidebarCollapsed, readingExpanded, listDensity]);

  useEffect(() => {
    if (!resizingPane) return;
    const onMove = (e: MouseEvent) => {
      const delta = e.clientX - resizeStartRef.current.x;
      if (resizingPane === "sidebar") {
        setSidebarWidth(Math.min(360, Math.max(180, resizeStartRef.current.width + delta)));
      } else {
        setListWidth(Math.min(560, Math.max(280, resizeStartRef.current.width + delta)));
      }
    };
    const onUp = () => setResizingPane(null);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [resizingPane]);

  const startResize = (pane: "sidebar" | "list", e: React.MouseEvent) => {
    e.preventDefault();
    resizeStartRef.current = {
      x: e.clientX,
      width: pane === "sidebar" ? sidebarWidth : listWidth,
    };
    setResizingPane(pane);
  };

  useEffect(() => {
    setSelectedUids(new Set());
  }, [activeSource, page, filter, searchQuery]);

  useEffect(() => {
    const closeMenus = () => {
      setMsgContextMenu(null);
      setFolderContextMenu(null);
      setAdvSearchOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeMenus();
        setMoveMenuOpen(false);
        setGroupMenuTarget(null);
        setPreviewAttachment(null);
        setStorageModalOpen(false);
        setReadingExpanded(false);
      }
    };
    window.addEventListener("click", closeMenus);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", closeMenus);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // Archivos locales (.pst en Electron + IndexedDB .eml)
  const [pstFiles, setPstFiles] = useState<DiscoveredPstFile[]>([]);
  const [pstFoldersMap, setPstFoldersMap] = useState<Record<string, PstFolderItem[]>>({});
  const [pstExpanded, setPstExpanded] = useState<Record<string, boolean>>({});
  const [pstErrorMap, setPstErrorMap] = useState<Record<string, string>>({});
  const [localMailCount, setLocalMailCount] = useState(0);
  const localDirInputRef = useRef<HTMLInputElement | null>(null);
  const currentInboxUidsRef = useRef<Set<number>>(new Set());
  const localClearedRef = useRef(false);

  // Bandeja de salida (Outbox) persistida localmente
  const outboxStorageKey = `sekunet_mail_outbox_${agentEmail.toLowerCase()}`;
  const [outboxItems, setOutboxItems] = useState<OutboxItem[]>([]);
  const [selectedOutboxId, setSelectedOutboxId] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(outboxStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setOutboxItems(parsed);
      }
    } catch {}
  }, [outboxStorageKey]);

  const persistOutbox = useCallback(
    (next: OutboxItem[]) => {
      setOutboxItems(next);
      try {
        localStorage.setItem(outboxStorageKey, JSON.stringify(next));
      } catch {}
    },
    [outboxStorageKey]
  );

  // Mensajes fijados al inicio
  const pinnedSet = useMemo(
    () => new Set(prefs.pinnedMessages || []),
    [prefs.pinnedMessages]
  );

  const togglePinMessage = async (folder: string, uid: number) => {
    const key = `${folder}:${uid}`;
    const exists = pinnedSet.has(key);
    const nextPinned = exists
      ? (prefs.pinnedMessages || []).filter((k) => k !== key)
      : [key, ...(prefs.pinnedMessages || [])];
    try {
      await savePreferences({ ...prefs, pinnedMessages: nextPinned });
      toast.success(exists ? "Mensaje desfijado" : "Mensaje fijado al inicio");
    } catch {
      toast.error("No se pudo actualizar el estado de fijado.");
    }
  };

  // Acciones de buzón (Marcar todos como leídos, vaciar carpeta, etc.)
  const runFolderAction = async (
    folder: MailFolderItem,
    action: "markAllRead" | "markAllUnread" | "emptyFolder",
    permanent = false
  ) => {
    const isPerm = permanent || folder.role === "trash" || folder.role === "junk";
    if (action === "emptyFolder") {
      const countStr = folder.messages.toLocaleString("es-CR");
      const confirmText = isPerm
        ? `¿Eliminar definitivamente los ${countStr} mensaje(s) de "${folder.label}" para liberar espacio en el servidor? Esta acción no se puede deshacer.`
        : `¿Mover todos los mensajes de "${folder.label}" (${countStr}) a Elementos eliminados?`;
      if (!confirm(confirmText)) return;
    }
    try {
      const res = await fetch("/api/mail/folders/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folder: folder.path,
          action,
          ...(action === "emptyFolder" ? { permanent: isPerm } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "No se pudo ejecutar la acción en el buzón.");
        return;
      }
      if (action === "markAllRead") {
        toast.success(`${data.affected || 0} mensaje(s) marcados como leídos`);
        if (activeSource.kind === "imap" && activeSource.folder === folder.path) {
          setMessages((prev) => prev.map((m) => ({ ...m, seen: true })));
        }
      } else if (action === "markAllUnread") {
        toast.success(`${data.affected || 0} mensaje(s) marcados como no leídos`);
        if (activeSource.kind === "imap" && activeSource.folder === folder.path) {
          setMessages((prev) => prev.map((m) => ({ ...m, seen: false })));
        }
      } else if (action === "emptyFolder") {
        toast.success(`Carpeta "${folder.label}" vaciada (${data.affected || 0} mensajes)`);
        if (activeSource.kind === "imap" && activeSource.folder === folder.path) {
          setMessages([]);
          setTotalMessages(0);
          setSelectedUid(null);
          setSelectedKey(null);
          setSelectedDetail(null);
        }
      }
      loadFolders();
    } catch {
      toast.error("Error de red al ejecutar la acción.");
    }
  };

  // Redactor enriquecido
  const [compose, setCompose] = useState<ComposeState | null>(null);
  const [sending, setSending] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [groupMenuTarget, setGroupMenuTarget] = useState<"to" | "cc" | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeImapFolder = activeSource.kind === "imap" ? activeSource.folder : "INBOX";
  const activeFolderObj = useMemo(
    () =>
      activeSource.kind === "imap"
        ? folders.find((f) => f.path === activeSource.folder) || null
        : null,
    [folders, activeSource]
  );

  // ── Descubrir .pst locales automáticamente (Electron) + IndexedDB count ──
  const filterHistoricalLocal = useCallback((rows: LocalCachedMail[]) => {
    const liveInboxUids = currentInboxUidsRef.current;
    return rows.filter((m) => {
      if (m.source === "eml") return true;
      if (String(m.folder || "").toUpperCase() === "INBOX" && liveInboxUids.has(m.uid)) {
        return false;
      }
      return true;
    });
  }, []);

  const refreshLocalSources = useCallback(async () => {
    if (prefs.hideLocalArchive) {
      setPstFiles([]);
      setLocalMailCount(0);
      if (!localClearedRef.current) {
        localClearedRef.current = true;
        clearLocalMailsBySource("imap").catch(() => {});
        clearLocalMailsBySource("eml").catch(() => {});
      }
      return;
    }
    try {
      const cached = await getAllLocalMails();
      setLocalMailCount(filterHistoricalLocal(cached).length);
    } catch {}

    try {
      const api = typeof window !== "undefined" ? (window as any).electronAPI : null;
      const targetEmail = (accountConfig?.email || agentEmail || "").trim().toLowerCase();
      if (api?.mailLocalDiscover && targetEmail) {
        const res = await api.mailLocalDiscover(targetEmail);
        if (Array.isArray(res?.files)) {
          setPstFiles(res.files);
        }
      }
    } catch {}
  }, [filterHistoricalLocal, accountConfig?.email, agentEmail, prefs.hideLocalArchive]);

  useEffect(() => {
    refreshLocalSources();
  }, [refreshLocalSources]);

  useEffect(() => {
    if (prefs.hideLocalArchive && activeSource.kind !== "imap") {
      setActiveSource({ kind: "imap", folder: "INBOX" });
    }
  }, [prefs.hideLocalArchive, activeSource.kind]);

  const toggleExpandPst = async (pst: DiscoveredPstFile) => {
    const nextOpen = !pstExpanded[pst.path];
    setPstExpanded((prev) => ({ ...prev, [pst.path]: nextOpen }));
    if (!nextOpen || pstFoldersMap[pst.path]) return;

    try {
      const api = (window as any).electronAPI;
      if (!api?.mailLocalPstFolders) return;
      const res = await api.mailLocalPstFolders(pst.path);
      if (res?.error) {
        setPstErrorMap((prev) => ({ ...prev, [pst.path]: res.error }));
        toast.error(res.error);
        return;
      }
      setPstFoldersMap((prev) => ({
        ...prev,
        [pst.path]: Array.isArray(res?.folders) ? res.folders : [],
      }));
      setPstErrorMap((prev) => ({ ...prev, [pst.path]: "" }));
    } catch {
      toast.error("No se pudo leer la estructura del archivo PST.");
    }
  };

  // ── Cargar preferencias ──
  const loadPreferences = useCallback(async () => {
    try {
      const res = await fetch("/api/mail/settings", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data?.preferences) setPrefs(data.preferences);
      }
    } catch {}
    finally {
      setPrefsLoaded(true);
    }
  }, []);

  const savePreferences = async (next: MailUserPreferences) => {
    const res = await fetch("/api/mail/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preferences: next }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || "Error guardando ajustes");
    setPrefs(data.preferences);
  };

  const runRulesNow = async () => {
    const targetFolder = activeSource.kind === "imap" ? activeSource.folder : "INBOX";
    const res = await fetch("/api/mail/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder: targetFolder }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data?.error || "Error al ejecutar reglas");
      return;
    }
    const parts: string[] = [`${data.processedCount || 0} revisados`];
    if (data.movedCount > 0) parts.push(`${data.movedCount} movidos`);
    if (data.markedReadCount > 0) parts.push(`${data.markedReadCount} leídos`);
    if (data.flaggedCount > 0) parts.push(`${data.flaggedCount} destacados`);
    if (data.forwardedCount > 0) parts.push(`${data.forwardedCount} reenviados`);
    if (data.errorCount > 0) {
      toast.warning(
        `Reglas ejecutadas con ${data.errorCount} aviso(s): ${parts.join(", ")}${data.lastError ? ` · ${data.lastError}` : ""}`
      );
    } else {
      toast.success(`Reglas aplicadas: ${parts.join(", ")}`);
    }
    loadFolders();
    if (activeSource.kind === "imap") loadMessages();
  };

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
        return;
      }
      const list: MailFolderItem[] = Array.isArray(data.folders) ? data.folders : [];
      setFolders(list);
      setMailQuota(
        data?.quota && Number(data.quota.limit) > 0
          ? { usage: Number(data.quota.usage) || 0, limit: Number(data.quota.limit) || 0 }
          : null
      );
      const inbox = list.find((f) => f.role === "inbox");
      if (inbox) emitUnseenCount(inbox.unseen);
    } catch {}
    finally {
      setFoldersLoading(false);
    }
  }, []);

  // ── Importación automática desde Outlook (solo el correo que inició sesión) ──
  const signatureRepairAttemptedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!configured || !prefsLoaded) return;
    const targetEmail = (accountConfig?.email || "").trim().toLowerCase();
    if (!targetEmail) return;

    const api = typeof window !== "undefined" ? (window as any).electronAPI : null;
    if (!api?.mailOutlookImport) return;

    // Auto-reparar imagen de firma si ya se había importado con ruta relativa rota
    if (prefs.outlookImportedEmail === targetEmail) {
      if (
        !hasBrokenRelativeImg(prefs.typography.signatureHtml) ||
        signatureRepairAttemptedRef.current === targetEmail
      ) {
        return;
      }
      signatureRepairAttemptedRef.current = targetEmail;
      let activeRepair = true;
      (async () => {
        try {
          const localProfile = await api.mailOutlookImport(targetEmail);
          if (!activeRepair || !localProfile?.signatureHtml) return;
          if (hasBrokenRelativeImg(localProfile.signatureHtml)) return;
          const res = await fetch("/api/mail/import-outlook", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: targetEmail,
              signatureHtml: localProfile.signatureHtml,
              repairSignatureOnly: true,
            }),
          });
          if (!res.ok || !activeRepair) return;
          const data = await res.json();
          if (data?.signatureRepaired && data?.preferences) {
            setPrefs(data.preferences);
            toast.success("Imagen de firma de Outlook reparada automáticamente");
          }
        } catch {}
      })();
      return () => {
        activeRepair = false;
      };
    }

    if (outlookImportAttemptedRef.current === targetEmail) return;

    outlookImportAttemptedRef.current = targetEmail;
    let active = true;

    (async () => {
      try {
        const localProfile = await api.mailOutlookImport(targetEmail);
        if (!active || !localProfile) return;
        const res = await fetch("/api/mail/import-outlook", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: targetEmail,
            folders: localProfile.folders || [],
            rules: localProfile.rules || [],
            groups: localProfile.groups || [],
            signatureHtml: localProfile.signatureHtml || "",
          }),
        });
        if (!res.ok || !active) return;
        const data = await res.json();
        if (data?.preferences) setPrefs(data.preferences);
        const parts: string[] = [];
        if (data.createdFolders > 0) parts.push(`${data.createdFolders} carpetas`);
        if (data.addedRules > 0) parts.push(`${data.addedRules} reglas`);
        if (data.addedGroups > 0) parts.push(`${data.addedGroups} grupos`);
        if (data.signatureImported) parts.push("firma");
        if (parts.length > 0) {
          toast.success(`Perfil de Outlook importado: ${parts.join(", ")}`);
          loadFolders();
        }
      } catch {}
    })();

    return () => {
      active = false;
    };
  }, [
    configured,
    prefsLoaded,
    accountConfig?.email,
    prefs.outlookImportedEmail,
    prefs.typography.signatureHtml,
    loadFolders,
  ]);

  const loadMessages = useCallback(async () => {
    setMessagesLoading(true);
    try {
      if (activeSource.kind === "imap") {
        const qs = new URLSearchParams({
          folder: activeSource.folder,
          scope: searchScope,
          page: String(page),
          limit: String(limit),
          filter,
          sort: sortBy,
        });
        if (searchQuery) qs.set("q", searchQuery);
        if (searchFrom.trim()) qs.set("from", searchFrom.trim());
        if (searchTo.trim()) qs.set("to", searchTo.trim());
        if (searchSubject.trim()) qs.set("subject", searchSubject.trim());
        if (searchSince) qs.set("since", searchSince);
        if (searchBefore) qs.set("before", searchBefore);
        if (searchHasAttachment) qs.set("hasAttachment", "1");
        if (searchMinSizeMb > 0) qs.set("minSizeMb", String(searchMinSizeMb));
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
        const items: MailMessageSummary[] = Array.isArray(data.messages) ? data.messages : [];
        if (activeSource.folder.toUpperCase() === "INBOX" && !searchQuery) {
          currentInboxUidsRef.current = new Set(items.map((m) => m.uid));
        }
        setMessages(items);
        setTotalMessages(Number(data.total) || 0);
        // Archivar copia ligera en almacenamiento local para consultas fuera de bandeja
        if (!prefs.hideLocalArchive && items.length > 0 && !searchQuery) {
          saveLocalMails(
            items.map((m) => ({
              id: `${m.folder}:${m.uid}`,
              source: "imap",
              folder: m.folder,
              uid: m.uid,
              subject: m.subject,
              from: m.from,
              to: m.to,
              cc: m.cc,
              date: m.date,
              seen: m.seen,
              flagged: m.flagged,
              hasAttachments: m.hasAttachments,
              size: m.size,
              cachedAt: Date.now(),
            }))
          ).then(() => refreshLocalSources());
        }
      } else if (activeSource.kind === "outbox") {
        setMessages([]);
        setTotalMessages(outboxItems.length);
        setMessagesLoading(false);
        return;
      } else if (activeSource.kind === "pst") {
        const api = (window as any).electronAPI;
        const res = await api.mailLocalPstMessages({
          pstPath: activeSource.pstPath,
          folderPath: activeSource.folderPath,
          page,
          limit,
          q: searchQuery,
        });
        if (res?.error) {
          toast.error(res.error);
          setMessages([]);
          setTotalMessages(0);
          return;
        }
        const rows = (res?.messages || []).map((m: any, idx: number) => ({
          uid: Number(m.nodeId) || idx + 1,
          folder: `${activeSource.pstPath}::${activeSource.folderPath}`,
          subject: m.subject || "(Sin asunto)",
          from: m.from || [],
          to: m.to || [],
          cc: [],
          date: m.date || null,
          seen: true,
          flagged: false,
          answered: false,
          hasAttachments: Boolean(m.hasAttachments),
          size: Number(m.size) || 0,
        }));
        setMessages(rows);
        setTotalMessages(Number(res?.total) || rows.length);
      } else if (activeSource.kind === "local") {
        const rawFound = await searchLocalMails(
          searchQuery,
          activeSource.source === "eml" ? "eml" : undefined
        );
        const found =
          activeSource.source === "all" ? filterHistoricalLocal(rawFound) : rawFound;
        const start = (page - 1) * limit;
        const slice = found.slice(start, start + limit);
        setMessages(
          slice.map((m) => ({
            uid: m.uid,
            folder: m.folder,
            subject: m.subject,
            from: m.from,
            to: m.to,
            cc: m.cc || [],
            date: m.date,
            seen: m.seen,
            flagged: m.flagged,
            answered: false,
            hasAttachments: m.hasAttachments,
            size: m.size,
          }))
        );
        setTotalMessages(found.length);
      }
    } catch {
      toast.error("Error al cargar mensajes.");
    } finally {
      setMessagesLoading(false);
    }
  }, [
    activeSource,
    page,
    filter,
    searchQuery,
    searchScope,
    searchFrom,
    searchTo,
    searchSubject,
    searchSince,
    searchBefore,
    searchHasAttachment,
    searchMinSizeMb,
    sortBy,
    refreshLocalSources,
    prefs.hideLocalArchive,
  ]);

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
    } catch {}
    finally {
      setBooting(false);
    }
  }, [agentEmail, agentName]);

  useEffect(() => {
    loadConfig();
    loadPreferences();
  }, [loadConfig, loadPreferences]);

  useEffect(() => {
    if (!configured) return;
    loadFolders();
  }, [configured, loadFolders]);

  useEffect(() => {
    if (!configured && activeSource.kind === "imap") return;
    loadMessages();
  }, [
    configured,
    activeSource,
    page,
    filter,
    searchQuery,
    searchScope,
    searchFrom,
    searchTo,
    searchSubject,
    searchSince,
    searchBefore,
    searchHasAttachment,
    searchMinSizeMb,
    sortBy,
    loadMessages,
  ]);

  // ── Auto-sync en vivo cada 15s (nuevos correos + reglas + bloqueo + desvío) ──
  const highestUidRef = useRef(0);
  useEffect(() => {
    if (activeSource.kind === "imap") {
      highestUidRef.current = messages.reduce((mx, m) => Math.max(mx, m.uid), 0);
    }
  }, [messages, activeSource]);

  useEffect(() => {
    if (!configured || activeSource.kind !== "imap") return;
    const timer = setInterval(async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const lastUid = highestUidRef.current;
        const qs = new URLSearchParams({
          folder: activeSource.folder,
          lastUid: String(lastUid),
          runRules: "1",
        });
        const res = await fetch(`/api/mail/sync?${qs.toString()}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!data?.configured) return;
        if (typeof data.unseen === "number") {
          emitUnseenCount(data.unseen);
        }
        const incoming: MailMessageSummary[] = Array.isArray(data.newMessages)
          ? data.newMessages
          : [];
        const isPlainInboxView =
          activeSource.folder.toUpperCase() === "INBOX" &&
          filter === "all" &&
          !searchQuery &&
          !searchFrom &&
          !searchTo &&
          !searchSubject &&
          !searchSince &&
          !searchBefore &&
          !searchHasAttachment &&
          !searchMinSizeMb;
        if (incoming.length > 0 && page === 1 && !searchQuery) {
          if (incoming.length > 10) {
            loadMessages();
            loadFolders();
          } else {
            setMessages((prev) => {
              const seenIds = new Set(prev.map((m) => m.uid));
              const uniqueNew = incoming.filter((m) => !seenIds.has(m.uid));
              return uniqueNew.length > 0 ? [...uniqueNew, ...prev] : prev;
            });
            if (isPlainInboxView && typeof data.totalInbox === "number") {
              setTotalMessages(data.totalInbox);
            }
            loadFolders();
          }
        } else {
          if (isPlainInboxView && typeof data.totalInbox === "number") {
            setTotalMessages(data.totalInbox);
          }
          if (data.automation?.movedCount > 0) {
            loadFolders();
            loadMessages();
          }
        }
      } catch {}
    }, 15000);
    return () => clearInterval(timer);
  }, [
    configured,
    activeSource,
    page,
    filter,
    searchQuery,
    searchFrom,
    searchTo,
    searchSubject,
    searchSince,
    searchBefore,
    searchHasAttachment,
    searchMinSizeMb,
    loadFolders,
    loadMessages,
  ]);

  // ── Sincronizar contenido inicial del editor enriquecido ──
  useEffect(() => {
    if (compose && editorRef.current) {
      editorRef.current.innerHTML = compose.initialHtml;
    }
  }, [compose]);

  const handleOpenMessage = async (msg: MailMessageSummary) => {
    setCompose(null);
    setAttachmentsExpanded(false);
    setSelectedKey(`${msg.folder}:${msg.uid}`);
    setSelectedUid(msg.uid);
    setDetailLoading(true);
    setMoveMenuOpen(false);
    try {
      if (activeSource.kind === "imap") {
        const targetFolder = msg.folder || activeSource.folder;
        const qs = new URLSearchParams({ folder: targetFolder, markRead: "true" });
        const res = await fetch(`/api/mail/messages/${msg.uid}?${qs.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) {
          toast.error(data?.error || "No se pudo abrir el correo.");
          return;
        }
        const detail: MailMessageDetail = data.message;
        setSelectedDetail(detail);
        // Guardar copia completa en memoria local IndexedDB
        if (!prefs.hideLocalArchive) {
          saveLocalMails([
            {
              id: `${detail.folder}:${detail.uid}`,
              source: "imap",
              folder: detail.folder,
              uid: detail.uid,
              subject: detail.subject,
              from: detail.from,
              to: detail.to,
              cc: detail.cc,
              date: detail.date,
              seen: true,
              flagged: detail.flagged,
              hasAttachments: detail.hasAttachments,
              size: detail.size,
              html: detail.html,
              text: detail.text,
              cachedAt: Date.now(),
            },
          ]).catch(() => {});
        }

        if (!msg.seen) {
          setMessages((prev) =>
            prev.map((m) => (m.uid === msg.uid ? { ...m, seen: true } : m))
          );
          setFolders((prev) => {
            const next = prev.map((f) =>
              f.path === activeSource.folder
                ? { ...f, unseen: Math.max(0, f.unseen - 1) }
                : f
            );
            const inbox = next.find((f) => f.role === "inbox");
            if (inbox) emitUnseenCount(inbox.unseen);
            return next;
          });
        }
      } else if (activeSource.kind === "pst") {
        const api = (window as any).electronAPI;
        const res = await api.mailLocalPstMessage({
          pstPath: activeSource.pstPath,
          folderPath: activeSource.folderPath,
          nodeId: String(msg.uid),
        });
        if (!res?.message) {
          toast.error(res?.error || "No se pudo abrir el correo del PST.");
          return;
        }
        const m = res.message;
        setSelectedDetail({
          uid: msg.uid,
          folder: msg.folder,
          subject: m.subject || "(Sin asunto)",
          from: m.from || [],
          to: m.to || [],
          cc: m.cc || [],
          replyTo: m.from || [],
          date: m.date || null,
          seen: true,
          flagged: false,
          answered: false,
          hasAttachments: Boolean(m.hasAttachments),
          size: msg.size,
          html: m.html || "",
          text: m.text || "",
          attachments: [],
        });
      } else {
        const all = await getAllLocalMails();
        const found = all.find((x) => x.uid === msg.uid && x.folder === msg.folder);
        if (!found) {
          toast.error("No se encontró la copia local completa.");
          return;
        }
        setSelectedDetail({
          uid: found.uid,
          folder: found.folder,
          subject: found.subject,
          from: found.from,
          to: found.to,
          cc: found.cc || [],
          replyTo: found.from,
          date: found.date,
          seen: found.seen,
          flagged: found.flagged,
          answered: false,
          hasAttachments: found.hasAttachments,
          size: found.size,
          html: found.html || "",
          text: found.text || "",
          attachments: [],
        });
      }
    } catch {
      toast.error("Error al abrir el correo.");
    } finally {
      setDetailLoading(false);
    }
  };

  const handleImportEmlFolder = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const emlFiles = Array.from(files).filter((f) =>
      f.name.toLowerCase().endsWith(".eml")
    );
    if (emlFiles.length === 0) {
      toast.error("No se encontraron archivos .eml en esa carpeta.");
      return;
    }
    const parsed: LocalCachedMail[] = [];
    for (const f of emlFiles.slice(0, 300)) {
      try {
        const text = await f.text();
        parsed.push(parseSimpleEml(f.name, text));
      } catch {}
    }
    await saveLocalMails(parsed);
    await refreshLocalSources();
    toast.success(`${parsed.length} correos locales cargados en memoria`);
    setActiveSource({ kind: "local", source: "eml" });
    setPage(1);
  };

  // ── Crear / Renombrar / Eliminar carpetas IMAP (soporta subcarpetas en cada buzón) ──
  const createFolderApi = async (
    name: string,
    parentPath?: string
  ): Promise<string | null> => {
    try {
      const res = await fetch("/api/mail/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          ...(parentPath ? { parentPath } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "No se pudo crear la carpeta.");
        return null;
      }
      toast.success(
        parentPath
          ? `Subcarpeta "${name.trim()}" creada`
          : `Carpeta "${name.trim()}" creada`
      );
      await loadFolders();
      return String(data.path || "");
    } catch {
      toast.error("Error de red al crear carpeta.");
      return null;
    }
  };

  const handleCreateFolder = async (parentPath?: string) => {
    const promptLabel = parentPath
      ? `Nombre de la nueva subcarpeta dentro de "${parentPath}":`
      : "Nombre de la nueva carpeta:";
    const name = prompt(promptLabel);
    if (!name || !name.trim()) return;
    await createFolderApi(name.trim(), parentPath);
  };

  const { systemFolderRows, customFolderRows } = useMemo(() => {
    type FolderNode = { folder: MailFolderItem; depth: number; hasChildren: boolean };
    const SYSTEM_ORDER: Record<string, number> = {
      inbox: 1,
      drafts: 2,
      sent: 3,
      junk: 4,
      trash: 5,
      archive: 6,
    };
    const byPath = new Map(folders.map((f) => [f.path, f]));
    const childrenMap = new Map<string, MailFolderItem[]>();
    const systemRoots: MailFolderItem[] = [];
    const customRoots: MailFolderItem[] = [];

    for (const f of folders) {
      const delim = f.delimiter || ".";
      let parentPath: string | null = null;
      const lastIdx = f.path.lastIndexOf(delim);
      if (lastIdx > 0) {
        const candidate = f.path.slice(0, lastIdx);
        // No anidar carpetas del namespace INBOX.* debajo de Bandeja de entrada
        if (candidate.toUpperCase() !== "INBOX" && byPath.has(candidate)) {
          parentPath = candidate;
        }
      }
      if (parentPath) {
        const arr = childrenMap.get(parentPath) || [];
        arr.push(f);
        childrenMap.set(parentPath, arr);
      } else if (f.role !== "custom") {
        systemRoots.push(f);
      } else {
        customRoots.push(f);
      }
    }

    systemRoots.sort(
      (a, b) => (SYSTEM_ORDER[a.role] || 99) - (SYSTEM_ORDER[b.role] || 99)
    );
    customRoots.sort((a, b) => a.label.localeCompare(b.label, "es"));

    const walk = (list: MailFolderItem[], depth: number, acc: FolderNode[]) => {
      for (const item of list) {
        const kids = childrenMap.get(item.path) || [];
        acc.push({ folder: item, depth, hasChildren: kids.length > 0 });
        if (kids.length > 0 && !collapsedFolders.has(item.path)) {
          walk(
            [...kids].sort((a, b) => a.label.localeCompare(b.label, "es")),
            depth + 1,
            acc
          );
        }
      }
    };

    const sysOut: FolderNode[] = [];
    const cusOut: FolderNode[] = [];
    walk(systemRoots, 0, sysOut);
    walk(customRoots, 0, cusOut);
    return { systemFolderRows: sysOut, customFolderRows: cusOut };
  }, [folders, collapsedFolders]);

  const activeRulesCount = useMemo(
    () => prefs.rules.filter((r) => r.enabled).length,
    [prefs.rules]
  );

  const toggleSelectUid = (uid: number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const allVisibleSelected =
    messages.length > 0 && messages.every((m) => selectedUids.has(m.uid));
  const someVisibleSelected =
    selectedUids.size > 0 && !allVisibleSelected;

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedUids(new Set());
    } else {
      setSelectedUids(new Set(messages.map((m) => m.uid)));
    }
  };

  const runBulkAction = async (
    action: "markRead" | "markUnread" | "flag" | "unflag" | "move" | "delete",
    extra?: { targetFolder?: string; targetRole?: MailFolderRole },
    overrideUids?: number[]
  ) => {
    if (activeSource.kind !== "imap") return;
    const uids = overrideUids ?? Array.from(selectedUids);
    if (uids.length === 0) return;

    setActionBusy(true);
    setMoveMenuOpen(false);
    try {
      const res = await fetch("/api/mail/messages/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          folder: activeSource.folder,
          uids,
          action,
          ...extra,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "No se pudo completar la acción masiva.");
        return;
      }

      const uidSet = new Set(uids);
      if (action === "markRead" || action === "markUnread") {
        const seenVal = action === "markRead";
        setMessages((prev) =>
          prev.map((m) => (uidSet.has(m.uid) ? { ...m, seen: seenVal } : m))
        );
        if (selectedDetail && uidSet.has(selectedDetail.uid)) {
          setSelectedDetail({ ...selectedDetail, seen: seenVal });
        }
        toast.success(
          seenVal
            ? `${uids.length} marcado(s) como leído`
            : `${uids.length} marcado(s) como no leído`
        );
      } else if (action === "flag" || action === "unflag") {
        const flagVal = action === "flag";
        setMessages((prev) =>
          prev.map((m) => (uidSet.has(m.uid) ? { ...m, flagged: flagVal } : m))
        );
        if (selectedDetail && uidSet.has(selectedDetail.uid)) {
          setSelectedDetail({ ...selectedDetail, flagged: flagVal });
        }
      } else if (action === "move" || action === "delete") {
        setMessages((prev) => prev.filter((m) => !uidSet.has(m.uid)));
        setTotalMessages((prev) => Math.max(0, prev - uids.length));
        if (selectedUid && uidSet.has(selectedUid)) {
          setSelectedUid(null);
          setSelectedKey(null);
          setSelectedDetail(null);
        }
        setSelectedUids(new Set());
        toast.success(
          action === "delete"
            ? data?.action === "deleted_permanently"
              ? `${uids.length} correo(s) eliminados definitivamente`
              : `${uids.length} correo(s) movidos a Papelera`
            : `${uids.length} correo(s) movidos`
        );
      }
      loadFolders();
    } catch {
      toast.error("Error de red en la acción masiva.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleBlockSendersBulk = async () => {
    const targetMsgs =
      selectedUids.size > 0
        ? messages.filter((m) => selectedUids.has(m.uid))
        : selectedDetail
        ? [selectedDetail]
        : [];
    const addrs = Array.from(
      new Set(
        targetMsgs
          .map((m) => m.from[0]?.address?.toLowerCase())
          .filter((a): a is string => Boolean(a))
      )
    );
    if (addrs.length === 0) return;
    if (
      !confirm(
        addrs.length === 1
          ? `¿Bloquear a "${addrs[0]}" y mover a Correo no deseado?`
          : `¿Bloquear ${addrs.length} remitentes y mover los correos marcados a Correo no deseado?`
      )
    ) {
      return;
    }
    const nextPrefs: MailUserPreferences = {
      ...prefs,
      blockedSenders: Array.from(new Set([...prefs.blockedSenders, ...addrs])),
    };
    try {
      await savePreferences(nextPrefs);
      await runBulkAction(
        "move",
        { targetRole: "junk" },
        targetMsgs.map((m) => m.uid)
      );
    } catch {
      toast.error("No se pudo bloquear.");
    }
  };

  const openQuickRuleForMessages = (list: MailMessageSummary[]) => {
    const seeds: QuickRuleSeedEmail[] = list
      .map((m) => ({
        uid: m.uid,
        subject: m.subject || "",
        fromAddress: m.from[0]?.address || "",
        fromName: m.from[0]?.name || m.from[0]?.address || "",
      }))
      .filter((s) => s.fromAddress || s.subject);
    if (seeds.length === 0) {
      toast.error("No hay datos de remitente para crear la regla.");
      return;
    }
    setQuickRuleSeeds(seeds);
  };

  const handleSaveQuickRules = async (newRules: MailRule[], runNow: boolean) => {
    const nextPrefs: MailUserPreferences = {
      ...prefs,
      rules: [...prefs.rules, ...newRules],
    };
    await savePreferences(nextPrefs);
    toast.success(
      newRules.length === 1
        ? "Regla guardada correctamente"
        : `${newRules.length} reglas grupales guardadas`
    );
    if (runNow) {
      await runRulesNow();
    }
  };

  const handleRenameFolder = async (folder: MailFolderItem) => {
    const newName = prompt("Nuevo nombre para la carpeta:", folder.label);
    if (!newName || !newName.trim() || newName.trim() === folder.label) return;
    try {
      const res = await fetch("/api/mail/folders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ oldPath: folder.path, newName: newName.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "No se pudo renombrar la carpeta.");
        return;
      }
      toast.success("Carpeta renombrada");
      if (activeSource.kind === "imap" && activeSource.folder === folder.path) {
        setActiveSource({ kind: "imap", folder: data.path });
      }
      loadFolders();
    } catch {
      toast.error("Error al renombrar carpeta.");
    }
  };

  const handleDeleteFolder = async (folder: MailFolderItem) => {
    if (!confirm(`¿Eliminar la carpeta "${folder.label}" del servidor?`)) return;
    try {
      const res = await fetch(
        `/api/mail/folders?path=${encodeURIComponent(folder.path)}`,
        { method: "DELETE" }
      );
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "No se pudo eliminar la carpeta.");
        return;
      }
      toast.success("Carpeta eliminada");
      if (activeSource.kind === "imap" && activeSource.folder === folder.path) {
        setActiveSource({ kind: "imap", folder: "INBOX" });
      }
      loadFolders();
    } catch {
      toast.error("Error al eliminar carpeta.");
    }
  };

  const handleBlockCurrentSender = async () => {
    if (!selectedDetail || activeSource.kind !== "imap") return;
    const addr = selectedDetail.from[0]?.address?.toLowerCase();
    if (!addr) return;
    if (!confirm(`¿Bloquear a "${addr}" y mover este correo a Correo no deseado?`)) return;
    const nextPrefs: MailUserPreferences = {
      ...prefs,
      blockedSenders: Array.from(new Set([...prefs.blockedSenders, addr])),
    };
    try {
      await savePreferences(nextPrefs);
      await runMessageAction(selectedDetail.uid, "move", { targetRole: "junk" });
      toast.success(`${addr} bloqueado y movido a Correo no deseado`);
    } catch {
      toast.error("No se pudo bloquear al remitente.");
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
      setServerSettingsOpen(false);
      setAccountConfig(data.config);
      setConfigured(true);
      setActiveSource({ kind: "imap", folder: "INBOX" });
      setPage(1);
    } catch {
      setConnectError("Error de conexión al validar credenciales.");
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    if (!confirm("¿Desconectar las credenciales de correo guardadas para tu usuario?")) return;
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
        setServerSettingsOpen(false);
        emitUnseenCount(0);
      }
    } catch {}
  };

  const runMessageAction = async (
    uid: number,
    action: "markRead" | "markUnread" | "flag" | "unflag" | "move" | "delete",
    extra?: { targetFolder?: string; targetRole?: MailFolderRole }
  ) => {
    if (activeSource.kind !== "imap") return;
    setActionBusy(true);
    setMoveMenuOpen(false);
    try {
      const res = await fetch(`/api/mail/messages/${uid}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder: activeSource.folder, action, ...extra }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error || "No se pudo completar la acción.");
        return;
      }

      if (action === "markRead" || action === "markUnread") {
        const seenVal = action === "markRead";
        setMessages((prev) =>
          prev.map((m) => (m.uid === uid ? { ...m, seen: seenVal } : m))
        );
        if (selectedDetail?.uid === uid) {
          setSelectedDetail({ ...selectedDetail, seen: seenVal });
        }
        loadFolders();
      } else if (action === "flag" || action === "unflag") {
        const flagVal = action === "flag";
        setMessages((prev) =>
          prev.map((m) => (m.uid === uid ? { ...m, flagged: flagVal } : m))
        );
        if (selectedDetail?.uid === uid) {
          setSelectedDetail({ ...selectedDetail, flagged: flagVal });
        }
      } else if (action === "move" || action === "delete") {
        setMessages((prev) => prev.filter((m) => m.uid !== uid));
        setTotalMessages((prev) => Math.max(0, prev - 1));
        if (selectedUid === uid) {
          setSelectedUid(null);
          setSelectedKey(null);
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

  const buildDefaultSignatureHtml = () => {
    if (!prefs.typography.autoAppendSignature || !prefs.typography.signatureHtml.trim()) {
      return "";
    }
    const raw = prefs.typography.signatureHtml;
    const isHtml = /<[a-z][\s\S]*>/i.test(raw);
    return `<br/><br/><div>${isHtml ? raw : raw.replace(/\n/g, "<br/>")}</div>`;
  };

  const openComposeNew = () => {
    setSelectedUid(null);
    setSelectedKey(null);
    setSelectedDetail(null);
    setCompose({
      mode: "new",
      to: "",
      cc: "",
      bcc: "",
      showCcBcc: false,
      subject: "",
      initialHtml: `<div style="font-family:${prefs.typography.fontFamily};font-size:${prefs.typography.fontSize};color:${prefs.typography.textColor};"><br/>${buildDefaultSignatureHtml()}</div>`,
      files: [],
    });
  };

  const openComposeFromDetail = (mode: "reply" | "replyAll" | "forward") => {
    if (!selectedDetail) return;
    const replyTarget =
      selectedDetail.replyTo?.length > 0
        ? selectedDetail.replyTo.map((a) => a.address).filter(Boolean).join(", ")
        : selectedDetail.from.map((a) => a.address).filter(Boolean).join(", ");
    const myEmail = (accountConfig?.email || "").toLowerCase();
    const allCc =
      mode === "replyAll"
        ? [...selectedDetail.to, ...selectedDetail.cc]
            .map((a) => a.address)
            .filter(
              (addr) =>
                addr &&
                addr.toLowerCase() !== myEmail &&
                !replyTarget.toLowerCase().includes(addr.toLowerCase())
            )
            .filter((v, i, arr) => arr.indexOf(v) === i)
            .join(", ")
        : "";
    const subjectBase = selectedDetail.subject || "";
    const prefix = mode === "forward" ? "RV: " : "RE: ";
    const subject = subjectBase.toLowerCase().startsWith(prefix.trim().toLowerCase())
      ? subjectBase
      : `${prefix}${subjectBase}`;
    const refs = [
      ...(selectedDetail.references || []),
      ...(selectedDetail.messageId ? [selectedDetail.messageId] : []),
    ]
      .filter(Boolean)
      .join(" ");
    const quoteHtml = `<br/><hr style="border:none;border-top:1px solid #cbd5e1;margin:14px 0;"/><div style="font-size:12px;color:#475569;"><strong>De:</strong> ${formatAddrFull(
      selectedDetail.from
    )}<br/><strong>Enviado:</strong> ${formatDetailDate(
      selectedDetail.date
    )}<br/><strong>Para:</strong> ${formatAddrFull(
      selectedDetail.to
    )}<br/><strong>Asunto:</strong> ${selectedDetail.subject}</div><div style="margin-top:8px;">${
      selectedDetail.html || selectedDetail.text.replace(/\n/g, "<br/>")
    }</div>`;

    setCompose({
      mode,
      to: mode === "forward" ? "" : replyTarget,
      cc: allCc,
      bcc: "",
      showCcBcc: Boolean(allCc),
      subject,
      initialHtml: `<div style="font-family:${prefs.typography.fontFamily};font-size:${prefs.typography.fontSize};color:${prefs.typography.textColor};"><br/>${buildDefaultSignatureHtml()}</div>${quoteHtml}`,
      inReplyTo: mode === "forward" ? undefined : selectedDetail.messageId,
      references: mode === "forward" ? undefined : refs || undefined,
      files: [],
    });
  };

  const execFmt = (cmd: string, value?: string) => {
    editorRef.current?.focus();
    try {
      document.execCommand(cmd, false, value);
    } catch {}
  };

  const insertGroupEmails = (groupEmails: string[]) => {
    if (!compose || !groupMenuTarget) return;
    const key = groupMenuTarget;
    const current = compose[key]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const merged = Array.from(new Set([...current, ...groupEmails])).join(", ");
    setCompose({ ...compose, [key]: merged });
    setGroupMenuTarget(null);
  };

  const handleSend = async () => {
    if (!compose) return;
    if (!compose.to.trim()) {
      toast.error("Indica al menos un destinatario en 'Para'.");
      return;
    }
    const html = editorRef.current?.innerHTML || "";
    const text = editorRef.current?.innerText || "";
    const filesCopy = [...compose.files];
    const outboxId = `out-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newItem: OutboxItem = {
      id: outboxId,
      to: compose.to.trim(),
      cc: compose.cc.trim(),
      bcc: compose.bcc.trim(),
      subject: compose.subject.trim() || "(Sin asunto)",
      text,
      html,
      inReplyTo: compose.inReplyTo,
      references: compose.references,
      status: "sending",
      createdAt: new Date().toISOString(),
    };

    const updatedQueue = [newItem, ...outboxItems];
    persistOutbox(updatedQueue);
    setSending(true);
    setCompose(null);

    try {
      let res: Response;
      if (filesCopy.length > 0) {
        const form = new FormData();
        form.append("to", newItem.to);
        if (newItem.cc) form.append("cc", newItem.cc);
        if (newItem.bcc) form.append("bcc", newItem.bcc);
        form.append("subject", newItem.subject);
        form.append("text", newItem.text);
        form.append("html", newItem.html);
        if (newItem.inReplyTo) form.append("inReplyTo", newItem.inReplyTo);
        if (newItem.references) form.append("references", newItem.references);
        filesCopy.forEach((f) => form.append("attachments", f));
        res = await fetch("/api/mail/send", { method: "POST", body: form });
      } else {
        res = await fetch("/api/mail/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            to: newItem.to,
            cc: newItem.cc,
            bcc: newItem.bcc,
            subject: newItem.subject,
            text: newItem.text,
            html: newItem.html,
            inReplyTo: newItem.inReplyTo,
            references: newItem.references,
          }),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        const errMsg = data?.error || "No se pudo enviar el correo.";
        persistOutbox(
          updatedQueue.map((it) =>
            it.id === outboxId ? { ...it, status: "error", error: errMsg } : it
          )
        );
        toast.error(`Retenido en Bandeja de salida: ${errMsg}`);
        return;
      }
      persistOutbox(updatedQueue.filter((it) => it.id !== outboxId));
      toast.success("Correo enviado");
      loadFolders();
      if (activeFolderObj?.role === "sent") loadMessages();
    } catch {
      persistOutbox(
        updatedQueue.map((it) =>
          it.id === outboxId
            ? { ...it, status: "error", error: "Sin conexión al servidor de correo." }
            : it
        )
      );
      toast.error("Sin conexión. Mensaje retenido en Bandeja de salida.");
    } finally {
      setSending(false);
    }
  };

  const retryOutboxItem = async (item: OutboxItem) => {
    persistOutbox(
      outboxItems.map((it) =>
        it.id === item.id ? { ...it, status: "sending", error: undefined } : it
      )
    );
    try {
      const res = await fetch("/api/mail/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: item.to,
          cc: item.cc,
          bcc: item.bcc,
          subject: item.subject,
          text: item.text,
          html: item.html,
          inReplyTo: item.inReplyTo,
          references: item.references,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const errMsg = data?.error || "No se pudo reenviar.";
        persistOutbox(
          outboxItems.map((it) =>
            it.id === item.id ? { ...it, status: "error", error: errMsg } : it
          )
        );
        toast.error(errMsg);
        return;
      }
      persistOutbox(outboxItems.filter((it) => it.id !== item.id));
      if (selectedOutboxId === item.id) setSelectedOutboxId(null);
      toast.success("Correo enviado correctamente");
      loadFolders();
    } catch {
      persistOutbox(
        outboxItems.map((it) =>
          it.id === item.id
            ? { ...it, status: "error", error: "Error de conexión al reintentar." }
            : it
        )
      );
      toast.error("Error de red al reintentar envío.");
    }
  };

  const editOutboxItem = (item: OutboxItem) => {
    persistOutbox(outboxItems.filter((it) => it.id !== item.id));
    setSelectedOutboxId(null);
    setCompose({
      mode: "new",
      to: item.to,
      cc: item.cc,
      bcc: item.bcc,
      showCcBcc: Boolean(item.cc || item.bcc),
      subject: item.subject,
      initialHtml: item.html || item.text.replace(/\n/g, "<br/>"),
      inReplyTo: item.inReplyTo,
      references: item.references,
      files: [],
    });
  };

  const handleSaveDraft = async () => {
    if (!compose) return;
    const html = editorRef.current?.innerHTML || "";
    const text = editorRef.current?.innerText || "";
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
          text,
          html,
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

  const sortedMessages = useMemo(() => {
    if (activeSource.kind !== "imap") return messages;
    return [...messages].sort((a, b) => {
      const aPin = pinnedSet.has(`${a.folder}:${a.uid}`) ? 1 : 0;
      const bPin = pinnedSet.has(`${b.folder}:${b.uid}`) ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      if (sortBy === "size_desc") {
        return (b.size || 0) - (a.size || 0) || b.uid - a.uid;
      }
      if (sortBy === "sender_asc") {
        const sa = String(a.from?.[0]?.name || a.from?.[0]?.address || "").toLowerCase();
        const sb = String(b.from?.[0]?.name || b.from?.[0]?.address || "").toLowerCase();
        const cmp = sa.localeCompare(sb, "es");
        if (cmp !== 0) return cmp;
      }
      const ta = a.date ? new Date(a.date).getTime() : 0;
      const tb = b.date ? new Date(b.date).getTime() : 0;
      if (sortBy === "date_asc") return ta - tb || a.uid - b.uid;
      return tb - ta || b.uid - a.uid;
    });
  }, [messages, activeSource, pinnedSet, sortBy]);

  const activeAdvFilterCount = useMemo(() => {
    let n = 0;
    if (searchScope === "all") n++;
    if (searchFrom.trim()) n++;
    if (searchTo.trim()) n++;
    if (searchSubject.trim()) n++;
    if (searchSince) n++;
    if (searchBefore) n++;
    if (searchHasAttachment) n++;
    if (searchMinSizeMb > 0) n++;
    if (sortBy !== "date_desc") n++;
    return n;
  }, [
    searchScope,
    searchFrom,
    searchTo,
    searchSubject,
    searchSince,
    searchBefore,
    searchHasAttachment,
    searchMinSizeMb,
    sortBy,
  ]);

  const clearAllSearchFilters = () => {
    setSearchInput("");
    setSearchQuery("");
    setSearchScope("folder");
    setSearchFrom("");
    setSearchTo("");
    setSearchSubject("");
    setSearchSince("");
    setSearchBefore("");
    setSearchHasAttachment(false);
    setSearchMinSizeMb(0);
    setFilter("all");
    setSortBy("date_desc");
    setPage(1);
  };

  const applyDatePreset = (preset: "today" | "7d" | "30d" | "year") => {
    const now = new Date();
    const toIso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate()
      ).padStart(2, "0")}`;
    const start = new Date(now);
    if (preset === "7d") start.setDate(now.getDate() - 7);
    else if (preset === "30d") start.setDate(now.getDate() - 30);
    else if (preset === "year") start.setMonth(0, 1);
    setSearchSince(toIso(start));
    setSearchBefore(toIso(now));
    setPage(1);
  };

  const folderLabelByPath = useMemo(
    () => new Map(folders.map((f) => [f.path, f.label])),
    [folders]
  );

  const currentListTitle =
    activeSource.kind === "imap"
      ? activeFolderObj?.label || activeSource.folder
      : activeSource.kind === "outbox"
      ? "Bandeja de salida"
      : activeSource.kind === "pst"
      ? `${activeSource.folderName || activeSource.pstName}`
      : activeSource.source === "eml"
      ? "Archivo .eml"
      : "Archivo histórico";

  const totalPages = Math.max(1, Math.ceil(totalMessages / limit));
  const showDetailOnMobile = Boolean(selectedKey || compose);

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

  // ── Pantalla de conexión rápida ──────────────────────────────────────────
  if (!configured || serverSettingsOpen) {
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
            {configured && serverSettingsOpen && (
              <button
                type="button"
                onClick={() => setServerSettingsOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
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
                  required
                  className="w-full px-3 py-2 pr-10 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-[#0f6cbd]/35"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Nombre para mostrar
              </label>
              <input
                type="text"
                value={formDisplayName}
                onChange={(e) => setFormDisplayName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-[#0f6cbd]/35"
              />
            </div>
            <div className="border border-border/70 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="w-full flex items-center justify-between px-3 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted/50 cursor-pointer"
              >
                <span className="flex items-center gap-1.5">
                  <Settings2 className="h-3.5 w-3.5" />
                  Servidor ({formImapHost})
                </span>
                <ChevronDown
                  className={cn("h-3.5 w-3.5 transition-transform", showAdvanced && "rotate-180")}
                />
              </button>
              {showAdvanced && (
                <div className="p-3 border-t border-border/60 bg-muted/20 grid grid-cols-3 gap-2.5">
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                      IMAP Host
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
                      SMTP Host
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
                className="flex-1 py-2.5 px-4 rounded-xl bg-[#0f6cbd] hover:bg-[#115ea3] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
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
                  className="py-2.5 px-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-500 cursor-pointer"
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

  // ── Workspace Outlook Desktop Pro (redimensionable y expandible) ─────────
  const renderFolderRow = ({
    folder: f,
    depth,
    hasChildren,
  }: {
    folder: MailFolderItem;
    depth: number;
    hasChildren: boolean;
  }) => {
    const Icon = getFolderIcon(f.role);
    const active = activeSource.kind === "imap" && activeSource.folder === f.path;
    const isCollapsed = collapsedFolders.has(f.path);
    return (
      <React.Fragment key={f.path}>
        <div
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMsgContextMenu(null);
            setFolderContextMenu({ x: e.clientX, y: e.clientY, folder: f });
          }}
          className={cn(
            "group/fld relative flex items-center rounded-lg transition-colors",
            active ? "bg-[#0f6cbd]/14" : "hover:bg-muted/70"
          )}
          style={{ paddingLeft: `${depth * 14}px` }}
        >
          {active && (
            <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-[#0f6cbd]" />
          )}
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setCollapsedFolders((prev) => {
                  const next = new Set(prev);
                  if (next.has(f.path)) next.delete(f.path);
                  else next.add(f.path);
                  return next;
                });
              }}
              className="p-0.5 ml-1 text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
              aria-label={isCollapsed ? "Expandir subcarpetas" : "Contraer subcarpetas"}
            >
              <ChevronDown
                className={cn(
                  "h-3 w-3 transition-transform",
                  isCollapsed && "-rotate-90"
                )}
              />
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}
          <button
            type="button"
            onClick={() => {
              setActiveSource({ kind: "imap", folder: f.path });
              setPage(1);
              setSelectedUid(null);
              setSelectedKey(null);
              setSelectedDetail(null);
              setCompose(null);
              setReadingExpanded(false);
            }}
            className={cn(
              "flex-1 min-w-0 flex items-center gap-2 pr-2 py-1.5 text-[12.5px] cursor-pointer",
              active ? "text-[#0f6cbd] font-semibold" : "text-foreground/85"
            )}
          >
            <Icon
              className={cn(
                "h-3.5 w-3.5 shrink-0",
                active ? "text-[#0f6cbd]" : "text-muted-foreground"
              )}
            />
            <span className="truncate flex-1 text-left">{f.label}</span>
            {f.unseen > 0 ? (
              <span className="text-[10.5px] font-bold text-[#0f6cbd] tabular-nums px-1.5 rounded-full bg-[#0f6cbd]/12">
                {f.unseen.toLocaleString("es-CR")}
              </span>
            ) : f.messages > 0 ? (
              <span className="text-[10px] text-muted-foreground/80 tabular-nums">
                {f.messages.toLocaleString("es-CR")}
              </span>
            ) : null}
          </button>
          <div className="hidden group-hover/fld:flex items-center pr-1 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setMsgContextMenu(null);
                setFolderContextMenu({
                  x: rect.right + 4,
                  y: rect.top,
                  folder: f,
                });
              }}
              className="p-1 rounded-md hover:bg-background text-muted-foreground hover:text-foreground cursor-pointer"
              title={`Opciones de ${f.label}`}
            >
              <MoreVertical className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        {f.role === "drafts" && (
          <div
            className={cn(
              "relative flex items-center rounded-lg transition-colors",
              activeSource.kind === "outbox" ? "bg-[#0f6cbd]/14" : "hover:bg-muted/70"
            )}
          >
            {activeSource.kind === "outbox" && (
              <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-[#0f6cbd]" />
            )}
            <span className="w-4 shrink-0" />
            <button
              type="button"
              onClick={() => {
                setActiveSource({ kind: "outbox" });
                setSelectedUid(null);
                setSelectedKey(null);
                setSelectedDetail(null);
                setSelectedOutboxId(null);
                setCompose(null);
                setReadingExpanded(false);
              }}
              className={cn(
                "flex-1 min-w-0 flex items-center gap-2 pr-2 py-1.5 text-[12.5px] cursor-pointer",
                activeSource.kind === "outbox"
                  ? "text-[#0f6cbd] font-semibold"
                  : "text-foreground/85"
              )}
            >
              <SendHorizontal
                className={cn(
                  "h-3.5 w-3.5 shrink-0",
                  activeSource.kind === "outbox"
                    ? "text-[#0f6cbd]"
                    : "text-muted-foreground"
                )}
              />
              <span className="truncate flex-1 text-left">Bandeja de salida</span>
              {outboxItems.length > 0 && (
                <span className="text-[10.5px] font-bold text-amber-500 tabular-nums px-1.5 rounded-full bg-amber-500/12">
                  {outboxItems.length}
                </span>
              )}
            </button>
          </div>
        )}
      </React.Fragment>
    );
  };

  return (
    <div
      className={cn(
        "flex-1 min-h-0 flex flex-col bg-background overflow-hidden",
        resizingPane && "select-none cursor-col-resize"
      )}
      style={
        {
          "--mail-sidebar-w": `${sidebarWidth}px`,
          "--mail-list-w": `${listWidth}px`,
        } as React.CSSProperties
      }
    >
      {/* Barra superior unificada */}
      <header className="shrink-0 min-h-[48px] border-b border-border bg-card px-2.5 sm:px-3 py-1.5 flex items-center gap-2 flex-wrap lg:flex-nowrap">
        {/* Zona izquierda: Toggle sidebar + Nuevo correo + Acciones contextuales */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (readingExpanded) setReadingExpanded(false);
              setSidebarCollapsed((v) => !v);
            }}
            className="hidden lg:inline-flex p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
            title={sidebarCollapsed ? "Mostrar panel de carpetas" : "Ocultar panel de carpetas"}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={openComposeNew}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0f6cbd] hover:bg-[#115ea3] text-white text-xs font-semibold shadow-sm cursor-pointer shrink-0 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Nuevo correo</span>
          </button>
        </div>

        {(selectedUids.size > 0 || (selectedUid && !compose)) && activeSource.kind === "imap" && (() => {
          const isBulk = selectedUids.size > 0;
          const targetUids = isBulk ? Array.from(selectedUids) : selectedUid ? [selectedUid] : [];
          const countLabel = isBulk ? `${selectedUids.size} sel.` : "";
          const activeMsg = !isBulk
            ? messages.find((m) => m.uid === selectedUid) || selectedDetail
            : null;
          const targetMsgsForRule = isBulk
            ? messages.filter((m) => selectedUids.has(m.uid))
            : activeMsg
            ? [activeMsg]
            : [];
          return (
            <div className="flex items-center gap-1 flex-wrap">
              <div className="h-5 w-px bg-border mx-0.5 hidden sm:block" />
              {isBulk && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0f6cbd]/12 text-[#0f6cbd] text-[11px] font-bold">
                  {countLabel}
                  <button
                    type="button"
                    onClick={() => setSelectedUids(new Set())}
                    className="hover:text-rose-500 cursor-pointer"
                    title="Limpiar selección"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => runBulkAction("delete", undefined, targetUids)}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-rose-500/10 text-xs cursor-pointer"
                title={isBulk ? `Eliminar ${targetUids.length}` : "Eliminar"}
              >
                <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                <span className="hidden xl:inline">Eliminar</span>
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => runBulkAction("move", { targetRole: "junk" }, targetUids)}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-muted text-xs cursor-pointer"
                title="Correo no deseado"
              >
                <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={handleBlockSendersBulk}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-rose-500/10 text-xs text-rose-600 dark:text-rose-400 cursor-pointer"
                title="Bloquear remitente(s)"
              >
                <Ban className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Bloquear</span>
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => runBulkAction("move", { targetRole: "archive" }, targetUids)}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-muted text-xs cursor-pointer"
                title="Archivar"
              >
                <Archive className="h-3.5 w-3.5 text-sky-500" />
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() =>
                  runBulkAction(
                    isBulk ? "markRead" : activeMsg?.seen ? "markUnread" : "markRead",
                    undefined,
                    targetUids
                  )
                }
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-muted text-xs cursor-pointer"
                title={isBulk ? "Marcar como leídos" : activeMsg?.seen ? "Marcar no leído" : "Marcar leído"}
              >
                {!isBulk && activeMsg?.seen ? (
                  <Mail className="h-3.5 w-3.5" />
                ) : (
                  <MailOpen className="h-3.5 w-3.5" />
                )}
              </button>
              {isBulk && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => runBulkAction("markUnread", undefined, targetUids)}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-muted text-xs cursor-pointer"
                  title="Marcar como no leídos"
                >
                  <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
              )}
              <button
                type="button"
                disabled={actionBusy}
                onClick={() =>
                  runBulkAction(
                    isBulk ? "flag" : activeMsg?.flagged ? "unflag" : "flag",
                    undefined,
                    targetUids
                  )
                }
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-muted text-xs cursor-pointer"
                title="Marcar / Destacar"
              >
                <Flag
                  className={cn(
                    "h-3.5 w-3.5",
                    !isBulk && activeMsg?.flagged && "fill-rose-500 text-rose-500"
                  )}
                />
              </button>
              <div className="relative">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setMoveMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg hover:bg-muted text-xs cursor-pointer"
                  title="Mover a carpeta"
                >
                  <FolderInput className="h-3.5 w-3.5" />
                  <span className="hidden 2xl:inline">Mover</span>
                  <ChevronDown className="h-3 w-3 opacity-60" />
                </button>
                {moveMenuOpen && (
                  <div className="absolute left-0 top-full mt-1 w-60 max-h-72 overflow-y-auto rounded-xl border border-border bg-popover text-popover-foreground shadow-[0_12px_36px_rgba(0,0,0,0.22)] dark:shadow-[0_16px_48px_rgba(0,0,0,0.72)] ring-1 ring-black/5 dark:ring-white/10 p-1.5 z-30">
                    {folders
                      .filter((f) => f.path !== activeImapFolder)
                      .map((f) => {
                        const FIcon = getFolderIcon(f.role);
                        return (
                          <button
                            key={f.path}
                            type="button"
                            onClick={() =>
                              runBulkAction("move", { targetFolder: f.path }, targetUids)
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg text-left text-[12px] hover:bg-muted flex items-center gap-2 cursor-pointer"
                          >
                            <FIcon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                            <span className="truncate">{f.label}</span>
                          </button>
                        );
                      })}
                    <div className="border-t border-border/60 mt-1 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMoveMenuOpen(false);
                          handleCreateFolder();
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-[12px] font-semibold text-[#0f6cbd] hover:bg-muted flex items-center gap-2 cursor-pointer"
                      >
                        <FolderPlus className="h-3.5 w-3.5" />
                        Nueva carpeta...
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => openQuickRuleForMessages(targetMsgsForRule)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#0f6cbd]/30 bg-[#0f6cbd]/10 hover:bg-[#0f6cbd]/18 text-[#0f6cbd] text-xs font-semibold cursor-pointer"
                title={isBulk ? "Crear regla grupal con los correos seleccionados" : "Crear regla para este correo"}
              >
                <Shield className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">
                  {targetUids.length > 1 ? `Regla grupal (${targetUids.length})` : "Crear regla"}
                </span>
              </button>
            </div>
          );
        })()}

        {/* Zona central + derecha: Buscador avanzado + Refrescar + Reglas y Ajustes + Cuenta */}
        <div
          className="flex-1 min-w-[160px] max-w-lg lg:mx-auto relative"
          onClick={(e) => e.stopPropagation()}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setSearchQuery(searchInput.trim());
              setAdvSearchOpen(false);
            }}
            className="relative hidden sm:block w-full"
          >
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Buscar por remitente, asunto o contenido..."
              className="w-full pl-8 pr-24 py-1.5 rounded-full border border-border bg-muted/45 text-xs focus:outline-none focus:bg-background focus:ring-2 focus:ring-[#0f6cbd]/30 transition-colors"
            />
            <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
              {(searchInput || searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("");
                    setSearchQuery("");
                    setPage(1);
                  }}
                  className="p-1 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
                  title="Limpiar búsqueda"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setAdvSearchOpen((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold cursor-pointer transition-colors",
                  advSearchOpen || activeAdvFilterCount > 0
                    ? "bg-[#0f6cbd]/15 text-[#0f6cbd]"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted"
                )}
                title="Búsqueda y filtros avanzados"
              >
                <Filter className="h-3 w-3" />
                <span className="hidden md:inline">Filtros</span>
                {activeAdvFilterCount > 0 && (
                  <span className="px-1 rounded-full bg-[#0f6cbd] text-white text-[9.5px] leading-tight tabular-nums">
                    {activeAdvFilterCount}
                  </span>
                )}
              </button>
            </div>
          </form>

          {advSearchOpen && (
            <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-2 w-[min(94vw,540px)] rounded-2xl border border-border bg-popover text-popover-foreground shadow-[0_16px_48px_rgba(0,0,0,0.28)] dark:shadow-[0_20px_56px_rgba(0,0,0,0.75)] ring-1 ring-black/5 dark:ring-white/10 p-4 z-40 space-y-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold flex items-center gap-1.5">
                  <Filter className="h-3.5 w-3.5 text-[#0f6cbd]" />
                  Búsqueda avanzada
                </p>
                <div className="flex items-center gap-0.5 bg-muted/70 p-0.5 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setSearchScope("folder");
                      setPage(1);
                    }}
                    className={cn(
                      "px-2 py-0.5 rounded-md text-[10.5px] font-semibold cursor-pointer",
                      searchScope === "folder"
                        ? "bg-background text-[#0f6cbd] shadow-xs"
                        : "text-muted-foreground"
                    )}
                  >
                    Carpeta actual
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchScope("all");
                      setPage(1);
                    }}
                    className={cn(
                      "px-2 py-0.5 rounded-md text-[10.5px] font-semibold cursor-pointer",
                      searchScope === "all"
                        ? "bg-background text-[#0f6cbd] shadow-xs"
                        : "text-muted-foreground"
                    )}
                  >
                    Todo el buzón
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                    De (remitente)
                  </label>
                  <input
                    type="text"
                    value={searchFrom}
                    onChange={(e) => setSearchFrom(e.target.value)}
                    placeholder="nombre o @dominio"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                    Para
                  </label>
                  <input
                    type="text"
                    value={searchTo}
                    onChange={(e) => setSearchTo(e.target.value)}
                    placeholder="destinatario"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                    Asunto
                  </label>
                  <input
                    type="text"
                    value={searchSubject}
                    onChange={(e) => setSearchSubject(e.target.value)}
                    placeholder="palabras clave"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-[10px] font-bold uppercase text-muted-foreground">
                    Rango de fechas
                  </label>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: "today", label: "Hoy" },
                        { id: "7d", label: "7 días" },
                        { id: "30d", label: "30 días" },
                        { id: "year", label: "Este año" },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyDatePreset(p.id)}
                        className="px-2 py-0.5 rounded-md border border-border bg-muted/40 hover:bg-muted text-[10.5px] font-medium cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={searchSince}
                    onChange={(e) => setSearchSince(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                    title="Desde"
                  />
                  <input
                    type="date"
                    value={searchBefore}
                    onChange={(e) => setSearchBefore(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                    title="Hasta"
                  />
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setFilter((f) => (f === "unread" ? "all" : "unread"));
                    setPage(1);
                  }}
                  className={cn(
                    "px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer",
                    filter === "unread"
                      ? "border-[#0f6cbd] bg-[#0f6cbd]/12 text-[#0f6cbd]"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  )}
                >
                  Solo no leídos
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFilter((f) => (f === "flagged" ? "all" : "flagged"));
                    setPage(1);
                  }}
                  className={cn(
                    "px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer",
                    filter === "flagged"
                      ? "border-rose-500 bg-rose-500/12 text-rose-500"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  )}
                >
                  Destacados
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSearchHasAttachment((v) => !v);
                    setPage(1);
                  }}
                  className={cn(
                    "px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1",
                    searchHasAttachment
                      ? "border-[#0f6cbd] bg-[#0f6cbd]/12 text-[#0f6cbd]"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Paperclip className="h-3 w-3" /> Con adjuntos
                </button>
                {[1, 5, 10].map((mb) => (
                  <button
                    key={mb}
                    type="button"
                    onClick={() => {
                      setSearchMinSizeMb((cur) => (cur === mb ? 0 : mb));
                      setPage(1);
                    }}
                    className={cn(
                      "px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer tabular-nums",
                      searchMinSizeMb === mb
                        ? "border-amber-500 bg-amber-500/12 text-amber-500"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    )}
                  >
                    &gt; {mb} MB
                  </button>
                ))}
              </div>

              <div className="pt-2 border-t border-border/70 flex items-center justify-between gap-2 flex-wrap">
                <select
                  value={sortBy}
                  onChange={(e) => {
                    setSortBy(e.target.value as any);
                    setPage(1);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs"
                >
                  <option value="date_desc">Más recientes primero</option>
                  <option value="date_asc">Más antiguos primero</option>
                  <option value="size_desc">Más pesados primero</option>
                  <option value="sender_asc">Remitente (A–Z)</option>
                </select>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      clearAllSearchFilters();
                      setAdvSearchOpen(false);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-border hover:bg-muted text-xs font-semibold cursor-pointer"
                  >
                    Limpiar filtros
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery(searchInput.trim());
                      setPage(1);
                      setAdvSearchOpen(false);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-[#0f6cbd] hover:bg-[#115ea3] text-white text-xs font-semibold cursor-pointer"
                  >
                    Buscar
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="ml-auto lg:ml-0 flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              loadFolders();
              loadMessages();
              refreshLocalSources();
            }}
            disabled={messagesLoading || foldersLoading}
            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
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
            onClick={() => setShowSettingsModal(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-xs font-semibold cursor-pointer shrink-0 transition-colors"
            title="Reglas, Bloqueo, Desvío, Grupos y Tipografía"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#0f6cbd]" />
            <span className="hidden md:inline">Reglas y Ajustes</span>
            {activeRulesCount > 0 && (
              <span className="px-1.5 py-px rounded-full bg-[#0f6cbd]/15 text-[#0f6cbd] text-[10px] font-bold tabular-nums">
                {activeRulesCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setConnectError(null);
              setServerSettingsOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-border/70 bg-muted/30 hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
            title={`Cuenta y servidor IMAP: ${accountConfig?.email || ""}`}
          >
            <Settings2 className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden xl:inline text-[11px] font-medium max-w-[165px] truncate">
              {accountConfig?.email}
            </span>
          </button>
        </div>
      </header>

      {/* Selector horizontal móvil */}
      <div className="lg:hidden shrink-0 border-b border-border bg-card/70 px-2 py-1.5 flex items-center gap-1 overflow-x-auto">
        {folders.map((f) => {
          const Icon = getFolderIcon(f.role);
          const active = activeSource.kind === "imap" && activeSource.folder === f.path;
          return (
            <button
              key={f.path}
              type="button"
              onClick={() => {
                setActiveSource({ kind: "imap", folder: f.path });
                setPage(1);
                setSelectedUid(null);
                setSelectedKey(null);
                setSelectedDetail(null);
                setCompose(null);
              }}
              className={cn(
                "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0",
                active ? "bg-[#0f6cbd]/12 text-[#0f6cbd]" : "text-muted-foreground"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {f.label}
              {f.unseen > 0 && (
                <span className="px-1.5 rounded-full bg-[#0f6cbd] text-white text-[10px]">
                  {f.unseen}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Cuerpo 3 paneles con divisores arrastrables */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Panel izquierdo: Buzón / Carpetas / Archivo local */}
        {!sidebarCollapsed && !readingExpanded && (
          <>
            <aside className="hidden lg:flex lg:flex-col lg:w-[var(--mail-sidebar-w)] shrink-0 bg-card/65 min-w-0">
              <div className="flex-1 overflow-y-auto px-2 py-2.5 space-y-3.5">
                {/* Sección 1: Buzón */}
                <div>
                  <button
                    type="button"
                    onClick={() => setMailboxSectionOpen((v) => !v)}
                    className="w-full px-2 pb-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <ChevronDown
                      className={cn(
                        "h-3 w-3 transition-transform",
                        !mailboxSectionOpen && "-rotate-90"
                      )}
                    />
                    <span>Buzón</span>
                  </button>
                  {mailboxSectionOpen && (
                    <nav className="space-y-0.5 mt-0.5">
                      {systemFolderRows.map(renderFolderRow)}
                    </nav>
                  )}
                </div>

                {/* Sección 2: Carpetas personalizadas */}
                <div className="border-t border-border/50 pt-2.5">
                  <div className="px-2 pb-1 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => setFoldersSectionOpen((v) => !v)}
                      className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground cursor-pointer min-w-0"
                    >
                      <ChevronDown
                        className={cn(
                          "h-3 w-3 transition-transform shrink-0",
                          !foldersSectionOpen && "-rotate-90"
                        )}
                      />
                      <span className="truncate">Carpetas</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCreateFolder()}
                      className="p-1 rounded-md hover:bg-muted text-muted-foreground hover:text-[#0f6cbd] cursor-pointer shrink-0"
                      title="Crear carpeta principal"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {foldersSectionOpen && (
                    <nav className="space-y-0.5 mt-0.5">
                      {customFolderRows.length === 0 ? (
                        <p className="px-2.5 py-2 text-[11px] text-muted-foreground">
                          Sin carpetas personalizadas
                        </p>
                      ) : (
                        customFolderRows.map(renderFolderRow)
                      )}
                    </nav>
                  )}
                </div>

                {/* Sección 3: Archivo local */}
                {!prefs.hideLocalArchive && (
                <div className="border-t border-border/50 pt-2.5">
                  <div className="px-2 pb-1 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => setLocalSectionOpen((v) => !v)}
                      className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground cursor-pointer min-w-0"
                    >
                      <ChevronDown
                        className={cn(
                          "h-3 w-3 transition-transform shrink-0",
                          !localSectionOpen && "-rotate-90"
                        )}
                      />
                      <span className="truncate">Archivo local</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => localDirInputRef.current?.click()}
                      className="p-1 rounded-md hover:bg-muted text-muted-foreground hover:text-[#0f6cbd] cursor-pointer shrink-0"
                      title="Importar carpeta .eml"
                    >
                      <Upload className="h-3.5 w-3.5" />
                    </button>
                    <input
                      ref={localDirInputRef}
                      type="file"
                      multiple
                      // @ts-expect-error webkitdirectory supported by Chromium/Electron
                      webkitdirectory=""
                      className="hidden"
                      onChange={(e) => {
                        handleImportEmlFolder(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </div>

                  {localSectionOpen && (
                    <div className="space-y-0.5 mt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSource({ kind: "local", source: "all" });
                          setPage(1);
                          setSelectedUid(null);
                          setSelectedKey(null);
                          setSelectedDetail(null);
                          setCompose(null);
                          setReadingExpanded(false);
                        }}
                        className={cn(
                          "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] cursor-pointer",
                          activeSource.kind === "local" && activeSource.source === "all"
                            ? "bg-[#0f6cbd]/12 text-[#0f6cbd] font-semibold"
                            : "text-foreground/80 hover:bg-muted/70"
                        )}
                        title="Correos archivados localmente fuera de Bandeja de entrada"
                      >
                        <Database className="h-3.5 w-3.5 shrink-0 text-sky-500" />
                        <span className="truncate flex-1 text-left">Archivo histórico</span>
                        <span className="text-[10px] text-muted-foreground tabular-nums">
                          {localMailCount}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setActiveSource({ kind: "local", source: "eml" });
                          setPage(1);
                          setSelectedUid(null);
                          setSelectedKey(null);
                          setSelectedDetail(null);
                          setCompose(null);
                          setReadingExpanded(false);
                        }}
                        className={cn(
                          "w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] cursor-pointer",
                          activeSource.kind === "local" && activeSource.source === "eml"
                            ? "bg-[#0f6cbd]/12 text-[#0f6cbd] font-semibold"
                            : "text-foreground/80 hover:bg-muted/70"
                        )}
                      >
                        <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                        <span className="truncate flex-1 text-left">Archivo .eml</span>
                      </button>

                      {pstFiles.map((pst) => {
                        const expanded = Boolean(pstExpanded[pst.path]);
                        const pFolders = pstFoldersMap[pst.path] || [];
                        const errMsg = pstErrorMap[pst.path];
                        return (
                          <div key={pst.path} className="pt-0.5">
                            <button
                              type="button"
                              onClick={() => toggleExpandPst(pst)}
                              className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-[12px] hover:bg-muted/70 cursor-pointer text-left"
                              title={`${pst.path} (${formatBytes(pst.size)})`}
                            >
                              <HardDrive className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                              <span className="truncate flex-1 font-medium">{pst.name}</span>
                              <ChevronDown
                                className={cn(
                                  "h-3 w-3 text-muted-foreground transition-transform shrink-0",
                                  !expanded && "-rotate-90"
                                )}
                              />
                            </button>
                            {expanded && (
                              <div className="pl-4 space-y-0.5 mt-0.5">
                                {errMsg ? (
                                  <p className="text-[10px] text-amber-500 px-2 py-1">{errMsg}</p>
                                ) : pFolders.length === 0 ? (
                                  <p className="text-[10px] text-muted-foreground px-2 py-1">
                                    Sin carpetas visibles
                                  </p>
                                ) : (
                                  pFolders.map((pf) => {
                                    const active =
                                      activeSource.kind === "pst" &&
                                      activeSource.pstPath === pst.path &&
                                      activeSource.folderPath === pf.path;
                                    return (
                                      <button
                                        key={pf.path}
                                        type="button"
                                        onClick={() => {
                                          setActiveSource({
                                            kind: "pst",
                                            pstPath: pst.path,
                                            pstName: pst.name,
                                            folderPath: pf.path,
                                            folderName: pf.name,
                                          });
                                          setPage(1);
                                          setSelectedUid(null);
                                          setSelectedKey(null);
                                          setSelectedDetail(null);
                                          setCompose(null);
                                          setReadingExpanded(false);
                                        }}
                                        className={cn(
                                          "w-full flex items-center gap-1.5 px-2 py-1 rounded text-[11.5px] cursor-pointer",
                                          active
                                            ? "bg-[#0f6cbd]/12 text-[#0f6cbd] font-semibold"
                                            : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                                        )}
                                      >
                                        <Folder className="h-3 w-3 shrink-0" />
                                        <span className="truncate flex-1 text-left">{pf.name}</span>
                                        {pf.contentCount > 0 && (
                                          <span className="text-[10px] tabular-nums opacity-75">
                                            {pf.contentCount}
                                          </span>
                                        )}
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                )}
              </div>
              {mailQuota && mailQuota.limit > 0 && (() => {
                const pct = Math.min(100, Math.round((mailQuota.usage / mailQuota.limit) * 100));
                const barClass =
                  pct >= 92
                    ? "bg-rose-500"
                    : pct >= 80
                    ? "bg-amber-500"
                    : "bg-[#0f6cbd]";
                return (
                  <button
                    type="button"
                    onClick={() => setStorageModalOpen(true)}
                    className="shrink-0 w-full text-left border-t border-border bg-card/85 hover:bg-muted/60 px-3 py-2.5 space-y-1.5 transition-colors cursor-pointer"
                    title="Haz clic para ver cómo se distribuye el espacio"
                  >
                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="font-semibold text-muted-foreground">
                        Almacenamiento
                      </span>
                      <span
                        className={cn(
                          "font-bold tabular-nums",
                          pct >= 92
                            ? "text-rose-500"
                            : pct >= 80
                            ? "text-amber-500"
                            : "text-foreground"
                        )}
                      >
                        {pct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className={cn("h-full rounded-full transition-all", barClass)}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground leading-tight">
                      <span className="tabular-nums truncate">
                        {formatBytes(mailQuota.usage)} / {formatBytes(mailQuota.limit)}
                      </span>
                      <span className="text-[#0f6cbd] font-semibold shrink-0">
                        Ver →
                      </span>
                    </div>
                  </button>
                );
              })()}
            </aside>

            {/* Divisor arrastrable Sidebar ↔ Lista */}
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={(e) => startResize("sidebar", e)}
              onDoubleClick={() => setSidebarWidth(244)}
              title="Arrastra para redimensionar · Doble clic para restablecer"
              className="hidden lg:flex w-[5px] items-center justify-center cursor-col-resize group/split shrink-0 z-10 hover:bg-[#0f6cbd]/10 transition-colors"
            >
              <div
                className={cn(
                  "h-full w-px transition-colors",
                  resizingPane === "sidebar"
                    ? "bg-[#0f6cbd]"
                    : "bg-border group-hover/split:bg-[#0f6cbd]"
                )}
              />
            </div>
          </>
        )}

        {/* Panel central: Lista de correos */}
        {!readingExpanded && (
          <>
            <section
              className={cn(
                "w-full lg:w-[var(--mail-list-w)] shrink-0 bg-background flex flex-col min-h-0 min-w-0",
                showDetailOnMobile && "hidden lg:flex"
              )}
            >
              <div className="shrink-0 border-b border-border bg-card/40">
                {/* Fila 1: Título completo + contador limpio */}
                <div className="px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {activeSource.kind === "imap" && messages.length > 0 && (
                      <button
                        type="button"
                        onClick={toggleSelectAllVisible}
                        className={cn(
                          "h-4 w-4 rounded border grid place-items-center shrink-0 transition-colors cursor-pointer",
                          allVisibleSelected || someVisibleSelected
                            ? "bg-[#0f6cbd] border-[#0f6cbd] text-white"
                            : "border-border hover:border-[#0f6cbd] bg-background"
                        )}
                        title={allVisibleSelected ? "Desmarcar todos" : "Marcar todos"}
                      >
                        {allVisibleSelected ? (
                          <Check className="h-3 w-3 stroke-[3]" />
                        ) : someVisibleSelected ? (
                          <Minus className="h-3 w-3 stroke-[3]" />
                        ) : null}
                      </button>
                    )}
                    <h2
                      className="text-[14px] font-semibold tracking-tight text-foreground truncate"
                      title={currentListTitle}
                    >
                      {currentListTitle}
                    </h2>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-muted/80 border border-border/50 text-muted-foreground text-[11px] font-semibold tabular-nums shrink-0">
                    {totalMessages.toLocaleString("es-CR")}
                  </span>
                </div>
                {/* Fila 2: Filtros + orden y densidad */}
                <div className="px-3 pb-2 flex items-center justify-between gap-2">
                  {activeSource.kind === "imap" ? (
                    <div className="flex items-center gap-0.5 bg-muted/60 p-0.5 rounded-lg shrink-0">
                      {(
                        [
                          { id: "all", label: "Todos" },
                          { id: "unread", label: "No leídos" },
                          { id: "flagged", label: "Marcados" },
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
                            "px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors",
                            filter === tab.id
                              ? "bg-background text-[#0f6cbd] font-semibold shadow-xs"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[11px] text-muted-foreground truncate">
                      {activeSource.kind === "outbox" ? "Pendientes de envío" : "Vista local"}
                    </span>
                  )}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const order: Array<"date_desc" | "date_asc" | "size_desc" | "sender_asc"> = [
                          "date_desc",
                          "date_asc",
                          "size_desc",
                          "sender_asc",
                        ];
                        setSortBy((cur) => order[(order.indexOf(cur) + 1) % order.length]);
                        setPage(1);
                      }}
                      className={cn(
                        "flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] hover:bg-muted cursor-pointer transition-colors",
                        sortBy !== "date_desc"
                          ? "text-[#0f6cbd] bg-[#0f6cbd]/10 font-medium"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                      title={`Orden: ${
                        sortBy === "date_desc"
                          ? "Más recientes"
                          : sortBy === "date_asc"
                          ? "Más antiguos"
                          : sortBy === "size_desc"
                          ? "Más pesados"
                          : "Remitente A-Z"
                      } (clic para cambiar)`}
                    >
                      <ArrowUpDown className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">
                        {sortBy === "date_desc"
                          ? "Recientes"
                          : sortBy === "date_asc"
                          ? "Antiguos"
                          : sortBy === "size_desc"
                          ? "Peso"
                          : "A-Z"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setListDensity((d) => (d === "comfortable" ? "compact" : "comfortable"))
                      }
                      className="p-1 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                      title={
                        listDensity === "comfortable"
                          ? "Cambiar a vista compacta"
                          : "Cambiar a vista cómoda"
                      }
                    >
                    {listDensity === "comfortable" ? (
                      <AlignJustify className="h-3.5 w-3.5" />
                    ) : (
                      <Rows3 className="h-3.5 w-3.5" />
                    )}
                    </button>
                  </div>
                </div>
              </div>

              {activeSource.kind === "imap" &&
                (searchQuery || activeAdvFilterCount > 0 || filter !== "all") && (
                  <div className="shrink-0 px-2.5 py-1.5 border-b border-border/70 bg-muted/25 flex items-center gap-1 flex-wrap text-[10.5px]">
                    {searchScope === "all" && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchScope("folder");
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#0f6cbd]/12 text-[#0f6cbd] font-semibold cursor-pointer"
                      >
                        Todo el buzón <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchInput("");
                          setSearchQuery("");
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted text-foreground font-medium cursor-pointer max-w-[160px] truncate"
                      >
                        &quot;{searchQuery}&quot; <X className="h-2.5 w-2.5 shrink-0" />
                      </button>
                    )}
                    {searchFrom.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchFrom("");
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted text-foreground font-medium cursor-pointer"
                      >
                        De: {searchFrom} <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                    {searchTo.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchTo("");
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted text-foreground font-medium cursor-pointer"
                      >
                        Para: {searchTo} <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                    {searchSubject.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchSubject("");
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted text-foreground font-medium cursor-pointer"
                      >
                        Asunto: {searchSubject} <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                    {(searchSince || searchBefore) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchSince("");
                          setSearchBefore("");
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted text-foreground font-medium cursor-pointer"
                      >
                        {searchSince || "..."} → {searchBefore || "..."} <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                    {searchHasAttachment && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchHasAttachment(false);
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#0f6cbd]/12 text-[#0f6cbd] font-semibold cursor-pointer"
                      >
                        Con adjuntos <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                    {searchMinSizeMb > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchMinSizeMb(0);
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-500 font-semibold cursor-pointer"
                      >
                        &gt; {searchMinSizeMb} MB <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                    {sortBy !== "date_desc" && (
                      <button
                        type="button"
                        onClick={() => {
                          setSortBy("date_desc");
                          setPage(1);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted text-foreground font-medium cursor-pointer"
                      >
                        {sortBy === "date_asc"
                          ? "Más antiguos"
                          : sortBy === "size_desc"
                          ? "Más pesados"
                          : "A–Z"}{" "}
                        <X className="h-2.5 w-2.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={clearAllSearchFilters}
                      className="ml-auto text-[#0f6cbd] hover:underline font-semibold cursor-pointer"
                    >
                      Limpiar
                    </button>
                  </div>
                )}

          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden divide-y divide-border/50">
            {activeSource.kind === "outbox" ? (
              outboxItems.length === 0 ? (
                <div className="py-14 px-6 text-center text-muted-foreground">
                  <SendHorizontal className="h-8 w-8 mx-auto mb-2 opacity-30" />
                  <p className="text-sm font-medium">Bandeja de salida vacía</p>
                  <p className="text-xs mt-1 opacity-75">
                    Los correos en envío o pendientes aparecerán aquí.
                  </p>
                </div>
              ) : (
                outboxItems.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => setSelectedOutboxId(item.id)}
                    className={cn(
                      "px-3 py-2.5 border-b border-border/50 cursor-pointer transition-colors space-y-1",
                      selectedOutboxId === item.id ? "bg-[#0f6cbd]/12" : "hover:bg-muted/50"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold truncate">Para: {item.to}</span>
                      <span
                        className={cn(
                          "text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0",
                          item.status === "sending"
                            ? "bg-sky-500/15 text-sky-500"
                            : "bg-rose-500/15 text-rose-500"
                        )}
                      >
                        {item.status === "sending" ? "Enviando..." : "Error"}
                      </span>
                    </div>
                    <p className="text-xs truncate text-foreground/85">{item.subject}</p>
                    {item.error && (
                      <p className="text-[10.5px] text-rose-500 truncate">{item.error}</p>
                    )}
                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          retryOutboxItem(item);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0f6cbd] text-white text-[10.5px] font-semibold cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" /> Reintentar
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          editOutboxItem(item);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-border bg-background hover:bg-muted text-[10.5px] font-semibold cursor-pointer"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          persistOutbox(outboxItems.filter((x) => x.id !== item.id));
                        }}
                        className="p-0.5 rounded hover:bg-rose-500/10 text-muted-foreground hover:text-rose-500 cursor-pointer ml-auto"
                        title="Descartar"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))
              )
            ) : messagesLoading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin text-[#0f6cbd]" />
                Cargando mensajes...
              </div>
            ) : sortedMessages.length === 0 ? (
              <div className="py-14 px-6 text-center text-muted-foreground">
                <MailOpen className="h-8 w-8 mx-auto mb-2 opacity-30" />
                <p className="text-sm font-medium">Sin mensajes en esta carpeta</p>
              </div>
            ) : (
              sortedMessages.map((msg) => {
                const key = `${msg.folder}:${msg.uid}`;
                const isSelected = selectedKey === key && !compose;
                const isChecked = selectedUids.has(msg.uid);
                const isPinned = pinnedSet.has(key);
                const senderLabel =
                  activeFolderObj?.role === "sent"
                    ? `Para: ${formatAddrPrimary(msg.to)}`
                    : formatAddrPrimary(msg.from);
                return (
                  <div
                    key={key}
                    onClick={() => handleOpenMessage(msg)}
                    onContextMenu={(e) => {
                      if (activeSource.kind !== "imap") return;
                      e.preventDefault();
                      e.stopPropagation();
                      setFolderContextMenu(null);
                      setMsgContextMenu({ x: e.clientX, y: e.clientY, msg });
                    }}
                    className={cn(
                      "group/row w-full text-left px-3 flex items-start gap-2.5 relative transition-colors cursor-pointer",
                      listDensity === "compact" ? "py-1.5" : "py-2.5",
                      isChecked
                        ? "bg-[#0f6cbd]/16"
                        : isSelected
                        ? "bg-[#0f6cbd]/12"
                        : isPinned
                        ? "bg-amber-500/[0.06] hover:bg-amber-500/[0.1]"
                        : "hover:bg-muted/55",
                      !msg.seen && !isSelected && !isChecked && !isPinned && "bg-[#0f6cbd]/[0.03]"
                    )}
                  >
                    {!msg.seen && (
                      <span className="absolute left-0 top-1 bottom-1 w-[3px] rounded-r bg-[#0f6cbd]" />
                    )}
                    <div
                      className={cn(
                        "relative shrink-0 flex items-center justify-center",
                        listDensity === "compact" ? "h-6 w-6 mt-0.5" : "h-7 w-7 mt-0.5"
                      )}
                      onClick={(e) => {
                        if (activeSource.kind === "imap") toggleSelectUid(msg.uid, e);
                      }}
                    >
                      <div
                        className={cn(
                          "rounded-full grid place-items-center text-[10px] font-bold transition-opacity",
                          listDensity === "compact" ? "h-6 w-6" : "h-7 w-7",
                          activeSource.kind === "imap" &&
                            (selectedUids.size > 0
                              ? "opacity-0"
                              : "group-hover/row:opacity-0"),
                          isSelected
                            ? "bg-[#0f6cbd] text-white"
                            : "bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                        )}
                      >
                        {getInitials(senderLabel.replace(/^Para:\s*/, ""))}
                      </div>
                      {activeSource.kind === "imap" && (
                        <div
                          className={cn(
                            "absolute inset-0 flex items-center justify-center transition-opacity",
                            selectedUids.size > 0 || isChecked
                              ? "opacity-100"
                              : "opacity-0 group-hover/row:opacity-100"
                          )}
                        >
                          <span
                            className={cn(
                              "h-4 w-4 rounded border grid place-items-center transition-colors",
                              isChecked
                                ? "bg-[#0f6cbd] border-[#0f6cbd] text-white"
                                : "border-border bg-background hover:border-[#0f6cbd]"
                            )}
                          >
                            {isChecked && <Check className="h-3 w-3 stroke-[3]" />}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 pr-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            "text-[12.5px] truncate",
                            !msg.seen
                              ? "font-bold text-foreground"
                              : "font-medium text-foreground/85"
                          )}
                        >
                          {senderLabel}
                        </span>
                        <span
                          className={cn(
                            "text-[10.5px] shrink-0 whitespace-nowrap tabular-nums",
                            !msg.seen
                              ? "font-semibold text-[#0f6cbd]"
                              : "text-muted-foreground"
                          )}
                        >
                          {formatListDate(msg.date)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                        <p
                          className={cn(
                            "text-[11.5px] truncate flex-1",
                            !msg.seen
                              ? "font-semibold text-[#0f6cbd]"
                              : "text-muted-foreground"
                          )}
                        >
                          {msg.subject}
                        </p>
                        {isPinned && (
                          <Pin className="h-3 w-3 fill-amber-500 text-amber-500 shrink-0" />
                        )}
                        {searchScope === "all" && activeSource.kind === "imap" && (
                          <span className="px-1.5 py-px rounded bg-muted text-muted-foreground text-[9.5px] font-medium shrink-0 max-w-[85px] truncate">
                            {folderLabelByPath.get(msg.folder) || msg.folder}
                          </span>
                        )}
                        {msg.hasAttachments && (
                          <Paperclip className="h-3 w-3 text-muted-foreground shrink-0" />
                        )}
                        {msg.flagged && (
                          <Flag className="h-3 w-3 fill-rose-500 text-rose-500 shrink-0" />
                        )}
                      </div>
                    </div>
                    {/* Acciones rápidas flotantes al pasar el cursor (sin mover ni recortar el texto) */}
                    {activeSource.kind === "imap" && (
                      <div className="hidden group-hover/row:flex items-center gap-0.5 absolute right-2 top-1/2 -translate-y-1/2 rounded-lg border border-border bg-card shadow-md px-1 py-0.5 z-10">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePinMessage(msg.folder, msg.uid);
                          }}
                          className={cn(
                            "p-1 rounded hover:bg-muted cursor-pointer",
                            isPinned ? "text-amber-500" : "text-muted-foreground hover:text-amber-500"
                          )}
                          title={isPinned ? "Desfijar mensaje" : "Fijar al inicio"}
                        >
                          <Pin className={cn("h-3 w-3", isPinned && "fill-amber-500")} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openQuickRuleForMessages([msg]);
                          }}
                          className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-[#0f6cbd] cursor-pointer"
                          title="Crear regla para este correo"
                        >
                          <Shield className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            runMessageAction(msg.uid, "delete");
                          }}
                          className="p-1 rounded hover:bg-rose-500/10 text-muted-foreground hover:text-rose-500 cursor-pointer"
                          title="Eliminar"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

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
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
            </section>

            {/* Divisor arrastrable Lista ↔ Lectura */}
            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={(e) => startResize("list", e)}
              onDoubleClick={() => setListWidth(368)}
              title="Arrastra para redimensionar · Doble clic para restablecer"
              className="hidden lg:flex w-[5px] items-center justify-center cursor-col-resize group/split shrink-0 z-10 hover:bg-[#0f6cbd]/10 transition-colors"
            >
              <div
                className={cn(
                  "h-full w-px transition-colors",
                  resizingPane === "list"
                    ? "bg-[#0f6cbd]"
                    : "bg-border group-hover/split:bg-[#0f6cbd]"
                )}
              />
            </div>
          </>
        )}

        {/* Panel derecho: Lectura / Redactor enriquecido */}
        <section
          className={cn(
            "flex-1 min-w-0 min-h-0 flex flex-col bg-muted/20",
            !showDetailOnMobile && !readingExpanded && "hidden lg:flex"
          )}
        >
          {compose ? (
            <div className="flex-1 min-h-0 flex flex-col bg-card">
              {/* Top actions */}
              <div className="shrink-0 px-4 py-2.5 border-b border-border flex items-center justify-between gap-2 flex-wrap">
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
                    onClick={() => setReadingExpanded((v) => !v)}
                    className="hidden lg:inline-flex p-1.5 rounded-lg border border-border hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                    title={readingExpanded ? "Restaurar paneles (Esc)" : "Expandir redacción"}
                  >
                    {readingExpanded ? (
                      <Minimize2 className="h-3.5 w-3.5" />
                    ) : (
                      <Maximize2 className="h-3.5 w-3.5" />
                    )}
                  </button>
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

              {/* Campos Para / CC / CCO / Asunto */}
              <div className="shrink-0 divide-y divide-border/70 px-4 relative">
                <div className="flex items-center gap-2 py-2">
                  <span className="text-xs font-semibold text-muted-foreground w-12 shrink-0">
                    Para
                  </span>
                  <input
                    type="text"
                    value={compose.to}
                    onChange={(e) => setCompose({ ...compose, to: e.target.value })}
                    placeholder="destinatario@dominio.com"
                    className="flex-1 text-sm bg-transparent focus:outline-none min-w-0"
                  />
                  {prefs.groups.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setGroupMenuTarget(groupMenuTarget === "to" ? null : "to")
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-muted hover:bg-muted/80 text-[11px] font-semibold cursor-pointer"
                    >
                      <Users className="h-3 w-3 text-[#0f6cbd]" />
                      Grupos
                    </button>
                  )}
                  {!compose.showCcBcc && (
                    <button
                      type="button"
                      onClick={() => setCompose({ ...compose, showCcBcc: true })}
                      className="text-[11px] font-semibold text-[#0f6cbd] hover:underline cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      CC/CCO
                    </button>
                  )}
                </div>

                {groupMenuTarget && (
                  <div className="absolute right-4 top-10 w-64 max-h-72 overflow-y-auto rounded-xl border border-border bg-popover text-popover-foreground shadow-[0_12px_36px_rgba(0,0,0,0.22)] dark:shadow-[0_16px_48px_rgba(0,0,0,0.72)] ring-1 ring-black/5 dark:ring-white/10 p-1.5 z-30">
                    {prefs.groups.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => insertGroupEmails(g.emails)}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-[12px] hover:bg-muted cursor-pointer"
                      >
                        <p className="font-bold truncate">{g.name}</p>
                        <p className="text-[10px] text-muted-foreground truncate">
                          {g.emails.length} destinatario(s)
                        </p>
                      </button>
                    ))}
                  </div>
                )}

                {compose.showCcBcc && (
                  <>
                    <div className="flex items-center gap-2 py-2">
                      <span className="text-xs font-semibold text-muted-foreground w-12 shrink-0">
                        CC
                      </span>
                      <input
                        type="text"
                        value={compose.cc}
                        onChange={(e) => setCompose({ ...compose, cc: e.target.value })}
                        className="flex-1 text-sm bg-transparent focus:outline-none min-w-0"
                      />
                      {prefs.groups.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setGroupMenuTarget(groupMenuTarget === "cc" ? null : "cc")
                          }
                          className="text-[11px] font-semibold text-[#0f6cbd] cursor-pointer"
                        >
                          +Grupo
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2 py-2">
                      <span className="text-xs font-semibold text-muted-foreground w-12 shrink-0">
                        CCO
                      </span>
                      <input
                        type="text"
                        value={compose.bcc}
                        onChange={(e) => setCompose({ ...compose, bcc: e.target.value })}
                        className="flex-1 text-sm bg-transparent focus:outline-none min-w-0"
                      />
                    </div>
                  </>
                )}
                <div className="flex items-center gap-2 py-2">
                  <span className="text-xs font-semibold text-muted-foreground w-12 shrink-0">
                    Asunto
                  </span>
                  <input
                    type="text"
                    value={compose.subject}
                    onChange={(e) => setCompose({ ...compose, subject: e.target.value })}
                    placeholder="Asunto del correo"
                    className="flex-1 text-sm font-medium bg-transparent focus:outline-none min-w-0"
                  />
                </div>
              </div>

              {/* Barra de formato y tipografías estilo Outlook */}
              <div className="shrink-0 px-3 py-1.5 border-b border-border bg-muted/30 flex items-center gap-1 flex-wrap">
                <select
                  defaultValue={prefs.typography.fontFamily}
                  onChange={(e) => execFmt("fontName", e.target.value)}
                  className="px-2 py-1 rounded border border-border bg-background text-[11px]"
                  title="Tipografía"
                >
                  {COMPOSER_FONTS.map((f) => (
                    <option key={f} value={f} style={{ fontFamily: f }}>
                      {f}
                    </option>
                  ))}
                </select>
                <select
                  defaultValue="3"
                  onChange={(e) => execFmt("fontSize", e.target.value)}
                  className="px-1.5 py-1 rounded border border-border bg-background text-[11px]"
                  title="Tamaño"
                >
                  <option value="1">10pt</option>
                  <option value="2">11pt</option>
                  <option value="3">12pt</option>
                  <option value="4">14pt</option>
                  <option value="5">18pt</option>
                  <option value="6">24pt</option>
                </select>
                <div className="h-4 w-px bg-border mx-0.5" />
                <button type="button" onClick={() => execFmt("bold")} className="p-1.5 rounded hover:bg-muted cursor-pointer" title="Negrita"><Bold className="h-3.5 w-3.5" /></button>
                <button type="button" onClick={() => execFmt("italic")} className="p-1.5 rounded hover:bg-muted cursor-pointer" title="Cursiva"><Italic className="h-3.5 w-3.5" /></button>
                <button type="button" onClick={() => execFmt("underline")} className="p-1.5 rounded hover:bg-muted cursor-pointer" title="Subrayado"><Underline className="h-3.5 w-3.5" /></button>
                <label className="p-1.5 rounded hover:bg-muted cursor-pointer flex items-center" title="Color de texto">
                  <span className="text-[11px] font-bold underline decoration-2 decoration-[#0f6cbd]">A</span>
                  <input type="color" className="sr-only" onChange={(e) => execFmt("foreColor", e.target.value)} />
                </label>
                <label className="p-1.5 rounded hover:bg-muted cursor-pointer flex items-center" title="Resaltar">
                  <Highlighter className="h-3.5 w-3.5 text-amber-500" />
                  <input type="color" className="sr-only" defaultValue="#fef08a" onChange={(e) => execFmt("hiliteColor", e.target.value)} />
                </label>
                <div className="h-4 w-px bg-border mx-0.5" />
                <button type="button" onClick={() => execFmt("insertUnorderedList")} className="p-1.5 rounded hover:bg-muted cursor-pointer" title="Viñetas"><List className="h-3.5 w-3.5" /></button>
                <button type="button" onClick={() => execFmt("insertOrderedList")} className="p-1.5 rounded hover:bg-muted cursor-pointer" title="Lista numerada"><ListOrdered className="h-3.5 w-3.5" /></button>
                <button type="button" onClick={() => execFmt("justifyLeft")} className="p-1.5 rounded hover:bg-muted cursor-pointer" title="Alinear izquierda"><AlignLeft className="h-3.5 w-3.5" /></button>
                <button type="button" onClick={() => execFmt("justifyCenter")} className="p-1.5 rounded hover:bg-muted cursor-pointer" title="Centrar"><AlignCenter className="h-3.5 w-3.5" /></button>
                <button type="button" onClick={() => execFmt("justifyRight")} className="p-1.5 rounded hover:bg-muted cursor-pointer" title="Alinear derecha"><AlignRight className="h-3.5 w-3.5" /></button>
                <button
                  type="button"
                  onClick={() => {
                    const url = prompt("Enlace (https://...):");
                    if (url) execFmt("createLink", url);
                  }}
                  className="p-1.5 rounded hover:bg-muted cursor-pointer"
                  title="Insertar enlace"
                >
                  <Link2 className="h-3.5 w-3.5" />
                </button>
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

              <div
                ref={editorRef}
                contentEditable
                suppressContentEditableWarning
                className="flex-1 min-h-[260px] p-4 overflow-y-auto bg-white text-slate-900 focus:outline-none"
                style={{
                  fontFamily: prefs.typography.fontFamily,
                  fontSize: prefs.typography.fontSize,
                  color: prefs.typography.textColor,
                }}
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
                Haz clic en cualquier correo de la lista o explora tus archivos locales a la izquierda.
              </p>
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col bg-card">
              <div className="shrink-0 px-4 sm:px-6 pt-4 pb-3 border-b border-border space-y-3">
                <div className="flex items-start gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedUid(null);
                      setSelectedKey(null);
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

                  <div className="flex items-center gap-1 shrink-0 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setReadingExpanded((v) => !v)}
                      className="hidden lg:inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-border hover:bg-muted text-muted-foreground hover:text-foreground text-xs font-semibold cursor-pointer"
                      title={readingExpanded ? "Restaurar paneles (Esc)" : "Expandir lectura"}
                    >
                      {readingExpanded ? (
                        <Minimize2 className="h-3.5 w-3.5" />
                      ) : (
                        <Maximize2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {activeSource.kind === "imap" && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            togglePinMessage(selectedDetail.folder, selectedDetail.uid)
                          }
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer",
                            pinnedSet.has(`${selectedDetail.folder}:${selectedDetail.uid}`)
                              ? "border-amber-500/40 bg-amber-500/12 text-amber-500"
                              : "border-border hover:bg-muted text-muted-foreground hover:text-foreground"
                          )}
                          title={
                            pinnedSet.has(`${selectedDetail.folder}:${selectedDetail.uid}`)
                              ? "Desfijar mensaje"
                              : "Fijar al inicio de la bandeja"
                          }
                        >
                          <Pin
                            className={cn(
                              "h-3.5 w-3.5",
                              pinnedSet.has(`${selectedDetail.folder}:${selectedDetail.uid}`) &&
                                "fill-amber-500"
                            )}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => openQuickRuleForMessages([selectedDetail])}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#0f6cbd]/30 bg-[#0f6cbd]/10 hover:bg-[#0f6cbd]/18 text-[#0f6cbd] text-xs font-semibold cursor-pointer"
                          title="Crear regla para este correo"
                        >
                          <Shield className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">Regla</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => openComposeFromDetail("reply")}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border hover:bg-muted text-xs font-semibold cursor-pointer"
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

                {selectedDetail.attachments.length > 0 && (() => {
                  const visibleAtts = selectedDetail.attachments.filter((a) => !a.isInline);
                  if (visibleAtts.length === 0) return null;
                  const maxCollapsed = 4;
                  const shown = attachmentsExpanded
                    ? visibleAtts
                    : visibleAtts.slice(0, maxCollapsed);
                  const hiddenCount = visibleAtts.length - maxCollapsed;
                  return (
                    <div
                      className={cn(
                        "flex items-center gap-1.5 flex-wrap pt-1",
                        attachmentsExpanded && "max-h-36 overflow-y-auto pr-1"
                      )}
                    >
                      {shown.map((att) => {
                        const dlUrl = `/api/mail/messages/${selectedDetail.uid}/attachment?folder=${encodeURIComponent(
                          selectedDetail.folder
                        )}&index=${att.index}`;
                        return (
                          <div
                            key={`${att.index}-${att.filename}`}
                            className="inline-flex items-center rounded-lg border border-border bg-muted/40 hover:bg-muted overflow-hidden text-xs transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewAttachment({
                                  att,
                                  folder: selectedDetail.folder,
                                  uid: selectedDetail.uid,
                                })
                              }
                              className="inline-flex items-center gap-1.5 px-2 py-1 cursor-pointer text-left"
                              title="Vista previa del adjunto"
                            >
                              <Paperclip className="h-3 w-3 text-[#0f6cbd] shrink-0" />
                              <span className="max-w-[160px] truncate font-medium">
                                {att.filename}
                              </span>
                              <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
                                {formatBytes(att.size)}
                              </span>
                            </button>
                            <a
                              href={dlUrl}
                              className="px-1.5 py-1 border-l border-border/70 text-muted-foreground hover:text-[#0f6cbd] hover:bg-background/70"
                              title={`Descargar ${att.filename}`}
                            >
                              <Download className="h-3 w-3" />
                            </a>
                          </div>
                        );
                      })}
                      {hiddenCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setAttachmentsExpanded((v) => !v)}
                          className="px-2.5 py-1 rounded-lg border border-[#0f6cbd]/30 bg-[#0f6cbd]/10 hover:bg-[#0f6cbd]/18 text-[#0f6cbd] text-[11px] font-semibold cursor-pointer"
                        >
                          {attachmentsExpanded ? "Ver menos" : `+${hiddenCount} más`}
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="flex-1 min-h-0 bg-white">
                <iframe
                  title={selectedDetail.subject}
                  sandbox="allow-popups allow-popups-to-escape-sandbox"
                  srcDoc={buildIframeSrcDoc(selectedDetail.html, selectedDetail.text)}
                  className={cn(
                    "w-full h-full border-0 bg-white",
                    resizingPane && "pointer-events-none"
                  )}
                />
              </div>
            </div>
          )}
        </section>
      </div>

      <MailSettingsModal
        open={showSettingsModal}
        onClose={() => setShowSettingsModal(false)}
        preferences={prefs}
        folders={folders}
        onSave={savePreferences}
        onRunRulesNow={runRulesNow}
      />

      <QuickRuleModal
        open={Boolean(quickRuleSeeds)}
        onClose={() => setQuickRuleSeeds(null)}
        seedEmails={quickRuleSeeds || []}
        folders={folders}
        onCreateFolder={createFolderApi}
        onSaveRules={handleSaveQuickRules}
      />

      <MailStorageModal
        open={storageModalOpen}
        onClose={() => setStorageModalOpen(false)}
        onOpenFolder={(folderPath) => {
          setActiveSource({ kind: "imap", folder: folderPath });
          setSearchScope("folder");
          setPage(1);
          setSelectedUid(null);
          setSelectedKey(null);
          setSelectedDetail(null);
          setCompose(null);
        }}
        onEmptyFolder={async (folderPath, folderLabel, messageCount) => {
          const folderObj = folders.find((f) => f.path === folderPath) || {
            path: folderPath,
            name: folderLabel,
            label: folderLabel,
            role: "custom" as const,
            order: 20,
            messages: messageCount,
            unseen: 0,
          };
          await runFolderAction(folderObj, "emptyFolder", true);
        }}
        onOpenMessage={async (folderPath, uid) => {
          setActiveSource({ kind: "imap", folder: folderPath });
          setSearchScope("folder");
          setPage(1);
          setCompose(null);
          setAttachmentsExpanded(false);
          setSelectedKey(`${folderPath}:${uid}`);
          setSelectedUid(uid);
          setDetailLoading(true);
          try {
            const qs = new URLSearchParams({ folder: folderPath, markRead: "true" });
            const res = await fetch(`/api/mail/messages/${uid}?${qs.toString()}`, {
              cache: "no-store",
            });
            const data = await res.json();
            if (res.ok && data?.message) setSelectedDetail(data.message);
          } catch {}
          finally {
            setDetailLoading(false);
          }
        }}
        onDeleteMessage={async (folderPath, uid) => {
          const res = await fetch(`/api/mail/messages/${uid}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ folder: folderPath, action: "delete" }),
          });
          if (!res.ok) {
            const d = await res.json().catch(() => ({}));
            toast.error(d?.error || "No se pudo eliminar el correo.");
            return;
          }
          toast.success("Correo eliminado.");
          loadFolders();
          if (activeSource.kind === "imap") loadMessages();
        }}
      />

      {/* Modal de Vista Previa de Adjuntos */}
      {previewAttachment && (() => {
        const { att, folder, uid } = previewAttachment;
        const baseUrl = `/api/mail/messages/${uid}/attachment?folder=${encodeURIComponent(
          folder
        )}&index=${att.index}`;
        const inlineUrl = `${baseUrl}&inline=1`;
        const mime = String(att.contentType || "").toLowerCase();
        const fname = String(att.filename || "").toLowerCase();
        const isImg =
          mime.startsWith("image/") ||
          /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(fname);
        const isPdf = mime === "application/pdf" || /\.pdf$/i.test(fname);
        const isAudio = mime.startsWith("audio/");
        const isVideo = mime.startsWith("video/");
        const isText =
          mime.startsWith("text/") ||
          mime === "application/json" ||
          mime === "application/xml" ||
          /\.(txt|csv|log|json|xml|md|ini|cfg|yaml|yml)$/i.test(fname);

        return (
          <div
            className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
            onClick={() => setPreviewAttachment(null)}
          >
            <div
              className="w-full max-w-5xl max-h-[92vh] rounded-2xl border border-border bg-card text-foreground shadow-2xl flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="shrink-0 px-4 py-3 border-b border-border bg-muted/30 flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-center gap-2.5">
                  <div className="h-8 w-8 rounded-lg bg-[#0f6cbd]/12 text-[#0f6cbd] grid place-items-center shrink-0">
                    <Paperclip className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold truncate">{att.filename}</p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {formatBytes(att.size)} · {att.contentType}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {(isImg || isPdf || isText || isAudio || isVideo) && (
                    <a
                      href={inlineUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-xs font-semibold"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Abrir</span>
                    </a>
                  )}
                  <a
                    href={baseUrl}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0f6cbd] hover:bg-[#115ea3] text-white text-xs font-semibold"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Descargar</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setPreviewAttachment(null)}
                    className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground cursor-pointer"
                    title="Cerrar (Esc)"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-[260px] overflow-auto bg-muted/20 flex items-center justify-center p-3 sm:p-4">
                {isImg ? (
                  <img
                    src={inlineUrl}
                    alt={att.filename}
                    onClick={() => setPreviewImageZoom((z) => !z)}
                    className={cn(
                      "rounded-lg shadow-md cursor-zoom-in transition-transform bg-white",
                      previewImageZoom
                        ? "max-w-none max-h-none cursor-zoom-out"
                        : "max-w-full max-h-[75vh] object-contain"
                    )}
                  />
                ) : isPdf ? (
                  <iframe
                    src={inlineUrl}
                    title={att.filename}
                    className="w-full h-[78vh] rounded-lg border border-border bg-white"
                  />
                ) : isText ? (
                  <div className="w-full h-[72vh] rounded-lg border border-border bg-background overflow-auto p-4">
                    {previewTextLoading ? (
                      <div className="h-full flex items-center justify-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="h-4 w-4 animate-spin text-[#0f6cbd]" />
                        Cargando vista previa...
                      </div>
                    ) : (
                      <pre className="text-xs font-mono whitespace-pre-wrap break-words text-foreground">
                        {previewTextContent}
                      </pre>
                    )}
                  </div>
                ) : isAudio ? (
                  <div className="w-full max-w-md p-6 rounded-xl border border-border bg-card space-y-3 text-center">
                    <p className="text-xs font-semibold truncate">{att.filename}</p>
                    <audio controls src={inlineUrl} className="w-full" />
                  </div>
                ) : isVideo ? (
                  <video
                    controls
                    src={inlineUrl}
                    className="max-w-full max-h-[76vh] rounded-lg bg-black"
                  />
                ) : (
                  <div className="p-8 rounded-2xl border border-border bg-card text-center max-w-sm space-y-3">
                    <div className="h-12 w-12 rounded-xl bg-muted mx-auto grid place-items-center text-muted-foreground">
                      <Paperclip className="h-6 w-6" />
                    </div>
                    <div>
                      <p className="text-sm font-bold break-all">{att.filename}</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {formatBytes(att.size)} · Vista previa no disponible para este formato.
                      </p>
                    </div>
                    <a
                      href={baseUrl}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0f6cbd] hover:bg-[#115ea3] text-white text-xs font-semibold"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Descargar archivo
                    </a>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Menú contextual de correo (clic derecho) */}
      {msgContextMenu && (
        <div
          className="fixed z-[90] w-60 rounded-xl border border-border bg-popover text-popover-foreground shadow-[0_12px_36px_rgba(0,0,0,0.22)] dark:shadow-[0_16px_48px_rgba(0,0,0,0.72)] ring-1 ring-black/5 dark:ring-white/10 p-1.5 text-[12px]"
          style={{
            left: Math.max(8, Math.min(msgContextMenu.x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 252)),
            top: Math.max(8, Math.min(msgContextMenu.y, (typeof window !== "undefined" ? window.innerHeight : 800) - 310)),
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const m = msgContextMenu.msg;
              setMsgContextMenu(null);
              handleOpenMessage(m);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted flex items-center gap-2 text-[12px] cursor-pointer"
          >
            <MailOpen className="h-3.5 w-3.5 text-[#0f6cbd]" /> Abrir correo
          </button>
          <button
            type="button"
            onClick={() => {
              const m = msgContextMenu.msg;
              setMsgContextMenu(null);
              runMessageAction(m.uid, m.seen ? "markUnread" : "markRead");
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted flex items-center gap-2 text-[12px] cursor-pointer"
          >
            <Mail className="h-3.5 w-3.5 text-muted-foreground" />
            {msgContextMenu.msg.seen ? "Marcar como no leído" : "Marcar como leído"}
          </button>
          <button
            type="button"
            onClick={() => {
              const m = msgContextMenu.msg;
              setMsgContextMenu(null);
              togglePinMessage(m.folder, m.uid);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted flex items-center gap-2 text-[12px] cursor-pointer"
          >
            <Pin className="h-3.5 w-3.5 text-amber-500" />
            {pinnedSet.has(`${msgContextMenu.msg.folder}:${msgContextMenu.msg.uid}`)
              ? "Desfijar mensaje"
              : "Fijar al inicio"}
          </button>
          <button
            type="button"
            onClick={() => {
              const m = msgContextMenu.msg;
              setMsgContextMenu(null);
              runMessageAction(m.uid, m.flagged ? "unflag" : "flag");
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted flex items-center gap-2 text-[12px] cursor-pointer"
          >
            <Flag className="h-3.5 w-3.5 text-rose-500" />
            {msgContextMenu.msg.flagged ? "Quitar marca" : "Marcar / Destacar"}
          </button>
          <div className="my-1 border-t border-border/60" />
          <button
            type="button"
            onClick={() => {
              const m = msgContextMenu.msg;
              setMsgContextMenu(null);
              openQuickRuleForMessages([m]);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted flex items-center gap-2 text-[12px] font-semibold text-[#0f6cbd] cursor-pointer"
          >
            <Shield className="h-3.5 w-3.5" /> Crear regla para este correo
          </button>
          <button
            type="button"
            onClick={() => {
              const m = msgContextMenu.msg;
              setMsgContextMenu(null);
              const addr = m.from[0]?.address?.toLowerCase();
              if (!addr) return;
              savePreferences({
                ...prefs,
                blockedSenders: Array.from(new Set([...prefs.blockedSenders, addr])),
              })
                .then(() => runMessageAction(m.uid, "move", { targetRole: "junk" }))
                .catch(() => {});
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-rose-500/10 text-rose-500 flex items-center gap-2 text-[12px] cursor-pointer"
          >
            <Ban className="h-3.5 w-3.5" /> Bloquear remitente
          </button>
          <button
            type="button"
            onClick={() => {
              const m = msgContextMenu.msg;
              setMsgContextMenu(null);
              runMessageAction(m.uid, "move", { targetRole: "junk" });
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted flex items-center gap-2 text-[12px] cursor-pointer"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-amber-500" /> Mover a No deseado
          </button>
          <div className="my-1 border-t border-border/60" />
          <button
            type="button"
            onClick={() => {
              const m = msgContextMenu.msg;
              setMsgContextMenu(null);
              runMessageAction(m.uid, "delete");
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-rose-500/10 text-rose-500 flex items-center gap-2 text-[12px] cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" /> Eliminar
          </button>
        </div>
      )}

      {/* Menú contextual de carpeta / buzón (clic derecho o ⋮) */}
      {folderContextMenu && (
        <div
          className="fixed z-[90] w-60 rounded-xl border border-border bg-popover text-popover-foreground shadow-[0_12px_36px_rgba(0,0,0,0.22)] dark:shadow-[0_16px_48px_rgba(0,0,0,0.72)] ring-1 ring-black/5 dark:ring-white/10 p-1.5 text-[12px]"
          style={{
            left: Math.max(8, Math.min(folderContextMenu.x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 252)),
            top: Math.max(8, Math.min(folderContextMenu.y, (typeof window !== "undefined" ? window.innerHeight : 800) - 290)),
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-2.5 pt-1 pb-1.5 mb-1 border-b border-border/60 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
            {folderContextMenu.folder.label}
          </div>
          <button
            type="button"
            onClick={() => {
              const f = folderContextMenu.folder;
              setFolderContextMenu(null);
              runFolderAction(f, "markAllRead");
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted flex items-center gap-2 text-[12px] font-semibold text-foreground cursor-pointer"
          >
            <MailOpen className="h-3.5 w-3.5 text-[#0f6cbd]" /> Marcar todos como leídos
          </button>
          <button
            type="button"
            onClick={() => {
              const f = folderContextMenu.folder;
              setFolderContextMenu(null);
              runFolderAction(f, "markAllUnread");
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted flex items-center gap-2 text-[12px] cursor-pointer"
          >
            <Mail className="h-3.5 w-3.5 text-muted-foreground" /> Marcar recientes no leídos
          </button>
          <button
            type="button"
            onClick={() => {
              const f = folderContextMenu.folder;
              setFolderContextMenu(null);
              setActiveSource({ kind: "imap", folder: f.path });
              loadFolders();
              loadMessages();
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted flex items-center gap-2 text-[12px] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5 text-muted-foreground" /> Actualizar buzón
          </button>
          <div className="my-1 border-t border-border/60" />
          <button
            type="button"
            onClick={() => {
              const f = folderContextMenu.folder;
              setFolderContextMenu(null);
              handleCreateFolder(f.path);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted flex items-center gap-2 text-[12px] font-semibold text-[#0f6cbd] cursor-pointer"
          >
            <FolderPlus className="h-3.5 w-3.5" /> Nueva subcarpeta
          </button>
          {folderContextMenu.folder.role === "trash" ||
          folderContextMenu.folder.role === "junk" ? (
            <button
              type="button"
              onClick={() => {
                const f = folderContextMenu.folder;
                setFolderContextMenu(null);
                runFolderAction(f, "emptyFolder", true);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-rose-500/10 text-rose-500 flex items-center gap-2 text-[12px] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" /> Vaciar carpeta
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  const f = folderContextMenu.folder;
                  setFolderContextMenu(null);
                  runFolderAction(f, "emptyFolder", false);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted text-foreground flex items-center gap-2 text-[12px] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                Vaciar carpeta (a Papelera)
              </button>
              <button
                type="button"
                onClick={() => {
                  const f = folderContextMenu.folder;
                  setFolderContextMenu(null);
                  runFolderAction(f, "emptyFolder", true);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-rose-500/10 text-rose-500 flex items-center gap-2 text-[12px] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span className="truncate">
                  Vaciar y liberar espacio
                  {folderContextMenu.folder.messages > 0
                    ? ` (${folderContextMenu.folder.messages.toLocaleString("es-CR")})`
                    : ""}
                </span>
              </button>
            </>
          )}
          {folderContextMenu.folder.role === "custom" && (
            <>
              <button
                type="button"
                onClick={() => {
                  const f = folderContextMenu.folder;
                  setFolderContextMenu(null);
                  handleRenameFolder(f);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-muted flex items-center gap-2 text-[12px] cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5 text-muted-foreground" /> Renombrar carpeta
              </button>
              <button
                type="button"
                onClick={() => {
                  const f = folderContextMenu.folder;
                  setFolderContextMenu(null);
                  handleDeleteFolder(f);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-rose-500/10 text-rose-500 flex items-center gap-2 text-[12px] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" /> Eliminar carpeta
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
