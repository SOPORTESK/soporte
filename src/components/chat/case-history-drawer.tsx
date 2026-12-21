"use client";
import * as React from "react";
import { X, History, ChevronDown, ChevronUp, Calendar, FolderOpen, MessageSquare, FileText, RefreshCw, Eye } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn, formatTime, formatFullTime, asText, clienteInfo, customerKey } from "@/lib/utils";
import { toCachedMediaUrl } from "@/lib/media-proxy";
import { Badge } from "@/components/ui/avatar";
import { MediaViewer, type MediaItem } from "./media-viewer";
import type { SekCase, SekHistEntry } from "@/lib/types";

interface CaseHistoryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  currentCase: SekCase;
  highlightQuote?: { messageId?: string; content?: string } | null;
}

interface CaseWithDetails extends SekCase {
  _expanded?: boolean;
  _histLoaded?: boolean;
  _loadingHist?: boolean;
}

const CASE_HISTORY_META_FIELDS = "id, title, estado, created_at, cliente, customer_phone, canal";
const DRAWER_HIST_TTL_MS = 30 * 60_000;
const DRAWER_LIST_TTL_MS = 5 * 60_000;
const HISTORY_FETCH_TIMEOUT_MS = 12_000;
const drawerCaseHistCache = new Map<string, { histcliente: SekHistEntry[]; histtecnico: SekHistEntry[]; at: number }>();
const drawerClientListCache = new Map<string, { cases: CaseWithDetails[]; hasMore: boolean; offset: number; at: number }>();

function isImageMedia(url?: string, type?: string, name?: string): boolean {
  const t = String(type || "").toLowerCase();
  if (t.startsWith("image/") || t === "sticker" || t.includes("+sticker")) return true;
  const clean = String(name || url || "").split("?")[0].toLowerCase();
  return /\.(jpg|jpeg|png|gif|webp|svg|bmp)$/i.test(clean);
}

function isVideoMedia(url?: string, type?: string, name?: string): boolean {
  const t = String(type || "").toLowerCase();
  if (t.startsWith("video/")) return true;
  const clean = String(name || url || "").split("?")[0].toLowerCase();
  return /\.(mp4|mov|webm|mkv)$/i.test(clean);
}

function isAudioMedia(url?: string, type?: string, name?: string): boolean {
  const t = String(type || "").toLowerCase();
  if (t.startsWith("audio/")) return true;
  const clean = String(name || url || "").split("?")[0].toLowerCase();
  return /\.(ogg|opus|mp3|wav|m4a|aac)$/i.test(clean);
}

function inferMediaType(url?: string, rawType?: string, name?: string): string {
  const t = String(rawType || "").trim();
  if (t && t !== "application/octet-stream" && t !== "sticker") return t.replace(/\+sticker$/i, "");
  if (t === "sticker") return "image/webp";
  const ext = String(name || url || "").split("?")[0].split(".").pop()?.toLowerCase() || "";
  if (["jpg", "jpeg"].includes(ext)) return "image/jpeg";
  if (["png", "gif", "webp", "svg", "bmp"].includes(ext)) return `image/${ext}`;
  if (["mp4", "mov", "webm", "mkv"].includes(ext)) return `video/${ext}`;
  if (ext === "pdf") return "application/pdf";
  return t || "";
}

