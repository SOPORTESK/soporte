"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  ArrowLeft, MoreVertical, Phone, Send, Paperclip, Bot,
  Mail, Building2, User, Users, UserPlus, StickyNote, Zap, CheckCircle2,
  XCircle, Image as ImageIcon, FileText, Music, Video,
  Download, X, ChevronDown, ChevronUp, History, HandMetal, Star, Tag, AlertTriangle,
  Mic, Play, Pause, Square, Smile, Trash2, UserCheck,
  Info, Copy, Forward, Pin, Edit, Clock, RotateCcw, Search, Globe, Loader2,
  FileArchive, FileCode, FileSpreadsheet, Eye, ShieldCheck, Cpu, Plus, Ticket, Briefcase, Ban, Sparkles, Bookmark, Check
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { subscribeCasesRealtime, emitCaseBroadcastClient, isTabVisible } from "@/lib/cases-realtime-bus";
import { subscribeOracleRealtime, emitOracleTyping } from "@/lib/oracle-realtime-client";
import { toCachedMediaUrl } from "@/lib/media-proxy";
import { logActivity } from "@/lib/activity-client";
import { Avatar, Badge } from "@/components/ui/avatar";
import { Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn, formatTime, formatFullTime, asText, clienteInfo, isInvalidVendorStr } from "@/lib/utils";
import { toast } from "sonner";
import { safeReadJson, tryReadJson } from "@/lib/safe-json";
import { CaseHistoryDrawer } from "./case-history-drawer";
import { TemplateManager } from "./template-manager";
import { MediaViewer } from "./media-viewer";
import { HikvisionInspectorModal } from "./hikvision-inspector-modal";
import { InventoryBrandModelSelector } from "./inventory-brand-model-selector";
import { LinkPreviewCard, extractFirstUrl, FormattedTextWithLinks } from "./link-preview-card";
import type { SekCase, SekHistEntry, ChannelKind } from "@/lib/types";
import { compressImageIfApplicable } from "@/lib/compress-media";

type UnifiedMessage = {
  id: string;
  source: "user" | "assistant" | "tecnico" | "nota";
  content: string;
  time: string;
  authorName?: string;
  status?: "pending" | "sent" | "error";
  read_at?: string;
  played_at?: string;
  mediaUrl?: string;
  mediaType?: string;
  fileName?: string;
  reactions?: any[];
  deleted?: boolean;
  deleted_for_me?: string[];
  originalIndex?: number;
  historyType?: "histcliente" | "histtecnico";
  sourceCaseId?: string | number;
  messageId?: string;
  fromMe?: boolean;
  replyTo?: { content: string; author: string; messageId?: string; fromMe?: boolean } | null;
  transcription?: string;
  edited?: boolean;
  pinned?: boolean;
  starred?: boolean;
  // Índice secuencial para desempatar mensajes con el mismo time
  seq?: number;
};

function unifyMessages(c: SekCase): UnifiedMessage[] {
  const out: UnifiedMessage[] = [];
  const fromCliente = Array.isArray(c.histcliente) ? c.histcliente : [];
  const fromTecnico = Array.isArray(c.histtecnico) ? c.histtecnico : [];
  // Para casos agrupados, usar el targetCaseId real en vez del group key (tel:xxx)
  const realCaseId = (c as any)._group?.targetCaseId ?? c.id;

  const toTime = (e: any) => e.time || c.created_at || new Date(0).toISOString();
  /* seq REAL de la BD. sek_append_hist lo asigna como max(seq)+1 sobre ambos
     historiales, así que es un contador global del caso y sirve para ordenar.
     Antes aquí se ignoraba y se reemplazaba por un contador posicional
     (0,1,2... recorriendo primero histcliente y luego histtecnico), lo que
     hacía que el chat pintara TODOS los mensajes del cliente y después TODOS
     los del técnico, rompiendo la cronología. */
  const dbSeq = (e: any) => (typeof e?.seq === "number" && isFinite(e.seq) ? e.seq : undefined);

  fromCliente.forEach((e, i) => {
    const role = String(e.role || "user");
    const isAgente = role === "assistant" || role === "tecnico" || role === "nota" || role === "ia";
    out.push({
      id: `c-${i}`,
      source: role === "assistant" || role === "ia" ? "assistant" : role === "nota" ? "nota" : role === "tecnico" ? "tecnico" : "user",
      content: asText(e.content),
      time: toTime(e),
      authorName: isAgente ? (asText(e.author) || "Soporte Sekunet") : undefined,
      status: (e as any).queued ? "pending" : "sent",
      read_at: e.read_at as string | undefined,
      played_at: (e as any).played_at as string | undefined,
      mediaUrl: e.mediaUrl as string | undefined,
      mediaType: e.mediaType as string | undefined,
      fileName: e.fileName as string | undefined,
      reactions: (e as any).reactions,
      deleted: (e as any).deleted,
      deleted_for_me: (e as any).deleted_for_me,
      originalIndex: (e as any)._sourceIndex ?? i,
      historyType: "histcliente",
      sourceCaseId: (e as any)._sourceCaseId ?? realCaseId,
      messageId: (e as any).messageId,
      fromMe: (e as any).fromMe ?? isAgente,
      replyTo: (e as any).replyTo ?? null,
      transcription: (e as any).transcription,
      edited: (e as any).edited,
      pinned: (e as any).pinned,
      starred: (e as any).starred,
      seq: dbSeq(e),
    });
  });

  fromTecnico.forEach((e, i) => {
    const isNota = e.role === "nota";
    out.push({
      id: `t-${i}`,
      source: isNota ? "nota" : "tecnico",
      content: asText(e.content),
      time: toTime(e),
      authorName: asText(e.author) || undefined,
      status: (e as any).queued ? "pending" : "sent",
      read_at: e.read_at as string | undefined,
      played_at: (e as any).played_at as string | undefined,
      mediaUrl: e.mediaUrl as string | undefined,
      mediaType: e.mediaType as string | undefined,
      fileName: e.fileName as string | undefined,
      reactions: (e as any).reactions,
      deleted: (e as any).deleted,
      deleted_for_me: (e as any).deleted_for_me,
      originalIndex: (e as any)._sourceIndex ?? i,
      historyType: "histtecnico",
      sourceCaseId: (e as any)._sourceCaseId ?? realCaseId,
      messageId: (e as any).messageId,
      fromMe: (e as any).fromMe ?? isNota,
      replyTo: (e as any).replyTo ?? null,
      transcription: (e as any).transcription,
      edited: (e as any).edited,
      pinned: (e as any).pinned,
      starred: (e as any).starred,
      seq: dbSeq(e),
    });
  });

  return out
    .filter((m) => {
      const isEmpty = (!m.content || m.content.trim().length === 0) && !m.mediaUrl;
      const isDeleted = m.deleted || m.deleted_for_me;
      return !isEmpty && !isDeleted;
    })
    .sort((a, b) => {
      /* El eje principal es el TIEMPO: es lo único comparable entre mensajes
         de distintos casos (el seq se reinicia en cada caso, así que usarlo
         como eje principal mezclaba fechas de días distintos).
         El seq de la BD se usa solo para desempatar mensajes del mismo caso
         casi simultáneos, donde el reloj de WhatsApp y el del agente pueden
         diferir unos segundos y el orden por time quedaría invertido. */
      const ta = new Date(a.time).getTime();
      const tb = new Date(b.time).getTime();
      const va = isNaN(ta) ? Number.MAX_SAFE_INTEGER : ta;
      const vb = isNaN(tb) ? Number.MAX_SAFE_INTEGER : tb;
      const sa = a.seq;
      const sb = b.seq;
      const mismoCaso = String(a.sourceCaseId ?? "") === String(b.sourceCaseId ?? "");

      if (mismoCaso && sa !== undefined && sb !== undefined && Math.abs(va - vb) < 120000) {
        return sa - sb;
      }
      if (va !== vb) return va - vb;
      if (sa !== undefined && sb !== undefined) return sa - sb;
      return 0;
    });
}

function debugLogMessages(msgs: UnifiedMessage[], caseId: string | number) {
  console.group(`[unifyMessages] caso ${caseId} — ${msgs.length} mensajes`);
  msgs.forEach((m, i) => {
    console.log(
      `[${i}] seq=${m.seq} time=${m.time} source=${m.source} author=${m.authorName || "cliente"} content="${(m.content || "").slice(0, 60)}"`
    );
  });
  console.groupEnd();
}

let cachedGlobalPlantillas: any[] | null = null;
let cachedPersonalPlantillasMap: Record<string, any[]> = {};
let cachedAgentsList: any[] | null = null;
let cachedAgentUser: { email: string; name: string; role: string } | null = null;
let cachedModoNoAtendido: boolean | null = null;
interface AgentRatingConfig {
  enabled: boolean;
  allow_skip: boolean;
  require_comment: boolean;
}
let cachedAgentRatingConfig: AgentRatingConfig | null = null;
const CASE_CACHE_TTL_MS = 15 * 60_000;
const caseHistoryCache = new Map<string, { sekCase: SekCase; timestamp: number }>();
const inflightHistoryRequests = new Map<string, Promise<SekCase | null>>();
const autoExtractedCases = new Set<string>();

const toEpochMs = (v: unknown): number => {
  if (!v) return 0;
  const t = new Date(String(v)).getTime();
  return isNaN(t) ? 0 : t;
};

const openIdsSignature = (list?: Array<string | number>): string =>
  Array.isArray(list) ? list.map(String).sort().join(",") : "";

function appendHistEntryUnique(arr: unknown, entry: any, sourceCaseId: string | number): any[] {
  const prevArr = Array.isArray(arr) ? arr : [];
  if (!entry || typeof entry !== "object") return prevArr;
  const taggedEntry = entry._sourceCaseId !== undefined ? entry : { ...entry, _sourceCaseId: sourceCaseId };
  const exists = prevArr.some((m: any) => {
    if (!m) return false;
    if (entry.messageId && m.messageId === entry.messageId) return true;
    if (
      String(m.content || "") === String(entry.content || "") &&
      String(m.role || "") === String(entry.role || "") &&
      String(m.mediaUrl || "") === String(entry.mediaUrl || "")
    ) {
      const ta = new Date(m.time || 0).getTime();
      const tb = new Date(entry.time || 0).getTime();
      if (!isNaN(ta) && !isNaN(tb) && Math.abs(ta - tb) < 20000) return true;
    }
    return false;
  });
  return exists ? prevArr : [...prevArr, taggedEntry];
}

function hasExistingAgentRating(cliente: unknown): boolean {
  if (!cliente) return false;
  let obj: any = cliente;
  if (typeof cliente === "string") {
    try {
      obj = JSON.parse(cliente);
    } catch {
      return false;
    }
  }
  if (!obj || typeof obj !== "object") return false;
  const rating = Number(obj.calificacion_agente);
  return (!isNaN(rating) && rating > 0) || Boolean(obj.fecha_calificacion);
}