async function fetchDrawerHistoriesCached(
  supabase: ReturnType<typeof createClient>,
  ids: Array<string | number>
): Promise<Map<string, { histcliente: SekHistEntry[]; histtecnico: SekHistEntry[] }>> {
  const result = new Map<string, { histcliente: SekHistEntry[]; histtecnico: SekHistEntry[] }>();
  const now = Date.now();
  const missing: string[] = [];

  for (const rawId of ids) {
    const sid = String(rawId);
    const cached = drawerCaseHistCache.get(sid);
    if (cached && now - cached.at < DRAWER_HIST_TTL_MS) {
      result.set(sid, { histcliente: cached.histcliente, histtecnico: cached.histtecnico });
    } else {
      missing.push(sid);
    }
  }

  if (missing.length === 0) return result;

  // Pasar por /api/cases/live-sync para reutilizar singleCaseCache en RAM del servidor
  const unresolved: string[] = [];
  for (let i = 0; i < missing.length; i += 10) {
    const chunk = missing.slice(i, i + 10);
    let chunkOk = false;
    try {
      const qs = new URLSearchParams({
        mode: "case",
        ids: chunk.join(","),
        includeOpenSiblings: "0",
        force: "0",
      });
      const res = await fetch(`/api/cases/live-sync?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const body = await res.json().catch(() => null);
        if (body?.ok && Array.isArray(body.cases)) {
          chunkOk = true;
          for (const row of body.cases) {
            if (!row?.id) continue;
            const sid = String(row.id);
            const entry = {
              histcliente: Array.isArray(row.histcliente) ? row.histcliente : [],
              histtecnico: Array.isArray(row.histtecnico) ? row.histtecnico : [],
            };
            result.set(sid, entry);
            if (drawerCaseHistCache.size >= 150) {
              const oldest = drawerCaseHistCache.keys().next().value;
              if (oldest !== undefined) drawerCaseHistCache.delete(oldest);
            }
            drawerCaseHistCache.set(sid, { ...entry, at: now });
          }
        }
      }
    } catch {}
    if (!chunkOk) unresolved.push(...chunk);
  }

  if (unresolved.length > 0) {
    const { data } = await supabase
      .from("sek_cases")
      .select("id, histcliente, histtecnico")
      .in("id", unresolved);
    for (const row of data || []) {
      if (!row?.id) continue;
      const sid = String(row.id);
      const entry = {
        histcliente: Array.isArray(row.histcliente) ? row.histcliente : [],
        histtecnico: Array.isArray(row.histtecnico) ? row.histtecnico : [],
      };
      result.set(sid, entry);
      drawerCaseHistCache.set(sid, { ...entry, at: now });
    }
  }

  return result;
}

export function CaseHistoryDrawer({ isOpen, onClose, currentCase, highlightQuote }: CaseHistoryDrawerProps) {
  const supabase = React.useMemo(() => createClient(), []);
  const [cases, setCases] = React.useState<CaseWithDetails[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [hasMore, setHasMore] = React.useState(true);
  const [drawerTab, setDrawerTab] = React.useState<"casos" | "mensajes">("casos");
  const [viewerState, setViewerState] = React.useState<{
    url: string;
    type?: string;
    name?: string;
    mediaList: MediaItem[];
    initialIndex: number;
  } | null>(null);
  const PAGE_SIZE = 10;
  const offsetRef = React.useRef(0);
  const activeCustomerKeyRef = React.useRef<string>("");

  const ci = clienteInfo(currentCase.cliente);
  const customerKeyValue = customerKey(currentCase);

  // Ref para evitar que ci/currentCase como dependencias re-creen loadCases en cada render
  const snapshotRef = React.useRef({ ci, currentCase, customerKeyValue });
  React.useLayoutEffect(() => {
    snapshotRef.current = { ci, currentCase, customerKeyValue };
  });

  const loadCases = React.useCallback(async (append = false, forceRefresh = false) => {
    const { ci: info, currentCase: cc, customerKeyValue: custKey } = snapshotRef.current;
    const excludeId = String(cc._group?.targetCaseId ?? cc.id ?? "");
    const cacheBucketKey = `${custKey}|${excludeId}`;
    const nextOffset = append ? offsetRef.current : 0;

    if (!append && !forceRefresh) {
      const cachedList = drawerClientListCache.get(cacheBucketKey);
      if (cachedList && Date.now() - cachedList.at < DRAWER_LIST_TTL_MS) {
        setCases(cachedList.cases);
        setHasMore(cachedList.hasMore);
        offsetRef.current = cachedList.offset;
        setLoadError(null);
        setLoading(false);
        return;
      }
    }

    if (!append && activeCustomerKeyRef.current !== cacheBucketKey) {
      setCases([]);
    }
    activeCustomerKeyRef.current = cacheBucketKey;

    setLoading(true);
    setLoadError(null);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HISTORY_FETCH_TIMEOUT_MS);

    try {
      const qs = new URLSearchParams({
        mode: "client-history",
        offset: String(nextOffset),
        limit: String(PAGE_SIZE),
      });
      if (info.correo) qs.set("email", info.correo);
      const phoneVal = info.telefono || cc.customer_phone;
      if (phoneVal) qs.set("phone", String(phoneVal));
      if (info.nombre) qs.set("name", info.nombre);
      if (excludeId) qs.set("excludeId", excludeId);
      if (forceRefresh) qs.set("force", "1");

      let pageRows: CaseWithDetails[] = [];
      let moreAvailable = false;
      let serverOk = false;

      try {
        const res = await fetch(`/api/cases/live-sync?${qs.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (res.ok) {
          const body = await res.json().catch(() => null);
          if (body?.ok && Array.isArray(body.cases)) {
            serverOk = true;
            const now = Date.now();
            moreAvailable = Boolean(body.hasMore);
            pageRows = body.cases
              .filter((c: any) => c && String(c.id) !== excludeId)
              .map((c: any) => {
                const hc = Array.isArray(c.histcliente) ? c.histcliente : [];
                const ht = Array.isArray(c.histtecnico) ? c.histtecnico : [];
                const hasHist = Array.isArray(c.histcliente) || Array.isArray(c.histtecnico);
                if (hasHist) {
                  if (drawerCaseHistCache.size >= 150) {
                    const oldest = drawerCaseHistCache.keys().next().value;
                    if (oldest !== undefined) drawerCaseHistCache.delete(oldest);
                  }
                  drawerCaseHistCache.set(String(c.id), { histcliente: hc, histtecnico: ht, at: now });
                }
                return {
                  ...c,
                  histcliente: hc,
                  histtecnico: ht,
                  _histLoaded: hasHist,
                } as CaseWithDetails;
              });
          }
        }
      } catch (fetchErr: any) {
        if (fetchErr?.name === "AbortError") {
          throw new Error("Tiempo de espera agotado al consultar el servidor");
        }
      }

      if (!serverOk) {
        let query;
        if (info.correo) {
          query = supabase.from("sek_cases").select(CASE_HISTORY_META_FIELDS).filter("cliente->>correo", "ilike", info.correo);
        } else if (phoneVal) {
          query = supabase.from("sek_cases").select(CASE_HISTORY_META_FIELDS).eq("customer_phone", phoneVal);
        } else {
          query = supabase.from("sek_cases").select(CASE_HISTORY_META_FIELDS).filter("cliente->>nombre", "ilike", info.nombre);
        }

        const { data, error } = await query
          .order("created_at", { ascending: false })
          .range(nextOffset, nextOffset + PAGE_SIZE);
        if (error) throw error;

        const rawRows = data || [];
        moreAvailable = rawRows.length > PAGE_SIZE;
        const sliced = moreAvailable ? rawRows.slice(0, PAGE_SIZE) : rawRows;
        pageRows = sliced.filter(c => String(c.id) !== excludeId) as CaseWithDetails[];
      }

      const newOffset = nextOffset + pageRows.length;
      offsetRef.current = newOffset;

      setCases(prev => {
        let nextList: CaseWithDetails[];
        if (append) {
          const seen = new Set(prev.map(p => String(p.id)));
          const added = pageRows.filter(c => !seen.has(String(c.id)));
          nextList = [...prev, ...added];
        } else {
          nextList = pageRows;
        }
        if (drawerClientListCache.size >= 40) {
          const oldest = drawerClientListCache.keys().next().value;
          if (oldest !== undefined) drawerClientListCache.delete(oldest);
        }
        drawerClientListCache.set(cacheBucketKey, {
          cases: nextList,
          hasMore: moreAvailable,
          offset: newOffset,
          at: Date.now(),
        });
        return nextList;
      });
      setHasMore(moreAvailable);
    } catch (err: any) {
      console.error("Error loading case history:", err);
      setLoadError(err?.message || "No se pudo cargar el historial del cliente");
    } finally {
      clearTimeout(timer);
      setLoading(false);
    }
  }, [supabase]);

  React.useEffect(() => {
    if (!isOpen) return;
    offsetRef.current = 0;
    loadCases(false);
  }, [isOpen, customerKeyValue, loadCases]);

  const lastSearchedQuoteRef = React.useRef<string>("");
  React.useEffect(() => {
    if (!isOpen || !highlightQuote || loading || cases.length === 0) return;
    const quoteSig = `${highlightQuote.messageId || ""}|${highlightQuote.content || ""}`;
    if (!quoteSig || lastSearchedQuoteRef.current === quoteSig) return;
    lastSearchedQuoteRef.current = quoteSig;

    const matchesEntry = (e: any) => {
      if (!e) return false;
      if (highlightQuote.messageId && e.messageId === highlightQuote.messageId) return true;
      if (highlightQuote.content) {
        const needle = highlightQuote.content.trim().toLowerCase();
        const txt = String(e.content || "").trim().toLowerCase();
        const fn = String(e.fileName || "").trim().toLowerCase();
        if (txt && (txt === needle || txt.includes(needle) || needle.includes(txt))) return true;
        if (fn && (fn === needle || fn.includes(needle))) return true;
      }
      return false;
    };

    const locateAndScroll = async () => {
      let working = cases;
      const unloadedIds = working.filter(c => !c._histLoaded).map(c => c.id);
      if (unloadedIds.length > 0) {
        const byId = await fetchDrawerHistoriesCached(supabase, unloadedIds);
        if (byId.size > 0) {
          working = working.map(c => {
            const found = byId.get(String(c.id));
            if (!found) return c;
            return {
              ...c,
              histcliente: found.histcliente,
              histtecnico: found.histtecnico,
              _histLoaded: true,
            };
          });
        }
      }

      let matchedCaseId: string | null = null;
      let matchedMsgIdx = -1;
      for (const c of working) {
        const combined: any[] = [
          ...(c.histcliente || []).map(e => ({ ...e, _isCliente: true })),
          ...(c.histtecnico || []).map(e => ({ ...e, _isCliente: false })),
        ].sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());
        const idx = combined.findIndex(matchesEntry);
        if (idx >= 0) {
          matchedCaseId = String(c.id);
          matchedMsgIdx = idx;
          break;
        }
      }

      if (matchedCaseId) {
        setCases(working.map(c => String(c.id) === matchedCaseId ? { ...c, _expanded: true } : c));
        setTimeout(() => {
          const el = document.getElementById(`hist-msg-${matchedCaseId}-${matchedMsgIdx}`);
          if (el) {
            el.scrollIntoView({ behavior: "smooth", block: "center" });
            el.classList.add("ring-4", "ring-amber-400", "rounded-lg");
            setTimeout(() => el.classList.remove("ring-4", "ring-amber-400", "rounded-lg"), 2200);
          }
        }, 120);
      } else {
        setCases(working);
      }
    };

    locateAndScroll().catch(() => {});
  }, [isOpen, highlightQuote, loading, cases, supabase]);

  React.useEffect(() => {
    if (!isOpen) lastSearchedQuoteRef.current = "";
  }, [isOpen]);

  async function toggleExpand(caseId: string | number) {
    const idStr = String(caseId);
    const target = cases.find(c => String(c.id) === idStr);
    const willExpand = !(target?._expanded);

    setCases(prev => prev.map(c =>
      String(c.id) === idStr
        ? {
            ...c,
            _expanded: !c._expanded,
            ...(willExpand && !c._histLoaded ? { _loadingHist: true } : {}),
          }
        : c
    ));

    if (willExpand && target && !target._histLoaded && !target._loadingHist) {
      try {
        const byId = await fetchDrawerHistoriesCached(supabase, [target.id]);
        const data = byId.get(idStr);
        setCases(prev => prev.map(c =>
          String(c.id) === idStr
            ? {
                ...c,
                histcliente: Array.isArray(data?.histcliente) ? data.histcliente : [],
                histtecnico: Array.isArray(data?.histtecnico) ? data.histtecnico : [],
                _histLoaded: true,
                _loadingHist: false,
              }
            : c
        ));
      } catch {
        setCases(prev => prev.map(c =>
          String(c.id) === idStr ? { ...c, _loadingHist: false } : c
        ));
      }
    }
  }

  function openMediaInViewer(
    targetUrl: string,
    targetType: string | undefined,
    targetName: string | undefined,
    caseMediaList: MediaItem[]
  ) {
    const inferredType = inferMediaType(targetUrl, targetType, targetName);
    const list = caseMediaList.length > 0
      ? caseMediaList
      : [{ url: targetUrl, type: inferredType, name: targetName }];
    const idx = list.findIndex((item) => item.url === targetUrl);
    setViewerState({
      url: targetUrl,
      type: inferredType,
      name: targetName,
      mediaList: list,
      initialIndex: idx >= 0 ? idx : 0,
    });
  }

  function renderMessage(
    e: SekHistEntry,
    idx: number,
    isCliente: boolean,
    caseId?: string | number,
    caseMediaList: MediaItem[] = []
  ) {
    const isNota = e.role === "nota";
    const isSeparator = (e as any)._separator;
    
    if (isSeparator) {
      return (
        <div key={idx} className="flex items-center gap-2 py-2 my-2 text-xs text-muted-foreground border-y border-border/50">
          <div className="flex-1 h-px bg-border/50" />
          <span>{e.content}</span>
          <div className="flex-1 h-px bg-border/50" />
        </div>
      );
    }

    const mediaUrl = (e as any).mediaUrl as string | undefined;
    const mediaType = (e as any).mediaType as string | undefined;
    const fileName = (e as any).fileName as string | undefined;
    const cachedUrl = mediaUrl ? toCachedMediaUrl(mediaUrl) : "";
    const isImg = Boolean(mediaUrl && isImageMedia(mediaUrl, mediaType, fileName));
    const isVid = Boolean(mediaUrl && isVideoMedia(mediaUrl, mediaType, fileName));
    const isAud = Boolean(mediaUrl && isAudioMedia(mediaUrl, mediaType, fileName));

    return (
      <div
        key={idx}
        id={caseId !== undefined ? `hist-msg-${caseId}-${idx}` : undefined}
        className={cn(
          "flex mb-2 transition-all",
          isCliente ? "justify-start" : "justify-end"
        )}
      >
        <div
          className={cn(
            "max-w-[85%] rounded-lg px-3 py-2 text-sm",
            isNota 
              ? "bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 w-full text-center"
              : isCliente 
                ? "bg-muted border border-border"
                : "bg-brand-700 text-white"
          )}
        >
          {isNota && (
            <span className="text-xs font-semibold text-amber-700 dark:text-amber-300 block mb-1">
              📝 Nota interna · {e.author || "Agente"}
            </span>
          )}
          {!isNota && !isCliente && (
            <span className="text-xs opacity-80 block mb-0.5">
              {e.author || "Agente"}
            </span>
          )}
          {mediaUrl && isImg && (
            <button
              type="button"
              onClick={() => openMediaInViewer(mediaUrl, mediaType, fileName, caseMediaList)}
              className="group relative block mt-1 mb-1.5 rounded-lg overflow-hidden border border-black/10 dark:border-white/15 bg-black/20 cursor-pointer text-left"
              title="Clic para ampliar imagen"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={cachedUrl}
                alt={fileName || "Imagen"}
                loading="lazy"
                className="max-w-[220px] max-h-48 object-cover rounded-lg transition-transform group-hover:scale-[1.02]"
              />
              <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/70 text-white text-[10px] font-medium flex items-center gap-1 opacity-85 group-hover:opacity-100">
                <Eye className="h-2.5 w-2.5" /> Abrir
              </span>
            </button>
          )}
          {mediaUrl && isVid && (
            <button
              type="button"
              onClick={() => openMediaInViewer(mediaUrl, mediaType, fileName, caseMediaList)}
              className="mt-1 mb-1.5 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/30 hover:bg-black/45 border border-white/15 text-xs font-medium cursor-pointer"
            >
              <Eye className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate max-w-[200px]">{fileName || "Ver video"}</span>
            </button>
          )}
          {mediaUrl && isAud && (
            <audio controls preload="none" src={cachedUrl} className="mt-1 mb-1.5 max-w-[230px] h-9" />
          )}
          {mediaUrl && !isImg && !isVid && !isAud && (
            <button
              type="button"
              onClick={() => openMediaInViewer(mediaUrl, mediaType, fileName, caseMediaList)}
              className="text-xs underline opacity-90 hover:opacity-100 mt-1 mb-1 inline-flex items-center gap-1 text-left cursor-pointer"
            >
              <span>📎 {fileName || "Archivo adjunto"}</span>
            </button>
          )}
          {asText(e.content) && asText(e.content) !== "── Archivo adjunto ──" && (
            <p className="whitespace-pre-wrap break-words">{asText(e.content)}</p>
          )}
          <span className="text-[10px] opacity-60 block mt-1 text-right" title={formatFullTime(e.time)}>
            {formatTime(e.time)}
          </span>
        </div>
      </div>
    );
  }

  if (!isOpen) return null;

  return (
    <>
      {/* Overlay */}
      <div 
        className="fixed inset-0 bg-black/40 z-40" 
        onClick={onClose}
        aria-hidden="true"
      />
      
      {/* Drawer */}
      <aside className="fixed right-0 top-0 h-full w-full sm:w-[480px] bg-background border-l border-border z-50 flex flex-col shadow-2xl px-safe">
        {/* Header */}
        <header className="px-4 py-3 pt-safe border-b border-border flex items-center justify-between bg-card">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-muted-foreground" />
            <div>
              <h2 className="font-semibold text-sm">Historial y Métricas de Cliente</h2>
              <p className="text-xs text-muted-foreground">
                {ci.nombre || ci.telefono || "Cliente"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                offsetRef.current = 0;
                loadCases(false, true);
              }}
              disabled={loading}
              className="p-2 hover:bg-muted rounded-lg transition-colors text-muted-foreground hover:text-foreground disabled:opacity-50"
              aria-label="Actualizar historial"
              title="Actualizar historial"
            >
              <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
            </button>
            <button 
              onClick={onClose}
              className="p-2 hover:bg-muted rounded-lg transition-colors"
              aria-label="Cerrar historial"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </header>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loading && cases.length === 0 && (
            <div className="text-center py-8 text-muted-foreground text-sm">
              Cargando historial...
            </div>
          )}

          {loadError && cases.length === 0 && !loading && (
            <div className="text-center py-8 px-4 space-y-3">
              <p className="text-sm text-red-500">{loadError}</p>
              <button
                type="button"
                onClick={() => loadCases(false, true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reintentar
              </button>
            </div>
          )}

          {cases.length === 0 && !loading && !loadError && (
            <div className="text-center py-8 text-muted-foreground">
              <FolderOpen className="h-12 w-12 mx-auto mb-3 opacity-40" />
              <p>No hay conversaciones anteriores</p>
              <p className="text-sm mt-1">
                Este es el primer caso de este cliente
              </p>
            </div>
          )}

          {drawerTab === "casos" && cases.map((c) => {
            const isExpanded = c._expanded;
            const estadoLower = String(c.estado || "").toLowerCase();
            const pastCi = clienteInfo(c.cliente);
            const isClosed = estadoLower === "cerrado" || estadoLower === "resuelto";
            const totalMsgs = (c.histcliente?.length || 0) + (c.histtecnico?.length || 0);
            
            return (
              <div 
                key={c.id} 
                className={cn(
                  "border rounded-xl overflow-hidden transition-colors",
                  isClosed ? "bg-muted/30 border-muted" : "bg-card border-border"
                )}
              >
                {/* Case Header */}
                <button
                  onClick={() => toggleExpand(c.id)}
                  className="w-full px-4 py-3 flex items-start gap-3 hover:bg-muted/50 transition-colors text-left"
                >
                  <div className={cn(
                    "mt-0.5 w-2 h-2 rounded-full shrink-0",
                    isClosed ? "bg-green-500" : "bg-amber-500"
                  )} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm truncate">
                        {asText(c.title) || `Caso #${c.id}`}
                      </span>
                      <Badge variant={isClosed ? "success" : "warning"} className="text-[10px]">
                        {c.estado || "Sin estado"}
                      </Badge>
                      {pastCi.ticket && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold border border-amber-500/30">
                          Ticket #{pastCi.ticket.replace(/^#/, "")}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {new Date(c.created_at).toLocaleDateString("es-CR", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric"
                        })}
                      </span>
                      <span className="flex items-center gap-1">
                        <MessageSquare className="h-3 w-3" />
                        {c._histLoaded ? `${totalMsgs} mensajes` : "Ver mensajes"}
                      </span>
                    </div>
                  </div>
                  {isExpanded ? (
                    <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
                  )}
                </button>

                {/* Expanded Content */}
                {isExpanded && (() => {
                  const allMsgs: (SekHistEntry & { _isCliente: boolean })[] = [];
                  (c.histcliente || []).forEach(e => {
                    allMsgs.push({ ...e, _isCliente: true });
                  });
                  (c.histtecnico || []).forEach(e => {
                    allMsgs.push({ ...e, _isCliente: false });
                  });
                  allMsgs.sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());

                  const caseMediaList: MediaItem[] = [];
                  const files: { url: string; name: string; type?: string; isImg: boolean }[] = [];
                  for (const e of allMsgs) {
                    const mUrl = (e as any).mediaUrl as string | undefined;
                    if (!mUrl) continue;
                    const mName = (e as any).fileName || "Archivo";
                    const mType = inferMediaType(mUrl, (e as any).mediaType, mName);
                    const isImg = isImageMedia(mUrl, mType, mName);
                    files.push({ url: mUrl, name: mName, type: mType, isImg });
                    if (isImg || isVideoMedia(mUrl, mType, mName) || mType.includes("pdf") || /\.pdf(\?|$)/i.test(mUrl)) {
                      caseMediaList.push({
                        url: mUrl,
                        type: mType,
                        name: mName,
                        senderName: e._isCliente ? (pastCi.nombre || ci.nombre || "Cliente") : (e.author || "Agente"),
                        time: e.time,
                        caption: e.content && e.content !== "── Archivo adjunto ──" ? asText(e.content) : undefined,
                      });
                    }
                  }

                  return (
                  <div className="px-4 pb-4 border-t border-border">
                    {/* Messages */}
                    <div className="py-3 space-y-1 max-h-[400px] overflow-y-auto">
                      {c._loadingHist ? (
                        <p className="text-center text-sm text-muted-foreground py-4">
                          Cargando mensajes...
                        </p>
                      ) : allMsgs.length === 0 ? (
                        <p className="text-center text-sm text-muted-foreground py-4">
                          Sin mensajes en este caso
                        </p>
                      ) : (
                        allMsgs.map((e, idx) => renderMessage(e, idx, e._isCliente, c.id, caseMediaList))
                      )}
                    </div>

                    {/* Files Summary */}
                    {files.length > 0 && (
                      <div className="border-t border-border pt-3 mt-2">
                        <p className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-1">
                          <FileText className="h-3 w-3" />
                          Archivos ({files.length})
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {files.map((f, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => openMediaInViewer(f.url, f.type, f.name, caseMediaList)}
                              className="inline-flex items-center gap-1.5 text-xs px-2 py-1 bg-muted rounded-lg border border-border hover:bg-muted/80 transition-colors cursor-pointer max-w-[210px]"
                              title={`Abrir ${f.name}`}
                            >
                              {f.isImg ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={toCachedMediaUrl(f.url)}
                                  alt={f.name}
                                  className="h-5 w-5 rounded object-cover shrink-0"
                                  loading="lazy"
                                />
                              ) : (
                                <span>📎</span>
                              )}
                              <span className="truncate">{f.name}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  );
                })()}
              </div>
            );
          })}

          {/* Load More */}
          {hasMore && cases.length > 0 && (
            <button
              onClick={() => loadCases(true)}
              disabled={loading}
              className="w-full py-2 text-sm text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg transition-colors"
            >
              {loading ? "Cargando..." : "Cargar más conversaciones"}
            </button>
          )}
        </div>

        {/* Footer */}
        <footer className="px-4 py-3 border-t border-border bg-muted/30 text-xs text-muted-foreground text-center">
          Las conversaciones se ordenan de más reciente a más antigua
        </footer>
      </aside>

      {viewerState && (
        <MediaViewer
          url={viewerState.url}
          type={viewerState.type}
          name={viewerState.name}
          mediaList={viewerState.mediaList}
          initialIndex={viewerState.initialIndex}
          onClose={() => setViewerState(null)}
        />
      )}
    </>
  );
}