function mergeClienteForGroup(baseCliente: unknown, targetCliente: unknown): any {
  const parseObj = (val: unknown): Record<string, any> | null => {
    if (!val) return null;
    if (typeof val === "object") return val as Record<string, any>;
    if (typeof val === "string") {
      try {
        const parsed = JSON.parse(val);
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch {
        return null;
      }
    }
    return null;
  };
  const baseObj = parseObj(baseCliente);
  const targetObj = parseObj(targetCliente);
  if (!baseObj && !targetObj) return baseCliente ?? targetCliente;
  if (!targetObj) return baseObj;
  if (!baseObj) return targetObj;
  return {
    ...baseObj,
    ...targetObj,
    nombre: targetObj.nombre || baseObj.nombre,
    correo: targetObj.correo || baseObj.correo,
    cuenta: targetObj.cuenta || baseObj.cuenta,
    cedula: targetObj.cedula || baseObj.cedula,
    telefono: targetObj.telefono || baseObj.telefono,
    telefono_real: targetObj.telefono_real || baseObj.telefono_real,
  };
}

function isCaseCacheFresh(
  cached: { sekCase: SekCase; timestamp: number } | undefined,
  baseCase: SekCase
): cached is { sekCase: SekCase; timestamp: number } {
  if (!cached) return false;
  if (Date.now() - cached.timestamp >= CASE_CACHE_TTL_MS) return false;
  if (
    baseCase.estado &&
    cached.sekCase.estado &&
    String(cached.sekCase.estado).toLowerCase() !== String(baseCase.estado).toLowerCase()
  ) {
    return false;
  }
  if (hasExistingAgentRating(baseCase.cliente) && !hasExistingAgentRating(cached.sekCase.cliente)) {
    return false;
  }
  if (toEpochMs(cached.sekCase.last_message_at) < toEpochMs(baseCase.last_message_at)) return false;
  if (toEpochMs((cached.sekCase as any).updated_at) < toEpochMs((baseCase as any).updated_at)) return false;
  if (
    baseCase._group?.openCaseIds &&
    openIdsSignature(cached.sekCase._group?.openCaseIds) !== openIdsSignature(baseCase._group.openCaseIds)
  ) {
    return false;
  }
  return true;
}

export function invalidateCaseHistoryCache(caseId?: string): void {
  if (!caseId) {
    caseHistoryCache.clear();
    return;
  }
  const cidStr = String(caseId);
  caseHistoryCache.delete(cidStr);
  for (const [k, entry] of Array.from(caseHistoryCache.entries())) {
    const c = entry.sekCase;
    if (
      String(c.id) === cidStr ||
      String(c._group?.targetCaseId || "") === cidStr ||
      c._group?.caseIds?.some((id) => String(id) === cidStr) ||
      c._group?.openCaseIds?.some((id) => String(id) === cidStr)
    ) {
      caseHistoryCache.delete(k);
    }
  }
}

function buildMergedCaseStatic(baseCase: SekCase, casesData: SekCase[]): SekCase {
  const sorted = [...casesData].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  const targetId2 = baseCase._group?.targetCaseId ?? baseCase.id;
  const target = sorted.find(c => String(c.id) === String(targetId2)) ?? sorted[sorted.length - 1] ?? casesData[0];
  const mergedEstado = (() => {
    if (!baseCase._group) return baseCase.estado;
    if (sorted.some(c => String(c.estado || "").toLowerCase() === "escalado")) return "escalado";
    if (sorted.some(c => String(c.estado || "").toLowerCase() === "ia_atendiendo")) return "ia_atendiendo";
    if (sorted.some(c => String(c.estado || "").toLowerCase() === "calificacion_pendiente")) return "calificacion_pendiente";
    if (sorted.some(c => {
      const e = String(c.estado || "").toLowerCase();
      return e !== "cerrado" && e !== "resuelto";
    })) return "abierto";
    return target.estado;
  })();

  const openForMerge = sorted.filter(c => {
    const e = String(c.estado || "").toLowerCase();
    return e !== "cerrado" && e !== "resuelto";
  });
  const mergeFrom = openForMerge.length > 0 ? openForMerge : sorted;
  const tag = (arr: unknown, caseId: SekCase["id"]) =>
    (Array.isArray(arr) ? arr : []).map((e: any) =>
      (e && typeof e === "object" && e._sourceCaseId === undefined)
        ? { ...e, _sourceCaseId: caseId }
        : e
    );

  return {
    ...target,
    id: baseCase.id,
    cliente: mergeClienteForGroup(baseCase.cliente, target.cliente),
    marca: target.marca || baseCase.marca || (target.cliente as any)?.marca || (baseCase.cliente as any)?.marca || null,
    modelo: target.modelo || baseCase.modelo || (target.cliente as any)?.modelo || (baseCase.cliente as any)?.modelo || null,
    problema: target.problema || baseCase.problema || (target.cliente as any)?.tipo_consulta || null,
    resolucion: target.resolucion || baseCase.resolucion || (target.cliente as any)?.descripcion || null,
    estado: mergedEstado as SekCase["estado"],
    histcliente: mergeFrom.flatMap(c => tag(c.histcliente, c.id)),
    histtecnico: mergeFrom.flatMap(c => tag(c.histtecnico, c.id)),
    _group: baseCase._group,
  } as unknown as SekCase;
}

export function prefetchCaseHistory(supabase: any, baseCase: SekCase, force = false): Promise<SekCase | null> {
  if (!baseCase) return Promise.resolve(null);
  const cacheKey = String(baseCase._group?.targetCaseId || baseCase.id);
  const cached = caseHistoryCache.get(cacheKey);
  if (!force && isCaseCacheFresh(cached, baseCase)) {
    return Promise.resolve(cached.sekCase);
  }
  if (!force) {
    const inflight = inflightHistoryRequests.get(cacheKey);
    if (inflight) return inflight;
  }

  const p = (async () => {
    try {
      const openIds = (baseCase._group?.openCaseIds || []).slice(-3);
      const fallbackIds = (baseCase._group?.caseIds || []).slice(-3);
      const rawIds = [
        ...(openIds.length > 0 ? openIds : fallbackIds),
        baseCase._group?.targetCaseId,
        baseCase.id
      ].filter(Boolean);

      const validIds = Array.from(new Set(rawIds))
        .map((id: any) => String(id))
        .filter((id: string) => !id.startsWith("tel:") && !id.startsWith("case:") && id.length > 5);

      let data: any[] | null = null;
      const stateMismatch = Boolean(
        cached?.sekCase?.estado &&
        baseCase.estado &&
        String(cached.sekCase.estado).toLowerCase() !== String(baseCase.estado).toLowerCase()
      );
      // Enrutar por /api/cases/live-sync para compartir singleCaseCache en RAM del servidor entre todos los agentes
      if (validIds.length > 0) {
        try {
          const qs = new URLSearchParams({
            mode: "case",
            ids: validIds.join(","),
            includeOpenSiblings: "0",
            force: stateMismatch ? "1" : "0",
          });
          const syncRes = await fetch(`/api/cases/live-sync?${qs.toString()}`, { cache: "no-store" });
          if (syncRes.ok) {
            const syncData = await syncRes.json().catch(() => null);
            if (syncData?.ok && Array.isArray(syncData.cases) && syncData.cases.length > 0) {
              data = syncData.cases;
            }
          }
        } catch {}
      }

      if (!data && validIds.length > 0) {
        const res = await supabase
          .from("sek_cases")
          .select("id,estado,canal,cliente,assigned_to,customer_phone,created_at,updated_at,last_message_at,last_message_preview,histcliente,histtecnico,marca,modelo,problema,resolucion,title")
          .in("id", validIds);
        data = res.data;
      }

      if ((!data || data.length === 0) && (baseCase.customer_phone || String(baseCase.id).startsWith("tel:"))) {
        const rawTel = baseCase.customer_phone || String(baseCase.id).replace("tel:", "");
        const phoneDigits = rawTel.replace(/[^0-9]/g, "");
        if (phoneDigits.length >= 8) {
          let fallbackQ = supabase
            .from("sek_cases")
            .select("id,estado,canal,cliente,assigned_to,customer_phone,created_at,updated_at,last_message_at,last_message_preview,histcliente,histtecnico,marca,modelo,problema,resolucion,title")
            .ilike("customer_phone", `%${phoneDigits.slice(-8)}%`);
          if (baseCase.assigned_to) {
            fallbackQ = fallbackQ.ilike("assigned_to", String(baseCase.assigned_to).trim());
          }
          const res = await fallbackQ
            .order("created_at", { ascending: false })
            .limit(5);
          data = res.data;
        }
      }

      if (!data || data.length === 0) return null;
      const merged = buildMergedCaseStatic(baseCase, data as SekCase[]);
      caseHistoryCache.set(cacheKey, { sekCase: merged, timestamp: Date.now() });
      return merged;
    } catch {
      return null;
    } finally {
      inflightHistoryRequests.delete(cacheKey);
    }
  })();

  inflightHistoryRequests.set(cacheKey, p);
  return p;
}

export function ChatView({
  sekCase: initialCase,
  onBack,
  containerType,
  currentAgentEmail,
  inboxPerms
}: {
  sekCase: SekCase;
  onBack: () => void;
  containerType?: string;
  currentAgentEmail?: string | null;
  inboxPerms?: Record<string, boolean> | null;
}) {
  const router = useRouter();
  const supabase = React.useMemo(() => createClient(), []);
  const cacheKey = String(initialCase._group?.targetCaseId || initialCase.id);
  const [sekCase, setSekCase] = React.useState<SekCase>(() => {
    const cached = caseHistoryCache.get(cacheKey);
    if (isCaseCacheFresh(cached, initialCase)) {
      return cached.sekCase;
    }
    return initialCase;
  });
  const [pendingOptimistic, setPendingOptimistic] = React.useState<UnifiedMessage[]>([]);
  const messages = React.useMemo(() => {
    const unified = unifyMessages(sekCase);
    if (pendingOptimistic.length === 0) return unified;
    const isMatched = (opt: UnifiedMessage) =>
      unified.some((m) => {
        if (opt.messageId && m.messageId === opt.messageId) return true;
        if (
          m.source === opt.source &&
          String(m.content || "") === String(opt.content || "") &&
          String(m.mediaUrl || "") === String(opt.mediaUrl || "")
        ) {
          const ta = new Date(m.time || 0).getTime();
          const tb = new Date(opt.time || 0).getTime();
          if (!isNaN(ta) && !isNaN(tb) && Math.abs(ta - tb) < 30000) return true;
        }
        return false;
      });
    const remaining = pendingOptimistic.filter((opt) => !isMatched(opt));
    return remaining.length > 0 ? [...unified, ...remaining] : unified;
  }, [sekCase, pendingOptimistic]);
  const messagesRef = React.useRef<UnifiedMessage[]>(messages);
  messagesRef.current = messages;
  const [draft, setDraft] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const sendingRef = React.useRef(false);
  const [agentEmail, setAgentEmail] = React.useState<string | null>(() => cachedAgentUser?.email || null);
  const [agentName, setAgentName] = React.useState<string | null>(() => cachedAgentUser?.name || null);
  const [agentRole, setAgentRole] = React.useState<string>(() => cachedAgentUser?.role || "tecnico");
  const [modoNoAtendido, setModoNoAtendido] = React.useState(() => cachedModoNoAtendido ?? false);
  const modoNoAtendidoRef = React.useRef(cachedModoNoAtendido ?? false);
  const [modoNoAtendidoLoaded, setModoNoAtendidoLoaded] = React.useState(() => cachedModoNoAtendido !== null);
  const [agentRatingConfig, setAgentRatingConfig] = React.useState<AgentRatingConfig>(
    () => cachedAgentRatingConfig ?? { enabled: true, allow_skip: true, require_comment: false }
  );
  const agentRatingConfigRef = React.useRef<AgentRatingConfig>(
    cachedAgentRatingConfig ?? { enabled: true, allow_skip: true, require_comment: false }
  );
  const [replyTo, setReplyTo] = React.useState<UnifiedMessage | null>(null);
  const [savedStickerUrls, setSavedStickerUrls] = React.useState<Set<string>>(() => new Set());
  const [savingStickerId, setSavingStickerId] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    fetch("/api/internal-chat/stickers")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d?.success || !Array.isArray(d.stickers)) return;
        setSavedStickerUrls(new Set(d.stickers.map((s: any) => String(s?.url || "")).filter(Boolean)));
      })
      .catch(() => {});

    const onStickersUpdated = (ev: Event) => {
      const list = (ev as CustomEvent<{ stickers?: Array<{ url?: string }> }>)?.detail?.stickers;
      if (Array.isArray(list)) {
        setSavedStickerUrls(new Set(list.map((s) => String(s?.url || "")).filter(Boolean)));
      }
    };
    window.addEventListener("sek-stickers-updated", onStickersUpdated);
    return () => {
      active = false;
      window.removeEventListener("sek-stickers-updated", onStickersUpdated);
    };
  }, []);

  const handleSaveWhatsappSticker = React.useCallback(async (m: UnifiedMessage) => {
    if (!m.mediaUrl || savingStickerId === m.id) return;
    if (savedStickerUrls.has(m.mediaUrl)) {
      toast.info("Ya está guardado en Mis Stickers");
      return;
    }

    setSavingStickerId(m.id);
    try {
      const rawMt = String(m.mediaType || "").trim().toLowerCase();
      const baseMt =
        rawMt === "sticker" || rawMt.includes("+sticker")
          ? "image/webp"
          : rawMt.startsWith("image/") || rawMt.startsWith("video/")
          ? rawMt.replace(/\+sticker$/i, "")
          : "image/webp";
      const clientNombre = clienteInfo(sekCase.cliente)?.nombre || "";
      const label =
        (m.fileName && m.fileName.replace(/\.[^.]+$/, "").trim().slice(0, 32)) ||
        `Sticker ${clientNombre ? clientNombre.split(" ")[0] : "WhatsApp"}`.slice(0, 32);

      const res = await fetch("/api/internal-chat/stickers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: m.mediaUrl,
          mediaType: `${baseMt}+sticker`,
          label,
        }),
      });
      const data = await tryReadJson(res);
      if (!res.ok) throw new Error(data?.error || "No se pudo guardar");
      if (Array.isArray(data?.stickers)) {
        setSavedStickerUrls(new Set(data.stickers.map((s: any) => String(s?.url || "")).filter(Boolean)));
        window.dispatchEvent(new CustomEvent("sek-stickers-updated", { detail: { stickers: data.stickers } }));
      } else {
        setSavedStickerUrls((prev) => new Set([...Array.from(prev), m.mediaUrl!]));
      }
      toast.success("Guardado en Mis Stickers", {
        description: "Ya puedes enviarlo y abrirlo en pantalla desde Mensajería Interna.",
      });
    } catch (err: any) {
      toast.error(err?.message || "No se pudo guardar el sticker");
    } finally {
      setSavingStickerId(null);
    }
  }, [sekCase.cliente, savedStickerUrls, savingStickerId]);


  React.useEffect(() => {
    if (cachedModoNoAtendido !== null) return;
    fetch("/api/admin/unattended-mode")
      .then(r => r.json())
      .then(d => {
        const val = d.modo_no_atendido ?? false;
        cachedModoNoAtendido = val;
        setModoNoAtendido(val);
        modoNoAtendidoRef.current = val;
        setModoNoAtendidoLoaded(true);
      })
      .catch(() => setModoNoAtendidoLoaded(true));
  }, []);

  React.useEffect(() => {
    if (cachedAgentRatingConfig !== null) return;
    fetch("/api/admin/auto-close-config")
      .then(r => r.json())
      .then(d => {
        if (d?.success && d?.agent_rating) {
          cachedAgentRatingConfig = d.agent_rating;
          setAgentRatingConfig(d.agent_rating);
          agentRatingConfigRef.current = d.agent_rating;
        }
      })
      .catch(() => {});
  }, []);

  // Escuchar evento del asistente técnico flotante para insertar texto en el draft
  React.useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.text) {
        setDraft(detail.text);
        setTimeout(() => {
          const ta = document.querySelector('textarea[aria-label="Mensaje"]') as HTMLTextAreaElement | null;
          if (ta) {
            ta.focus();
            ta.style.height = "auto";
            ta.style.height = Math.min(ta.scrollHeight, 160) + "px";
          }
        }, 50);
      }
    };
    window.addEventListener("sek-insert-draft", handler);
    return () => window.removeEventListener("sek-insert-draft", handler);
  }, []);

  // Notificar al asistente técnico flotante el caso actualmente abierto en pantalla
  const groupTargetCaseId = (sekCase as any)?._group?.targetCaseId;
  React.useEffect(() => {
    if (typeof window !== "undefined" && sekCase?.id) {
      const targetId = groupTargetCaseId || (String(sekCase.id).startsWith("tel:") ? null : String(sekCase.id));
      const targetPhone = sekCase.customer_phone || (String(sekCase.id).startsWith("tel:") ? String(sekCase.id).replace(/^tel:/, "") : "");
      (window as any).__CURRENT_OPEN_CASE_ID__ = targetId || String(sekCase.id);
      (window as any).__CURRENT_OPEN_CASE_PHONE__ = targetPhone;
      (window as any).__CURRENT_OPEN_CASE__ = sekCase;
      window.dispatchEvent(
        new CustomEvent("sek-open-case-change", {
          detail: { caseId: targetId || String(sekCase.id), customerPhone: targetPhone, sekCase }
        })
      );
    }
  }, [sekCase?.id, sekCase?.customer_phone, groupTargetCaseId, sekCase?.estado]);

  // Mantener el nombre del perfil del contacto en la pestaña MIENTRAS este chat esté abierto
  React.useEffect(() => {
    const ci = clienteInfo(sekCase.cliente);
    let name = ci.displayName || ci.nombre || ci.whatsapp_name || ci.telefono || asText(sekCase.title) || "Cliente";
    name = name.replace(/^whatsapp\s*—\s*/i, "").trim() || "Cliente";
    document.title = `${name} — Chat Sekunet`;

    return () => {
      document.title = "Chat Sekunet - Atención al cliente";
    };
  }, [sekCase.id, sekCase.cliente, sekCase.title]);

  const handleMessageUpdate = React.useCallback((
    historyType: "histcliente" | "histtecnico",
    originalIndex: number,
    fieldsToUpdate: any
  ) => {
    setSekCase(prev => {
      const history = prev[historyType] || [];
      const updatedHistory = [...history];
      const matchIdx = updatedHistory.findIndex((e: any) =>
        (e._sourceIndex ?? updatedHistory.indexOf(e)) === originalIndex
      );
      const targetIdx = matchIdx >= 0 ? matchIdx : originalIndex;
      if (targetIdx >= 0 && targetIdx < updatedHistory.length) {
        updatedHistory[targetIdx] = {
          ...updatedHistory[targetIdx],
          ...fieldsToUpdate,
        };
      }
      const next = { ...prev, [historyType]: updatedHistory };
      caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
      return next;
    });
  }, [cacheKey]);

  const [pinnedIndex, setPinnedIndex] = React.useState(0);
  const [pinnedCollapsed, setPinnedCollapsed] = React.useState(false);

  const pinnedMessages = React.useMemo(() => {
    return messages.filter(m => m.pinned);
  }, [messages]);

  React.useEffect(() => {
    if (pinnedIndex >= pinnedMessages.length) {
      setPinnedIndex(Math.max(0, pinnedMessages.length - 1));
    }
  }, [pinnedMessages.length, pinnedIndex]);

  const scrollToMessage = React.useCallback((m?: UnifiedMessage) => {
    if (!m) return;
    const el = document.getElementById(`msg-${m.id}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("ring-4", "ring-amber-400", "scale-[1.02]");
      setTimeout(() => {
        el.classList.remove("ring-4", "ring-amber-400", "scale-[1.02]");
      }, 1800);
    }
  }, []);

  const scrollToQuoted = React.useCallback((sourceMsg: UnifiedMessage) => {
    const rep = sourceMsg.replyTo;
    if (!rep) return;
    const curMessages = messagesRef.current;
    let target: UnifiedMessage | undefined;
    if (rep.messageId) {
      target = curMessages.find((x) => x.messageId && x.messageId === rep.messageId);
    }
    if (!target && rep.content) {
      const needle = rep.content.trim().toLowerCase();
      const idx = curMessages.findIndex((x) => x.id === sourceMsg.id);
      const limit = idx > 0 ? idx : curMessages.length;
      for (let i = limit - 1; i >= 0; i--) {
        const cand = curMessages[i];
        const cText = (cand.content || "").trim().toLowerCase();
        const fName = (cand.fileName || "").trim().toLowerCase();
        if ((cText && (cText === needle || cText.includes(needle) || needle.includes(cText))) || (fName && (fName === needle || fName.includes(needle)))) {
          target = cand;
          break;
        }
      }
    }
    if (target) {
      scrollToMessage(target);
    } else {
      setHistoryQuote({ messageId: rep.messageId, content: rep.content });
      setShowHistory(true);
    }
  }, [scrollToMessage]);

  const handleUnpinFromBanner = async (m: UnifiedMessage) => {
    if (!targetId || !m.historyType || m.originalIndex === undefined) return;
    try {
      const res = await fetch(`/api/messages/${targetId}/${m.originalIndex}/pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ historyType: m.historyType }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        handleMessageUpdate(m.historyType, m.originalIndex, { pinned: data.pinned });
        toast.success(data.pinned ? "Mensaje fijado" : "Mensaje desfijado");
      }
    } catch (e) {
      console.error("[ChatView] Error unpinning:", e);
    }
  };

  const isChatPinned = React.useMemo(() => {
    const tags = Array.isArray(sekCase.tags) ? sekCase.tags.map(t => String(t).toLowerCase()) : [];
    const cType = String(containerType || "").toLowerCase();
    
    if (cType === "mi-gestion") {
      const userTag = currentAgentEmail ? `fijado:${currentAgentEmail.toLowerCase().trim()}` : null;
      if (userTag && tags.includes(userTag)) return true;
      if (tags.includes("fijado_gestion")) return true;
      return false;
    }
    
    if (cType === "soporte-avanzado") {
      return tags.includes("fijado:soporte-avanzado") || tags.includes("fijado_publico");
    }
    
    if (cType === "inbox") {
      return tags.includes("fijado:inbox") || tags.includes("fijado_inbox");
    }
    
    if (cType === "smart-inbox") {
      return tags.includes("fijado:smart-inbox");
    }

    return tags.includes("fijado") || tags.includes("pinned");
  }, [sekCase.tags, containerType, currentAgentEmail]);

  const handleTogglePinChat = async () => {
    if (!targetId) return;
    try {
      const res = await fetch(`/api/cases/${targetId}/pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          containerType,
          agentEmail: currentAgentEmail
        })
      });
      const data = await safeReadJson(res, "Error al fijar el chat");
      if (!res.ok) throw new Error(data?.error || "Error al fijar");
      toast.success(data.pinned ? "Conversación fijada arriba" : "Conversación desfijada");
      setSekCase(prev => ({ ...prev, tags: data.tags }));
    } catch (err: any) {
      toast.error("No se pudo fijar el chat: " + (err?.message || "error"));
    }
  };

  const [mode, setMode] = React.useState<"reply" | "nota">("reply");
  const [showPlantillas, setShowPlantillas] = React.useState(false);
  const [showTemplateManager, setShowTemplateManager] = React.useState(false);
  const [plantillas, setPlantillas] = React.useState<any[]>([]);
  const [personalPlantillas, setPersonalPlantillas] = React.useState<any[]>([]);
  const [plantillaTab, setPlantillaTab] = React.useState<"all" | "personal" | "global">("all");
  const [plantillaSearch, setPlantillaSearch] = React.useState("");

  const filteredPlantillas = React.useMemo(() => {
    let list: any[] = [];
    if (plantillaTab === "all") {
      list = [...personalPlantillas, ...plantillas];
    } else if (plantillaTab === "personal") {
      list = personalPlantillas;
    } else {
      list = plantillas;
    }

    if (plantillaSearch.trim()) {
      const q = plantillaSearch.toLowerCase().trim();
      list = list.filter((p: any) =>
        (p.nombre || "").toLowerCase().includes(q) ||
        (p.texto || "").toLowerCase().includes(q)
      );
    }
    return list;
  }, [plantillaTab, plantillaSearch, personalPlantillas, plantillas]);
  const [uploadingFile, setUploadingFile] = React.useState(false);
  const [isRecording, setIsRecording] = React.useState(false);
  const [recordingTime, setRecordingTime] = React.useState(0);
  const [audioPreview, setAudioPreview] = React.useState<string | null>(null);
  const [audioPreviewName, setAudioPreviewName] = React.useState<string | null>(null);
  const mediaRecRef = React.useRef<MediaRecorder | null>(null);
  const audioChunksRef = React.useRef<Blob[]>([]);
  const recordingTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const processedFilesRef = React.useRef<Set<string>>(new Set());
  const [isRecordingVideo, setIsRecordingVideo] = React.useState(false);
  const [recordingVideoTime, setRecordingVideoTime] = React.useState(0);
  const [videoPreview, setVideoPreview] = React.useState<string | null>(null);
  const [videoPreviewName, setVideoPreviewName] = React.useState<string | null>(null);
  const videoRecRef = React.useRef<MediaRecorder | null>(null);
  const videoChunksRef = React.useRef<Blob[]>([]);
  const videoTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const [showActions, setShowActions] = React.useState(false);
  const [showMobileMediaTray, setShowMobileMediaTray] = React.useState(false);
  const [showHistory, setShowHistory] = React.useState(false);
  const [historyQuote, setHistoryQuote] = React.useState<{ messageId?: string; content?: string } | null>(null);
  const [clienteTyping, setClienteTyping] = React.useState(false);
  const [clienteTypingMode, setClienteTypingMode] = React.useState<"composing" | "recording">("composing");
  const waTypingTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [agentTyping, setAgentTyping] = React.useState(false);
  const [showRatingModal, setShowRatingModal] = React.useState(false);
  const [clientRating, setClientRating] = React.useState(5);
  const [clientComment, setClientComment] = React.useState("");
  const [submittingRating, setSubmittingRating] = React.useState(false);
  const [accepting, setAccepting] = React.useState(false);
  const [showClassify, setShowClassify] = React.useState(false);
  const [contactBlocked, setContactBlocked] = React.useState(false);
  const [showBlockModal, setShowBlockModal] = React.useState(false);
  const [blockReason, setBlockReason] = React.useState("");
  const [blockingContact, setBlockingContact] = React.useState(false);
  const blockCi = clienteInfo(sekCase.cliente);
  const blockTargetPhone = String((sekCase as any).customer_phone || blockCi.telefono || "").split("@")[0].replace(/[^0-9]/g, "");
  const blockTargetCedula = String(blockCi.cedula || "").trim();
  const blockTargetName = blockCi.displayName || blockCi.nombre || blockCi.whatsapp_name || blockCi.telefono || asText(sekCase.title) || "Cliente";

  React.useEffect(() => {
    let active = true;
    if (!blockTargetPhone && !blockTargetCedula) {
      setContactBlocked(false);
      return;
    }
    const qs = new URLSearchParams();
    if (blockTargetPhone) qs.set("phone", blockTargetPhone);
    if (blockTargetCedula) qs.set("cedula", blockTargetCedula);
    fetch(`/api/contacts/block?${qs.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d && typeof d.blocked === "boolean") {
          setContactBlocked(d.blocked);
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [blockTargetPhone, blockTargetCedula]);

  async function handleToggleBlockContact(action: "block" | "unblock", reason?: string) {
    if (!blockTargetPhone && !blockTargetCedula) {
      toast.error("Este contacto no tiene teléfono ni cédula para bloquear");
      return;
    }
    setBlockingContact(true);
    try {
      const res = await fetch("/api/contacts/block", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          phone: blockTargetPhone || undefined,
          cedula: blockTargetCedula || undefined,
          name: blockTargetName,
          reason: reason?.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || "No se pudo actualizar el bloqueo");
        return;
      }
      setContactBlocked(Boolean(data.blocked));
      setShowBlockModal(false);
      toast.success(data.blocked ? "Contacto bloqueado de inmediato" : "Contacto desbloqueado");
    } catch {
      toast.error("Error de red al actualizar el bloqueo");
    } finally {
      setBlockingContact(false);
    }
  }
  const [autoClosePaused, setAutoClosePaused] = React.useState(!!(initialCase as any).auto_close_paused);
  const [editingPhone, setEditingPhone] = React.useState(false);
  const [realPhoneInput, setRealPhoneInput] = React.useState("");
  const [agents, setAgents] = React.useState<any[]>([]);
  const [takingOver, setTakingOver] = React.useState(false);
  const handleTakeOver = async () => {
    if (!agentEmail || takingOver) return;
    setTakingOver(true);
    try {
      const { error } = await supabase
        .from("sek_cases")
        .update({
          assigned_to: agentEmail,
          updated_at: new Date().toISOString()
        })
        .eq("id", targetId);

      if (error) throw error;

      const nowIso = new Date().toISOString();
      emitCaseBroadcastClient({
        eventType: "UPDATE",
        action: "meta",
        caseId: String(targetId),
        new: { id: targetId, assigned_to: agentEmail, updated_at: nowIso },
      });
      setSekCase(prev => ({ ...prev, assigned_to: agentEmail }));
      toast.success("Has tomado la gestión de este caso");
      logActivity({
        agent_email: agentEmail,
        agent_name: agentName || agentEmail,
        action: `Supervisión: Tomó el caso ${sekCase.customer_phone || targetId} previamente asignado a ${sekCase.assigned_to}`,
        category: "Gestión de casos",
        case_id: targetId,
      });
    } catch (err: any) {
      toast.error("Error al tomar el caso: " + (err?.message || "error"));
    } finally {
      setTakingOver(false);
    }
  };

  const isAdminUser = agentRole === "admin" || agentRole === "superadmin";
  const isSuperadmin = agentRole === "superadmin";
  const canSupervise = Boolean(isSuperadmin || (inboxPerms ? (inboxPerms.supervision_en_vivo || inboxPerms.supervision_filtrar_tecnico) : isAdminUser));
  const canTakeOrReassignSupervised = Boolean(isSuperadmin || (inboxPerms ? inboxPerms.supervision_tomar_reasignar : isAdminUser));
  const canInterveneSupervised = Boolean(isSuperadmin || (inboxPerms ? inboxPerms.supervision_intervenir_chat : isAdminUser));
  const canCloseOrDeleteSupervised = Boolean(isSuperadmin || (inboxPerms ? inboxPerms.supervision_cierre_eliminacion : isAdminUser));
  const canReplyMessages = Boolean(isSuperadmin || (inboxPerms ? inboxPerms.responder_mensajes !== false : true));
  const canReassignOwn = Boolean(isSuperadmin || (inboxPerms ? inboxPerms.reasignar_casos : isAdminUser));
  const canInternalNotes = Boolean(isSuperadmin || (inboxPerms ? inboxPerms.notas_internas !== false : true));
  const canViewHistoryDrawer = Boolean(isSuperadmin || (inboxPerms ? inboxPerms.historial_cliente_drawer !== false : true));
  const canCloseOwnCases = Boolean(isSuperadmin || (inboxPerms ? inboxPerms.cerrar_casos !== false : true));

  const isAssignedToOther = Boolean(
    sekCase.assigned_to &&
    agentEmail &&
    sekCase.assigned_to.toLowerCase() !== agentEmail.toLowerCase()
  );
  const isMiGestion = String(containerType || "").toLowerCase() === "mi-gestion";
  const estadoCaseLower = String(sekCase.estado || (sekCase as any)._group?.targetEstado || "").toLowerCase();
  const isCaseClosed = estadoCaseLower === "cerrado" || estadoCaseLower === "resuelto" || estadoCaseLower === "calificacion_pendiente";
  const isSupervisorViewing = isMiGestion && canSupervise && isAssignedToOther && !isCaseClosed;

  const assignedAgentDisplayName = React.useMemo(() => {
    if (!sekCase.assigned_to) return "Sin asignar";
    const found = agents.find(a => a.email.toLowerCase() === sekCase.assigned_to?.toLowerCase());
    if (found) {
      return [found.nombre, found.apellido].filter(Boolean).join(" ") || found.email;
    }
    return sekCase.assigned_to.split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, l => l.toUpperCase());
  }, [agents, sekCase.assigned_to]);
  const [showReassign, setShowReassign] = React.useState(false);
  const [reassigning, setReassigning] = React.useState(false);
  const [editingCliente, setEditingCliente] = React.useState(false);
  const [savingCliente, setSavingCliente] = React.useState(false);
  const [clienteDraft, setClienteDraft] = React.useState({
    nombre: "",
    cuenta: "",
    correo: "",
    telefono: "",
    vendedor: "",
    ticket: "",
    marca: "",
    modelo: "",
    serie: "",
    tipo_consulta: "",
    descripcion: "",
  });

  const OPCIONES_TIPO_CONSULTA = [
    { value: "Configuraciones", label: "1. Configuraciones" },
    { value: "Reset", label: "2. Reset" },
    { value: "Desvinculación", label: "3. Desvinculación" },
    { value: "Firmware", label: "4. Firmware" },
    { value: "Software", label: "5. Software" },
    { value: "Licencias", label: "6. Licencias" },
    { value: "Reparación / Diagnóstico", label: "7. Reparación / Diagnóstico" },
    { value: "Consulta", label: "8. Consulta" },
    { value: "Otro", label: "9. Otro" },
  ];

  const CATEGORIAS = [
    { value: "sin_imagen", label: "Sin imagen" },
    { value: "sin_grabacion", label: "Sin grabación" },
    { value: "sin_acceso_remoto", label: "Sin acceso remoto" },
    { value: "sin_energia", label: "Sin energía" },
    { value: "error_configuracion", label: "Error de configuración" },
    { value: "conectividad_red", label: "Conectividad / Red" },
    { value: "reset_contrasena", label: "Reset contraseña" },
    { value: "desvinculacion_cuenta", label: "Desvinculación cuenta" },
    { value: "dano_fisico", label: "Daño físico" },
    { value: "reparacion_diagnostico", label: "Reparación / Diagnóstico" },
    { value: "consulta", label: "Consulta" },
    { value: "actualizacion_firmware", label: "Actualización firmware" },
    { value: "instalacion_nueva", label: "Instalación nueva" },
    { value: "deteccion_incendio", label: "Detección incendio" },
    { value: "control_acceso", label: "Control de acceso" },
    { value: "intrusion_alarma", label: "Intrusión / Alarma" },
    { value: "otro", label: "Otro" },
  ];

  const PRIORIDADES = [
    { value: "baja", label: "Baja", color: "text-emerald-500" },
    { value: "media", label: "Media", color: "text-amber-500" },
    { value: "alta", label: "Alta", color: "text-orange-500" },
    { value: "urgente", label: "Urgente", color: "text-red-500" },
  ];

  async function updateClassification(field: "prioridad" | "cat", value: string) {
    try {
      const res = await fetch(`/api/cases/${targetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value }),
      });
      if (!res.ok) {
        const { error } = await supabase.from("sek_cases").update({ [field]: value }).eq("id", targetId);
        if (error) throw error;
        emitCaseBroadcastClient({
          eventType: "UPDATE",
          action: "meta",
          caseId: String(targetId),
          new: { id: targetId, [field]: value },
        });
      }
      setSekCase(prev => {
        const next = { ...prev, [field]: value };
        caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
        return next;
      });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("sek-case-updated", {
          detail: { id: targetId, [field]: value }
        }));
      }
      toast.success("Actualizado");
    } catch {
      toast.error("Error al actualizar");
    }
  }

  const [previewMedia, setPreviewMedia] = React.useState<{
    url: string;
    type?: string;
    name?: string;
    initialIndex?: number;
  } | null>(null);

  const [hikvisionInspector, setHikvisionInspector] = React.useState<{
    isOpen: boolean;
    fileUrl?: string;
    fileName?: string;
  }>({ isOpen: false });

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const [showScrollBottom, setShowScrollBottom] = React.useState(false);

  const handleScroll = React.useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceToBottom > 280);
  }, []);

  const scrollToBottomSmooth = React.useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, []);
  const typingTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const presenceChannelRef = React.useRef<ReturnType<typeof supabase.channel> | null>(null);

  const historyLoadedRef = React.useRef(false);
  const initialCaseRef = React.useRef(initialCase);
  React.useEffect(() => { initialCaseRef.current = initialCase; }, [initialCase]);
  const sekCaseRef = React.useRef(sekCase);
  React.useEffect(() => { sekCaseRef.current = sekCase; }, [sekCase]);
  const initialCaseOpenIdsKey = openIdsSignature(initialCase._group?.openCaseIds);
  React.useEffect(() => {
    setPendingOptimistic([]);
    const cached = caseHistoryCache.get(cacheKey);
    if (isCaseCacheFresh(cached, initialCase)) {
      setSekCase(cached.sekCase);
      historyLoadedRef.current = true;
    } else if (!historyLoadedRef.current) {
      setSekCase(initialCase);
    }
  }, [initialCase?.id, cacheKey]);

  /* Helper: combinar casos de un grupo en un único objeto histórico */
  const buildMergedCase = React.useCallback((baseCase: SekCase, casesData: SekCase[]): SekCase => {
    return buildMergedCaseStatic(baseCase, casesData);
  }, []);

  /* Recargar el caso desde la BD preservando la fusión del grupo.
     Recargar solo el caso objetivo borraba del chat los mensajes que viven en
     casos hermanos abiertos del mismo teléfono. */
  const reloadCaseFromDb = React.useCallback(async (baseCase: SekCase, fallbackId: string | number) => {
    const HIST_FIELDS = "id,estado,canal,cliente,assigned_to,customer_phone,created_at,updated_at,last_message_at,last_message_preview,histcliente,histtecnico,accepted_at,closed_at,tags,prioridad,title,marca,modelo,problema,resolucion";
    const ids = baseCase._group?.openCaseIds?.length
      ? baseCase._group.openCaseIds.slice(-3)
      : (baseCase._group?.caseIds?.length ? baseCase._group.caseIds.slice(-3) : [fallbackId]);
    const { data } = await supabase.from("sek_cases").select(HIST_FIELDS).in("id", ids);
    if (!data || data.length === 0) return null;
    const merged = buildMergedCase(baseCase, data as unknown as SekCase[]);
    const k = String(baseCase._group?.targetCaseId || baseCase.id);
    caseHistoryCache.set(k, { sekCase: merged, timestamp: Date.now() });
    return merged;
  }, [supabase, buildMergedCase]);

  /* Cargar historial completo si el caso llegó en modo ligero o si initialCase reporta cambios más recientes */
  React.useEffect(() => {
    let mounted = true;
    const cached = caseHistoryCache.get(cacheKey);
    const sameEstado =
      !initialCase.estado ||
      String(sekCaseRef.current.estado || "").toLowerCase() === String(initialCase.estado || "").toLowerCase();
    const sameAssigned =
      String(sekCaseRef.current.assigned_to || "").toLowerCase() === String(initialCase.assigned_to || "").toLowerCase();
    const curStateFresh =
      historyLoadedRef.current &&
      sameEstado &&
      sameAssigned &&
      toEpochMs(sekCaseRef.current.last_message_at) >= toEpochMs(initialCase.last_message_at) &&
      toEpochMs((sekCaseRef.current as any).updated_at) >= toEpochMs((initialCase as any).updated_at) &&
      (!initialCase._group?.openCaseIds ||
        openIdsSignature(sekCaseRef.current._group?.openCaseIds) === initialCaseOpenIdsKey);

    if (curStateFresh) {
      return;
    }

    if (!sameEstado || !sameAssigned) {
      setSekCase(prev => ({
        ...prev,
        ...(initialCase.estado ? { estado: initialCase.estado } : {}),
        ...(initialCase.assigned_to !== undefined ? { assigned_to: initialCase.assigned_to } : {}),
      }));
    }

    if (isCaseCacheFresh(cached, initialCase)) {
      setSekCase(cached.sekCase);
      historyLoadedRef.current = true;
      return;
    }

    prefetchCaseHistory(supabase, initialCase, true).then((merged) => {
      if (mounted && merged) {
        setSekCase(merged);
        historyLoadedRef.current = true;
      }
    });
    return () => { mounted = false; };
  }, [cacheKey, supabase, initialCase?.id, initialCase._group?.targetCaseId, initialCase.estado, initialCase.assigned_to, initialCase.last_message_at, (initialCase as any).updated_at, initialCaseOpenIdsKey]);

  /* Cargar plantillas */
  React.useEffect(() => {
    if (cachedGlobalPlantillas) {
      setPlantillas(cachedGlobalPlantillas);
      return;
    }
    supabase.from("sek_plantillas").select("id,nombre,texto,cat").order("orden", { ascending: true }).limit(30)
      .then(({ data }) => {
        if (data) {
          const list = data.map(d => ({ ...d, isGlobal: true }));
          cachedGlobalPlantillas = list;
          setPlantillas(list);
        }
      });
  }, [supabase]);

  React.useEffect(() => {
    if (!agentEmail) return;
    if (cachedPersonalPlantillasMap[agentEmail]) {
      setPersonalPlantillas(cachedPersonalPlantillasMap[agentEmail]);
      return;
    }
    supabase.from("sek_plantillas_personal")
      .select("id,nombre,texto,cat,orden")
      .eq("agent_email", agentEmail)
      .order("orden", { ascending: true })
      .then(async ({ data, error }) => {
        if (error) {
          console.error("Error loading personal templates from Supabase:", error);
          try {
            const stored = localStorage.getItem(`sek_plantillas_${agentEmail}`);
            if (stored) {
              const list = JSON.parse(stored);
              cachedPersonalPlantillasMap[agentEmail] = list;
              setPersonalPlantillas(list);
            }
          } catch (e) {
            console.error("Error loading personal templates from localStorage", e);
          }
          return;
        }
        if (data && data.length > 0) {
          const list = data.map(d => ({ ...d, isGlobal: false }));
          cachedPersonalPlantillasMap[agentEmail] = list;
          setPersonalPlantillas(list);
        } else {
          // Supabase vacío: migrar desde localStorage si hay datos
          try {
            const stored = localStorage.getItem(`sek_plantillas_${agentEmail}`);
            if (stored) {
              const localTemplates: any[] = JSON.parse(stored);
              if (localTemplates.length > 0) {
                // Insertar en Supabase
                const inserts = localTemplates.map((t, i) => ({
                  agent_email: agentEmail,
                  nombre: t.nombre,
                  texto: t.texto,
                  cat: t.cat || "general",
                  orden: i,
                }));
                const { data: inserted, error: insErr } = await supabase
                  .from("sek_plantillas_personal")
                  .insert(inserts)
                  .select("id,nombre,texto,cat,orden");
                if (insErr) {
                  console.error("Error migrating personal templates:", insErr);
                  const list = localTemplates.map(t => ({ ...t, isGlobal: false }));
                  cachedPersonalPlantillasMap[agentEmail] = list;
                  setPersonalPlantillas(list);
                } else if (inserted) {
                  const list = inserted.map(d => ({ ...d, isGlobal: false }));
                  cachedPersonalPlantillasMap[agentEmail] = list;
                  setPersonalPlantillas(list);
                  localStorage.removeItem(`sek_plantillas_${agentEmail}`);
                  console.log("[chat-view] Plantillas personales migradas de localStorage a Supabase");
                }
              }
            }
          } catch (e) {
            console.error("Error migrating personal templates from localStorage", e);
          }
        }
      });
  }, [agentEmail, supabase]);

  const isGrouped = !!initialCase._group;
  // Asegurar que targetId sea siempre un UUID real, nunca un group key (tel:xxx, case:xxx)
  const rawTargetId = initialCase._group?.targetCaseId ?? (sekCase as any)._group?.targetCaseId ?? initialCase.id;
  const isGroupKey = typeof rawTargetId === "string" && (rawTargetId.startsWith("tel:") || rawTargetId.startsWith("case:"));
  const targetId = isGroupKey
    ? ((initialCase._group?.caseIds?.[0] ?? (sekCase as any)._group?.caseIds?.[0] ?? rawTargetId) as string)
    : rawTargetId;
  const targetHisttecnico = initialCase._group?.targetHisttecnico ?? (Array.isArray(initialCase.histtecnico) ? initialCase.histtecnico : []);
  const targetEstado = initialCase._group?.targetEstado ?? initialCase.estado;

  /* Cargar agentes disponibles para reasignación */
  React.useEffect(() => {
    if (cachedAgentsList) {
      setAgents(cachedAgentsList);
      return;
    }
    let mounted = true;
    (async () => {
      const { data, error } = await supabase
        .from("sek_agent_config")
        .select("email,nombre,apellido,rol")
        .not("rol", "in", "(bot,sistema)")
        .order("nombre", { ascending: true });
      if (error) {
        console.error("[chat-view] Error cargando agentes:", error.message);
        return;
      }
      if (mounted && data) {
        cachedAgentsList = data;
        setAgents(data);
      }
    })();
    return () => { mounted = false; };
  }, [supabase]);

  React.useEffect(() => {
    const godActive = typeof window !== "undefined" && localStorage.getItem("god_mode_active") === "true";
    const godTarget = godActive ? localStorage.getItem("god_mode_target_email") : null;
    const desiredEmail = currentAgentEmail || godTarget || null;
    if (cachedAgentUser && (!desiredEmail || cachedAgentUser.email.toLowerCase() === desiredEmail.toLowerCase())) {
      setAgentEmail(cachedAgentUser.email);
      setAgentName(cachedAgentUser.name);
      setAgentRole(cachedAgentUser.role);
      return;
    }
    let mounted = true;
    (async () => {
      try {
        let effectiveEmail = desiredEmail;
        if (!effectiveEmail) {
          const { data: { user } } = await supabase.auth.getUser();
          effectiveEmail = user?.email || null;
        }
        if (!mounted || !effectiveEmail) return;
        setAgentEmail(effectiveEmail);
        const { data: agent } = await supabase
          .from("sek_agent_config").select("nombre,apellido,rol").ilike("email", effectiveEmail).maybeSingle();
        if (!mounted) return;
        const a: any = agent;
        const fromList = cachedAgentsList?.find((ag: any) => ag.email?.toLowerCase() === effectiveEmail.toLowerCase());
        const fallbackName = effectiveEmail.split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, l => l.toUpperCase());
        const name = [a?.nombre, a?.apellido].filter(Boolean).join(" ")
          || [fromList?.nombre, fromList?.apellido].filter(Boolean).join(" ")
          || fallbackName;
        const role = a?.rol || fromList?.rol || "tecnico";
        cachedAgentUser = { email: effectiveEmail, name, role };
        setAgentName(name);
        setAgentRole(role);
      } catch {
        if (mounted && desiredEmail) {
          const fromList = cachedAgentsList?.find((ag: any) => ag.email?.toLowerCase() === desiredEmail.toLowerCase());
          const fallbackName = [fromList?.nombre, fromList?.apellido].filter(Boolean).join(" ")
            || desiredEmail.split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, l => l.toUpperCase());
          setAgentName(prev => prev || fallbackName);
        }
      }
    })();
    return () => { mounted = false; };
  }, [supabase, currentAgentEmail]);

  // Auto-enriquecimiento de equipo (marca y modelo) en segundo plano si faltan datos en un caso con historial (máximo 1 vez por caso por sesión)
  React.useEffect(() => {
    if (!targetId || autoExtractedCases.has(String(targetId))) return;
    const hasHistory = (Array.isArray(sekCase.histcliente) && sekCase.histcliente.length > 0) ||
                       (Array.isArray(sekCase.histtecnico) && sekCase.histtecnico.length > 0);
    const isPlaceholderDesc = (str: unknown) => {
      if (!str || typeof str !== "string") return false;
      return /pendiente\s+de\s+detalles|inicia\s+la\s+conversaci[oó]n|a\s+la\s+espera\s+de\s+ser\s+atendido/i.test(str);
    };
    const missingEquipment = (!sekCase.marca || !sekCase.modelo || sekCase.marca === "..." || sekCase.modelo === "...") && !(sekCase.cliente as any)?.marca;
    const hasPendingDetails = isPlaceholderDesc((sekCase.cliente as any)?.descripcion) || isPlaceholderDesc(sekCase.problema);
    if (!hasHistory || (!missingEquipment && !hasPendingDetails)) return;

    const timer = setTimeout(() => {
      autoExtractedCases.add(String(targetId));
      fetch(`/api/cases/${targetId}/auto-extract`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force: false }) })
        .then(r => r.json())
        .then(data => {
          if (data?.ok && data?.extracted) {
            const ext = data.extracted;
            setSekCase(prev => {
              const currentCli = (typeof prev.cliente === "object" ? prev.cliente : {}) as Record<string, any>;
              const updatedCliente = {
                ...currentCli,
                ...(ext.marca && !currentCli.marca ? { marca: ext.marca } : {}),
                ...(ext.modelo && !currentCli.modelo ? { modelo: ext.modelo } : {}),
                // NUNCA sobreescribir nombre si ya existe o fue ingresado/editado manualmente
                ...(ext.nombre && !currentCli.nombre ? { nombre: ext.nombre } : {}),
                ...(ext.cuenta && !currentCli.cuenta ? { cuenta: ext.cuenta } : {}),
                ...(ext.vendedor && !isInvalidVendorStr(ext.vendedor) && (!currentCli.vendedor || isInvalidVendorStr(currentCli.vendedor)) ? { vendedor: ext.vendedor } : {}),
                ...(ext.ticket && !currentCli.ticket ? { ticket: ext.ticket } : {}),
              };
              const next = {
                ...prev,
                marca: ext.marca || prev.marca,
                modelo: ext.modelo || prev.modelo,
                problema: ext.tema || prev.problema,
                cliente: updatedCliente,
              };
              caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
              return next;
            });
          }
        })
        .catch(() => {});
    }, 1500);

    return () => clearTimeout(timer);
  }, [targetId, sekCase.marca, sekCase.modelo, (sekCase.cliente as any)?.marca, cacheKey]);

  React.useEffect(() => {
    let mounted = true;

    /* Función de refetch reutilizable: declarada al inicio del efecto para que esté
       disponible de forma segura tanto para Realtime (.subscribe / postgres_changes)
       como para el polling activo y los eventos de visibilidad. */
    let pollInFlight = false;
    let pollTickCount = 0;
    let lastGroupMetaHash = (sekCaseRef.current as any)?._groupMetaHash || "";
    let lastPollAt = 0;
    const doPoll = async (forceFullFetch = false) => {
      if (pollInFlight || !mounted) return;
      if (!forceFullFetch && Date.now() - lastPollAt < 1200) return;
      pollInFlight = true;
      pollTickCount++;
      lastPollAt = Date.now();
      try {
        const allKnownGroupIds = Array.from(
          new Set([
            String(targetId),
            ...(initialCaseRef.current._group?.openCaseIds || []),
            ...(sekCaseRef.current._group?.openCaseIds || []),
            ...(initialCaseRef.current._group?.caseIds || []),
            ...(sekCaseRef.current._group?.caseIds || []),
          ].map(String))
        ).slice(-6);

        const curPhoneRaw = String(
          sekCaseRef.current?.customer_phone ||
          (sekCaseRef.current?.cliente as any)?.telefono ||
          ""
        );
        const curDigits = curPhoneRaw.split("@")[0].replace(/[^0-9]/g, "");

        const prevHash = forceFullFetch
          ? ""
          : (lastGroupMetaHash || (sekCaseRef.current as any)?._groupMetaHash || "");

        const baseEstado = String(
          initialCaseRef.current._group?.targetEstado || initialCaseRef.current.estado || ""
        ).toLowerCase();
        const isViewingClosed = (baseEstado === "cerrado" || baseEstado === "resuelto") && containerType === "inbox";
        const ownerEmail = String(
          initialCaseRef.current.assigned_to || sekCaseRef.current?.assigned_to || ""
        ).trim();

        const params = new URLSearchParams({
          mode: "case",
          ids: allKnownGroupIds.join(","),
          force: forceFullFetch ? "1" : "0",
        });
        if (isViewingClosed) {
          params.set("includeOpenSiblings", "0");
        } else {
          if (curDigits.length >= 8) params.set("phone", curDigits.slice(-8));
          if (ownerEmail) params.set("assignedTo", ownerEmail);
        }
        if (prevHash) params.set("hash", prevHash);

        const syncRes = await fetch(`/api/cases/live-sync?${params.toString()}`, {
          cache: "no-store",
        });
        if (!syncRes.ok) return;
        const syncData = await syncRes.json().catch(() => null);
        if (!syncData?.ok || !mounted) return;

        if (!syncData.changed || !Array.isArray(syncData.cases) || syncData.cases.length === 0) {
          if (syncData.hash) {
            lastGroupMetaHash = syncData.hash;
            if (sekCaseRef.current) (sekCaseRef.current as any)._groupMetaHash = syncData.hash;
          }
          return;
        }

        const freshRows = syncData.cases as any[];
        const freshHash = String(syncData.hash || "");
        lastGroupMetaHash = freshHash;

        // Sincronizar nuevos IDs descubiertos en grupo si llegaron
        for (const r of freshRows) {
          const sid = String(r.id);
          for (const g of [sekCaseRef.current?._group, initialCaseRef.current?._group]) {
            if (!g) continue;
            if (Array.isArray(g.caseIds) && !g.caseIds.some((id: any) => String(id) === sid)) {
              g.caseIds = [...g.caseIds, sid];
            }
            if (Array.isArray(g.openCaseIds) && !g.openCaseIds.some((id: any) => String(id) === sid)) {
              g.openCaseIds = [...g.openCaseIds, sid];
            }
          }
        }

        if (isGrouped || freshRows.length > 1) {
          const baseGroupCase = sekCaseRef.current._group
            ? sekCaseRef.current
            : (initialCaseRef.current._group ? initialCaseRef.current : sekCaseRef.current);
          const merged = buildMergedCase(baseGroupCase, freshRows as SekCase[]);
          (merged as any)._groupMetaHash = freshHash;
          setSekCase(merged);
          caseHistoryCache.set(cacheKey, { sekCase: merged, timestamp: Date.now() });

          if (typeof document !== "undefined" && document.visibilityState === "visible") {
            for (const row of freshRows) {
              const hasUnread = Array.isArray(row.histcliente) && row.histcliente.some((m: any) => !m.read_at);
              if (hasUnread) {
                supabase.rpc("mark_histcliente_read", { p_case_id: String(row.id), p_reader_email: agentEmail || undefined }).then(() => {}, () => {});
              }
            }
          }
          return;
        }

        const data = freshRows[0];
        if (data && mounted) {
          setSekCase(prev => {
            const update: any = {
              estado: data.estado,
              assigned_to: data.assigned_to,
              last_message_at: data.last_message_at,
              last_message_preview: data.last_message_preview,
              updated_at: data.updated_at,
              unread_count: data.unread_count,
              _groupMetaHash: freshHash,
              ...(data.marca !== undefined ? { marca: data.marca } : {}),
              ...(data.modelo !== undefined ? { modelo: data.modelo } : {}),
              ...(data.problema !== undefined ? { problema: data.problema } : {}),
              ...(data.resolucion !== undefined ? { resolucion: data.resolucion } : {}),
              ...(data.title ? { title: data.title } : {}),
              ...(data.cliente ? { cliente: data.cliente } : {}),
            };
            if (!(Array.isArray(data.histcliente) && data.histcliente.length === 0 && Array.isArray(prev.histcliente) && prev.histcliente.length > 0)) {
              update.histcliente = data.histcliente;
            }
            if (!(Array.isArray(data.histtecnico) && data.histtecnico.length === 0 && Array.isArray(prev.histtecnico) && prev.histtecnico.length > 0)) {
              update.histtecnico = data.histtecnico;
            }
            const merged = { ...prev, ...update };
            caseHistoryCache.set(cacheKey, { sekCase: merged, timestamp: Date.now() });
            return merged;
          });
          const hasUnread = Array.isArray(data.histcliente) && data.histcliente.some((m: any) => !m.read_at);
          if (hasUnread && typeof document !== "undefined" && document.visibilityState === "visible") {
            try {
              await supabase.rpc("mark_histcliente_read", { p_case_id: String(data.id || targetId), p_reader_email: agentEmail || undefined });
            } catch (err: any) {
              console.error("[chat-view] mark_histcliente_read error:", err?.message || err);
            }
          }
        }
      } catch (e) {
        console.error(`[chat-view] polling error:`, e);
      } finally {
        pollInFlight = false;
      }
    };


    const applyTypingState = (role: "cliente" | "agente", st: string) => {
      if (role === "agente") {
        setAgentTyping(st === "composing" || st === "recording");
        return;
      }
      if (waTypingTimerRef.current) {
        clearTimeout(waTypingTimerRef.current);
        waTypingTimerRef.current = null;
      }
      if (st === "composing" || st === "recording") {
        setClienteTypingMode(st === "recording" ? "recording" : "composing");
        setClienteTyping(true);
        waTypingTimerRef.current = setTimeout(() => {
          setClienteTyping(false);
          waTypingTimerRef.current = null;
        }, 6000);
      } else {
        setClienteTyping(false);
      }
    };

    const applyReceiptFields = (receipt: {
      readMessageId?: string;
      readUpToTime?: string;
      readAt?: string;
      playedMessageId?: string;
      playedAt?: string;
    }) => {
      const upToMs = receipt.readUpToTime ? new Date(String(receipt.readUpToTime)).getTime() : NaN;
      setSekCase(prev => {
        const ht = Array.isArray(prev.histtecnico) ? prev.histtecnico : [];
        let touched = false;
        const nextHt = ht.map((m: any) => {
          if (!m || m.queued) return m;
          const matchPlayed = Boolean(receipt.playedMessageId && receipt.playedAt && m.messageId === receipt.playedMessageId && !m.played_at);
          const matchById = Boolean(receipt.readMessageId && m.messageId === receipt.readMessageId);
          const mTimeMs = m.time ? new Date(String(m.time)).getTime() : NaN;
          const matchByTime = !isNaN(upToMs) && !isNaN(mTimeMs) && mTimeMs <= upToMs + 15000;
          const needsRead = Boolean(receipt.readAt && !m.read_at && (matchById || matchByTime || matchPlayed));
          if (!needsRead && !matchPlayed) return m;
          touched = true;
          return {
            ...m,
            ...(needsRead ? { read_at: receipt.readAt } : {}),
            ...(matchPlayed ? { played_at: receipt.playedAt } : {}),
          };
        });
        if (!touched) return prev;
        const next = { ...prev, histtecnico: nextHt };
        caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
        return next;
      });
    };

    const matchesTypingTarget = (ev: { phone?: string; lid?: string; caseId?: string }) => {
      const groupIds = new Set<string>([
        String(targetId),
        ...((initialCaseRef.current._group?.caseIds || []).map(String)),
        ...((sekCaseRef.current._group?.caseIds || []).map(String)),
      ]);
      if (ev.caseId && groupIds.has(String(ev.caseId))) return true;
      const incomingPhone = String(ev.phone || "").replace(/[^0-9]/g, "");
      const incomingLid = String(ev.lid || "").replace(/[^0-9]/g, "");
      const curCase = sekCaseRef.current as any;
      const curCli = (curCase?.cliente && typeof curCase.cliente === "object") ? curCase.cliente : {};
      const ownRaw = String(curCase?.customer_phone || curCli?.telefono_real || curCli?.telefono || curCli?.phone || "");
      const ownPhone = ownRaw.split("@")[0].replace(/[^0-9]/g, "");
      const lidPhone = String(curCli?.lid || "").split("@")[0].replace(/[^0-9]/g, "");
      if (incomingLid && lidPhone && incomingLid === lidPhone) return true;
      return Boolean(
        incomingPhone &&
        ((ownPhone &&
          (incomingPhone === ownPhone ||
            (incomingPhone.length >= 8 && ownPhone.endsWith(incomingPhone.slice(-8))))) ||
          (lidPhone && incomingPhone === lidPhone))
      );
    };

    const unsubscribeOracle = subscribeOracleRealtime((ev) => {
      if (!mounted) return;
      if (ev.kind === "typing") {
        if (matchesTypingTarget(ev)) {
          applyTypingState(ev.role === "agente" ? "agente" : "cliente", String(ev.state || "").toLowerCase());
        }
        return;
      }
      if (ev.kind === "case_receipt") {
        const groupIds = new Set<string>([
          String(targetId),
          ...((initialCaseRef.current._group?.caseIds || []).map(String)),
          ...((sekCaseRef.current._group?.caseIds || []).map(String)),
        ]);
        if (ev.caseId && groupIds.has(String(ev.caseId))) {
          applyReceiptFields(ev);
        }
      }
    });

    let realtimeHealthy = false;
    const unsubscribeCaseBus = subscribeCasesRealtime(
      supabase,
      async (payload) => {
        if (payload.eventType !== "UPDATE" && payload.eventType !== "INSERT") return;
        if ((payload as any).action === "typing" && (payload as any).typing) {
          const tPayload = (payload as any).typing;
          if (matchesTypingTarget({ phone: tPayload.phone, lid: tPayload.lid, caseId: payload.caseId })) {
            applyTypingState("cliente", String(tPayload.state || "").toLowerCase());
          }
          return;
        }
        const groupIds = new Set<string>([
          String(targetId),
          ...((initialCaseRef.current._group?.caseIds || []).map(String)),
          ...((sekCaseRef.current._group?.caseIds || []).map(String)),
        ]);
        const rowId = String(payload.caseId || (payload.new as any)?.id || (payload.old as any)?.id || "");
        if (!rowId) return;
        if (!groupIds.has(rowId)) {
          if (payload.eventType === "INSERT") {
            const curCase = sekCaseRef.current as any;
            const curEstado = String(curCase?.estado || initialCaseRef.current?._group?.targetEstado || "").toLowerCase();
            if ((curEstado === "cerrado" || curEstado === "resuelto") && !isGrouped) return;

            const newAssigned = String((payload.new as any)?.assigned_to || "").trim().toLowerCase();
            const curAssigned = String(curCase?.assigned_to || "").trim().toLowerCase();
            if (curAssigned && newAssigned && newAssigned !== curAssigned) return;

            const newPhone = String((payload.new as any)?.customer_phone || (payload.new as any)?.cliente?.telefono || "").replace(/[^0-9]/g, "");
            const ownPhone = String(curCase?.customer_phone || curCase?.cliente?.telefono || "").replace(/[^0-9]/g, "");
            const sameCustomer = Boolean(
              newPhone && ownPhone &&
              (newPhone === ownPhone || (newPhone.length >= 8 && ownPhone.endsWith(newPhone.slice(-8))) || (ownPhone.length >= 8 && newPhone.endsWith(ownPhone.slice(-8))))
            );
            if (sameCustomer) {
              for (const g of [sekCaseRef.current?._group, initialCaseRef.current?._group]) {
                if (!g) continue;
                if (Array.isArray(g.caseIds) && !g.caseIds.some((id: any) => String(id) === rowId)) {
                  g.caseIds = [...g.caseIds, rowId];
                }
                if (Array.isArray(g.openCaseIds) && !g.openCaseIds.some((id: any) => String(id) === rowId)) {
                  g.openCaseIds = [...g.openCaseIds, rowId];
                }
              }
              doPoll(true);
            }
          }
          return;
        }

        const newData = (payload.new || {}) as any;
        const prevCase = sekCaseRef.current;

        if ((newData.readMessageId || newData.readUpToTime || newData.playedMessageId) && (newData.readAt || newData.playedAt)) {
          applyReceiptFields({
            readMessageId: newData.readMessageId,
            readUpToTime: newData.readUpToTime,
            readAt: newData.readAt,
            playedMessageId: newData.playedMessageId,
            playedAt: newData.playedAt,
          });
          return;
        }

        if (payload.action === "refresh_history") {
          doPoll(false);
          return;
        }

        if (payload.action === "deltaEntry" && payload.delta?.entry) {
          const { col, entry } = payload.delta;
          setSekCase(prev => {
            const scalarUpdate: any = { ...newData, id: prev.id, _group: prev._group };
            delete scalarUpdate.histcliente;
            delete scalarUpdate.histtecnico;
            delete scalarUpdate.updated_at;
            if (prev.estado === "escalado" && scalarUpdate.estado && ["ia_atendiendo", "pendiente"].includes(scalarUpdate.estado)) {
              delete scalarUpdate.estado;
            }
            if (col === "histcliente") {
              scalarUpdate.histcliente = appendHistEntryUnique(prev.histcliente, entry, rowId);
            } else if (col === "histtecnico") {
              scalarUpdate.histtecnico = appendHistEntryUnique(prev.histtecnico, entry, rowId);
            }
            const next = { ...prev, ...scalarUpdate };
            caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
            return next;
          });

          if (col === "histcliente") {
            if (waTypingTimerRef.current) {
              clearTimeout(waTypingTimerRef.current);
              waTypingTimerRef.current = null;
            }
            setClienteTyping(false);
          }

          if (col === "histcliente" && !entry.read_at && typeof document !== "undefined" && document.visibilityState === "visible") {
            supabase.rpc("mark_histcliente_read", { p_case_id: String(rowId), p_reader_email: agentEmail || undefined }).then(() => {}, () => {});
          }
          return;
        }

        const msgTimeChanged = Boolean(newData.last_message_at && toEpochMs(newData.last_message_at) !== toEpochMs(prevCase?.last_message_at));

        let hasInlineHistory = false;
        setSekCase(prev => {
          const update: any = { ...newData, id: prev.id, _group: prev._group };
          const tagEntries = (arr: any[]) =>
            arr.map((e: any) => (e && typeof e === "object" && e._sourceCaseId === undefined ? { ...e, _sourceCaseId: rowId } : e));

          if (Array.isArray(newData.histcliente) && !(newData.histcliente.length === 0 && Array.isArray(prev.histcliente) && prev.histcliente.length > 0)) {
            hasInlineHistory = true;
            const otherCliente = isGrouped && Array.isArray(prev.histcliente)
              ? prev.histcliente.filter((e: any) => e?._sourceCaseId && String(e._sourceCaseId) !== rowId)
              : [];
            update.histcliente = [...otherCliente, ...tagEntries(newData.histcliente)];
          } else {
            delete update.histcliente;
          }

          if (Array.isArray(newData.histtecnico) && !(newData.histtecnico.length === 0 && Array.isArray(prev.histtecnico) && prev.histtecnico.length > 0)) {
            hasInlineHistory = true;
            const otherTecnico = isGrouped && Array.isArray(prev.histtecnico)
              ? prev.histtecnico.filter((e: any) => e?._sourceCaseId && String(e._sourceCaseId) !== rowId)
              : [];
            update.histtecnico = [...otherTecnico, ...tagEntries(newData.histtecnico)];
          } else {
            delete update.histtecnico;
          }

          // Proteger estado escalado
          if (prev.estado === "escalado" && update.estado && ["ia_atendiendo", "pendiente"].includes(update.estado)) {
            delete update.estado;
          }
          const next = { ...prev, ...update };
          caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
          return next;
        });

        // Solo si llegó un mensaje nuevo real sin payload inline ni acción meta pura, consultar la BD
        if (msgTimeChanged && !hasInlineHistory && payload.action !== "meta") {
          doPoll(true);
        }
      },
      (status) => {
        if (!mounted) return;
        if (status === "SUBSCRIBED") {
          realtimeHealthy = true;
          doPoll(false);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          realtimeHealthy = false;
          doPoll(false);
        }
      }
    );

    /* Presence en Supabase solo para widget embebido externo (WhatsApp/Web interno usa Oracle SSE) */
    const isWidgetCase = String(sekCaseRef.current?.canal || initialCaseRef.current?.canal || "").toLowerCase() === "widget";
    let presenceCh: ReturnType<typeof supabase.channel> | null = null;
    if (isWidgetCase) {
      const widgetCh = supabase.channel(`wgt-t-${targetId}`, { config: { presence: { key: "agent" } } });
      widgetCh
        .on("presence", { event: "sync" }, () => {
          const state = widgetCh.presenceState<{ role: string; typing: boolean }>();
          const entries = Object.values(state).flat();
          setClienteTyping(entries.some((e: any) => e.role === "cliente" && e.typing));
          setAgentTyping(entries.some((e: any) => e.role === "agente" && e.typing));
        })
        .subscribe();
      presenceCh = widgetCh;
    }
    presenceChannelRef.current = presenceCh;

    /* Polling adaptativo de respaldo: 120s si Realtime está activo, 15s si falla; omitido en casos cerrados */
    const poll = setInterval(() => {
      if (!isTabVisible()) return;
      const est = String(sekCaseRef.current?.estado || initialCaseRef.current?.estado || "").toLowerCase();
      if (est === "cerrado" || est === "resuelto") return;
      const minGap = realtimeHealthy ? 120000 : 15000;
      if (Date.now() - lastPollAt < minGap) return;
      doPoll(false);
    }, 10000);

    /* Refetch rápido al volver a la pestaña/móvil o reconectar la red */
    const handleVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      const est = String(sekCaseRef.current?.estado || initialCaseRef.current?.estado || "").toLowerCase();
      const initEst = String(initialCaseRef.current?.estado || "").toLowerCase();
      if ((est === "cerrado" || est === "resuelto") && est === initEst) return;
      if (Date.now() - lastPollAt < 4000) return;
      doPoll(false);
    };
    const handleReconnected = () => {
      doPoll(false);
    };
    const handlePollDirty = (e: Event) => {
      const dirtyIds = (e as CustomEvent)?.detail?.caseIds;
      if (!Array.isArray(dirtyIds) || dirtyIds.length === 0) return;
      const groupIds = new Set<string>([
        String(targetId),
        ...((initialCaseRef.current._group?.caseIds || []).map(String)),
        ...((sekCaseRef.current._group?.caseIds || []).map(String)),
      ]);
      if (dirtyIds.some((id: any) => groupIds.has(String(id)))) {
        doPoll(false);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleVisibility);
    window.addEventListener("pageshow", handleVisibility);
    window.addEventListener("online", handleReconnected);
    window.addEventListener("cases_realtime_reconnected", handleReconnected);
    window.addEventListener("sek-case-poll-dirty", handlePollDirty);

    // Marcar mensajes del cliente como leídos al abrir el chat SOLO si hay mensajes no leídos
    const hasUnreadInitial =
      (Number(initialCaseRef.current.unread_count) || 0) > 0 ||
      (Array.isArray(initialCaseRef.current.histcliente) && initialCaseRef.current.histcliente.some((m: any) => !m.read_at));
    if (hasUnreadInitial) {
      (async () => {
        try {
          await supabase.rpc("mark_histcliente_read", { p_case_id: String(targetId), p_reader_email: agentEmail || undefined });
        } catch (err: any) {
          console.error("[chat-view] mark_histcliente_read (open) error:", err?.message || err);
        }
      })();
    }

    return () => {
      mounted = false;
      clearInterval(poll);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleVisibility);
      window.removeEventListener("pageshow", handleVisibility);
      window.removeEventListener("online", handleReconnected);
      window.removeEventListener("cases_realtime_reconnected", handleReconnected);
      window.removeEventListener("sek-case-poll-dirty", handlePollDirty);
      unsubscribeCaseBus();
      unsubscribeOracle();
      if (waTypingTimerRef.current) {
        clearTimeout(waTypingTimerRef.current);
        waTypingTimerRef.current = null;
      }
      if (presenceCh) supabase.removeChannel(presenceCh);
    };
  }, [targetId, supabase, isGrouped]);

  const prevScrollCacheKeyRef = React.useRef<string>("");
  const prevMsgCountRef = React.useRef<number>(0);
  React.useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const caseChanged = prevScrollCacheKeyRef.current !== cacheKey;
    const isInitialFill = prevMsgCountRef.current === 0 && messages.length > 0;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const lastMsg = messages[messages.length - 1];
    const isOwnNewMessage = Boolean(lastMsg && (lastMsg.source === "tecnico" || lastMsg.status === "pending"));
    if (caseChanged || isInitialFill || distanceFromBottom < 260 || isOwnNewMessage) {
      el.scrollTop = el.scrollHeight;
    }
    prevScrollCacheKeyRef.current = cacheKey;
    prevMsgCountRef.current = messages.length;
  }, [messages.length, cacheKey]);

  /* Detectar cierre del MISMO caso → mostrar modal de calificación (ignorar cambios de targetId por reasignación) */
  const prevEstadoRef = React.useRef<string>("");
  const prevTargetIdRef = React.useRef<string>(String(targetId));
  const modalShownRef = React.useRef(false);
  React.useEffect(() => {
    const currTargetId = String(targetId);
    const curr = (sekCase.estado || "").toLowerCase();
    // Si cambió el caso objetivo del grupo (ej. al reasignar el caso abierto, el grupo pasa a apuntar a un caso histórico cerrado del mismo teléfono), resetear referencia sin abrir modal
    if (prevTargetIdRef.current !== currTargetId) {
      prevTargetIdRef.current = currTargetId;
      prevEstadoRef.current = curr;
      modalShownRef.current = false;
      return;
    }
    const prev = prevEstadoRef.current.toLowerCase();
    const isFinal = (s: string) => s === "cerrado" || s === "resuelto" || s === "calificacion_pendiente";
    const isAssignedToOther = Boolean(
      sekCase.assigned_to &&
      agentEmail &&
      sekCase.assigned_to.toLowerCase() !== agentEmail.toLowerCase()
    );

    // prev === "" → carga inicial, no disparar
    // Solo disparar si el MISMO caso cambió de un estado no-final a final, sigue asignado a este agente y aún no fue calificado
    const alreadyRated =
      hasExistingAgentRating(sekCase.cliente) ||
      hasExistingAgentRating(initialCaseRef.current?.cliente);
    if (prev !== "" && !isFinal(prev) && isFinal(curr) && !modalShownRef.current && !isAssignedToOther) {
      if (agentRatingConfigRef.current.enabled && !alreadyRated) {
        modalShownRef.current = true;
        setShowRatingModal(true);
      } else {
        modalShownRef.current = true;
      }
    }
    // Si el caso se reabrió, resetear para que pueda volver a dispararse (solo si aún no está calificado)
    if (!isFinal(curr)) modalShownRef.current = false;
    prevEstadoRef.current = curr;
  }, [sekCase.estado, targetId, sekCase.assigned_to, agentEmail]);

  async function tryLocalRelaySend(job: {
    id?: string | null;
    case_id?: string | number | null;
    to?: string | null;
    text?: string;
    mediaUrl?: string;
    mediaType?: string;
    fileName?: string;
    matchContent?: string;
  }): Promise<{ ok: boolean; messageId?: string | null } | null> {
    const fallbackPhone = String(
      job.to ||
      (sekCase as any)?.customer_phone ||
      (sekCase?.cliente as any)?.telefono_real ||
      (sekCase?.cliente as any)?.telefono ||
      ""
    )
      .replace(/@(s\.whatsapp\.net|lid|g\.us)$/i, "")
      .replace(/\D/g, "");
    const resolvedTo = fallbackPhone.length === 8 ? `506${fallbackPhone}` : fallbackPhone;
    if (!resolvedTo || resolvedTo.length < 8) return null;

    try {
      const res = await fetch("http://127.0.0.1:28082/send-local", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: job.id || undefined,
          case_id: job.case_id ? String(job.case_id) : "",
          to: resolvedTo,
          ...(job.text ? { text: job.text } : {}),
          ...(job.mediaUrl ? { mediaUrl: job.mediaUrl } : {}),
          ...(job.mediaType ? { mediaType: job.mediaType } : {}),
          ...(job.fileName ? { fileName: job.fileName } : {}),
          ...(job.matchContent ? { matchContent: job.matchContent } : {}),
        }),
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) return null;
      const d = await res.json().catch(() => ({}));
      if (d?.ok) {
        return { ok: true, messageId: d.messageId || null };
      }
    } catch {
      // Silencioso si el navegador no está en el equipo anfitrión local
    }
    return null;
  }

  async function send(overrideContent?: string, mediaUrl?: string, mediaType?: string, fileName?: string, skipWhatsApp?: boolean, externalMessageId?: string | null, externalQueued?: boolean) {
    const body = (overrideContent ?? draft).trim();
    if ((!body && !mediaUrl) || sendingRef.current || !agentEmail) return;
    sendingRef.current = true;
    setSending(true);
    const isNota = mode === "nota" && !overrideContent;
    console.log("[DEBUG send] agentName:", agentName, "agentEmail:", agentEmail);
    const entry: SekHistEntry = {
      role: isNota ? "nota" : "tecnico",
      time: new Date().toISOString(),
      content: body || (fileName ?? "Archivo adjunto"),
      author: agentName || agentEmail,
      ...(externalMessageId ? { messageId: externalMessageId, fromMe: true } : {}),
      ...(externalQueued ? { queued: true } : {}),
      ...(mediaUrl ? { mediaUrl, mediaType, fileName } : {}),
      ...(replyTo && !isNota ? {
        replyTo: {
          content: replyTo.content?.slice(0, 200) || "",
          author: replyTo.authorName || "Cliente",
          messageId: replyTo.messageId || undefined,
          fromMe: replyTo.fromMe ?? false,
        }
      } : {}),
    };
    console.log("[DEBUG send] entry.author:", entry.author);
    const optimisticMsg: UnifiedMessage = {
      id: `temp-${Date.now()}`,
      source: isNota ? "nota" : "tecnico",
      content: entry.content,
      time: entry.time,
      authorName: entry.author as string,
      status: "pending",
      mediaUrl, mediaType, fileName
    };
    setPendingOptimistic(prev => [...prev, optimisticMsg]);
    if (!overrideContent) {
      setDraft("");
      const ta = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensaje"]');
      if (ta) ta.style.height = "auto";
    }

    try {
      const isWhatsApp = String(sekCase.canal || "").toLowerCase() === "whatsapp";

      // Actualizar estado del caso (re-abrir, auto-aceptar, etc.)
      const updates: Record<string, unknown> = {};
      const targetCerrado = String(sekCase.estado || "").toLowerCase() === "cerrado" || String(sekCase.estado || "").toLowerCase() === "resuelto";
      if (targetCerrado && !isNota) {
        updates.estado = "abierto";
        updates.assigned_to = sekCase.assigned_to || agentEmail;
        updates.accepted_at = sekCase.accepted_at || new Date().toISOString();
        updates.closed_at = null;
        const sendTags: string[] = Array.isArray(sekCase.tags) ? sekCase.tags : [];
        if (!sendTags.some(t => String(t).toLowerCase() === "re-open")) {
          updates.tags = [...sendTags, "re-open"];
        }
      }
      if (!isNota && !sekCase.accepted_at) {
        updates.accepted_at = new Date().toISOString();
        updates.estado = "abierto";
        updates.assigned_to = agentEmail;
      }
      if (Object.keys(updates).length > 0) {
        try {
          await supabase.from("sek_cases").update(updates).eq("id", targetId);
          await Promise.race([
            emitCaseBroadcastClient({
              eventType: "UPDATE",
              action: "meta",
              caseId: String(targetId),
              new: { id: targetId, ...(updates as Record<string, any>) },
            }),
            new Promise<void>(r => setTimeout(r, 350)),
          ]);
        } catch (upErr) {
          console.warn("[send] No se pudo actualizar estado previo del caso:", upErr);
        }
      }

      if (Object.keys(updates).length > 0) {
        setSekCase(prev => ({
          ...prev,
          ...(updates.estado ? { estado: updates.estado as any } : {}),
          ...(updates.assigned_to ? { assigned_to: updates.assigned_to as string } : {}),
          ...(updates.accepted_at ? { accepted_at: updates.accepted_at as string } : {}),
          ...(updates.tags ? { tags: updates.tags as any } : {}),
        }));
      }
      if ((targetCerrado || containerType === "soporte-avanzado") && !isNota) {
        router.push(`/mi-gestion?c=${targetId}`);
      }

      if (!isNota && isWhatsApp && !skipWhatsApp) {
        // FLUJO WHATSAPP: enviar a WhatsApp PRIMERO.
        // /api/evolution/send envía a WhatsApp y, solo si confirma,
        // guarda en la BD con el ID real de WhatsApp.
        // Si WhatsApp falla, no se guarda nada en la BD.
        const sendPayload = JSON.stringify({
          case_id: targetId,
          text: body || undefined,
          mediaUrl: mediaUrl || undefined,
          mediaType: mediaType || undefined,
          fileName: fileName || undefined,
          entry: entry as any,
          quotedMessageId: replyTo?.messageId || undefined,
          quotedText: replyTo?.content?.slice(0, 200) || undefined,
          quotedFromMe: replyTo?.fromMe ?? false,
        });
        let res: Response;
        try {
          res = await fetch("/api/evolution/send", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: sendPayload,
          });
          if (res.status >= 500) {
            await new Promise(r => setTimeout(r, 800));
            res = await fetch("/api/evolution/send", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: sendPayload,
            });
          }
        } catch {
          await new Promise(r => setTimeout(r, 800));
          res = await fetch("/api/evolution/send", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: sendPayload,
          });
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const localDelivered = await tryLocalRelaySend({
            case_id: targetId,
            text: body || undefined,
            mediaUrl: mediaUrl || undefined,
            mediaType: mediaType || undefined,
            fileName: fileName || undefined,
          });
          if (localDelivered?.ok) {
            const finalLocalEntry: Record<string, any> = {
              ...entry,
              ...(localDelivered.messageId ? { messageId: localDelivered.messageId } : {}),
              fromMe: true,
            };
            await supabase.rpc("sek_append_hist", {
              p_case_id: String(targetId),
              p_entry: finalLocalEntry as any,
              p_col: "histtecnico",
              p_preview: (body || fileName || "").slice(0, 200),
            });
            emitCaseBroadcastClient({
              eventType: "UPDATE",
              action: "deltaEntry",
              caseId: String(targetId),
              new: {
                id: targetId,
                last_message_at: finalLocalEntry.time || new Date().toISOString(),
                last_message_preview: (body || fileName || "").slice(0, 200),
              },
              delta: { col: "histtecnico", entry: finalLocalEntry },
            });
            setPendingOptimistic(prev => prev.filter(m => m.id !== optimisticMsg.id));
            setSekCase(prev => {
              const prevHt = Array.isArray(prev.histtecnico) ? prev.histtecnico : [];
              const alreadyHas = localDelivered.messageId && prevHt.some((m: any) => m?.messageId === localDelivered.messageId);
              const next = {
                ...prev,
                histtecnico: alreadyHas ? prevHt : [...prevHt, { ...finalLocalEntry, _sourceCaseId: targetId } as any],
              };
              caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
              return next;
            });
            return;
          }
          setPendingOptimistic(prev => prev.map(m => m.id === optimisticMsg.id ? { ...m, status: "error" } : m));
          toast.error("No se entregó a WhatsApp", { description: data.error || "Evolution API falló" });
          return;
        }
        // WhatsApp confirmó o quedó en cola de envío local. Si quedó en cola, intentar entrega local inmediata.
        let wasQueued = Boolean(data?.queued);
        let resolvedMsgId = data?.messageId || data?.id || null;
        if (wasQueued) {
          const localDelivered = await tryLocalRelaySend({
            id: resolvedMsgId,
            case_id: targetId,
            to: data?.to,
            text: body || undefined,
            mediaUrl: mediaUrl || undefined,
            mediaType: mediaType || undefined,
            fileName: fileName || undefined,
          });
          if (localDelivered?.ok) {
            wasQueued = false;
            if (localDelivered.messageId) resolvedMsgId = localDelivered.messageId;
          }
        }
        setPendingOptimistic(prev => prev.filter(m => m.id !== optimisticMsg.id));
        if (wasQueued) {
          toast.info("Mensaje en cola de entrega WhatsApp", { description: "Se entregará automáticamente al restablecer conexión local." });
        }
        setSekCase(prev => {
          const prevHt = Array.isArray(prev.histtecnico) ? prev.histtecnico : [];
          const finalSentEntry = { ...entry, ...(resolvedMsgId ? { messageId: resolvedMsgId } : {}), ...(wasQueued ? { queued: true } : { queued: false }), fromMe: true, _sourceCaseId: targetId };
          const alreadyHas = resolvedMsgId && prevHt.some((m: any) => m?.messageId === resolvedMsgId);
          const next = {
            ...prev,
            histtecnico: alreadyHas ? prevHt : [...prevHt, finalSentEntry as any],
          };
          caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
          return next;
        });
      } else {
        // FLUJO NO-WHATSAPP (notas, widget, o archivo ya enviado por send-base64): guardar en BD directamente.
        let mergedExisting = false;
        if (skipWhatsApp && isWhatsApp && (externalMessageId || fileName)) {
          const { data: freshRow } = await supabase.from("sek_cases").select("histtecnico").eq("id", targetId).maybeSingle();
          const currHist = Array.isArray(freshRow?.histtecnico) ? [...freshRow.histtecnico] : [];
          const dupIdx = currHist.findIndex((m: any) => {
            if (externalMessageId && m?.messageId === externalMessageId) return true;
            if (fileName && m?.fileName === fileName) {
              const tMs = m?.time ? new Date(m.time).getTime() : 0;
              if (Math.abs(Date.now() - tMs) < 90000) return true;
            }
            return false;
          });
          if (dupIdx >= 0) {
            currHist[dupIdx] = {
              ...currHist[dupIdx],
              author: entry.author,
              content: entry.content,
              mediaUrl: entry.mediaUrl || currHist[dupIdx].mediaUrl,
              mediaType: entry.mediaType || currHist[dupIdx].mediaType,
              fileName: entry.fileName || currHist[dupIdx].fileName,
              messageId: externalMessageId || currHist[dupIdx].messageId,
              ...(externalQueued ? { queued: true } : { queued: false }),
              fromMe: true,
            };
            await supabase.from("sek_cases").update({ histtecnico: currHist }).eq("id", targetId);
            mergedExisting = true;
          }
        }
        if (!mergedExisting) {
          const { error: appendErr } = await supabase.rpc("sek_append_hist", {
            p_case_id: String(targetId),
            p_entry: entry as any,
            p_col: "histtecnico",
            p_preview: (body || fileName || "").slice(0, 200),
          });
          if (appendErr) throw appendErr;
          emitCaseBroadcastClient({
            eventType: "UPDATE",
            action: "deltaEntry",
            caseId: String(targetId),
            new: {
              id: targetId,
              last_message_at: entry.time,
              last_message_preview: (body || fileName || "").slice(0, 200),
            },
            delta: { col: "histtecnico", entry: entry as any },
          });
        } else {
          emitCaseBroadcastClient({
            eventType: "UPDATE",
            action: "refresh_history",
            caseId: String(targetId),
            new: { id: targetId, updated_at: new Date().toISOString() },
          });
        }
        setPendingOptimistic(prev => prev.filter(m => m.id !== optimisticMsg.id));
        setSekCase(prev => {
          const prevHt = Array.isArray(prev.histtecnico) ? prev.histtecnico : [];
          const nextEntry = { ...entry, ...(externalQueued ? { queued: true } : {}), _sourceCaseId: targetId } as any;
          const alreadyHas = nextEntry.messageId && prevHt.some((m: any) => m?.messageId === nextEntry.messageId);
          const next = {
            ...prev,
            histtecnico: alreadyHas ? prevHt : [...prevHt, nextEntry],
          };
          caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
          return next;
        });
      }
    } catch (e: any) {
      toast.error("No se pudo enviar", { description: (e as any)?.message });
      setPendingOptimistic(prev => prev.map(m => m.id === optimisticMsg.id ? { ...m, status: "error" } : m));
    } finally {
      sendingRef.current = false;
      setSending(false);
      setReplyTo(null);
      if (!isNota) {
        // Mensajería se trackea por tiempo en caso via use-activity-tracker
      }
    }
  }

  const tryLocalRelaySendRef = React.useRef(tryLocalRelaySend);
  tryLocalRelaySendRef.current = tryLocalRelaySend;

  // Reintentar envío a WhatsApp de un mensaje que falló
  const retrySend = React.useCallback(async (msg: UnifiedMessage) => {
    if (!sekCaseRef.current) return;
    setPendingOptimistic(prev => prev.map(m => m.id === msg.id ? { ...m, status: "pending" } : m));
    try {
      const retryEntry = {
        role: "tecnico",
        time: new Date().toISOString(),
        content: msg.content || "",
        author: agentName || agentEmail,
        ...(msg.mediaUrl ? { mediaUrl: msg.mediaUrl, mediaType: msg.mediaType, fileName: msg.fileName } : {}),
      };
      const res = await fetch("/api/evolution/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          case_id: targetId,
          text: msg.content || undefined,
          mediaUrl: msg.mediaUrl || undefined,
          mediaType: msg.mediaType || undefined,
          fileName: msg.fileName || undefined,
          entry: retryEntry,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPendingOptimistic(prev => prev.map(m => m.id === msg.id ? { ...m, status: "error" } : m));
        toast.error("No se entregó a WhatsApp", { description: data.error || "Evolution API falló" });
      } else {
        let wasQueued = Boolean(data?.queued);
        let resolvedMsgId = data?.messageId || data?.id || null;
        if (wasQueued) {
          const localDelivered = await tryLocalRelaySendRef.current({
            id: resolvedMsgId,
            case_id: targetId,
            to: data?.to,
            text: msg.content || undefined,
            mediaUrl: msg.mediaUrl || undefined,
            mediaType: msg.mediaType || undefined,
            fileName: msg.fileName || undefined,
          });
          if (localDelivered?.ok) {
            wasQueued = false;
            if (localDelivered.messageId) resolvedMsgId = localDelivered.messageId;
          }
        }
        setPendingOptimistic(prev => prev.filter(m => m.id !== msg.id));
        setSekCase(prev => {
          const prevHt = Array.isArray(prev.histtecnico) ? prev.histtecnico : [];
          const nextEntry = {
            ...retryEntry,
            ...(resolvedMsgId ? { messageId: resolvedMsgId } : {}),
            ...(wasQueued ? { queued: true } : { queued: false }),
            fromMe: true,
            _sourceCaseId: targetId,
          } as any;
          const alreadyHas = resolvedMsgId && prevHt.some((m: any) => m?.messageId === resolvedMsgId);
          const next = {
            ...prev,
            histtecnico: alreadyHas ? prevHt : [...prevHt, nextEntry],
          };
          caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
          return next;
        });
        toast.success(wasQueued ? "Mensaje en cola de envío WhatsApp" : "Mensaje enviado");
      }
    } catch (err) {
      console.error("Retry send failed:", err);
      setPendingOptimistic(prev => prev.map(m => m.id === msg.id ? { ...m, status: "error" } : m));
      toast.error("Error de red al reintentar");
    }
  }, [agentName, agentEmail, targetId, cacheKey]);

  const handleHikvisionInspect = React.useCallback((url: string, name?: string) => {
    setHikvisionInspector({
      isOpen: true,
      fileUrl: url,
      fileName: name,
    });
  }, []);

  const handleReplyMessage = React.useCallback((msg: UnifiedMessage) => {
    setReplyTo(msg);
    setMode("reply");
    setTimeout(() => {
      const ta = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensaje"]');
      if (ta) ta.focus();
    }, 50);
  }, []);

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => { if (e.data.size > 0) audioChunksRef.current.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        if (recordingTimerRef.current) { clearInterval(recordingTimerRef.current); recordingTimerRef.current = null; }
        const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
        if (blob.size < 1000) { setIsRecording(false); setRecordingTime(0); return; }
        const url = URL.createObjectURL(blob);
        setAudioPreview(url);
        setAudioPreviewName(`nota-voz-${Date.now()}.webm`);
        setIsRecording(false);
        setRecordingTime(0);
      };
      rec.start();
      mediaRecRef.current = rec;
      setIsRecording(true);
      setRecordingTime(0);
      recordingTimerRef.current = setInterval(() => {
        setRecordingTime(t => t + 1);
      }, 1000);
    } catch (err: any) {
      console.warn("[startRecording] Error de acceso a micrófono:", err);
      const isBlocked = err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError";
      toast.error(
        isBlocked
          ? "Micrófono bloqueado por el navegador o antivirus"
          : "No se pudo acceder al micrófono",
        {
          description: isBlocked
            ? "Revisa el candado en la barra de direcciones o la protección de privacidad de tu antivirus."
            : (err?.message || "Comprueba que el micrófono esté conectado."),
          duration: 6000,
        }
      );
    }
  }

  function stopRecording() {
    mediaRecRef.current?.stop();
    mediaRecRef.current = null;
  }

  function cancelRecording() {
    if (recordingTimerRef.current) { clearInterval(recordingTimerRef.current); recordingTimerRef.current = null; }
    mediaRecRef.current?.stop();
    mediaRecRef.current = null;
    setIsRecording(false);
    setRecordingTime(0);
  }

  function cancelAudioPreview() {
    if (audioPreview) URL.revokeObjectURL(audioPreview);
    setAudioPreview(null);
    setAudioPreviewName(null);
  }

  async function sendAudioPreview() {
    if (!audioPreview || !audioPreviewName) return;
    try {
      const res = await fetch(audioPreview);
      const blob = await res.blob();
      const file = new File([blob], audioPreviewName, { type: "audio/webm" });
      setUploadingFile(true);
      const path = `cases/${targetId}/${file.name}`;
      const { error: upErr } = await supabase.storage.from("attachments").upload(path, file, { upsert: true, contentType: file.type || "audio/webm" });
      if (upErr) throw upErr;
      const { data: urlData } = supabase.storage.from("attachments").getPublicUrl(path);
      await send("", urlData.publicUrl, file.type, file.name);
      cancelAudioPreview();
    } catch (err: any) {
      toast.error("Error al subir audio", { description: err?.message });
    } finally { setUploadingFile(false); }
  }

  async function startVideoRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 480, height: 480 }, audio: true });
      videoChunksRef.current = [];
      const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus") ? "video/webm;codecs=vp9,opus" : MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus") ? "video/webm;codecs=vp8,opus" : "video/webm" });
      rec.ondataavailable = (e) => { if (e.data.size > 0) videoChunksRef.current.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        if (videoTimerRef.current) { clearInterval(videoTimerRef.current); videoTimerRef.current = null; }
        const blob = new Blob(videoChunksRef.current, { type: "video/webm" });
        if (blob.size < 5000) { setIsRecordingVideo(false); setRecordingVideoTime(0); return; }
        const url = URL.createObjectURL(blob);
        setVideoPreview(url);
        setVideoPreviewName(`nota-video-${Date.now()}.webm`);
        setIsRecordingVideo(false);
        setRecordingVideoTime(0);
      };
      rec.start();
      videoRecRef.current = rec;
      setIsRecordingVideo(true);
      setRecordingVideoTime(0);
      videoTimerRef.current = setInterval(() => {
        setRecordingVideoTime(t => t + 1);
      }, 1000);
    } catch (err: any) { toast.error("No se pudo acceder a la c\u00e1mara", { description: err?.message }); }
  }

  function stopVideoRecording() {
    videoRecRef.current?.stop();
    videoRecRef.current = null;
  }

  function cancelVideoRecording() {
    if (videoTimerRef.current) { clearInterval(videoTimerRef.current); videoTimerRef.current = null; }
    videoRecRef.current?.stop();
    videoRecRef.current = null;
    setIsRecordingVideo(false);
    setRecordingVideoTime(0);
  }

  function cancelVideoPreview() {
    if (videoPreview) URL.revokeObjectURL(videoPreview);
    setVideoPreview(null);
    setVideoPreviewName(null);
  }

  async function sendVideoPreview() {
    if (!videoPreview || !videoPreviewName) return;
    try {
      const res = await fetch(videoPreview);
      const blob = await res.blob();
      const file = new File([blob], videoPreviewName, { type: "video/webm" });
      setUploadingFile(true);
      const path = `cases/${targetId}/${file.name}`;
      const { error: upErr } = await supabase.storage.from("attachments").upload(path, file, { upsert: true, contentType: file.type || "video/webm" });
      if (upErr) throw upErr;
      const { data: urlData } = supabase.storage.from("attachments").getPublicUrl(path);
      await send("", urlData.publicUrl, file.type, file.name);
      cancelVideoPreview();
    } catch (err: any) {
      toast.error("Error al subir video", { description: err?.message });
    } finally { setUploadingFile(false); }
  }

  async function uploadToDriveAndSend(fileToUpload: File, reason?: string) {
    const isWhatsApp = String(sekCase.canal || "").toLowerCase() === "whatsapp";
    setUploadingFile(true);
    toast.info(reason ? `${reason}. Subiendo a Google Drive para entrega inmediata...` : "Subiendo archivo a Google Drive...", {
      description: `"${fileToUpload.name}" (${(fileToUpload.size / 1024 / 1024).toFixed(1)} MB). Generando enlace de descarga...`,
    });
    try {
      // 1. Inicializar sesión de subida en el servidor (el servidor gestiona OAuth y permisos de forma 100% segura)
      const initRes = await fetch("/api/drive-init", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: fileToUpload.name,
          fileSize: fileToUpload.size,
          mimeType: fileToUpload.type || "application/octet-stream",
        }),
      });
      if (!initRes.ok) {
        const d = await initRes.json().catch(() => ({}));
        throw new Error(d.error || `Error iniciando subida a Drive (${initRes.status})`);
      }
      const { uploadUrl } = await safeReadJson<{ uploadUrl?: string }>(initRes, "Error iniciando subida a Drive");
      if (!uploadUrl) throw new Error("No se obtuvo URL de subida de Google Drive");

      // 2. Subir el archivo en chunks de 8MB directamente a Google
      const chunkSize = 8 * 1024 * 1024;
      let start = 0;
      let fileId = "";
      while (start < fileToUpload.size) {
        const end = Math.min(start + chunkSize - 1, fileToUpload.size - 1);
        const chunk = fileToUpload.slice(start, end + 1);
        const uploadRes = await fetch(uploadUrl, {
          method: "PUT",
          headers: {
            "Content-Range": `bytes ${start}-${end}/${fileToUpload.size}`,
            "Content-Length": String(end - start + 1),
            "Content-Type": fileToUpload.type || "application/octet-stream",
          },
          body: chunk,
        });
        if (uploadRes.status === 308) {
          const range = uploadRes.headers.get("Range");
          if (range) {
            const match = range.match(/bytes=\d+-(\d+)/);
            if (match) start = parseInt(match[1], 10) + 1;
            else start = end + 1;
          } else {
            start = end + 1;
          }
          continue;
        }
        if (uploadRes.status === 200 || uploadRes.status === 201) {
          const data = await safeReadJson<{ id: string }>(uploadRes, "Error confirmando subida a Drive");
          fileId = data.id;
          break;
        }
        if (!uploadRes.ok) throw new Error(`Error en subida: ${await uploadRes.text()}`);
        start = end + 1;
      }
      if (!fileId) throw new Error("Subida completada sin fileId");

      // 3. Registrar en BD y asignar permisos públicos desde el servidor
      const regRes = await fetch("/api/drive-register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileId,
          fileName: fileToUpload.name,
          mimeType: fileToUpload.type || "application/octet-stream",
          fileSize: fileToUpload.size,
          caseId: String(targetId),
          agentEmail,
        }),
      });
      const regData = await regRes.json().catch(() => ({}));
      const shareableLink = regData.shareableLink || `https://drive.google.com/file/d/${fileId}/view?usp=sharing`;

      const driveMsg = `Estimado cliente:\n\nA continuación, le compartimos el enlace para la descarga directa del archivo solicitado:\n\n${shareableLink}\n\nPor favor, tenga en cuenta que el enlace permanecerá activo durante las próximas 2 horas.\n\nSi requiere cualquier otra asistencia, con gusto estaremos para ayudarle.`;

      // Registrar en histtecnico PRIMERO (para que persistMessageId lo encuentre)
      await send(driveMsg, undefined, undefined, undefined, true);

      let wasQueued = false;
      if (isWhatsApp) {
        // Enviar el mensaje con el enlace por WhatsApp
        const sendRes = await fetch("/api/evolution/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            case_id: String(targetId),
            text: driveMsg,
          }),
        });
        if (!sendRes.ok) {
          const d = await sendRes.json().catch(() => ({}));
          throw new Error(d.error || `Error enviando a WhatsApp ${sendRes.status}`);
        }
        const d = await sendRes.json().catch(() => ({}));
        wasQueued = Boolean(d?.queued);
        if (wasQueued) {
          const localDelivered = await tryLocalRelaySend({
            id: d?.messageId || d?.id || null,
            case_id: targetId,
            to: d?.to,
            text: driveMsg,
            matchContent: driveMsg,
          });
          if (localDelivered?.ok) {
            wasQueued = false;
          }
        }
      }

      toast.success(
        wasQueued
          ? "Archivo subido a Google Drive y enlace en cola de entrega WhatsApp"
          : "Archivo subido a Google Drive y enlace compartido con el cliente"
      );
    } catch (err: any) {
      console.error("[uploadToDriveAndSend] Error:", err);
      toast.error("Error al subir archivo a Google Drive", { description: err?.message });
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const rawFile = e.target.files?.[0];
    if (!rawFile || !agentEmail) return;

    const file = await compressImageIfApplicable(rawFile);

    const isWhatsApp = String(sekCase.canal || "").toLowerCase() === "whatsapp";
    const MAX_DRIVE_MB = 5120; // 5 GB tope para Google Drive
    const WPP_AUTO_DRIVE_THRESHOLD = 25 * 1024 * 1024; // 25 MB: umbral óptimo de entrega rápida
    const BLOCKED_WPP_EXTENSIONS = ["exe", "msi", "bat", "cmd", "scr", "vbs", "ps1", "reg", "iso"];
    const fileExt = (file.name.split(".").pop() || "").toLowerCase();
    const isBlockedExt = BLOCKED_WPP_EXTENSIONS.includes(fileExt);

    if (file.size > MAX_DRIVE_MB * 1024 * 1024) {
      toast.error(`El archivo excede el límite máximo de ${MAX_DRIVE_MB / 1024} GB`, {
        description: `"${file.name}" pesa ${(file.size / 1024 / 1024).toFixed(1)} MB.`,
      });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    // Detección automática instantánea:
    // Si supera 25 MB o es un ejecutable/instalador bloqueado por WhatsApp, va directamente a Google Drive
    // sin perder tiempo en subidas intermedias ni en esperas de timeout de WhatsApp.
    if (isWhatsApp && (file.size > WPP_AUTO_DRIVE_THRESHOLD || isBlockedExt)) {
      const reason = isBlockedExt
        ? `Formato (.${fileExt}) no admitido por WhatsApp directo`
        : `Archivo pesado (${(file.size / 1024 / 1024).toFixed(1)} MB)`;
      await uploadToDriveAndSend(file, reason);
      return;
    }

    setUploadingFile(true);
    try {
      if (isWhatsApp) {
        const DIRECT_BASE64_LIMIT = 3 * 1024 * 1024; // 3 MB → base64 directo; mayor → URL pública
        const caseIdStr = String(targetId);

        // 1. Subir a Supabase Storage
        const ext = file.name.split(".").pop() ?? "bin";
        const path = `cases/${targetId}/${Date.now()}.${ext}`;

        let pubUrl: string | null = null;
        try {
          const { error: upErr } = await supabase.storage
            .from("attachments")
            .upload(path, file, { upsert: true, contentType: file.type || undefined, cacheControl: "31536000" });
          if (upErr) throw upErr;
          const { data: pub } = supabase.storage.from("attachments").getPublicUrl(path);
          pubUrl = pub.publicUrl;
        } catch (storageErr: any) {
          console.warn("[handleFile] Falló subida a Storage, activando respaldo con Google Drive:", storageErr.message);
          toast.warning("Capacidad de almacenamiento directo excedida. Enviando automáticamente mediante Google Drive...");
          await uploadToDriveAndSend(file, "Almacenamiento directo no disponible para este tamaño");
          return;
        }

        // 2. Preparar payload de envío para Evolution API
        let payload: Record<string, string | undefined>;
        if (file.size <= DIRECT_BASE64_LIMIT) {
          const reader = new FileReader();
          const base64 = await new Promise<string>((resolve, reject) => {
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
          payload = {
            case_id: caseIdStr,
            base64,
            mediaUrl: pubUrl,
            mimeType: file.type || "application/octet-stream",
            fileName: file.name,
            quotedMessageId: replyTo?.messageId || undefined,
            quotedText: replyTo?.content?.slice(0, 200) || undefined,
            quotedFromMe: replyTo?.fromMe ? "true" : "false",
          };
        } else {
          payload = {
            case_id: caseIdStr,
            mediaUrl: pubUrl,
            mimeType: file.type || "application/octet-stream",
            fileName: file.name,
            quotedMessageId: replyTo?.messageId || undefined,
            quotedText: replyTo?.content?.slice(0, 200) || undefined,
            quotedFromMe: replyTo?.fromMe ? "true" : "false",
          };
        }

        // 3. Intentar envío directo a WhatsApp
        const res = await fetch("/api/evolution/send-base64", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        // 4. Si WhatsApp rechaza el archivo por cualquier motivo, respaldo automático con Google Drive
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          console.warn("[handleFile] WhatsApp rechazó el archivo directo:", res.status, d.error);
          toast.warning("WhatsApp rechazó el archivo directo. Enviando automáticamente mediante Google Drive...", {
            description: d.error || `Error ${res.status}`,
          });
          await uploadToDriveAndSend(file, "WhatsApp rechazó el archivo directo");
          return;
        }

        // Envío exitoso directo por WhatsApp o encolado para entrega local
        const sendData = await res.json().catch(() => ({}));
        let fileQueued = Boolean(sendData?.queued);
        let fileMsgId = sendData?.messageId || sendData?.id || null;
        if (fileQueued) {
          const localDelivered = await tryLocalRelaySend({
            id: fileMsgId,
            case_id: targetId,
            to: sendData?.to,
            mediaUrl: pubUrl,
            mediaType: file.type,
            fileName: file.name,
          });
          if (localDelivered?.ok) {
            fileQueued = false;
            if (localDelivered.messageId) fileMsgId = localDelivered.messageId;
          }
        }
        await send("", pubUrl, file.type, file.name, true, fileMsgId, fileQueued);
        toast.success(fileQueued ? "Archivo en cola de entrega WhatsApp" : "Archivo enviado directamente a WhatsApp");
      } else {
        // Canales Web / Widget (Anti-antivirus / firewall proxy first)
        const ext = file.name.split(".").pop();
        const path = `cases/${targetId}/${Date.now()}.${ext}`;
        let finalUrl = "";
        try {
          const fd = new FormData();
          fd.append("file", file);
          fd.append("folder", `cases/${targetId}`);
          const pres = await fetch("/api/upload-proxy", { method: "POST", body: fd });
          if (pres.ok) {
            const pdata = await tryReadJson(pres);
            if (pdata?.success && pdata.url) finalUrl = pdata.url;
          }
        } catch (e) {
          console.warn("[handleFile] Fallback a subida directa Supabase:", e);
        }

        if (!finalUrl) {
          const { error: upErr } = await supabase.storage
            .from("attachments")
            .upload(path, file, { upsert: true, contentType: file.type || undefined, cacheControl: "31536000" });
          if (upErr) throw upErr;
          const { data: urlData } = supabase.storage.from("attachments").getPublicUrl(path);
          finalUrl = urlData.publicUrl;
        }

        await send("", finalUrl, file.type, file.name);
        toast.success("Archivo enviado");
      }
    } catch (err: any) {
      console.error("[handleFile] Error general:", err);
      if (isWhatsApp) {
        toast.warning("Error en envío directo. Usando Google Drive como respaldo...");
        await uploadToDriveAndSend(file, "Respaldo automático por error");
      } else {
        toast.error("Error al subir archivo", { description: err?.message });
      }
    } finally {
      setUploadingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  // Handler para pegar desde el portapapeles (texto o imágenes)
  async function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(e.clipboardData?.items || []);
    const hasFiles = items.some(item => item.kind === "file");
    
    if (!hasFiles || !agentEmail || uploadingFile) return;
    
    // Prevenir inmediatamente cualquier comportamiento por defecto
    e.preventDefault();
    e.stopPropagation();
    
    // Solo procesar el PRIMER archivo
    const fileItem = items.find(item => item.kind === "file");
    if (!fileItem) return;
    
    const rawFile = fileItem.getAsFile();
    if (!rawFile) return;
    
    // Crear ID único para este archivo
    const fileId = `${rawFile.name}-${rawFile.size}-${rawFile.lastModified}`;
    
    // Verificar si ya procesamos este archivo
    if (processedFilesRef.current.has(fileId)) {
      console.log("[handlePaste] Archivo ya procesado, ignorando:", rawFile.name);
      return;
    }
    
    // Marcar como procesado INMEDIATAMENTE
    processedFilesRef.current.add(fileId);
    
    setUploadingFile(true);
    try {
      const file = await compressImageIfApplicable(rawFile);
      const ext = file.name.split(".").pop() || "jpg";
      const path = `cases/${targetId}/${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("attachments")
        .upload(path, file, { upsert: true, contentType: file.type || undefined, cacheControl: "31536000" });
      if (upErr) throw upErr;
      const { data: urlData } = supabase.storage.from("attachments").getPublicUrl(path);
      await send("", urlData.publicUrl, file.type, file.name);
      toast.success("Imagen enviada");
    } catch (err: any) {
      toast.error("Error al enviar imagen", { description: err?.message });
      // En caso de error, remover del set para poder reintentar
      processedFilesRef.current.delete(fileId);
    } finally {
      setUploadingFile(false);
    }
  }

  const syncCaseStateAndCache = React.useCallback(
    (updater: (prev: SekCase) => SekCase, inboxPatch?: Record<string, any>) => {
      setSekCase((prev) => {
        const next = updater(prev);
        caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
        return next;
      });
      if (inboxPatch && typeof window !== "undefined") {
        const dispatch = () => {
          window.dispatchEvent(
            new CustomEvent("sek-case-updated", {
              detail: { id: targetId, ...inboxPatch },
            })
          );
        };
        if (typeof queueMicrotask === "function") queueMicrotask(dispatch);
        else setTimeout(dispatch, 0);
      }
    },
    [cacheKey, targetId]
  );

  const fetchWithRetry = React.useCallback(async (url: string, init: RequestInit, retries = 2): Promise<Response> => {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetch(url, init);
        if (![502, 503, 504].includes(res.status) || attempt === retries) {
          return res;
        }
        lastErr = new Error(`HTTP ${res.status}`);
      } catch (err) {
        lastErr = err;
        if (attempt === retries) throw err;
      }
      await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr || "Failed to fetch"));
  }, []);

  const persistCasePatch = React.useCallback(async (
    caseIdToUpdate: string | number,
    updates: Record<string, unknown>,
    broadcastExtra?: { action?: "meta" | "deltaEntry"; delta?: any; newOverrides?: Record<string, unknown> }
  ): Promise<void> => {
    let serverErrMsg = "";
    try {
      const res = await fetchWithRetry(
        `/api/cases/${encodeURIComponent(String(caseIdToUpdate))}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...updates,
            ...(broadcastExtra?.action === "deltaEntry" && broadcastExtra?.delta ? { _delta: broadcastExtra.delta } : {}),
          }),
        },
        1
      );
      if (res.ok) return;
      const errBody = await res.json().catch(() => null);
      serverErrMsg = errBody?.error || `HTTP ${res.status}`;
    } catch (err: any) {
      serverErrMsg = err?.message || "Failed to fetch";
    }

    // Respaldo directo a Supabase si el túnel/API local falló momentáneamente
    let lastError: any = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const { error } = await supabase.from("sek_cases").update(updates).eq("id", caseIdToUpdate);
      if (!error) {
        await Promise.race([
          emitCaseBroadcastClient({
            eventType: "UPDATE",
            action: broadcastExtra?.action || "meta",
            caseId: String(caseIdToUpdate),
            new: { id: caseIdToUpdate, ...(updates as Record<string, any>), ...(broadcastExtra?.newOverrides || {}) },
            ...(broadcastExtra?.delta ? { delta: broadcastExtra.delta } : {}),
          }),
          new Promise<void>((r) => setTimeout(r, 350)),
        ]);
        return;
      }
      lastError = error;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 450));
    }
    throw new Error(lastError?.message || serverErrMsg || "No se pudo actualizar el caso");
  }, [fetchWithRetry, supabase]);

  const closeExtraOpenGroupCases = React.useCallback(
    (primaryId: string | number, closedAtIso: string, estado: "cerrado" | "calificacion_pendiente") => {
      const openIds = sekCaseRef.current._group?.openCaseIds || initialCaseRef.current._group?.openCaseIds || [];
      const extras = openIds.map(String).filter((id) => id && id !== String(primaryId) && !id.startsWith("tel:"));
      for (const extraId of extras) {
        persistCasePatch(extraId, { estado, closed_at: closedAtIso }).catch(() => {});
      }
    },
    [persistCasePatch]
  );

  async function toggleCaso() {
    const newEstado = cerrado ? "abierto" : "cerrado";
    const alreadyRated =
      hasExistingAgentRating(sekCase.cliente) ||
      hasExistingAgentRating(initialCaseRef.current?.cliente);
    
    // Mostrar modal de calificación al cerrar solo si está habilitado y aún no tiene calificación
    if (newEstado === "cerrado") {
      if (agentRatingConfigRef.current.enabled && !alreadyRated) {
        modalShownRef.current = true;
        setShowRatingModal(true);
        setShowActions(false);
        return;
      }
      setShowActions(false);
      modalShownRef.current = true;
      await confirmCloseWithRating(true);
      return;
    }

    // Reabrir caso: asignar al agente actual, agregar tag 're-open' para excluir del auto-close
    if (!agentEmail) {
      toast.error("No se pudo reabrir: no hay agente autenticado");
      return;
    }



    const currentTags: string[] = Array.isArray(sekCase.tags) ? sekCase.tags : [];
    const reopenTags = currentTags.some(t => String(t).toLowerCase() === "re-open")
      ? currentTags
      : [...currentTags, "re-open"];
    const reopenUpdates: Record<string, unknown> = {
      estado: newEstado,
      tags: reopenTags,
      assigned_to: sekCase.assigned_to || agentEmail,
      accepted_at: sekCase.accepted_at || new Date().toISOString(),
      closed_at: null,
    };
    try {
      await persistCasePatch(targetId, reopenUpdates);
    } catch (e: any) {
      toast.error("Error al cambiar estado", { description: e?.message });
      return;
    }
      const reopenNowIso = new Date().toISOString();
      syncCaseStateAndCache(
        prev => ({
          ...prev,
          estado: newEstado,
          closed_at: null as any,
          updated_at: reopenNowIso,
          tags: reopenTags as any,
          assigned_to: reopenUpdates.assigned_to as string,
        }),
        {
          estado: newEstado,
          closed_at: null,
          updated_at: reopenNowIso,
          tags: reopenTags,
          assigned_to: reopenUpdates.assigned_to,
          applyToGroup: true,
        }
      );
    toast.success(`Caso reabierto`, { description: "El caso se movió a Mi Gestión. Auto-close pausado." });
    setShowActions(false);
    router.push(`/mi-gestion?c=${targetId}`);
  }

  const [closingDirect, setClosingDirect] = React.useState(false);

  const MSG_DESPEDIDA = "Ha sido un placer atenderle. Si no tiene ninguna otra consulta, cerramos la conversación por aquí. ¡Que tenga un excelente día!";
  const MSG_INACTIVIDAD = "Debido a que no hemos recibido respuesta, vamos a cerrar esta conversación. Si necesita ayuda, con gusto le atendemos. ¡Que tenga un buen día!";

  async function cerrarCasoConMensaje(tipo: "despedida" | "inactividad") {
    if (closingDirect) return;
    setClosingDirect(true);
    setShowActions(false);

    const msg = tipo === "despedida" ? MSG_DESPEDIDA : MSG_INACTIVIDAD;
    const isWhatsApp = String(sekCase.canal || "").toLowerCase() === "whatsapp";
    const phone = (sekCase as any).customer_phone || (sekCase.cliente as any)?.telefono || "";

    try {
      // 1. Enviar el mensaje por WhatsApp y conservar su messageId para tracking de lectura
      let sentMsgId: string | null = null;
      let sentQueued = false;
      if (isWhatsApp && phone) {
        const sendRes = await fetch("/api/evolution/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ case_id: targetId, phone, text: msg }),
        });
        const sendJson = await sendRes.json().catch(() => ({}));
        sentMsgId = sendJson?.messageId || sendJson?.id || null;
        sentQueued = Boolean(sendJson?.queued);
      }

      // 2. Registrar el mensaje en histtecnico
      const nowIso = new Date().toISOString();
      const entry = {
        role: "tecnico",
        author: agentName || agentEmail,
        time: nowIso,
        content: msg,
        fromMe: true,
        ...(sentMsgId ? { messageId: sentMsgId } : {}),
        ...(sentQueued ? { queued: true } : {}),
      };

      await supabase.rpc("sek_append_hist", {
        p_case_id: targetId,
        p_entry: entry,
        p_col: "histtecnico",
        p_preview: msg.slice(0, 200),
        p_customer_phone: phone,
      });

      // 3. Cerrar el caso directamente en la base de datos (encuesta clausurada)
      await persistCasePatch(
        targetId,
        {
          estado: "cerrado",
          closed_at: nowIso,
          last_message_at: nowIso,
          last_message_preview: msg.slice(0, 200),
        },
        { action: "deltaEntry", delta: { col: "histtecnico", entry } }
      );

      closeExtraOpenGroupCases(targetId, nowIso, "cerrado");

      // 4. Disparar extracción de IA en segundo plano
      fetch(`/api/cases/${targetId}/auto-extract`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force: true }) })
        .then(r => r.json())
        .catch(e => console.warn("[cerrarCasoConMensaje] auto-extract:", e));

      // 5. Actualizar estado local + caché + barra lateral de inmediato (mensaje y estado cerrado sin refrescar)
      const alreadyRated =
        hasExistingAgentRating(sekCase.cliente) ||
        hasExistingAgentRating(initialCaseRef.current?.cliente);
      prevEstadoRef.current = "cerrado";
      modalShownRef.current = true;
      const preview = msg.slice(0, 200);
      syncCaseStateAndCache(
        prev => ({
          ...prev,
          estado: "cerrado",
          closed_at: nowIso,
          updated_at: nowIso,
          last_message_at: nowIso,
          last_message_preview: preview,
          histtecnico: appendHistEntryUnique(prev.histtecnico, entry, targetId),
          ...(prev._group ? { _group: { ...prev._group, targetEstado: "cerrado", openCaseIds: [targetId] } } : {}),
        }),
        {
          estado: "cerrado",
          closed_at: nowIso,
          updated_at: nowIso,
          last_message_at: nowIso,
          last_message_preview: preview,
          applyToGroup: true,
        }
      );
      toast.success(tipo === "despedida" ? "Caso cerrado con despedida" : "Caso cerrado por inactividad");
      if (agentRatingConfigRef.current.enabled && !alreadyRated) {
        setShowRatingModal(true);
      }

      if (agentEmail) {
        logActivity({
          agent_email: agentEmail,
          agent_name: agentName || agentEmail,
          action: tipo === "despedida" ? "Cerró el caso con despedida" : "Cerró el caso por inactividad",
          category: "Gestión de casos",
          case_id: targetId,
          metadata: { previous_state: sekCase.estado, new_state: "cerrado", tipo_cierre: tipo },
        });
      }
    } catch (err: any) {
      console.error("[cerrarCasoConMensaje] Error:", err);
      toast.error("Error al cerrar el caso", { description: err?.message });
    } finally {
      setClosingDirect(false);
    }
  }

  async function confirmCloseWithRating(skipRating = false) {
    if (submittingRating) return;

    if (!skipRating && agentRatingConfigRef.current.require_comment && clientRating <= 2 && !clientComment.trim()) {
      toast.error("Por favor ingresa una nota explicando la calificación baja del cliente.");
      return;
    }

    setSubmittingRating(true);
    try {
      const currentCliente = typeof sekCase.cliente === "object" ? sekCase.cliente : {};
      const updatedCliente: Record<string, any> = skipRating
        ? { ...currentCliente }
        : {
            ...currentCliente,
            calificacion_agente: clientRating,
            calificacion_agente_comentario: clientComment,
            calificado_por: agentEmail,
            fecha_calificacion: new Date().toISOString()
          };

      // Auto-generar resolucion desde los últimos mensajes del agente en histtecnico
      const histTecnico = Array.isArray(sekCase.histtecnico) ? sekCase.histtecnico : [];
      const agentMsgs = histTecnico
        .filter(m => (m.role === "tecnico" || m.role === "assistant" || m.role === "ia") && m.content && !m.deleted)
        .slice(-3)
        .map(m => asText(m.content).slice(0, 200))
        .filter(Boolean);
      const autoResolucion = agentMsgs.join(" | ").slice(0, 500) || null;
      const autoProblema = (sekCase as any).problema || null;

      const isWhatsApp = String(sekCase.canal || "").toLowerCase() === "whatsapp";
      const estadoCurr = String(sekCase.estado || "").toLowerCase();
      const alreadyClosedOrSurveying =
        estadoCurr === "calificacion_pendiente" ||
        estadoCurr === "cerrado" ||
        estadoCurr === "resuelto";

      if (isWhatsApp && !alreadyClosedOrSurveying) {
        // WhatsApp manual close: guardar calificación del agente vía servidor/respaldo, luego iniciar encuesta
        await persistCasePatch(targetId, {
          cliente: updatedCliente,
          ...(autoProblema ? { problema: autoProblema } : {}),
          ...(autoResolucion ? { resolucion: autoResolucion } : {}),
        });

        // Auto-extract: extraer datos del cliente de la conversación y actualizar estado local
        try {
          const extractRes = await fetchWithRetry(`/api/cases/${targetId}/auto-extract`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force: true }) }, 1);
          const extractData = await extractRes.json().catch(() => ({}));
          if (extractData?.ok && extractData?.extracted) {
            const ex = extractData.extracted;
            if (ex.nombre && !updatedCliente.nombre) updatedCliente.nombre = ex.nombre;
            if (ex.correo && !updatedCliente.correo) updatedCliente.correo = ex.correo;
            if (ex.cuenta && !updatedCliente.cuenta) updatedCliente.cuenta = ex.cuenta;
            if (ex.vendedor && !isInvalidVendorStr(ex.vendedor) && (!updatedCliente.vendedor || isInvalidVendorStr(updatedCliente.vendedor))) updatedCliente.vendedor = ex.vendedor;
            if (ex.ticket && !updatedCliente.ticket) updatedCliente.ticket = ex.ticket;
            console.log("[confirmClose] auto-extract OK:", ex);
          }
        } catch (e) { console.warn("[confirmClose] auto-extract failed:", e); }

        // Iniciar encuesta con reintentos automáticos; si la red falla hacia el servidor, cerrar directo para no trabar al agente
        console.log("[confirmClose] Iniciando encuesta para caso", targetId, "canal:", sekCase.canal);
        let surveyRes: Response | null = null;
        let surveyData: any = {};
        try {
          surveyRes = await fetchWithRetry(`/api/cases/${targetId}/start-survey`, { method: "POST" }, 2);
          surveyData = await surveyRes.json().catch(() => ({}));
          console.log("[confirmClose] start-survey response:", surveyRes.status, surveyData);
        } catch (surveyErr: any) {
          console.warn("[confirmClose] start-survey fetch falló tras reintentos, aplicando cierre directo:", surveyErr?.message);
          const closedAtIso = new Date().toISOString();
          await persistCasePatch(targetId, { estado: "cerrado", closed_at: closedAtIso, cliente: updatedCliente });
          closeExtraOpenGroupCases(targetId, closedAtIso, "cerrado");
          modalShownRef.current = true;
          prevEstadoRef.current = "cerrado";
          syncCaseStateAndCache(
            prev => ({
              ...prev,
              estado: "cerrado",
              closed_at: closedAtIso,
              updated_at: closedAtIso,
              cliente: updatedCliente,
              ...(prev._group ? { _group: { ...prev._group, targetEstado: "cerrado", openCaseIds: [targetId] } } : {}),
            }),
            { estado: "cerrado", closed_at: closedAtIso, updated_at: closedAtIso, cliente: updatedCliente, applyToGroup: true }
          );
          toast.success("Caso cerrado");
          setShowRatingModal(false);
          fetch("/api/profile/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "online" }) }).catch(() => {});
          return;
        }

        // Modo No Atendido o encuesta desactivada: el endpoint cerró el caso sin encuesta
        if (surveyData?.skipped === "unattended_mode" || surveyData?.skipped === "survey_disabled") {
          const closedAtIso = new Date().toISOString();
          closeExtraOpenGroupCases(targetId, closedAtIso, "cerrado");
          modalShownRef.current = true;
          prevEstadoRef.current = "cerrado";
          syncCaseStateAndCache(
            prev => ({
              ...prev,
              estado: "cerrado",
              closed_at: closedAtIso,
              updated_at: closedAtIso,
              cliente: updatedCliente,
              ...(prev._group ? { _group: { ...prev._group, targetEstado: "cerrado", openCaseIds: [targetId] } } : {}),
            }),
            { estado: "cerrado", closed_at: closedAtIso, updated_at: closedAtIso, cliente: updatedCliente, applyToGroup: true }
          );
          toast.success("Caso cerrado");
          setShowRatingModal(false);
          fetch("/api/profile/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "online" }) }).catch(() => {});
          return;
        }

        if (!surveyRes.ok) {
          toast.error("Error al enviar encuesta", { description: surveyData?.error || `HTTP ${surveyRes.status}` });
        }

        const surveyEntry = surveyData?.survey_entry;
        const surveyTimeIso = String(surveyEntry?.time || new Date().toISOString());
        const surveyPreview = surveyEntry?.content ? String(surveyEntry.content).slice(0, 200) : undefined;
        closeExtraOpenGroupCases(targetId, surveyTimeIso, "calificacion_pendiente");
        modalShownRef.current = true;
        prevEstadoRef.current = "calificacion_pendiente";
        syncCaseStateAndCache(
          prev => ({
            ...prev,
            estado: "calificacion_pendiente",
            closed_at: surveyTimeIso,
            updated_at: surveyTimeIso,
            cliente: updatedCliente,
            ...(surveyEntry ? { histtecnico: appendHistEntryUnique(prev.histtecnico, surveyEntry, targetId) } : {}),
            ...(surveyPreview ? { last_message_at: surveyTimeIso, last_message_preview: surveyPreview } : {}),
            ...(prev._group ? { _group: { ...prev._group, targetEstado: "calificacion_pendiente", openCaseIds: [targetId] } } : {}),
          }),
          {
            estado: "calificacion_pendiente",
            closed_at: surveyTimeIso,
            updated_at: surveyTimeIso,
            cliente: updatedCliente,
            ...(surveyPreview ? { last_message_at: surveyTimeIso, last_message_preview: surveyPreview } : {}),
            applyToGroup: true,
          }
        );
        toast.success("Encuesta enviada al cliente por WhatsApp");
        setShowRatingModal(false);
        fetch("/api/profile/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "online" }) }).catch(() => {});

        // Auto-extract IA: analizar chat en segundo plano y extraer cliente/marca/modelo/problema
        fetch(`/api/cases/${targetId}/auto-extract`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force: true }) })
          .then(r => r.json())
          .then(d => { if (d?.ok) console.log("[confirmClose] Auto-extract WhatsApp OK:", d); })
          .catch(e => console.warn("[confirmClose] Auto-extract failed:", e));

        if (!skipRating && clientRating < 2) {
          const cedula = (sekCase.cliente as any)?.cedula;
          if (cedula) {
            fetch("/api/widget/bloqueo-check", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ cedula, incrementar: true }),
            }).catch(() => {});
          }
        }
      } else if (isWhatsApp && alreadyClosedOrSurveying) {
        // Caso ya cerrado o en calificacion_pendiente (despedida/inactividad/auto-close/ia-agent): solo guardar calificación del agente
        await persistCasePatch(targetId, {
          cliente: updatedCliente,
          ...(autoProblema ? { problema: autoProblema } : {}),
          ...(autoResolucion ? { resolucion: autoResolucion } : {}),
        });

        modalShownRef.current = true;
        prevEstadoRef.current = estadoCurr || "cerrado";
        syncCaseStateAndCache(
          prev => ({ ...prev, cliente: updatedCliente }),
          { cliente: updatedCliente }
        );
        toast.success("Calificación del agente guardada");
        fetch(`/api/cases/${targetId}/auto-extract`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force: true }) })
          .catch(e => console.warn("[confirmClose] auto-extract:", e));
        setShowRatingModal(false);
        fetch("/api/profile/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "online" }) }).catch(() => {});
      } else {
        // No-WhatsApp: cierre directo como antes
        const closedAtIso = new Date().toISOString();
        await persistCasePatch(targetId, {
          estado: "cerrado",
          cliente: updatedCliente,
          closed_at: closedAtIso,
          ...(autoProblema ? { problema: autoProblema } : {}),
          ...(autoResolucion ? { resolucion: autoResolucion } : {}),
        });

        // Auto-extract: extraer datos del cliente de la conversación y actualizar estado local
        try {
          const extractRes = await fetchWithRetry(`/api/cases/${targetId}/auto-extract`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force: true }) }, 1);
          const extractData = await extractRes.json().catch(() => ({}));
          if (extractData?.ok && extractData?.extracted) {
            const ex = extractData.extracted;
            if (ex.nombre && !updatedCliente.nombre) updatedCliente.nombre = ex.nombre;
            if (ex.correo && !updatedCliente.correo) updatedCliente.correo = ex.correo;
            if (ex.cuenta && !updatedCliente.cuenta) updatedCliente.cuenta = ex.cuenta;
            if (ex.vendedor && !isInvalidVendorStr(ex.vendedor) && (!updatedCliente.vendedor || isInvalidVendorStr(updatedCliente.vendedor))) updatedCliente.vendedor = ex.vendedor;
            if (ex.ticket && !updatedCliente.ticket) updatedCliente.ticket = ex.ticket;
            console.log("[confirmClose] auto-extract OK:", ex);
          }
        } catch (e) { console.warn("[confirmClose] auto-extract failed:", e); }

        closeExtraOpenGroupCases(targetId, closedAtIso, "cerrado");
        modalShownRef.current = true;
        prevEstadoRef.current = "cerrado";
        syncCaseStateAndCache(
          prev => ({
            ...prev,
            estado: "cerrado",
            closed_at: closedAtIso,
            cliente: updatedCliente,
            ...(prev._group ? { _group: { ...prev._group, targetEstado: "cerrado", openCaseIds: [targetId] } } : {}),
          }),
          { estado: "cerrado", closed_at: closedAtIso, cliente: updatedCliente, applyToGroup: true }
        );
        toast.success("Caso cerrado y cliente calificado");
        setShowRatingModal(false);
        fetch("/api/profile/status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "online" }) }).catch(() => {});

        if (!skipRating && clientRating < 2) {
          const cedula = (sekCase.cliente as any)?.cedula;
          if (cedula) {
            fetch("/api/widget/bloqueo-check", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ cedula, incrementar: true }),
            }).catch(() => {});
          }
        }

        supabase.functions.invoke("send-transcript", { body: { case_id: targetId } }).catch(() => {});
        supabase.functions.invoke("learn-case", { body: { case_id: targetId } }).catch(() => {});
      }
    } catch (e: any) {
      toast.error("Error al cerrar caso", { description: e.message });
    } finally {
      setSubmittingRating(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  }

  function onTyping() {
    emitOracleTyping({
      kind: "typing",
      caseId: String(targetId),
      ...(blockTargetPhone ? { phone: blockTargetPhone } : {}),
      role: "agente",
      state: "composing",
    });
    const ch = presenceChannelRef.current;
    if (ch) ch.track({ role: "agente", typing: true });
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      emitOracleTyping({
        kind: "typing",
        caseId: String(targetId),
        ...(blockTargetPhone ? { phone: blockTargetPhone } : {}),
        role: "agente",
        state: "paused",
      }, 0);
      if (presenceChannelRef.current) presenceChannelRef.current.track({ role: "agente", typing: false });
    }, 2000);
  }

  const canalKind = (sekCase.canal as ChannelKind) || "web";
  const ci = clienteInfo(sekCase.cliente);
  const display = ci.displayName || ci.nombre || ci.whatsapp_name || ci.telefono || asText(sekCase.title) || "Cliente";
  const estadoLower = String(sekCase.estado || "").toLowerCase();
  const cerrado = estadoLower === "cerrado" || estadoLower === "resuelto" || estadoLower === "calificacion_pendiente";
  const iaAtendiendo = estadoLower === "ia_atendiendo";
  const isEscalado = estadoLower === "escalado";

  // Galería multimedia interactiva del chat para navegación fluida
  const chatMediaList = React.useMemo(() => {
    const list: Array<{
      id?: string | number;
      url: string;
      type?: string;
      name?: string;
      senderName?: string;
      time?: string | Date;
      caption?: string;
      messageId?: string | number;
    }> = [];

    for (const msg of (messages || [])) {
      if (msg.mediaUrl && !msg.deleted) {
        const t = (msg.mediaType || "").toLowerCase();
        const ext = (msg.fileName || msg.mediaUrl).split("?")[0].split(".").pop()?.toLowerCase() || "";
        const isImg = t.startsWith("image/") || t === "sticker" || t.includes("+sticker") || ["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp"].includes(ext);
        const isVid = t.startsWith("video/") || ["mp4", "mov", "webm", "mkv"].includes(ext);
        const isDoc = t.includes("pdf") || ext === "pdf" || ["xml", "txt", "json", "csv", "log", "html", "htm"].includes(ext);
        if (isImg || isVid || isDoc) {
          list.push({
            id: msg.id,
            url: msg.mediaUrl,
            type: msg.mediaType,
            name: msg.fileName || (isVid ? "Video" : isImg ? "Imagen" : "Documento"),
            senderName: msg.source === "user" ? (ci.nombre || "Cliente") : msg.authorName || (msg.source === "assistant" ? "IA" : "Técnico"),
            time: msg.time,
            caption: msg.content && msg.content !== "── Archivo adjunto ──" ? msg.content : undefined,
            messageId: msg.id,
          });
        }
      }
    }
    return list;
  }, [messages, ci.nombre]);

  const chatMediaListRef = React.useRef(chatMediaList);
  chatMediaListRef.current = chatMediaList;

  const handleOpenMedia = React.useCallback(
    (url: string, type?: string, name?: string) => {
      const idx = chatMediaListRef.current.findIndex((item) => item.url === url);
      setPreviewMedia({
        url,
        type,
        name,
        initialIndex: idx >= 0 ? idx : 0,
      });
    },
    []
  );

  async function toggleAutoClosePaused() {
    try {
      const res = await fetch("/api/admin/toggle-auto-close-paused", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caseId: targetId, paused: !autoClosePaused })
      });
      if (res.ok) {
        setAutoClosePaused(!autoClosePaused);
        toast.success(autoClosePaused ? "Auto-close reanudado" : "Auto-close pausado");
      } else {
        const d = await tryReadJson(res);
        toast.error("Error", { description: d?.error || `HTTP ${res.status}` });
      }
    } catch (e) {
      toast.error("Error de conexión");
    }
  }

  async function acceptCase() {
    if (accepting || !agentEmail) return;
    setAccepting(true);
    try {
      const groupIdsToClaim =
        sekCase._group?.caseIds && sekCase._group.caseIds.length > 0
          ? Array.from(new Set(sekCase._group.caseIds.map(String)))
          : [String(targetId)];

      // Endpoint atómico en servidor: reclama el caso, invalida cachés (incluyendo mi-gestion),
      // envía la bienvenida oficial por WhatsApp y guarda en BD sin cancelarse aunque cambie la vista.
      const res = await fetch("/api/cases/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          case_id: String(targetId),
          group_ids: groupIdsToClaim,
        }),
        keepalive: true,
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok && !data?.alreadyTaken) {
        throw new Error(data?.error || `Error HTTP ${res.status}`);
      }

      if (data?.alreadyTaken) {
        const otherAgent = data.alreadyTakenBy || "otro técnico";
        toast.warning(`Este caso ya fue tomado por ${otherAgent}`);
        setSekCase(prev => ({
          ...prev,
          estado: "abierto",
          assigned_to: otherAgent,
        }));
        setAccepting(false);
        return;
      }

      const claimedId = String(data?.case_id || targetId);
      const acceptedAt = String(data?.accepted_at || new Date().toISOString());
      if (data?.agentName) {
        setAgentName(data.agentName);
      }

      let finalWelcomeEntry = data?.welcomeEntry || null;
      if (data?.welcomeQueued && finalWelcomeEntry?.content) {
        const localDelivered = await tryLocalRelaySend({
          id: finalWelcomeEntry.messageId || null,
          case_id: claimedId,
          to: data?.to || null,
          text: finalWelcomeEntry.content,
        });
        if (localDelivered?.ok) {
          finalWelcomeEntry = {
            ...finalWelcomeEntry,
            queued: false,
            ...(localDelivered.messageId ? { messageId: localDelivered.messageId } : {}),
          };
        } else {
          toast.info("Bienvenida en cola de entrega WhatsApp", {
            description: "Se entregará automáticamente al restablecer conexión local.",
          });
        }
      } else if (data?.sendError) {
        // Último respaldo vía relay local si el servidor no alcanzó Evolution
        const fallbackMsg = `Buen día. Gracias por contactarnos.\n\nMi nombre es ${data?.agentName || agentName || agentEmail} y con gusto le asistiré con su caso.`;
        const localDelivered = await tryLocalRelaySend({
          case_id: claimedId,
          text: fallbackMsg,
        });
        if (localDelivered?.ok) {
          const persistedLocal = {
            role: "tecnico",
            author: data?.agentName || agentName || agentEmail,
            time: new Date().toISOString(),
            content: fallbackMsg,
            fromMe: true,
            ...(localDelivered.messageId ? { messageId: localDelivered.messageId } : {}),
          };
          await supabase.rpc("sek_append_hist", {
            p_case_id: claimedId,
            p_entry: persistedLocal as any,
            p_col: "histtecnico",
            p_preview: fallbackMsg.slice(0, 200),
          });
          finalWelcomeEntry = persistedLocal;
        } else {
          toast.error("No se entregó la bienvenida a WhatsApp", { description: data.sendError });
        }
      }

      toast.success("Caso aceptado");
      caseHistoryCache.delete(cacheKey);
      caseHistoryCache.delete(claimedId);

      setSekCase(prev => {
        const prevHt = Array.isArray(prev.histtecnico) ? prev.histtecnico : [];
        return {
          ...prev,
          estado: "abierto",
          assigned_to: data?.assigned_to || agentEmail,
          accepted_at: acceptedAt,
          updated_at: acceptedAt,
          ...(finalWelcomeEntry
            ? {
                last_message_at: finalWelcomeEntry.time || acceptedAt,
                last_message_preview: String(finalWelcomeEntry.content || "").slice(0, 200),
                histtecnico: [...prevHt, finalWelcomeEntry as any],
              }
            : {}),
        };
      });

      router.push(`/mi-gestion?c=${claimedId}`);
      router.refresh();
    } catch (e: any) {
      toast.error("Error al aceptar", { description: e?.message });
    } finally {
      setAccepting(false);
    }
  }

  async function reassignCase(newAgentEmail: string) {
    if (reassigning || !newAgentEmail || newAgentEmail === sekCase.assigned_to) return;
    setReassigning(true);
    try {
      const oldAgent = sekCase.assigned_to || "Sin asignar";
      const newAgent = agents.find((a: any) => a.email === newAgentEmail);
      const newName = newAgent ? [newAgent.nombre, newAgent.apellido].filter(Boolean).join(" ") : newAgentEmail;
      const oldAgentInfo = agents.find((a: any) => a.email === oldAgent);
      const oldName = oldAgentInfo ? [oldAgentInfo.nombre, oldAgentInfo.apellido].filter(Boolean).join(" ") : oldAgent;

      // Nota de auditoría en histtecnico (append atómico)
      const noteEntry = {
        role: "nota",
        author: agentName || agentEmail || "Sistema",
        time: new Date().toISOString(),
        content: `Caso reasignado de ${oldName} a ${newName}`,
      };
      await supabase.rpc("sek_append_hist", {
        p_case_id: String(targetId),
        p_entry: noteEntry as any,
        p_col: "histtecnico",
        p_preview: noteEntry.content.slice(0, 200),
      });

      const updates: Record<string, unknown> = {
        assigned_to: newAgentEmail,
      };
      // Preservar accepted_at original — no resetear SLA
      if (!sekCase.accepted_at) {
        updates.accepted_at = new Date().toISOString();
      }

      const { error } = await supabase.from("sek_cases").update(updates).eq("id", targetId);
      if (error) throw error;
      emitCaseBroadcastClient({
        eventType: "UPDATE",
        action: "deltaEntry",
        caseId: String(targetId),
        new: { id: targetId, assigned_to: newAgentEmail },
        delta: { col: "histtecnico", entry: noteEntry },
      });
      setSekCase(prev => ({ ...prev, assigned_to: newAgentEmail }));
      toast.success(`Caso reasignado a ${newName}`);
      setShowReassign(false);
    } catch (e: any) {
      toast.error("Error al reasignar", { description: e?.message });
    } finally {
      setReassigning(false);
    }
  }

  async function saveRealPhone() {
    try {
      const cleanNum = realPhoneInput.replace(/[^0-9]/g, "");
      if (cleanNum.length < 8) {
        toast.error("El número debe tener al menos 8 dígitos");
        return;
      }
      const currentCliente = typeof sekCase.cliente === "object" ? sekCase.cliente : {};
      const updatedCliente = { ...currentCliente, telefono_real: cleanNum };
      const { error } = await supabase
        .from("sek_cases")
        .update({ cliente: updatedCliente })
        .eq("id", targetId);
      if (error) throw error;
      emitCaseBroadcastClient({
        eventType: "UPDATE",
        action: "meta",
        caseId: String(targetId),
        new: { id: targetId, cliente: updatedCliente },
      });
      setSekCase(prev => ({ ...prev, cliente: updatedCliente }));
      toast.success("Teléfono real vinculado correctamente");
      setEditingPhone(false);
    } catch (e: any) {
      toast.error("Error al vincular teléfono", { description: e?.message });
    }
  }

  function startEditingCliente() {
    const ci = clienteInfo(sekCase.cliente);
    const c = (sekCase.cliente && typeof sekCase.cliente === "object") ? sekCase.cliente as Record<string, unknown> : {};
    setClienteDraft({
      nombre: ci.nombre || "",
      cuenta: ci.cuenta || "",
      correo: ci.correo || "",
      telefono: ci.telefono || "",
      vendedor: ci.vendedor || String(c.vendedor_asignado || ""),
      ticket: ci.ticket || String((sekCase as any).ticket || ""),
      marca: String(c.marca || (sekCase as any).marca || ""),
      modelo: String(c.modelo || (sekCase as any).modelo || ""),
      serie: String(c.serie || (sekCase as any).serie || ""),
      tipo_consulta: String(c.tipo_consulta || (sekCase as any).tipo_consulta || ""),
      descripcion: String(c.descripcion || (sekCase as any).descripcion || ""),
    });
    setEditingCliente(true);
  }

  async function saveClienteFields() {
    try {
      setSavingCliente(true);
      const res = await fetch(`/api/cases/${targetId}/cliente`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: clienteDraft }),
      });
      if (!res.ok) {
        const err = await safeReadJson(res, "Error al guardar");
        throw new Error(err?.error || "Error al guardar");
      }
      const data = await safeReadJson(res, "Error al leer respuesta del servidor");
      setSekCase(prev => {
        const next = {
          ...prev,
          cliente: data.cliente,
          title: data.title || prev.title,
          customer_phone: data.customer_phone || prev.customer_phone,
          marca: clienteDraft.marca || null,
          modelo: clienteDraft.modelo || null,
          problema: clienteDraft.tipo_consulta || prev.problema || null,
        };
        caseHistoryCache.set(cacheKey, { sekCase: next, timestamp: Date.now() });
        return next;
      });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("sek-case-updated", {
          detail: {
            id: targetId,
            cliente: data.cliente,
            title: data.title,
            customer_phone: data.customer_phone,
            marca: clienteDraft.marca || null,
            modelo: clienteDraft.modelo || null,
            problema: clienteDraft.tipo_consulta || sekCase.problema || null,
          }
        }));
      }
      toast.success("Datos del cliente actualizados");
      setEditingCliente(false);
    } catch (e: any) {
      toast.error("Error al guardar datos del cliente", { description: e?.message });
    } finally {
      setSavingCliente(false);
    }
  }

  // Render main view
  return (
    <div className="flex flex-col h-full min-h-0 min-w-0">
      {/* ── Header ── */}
      <header className="px-2.5 sm:px-4 py-2 sm:py-3 pt-safe border-b border-border bg-card flex-shrink-0 px-safe">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="md:hidden shrink-0 inline-flex items-center justify-center w-9 h-9 rounded-xl bg-muted/80 hover:bg-muted active:bg-muted/90 border border-border/70 text-foreground touch-target"
            aria-label="Volver a la bandeja"
          >
            <ArrowLeft className="h-4.5 w-4.5 shrink-0" />
          </button>
          <Avatar
            src={ci.avatar_url || null}
            phone={canalKind === "whatsapp" ? ((sekCase as any).customer_phone || ci.telefono || null) : null}
            name={display}
            channel={canalKind as any}
            size={38}
            zoomOnClick
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 sm:flex-wrap">
              <p className="font-semibold text-[14px] sm:text-base truncate min-w-0 flex-1 sm:flex-none">{display}</p>
              {sekCase._group?.avgRating && (
                <div className="hidden sm:flex items-center gap-1 text-amber-500 font-bold text-xs bg-amber-500/10 px-2 py-0.5 rounded-full shrink-0">
                  <Star className="h-3 w-3 fill-amber-500" />
                  {sekCase._group.avgRating.toFixed(1)}
                </div>
              )}
              <Badge variant="muted" className="capitalize text-[10px] shrink-0 hidden sm:inline-flex">{canalKind}</Badge>
              {sekCase.estado && (
                <Badge variant={cerrado ? "success" : "muted"} className="capitalize text-[10px] shrink-0">{sekCase.estado}</Badge>
              )}
              {sekCase.prioridad && sekCase.prioridad !== "normal" && (
                <Badge variant={sekCase.prioridad === "urgente" ? "danger" : sekCase.prioridad === "alta" ? "warning" : "muted"} className="hidden sm:inline-flex capitalize text-[10px] shrink-0">{sekCase.prioridad}</Badge>
              )}
              {contactBlocked && (
                <Badge variant="danger" className="hidden sm:inline-flex text-[10px] gap-1 shrink-0">
                  <Ban className="h-2.5 w-2.5" /> Bloqueado
                </Badge>
              )}

              {/* Equipo del caso (Marca / Modelo) en escritorio */}
              {(sekCase.marca || sekCase.modelo || (sekCase.cliente as any)?.marca || (sekCase.cliente as any)?.modelo) ? (
                <button
                  type="button"
                  onClick={startEditingCliente}
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-violet-500/15 hover:bg-violet-500/25 text-violet-700 dark:text-violet-300 border border-violet-500/30 transition-colors cursor-pointer shrink-0"
                  title="Marca y modelo del equipo del caso (clic para editar)"
                >
                  <Cpu className="h-3 w-3 text-violet-500 shrink-0" />
                  <span>
                    {[
                      sekCase.marca || (sekCase.cliente as any)?.marca,
                      sekCase.modelo || (sekCase.cliente as any)?.modelo
                    ].filter(Boolean).join(" • ")}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={startEditingCliente}
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-muted hover:bg-muted/80 text-muted-foreground border border-dashed border-border transition-colors cursor-pointer shrink-0"
                  title="Asignar marca y modelo al caso"
                >
                  <Plus className="h-2.5 w-2.5" /> Equipo
                </button>
              )}

              {/* Problema / Tipo de consulta en escritorio */}
              {(sekCase.problema || (sekCase.cliente as any)?.tipo_consulta) && (
                <Badge variant="muted" className="hidden sm:inline-flex text-[10px] uppercase font-mono tracking-wider shrink-0">
                  {sekCase.problema || (sekCase.cliente as any)?.tipo_consulta}
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-2 sm:gap-3 mt-0.5 text-[11px] sm:text-xs text-muted-foreground min-w-0">
              <span className="sm:hidden truncate min-w-0">
                {[
                  (sekCase.cliente as any)?.telefono_real || ci.telefono,
                  ci.cuenta,
                  ci.ticket ? `#${ci.ticket.replace(/^#/, "")}` : null,
                ].filter(Boolean).join(" · ") || canalKind}
              </span>
              <div className="hidden sm:flex items-center gap-3 flex-wrap min-w-0">
              {canalKind === "whatsapp" && (String(sekCase.customer_phone || "").includes("@lid") || String(sekCase.customer_phone || "").length > 12) ? (
                (sekCase.cliente as any)?.telefono_real ? (
                  <span className="inline-flex items-center gap-1 text-green-500 font-medium" title="Teléfono real vinculado">
                    <Phone className="h-3 w-3" />
                    {(sekCase.cliente as any).telefono_real} (Vinculado)
                    <button onClick={() => { setRealPhoneInput((sekCase.cliente as any).telefono_real); setEditingPhone(true); }} className="hover:underline text-[10px] ml-1 font-semibold text-brand-500">
                      (Cambiar)
                    </button>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="h-3 w-3" />
                    {ci.telefono}
                  </span>
                )
              ) : (
                ci.telefono && <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" />{ci.telefono}</span>
              )}
              {ci.correo && <span className="hidden sm:inline-flex items-center gap-1"><Mail className="h-3 w-3" />{ci.correo}</span>}
              {ci.cuenta && <span className="inline-flex items-center gap-1"><Building2 className="h-3 w-3" />{ci.cuenta}</span>}
              {ci.vendedor && !isInvalidVendorStr(ci.vendedor) && (
                <span className="inline-flex items-center gap-1 text-brand-600 dark:text-brand-400 font-medium" title="Vendedor Asignado">
                  <Briefcase className="h-3 w-3" />
                  <span className="hidden md:inline">Vendedor:</span> {ci.vendedor}
                </span>
              )}
              {ci.ticket && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold border border-amber-500/30 text-[11px]" title="Ticket relacionado">
                  <Ticket className="h-3 w-3 text-amber-500" />
                  Ticket: #{ci.ticket.replace(/^#/, "")}
                </span>
              )}
              {(sekCase.estado === "cerrado" || sekCase.estado === "resuelto") && sekCase.assigned_to && (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <UserCheck className="h-3 w-3" />
                  Atendido por: {sekCase.assigned_to}
                </span>
              )}
              </div>
            </div>
          </div>
          {/* Indicador Alerta Recordatorio Fijado */}
          {pinnedMessages.length > 0 && (
            <button
              onClick={() => {
                setPinnedCollapsed(false);
                scrollToMessage(pinnedMessages[pinnedIndex]);
              }}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-900 dark:text-amber-300 text-xs font-bold transition-colors shadow-xs"
              title="Ver mensajes fijados"
            >
              <Pin className="h-3.5 w-3.5 fill-amber-500 text-amber-500 shrink-0" />
              <span className="hidden sm:inline">{pinnedMessages.length} fijado{pinnedMessages.length > 1 ? "s" : ""}</span>
              <span className="sm:hidden">{pinnedMessages.length}</span>
            </button>
          )}

          {/* Botón Fijar Chat completo */}
          {canInternalNotes && (
            <button
              onClick={handleTogglePinChat}
              className={cn(
                "hidden sm:flex p-2 rounded-xl transition-all touch-target items-center gap-1 text-xs font-bold",
                isChatPinned
                  ? "bg-amber-500/20 text-amber-500 hover:bg-amber-500/30 border border-amber-500/40"
                  : "hover:bg-muted text-muted-foreground hover:text-foreground"
              )}
              aria-label={isChatPinned ? "Desfijar chat" : "Fijar chat arriba"}
              title={isChatPinned ? "Desfijar este chat de arriba de la lista" : "Fijar este chat arriba de la lista"}
            >
              <Pin className={cn("h-4 w-4", isChatPinned && "fill-amber-500 text-amber-500")} />
              <span className="hidden xl:inline">{isChatPinned ? "Fijado" : "Fijar chat"}</span>
            </button>
          )}

          {/* Historial */}
          {canViewHistoryDrawer && (
            <button
              onClick={() => setShowHistory(true)}
              className="hidden sm:grid place-items-center p-2 rounded-xl hover:bg-muted active:bg-muted/80 touch-target"
              aria-label="Ver historial de conversaciones"
              title="Historial de conversaciones"
            >
              <History className="h-4 w-4" />
            </button>
          )}

          {/* Editar cliente */}
          <button
            onClick={startEditingCliente}
            className="hidden sm:grid place-items-center p-2 rounded-xl hover:bg-muted active:bg-muted/80 touch-target"
            aria-label="Editar datos del cliente"
            title="Editar datos del cliente"
          >
            <User className="h-4 w-4" />
          </button>

          {/* Botón Copiloto IA directo en móvil (despeja el área inferior) */}
          <button
            type="button"
            onClick={() => {
              if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("sek-open-tech-assistant", { detail: { caseId: targetId } }));
              }
            }}
            className="sm:hidden p-2 rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-300 border border-violet-500/25 hover:bg-violet-500/20 active:scale-95 transition-all touch-target shrink-0"
            aria-label="Abrir Asistente Técnico"
            title="Asistente Técnico (Copiloto)"
          >
            <Sparkles className="h-4 w-4" />
          </button>

          {/* Acciones rápidas */}
          <div className="relative">
            <button
              onClick={() => setShowActions(p => !p)}
              className="p-2 rounded-xl hover:bg-muted active:bg-muted/80 touch-target"
              aria-label="Acciones"
            >
              <MoreVertical className="h-4 w-4" />
            </button>
            {showActions && (
              <>
              <div
                className="sm:hidden fixed inset-0 z-[79] bg-black/50 backdrop-blur-xs"
                onClick={() => setShowActions(false)}
              />
              <div className="fixed inset-x-0 bottom-0 z-[80] max-h-[82dvh] rounded-t-3xl border-t sm:border border-border bg-card shadow-2xl pb-safe pt-2 sm:pt-1 sm:pb-1 sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-10 sm:w-56 sm:max-h-[75dvh] sm:rounded-xl sm:shadow-xl overflow-y-auto py-1">
                <div className="sm:hidden flex items-center justify-between px-4 pb-2 mb-1 border-b border-border/60">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-xs font-bold text-foreground truncate">{display}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowActions(false)}
                    className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
                    aria-label="Cerrar menú"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {/* Opciones agrupadas en móvil para despejar el header */}
                <div className="sm:hidden">
                  <button
                    onClick={() => {
                      setShowActions(false);
                      if (typeof window !== "undefined") {
                        window.dispatchEvent(new CustomEvent("sek-open-tech-assistant", { detail: { caseId: targetId } }));
                      }
                    }}
                    className="w-full flex items-center gap-2.5 px-4 py-3 text-sm font-semibold text-violet-600 dark:text-violet-300 hover:bg-muted transition-colors"
                  >
                    <Sparkles className="h-4 w-4 text-violet-500" /> Asistente Técnico (Copiloto)
                  </button>
                  <button
                    onClick={() => { startEditingCliente(); setShowActions(false); }}
                    className="w-full flex items-center gap-2.5 px-4 py-3 text-sm hover:bg-muted transition-colors"
                  >
                    <User className="h-4 w-4 text-brand-500" /> Editar cliente / Equipo
                  </button>
                  {canViewHistoryDrawer && (
                    <button
                      onClick={() => { setShowHistory(true); setShowActions(false); }}
                      className="w-full flex items-center gap-2.5 px-4 py-3 text-sm hover:bg-muted transition-colors"
                    >
                      <History className="h-4 w-4 text-sky-500" /> Historial de casos
                    </button>
                  )}
                  {canInternalNotes && (
                    <button
                      onClick={() => { handleTogglePinChat(); setShowActions(false); }}
                      className="w-full flex items-center gap-2.5 px-4 py-3 text-sm hover:bg-muted transition-colors"
                    >
                      <Pin className={cn("h-4 w-4", isChatPinned ? "fill-amber-500 text-amber-500" : "text-muted-foreground")} />
                      {isChatPinned ? "Desfijar chat" : "Fijar chat arriba"}
                    </button>
                  )}
                  <div className="border-t border-border/50 my-1" />
                </div>
                {(iaAtendiendo || (estadoLower === "abierto" && !sekCase.assigned_to)) && (
                  <>
                    <button
                      onClick={() => { acceptCase(); setShowActions(false); }}
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted transition-colors text-blue-500 font-medium"
                    >
                      <UserPlus className="h-4 w-4" /> Tomar caso
                    </button>
                    <div className="border-t border-border/50 my-1" />
                  </>
                )}
                {!cerrado && (sekCase.estado === "abierto" || sekCase.assigned_to) && (isAssignedToOther ? canTakeOrReassignSupervised : canReassignOwn) && (
                  <>
                    <button
                      onClick={() => { setShowReassign(true); setShowActions(false); }}
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted transition-colors"
                    >
                      <Users className="h-4 w-4 text-blue-500" /> Reasignar caso
                    </button>
                    <div className="border-t border-border/50 my-1" />
                  </>
                )}
                {(isAssignedToOther ? canCloseOrDeleteSupervised : canCloseOwnCases) && (
                  cerrado ? (
                    <button
                      onClick={toggleCaso}
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted transition-colors text-blue-500 font-medium"
                    >
                      <RotateCcw className="h-4 w-4 text-blue-500" /> Reabrir caso
                    </button>
                  ) : (
                    <>
                      <button
                        onClick={toggleCaso}
                        className="w-full flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted transition-colors text-red-500 font-medium cursor-pointer"
                      >
                        <XCircle className="h-4 w-4 text-red-500" /> Cerrar caso
                      </button>
                      <div className="border-t border-border/50 my-1" />
                      <button
                        disabled={closingDirect}
                        onClick={() => cerrarCasoConMensaje("despedida")}
                        className="w-full flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted transition-colors text-emerald-500 font-medium cursor-pointer"
                      >
                        <CheckCircle2 className="h-4 w-4 text-emerald-500" /> Despedida y Cierre
                      </button>
                      <button
                        disabled={closingDirect}
                        onClick={() => cerrarCasoConMensaje("inactividad")}
                        className="w-full flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted transition-colors text-amber-500 font-medium cursor-pointer"
                      >
                        <Clock className="h-4 w-4 text-amber-500" /> Cerrar por Inactividad
                      </button>
                    </>
                  )
                )}
                <div className="border-t border-border/50 my-1" />
                <button
                  onClick={() => { toggleAutoClosePaused(); setShowActions(false); }}
                  className="w-full flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted transition-colors"
                >
                  {autoClosePaused
                    ? <><Play className="h-4 w-4 text-green-500" /> Reanudar auto-close</>
                    : <><Pause className="h-4 w-4 text-amber-500" /> Pausar auto-close</>}
                </button>
                <div className="border-t border-border/50 my-1" />
                <button
                  onClick={() => { setShowClassify(true); setShowActions(false); }}
                  className="w-full flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted transition-colors"
                >
                  <Tag className="h-4 w-4 text-violet-500" /> Clasificar caso
                </button>
                <div className="border-t border-border/50 my-1" />
                <button
                  disabled={blockingContact}
                  onClick={() => {
                    setShowActions(false);
                    if (contactBlocked) {
                      handleToggleBlockContact("unblock");
                    } else {
                      setBlockReason("");
                      setShowBlockModal(true);
                    }
                  }}
                  className={`w-full flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted transition-colors font-medium ${contactBlocked ? "text-emerald-500" : "text-rose-500"}`}
                >
                  {contactBlocked
                    ? <><ShieldCheck className="h-4 w-4 text-emerald-500" /> Desbloquear contacto</>
                    : <><Ban className="h-4 w-4 text-rose-500" /> Bloquear contacto</>}
                </button>
              </div>
              </>
            )}

            {/* Modal de confirmación para bloquear contacto */}
            {showBlockModal && (
              <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm">
                <div className="bg-card border border-border rounded-t-3xl sm:rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden pb-safe">
                  <div className="flex items-center justify-between p-5 border-b border-border">
                    <div className="flex items-center gap-2">
                      <Ban className="h-4 w-4 text-rose-500" />
                      <p className="font-bold text-sm">Bloquear contacto</p>
                    </div>
                    <button onClick={() => setShowBlockModal(false)} className="p-1.5 rounded-lg hover:bg-muted">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="p-5 space-y-3">
                    <p className="text-xs text-muted-foreground">
                      Se bloqueará de inmediato a <span className="font-semibold text-foreground">{display}</span> ({(sekCase as any).customer_phone || ci.telefono || ci.cedula || "sin identificador"}). Sus mensajes entrantes serán ignorados por el sistema y la IA.
                    </p>
                    <input
                      type="text"
                      value={blockReason}
                      onChange={(e) => setBlockReason(e.target.value)}
                      placeholder="Motivo del bloqueo (opcional)"
                      className="w-full px-3 py-2 rounded-xl border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                    />
                    <div className="flex gap-2 pt-1">
                      <Button variant="outline" className="flex-1" onClick={() => setShowBlockModal(false)} disabled={blockingContact}>
                        Cancelar
                      </Button>
                      <Button
                        className="flex-1 bg-rose-600 hover:bg-rose-700 text-white"
                        disabled={blockingContact}
                        onClick={() => handleToggleBlockContact("block", blockReason)}
                      >
                        {blockingContact ? "Bloqueando..." : "Confirmar bloqueo"}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Panel de clasificación manual */}
            {showClassify && (
              <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm">
                <div className="bg-card border border-border rounded-t-3xl sm:rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden pb-safe">
                  <div className="flex items-center justify-between p-5 border-b border-border">
                    <div className="flex items-center gap-2">
                      <Tag className="h-4 w-4 text-violet-500" />
                      <p className="font-bold text-sm">Clasificar caso manualmente</p>
                    </div>
                    <button onClick={() => setShowClassify(false)} className="p-1.5 rounded-lg hover:bg-muted">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="p-5 space-y-5">
                    {/* Prioridad */}
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-wider text-muted-foreground mb-2">Prioridad</p>
                      <div className="grid grid-cols-2 gap-2">
                        {PRIORIDADES.map(p => (
                          <button
                            key={p.value}
                            onClick={() => updateClassification("prioridad", p.value)}
                            className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-sm font-semibold transition-all ${
                              sekCase.prioridad === p.value
                                ? "border-violet-500 bg-violet-500/10 text-violet-500"
                                : "border-border hover:bg-muted"
                            }`}
                          >
                            <AlertTriangle className={`h-3.5 w-3.5 ${p.color}`} />
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    {/* Categoría */}
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-wider text-muted-foreground mb-2">Categoría del problema</p>
                      <div className="grid grid-cols-1 gap-1 max-h-48 overflow-y-auto">
                        {CATEGORIAS.map(c => (
                          <button
                            key={c.value}
                            onClick={() => updateClassification("cat", c.value)}
                            className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-sm text-left transition-all ${
                              sekCase.cat === c.value
                                ? "border-violet-500 bg-violet-500/10 text-violet-500 font-semibold"
                                : "border-transparent hover:bg-muted"
                            }`}
                          >
                            {sekCase.cat === c.value && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                            {c.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Panel de reasignación de caso */}
            {showReassign && (
              <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm">
                <div className="bg-card border border-border rounded-t-3xl sm:rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden pb-safe">
                  <div className="flex items-center justify-between p-5 border-b border-border">
                    <div className="flex items-center gap-2">
                      <Users className="h-4 w-4 text-blue-500" />
                      <p className="font-bold text-sm">Reasignar caso</p>
                    </div>
                    <button onClick={() => setShowReassign(false)} className="p-1.5 rounded-lg hover:bg-muted">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="p-5 space-y-4">
                    <p className="text-xs text-muted-foreground">
                      Seleccione el técnico al que desea asignar este caso.
                    </p>
                    <div className="max-h-64 overflow-y-auto space-y-1">
                      {agents.length === 0 && (
                        <p className="text-sm text-muted-foreground text-center py-4">Cargando agentes...</p>
                      )}
                      {agents.map((a: any) => {
                        const rawName = [a.nombre, a.apellido].filter(Boolean).join(" ") || a.email;
                        const name = rawName.length > 60 ? a.email : rawName;
                        const isCurrent = a.email === sekCase.assigned_to;
                        return (
                          <button
                            key={a.email}
                            disabled={isCurrent || reassigning}
                            onClick={() => reassignCase(a.email)}
                            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-left transition-colors ${
                              isCurrent
                                ? "bg-muted text-muted-foreground cursor-default"
                                : "hover:bg-muted"
                            }`}
                          >
                            <User className="h-4 w-4 text-muted-foreground" />
                            <span className="flex-1 truncate">{name}</span>
                            {isCurrent && <span className="text-[10px] bg-brand-100 text-brand-700 px-1.5 py-0.5 rounded">Actual</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Modal de vincular teléfono real */}
            {editingPhone && (
              <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm">
                <div className="bg-card border border-border rounded-t-3xl sm:rounded-3xl w-full max-w-sm shadow-2xl overflow-hidden pb-safe">
                  <div className="flex justify-between items-center px-4 py-3 border-b border-border bg-muted/20">
                    <div className="flex items-center gap-1.5">
                      <Phone className="h-4 w-4 text-brand-500" />
                      <p className="font-bold text-sm">Vincular Teléfono Real</p>
                    </div>
                    <button onClick={() => setEditingPhone(false)} className="p-1.5 rounded-lg hover:bg-muted">
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="p-4 flex flex-col gap-3">
                    <p className="text-xs text-muted-foreground leading-normal">
                      WhatsApp oculta el número real de este cliente debido a sus configuraciones de privacidad (ID de Red: {ci.telefono}).
                      <strong> Ingrese el número telefónico real</strong> de este cliente (con código de país, ej: 50688888888) para poder enviarle mensajes desde este panel.
                    </p>
                    <input
                      type="text"
                      value={realPhoneInput}
                      onChange={e => setRealPhoneInput(e.target.value)}
                      placeholder="Ej: 50688888888"
                      className="flex h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                    />
                    <div className="flex gap-2 justify-end mt-2">
                      <Button variant="ghost" onClick={() => setEditingPhone(false)}>
                        Cancelar
                      </Button>
                      <Button variant="default" onClick={saveRealPhone}>
                        Vincular Número
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Modal de edición de datos del cliente (Diseño Premium) */}
            {editingCliente && (
              <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-md animate-in fade-in duration-200">
                <div className="bg-card border border-border rounded-t-3xl sm:rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden pb-safe max-h-[92vh] flex flex-col ring-1 ring-white/10">
                  {/* Modal Header */}
                  <div className="flex justify-between items-center px-5 py-4 border-b border-border/60 bg-muted/30 shrink-0">
                    <div className="flex items-center gap-2.5">
                      <div className="h-8 w-8 rounded-xl bg-brand-500/10 text-brand-500 grid place-items-center">
                        <User className="h-4 w-4" />
                      </div>
                      <div>
                        <p className="font-black text-sm tracking-tight text-foreground">Editar datos del cliente</p>
                        <p className="text-[10px] text-muted-foreground">Información personal, equipo y tipo de consulta</p>
                      </div>
                    </div>
                    <button
                      onClick={() => setEditingCliente(false)}
                      className="p-1.5 rounded-xl hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Modal Body */}
                  <div className="p-5 flex flex-col gap-3.5 overflow-y-auto scrollbar-none">
                    {/* Fila 1: Nombre */}
                    <div>
                      <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Nombre completo</label>
                      <input
                        type="text"
                        value={clienteDraft.nombre}
                        onChange={e => setClienteDraft(d => ({ ...d, nombre: e.target.value }))}
                        placeholder="Nombre y apellido del cliente"
                        className="mt-1 flex h-10 w-full rounded-xl border border-input bg-background/80 px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-brand-500/30 transition-all"
                      />
                    </div>

                    {/* Fila 2: Cuenta y Correo */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Cuenta / Empresa</label>
                        <input
                          type="text"
                          value={clienteDraft.cuenta}
                          onChange={e => setClienteDraft(d => ({ ...d, cuenta: e.target.value }))}
                          placeholder="Empresa o cuenta afiliada"
                          className="mt-1 flex h-10 w-full rounded-xl border border-input bg-background/80 px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-brand-500/30 transition-all"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Correo electrónico</label>
                        <input
                          type="email"
                          value={clienteDraft.correo}
                          onChange={e => setClienteDraft(d => ({ ...d, correo: e.target.value }))}
                          placeholder="correo@ejemplo.com"
                          className="mt-1 flex h-10 w-full rounded-xl border border-input bg-background/80 px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-brand-500/30 transition-all"
                        />
                      </div>
                    </div>

                    {/* Fila 3: Teléfono y Tipo de Consulta */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Teléfono</label>
                        <input
                          type="text"
                          value={clienteDraft.telefono}
                          onChange={e => setClienteDraft(d => ({ ...d, telefono: e.target.value }))}
                          placeholder="Ej: 50688888888"
                          className="mt-1 flex h-10 w-full rounded-xl border border-input bg-background/80 px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-brand-500/30 transition-all"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Tipo de Consulta</label>
                        <select
                          value={clienteDraft.tipo_consulta}
                          onChange={e => setClienteDraft(d => ({ ...d, tipo_consulta: e.target.value }))}
                          className="mt-1 flex h-10 w-full rounded-xl border border-input bg-background/80 px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/30 transition-all"
                        >
                          <option value="">Seleccionar tipo...</option>
                          {OPCIONES_TIPO_CONSULTA.map(op => (
                            <option key={op.value} value={op.value}>{op.label}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Fila 3.5: Vendedor Asignado y Ticket */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Vendedor Asignado</label>
                        <input
                          type="text"
                          value={clienteDraft.vendedor}
                          onChange={e => setClienteDraft(d => ({ ...d, vendedor: e.target.value }))}
                          placeholder="Nombre del ejecutivo de ventas"
                          className="mt-1 flex h-10 w-full rounded-xl border border-input bg-background/80 px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-brand-500/30 transition-all"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">TICKET (Consulta o Seguimiento)</label>
                        <input
                          type="text"
                          value={clienteDraft.ticket}
                          onChange={e => setClienteDraft(d => ({ ...d, ticket: e.target.value }))}
                          placeholder="Ej: #12345 o código de ticket abierto"
                          className="mt-1 flex h-10 w-full rounded-xl border border-input bg-background/80 px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-brand-500/30 transition-all"
                        />
                      </div>
                    </div>

                    {/* Fila 4: Marca, Modelo y Serie (Búsqueda Predictiva + Lista Desplegable + Libre) */}
                    <InventoryBrandModelSelector
                      marca={clienteDraft.marca}
                      modelo={clienteDraft.modelo}
                      serie={clienteDraft.serie}
                      onChangeMarca={(val) => setClienteDraft(d => ({ ...d, marca: val }))}
                      onChangeModelo={(val) => setClienteDraft(d => ({ ...d, modelo: val }))}
                      onChangeSerie={(val) => setClienteDraft(d => ({ ...d, serie: val }))}
                    />

                    {/* Fila 5: Descripción */}
                    <div>
                      <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Descripción del problema</label>
                      <textarea
                        value={clienteDraft.descripcion}
                        onChange={e => setClienteDraft(d => ({ ...d, descripcion: e.target.value }))}
                        placeholder="Detalles adicionales del problema o solicitud..."
                        rows={2}
                        className="mt-1 flex w-full rounded-xl border border-input bg-background/80 px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-brand-500/30 transition-all resize-none"
                      />
                    </div>

                    {/* Footer Buttons */}
                    <div className="flex gap-2 justify-end pt-2 border-t border-border/40">
                      <Button variant="ghost" onClick={() => setEditingCliente(false)} disabled={savingCliente} className="rounded-xl text-xs">
                        Cancelar
                      </Button>
                      <Button variant="default" onClick={saveClienteFields} disabled={savingCliente} className="rounded-xl text-xs font-bold shadow-md shadow-brand-600/20">
                        {savingCliente ? "Guardando..." : "Guardar"}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}

          </div>
        </div>
      </header>

      {/* ── Barra / Banner de Mensajes Fijados con Alerta Visual ── */}
      {pinnedMessages.length > 0 && !pinnedCollapsed && (
        <div className="flex-shrink-0 bg-gradient-to-r from-amber-500/20 via-amber-500/10 to-amber-500/5 dark:from-amber-950/50 dark:via-amber-900/25 dark:to-transparent border-b border-amber-500/30 px-3 sm:px-4 py-2 flex items-center justify-between gap-3 shadow-xs animate-in fade-in slide-in-from-top-2 duration-200 z-10">
          <div
            onClick={() => scrollToMessage(pinnedMessages[pinnedIndex])}
            className="flex items-center gap-2.5 flex-1 min-w-0 cursor-pointer group"
          >
            <div className="h-7 w-7 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs group-hover:scale-105 transition-transform">
              <Pin className="h-3.5 w-3.5 fill-white" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-amber-900 dark:text-amber-300 uppercase tracking-wide flex items-center gap-1">
                  Recordatorio Fijado
                  {pinnedMessages.length > 1 && (
                    <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                      ({pinnedIndex + 1}/{pinnedMessages.length})
                    </span>
                  )}
                </span>
                <span className="text-[10px] text-amber-800/70 dark:text-amber-400/70 truncate">
                  · {pinnedMessages[pinnedIndex]?.authorName || (pinnedMessages[pinnedIndex]?.source === "user" ? (ci.nombre || "Cliente") : "Agente")}
                </span>
              </div>
              <p className="text-xs text-foreground/90 font-medium truncate group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                {pinnedMessages[pinnedIndex]?.content || (pinnedMessages[pinnedIndex]?.mediaUrl ? "📎 Archivo adjunto" : "Mensaje fijado")}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {pinnedMessages.length > 1 && (
              <div className="flex items-center bg-background/80 dark:bg-card/80 rounded-lg p-0.5 border border-amber-500/20 shadow-xs">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    const newIdx = pinnedIndex > 0 ? pinnedIndex - 1 : pinnedMessages.length - 1;
                    setPinnedIndex(newIdx);
                    scrollToMessage(pinnedMessages[newIdx]);
                  }}
                  className="p-1 hover:bg-amber-500/20 rounded text-amber-800 dark:text-amber-200 transition-colors"
                  title="Anterior recordatorio"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    const newIdx = pinnedIndex < pinnedMessages.length - 1 ? pinnedIndex + 1 : 0;
                    setPinnedIndex(newIdx);
                    scrollToMessage(pinnedMessages[newIdx]);
                  }}
                  className="p-1 hover:bg-amber-500/20 rounded text-amber-800 dark:text-amber-200 transition-colors"
                  title="Siguiente recordatorio"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <button
              onClick={() => scrollToMessage(pinnedMessages[pinnedIndex])}
              className="hidden sm:inline-flex px-2.5 py-1 text-[11px] font-bold bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-200 rounded-lg transition-colors"
              title="Ver en el chat"
            >
              Ir al mensaje
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (pinnedMessages[pinnedIndex]) {
                  handleUnpinFromBanner(pinnedMessages[pinnedIndex]);
                }
              }}
              className="p-1 text-amber-800/70 dark:text-amber-300/70 hover:text-red-500 dark:hover:text-red-400 hover:bg-amber-500/15 rounded-lg transition-colors"
              title="Desfijar este mensaje"
            >
              <Pin className="h-3.5 w-3.5 fill-amber-600 text-amber-600" />
            </button>
            <button
              onClick={() => setPinnedCollapsed(true)}
              className="p-1 text-amber-800/60 dark:text-amber-300/60 hover:text-amber-900 dark:hover:text-amber-100 hover:bg-amber-500/10 rounded-lg transition-colors"
              title="Minimizar barra"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ── Banner de Supervisión para Administradores ── */}
      {isSupervisorViewing && (
        <div className="bg-gradient-to-r from-amber-500/15 via-brand-500/10 to-transparent border-b border-amber-500/30 px-4 py-2.5 flex items-center justify-between gap-3 text-xs backdrop-blur-sm shrink-0 shadow-xs animate-in fade-in duration-200">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-7 w-7 rounded-lg bg-amber-500/20 text-amber-600 dark:text-amber-400 grid place-items-center shrink-0 border border-amber-500/30">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="font-semibold text-foreground truncate flex items-center gap-1.5">
                <span>Modo Supervisión</span>
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 font-bold border border-amber-500/30">
                  En gestión
                </span>
              </p>
              <p className="text-[11px] text-muted-foreground truncate">
                Atendido por: <strong className="text-foreground font-semibold">{assignedAgentDisplayName}</strong> ({sekCase.assigned_to})
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canTakeOrReassignSupervised ? (
              <>
                <button
                  type="button"
                  disabled={takingOver}
                  onClick={handleTakeOver}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-brand-600 hover:bg-brand-500 text-white shadow-sm active:scale-95 transition-all disabled:opacity-50 cursor-pointer"
                  title="Tomar este caso para gestionarlo tú directamente"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {takingOver ? "Tomando…" : "Tomar este caso"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowReassign(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-card hover:bg-muted text-foreground border border-border/80 shadow-xs active:scale-95 transition-all cursor-pointer"
                  title="Transferir o reasignar a otro técnico"
                >
                  <Users className="h-3.5 w-3.5 text-muted-foreground" />
                  Reasignar
                </button>
              </>
            ) : (
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                {canInterveneSupervised ? "Intervención habilitada" : "Monitoreo en tiempo real"}
              </span>
            )}
          </div>
        </div>
      )}

      {/* ── Mensajes ── */}
      <div className="flex-1 relative min-h-0 flex flex-col">
        <div
          ref={scrollerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2 bg-muted/20 px-safe scrollbar-none"
        >
        {messages.length === 0 && (
          <p className="text-center text-sm text-muted-foreground py-12">Sin mensajes en este caso.</p>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const showDate = !prev || new Date(prev.time).toDateString() !== new Date(m.time).toDateString();
          const isSameAuthorAsPrev = Boolean(prev && prev.source === m.source);
          return (
            <React.Fragment key={m.id}>
              {showDate && (
                <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
                  <div className="flex-1 h-px bg-border" />
                  <span suppressHydrationWarning>{new Date(m.time).toLocaleDateString()}</span>
                  <div className="flex-1 h-px bg-border" />
                </div>
              )}
              <div id={`msg-${m.id}`} className={isSameAuthorAsPrev ? "-mt-0.5" : "mt-2"}>
                <Bubble
                  m={m}
                  showHeader={!isSameAuthorAsPrev}
                  clienteName={ci.nombre}
                  onImageClick={handleOpenMedia}
                  onHikvisionInspect={handleHikvisionInspect}
                  agentEmail={agentEmail}
                  onMessageUpdate={handleMessageUpdate}
                  fallbackCaseId={targetId}
                  onRetrySend={retrySend}
                  onJumpToQuoted={scrollToQuoted}
                  onReply={handleReplyMessage}
                  isSavedSticker={Boolean(m.mediaUrl && savedStickerUrls.has(m.mediaUrl))}
                  savingSticker={savingStickerId === m.id}
                  onSaveSticker={handleSaveWhatsappSticker}
                />
              </div>
            </React.Fragment>
          );
        })}
        {/* Indicador cliente escribiendo */}
        {clienteTyping && (
          <div className="flex justify-start">
            <div className="bg-card border border-border rounded-2xl rounded-bl-sm px-4 py-2 shadow-sm">
              <div className="flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce" style={{animationDelay:"0ms"}} />
                <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce" style={{animationDelay:"150ms"}} />
                <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-bounce" style={{animationDelay:"300ms"}} />
                <span className="text-[10px] text-muted-foreground ml-1">
                  {clienteTypingMode === "recording" ? "Cliente grabando audio…" : "Cliente escribiendo…"}
                </span>
              </div>
            </div>
          </div>
        )}
        </div>

        {/* Botón flotante para volver al final con un solo clic */}
        {showScrollBottom && (
          <button
            type="button"
            onClick={scrollToBottomSmooth}
            className="absolute bottom-4 right-4 z-20 h-10 w-10 rounded-full bg-brand-700 hover:bg-brand-600 text-white shadow-lg shadow-black/25 flex items-center justify-center transition-all animate-in fade-in zoom-in-90 hover:scale-110 active:scale-95 border border-white/20 cursor-pointer"
            title="Volver al final"
            aria-label="Volver al final del chat"
          >
            <ChevronDown className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* ── Plantillas popup rediseñado ── */}
      {showPlantillas && (
        <div className="border-t border-border bg-card max-h-72 overflow-hidden flex flex-col flex-shrink-0 px-safe relative shadow-xl">
          {/* Header con título, buscador y acciones */}
          <div className="bg-card/95 backdrop-blur-sm p-2.5 border-b border-border space-y-2 z-10 shrink-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="h-6 w-6 rounded-md bg-brand-500/10 text-brand-500 grid place-items-center">
                  <Zap className="h-3.5 w-3.5" />
                </div>
                <span className="text-xs font-bold text-foreground">Respuestas rápidas</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowTemplateManager(true)}
                  className="text-[10px] font-bold text-brand-500 hover:text-brand-600 transition-colors uppercase tracking-wider bg-brand-500/10 hover:bg-brand-500/20 px-2 py-1 rounded-md"
                >
                  Gestionar
                </button>
                <button
                  onClick={() => { setShowPlantillas(false); setPlantillaSearch(""); }}
                  className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Fila 2: Buscador rápido + Pestañas (Tabs) */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              {/* Buscador */}
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                <input
                  type="text"
                  placeholder="Buscar plantilla por nombre o contenido…"
                  value={plantillaSearch}
                  onChange={(e) => setPlantillaSearch(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg pl-8 pr-7 py-1 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-brand-500"
                  autoFocus
                />
                {plantillaSearch && (
                  <button
                    onClick={() => setPlantillaSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {/* Pestañas (Tabs) */}
              <div className="flex items-center bg-muted/60 p-0.5 rounded-lg border border-border shrink-0 overflow-x-auto">
                <button
                  onClick={() => setPlantillaTab("all")}
                  className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition-all whitespace-nowrap ${
                    plantillaTab === "all"
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Todas ({personalPlantillas.length + plantillas.length})
                </button>
                <button
                  onClick={() => setPlantillaTab("personal")}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-bold transition-all whitespace-nowrap ${
                    plantillaTab === "personal"
                      ? "bg-violet-500/20 text-violet-400 border border-violet-500/30 shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <User className="h-3 w-3" /> Mis plantillas ({personalPlantillas.length})
                </button>
                <button
                  onClick={() => setPlantillaTab("global")}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-bold transition-all whitespace-nowrap ${
                    plantillaTab === "global"
                      ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Globe className="h-3 w-3" /> Globales ({plantillas.length})
                </button>
              </div>
            </div>
          </div>
          
          {/* Lista de plantillas con scroll */}
          <div className="overflow-y-auto max-h-52 divide-y divide-border/40 p-1 space-y-1">
            {filteredPlantillas.length === 0 ? (
              <p className="text-xs text-center text-muted-foreground py-6">
                {plantillaSearch ? "No se encontraron plantillas con esa búsqueda." : "No hay plantillas en esta categoría."}
              </p>
            ) : (
              filteredPlantillas.map((p: any) => (
                <button
                  key={p.id}
                  onClick={() => {
                    setDraft(p.texto);
                    setShowPlantillas(false);
                    setPlantillaSearch("");
                    setTimeout(() => {
                      const ta = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensaje"]');
                      if (ta) {
                        ta.style.height = "auto";
                        ta.style.height = Math.min(ta.scrollHeight, 160) + "px";
                        ta.focus();
                        const match = /\[[^\]]+\]/.exec(ta.value);
                        if (match) {
                          ta.setSelectionRange(match.index, match.index + match[0].length);
                        } else {
                          ta.setSelectionRange(ta.value.length, ta.value.length);
                        }
                      }
                    }, 0);
                  }}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-muted/60 transition-all rounded-lg relative group border border-transparent hover:border-border/60"
                >
                  <div className="flex justify-between items-center gap-2">
                    <p className="text-xs font-bold text-foreground group-hover:text-brand-400 transition-colors">{p.nombre}</p>
                    {p.isGlobal ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shrink-0">
                        <Globe className="h-2.5 w-2.5" /> Global
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-violet-500/10 text-violet-400 border border-violet-500/20 shrink-0">
                        <User className="h-2.5 w-2.5" /> Personal
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground line-clamp-2 mt-1 leading-relaxed">{p.texto}</p>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {showTemplateManager && agentEmail && (
        <TemplateManager
          supabase={supabase}
          agentEmail={agentEmail}
          agentRole={agentRole}
          globalTemplates={plantillas}
          onGlobalTemplatesChange={setPlantillas}
          personalTemplates={personalPlantillas}
          onPersonalTemplatesChange={setPersonalPlantillas}
          onClose={() => setShowTemplateManager(false)}
        />
      )}

      {/* ── Accept banner para casos escalados (Soporte Avanzado) ── */}
      {isEscalado && (
        <div className="flex-shrink-0 border-t border-border bg-amber-50 dark:bg-amber-900/20 px-3 sm:px-4 py-3 px-safe">
          <div className="flex items-center gap-2 sm:gap-3">
            <div className="flex-1">
              <p className="text-sm font-semibold text-amber-800 dark:text-amber-200">
                Este caso fue escalado por el asistente y espera un agente
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">
                {(sekCase.cliente as any)?.equipo ? `Equipo: ${(sekCase.cliente as any).equipo}` : ""}
              </p>
            </div>
            <button
              onClick={acceptCase}
              disabled={accepting}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white font-semibold text-sm transition-colors disabled:opacity-50 shadow-md"
            >
              <HandMetal className="h-4 w-4" />
              {accepting ? "Tomando..." : "Tomar caso"}
            </button>
          </div>
        </div>
      )}

      {/* ── Aviso de bloqueo: la IA está atendiendo (Smart Inbox) ── */}
      {iaAtendiendo && (
        <div className="flex-shrink-0 border-t border-border bg-violet-50 dark:bg-violet-900/20 px-3 sm:px-4 py-4 px-safe">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 shrink-0 rounded-full bg-violet-500/15 text-violet-500 grid place-items-center">
              <Bot className="h-5 w-5" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-semibold text-violet-800 dark:text-violet-200">
                El asistente inteligente está atendiendo este caso
              </p>
              <p className="text-xs text-violet-700/80 dark:text-violet-300/80 mt-0.5">
                Puede ver la conversación, pero no responder. El caso se habilitará cuando la IA lo escale a Soporte Avanzado.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ── Aviso de Supervisión en Modo Solo Monitoreo (cuando no tiene permiso de intervenir en chats ajenos) ── */}
      {!iaAtendiendo && isSupervisorViewing && !canInterveneSupervised && (
        <div className="flex-shrink-0 border-t border-amber-500/30 bg-amber-500/5 px-3 sm:px-4 py-3 px-safe">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-8 w-8 shrink-0 rounded-full bg-amber-500/15 text-amber-500 grid place-items-center">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-foreground">
                  Supervisión en vivo (Modo Monitoreo)
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  Estás visualizando en tiempo real el chat atendido por {assignedAgentDisplayName}.
                </p>
              </div>
            </div>
            {canTakeOrReassignSupervised && (
              <button
                type="button"
                disabled={takingOver}
                onClick={handleTakeOver}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-brand-600 hover:bg-brand-500 text-white shadow-sm shrink-0 cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                {takingOver ? "Tomando…" : "Tomar control"}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Input bar ── */}
      {!iaAtendiendo && !(isEscalado && !sekCase.assigned_to) && (!isSupervisorViewing || canInterveneSupervised) && (canReplyMessages || canInternalNotes) && (
      <div className="flex-shrink-0 border-t border-border bg-card px-safe pb-safe">
        {/* Modo: Responder / Nota interna */}
        <div className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 pt-2">
          {canReplyMessages && (
            <button
              onClick={() => setMode("reply")}
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-1 rounded-lg sm:rounded-md text-xs font-semibold sm:font-medium transition-colors whitespace-nowrap shrink-0",
                mode === "reply" ? "bg-brand-700 text-white shadow-xs" : "text-muted-foreground hover:bg-muted"
              )}
            >
              <Send className="h-3 w-3 shrink-0" /> Responder
            </button>
          )}
          {canInternalNotes && (
            <button
              onClick={() => setMode("nota")}
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-1 rounded-lg sm:rounded-md text-xs font-semibold sm:font-medium transition-colors whitespace-nowrap shrink-0",
                mode === "nota" ? "bg-amber-500 text-white shadow-xs" : "text-muted-foreground hover:bg-muted"
              )}
            >
              <StickyNote className="h-3 w-3 shrink-0" />
              <span className="sm:hidden">Nota</span>
              <span className="hidden sm:inline">Nota interna</span>
            </button>
          )}
          <div className="flex-1" />
          <button
            onClick={() => setShowPlantillas(p => !p)}
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-1 rounded-lg sm:rounded-md text-xs font-semibold sm:font-medium transition-colors whitespace-nowrap shrink-0",
              showPlantillas ? "bg-brand-500/15 text-brand-600 dark:text-brand-300" : "text-muted-foreground hover:bg-muted"
            )}
            title="Respuestas rápidas"
          >
            <Zap className="h-3 w-3 shrink-0" /> Plantillas
          </button>
        </div>

        {/* Barra de cita (reply-to) */}
        {replyTo && (
          <div className="flex items-center gap-2 px-3 py-2 border-t border-border bg-brand-500/5">
            <div className="w-1 h-8 bg-brand-500 rounded-full shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-[10px] font-bold text-brand-500">
                Respondiendo a {replyTo.authorName || "Cliente"}
              </p>
              <p className="text-xs text-muted-foreground truncate">
                {replyTo.content?.slice(0, 80) || "Archivo adjunto"}
              </p>
            </div>
            <button
              onClick={() => setReplyTo(null)}
              className="p-1 rounded-lg hover:bg-muted text-muted-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Bandeja rápida móvil para Adjuntos / Audio / Video */}
        {showMobileMediaTray && !isRecording && !audioPreview && !isRecordingVideo && !videoPreview && (
          <div className="sm:hidden flex items-center gap-2 px-3 py-2 border-t border-border bg-muted/30">
            <button
              type="button"
              onClick={() => { setShowMobileMediaTray(false); fileInputRef.current?.click(); }}
              disabled={uploadingFile}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-card border border-border text-xs font-semibold"
            >
              <Paperclip className="h-3.5 w-3.5 text-brand-500" />
              <span>Archivo</span>
            </button>
            <button
              type="button"
              onClick={() => { setShowMobileMediaTray(false); startRecording(); }}
              disabled={uploadingFile}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-card border border-border text-xs font-semibold"
            >
              <Mic className="h-3.5 w-3.5 text-rose-500" />
              <span>Audio</span>
            </button>
            <button
              type="button"
              onClick={() => { setShowMobileMediaTray(false); startVideoRecording(); }}
              disabled={uploadingFile}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-card border border-border text-xs font-semibold"
            >
              <Video className="h-3.5 w-3.5 text-violet-500" />
              <span>Video</span>
            </button>
          </div>
        )}

        <div className="flex items-end flex-nowrap gap-1.5 sm:gap-2 p-2">
          {/* Adjuntar archivo */}
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            accept="image/*,video/*,audio/*,.pdf,.xml,.xlsx,.xls,.xlsm,.doc,.docx,.ppt,.pptx,.pps,.ppsx,.txt,.csv,.json,.zip,.rar,.7z,.tar,.gz,.exe,.msi,.dmg,.apk,.ipa"
            onChange={handleFile}
          />
          <button
            type="button"
            onClick={() => setShowMobileMediaTray(v => !v)}
            disabled={uploadingFile || isRecording || isRecordingVideo}
            className={cn(
              "sm:hidden h-10 w-10 grid place-items-center rounded-xl transition-colors shrink-0 disabled:opacity-50",
              showMobileMediaTray ? "bg-brand-600 text-white" : "text-muted-foreground hover:bg-muted"
            )}
            aria-label="Más opciones multimedia"
          >
            {uploadingFile ? (
              <span className="h-4 w-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
            ) : (
              <Plus className={cn("h-4 w-4 transition-transform", showMobileMediaTray && "rotate-45")} />
            )}
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingFile || isRecording}
            className="hidden sm:grid h-10 w-10 place-items-center rounded-lg text-muted-foreground hover:bg-muted disabled:opacity-50 shrink-0"
            aria-label="Adjuntar archivo"
            title="Adjuntar archivo"
          >
            {uploadingFile ? (
              <span className="h-4 w-4 border-2 border-brand-700 border-t-transparent rounded-full animate-spin" />
            ) : (
              <Paperclip className="h-4 w-4" />
            )}
          </button>
          {audioPreview ? (
            <div className="flex items-center gap-1 bg-muted rounded-lg px-2 py-1 max-w-full">
              <audio src={audioPreview} controls className="h-8 max-w-[160px] sm:max-w-[180px]" />
              <button
                onClick={cancelAudioPreview}
                disabled={uploadingFile}
                className="h-8 w-8 grid place-items-center rounded text-muted-foreground hover:bg-red-500 hover:text-white disabled:opacity-50"
                aria-label="Cancelar audio"
                title="Cancelar"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <button
                onClick={sendAudioPreview}
                disabled={uploadingFile}
                className="h-8 w-8 grid place-items-center rounded text-white bg-brand-700 hover:bg-brand-800 disabled:opacity-50"
                aria-label="Enviar audio"
                title="Enviar audio"
              >
                {uploadingFile ? <span className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Send className="h-4 w-4" />}
              </button>
            </div>
          ) : isRecording ? (
            <div className="flex items-center gap-2 bg-red-500/10 rounded-lg px-2 py-1">
              <span className="h-3 w-3 rounded-full bg-red-500 animate-pulse" />
              <span className="text-xs font-mono text-red-600 tabular-nums">
                {Math.floor(recordingTime / 60)}:{String(recordingTime % 60).padStart(2, "0")}
              </span>
              <button
                onClick={cancelRecording}
                className="h-8 w-8 grid place-items-center rounded text-red-600 hover:bg-red-500 hover:text-white"
                aria-label="Cancelar grabación"
                title="Cancelar"
              >
                <X className="h-4 w-4" />
              </button>
              <button
                onClick={stopRecording}
                className="h-8 w-8 grid place-items-center rounded text-white bg-red-500 hover:bg-red-600"
                aria-label="Detener grabación"
                title="Detener y previsualizar"
              >
                <Square className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              onClick={startRecording}
              disabled={uploadingFile || isRecordingVideo}
              className="hidden sm:grid h-10 w-10 place-items-center rounded-lg transition-colors disabled:opacity-50 select-none text-muted-foreground hover:bg-muted shrink-0"
              aria-label="Grabar audio"
              title="Click para grabar audio"
            >
              <Mic className="h-4 w-4" />
            </button>
          )}
          {videoPreview ? (
            <div className="flex items-center gap-1 bg-muted rounded-lg px-2 py-1">
              <video src={videoPreview} className="h-8 w-12 object-cover rounded" muted />
              <button
                onClick={cancelVideoPreview}
                disabled={uploadingFile}
                className="h-8 w-8 grid place-items-center rounded text-muted-foreground hover:bg-red-500 hover:text-white disabled:opacity-50"
                aria-label="Cancelar video"
                title="Cancelar"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <button
                onClick={sendVideoPreview}
                disabled={uploadingFile}
                className="h-8 w-8 grid place-items-center rounded text-white bg-brand-700 hover:bg-brand-800 disabled:opacity-50"
                aria-label="Enviar video"
                title="Enviar video"
              >
                {uploadingFile ? <span className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <Send className="h-4 w-4" />}
              </button>
            </div>
          ) : isRecordingVideo ? (
            <div className="flex items-center gap-2 bg-red-500/10 rounded-lg px-2 py-1">
              <span className="h-3 w-3 rounded-full bg-red-500 animate-pulse" />
              <span className="text-xs font-mono text-red-600 tabular-nums">
                {Math.floor(recordingVideoTime / 60)}:{String(recordingVideoTime % 60).padStart(2, "0")}
              </span>
              <button
                onClick={cancelVideoRecording}
                className="h-8 w-8 grid place-items-center rounded text-red-600 hover:bg-red-500 hover:text-white"
                aria-label="Cancelar grabación"
                title="Cancelar"
              >
                <X className="h-4 w-4" />
              </button>
              <button
                onClick={stopVideoRecording}
                className="h-8 w-8 grid place-items-center rounded text-white bg-red-500 hover:bg-red-600"
                aria-label="Detener grabación"
                title="Detener y previsualizar"
              >
                <Square className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              onClick={startVideoRecording}
              disabled={uploadingFile || isRecording}
              className="hidden sm:grid h-10 w-10 place-items-center rounded-lg transition-colors disabled:opacity-50 select-none text-muted-foreground hover:bg-muted shrink-0"
              aria-label="Grabar video"
              title="Click para grabar video"
            >
              <Video className="h-4 w-4" />
            </button>
          )}

          <Textarea
            value={draft}
            onChange={e => {
              setDraft(e.target.value);
              onTyping();
              const el = e.target;
              el.style.height = "auto";
              el.style.height = Math.min(el.scrollHeight, 160) + "px";
            }}
            onKeyDown={onKeyDown}
            onPaste={handlePaste}
            placeholder={mode === "nota" ? "Escribe una nota interna (solo visible para el equipo)…" : "Escribe un mensaje al cliente… (Enter envía, Ctrl+V para pegar imágenes)"}
            rows={1}
            aria-label="Mensaje"
            className={cn(
              "flex-1 min-w-0 max-h-40 overflow-y-auto transition-[height] duration-100",
              mode === "nota" && "border-amber-400 focus-visible:ring-amber-400/30"
            )}
          />

          <Button
            onClick={() => send()}
            loading={sending}
            disabled={!draft.trim() && !uploadingFile}
            aria-label="Enviar"
            className={cn("h-10 w-10 p-0 sm:w-auto sm:px-4 shrink-0 rounded-xl", mode === "nota" && "bg-amber-500 hover:bg-amber-600")}
          >
            <Send className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">{mode === "nota" ? "Anotar" : "Enviar"}</span>
          </Button>
        </div>
      </div>
      )}

      {/* ── Modal de Calificación al Cliente ── */}
      {showRatingModal && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="bg-card border border-border rounded-t-3xl sm:rounded-3xl w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 pb-safe">
            <div className="p-6 text-center border-b border-border bg-muted/20">
              <div className="w-16 h-16 bg-brand-500/10 rounded-2xl flex items-center justify-center mx-auto mb-4">
                <Star className="h-8 w-8 text-brand-500 fill-brand-500" />
              </div>
              <h3 className="text-xl font-bold">Calificar al Cliente</h3>
              <p className="text-sm text-muted-foreground mt-1">Antes de cerrar, evalúa el comportamiento del cliente.</p>
            </div>
            
            <div className="p-6 space-y-6">
              <div className="flex justify-center gap-3">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    onClick={() => setClientRating(star)}
                    className={cn(
                      "p-2 rounded-xl transition-all hover:scale-110",
                      clientRating >= star ? "text-amber-500" : "text-muted opacity-30 hover:opacity-50"
                    )}
                  >
                    <Star className={cn("h-8 w-8", clientRating >= star && "fill-amber-500")} />
                  </button>
                ))}
              </div>

              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground ml-1">Notas sobre el cliente (opcional)</label>
                <Textarea 
                  placeholder="Ej: Cliente muy amable, facilitó toda la información..."
                  value={clientComment}
                  onChange={(e) => setClientComment(e.target.value)}
                  className="min-h-[100px] rounded-xl resize-none"
                />
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex gap-3">
                  <Button 
                    variant="outline" 
                    onClick={() => setShowRatingModal(false)}
                    className="flex-1 rounded-xl"
                  >
                    Cancelar
                  </Button>
                  <Button 
                    onClick={() => confirmCloseWithRating(false)}
                    disabled={submittingRating}
                    className="flex-1 rounded-xl bg-brand-700 hover:bg-brand-800 disabled:opacity-50"
                  >
                    {submittingRating ? "Guardando..." : "Cerrar Caso"}
                  </Button>
                </div>
                {agentRatingConfig.allow_skip && (
                  <button
                    type="button"
                    onClick={() => confirmCloseWithRating(true)}
                    disabled={submittingRating}
                    className="text-center text-xs text-muted-foreground hover:text-foreground transition-colors py-1 font-medium"
                  >
                    Cerrar caso sin calificar al cliente
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Drawer de historial */}
      <CaseHistoryDrawer
        isOpen={showHistory}
        onClose={() => {
          setShowHistory(false);
          setHistoryQuote(null);
        }}
        currentCase={sekCase}
        highlightQuote={historyQuote}
      />

      {/* Visor de medios interactivo de primer nivel (Galería con miniaturas y navegación) */}
      {previewMedia && (
        <MediaViewer
          url={previewMedia.url}
          type={previewMedia.type}
          name={previewMedia.name}
          mediaList={chatMediaList}
          initialIndex={previewMedia.initialIndex}
          onJumpToMessage={(messageId) => {
            setPreviewMedia(null);
            setTimeout(() => {
              const el = document.getElementById(`msg-${messageId}`);
              if (el) {
                el.scrollIntoView({ behavior: "smooth", block: "center" });
                el.classList.add("ring-2", "ring-violet-500", "rounded-2xl", "transition-all", "duration-500");
                setTimeout(() => el.classList.remove("ring-2", "ring-violet-500"), 2500);
              }
            }, 100);
          }}
          onClose={() => setPreviewMedia(null)}
        />
      )}

      {/* Inspector de configuraciones y SADP Hikvision */}
      <HikvisionInspectorModal
        isOpen={hikvisionInspector.isOpen}
        onClose={() => setHikvisionInspector({ isOpen: false })}
        fileUrl={hikvisionInspector.fileUrl}
        fileName={hikvisionInspector.fileName}
      />
    </div>
  );
}

function VideoNote({ url, type }: { url: string; type: string }) {
  const cachedUrl = toCachedMediaUrl(url);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = React.useState(false);

  function toggle() {
    const v = videoRef.current;
    if (!v) return;
    if (playing) { v.pause(); setPlaying(false); }
    else { v.play().catch(() => {}); setPlaying(true); }
  }

  function openFullscreen(e: React.MouseEvent) {
    e.stopPropagation();
    const v = videoRef.current as any;
    if (!v) return;
    const req = v.requestFullscreen || v.webkitRequestFullscreen || v.webkitEnterFullscreen;
    if (req) req.call(v);
    if (!playing) { v.play().catch(() => {}); setPlaying(true); }
  }

  return (
    <div className="relative mt-2 shrink-0" style={{ width: 160, height: 160 }}>
      <video
        ref={videoRef}
        preload="metadata"
        playsInline
        className="w-full h-full object-cover rounded-full bg-black"
        onEnded={() => setPlaying(false)}
        onClick={toggle}
      >
        <source src={cachedUrl} type={type} />
      </video>
      {!playing && (
        <button
          onClick={toggle}
          className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 hover:bg-black/50 transition-colors"
        >
          <Play className="h-9 w-9 text-white ml-1" />
        </button>
      )}
      <button
        onClick={openFullscreen}
        title="Pantalla completa"
        className="absolute top-1 right-1 w-7 h-7 rounded-full bg-black/60 hover:bg-black/80 flex items-center justify-center text-white z-10"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7V3h4M21 7V3h-4M3 17v4h4M21 17v4h-4"/></svg>
      </button>
    </div>
  );
}

function AudioPlayer({ url }: { url: string }) {
  const cachedUrl = toCachedMediaUrl(url);
  const audioRef = React.useRef<HTMLAudioElement>(null);
  const barRef = React.useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [duration, setDuration] = React.useState(0);
  const draggingRef = React.useRef(false);

  const durFinite = isFinite(duration) && duration > 0;

  function toggle() {
    const a = audioRef.current;
    if (!a) return;
    if (playing) { a.pause(); setPlaying(false); }
    else { a.play().catch(() => {}); setPlaying(true); }
  }

  function fmt(s: number) {
    if (!s || isNaN(s)) return "0:00";
    const m = Math.floor(s / 60), sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, "0")}`;
  }

  function seekFromPointer(e: React.PointerEvent) {
    const a = audioRef.current;
    const bar = barRef.current;
    if (!a || !bar || !durFinite) return;
    const rect = bar.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setProgress(frac * 100);
    a.currentTime = frac * duration;
  }

  function onPointerDown(e: React.PointerEvent) {
    if (!durFinite) return;
    draggingRef.current = true;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    seekFromPointer(e);
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!draggingRef.current) return;
    seekFromPointer(e);
  }

  function onPointerUp(e: React.PointerEvent) {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
  }

  return (
    <div className="flex items-center gap-3 mt-2 px-3 py-2.5 rounded-2xl bg-white/15 backdrop-blur-sm border border-white/10 w-[260px]">
      <audio
        ref={audioRef}
        src={cachedUrl}
        preload="metadata"
        onTimeUpdate={() => {
          if (draggingRef.current) return;
          const a = audioRef.current;
          if (a && a.duration) setProgress(a.currentTime / a.duration * 100);
        }}
        onLoadedMetadata={() => {
          const d = audioRef.current?.duration || 0;
          setDuration(d);
          // Chrome a veces reporta Infinity para ogg/opus sin seek-head.
          // Forzar la lectura real: saltar al final y volver.
          if (!isFinite(d) && audioRef.current) {
            audioRef.current.currentTime = 1e101;
            const onDur = () => {
              if (audioRef.current && isFinite(audioRef.current.duration)) {
                setDuration(audioRef.current.duration);
                audioRef.current.currentTime = 0;
                audioRef.current.removeEventListener("durationchange", onDur);
              }
            };
            audioRef.current.addEventListener("durationchange", onDur, { once: true });
          }
        }}
        onEnded={() => { setPlaying(false); setProgress(0); }}
      />
      <button
        onClick={toggle}
        className="h-10 w-10 shrink-0 rounded-full bg-white/25 hover:bg-white/40 grid place-items-center transition-all hover:scale-105 active:scale-95 shadow-md"
      >
        {playing
          ? <Pause className="h-4 w-4" />
          : <Play className="h-4 w-4 ml-0.5" />}
      </button>
      <div className="flex-1 min-w-0 space-y-1.5 overflow-hidden">
        <div
          ref={barRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          className={`flex items-center justify-between py-1.5 w-full select-none ${durFinite ? "cursor-pointer" : "cursor-default"}`}
          style={{ touchAction: "none" }}
        >
          {[...Array(22)].map((_, i) => {
            const h = 4 + Math.sin(i * 1.5) * 4 + Math.sin(i * 0.8) * 3;
            const filled = progress > 0 && (i / 21) * 100 <= progress;
            return (
              <div
                key={i}
                className={cn("w-[3px] rounded-full transition-colors shrink-0", filled ? "bg-white" : "bg-white/30")}
                style={{ height: `${Math.max(4, h + 3)}px` }}
              />
            );
          })}
        </div>
        <div className="flex justify-between items-center">
          <span className="text-[10px] font-medium opacity-70 flex items-center gap-1">
            <Mic className="h-2.5 w-2.5" /> Nota de voz
          </span>
          <span className="text-[10px] opacity-60">{fmt(durFinite ? (progress / 100) * duration : 0)}</span>
        </div>
      </div>
    </div>
  );
}

function getFileInfo(name?: string, url?: string, type?: string) {
  const raw = name || url || "";
  const cleanUrl = raw.split("?")[0];
  const parts = cleanUrl.split(".");
  const ext = parts.length > 1 ? parts.pop()!.toLowerCase() : "";

  const isXml = ext === "xml" || (type || "").includes("xml");
  const isZip = ["zip", "rar", "7z", "tar", "gz"].includes(ext) || (type || "").includes("zip") || (type || "").includes("compressed");
  const isPdf = ext === "pdf" || (type || "").includes("pdf");
  const isSpreadsheet = ["xls", "xlsx", "csv"].includes(ext) || (type || "").includes("spreadsheet") || (type || "").includes("excel") || (type || "").includes("csv");
  const isWord = ["doc", "docx"].includes(ext) || (type || "").includes("word") || (type || "").includes("document");
  const isText = ["txt", "json", "log", "sql", "yaml", "yml", "html", "htm"].includes(ext) || (type || "").startsWith("text/");

  const isHikConfig = cleanUrl.toLowerCase().includes("configurationdata") || 
                      cleanUrl.toLowerCase().includes("configurationfile") ||
                      (raw.toLowerCase().includes("configurationdata") || raw.toLowerCase().includes("configurationfile"));
  const isSadpXml = isXml && /(?:DS-|iDS-|HIK-|AE-)[A-Za-z0-9\-\_\/]+/i.test(raw);

  let badge = ext ? ext.toUpperCase() : "DOC";
  let label = "Archivo adjunto";
  let cardBg = "from-slate-900/90 to-slate-950/90 border-slate-700/60";
  let badgeColor = "bg-slate-700/80 text-slate-200 border-slate-600";
  let iconColor = "text-slate-300";
  let Icon = FileText;
  let canPreview = false;
  let isHikvision = false;

  if (isHikConfig) {
    badge = "HIK";
    label = "Configuración Hikvision";
    cardBg = "from-red-950/70 to-neutral-950/90 border-red-500/50";
    badgeColor = "bg-red-500/20 text-red-300 border-red-500/40";
    iconColor = "text-red-400";
    Icon = ShieldCheck;
    canPreview = false;
    isHikvision = true;
  } else if (isSadpXml) {
    badge = "SADP";
    label = "Token Reseteo Hikvision";
    cardBg = "from-red-950/70 to-neutral-950/90 border-red-500/50";
    badgeColor = "bg-red-500/20 text-red-300 border-red-500/40";
    iconColor = "text-red-400";
    Icon = ShieldCheck;
    canPreview = true;
    isHikvision = true;
  } else if (isXml) {
    badge = "XML";
    label = "Documento XML";
    cardBg = "from-amber-950/60 to-neutral-950/80 border-amber-500/40";
    badgeColor = "bg-amber-500/20 text-amber-300 border-amber-500/40";
    iconColor = "text-amber-400";
    Icon = FileCode;
    canPreview = true;
  } else if (isZip) {
    badge = ext ? ext.toUpperCase() : "ZIP";
    label = `Comprimido (${badge})`;
    cardBg = "from-purple-950/60 to-neutral-950/80 border-purple-500/40";
    badgeColor = "bg-purple-500/20 text-purple-300 border-purple-500/40";
    iconColor = "text-purple-400";
    Icon = FileArchive;
    canPreview = false;
  } else if (isPdf) {
    badge = "PDF";
    label = "Documento PDF";
    cardBg = "from-rose-950/60 to-neutral-950/80 border-rose-500/40";
    badgeColor = "bg-rose-500/20 text-rose-300 border-rose-500/40";
    iconColor = "text-rose-400";
    Icon = FileText;
    canPreview = true;
  } else if (isSpreadsheet) {
    badge = ext === "csv" ? "CSV" : "EXCEL";
    label = ext === "csv" ? "Archivo CSV" : "Hoja de Cálculo";
    cardBg = "from-emerald-950/60 to-neutral-950/80 border-emerald-500/40";
    badgeColor = "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
    iconColor = "text-emerald-400";
    Icon = FileSpreadsheet;
    canPreview = ext === "csv";
  } else if (isWord) {
    badge = "WORD";
    label = "Documento Word";
    cardBg = "from-blue-950/60 to-neutral-950/80 border-blue-500/40";
    badgeColor = "bg-blue-500/20 text-blue-300 border-blue-500/40";
    iconColor = "text-blue-400";
    Icon = FileText;
    canPreview = false;
  } else if (isText) {
    badge = ext ? ext.toUpperCase() : "TXT";
    label = `Archivo ${badge}`;
    cardBg = "from-sky-950/60 to-neutral-950/80 border-sky-500/40";
    badgeColor = "bg-sky-500/20 text-sky-300 border-sky-500/40";
    iconColor = "text-sky-400";
    Icon = FileCode;
    canPreview = true;
  }

  const displayName = name || (cleanUrl.split("/").pop()) || "archivo";

  return { ext, badge, label, cardBg, badgeColor, iconColor, Icon, canPreview, isHikvision, displayName };
}

function MediaPreview({ url, type, name, onImageClick, onHikvisionInspect, isSavedSticker, savingSticker, onSaveSticker }: { 
  url: string; 
  type?: string; 
  name?: string; 
  onImageClick?: (url: string, type?: string, name?: string) => void;
  onHikvisionInspect?: (url: string, name?: string) => void;
  isSavedSticker?: boolean;
  savingSticker?: boolean;
  onSaveSticker?: () => void;
}) {
  if (!url) return null;
  const cleanUrl = url.split("?")[0];
  const nameExt = name && name.includes(".") ? name.split("?")[0].split(".").pop()?.toLowerCase() ?? "" : "";
  const urlExt = cleanUrl.includes(".") ? cleanUrl.split(".").pop()?.toLowerCase() ?? "" : "";
  const audioExts = ["webm", "ogg", "mp3", "wav", "m4a", "aac", "opus"];
  const videoExts = ["mp4", "mov", "webm", "mkv"];
  const imageExts = ["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp"];
  const knownExts = [...audioExts, ...videoExts, ...imageExts, "pdf", "xml", "zip", "rar", "7z", "csv", "xls", "xlsx", "doc", "docx", "txt"];
  const ext = (knownExts.includes(nameExt) ? nameExt : urlExt) || nameExt || "";

  const lowerRawType = String(type || "").toLowerCase().trim();
  const isWhatsappSticker =
    lowerRawType === "sticker" ||
    lowerRawType.includes("+sticker") ||
    ext === "webp";

  // Si el type es genérico o "sticker", inferir MIME real
  const isGeneric = !type || type === "application/octet-stream" || lowerRawType === "sticker";
  const t = (!isGeneric ? lowerRawType.replace(/\+sticker$/i, "") : "")
    || (lowerRawType === "sticker" ? (videoExts.includes(ext) ? `video/${ext}` : `image/${imageExts.includes(ext) ? (ext === "jpg" ? "jpeg" : ext) : "webp"}`) : "")
    || (imageExts.includes(ext) ? `image/${ext === "jpg" ? "jpeg" : ext}` : "")
    || (videoExts.includes(ext) ? `video/${ext}` : "")
    || (audioExts.includes(ext) ? `audio/${ext === "mp3" ? "mpeg" : ext}` : "")
    || (ext === "pdf" ? "application/pdf" : "")
    || lowerRawType
    || "";

  const cachedUrl = toCachedMediaUrl(url);

  if (t.startsWith("image/")) {
    const canQuickSaveSticker = Boolean(onSaveSticker && (isWhatsappSticker || t === "image/webp" || t === "image/gif"));
    return (
      <div className="relative group/media inline-block mt-1">
        <div 
          onClick={() => onImageClick?.(url, t, name)} 
          className="block cursor-pointer transition-transform hover:scale-[1.01] active:scale-[0.99]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={cachedUrl}
            alt={name || (isWhatsappSticker ? "sticker" : "imagen")}
            loading="lazy"
            className={
              isWhatsappSticker
                ? "max-w-[175px] max-h-44 rounded-xl object-contain"
                : "max-w-[280px] max-h-60 rounded-xl object-cover border border-white/20 shadow-sm bg-black/20"
            }
          />
        </div>
        {canQuickSaveSticker && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSaveSticker?.();
            }}
            disabled={savingSticker}
            title={isSavedSticker ? "Guardado en Mis Stickers" : "Guardar en Mis Stickers"}
            className={cn(
              "mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-semibold border transition-all backdrop-blur-sm",
              isSavedSticker
                ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30"
                : "bg-black/55 hover:bg-violet-600 text-white border-white/15"
            )}
          >
            {savingSticker ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : isSavedSticker ? (
              <Check className="h-3 w-3" />
            ) : (
              <Bookmark className="h-3 w-3" />
            )}
            <span>{isSavedSticker ? "En Mis Stickers" : "Guardar sticker"}</span>
          </button>
        )}
      </div>
    );
  }
  if (t.startsWith("video/")) {
    const isNote = (name || url).includes("nota-video");
    if (isNote) return <VideoNote url={url} type={t} />;
    const videoSrcWithThumb = cachedUrl.includes("#") ? cachedUrl : `${cachedUrl}#t=0.1`;
    return (
      <div className="mt-1.5 rounded-xl overflow-hidden bg-neutral-950/90 border border-white/20 max-w-[300px] shadow-md">
        <div className="relative group">
          <video
            src={videoSrcWithThumb}
            preload="metadata"
            controls
            playsInline
            className="w-full max-h-56 object-contain bg-black"
          />
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onImageClick?.(url, t, name);
            }}
            title="Ampliar video en pantalla completa"
            className="absolute top-2 right-2 px-2 py-1 rounded-lg bg-black/70 hover:bg-black/90 text-white text-[10px] font-semibold flex items-center gap-1 border border-white/20 opacity-85 hover:opacity-100 transition"
          >
            <Eye className="h-3 w-3 text-violet-300" />
            <span>Ampliar</span>
          </button>
        </div>
        {name && (
          <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 border-t border-white/10 bg-neutral-900/90">
            <p className="text-[11px] font-medium text-white/85 truncate" title={name}>{name}</p>
          </div>
        )}
      </div>
    );
  }
  if (t.startsWith("audio/")) {
    return <AudioPlayer url={url} />;
  }

  const { badge, label, cardBg, badgeColor, iconColor, Icon, canPreview, isHikvision, displayName } = getFileInfo(name, url, t);
  const isPdfDoc = badge === "PDF" || t === "application/pdf" || ext === "pdf";
    
  const handleDownload = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    try {
      const res = await fetch(cachedUrl);
      const blob = await res.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = displayName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (err) {
      window.open(cachedUrl, "_blank");
    }
  };

  return (
    <div className={cn(
      "mt-1.5 flex flex-col rounded-xl border p-3 min-w-0 max-w-[460px] w-full shadow-md transition-all bg-gradient-to-br",
      cardBg
    )}>
      {isPdfDoc && (
        <div
          onClick={() => onImageClick?.(url, "application/pdf", displayName)}
          className="relative mb-2.5 rounded-lg overflow-hidden border border-white/15 bg-white h-40 cursor-pointer group"
          title="Clic para abrir vista previa completa del PDF"
        >
          <iframe
            src={`${cachedUrl}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
            title={displayName}
            loading="lazy"
            className="w-full h-full pointer-events-none border-0"
          />
          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition flex items-end justify-end p-2">
            <span className="px-2 py-1 rounded-md bg-black/75 text-white text-[10px] font-semibold flex items-center gap-1 shadow">
              <Eye className="h-3 w-3 text-amber-300" />
              Ampliar PDF
            </span>
          </div>
        </div>
      )}
      <div className="flex items-start gap-3">
        <div className={cn(
          "h-11 w-11 rounded-xl flex flex-col items-center justify-center shrink-0 border shadow-inner mt-0.5",
          badgeColor
        )}>
          <Icon className={cn("h-5 w-5", iconColor)} />
          <span className="text-[8px] font-black tracking-tight leading-none mt-0.5 uppercase">{badge}</span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-white break-all leading-snug select-text" title={displayName}>
            {displayName}
          </p>
          <div className="flex items-center gap-1.5 mt-1">
            <span className={cn("text-[9px] font-extrabold px-1.5 py-0.5 rounded border uppercase", badgeColor)}>
              {badge}
            </span>
            <span className="text-[11px] text-white/70">{label}</span>
          </div>
        </div>
      </div>

      {/* Botones de acción: Inspección Hikvision, Vista Previa y Descargar */}
      <div className="flex items-center gap-2 mt-3 pt-2.5 border-t border-white/10">
        {isHikvision && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onHikvisionInspect?.(url, displayName);
            }}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600/30 hover:bg-red-600/50 border border-red-500/40 active:scale-[0.98] transition text-xs font-semibold text-red-200 shadow-sm"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-red-400" />
            <span>Inspeccionar</span>
          </button>
        )}
        {canPreview && !isHikvision && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onImageClick?.(url, t, displayName);
            }}
            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 active:scale-[0.98] transition text-xs font-medium text-white shadow-sm"
          >
            <Eye className="h-3.5 w-3.5 text-amber-300" />
            <span>Vista previa</span>
          </button>
        )}
        <a
          href={cachedUrl}
          onClick={handleDownload}
          download={displayName}
          className={cn(
            "flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 active:scale-[0.98] transition text-xs font-medium text-white shadow-sm",
            (canPreview || isHikvision) ? "flex-1" : "w-full"
          )}
        >
          <Download className="h-3.5 w-3.5 text-emerald-300" />
          <span>Descargar</span>
        </a>
      </div>
    </div>
  );
}

const Bubble = React.memo(function Bubble({ m, showHeader = true, clienteName, onImageClick, onHikvisionInspect, agentEmail, onMessageUpdate, onReply, onJumpToQuoted, fallbackCaseId, onRetrySend, isSavedSticker, savingSticker, onSaveSticker }: {
  m: UnifiedMessage;
  showHeader?: boolean;
  clienteName: string;
  onImageClick?: (url: string, type?: string, name?: string) => void;
  onHikvisionInspect?: (url: string, name?: string) => void;
  agentEmail: string | null;
  onMessageUpdate?: (historyType: "histcliente" | "histtecnico", originalIndex: number, fieldsToUpdate: any) => void;
  onReply?: (m: UnifiedMessage) => void;
  onJumpToQuoted?: (m: UnifiedMessage) => void;
  fallbackCaseId?: string | number;
  onRetrySend?: (m: UnifiedMessage) => void;
  isSavedSticker?: boolean;
  savingSticker?: boolean;
  onSaveSticker?: (m: UnifiedMessage) => void;
}) {
  const isCliente = m.source === "user";
  const isIA = m.source === "assistant";
  // Si sourceCaseId es un group key (tel:xxx, case:xxx), usar fallbackCaseId (targetId real)
  const rawCaseId = m.sourceCaseId;
  const isGroupKey = typeof rawCaseId === "string" && (rawCaseId.startsWith("tel:") || rawCaseId.startsWith("case:"));
  const caseId = isGroupKey ? (fallbackCaseId ?? rawCaseId) : rawCaseId;
  const isTecnico = m.source === "tecnico";
  const isNota = m.source === "nota";
  const isSeparator = m.content?.startsWith("── Nueva conversación");

  const [showEmojiPicker, setShowEmojiPicker] = React.useState(false);
  const [showDeleteMenu, setShowDeleteMenu] = React.useState(false);
  const [showActionMenu, setShowActionMenu] = React.useState(false);
  const [showInfoModal, setShowInfoModal] = React.useState(false);
  const [showForwardModal, setShowForwardModal] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [editText, setEditText] = React.useState("");
  const [savingEdit, setSavingEdit] = React.useState(false);
  const [transcription, setTranscription] = React.useState<string | undefined>(m.transcription);
  const [transcribing, setTranscribing] = React.useState(false);
  const [menuPos, setMenuPos] = React.useState<{ top: number; left: number } | null>(null);
  const menuBtnRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => { setTranscription(m.transcription); }, [m.transcription]);

  // Cerrar todos los menús al hacer clic fuera
  const menuRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!showActionMenu && !showEmojiPicker && !showDeleteMenu) return;
    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (menuRef.current && menuRef.current.contains(target)) return;
      // También ignorar clics dentro del portal del menú
      const portalEl = (target as HTMLElement)?.closest?.("[data-menu-portal]");
      if (portalEl) return;
      setShowActionMenu(false);
      setShowEmojiPicker(false);
      setShowDeleteMenu(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showActionMenu, showEmojiPicker, showDeleteMenu]);

  // El mediaType puede venir genérico desde WhatsApp, así que también se mira la extensión.
  const audioExtensions = ["ogg", "opus", "mp3", "wav", "m4a", "aac", "webm"];
  const mediaExt = (m.fileName || m.mediaUrl || "").split("?")[0].split(".").pop()?.toLowerCase() || "";
  const isAudio = !!m.mediaUrl && !m.deleted && (
    String(m.mediaType || "").startsWith("audio/") ||
    String(m.mediaType || "") === "audio" ||
    audioExtensions.includes(mediaExt)
  );

  async function handleTranscribe() {
    if (!caseId || m.originalIndex === undefined || !m.historyType) {
      toast.error("No se puede transcribir este mensaje");
      return;
    }
    setTranscribing(true);
    try {
      const res = await fetch(`/api/messages/${caseId}/${m.originalIndex}/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ historyType: m.historyType })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.transcription) {
        toast.error("No se pudo transcribir", { description: data?.error || `HTTP ${res.status}` });
        return;
      }
      setTranscription(data.transcription);
      onMessageUpdate?.(m.historyType, m.originalIndex, { transcription: data.transcription });
    } catch (e) {
      console.error("[Bubble] Error transcribiendo:", e);
      toast.error("Error de red al transcribir");
    } finally {
      setTranscribing(false);
    }
  }

  function handleCopy() {
    const text = m.content || "";
    if (!text) { toast.error("No hay texto para copiar"); return; }
    navigator.clipboard.writeText(text).then(
      () => toast.success("Texto copiado"),
      () => toast.error("No se pudo copiar")
    );
    setShowActionMenu(false);
  }

  function handleDownload() {
    if (!m.mediaUrl) return;
    const a = document.createElement("a");
    a.href = m.mediaUrl;
    a.download = m.fileName || "archivo";
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setShowActionMenu(false);
  }

  function startEdit() {
    setEditText(m.content || "");
    setEditing(true);
    setShowActionMenu(false);
  }

  async function handleTogglePin() {
    if (!caseId || !m.historyType) {
      toast.error("No se puede fijar: faltan datos del mensaje");
      return;
    }
    setShowActionMenu(false);
    try {
      const res = await fetch(`/api/messages/${caseId}/${m.originalIndex}/pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ historyType: m.historyType }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("No se pudo fijar", { description: data?.error || `HTTP ${res.status}` });
        return;
      }
      onMessageUpdate?.(m.historyType, m.originalIndex!, { pinned: data.pinned });
      toast.success(data.pinned ? "Mensaje fijado" : "Mensaje desfijado");
    } catch (e) {
      console.error("[Bubble] Error fijando:", e);
      toast.error("Error de red al fijar");
    }
  }

  async function handleToggleStar() {
    if (!caseId || !m.historyType) {
      toast.error("No se puede destacar: faltan datos del mensaje");
      return;
    }
    setShowActionMenu(false);
    try {
      const res = await fetch(`/api/messages/${caseId}/${m.originalIndex}/star`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ historyType: m.historyType }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("No se pudo destacar", { description: data?.error || `HTTP ${res.status}` });
        return;
      }
      onMessageUpdate?.(m.historyType, m.originalIndex!, { starred: data.starred });
      toast.success(data.starred ? "Mensaje destacado" : "Mensaje no destacado");
    } catch (e) {
      console.error("[Bubble] Error destacando:", e);
      toast.error("Error de red al destacar");
    }
  }

  async function saveEdit() {
    if (!editText.trim()) { toast.error("El mensaje no puede estar vacío"); return; }
    if (!caseId || !m.historyType) {
      toast.error("No se puede editar: faltan datos del mensaje", { description: `caseId=${caseId} type=${m.historyType}` });
      return;
    }
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/messages/${caseId}/${m.originalIndex}/edit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ historyType: m.historyType, content: editText.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("No se pudo editar", { description: data?.error || `HTTP ${res.status}` });
        return;
      }
      onMessageUpdate?.(m.historyType, m.originalIndex!, { content: editText.trim(), edited: true });
      toast.success("Mensaje editado");
      setEditing(false);
    } catch (e) {
      console.error("[Bubble] Error editando:", e);
      toast.error("Error de red al editar");
    } finally {
      setSavingEdit(false);
    }
  }

  if (isSeparator) {
    return (
      <div className="flex items-center gap-3 py-3 my-2 text-xs text-muted-foreground">
        <div className="flex-1 h-px bg-border" />
        <span>{m.content}</span>
        <div className="flex-1 h-px bg-border" />
      </div>
    );
  }
  
  // Verificar si el mensaje está eliminado para el usuario actual
  const isDeletedForMe = m.deleted_for_me?.includes(agentEmail || "");
  const isDeletedForEveryone = m.deleted;

  // Emojis comunes
  const commonEmojis = ["👍", "❤️", "😂", "😮", "😢", "😡", "🎉", "🔥", "👏", "✅"];

  const handleReaction = async (emoji: string) => {
    if (!agentEmail || m.originalIndex === undefined || !m.historyType || !caseId) {
      console.error("[Bubble] Datos faltantes para reacción", { agentEmail, originalIndex: m.originalIndex, historyType: m.historyType, caseId });
      return;
    }

    // Actualización local/optimista sin recargar pantalla
    const reactions = m.reactions || [];
    const existingReactionIndex = reactions.findIndex(
      (r: any) => r.emoji === emoji && r.author === agentEmail
    );
    let updatedReactions;
    if (existingReactionIndex >= 0) {
      updatedReactions = reactions.filter((_: any, i: number) => i !== existingReactionIndex);
    } else {
      updatedReactions = [
        ...reactions,
        { emoji, author: agentEmail, time: new Date().toISOString() }
      ];
    }

    if (onMessageUpdate) {
      onMessageUpdate(m.historyType, m.originalIndex, { reactions: updatedReactions });
    }
    setShowEmojiPicker(false);
    
    try {
      const res = await fetch(`/api/messages/${caseId}/${m.originalIndex}/reaction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emoji, author: agentEmail, historyType: m.historyType })
      });
      if (!res.ok) {
        // En caso de error, podríamos revertir, pero lo mantenemos simple e intuitivo
      }
    } catch (e) {
      console.error("Error al agregar reacción:", e);
    }
  };

  const handleDelete = async (deleteType: "for_everyone" | "for_me") => {
    if (!agentEmail || m.originalIndex === undefined || !m.historyType || !caseId) {
      console.error("[Bubble] Datos faltantes para eliminar", { agentEmail, originalIndex: m.originalIndex, historyType: m.historyType, caseId });
      toast.error("No se puede eliminar: faltan datos del mensaje", { description: `caseId=${caseId} idx=${m.originalIndex} type=${m.historyType}` });
      return;
    }

    // Actualización local/optimista sin recargar pantalla
    if (onMessageUpdate) {
      if (deleteType === "for_everyone") {
        onMessageUpdate(m.historyType, m.originalIndex, { deleted: true, content: "" });
      } else {
        const deletedForMe = m.deleted_for_me || [];
        onMessageUpdate(m.historyType, m.originalIndex, { deleted_for_me: [...deletedForMe, agentEmail] });
      }
    }
    setShowDeleteMenu(false);
    
    try {
      const res = await fetch(`/api/messages/${caseId}/${m.originalIndex}/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deleteType, author: agentEmail, historyType: m.historyType })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        console.error("[Bubble] Delete API error:", res.status, errData);
        toast.error("Error al eliminar", { description: errData.error || `HTTP ${res.status}` });
        // Revertir el borrado visual: el mensaje sigue en el teléfono del cliente
        if (deleteType === "for_everyone" && onMessageUpdate) {
          onMessageUpdate(m.historyType, m.originalIndex, { deleted: false, content: m.content });
        }
      } else {
        if (deleteType === "for_everyone") {
          toast.success("Mensaje eliminado para todos");
        }
      }
    } catch (e) {
      console.error("Error al eliminar mensaje:", e);
      toast.error("Error de red al eliminar");
      if (deleteType === "for_everyone" && onMessageUpdate) {
        onMessageUpdate(m.historyType, m.originalIndex, { deleted: false, content: m.content });
      }
    }
  };

  if (isDeletedForMe || isDeletedForEveryone) {
    // Mensaje eliminado - mostrar placeholder
    return (
      <div className={cn("flex", isCliente ? "justify-start" : "justify-end")}>
        <div className={cn(
          "max-w-[85%] sm:max-w-[78%] rounded-2xl px-3.5 sm:px-4 py-2 shadow-sm bg-muted/50 text-muted-foreground text-sm italic"
        )}>
          {isDeletedForEveryone ? "Este mensaje fue eliminado" : "Eliminaste este mensaje"}
        </div>
      </div>
    );
  }

  if (isNota) {
    return (
      <div id={`msg-${m.id}`} className="flex justify-center group relative">
        <div className={cn(
          "max-w-[85%] rounded-xl px-4 py-2 bg-amber-50 dark:bg-amber-900/20 border text-amber-800 dark:text-amber-200 relative",
          m.pinned ? "border-amber-400 ring-2 ring-amber-400/80 shadow-md shadow-amber-500/10" : "border-amber-200 dark:border-amber-800"
        )}>
          {m.pinned && (
            <div className="absolute -top-2.5 right-3 flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full shadow-md z-10 bg-amber-500 text-white border border-amber-400">
              <Pin className="h-2.5 w-2.5 fill-white" /> Fijado
            </div>
          )}
          <div className="flex items-center justify-between gap-1.5 text-[10px] font-semibold mb-0.5 opacity-75">
            <span className="flex items-center gap-1.5">
              <StickyNote className="h-3 w-3" /> Nota interna · {m.authorName || "Agente"}
            </span>
            <button
              onClick={handleTogglePin}
              className={cn("p-1 rounded-full hover:bg-black/10 transition-colors opacity-0 group-hover:opacity-100", m.pinned && "opacity-100 text-amber-600")}
              title={m.pinned ? "Desfijar nota" : "Fijar nota"}
            >
              <Pin className={cn("h-3 w-3", m.pinned && "fill-amber-600")} />
            </button>
          </div>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{m.content}</p>
          <p className="text-[10px] mt-1 opacity-60 text-right" suppressHydrationWarning title={formatFullTime(m.time)}>{formatTime(m.time)}</p>
        </div>
      </div>
    );
  }

  return (
    <div id={`msg-${m.id}`} className={cn("flex flex-wrap group relative", isCliente ? "justify-start" : "justify-end")}>
      <div className={cn(
        "max-w-[85%] sm:max-w-[78%] rounded-2xl px-3.5 sm:px-4 py-2 shadow-sm relative",
        isCliente && "bg-card border border-border rounded-bl-sm",
        isIA && "bg-gradient-to-br from-violet-500/95 to-violet-600/95 text-white rounded-br-sm",
        isTecnico && "bg-brand-700 text-white rounded-br-sm",
        m.pinned && (isCliente ? "ring-2 ring-amber-400 border-amber-400 dark:border-amber-500 shadow-md shadow-amber-500/15" : "ring-2 ring-amber-300 shadow-md shadow-amber-500/25")
      )}>
        {m.pinned && (
          <div className={cn(
            "absolute -top-2.5 right-3 flex items-center gap-1 text-[9px] font-bold px-2 py-0.5 rounded-full shadow-md z-10",
            "bg-amber-500 text-white border border-amber-400"
          )}>
            <Pin className="h-2.5 w-2.5 fill-white" /> Fijado
          </div>
        )}
        {m.starred && (
          <div className={cn(
            "absolute -top-2 flex items-center gap-0.5 text-[9px] font-medium px-1.5 py-0.5 rounded-full shadow-sm",
            m.pinned ? "-top-5 " : "",
            "bg-amber-100 text-amber-700 border border-amber-300"
          )}>
            <Star className="h-2.5 w-2.5 fill-amber-500 text-amber-500" /> Destacado
          </div>
        )}
        <div className={cn(
          "flex items-center gap-1.5 text-[10px] font-semibold mb-0.5",
          !showHeader && "hidden",
          isCliente && "text-muted-foreground",
          (isIA || isTecnico) && "opacity-90"
        )}>
          {isCliente && <><User className="h-3 w-3" /> {clienteName || "Cliente"}</>}
          {isIA && <><Bot className="h-3 w-3" /> {m.authorName || "IA · Asistente"}</>}
          {isTecnico && <><User className="h-3 w-3" /> {m.authorName || "Técnico"}</>}
        </div>

        {m.mediaUrl && (
          <MediaPreview
            url={m.mediaUrl}
            type={m.mediaType}
            name={m.fileName}
            onImageClick={onImageClick}
            onHikvisionInspect={onHikvisionInspect}
            isSavedSticker={isSavedSticker}
            savingSticker={savingSticker}
            onSaveSticker={onSaveSticker ? () => onSaveSticker(m) : undefined}
          />
        )}
        {!m.mediaUrl && (
          m.mediaType?.startsWith("video") ||
          (m.fileName && /\.(mp4|mov|webm|mkv)$/i.test(m.fileName)) ||
          m.content?.trim() === "[Video en optimización...]" ||
          (Boolean(m.content?.trim().startsWith("[Procesando")) && m.content!.toLowerCase().includes("video"))
        ) && (
          <div className="relative w-[220px] h-[124px] rounded-xl bg-slate-900 flex flex-col items-center justify-center border border-white/10 overflow-hidden shadow-inner my-1">
            <div className="flex flex-col items-center gap-2 text-white/80">
              <div className="w-10 h-10 rounded-full bg-black/40 flex items-center justify-center border border-white/20">
                <Loader2 className="w-5 h-5 text-white/90 animate-spin" />
              </div>
              <span className="text-[11px] font-medium tracking-wide text-white/70">Video</span>
            </div>
          </div>
        )}
        {!m.mediaUrl && extractFirstUrl(m.content) && (
          <LinkPreviewCard url={extractFirstUrl(m.content)!} isCliente={isCliente} />
        )}

        {isAudio && transcription && (
          <div className={cn(
            "mt-1.5 px-2.5 py-1.5 rounded-lg text-xs leading-relaxed whitespace-pre-wrap break-words max-w-[260px]",
            isCliente ? "bg-muted/60 text-muted-foreground" : "bg-white/10 text-white/80"
          )}>
            <p className={cn("font-semibold text-[10px] mb-0.5 flex items-center gap-1", isCliente ? "text-muted-foreground" : "text-white/60")}>
              <FileText className="h-2.5 w-2.5" /> Transcripción
            </p>
            {transcription}
          </div>
        )}
        
        {/* Cita (reply-to) */}
        {m.replyTo && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onJumpToQuoted?.(m);
            }}
            title="Ir al mensaje citado"
            className={cn(
              "mb-1.5 px-2 py-1 rounded-lg border-l-2 text-xs text-left w-full cursor-pointer transition-colors",
              isCliente ? "bg-muted/50 hover:bg-muted/80 border-muted-foreground/40" : "bg-white/10 hover:bg-white/20 border-white/40"
            )}
          >
            <p className={cn("font-semibold text-[10px]", isCliente ? "text-muted-foreground" : "text-white/70")}>
              {m.replyTo.author}
            </p>
            <p className={cn("truncate", isCliente ? "text-muted-foreground" : "text-white/60")}>
              {m.replyTo.content}
            </p>
          </button>
        )}
        
        {/* Contenido con detección de [SUGERENCIAS] o edición inline */}
        {editing ? (
          <div className="mt-1 space-y-2">
            <textarea
              value={editText}
              onChange={e => setEditText(e.target.value)}
              className="w-full px-2 py-1.5 text-sm rounded-lg border border-border bg-background text-foreground resize-none"
              rows={3}
              autoFocus
            />
            <div className="flex gap-2 justify-end">
              <button onClick={() => setEditing(false)} className="px-3 py-1 text-xs rounded-lg border border-border hover:bg-muted">Cancelar</button>
              <button onClick={saveEdit} disabled={savingEdit} className="px-3 py-1 text-xs rounded-lg bg-brand-700 text-white hover:bg-brand-800 disabled:opacity-60">
                {savingEdit ? "Guardando…" : "Guardar"}
              </button>
            </div>
          </div>
        ) : (
          (() => {
            const trimmed = m.content?.trim() || "";
            const isPlaceholder = !trimmed ||
              trimmed.startsWith("[Procesando") ||
              trimmed.startsWith("[Archivo adjunto:") ||
              trimmed === "[Video en optimización...]";
            if (isPlaceholder) return null;
            return (
              <div className="text-sm leading-relaxed whitespace-pre-wrap break-words mt-1" suppressHydrationWarning>
                {m.content?.includes("[SUGERENCIAS:") ? (
                  <>
                    {m.content.split("[SUGERENCIAS:")[0]}
                    <div className="flex flex-wrap gap-2 mt-2">
                      {m.content
                        .match(/\[SUGERENCIAS:\s*(.+?)\]/)?.[1]
                        .split(",")
                        .map((opt, idx) => (
                          <div
                            key={idx}
                            className={cn(
                              "px-3 py-1 rounded-full text-xs font-semibold border transition-all",
                              isCliente 
                                ? "bg-brand-50 text-brand-700 border-brand-200" 
                                : "bg-white/20 text-white border-white/40"
                            )}
                          >
                            {opt.trim()}
                          </div>
                        ))}
                    </div>
                    {m.content.split("]")[1]}
                  </>
                ) : (
                  <FormattedTextWithLinks text={m.content} isCliente={isCliente} />
                )}
              </div>
            );
          })()
        )}

        <div className={cn(
          "flex items-center gap-2 text-[10px] mt-1",
          isCliente ? "text-muted-foreground" : "text-white/75 justify-end"
        )}>
          <span suppressHydrationWarning title={formatFullTime(m.time)}>{formatTime(m.time)}</span>
          {m.edited && <span className="italic opacity-60">· editado</span>}
          {isTecnico && m.status === "pending" && (
            <span title="En cola de entrega (se enviará automáticamente)" className="inline-flex items-center text-white/60">
              <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none"><path d="M13.5 4L6.5 11 3 7.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
            </span>
          )}
          {isTecnico && m.status === "sent" && !m.read_at && (
            <span title="Entregado (sin leer aún)" className="inline-flex items-center text-white/65">
              <svg className="h-3.5 w-3.5 -mr-1.5" viewBox="0 0 16 16" fill="none"><path d="M2 8L6 12 14 4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"/></svg>
              <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none"><path d="M2 8L6 12 14 4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"/></svg>
            </span>
          )}
          {isTecnico && isAudio && m.played_at && (
            <span
              title="Audio reproducido por el cliente"
              className="inline-flex items-center gap-0.5 rounded-full bg-cyan-300 text-slate-950 px-1.5 py-[1px] text-[9px] font-bold leading-none shadow-xs"
            >
              <span className="inline-flex items-center">
                <svg className="h-3 w-3 -mr-1.5" viewBox="0 0 16 16" fill="none"><path d="M2 8L6 12 14 4" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                <svg className="h-3 w-3" viewBox="0 0 16 16" fill="none"><path d="M2 8L6 12 14 4" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </span>
              <span>Escuchado</span>
            </span>
          )}
          {isTecnico && !(isAudio && m.played_at) && m.read_at && (
            <span
              title="Leído por el cliente"
              className="inline-flex items-center gap-0.5 rounded-full bg-amber-300 text-slate-950 px-1.5 py-[1px] text-[9px] font-bold leading-none shadow-xs"
            >
              <span className="inline-flex items-center">
                <svg className="h-3 w-3 -mr-1.5" viewBox="0 0 16 16" fill="none"><path d="M2 8L6 12 14 4" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                <svg className="h-3 w-3" viewBox="0 0 16 16" fill="none"><path d="M2 8L6 12 14 4" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </span>
              <span>Leído</span>
            </span>
          )}
          {m.status === "error" && onRetrySend && (
            <button
              onClick={() => onRetrySend(m)}
              className="text-red-400 hover:text-red-300 underline text-[10px]"
              title="Reintentar envío a WhatsApp"
            >
              ❌ Reintentar
            </button>
          )}
        </div>

        {/* Botones de acción: esquina superior derecha (opacity on hover) */}
        <div ref={menuRef} className="absolute top-1 right-1 z-20">
          <div className={cn(
            "flex items-center gap-0.5 transition-opacity",
            (showActionMenu || showEmojiPicker || showDeleteMenu) ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          )}>
            <button
              onClick={handleTogglePin}
              className={cn(
                "p-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10 transition-colors",
                m.pinned ? "text-amber-500 font-bold opacity-100" : "opacity-80 hover:opacity-100"
              )}
              title={m.pinned ? "Desfijar mensaje" : "Fijar mensaje"}
            >
              <Pin className={cn("h-3.5 w-3.5", m.pinned && "fill-amber-500 text-amber-500")} />
            </button>
            <button
              onClick={() => {
                if (!showEmojiPicker && menuBtnRef.current) {
                  const r = menuBtnRef.current.getBoundingClientRect();
                  const menuH = 44;
                  const top = r.bottom + 4 + menuH > window.innerHeight ? r.top - menuH - 4 : r.bottom + 4;
                  setMenuPos({ top, left: Math.min(r.right - 200, window.innerWidth - 210) });
                }
                setShowEmojiPicker(!showEmojiPicker); setShowActionMenu(false); setShowDeleteMenu(false);
              }}
              className="p-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10"
              title="Reaccionar"
            >
              <Smile className="h-3.5 w-3.5" />
            </button>
            <button
              ref={menuBtnRef}
              onClick={() => {
                if (!showActionMenu && menuBtnRef.current) {
                  const r = menuBtnRef.current.getBoundingClientRect();
                  const menuH = 320;
                  const top = r.bottom + 4 + menuH > window.innerHeight ? r.top - menuH - 4 : r.bottom + 4;
                  setMenuPos({ top, left: Math.min(r.right - 180, window.innerWidth - 190) });
                }
                setShowActionMenu(!showActionMenu); setShowEmojiPicker(false); setShowDeleteMenu(false);
              }}
              className="p-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10"
              title="Más opciones"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Menús renderizados con portal para evitar recorte por overflow */}
        {showEmojiPicker && menuPos && createPortal(
          <div
            data-menu-portal
            className="fixed bg-card border border-border rounded-xl shadow-xl p-2 flex flex-wrap gap-1 z-[9999] w-[200px]"
            style={{ top: menuPos.top, left: menuPos.left }}
            onClick={(e) => e.stopPropagation()}
          >
            {commonEmojis.map(emoji => (
              <button
                key={emoji}
                onClick={() => { handleReaction(emoji); setShowEmojiPicker(false); }}
                className="w-8 h-8 rounded-lg hover:bg-muted flex items-center justify-center text-lg"
              >
                {emoji}
              </button>
            ))}
          </div>,
          document.body
        )}

        {/* Dropdown de acciones principal */}
        {showActionMenu && !showDeleteMenu && menuPos && createPortal(
          <div
            data-menu-portal
            className="fixed bg-card border border-border rounded-xl shadow-xl py-1 z-[9999] min-w-[180px] overflow-hidden"
            style={{ top: menuPos.top, left: menuPos.left }}
            onClick={(e) => e.stopPropagation()}
          >
            <button onClick={() => { setShowInfoModal(true); setShowActionMenu(false); }} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2">
              <Info className="h-3.5 w-3.5" /> Info del mensaje
            </button>
            {onReply && (
              <button onClick={() => { onReply(m); setShowActionMenu(false); }} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2">
                <Send className="h-3.5 w-3.5" /> Responder
              </button>
            )}
            {(isTecnico || isIA) && !m.mediaUrl && !m.deleted && m.historyType === "histtecnico" && (
              <button onClick={startEdit} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2">
                <Edit className="h-3.5 w-3.5" /> Editar
              </button>
            )}
            <button onClick={handleCopy} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2">
              <Copy className="h-3.5 w-3.5" /> Copiar texto
            </button>
            <button onClick={() => { setShowForwardModal(true); setShowActionMenu(false); }} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2">
              <Forward className="h-3.5 w-3.5" /> Reenviar
            </button>
            <button onClick={handleTogglePin} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2">
              <Pin className="h-3.5 w-3.5" /> {m.pinned ? "Desfijar" : "Fijar"}
            </button>
            <button onClick={handleToggleStar} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2">
              <Star className="h-3.5 w-3.5" /> {m.starred ? "Quitar destacado" : "Destacar"}
            </button>
            {isAudio && (
              <button onClick={() => { handleTranscribe(); setShowActionMenu(false); }} disabled={transcribing} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2 disabled:opacity-60">
                <Mic className="h-3.5 w-3.5" /> {transcribing ? "Transcribiendo…" : "Transcribir"}
              </button>
            )}
            {m.mediaUrl && (
              <button onClick={handleDownload} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2">
                <Download className="h-3.5 w-3.5" /> Guardar como
              </button>
            )}
            {m.mediaUrl && onSaveSticker && (
              String(m.mediaType || "").toLowerCase().includes("sticker") ||
              String(m.mediaType || "").toLowerCase().startsWith("image/") ||
              String(m.mediaType || "").toLowerCase().startsWith("video/") ||
              /\.(webp|gif|png|jpe?g|mp4|webm)(\?|$)/i.test(m.mediaUrl)
            ) && (
              <button
                onClick={() => {
                  onSaveSticker(m);
                  setShowActionMenu(false);
                }}
                disabled={savingSticker}
                className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2 text-violet-600 dark:text-violet-300 disabled:opacity-60"
              >
                {isSavedSticker ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Bookmark className="h-3.5 w-3.5" />}
                <span>{isSavedSticker ? "En Mis Stickers ✓" : "Guardar en Mis Stickers"}</span>
              </button>
            )}
            <div className="border-t border-border my-1" />
            <button onClick={() => {
              if (menuBtnRef.current) {
                const r = menuBtnRef.current.getBoundingClientRect();
                const menuH = 120;
                const top = r.bottom + 4 + menuH > window.innerHeight ? r.top - menuH - 4 : r.bottom + 4;
                setMenuPos({ top, left: Math.min(r.right - 180, window.innerWidth - 190) });
              }
              setShowDeleteMenu(true);
            }} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2 text-red-500">
              <Trash2 className="h-3.5 w-3.5" /> Eliminar
            </button>
          </div>,
          document.body
        )}

        {/* Submenú de eliminación */}
        {showDeleteMenu && menuPos && createPortal(
          <div
            data-menu-portal
            className="fixed bg-card border border-border rounded-xl shadow-xl py-1 z-[9999] min-w-[180px]"
            style={{ top: menuPos.top, left: menuPos.left }}
            onClick={(e) => e.stopPropagation()}
          >
            <button onClick={() => { setShowDeleteMenu(false); setShowActionMenu(true); }} className="w-full px-3 py-2 text-xs text-left hover:bg-muted flex items-center gap-2 text-muted-foreground">
              <ChevronDown className="h-3.5 w-3.5 rotate-90" /> Atrás
            </button>
            <div className="border-t border-border my-1" />
            <button onClick={() => handleDelete("for_me")} className="w-full px-3 py-2 text-xs text-left hover:bg-muted">
              Eliminar para mí
            </button>
            {isTecnico && (
              <button onClick={() => handleDelete("for_everyone")} className="w-full px-3 py-2 text-xs text-left hover:bg-muted text-red-500">
                Eliminar para todos
              </button>
            )}
          </div>,
          document.body
        )}

        {/* Modal de info del mensaje */}
      </div>

      {/* Modales fuera de la burbuja para que fixed positioning funcione */}
      {showInfoModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={() => setShowInfoModal(false)}>
            <div className="bg-card border border-border rounded-2xl shadow-2xl p-5 max-w-sm w-full mx-4 space-y-3" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold flex items-center gap-2"><Info className="h-4 w-4" /> Info del mensaje</h3>
                <button onClick={() => setShowInfoModal(false)} className="p-1 rounded-full hover:bg-muted"><X className="h-4 w-4" /></button>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between"><span className="text-muted-foreground">Autor</span><span className="font-medium">{m.authorName || m.source}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Fecha y hora</span><span className="font-medium">{new Date(m.time).toLocaleString("es-CR")}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Origen</span><span className="font-medium">{m.historyType === "histcliente" ? "Cliente" : m.historyType === "histtecnico" ? "Técnico/Bot" : "—"}</span></div>
                {m.messageId && <div className="flex justify-between"><span className="text-muted-foreground">Message ID</span><span className="font-mono text-[10px] break-all">{m.messageId}</span></div>}
                {m.mediaType && <div className="flex justify-between"><span className="text-muted-foreground">Tipo</span><span className="font-medium">{m.mediaType}</span></div>}
                {isTecnico && <div className="flex justify-between"><span className="text-muted-foreground">Estado</span><span className="font-medium">{isAudio && m.played_at ? "Escuchado" : m.read_at ? "Leído" : m.status === "sent" ? "Entregado" : m.status === "pending" ? "Pendiente" : m.status || "—"}</span></div>}
              </div>
            </div>
          </div>
        )}

        {/* Modal de reenviar */}
        {showForwardModal && (
          <ForwardModal
            message={m}
            agentEmail={agentEmail || undefined}
            onClose={() => setShowForwardModal(false)}
          />
        )}

      {/* Reacciones agrupadas por emoji — fuera de la burbuja, estilo WhatsApp */}
      {(() => {
        if (!m.reactions || m.reactions.length === 0) return null;

        const grouped: Record<string, { authors: string[]; emoji: string }> = {};
        for (const r of m.reactions) {
          if (!r || !r.emoji) continue;
          if (!grouped[r.emoji]) {
            grouped[r.emoji] = { authors: [], emoji: r.emoji };
          }
          if (r.author && !grouped[r.emoji].authors.includes(r.author)) {
            grouped[r.emoji].authors.push(r.author);
          }
        }

        const uniqueReactions = Object.values(grouped);
        if (uniqueReactions.length === 0) return null;

        const cleanedReactions = uniqueReactions.map(ur => {
          const cleanedAuthors = ur.authors.filter(a => {
            if (ur.authors.some(email => email.includes("@")) && !a.includes("@")) {
              return false;
            }
            return true;
          });
          return {
            ...ur,
            authors: cleanedAuthors.length > 0 ? cleanedAuthors : ur.authors
          };
        });

        return (
          <div className={cn(
            "w-full flex flex-wrap gap-1 mt-1 px-3",
            isCliente ? "justify-start" : "justify-end"
          )}>
            {cleanedReactions.map((ur, idx) => (
              <span
                key={idx}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-card border border-border shadow-sm hover:scale-110 transition-transform cursor-pointer"
                title={ur.authors.join(", ")}
                onClick={() => handleReaction(ur.emoji)}
              >
                {ur.emoji}
                {ur.authors.length > 1 && (
                  <span className="opacity-70 font-semibold">{ur.authors.length}</span>
                )}
              </span>
            ))}
          </div>
        );
      })()}

    </div>
  );
});

function ForwardModal({ message, agentEmail, onClose }: {
  message: UnifiedMessage;
  agentEmail?: string;
  onClose: () => void;
}) {
  const [tab, setTab] = React.useState<"case" | "number" | "agent">("case");
  const [search, setSearch] = React.useState("");
  const [cases, setCases] = React.useState<any[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [newNumber, setNewNumber] = React.useState("");
  const [agents, setAgents] = React.useState<any[]>([]);

  const supabase = React.useMemo(() => createClient(), []);

  React.useEffect(() => {
    if (tab === "case") searchCases();
    if (tab === "agent") searchAgents();
  }, [tab]);

  async function searchCases() {
    setLoading(true);
    const { data } = await supabase
      .from("sek_cases")
      .select("id, cliente, telefono, telefono_real, estado, channel")
      .in("estado", ["abierto", "escalado"])
      .order("created_at", { ascending: false })
      .limit(30);
    setCases(data || []);
    setLoading(false);
  }

  async function searchAgents() {
    setLoading(true);
    const { data } = await supabase
      .from("sek_agents")
      .select("email, nombre, rol")
      .eq("activo", true)
      .limit(20);
    setAgents(data || []);
    setLoading(false);
  }

  const filteredCases = cases.filter(c => {
    const q = search.toLowerCase();
    return !q || String(c.cliente || "").toLowerCase().includes(q) || String(c.telefono || "").includes(q) || String(c.telefono_real || "").includes(q);
  });

  async function forwardToCase(caseRow: any) {
    setSending(true);
    try {
      const payload: any = {
        case_id: caseRow.id,
        text: message.content || undefined,
      };
      if (message.mediaUrl) {
        payload.mediaUrl = message.mediaUrl;
        payload.mediaType = message.mediaType;
        payload.fileName = message.fileName;
      }
      const res = await fetch("/api/evolution/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("No se pudo reenviar", { description: data?.error || `HTTP ${res.status}` });
        return;
      }
      toast.success(`Reenviado a ${caseRow.cliente || caseRow.telefono}`);
      onClose();
    } catch (e) {
      console.error("[Forward] Error:", e);
      toast.error("Error de red al reenviar");
    } finally {
      setSending(false);
    }
  }

  async function forwardToNewNumber() {
    const clean = newNumber.replace(/[^\d]/g, "");
    if (clean.length < 8) { toast.error("Número inválido"); return; }
    setSending(true);
    try {
      const payload: any = {
        phone: clean,
        text: message.content || undefined,
      };
      if (message.mediaUrl) {
        payload.mediaUrl = message.mediaUrl;
        payload.mediaType = message.mediaType;
        payload.fileName = message.fileName;
      }
      const res = await fetch("/api/evolution/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error("No se pudo reenviar", { description: data?.error || `HTTP ${res.status}` });
        return;
      }
      toast.success(`Reenviado a ${clean}`);
      onClose();
    } catch (e) {
      console.error("[Forward] Error:", e);
      toast.error("Error de red al reenviar");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-card border border-border rounded-2xl shadow-2xl max-w-md w-full mx-4 overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h3 className="text-sm font-semibold flex items-center gap-2"><Forward className="h-4 w-4" /> Reenviar mensaje</h3>
          <button onClick={onClose} className="p-1 rounded-full hover:bg-muted"><X className="h-4 w-4" /></button>
        </div>

        {/* Preview del mensaje */}
        <div className="px-4 py-2 border-b border-border bg-muted/30">
          <p className="text-xs text-muted-foreground truncate">
            {message.mediaUrl ? `📎 ${message.fileName || "Archivo"}` : null}
            {" "}
            {message.content?.slice(0, 80)}
          </p>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-border">
          {(["case", "number", "agent"] as const).map(t => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn(
                "flex-1 px-3 py-2 text-xs font-medium transition-colors",
                tab === t ? "border-b-2 border-brand-700 text-brand-700" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t === "case" ? "Caso existente" : t === "number" ? "Número nuevo" : "Agente"}
            </button>
          ))}
        </div>

        <div className="p-4 max-h-[300px] overflow-y-auto">
          {tab === "case" && (
            <>
              <input
                type="text"
                placeholder="Buscar por cliente o teléfono…"
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="w-full mb-3 px-3 py-2 text-xs rounded-lg border border-border bg-background"
              />
              {loading ? (
                <p className="text-xs text-muted-foreground text-center py-4">Cargando…</p>
              ) : filteredCases.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-4">No hay casos abiertos</p>
              ) : (
                <div className="space-y-1">
                  {filteredCases.map(c => (
                    <button
                      key={c.id}
                      onClick={() => forwardToCase(c)}
                      disabled={sending}
                      className="w-full px-3 py-2 text-left rounded-lg hover:bg-muted flex items-center justify-between disabled:opacity-60"
                    >
                      <div>
                        <p className="text-xs font-medium">{c.cliente || "Sin nombre"}</p>
                        <p className="text-[10px] text-muted-foreground">{c.telefono || c.telefono_real}</p>
                      </div>
                      <span className={cn("text-[10px] px-2 py-0.5 rounded-full", c.estado === "abierto" ? "bg-green-100 text-green-700" : "bg-orange-100 text-orange-700")}>
                        {c.estado}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === "number" && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">Digite el número de WhatsApp con código de país (ej: 50688887777)</p>
              <input
                type="tel"
                placeholder="50688887777"
                value={newNumber}
                onChange={e => setNewNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border bg-background"
              />
              <Button onClick={forwardToNewNumber} disabled={sending || !newNumber} className="w-full">
                {sending ? "Enviando…" : "Reenviar"}
              </Button>
            </div>
          )}

          {tab === "agent" && (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground text-center py-4">
                El chat interno entre agentes estará disponible próximamente.
              </p>
              {loading ? (
                <p className="text-xs text-muted-foreground text-center">Cargando agentes…</p>
              ) : agents.length > 0 ? (
                <div className="space-y-1 opacity-50">
                  {agents.map(a => (
                    <div key={a.email} className="px-3 py-2 rounded-lg bg-muted/50 flex items-center gap-2">
                      <User className="h-3.5 w-3.5 text-muted-foreground" />
                      <div>
                        <p className="text-xs font-medium">{a.nombre}</p>
                        <p className="text-[10px] text-muted-foreground">{a.email}</p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

