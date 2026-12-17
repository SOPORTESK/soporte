"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Search, MessageSquarePlus, ShieldCheck, ChevronDown, Users, Star, Clock, Trash2, Smartphone, Globe, Loader2, X, Send, Pin, User, Plus, MoreVertical, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { safeReadJson } from "@/lib/safe-json";
import { Avatar, Badge } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { cn, formatTime, asText, clienteInfo } from "@/lib/utils";
import type { SekCase, ChannelKind, SekHistEntry } from "@/lib/types";
import { createClient } from "@/lib/supabase/client";
import { prefetchCaseHistory } from "./chat-view";

let hoverPrefetchTimer: ReturnType<typeof setTimeout> | null = null;

type ChannelFilter = "all" | "whatsapp" | "web";

function normalizeSearchText(val: unknown): string {
  return String(val ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function scoreCaseSearchMatch(
  c: SekCase,
  tokens: string[],
  qDigits: string
): number {
  const ci = clienteInfo(c.cliente);
  const primaryText = normalizeSearchText(
    [
      ci.displayName,
      ci.nombre,
      ci.whatsapp_name,
      ci.telefono,
      c.customer_phone,
      ci.cuenta,
      ci.ticket,
      asText(c.title),
    ].join(" ")
  );
  const secondaryText = normalizeSearchText(
    [
      ci.correo,
      ci.cedula,
      ci.vendedor,
      asText(c.last_message_preview),
      (c as any).marca,
      (c as any).modelo,
      c.assigned_to,
    ].join(" ")
  );
  const fullText = `${primaryText} ${secondaryText}`.trim();
  const phoneDigits = `${ci.telefono || ""} ${c.customer_phone || ""}`.replace(/[^0-9]/g, "");

  const matchesAll = tokens.every((tok) => {
    if (fullText.includes(tok)) return true;
    const tokDigits = tok.replace(/[^0-9]/g, "");
    if (tokDigits.length >= 3 && phoneDigits.includes(tokDigits)) return true;
    if (qDigits.length >= 3 && tok === qDigits && phoneDigits.includes(qDigits)) return true;
    return false;
  });
  if (!matchesAll) return 0;

  const displayNorm = normalizeSearchText(ci.displayName || ci.nombre || ci.whatsapp_name || "");
  const fullQuery = tokens.join(" ");
  if (displayNorm.startsWith(fullQuery)) return 4;
  if (displayNorm.includes(fullQuery)) return 3;
  if (tokens.every((t) => primaryText.includes(t) || (qDigits.length >= 3 && phoneDigits.includes(qDigits)))) return 2;
  return 1;
}

function getChannelIcon(canal: string | null | undefined) {
  const c = String(canal || "").toLowerCase();
  if (c === "whatsapp") return <span className="text-green-400 text-xs">w</span>;
  if (c === "web" || c === "widget") return <span className="text-blue-400 text-xs">W</span>;
  if (c === "messenger") return <span className="text-blue-500 text-xs">M</span>;
  if (c === "email") return <span className="text-gray-400 text-xs">@</span>;
  return null;
}

function lastMessage(c: SekCase): { content: string; time: string } | null {
  if (c.last_message_preview || c.last_message_at) {
    let content = asText(c.last_message_preview)?.trim() || "";
    if (content.startsWith("[Procesando") || content.startsWith("[Archivo adjunto:") || content === "[Video en optimización...]") {
      content = "📹 Video";
    }
    return { content: content || "Sin mensajes", time: c.last_message_at || c.updated_at || c.created_at };
  }
  const all: SekHistEntry[] = [];
  if (Array.isArray(c.histcliente)) all.push(...c.histcliente);
  if (Array.isArray(c.histtecnico)) all.push(...c.histtecnico);
  if (all.length === 0) return null;
  const sorted = [...all].sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());
  const last = sorted[sorted.length - 1];
  let content = asText(last.content)?.trim() || "";
  if (content.startsWith("[Procesando") || content.startsWith("[Archivo adjunto:") || content === "[Video en optimización...]") {
    content = "";
  }
  if (!content) {
    const mt = String(last.mediaType || "").toLowerCase();
    const fn = String(last.fileName || "").toLowerCase();
    if (mt.startsWith("video") || fn.endsWith(".mp4") || fn.endsWith(".mov")) content = "📹 Video";
    else if (mt.startsWith("image") || fn.endsWith(".jpg") || fn.endsWith(".jpeg") || fn.endsWith(".png")) content = "📷 Imagen";
    else if (mt.startsWith("audio") || fn.endsWith(".ogg") || fn.endsWith(".mp3") || fn.endsWith(".opus")) content = "🎵 Audio";
    else if (last.mediaUrl || fn) content = "📎 Archivo";
  }
  return { content, time: last.time };
}

export function ConversationList({
  cases,
  selectedId,
  onSelect,
  agentRole,
  onDeleteSuccess,
  containerType,
  currentAgentEmail,
  adminFilterMode = "mine",
  onAdminFilterModeChange,
  teamAgents = [],
  agentsWithCases = [],
  myAssignedCount = 0,
  allAssignedCount = 0,
  canSupervise,
  canFilterByTech,
  inboxPerms,
  onLoad30Days,
  loading30Days = false,
  hasLoaded30Days = false,
}: {
  cases: SekCase[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  agentRole?: string;
  onDeleteSuccess?: (id: string) => void;
  containerType?: string;
  currentAgentEmail?: string | null;
  adminFilterMode?: "mine" | "all" | string;
  onAdminFilterModeChange?: (mode: "mine" | "all" | string) => void;
  teamAgents?: Array<{ email: string; nombre: string; apellido?: string; rol?: string }>;
  agentsWithCases?: Array<{ email: string; name: string; count: number }>;
  myAssignedCount?: number;
  allAssignedCount?: number;
  canSupervise?: boolean;
  canFilterByTech?: boolean;
  inboxPerms?: Record<string, boolean> | null;
  onLoad30Days?: () => void;
  loading30Days?: boolean;
  hasLoaded30Days?: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [channelFilter, setChannelFilter] = React.useState<ChannelFilter>("all");
  const [tick, setTick] = React.useState(0);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [confirmId, setConfirmId] = React.useState<string | null>(null);
  const [mobileMenuId, setMobileMenuId] = React.useState<string | null>(null);

  const [open, setOpen] = React.useState(false);
  const [channel, setChannel] = React.useState<"whatsapp" | "widget">("whatsapp");
  const [phone, setPhone] = React.useState("");
  const [loading, setLoading] = React.useState(false);

  const isAdmin = agentRole === "admin" || agentRole === "superadmin";
  const isSuperadmin = agentRole === "superadmin";
  const effectiveCanSupervise = canSupervise !== undefined
    ? canSupervise
    : Boolean(isSuperadmin || (inboxPerms ? (inboxPerms.supervision_en_vivo || inboxPerms.supervision_filtrar_tecnico) : isAdmin));
  const effectiveCanFilterByTech = canFilterByTech !== undefined
    ? canFilterByTech
    : Boolean(isSuperadmin || (inboxPerms ? inboxPerms.supervision_filtrar_tecnico : isAdmin));
  const canDeleteCases = Boolean(isSuperadmin || (inboxPerms ? inboxPerms.supervision_cierre_eliminacion : isAdmin));
  const canOutboundChat = Boolean(isSuperadmin || (inboxPerms ? inboxPerms.chat_saliente_outbound !== false : true));
  const canPinCases = Boolean(isSuperadmin || (inboxPerms ? inboxPerms.notas_internas !== false : true));

  React.useEffect(() => {
    const t = setInterval(() => setTick(n => n + 1), 60000);
    return () => clearInterval(t);
  }, []);

  const [pinningId, setPinningId] = React.useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = React.useState(60);
  const [remoteSearchCases, setRemoteSearchCases] = React.useState<SekCase[]>([]);
  const [searchingRemote, setSearchingRemote] = React.useState(false);

  React.useEffect(() => {
    setVisibleLimit(60);
  }, [query, channelFilter]);

  React.useEffect(() => {
    const qNorm = normalizeSearchText(query);
    if (qNorm.length < 2) {
      setRemoteSearchCases([]);
      setSearchingRemote(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearchingRemote(true);
      try {
        const sp = new URLSearchParams({
          q: query.trim(),
          container: String(containerType || "inbox"),
          adminFilterMode: String(adminFilterMode || "mine"),
        });
        const res = await fetch(`/api/cases/search?${sp.toString()}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!controller.signal.aborted && Array.isArray(data?.cases)) {
          setRemoteSearchCases(data.cases as SekCase[]);
        }
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          console.warn("[conversation-list] remote search error:", err?.message || err);
        }
      } finally {
        if (!controller.signal.aborted) setSearchingRemote(false);
      }
    }, 260);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, containerType, adminFilterMode]);

  const handleScroll = (e: React.UIEvent<HTMLUListElement>) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 350) {
      setVisibleLimit(prev => (prev < filtered.length ? prev + 40 : prev));
    }
  };

  const isCasePinnedInScope = React.useCallback((c: SekCase) => {
    const tags: string[] = Array.isArray(c.tags) ? c.tags.map(t => String(t).toLowerCase()) : [];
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

    // General / fallback
    return tags.includes("fijado") || tags.includes("pinned");
  }, [containerType, currentAgentEmail]);

  const handleTogglePinCase = async (e: React.MouseEvent, caseId: string) => {
    e.stopPropagation();
    setPinningId(caseId);
    try {
      const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}/pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          containerType,
          agentEmail: currentAgentEmail
        })
      });
      const data = await safeReadJson(res, "Error al fijar el chat");
      if (!res.ok) throw new Error(data?.error || "Error al fijar");
      toast.success(data.pinned ? "Chat fijado arriba" : "Chat desfijado");
      const targetCase = cases.find(c => 
        String(c.id) === String(caseId) || 
        (c as any)._group?.caseIds?.some((cid: any) => String(cid) === String(caseId))
      );
      if (targetCase) {
        targetCase.tags = data.tags;
      }
      setTick(t => t + 1);
    } catch (err: any) {
      toast.error("No se pudo fijar el chat: " + (err?.message || "error"));
    } finally {
      setPinningId(null);
    }
  };

  const handleDelete = async (caseId: string) => {
    setDeletingId(caseId);
    try {
      const res = await fetch(`/api/cases/${caseId}`, { method: "DELETE" });
      const data = await safeReadJson(res, "Error al eliminar el caso");
      if (!res.ok) throw new Error(data?.error || "Error al eliminar");
      setConfirmId(null);
      if (onDeleteSuccess) {
        onDeleteSuccess(caseId);
      } else {
        window.location.reload();
      }
    } catch (e: any) {
      alert("No se pudo eliminar: " + (e?.message || "error"));
    } finally {
      setDeletingId(null);
    }
  };

  const cleanDigits = phone.replace(/[^0-9]/g, "");
  const isPhoneNumber = cleanDigits.length >= 8 && /^[0-9+ \-]+$/.test(phone.trim());

  const supabase = React.useMemo(() => createClient(), []);
  const [remoteMatches, setRemoteMatches] = React.useState<Array<{
    id: string;
    name: string;
    phone: string;
    account: string;
    estado: string;
    canal: string;
  }>>([]);

  // Búsqueda remota en Supabase por si el cliente no está en la bandeja actual
  React.useEffect(() => {
    const term = phone.trim().toLowerCase();
    if (!open || term.length < 2) {
      setRemoteMatches([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const { data } = await supabase
          .from("sek_cases")
          .select("id, cliente, customer_phone, estado, canal, title")
          .neq("canal", "simulator")
          .or(`customer_phone.ilike.%${term}%,title.ilike.%${term}%`)
          .order("created_at", { ascending: false })
          .limit(8);

        if (data && data.length > 0) {
          const mapped = data.map(c => {
            const ci = clienteInfo(c.cliente);
            const cName = ci.nombre || asText(c.title) || "";
            const cPhone = c.customer_phone || ci.telefono || "";
            return {
              id: String(c.id),
              name: cName || cPhone || "Cliente sin nombre",
              phone: cPhone,
              account: ci.cuenta || "",
              estado: String(c.estado || "cerrado"),
              canal: String(c.canal || "whatsapp"),
            };
          });
          setRemoteMatches(mapped);
        }
      } catch (err) {
        console.error("Error buscando contactos remotos:", err);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [phone, open, supabase]);

  const existingMatches = React.useMemo(() => {
    const term = phone.trim().toLowerCase();
    if (!term || term.length < 2) return [];
    const res: Array<{
      id: string;
      name: string;
      phone: string;
      account: string;
      estado: string;
      canal: string;
    }> = [];
    const seen = new Set<string>();

    // 1. Coincidencias de casos locales
    for (const c of cases) {
      const ci = clienteInfo(c.cliente);
      const cName = ci.nombre || asText(c.title) || "";
      const cPhone = c.customer_phone || ci.telefono || "";
      const cAccount = ci.cuenta || "";

      const matchesName = cName.toLowerCase().includes(term);
      const matchesPhone = cleanDigits.length >= 3 && cPhone.replace(/[^0-9]/g, "").includes(cleanDigits);
      const matchesAccount = cAccount.toLowerCase().includes(term);
      const matchesVendedor = ci.vendedor.toLowerCase().includes(term);
      const matchesTicket = ci.ticket.toLowerCase().includes(term);

      if (matchesName || matchesPhone || matchesAccount || matchesVendedor || matchesTicket) {
        const key = cPhone.replace(/[^0-9]/g, "") || String(c.id);
        if (!seen.has(key)) {
          seen.add(key);
          res.push({
            id: String(c.id),
            name: cName || cPhone || "Cliente sin nombre",
            phone: cPhone,
            account: cAccount,
            estado: String(c.estado || "abierto"),
            canal: String(c.canal || "whatsapp"),
          });
          if (res.length >= 8) break;
        }
      }
    }

    // 2. Coincidencias remotas de Supabase
    for (const r of remoteMatches) {
      const key = r.phone.replace(/[^0-9]/g, "") || r.id;
      if (!seen.has(key)) {
        seen.add(key);
        res.push(r);
        if (res.length >= 10) break;
      }
    }

    return res;
  }, [cases, phone, cleanDigits, remoteMatches]);

  const startNewChat = async (opts: { phone: string; name?: string; account?: string; forceNew?: boolean }) => {
    const rawDigits = opts.phone.replace(/[^0-9]/g, "");
    if (rawDigits.length < 8) {
      toast.error("Número telefónico incompleto o no disponible");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/cases/outbound", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          phone: rawDigits,
          forceNew: opts.forceNew ?? true,
          clientName: opts.name,
          clientAccount: opts.account,
        }),
      });
      const data = await safeReadJson(res, "No se pudo iniciar la conversación");
      if (!res.ok) throw new Error(data?.error || "Error al abrir la conversación");

      setOpen(false);
      setPhone("");

      const cid = String(data.case_id);
      if (data.isNew) {
        toast.success(`Nuevo caso creado para ${opts.name || rawDigits}`);
      } else {
        toast.success(`Conversación abierta para ${opts.name || rawDigits}`);
      }

      // Si no estamos en Mi Gestión, navegar allí para que el caso aparezca en la bandeja activa asignada
      if (containerType && containerType !== "mi-gestion") {
        router.push(`/mi-gestion?c=${cid}`);
      } else {
        onSelect(cid);
        router.replace(`?c=${cid}`, { scroll: false });
      }
    } catch (e: any) {
      toast.error("No se pudo iniciar la conversación", { description: e?.message });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phone.trim()) return;

    // Si escribió un nombre y hay coincidencias
    if (!isPhoneNumber && existingMatches.length > 0) {
      const target = existingMatches[0];
      const isClosed = ["cerrado", "resuelto"].includes(target.estado.toLowerCase());
      if (isClosed) {
        await startNewChat({
          phone: target.phone,
          name: target.name,
          account: target.account,
          forceNew: true,
        });
      } else {
        onSelect(target.id);
        router.replace(`?c=${target.id}`, { scroll: false });
        setOpen(false);
        setPhone("");
        toast.success(`Abriendo conversación activa de ${target.name}`);
      }
      return;
    }

    if (cleanDigits.length < 8) {
      toast.error("Número telefónico incompleto", {
        description: "Ingresa al menos 8 dígitos numéricos o selecciona un cliente existente de la lista."
      });
      return;
    }

    await startNewChat({
      phone: cleanDigits,
      forceNew: true,
    });
  };

  const { queryFiltered, remoteOnlyIds } = React.useMemo(() => {
    const qNorm = normalizeSearchText(query);
    if (!qNorm) {
      return { queryFiltered: cases, remoteOnlyIds: new Set<string>() };
    }

    const tokens = qNorm.split(" ").filter(Boolean);
    const qDigits = qNorm.replace(/[^0-9]/g, "");

    const localIds = new Set<string>();
    const localPhones = new Set<string>();
    for (const c of cases) {
      localIds.add(String(c.id));
      for (const cid of c._group?.caseIds || []) localIds.add(String(cid));
      const p = String(c.customer_phone || clienteInfo(c.cliente).telefono || "").replace(/[^0-9]/g, "");
      if (p.length >= 8) localPhones.add(p.slice(-8));
    }

    const combined: SekCase[] = [...cases];
    const remoteSet = new Set<string>();
    const seenRemotePhones = new Set<string>();

    for (const rc of remoteSearchCases) {
      const rcId = String(rc.id);
      if (localIds.has(rcId)) continue;
      const rcPhone = String(rc.customer_phone || clienteInfo(rc.cliente).telefono || "").replace(/[^0-9]/g, "");
      const rcTail = rcPhone.length >= 8 ? rcPhone.slice(-8) : "";
      if (rcTail && (localPhones.has(rcTail) || seenRemotePhones.has(rcTail))) continue;
      if (rcTail) seenRemotePhones.add(rcTail);
      remoteSet.add(rcId);
      combined.push(rc);
    }

    const scored: Array<{ item: SekCase; score: number }> = [];
    for (const c of combined) {
      const score = scoreCaseSearchMatch(c, tokens, qDigits);
      if (score > 0) scored.push({ item: c, score });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const isPinnedA = isCasePinnedInScope(a.item);
      const isPinnedB = isCasePinnedInScope(b.item);
      if (isPinnedA && !isPinnedB) return -1;
      if (!isPinnedA && isPinnedB) return 1;
      const ta = lastMessage(a.item)?.time || a.item.last_message_at || a.item.updated_at || a.item.created_at || "";
      const tb = lastMessage(b.item)?.time || b.item.last_message_at || b.item.updated_at || b.item.created_at || "";
      return new Date(tb).getTime() - new Date(ta).getTime();
    });

    return {
      queryFiltered: scored.map((s) => s.item),
      remoteOnlyIds: remoteSet,
    };
  }, [cases, remoteSearchCases, query, isCasePinnedInScope]);

  const filtered = React.useMemo(() => {
    const qActive = normalizeSearchText(query).length > 0;
    const list = queryFiltered.filter(c => {
      if (channelFilter !== "all") {
        const canal = String(c.canal || "").toLowerCase();
        if (channelFilter === "whatsapp" && canal !== "whatsapp") return false;
        if (channelFilter === "web" && canal !== "web" && canal !== "widget") return false;
      }
      return true;
    });

    if (qActive) return list;

    /* Ordenar: CHATS FIJADOS (pinned en este ámbito) PRIMERO, luego escalado, luego más reciente */
    return [...list].sort((a, b) => {
      const isPinnedA = isCasePinnedInScope(a);
      const isPinnedB = isCasePinnedInScope(b);
      if (isPinnedA && !isPinnedB) return -1;
      if (!isPinnedA && isPinnedB) return 1;

      const eA = String(a.estado || "").toLowerCase();
      const eB = String(b.estado || "").toLowerCase();
      if (eA === "escalado" && eB !== "escalado") return -1;
      if (eB === "escalado" && eA !== "escalado") return 1;
      const ta = lastMessage(a)?.time || a.last_message_at || a.updated_at || a.created_at || "";
      const tb = lastMessage(b)?.time || b.last_message_at || b.updated_at || b.created_at || "";
      return new Date(tb).getTime() - new Date(ta).getTime();
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryFiltered, query, channelFilter, tick, isCasePinnedInScope]);


  const emptyMsg = React.useMemo(() => {
    if (searchingRemote) return "Buscando en el historial…";
    if (cases.length === 0) return "Aún no hay casos. Cuando un cliente escriba, aparecerá aquí.";
    return "Sin resultados con esos filtros.";
  }, [cases.length, searchingRemote]);

  const counts = React.useMemo(() => {
    const source = normalizeSearchText(query).length > 0 ? queryFiltered : cases;
    let whatsapp = 0;
    let web = 0;
    for (const c of source) {
      const canal = String(c.canal || "").toLowerCase();
      if (canal === "whatsapp") whatsapp++;
      else if (canal === "web" || canal === "widget") web++;
    }
    return { all: source.length, whatsapp, web };
  }, [cases, queryFiltered, query]);

  const channelTabs: {
    key: ChannelFilter;
    label: string;
    count: number;
    icon: React.ReactNode;
    activeText: string;
    activeDot: string;
    activeBadge: string;
  }[] = [
    {
      key: "all",
      label: "Todos",
      count: counts.all,
      icon: null,
      activeText: "text-brand-600 dark:text-brand-300",
      activeDot: "bg-brand-500",
      activeBadge: "bg-brand-500/15 text-brand-600 dark:text-brand-300",
    },
    {
      key: "whatsapp",
      label: "WhatsApp",
      count: counts.whatsapp,
      icon: <Smartphone className="h-3.5 w-3.5" />,
      activeText: "text-green-600 dark:text-green-400",
      activeDot: "bg-green-500",
      activeBadge: "bg-green-500/15 text-green-600 dark:text-green-400",
    },
    {
      key: "web",
      label: "Web",
      count: counts.web,
      icon: <Globe className="h-3.5 w-3.5" />,
      activeText: "text-blue-600 dark:text-blue-400",
      activeDot: "bg-blue-500",
      activeBadge: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
    },
  ];

  return (
    <aside className={cn(
      "border-r border-border bg-card flex flex-col min-h-0",
      selectedId ? "hidden md:flex" : "flex"
    )} aria-label="Lista de conversaciones">
      <div className="p-2.5 sm:p-4 pt-safe border-b border-border space-y-2 sm:space-y-3 px-safe">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-base sm:text-xl font-bold tracking-tight truncate">Conversaciones</h1>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (typeof window !== "undefined") {
                  window.dispatchEvent(new CustomEvent("sek-open-tech-assistant", { detail: { caseId: selectedId || null } }));
                }
              }}
              className="sm:hidden h-9 w-9 grid place-items-center rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-300 border border-violet-500/25 hover:bg-violet-500/20 active:scale-95 transition-all touch-target"
              aria-label="Abrir Asistente Técnico"
              title="Asistente Técnico (Copiloto)"
            >
              <Sparkles className="h-4 w-4" />
            </button>
            {canOutboundChat && (
              <button
                onClick={() => setOpen(true)}
                className="h-9 w-9 grid place-items-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted touch-target"
                aria-label="Nueva conversación" title="Nueva conversación"
              >
                <MessageSquarePlus className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        {/* Selector de Supervisión en Vivo en Mi Gestión */}
        {effectiveCanSupervise && containerType === "mi-gestion" && (
          <div className="space-y-1.5 pt-0.5">
            <div className="bg-muted/70 p-1 rounded-xl flex items-center gap-1 border border-border/40">
              <button
                type="button"
                onClick={() => onAdminFilterModeChange?.("mine")}
                className={cn(
                  "flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all",
                  adminFilterMode === "mine"
                    ? "bg-card shadow-xs text-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                )}
              >
                <User className="h-3.5 w-3.5" />
                <span>Mis Casos</span>
                <span className={cn(
                  "ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold",
                  adminFilterMode === "mine" ? "bg-brand-500/15 text-brand-600 dark:text-brand-400" : "bg-background/80 text-muted-foreground"
                )}>
                  {myAssignedCount}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onAdminFilterModeChange?.("all")}
                className={cn(
                  "flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all",
                  adminFilterMode !== "mine"
                    ? "bg-card shadow-xs text-amber-600 dark:text-amber-400"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                )}
              >
                <ShieldCheck className="h-3.5 w-3.5 text-amber-500" />
                <span>Supervisión</span>
                <span className={cn(
                  "ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold",
                  adminFilterMode !== "mine" ? "bg-amber-500/20 text-amber-600 dark:text-amber-400" : "bg-background/80 text-muted-foreground"
                )}>
                  {allAssignedCount}
                </span>
              </button>
            </div>

            {/* Selector desplegable de técnico en modo supervisión */}
            {adminFilterMode !== "mine" && effectiveCanFilterByTech && (
              <div className="relative flex items-center pt-0.5">
                <Users className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-amber-500 pointer-events-none" />
                <select
                  value={adminFilterMode}
                  onChange={(e) => onAdminFilterModeChange?.(e.target.value)}
                  className="w-full h-8 pl-8 pr-7 rounded-xl border border-amber-500/30 bg-amber-500/5 hover:bg-amber-500/10 text-xs font-semibold text-foreground appearance-none focus:outline-none focus:ring-2 focus:ring-amber-500/30 transition-all cursor-pointer shadow-xs"
                  aria-label="Filtrar por técnico"
                >
                  <option value="all">Supervisar todos ({allAssignedCount} {allAssignedCount === 1 ? "caso" : "casos"})</option>
                  {agentsWithCases.map(ag => (
                    <option key={ag.email} value={ag.email}>
                      {ag.name} ({ag.count} {ag.count === 1 ? "caso" : "casos"})
                    </option>
                  ))}
                </select>
                <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
              </div>
            )}
          </div>
        )}

        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" aria-hidden />
          <Input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Buscar por nombre, teléfono, cuenta, vendedor…"
            spellCheck={false}
            autoComplete="off"
            autoCorrect="off"
            className="pl-10 pr-9 h-9 sm:h-10 text-base sm:text-sm"
            aria-label="Buscar conversaciones"
          />
          {searchingRemote && (
            <Loader2 className="absolute right-8 top-1/2 -translate-y-1/2 h-3.5 w-3.5 animate-spin text-muted-foreground pointer-events-none" aria-hidden />
          )}
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors"
              aria-label="Limpiar búsqueda"
              title="Limpiar búsqueda"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Filtros de Canal — desplazables sin recortes en móvil y segmentados en escritorio */}
        <div className="bg-muted/50 p-1 rounded-xl flex items-center gap-1 overflow-x-auto scrollbar-none w-full">
          {channelTabs.map((tab) => {
            const active = channelFilter === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setChannelFilter(tab.key)}
                className={cn(
                  "shrink-0 sm:flex-1 sm:min-w-0 flex items-center justify-center gap-1.5 px-2.5 sm:px-2 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap",
                  active
                    ? "bg-card shadow-sm text-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                )}
              >
                {tab.icon && <span className={cn("shrink-0", active ? tab.activeText : "text-muted-foreground")}>{tab.icon}</span>}
                <span className={cn(active ? tab.activeText : "")}>{tab.label}</span>
                <span className={cn(
                  "px-1.5 py-0 rounded-full text-[10px] font-bold min-w-[18px] text-center shrink-0 tabular-nums",
                  active ? tab.activeBadge : "bg-background/70 text-muted-foreground"
                )}>
                  {tab.count}
                </span>
                {active && <span className={cn("hidden sm:inline-block h-1.5 w-1.5 rounded-full shrink-0", tab.activeDot)} />}
              </button>
            );
          })}
        </div>
      </div>

      <ul onScroll={handleScroll} className="flex-1 overflow-y-auto scrollbar-none px-safe" role="listbox">
        {filtered.length === 0 && (
          <li className="p-8 text-center text-sm text-muted-foreground">
            {emptyMsg}
          </li>
        )}
        {filtered.slice(0, visibleLimit).map(c => {
          const id = String(c.id);
          const active = id === selectedId;
          const canalKind = (c.canal as ChannelKind) || "otros";
          const ci = clienteInfo(c.cliente);
          const display = ci.displayName || ci.nombre || ci.whatsapp_name || ci.telefono || asText(c.title) || "Cliente";
          const sub = ci.cuenta || asText(c.title) || "";
          const estadoLower = String(c.estado || "").toLowerCase();
          const lm = lastMessage(c);
          const isClosed = estadoLower === "cerrado" || estadoLower === "resuelto";
          const attendedBy = isClosed && c.assigned_to ? `Atendido por: ${c.assigned_to}` : null;
          const cleanLastPreview = (() => {
            const p = asText(c.last_message_preview)?.trim() || "";
            if (p.startsWith("[Procesando") || p.startsWith("[Archivo adjunto:") || p === "[Video en optimización...]") {
              return "📹 Video";
            }
            return p;
          })();
          const preview = attendedBy || lm?.content || cleanLastPreview || sub || "Sin mensajes";
          const timeStr = formatTime(lm?.time || c.last_message_at || c.created_at);
          const isSaliente = Array.isArray(c.tags) && c.tags.some(t => String(t).toLowerCase() === "saliente");
          const isEscaladoPendiente = estadoLower === "escalado" && !c.accepted_at;
          const minutosEsperando = isEscaladoPendiente && c.escalado_at
            ? Math.floor((Date.now() - new Date(c.escalado_at).getTime()) / 60000)
            : null;
          const semaforo = minutosEsperando === null ? null
            : minutosEsperando < 2 ? { color: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400", label: `${minutosEsperando}m` }
            : minutosEsperando < 5 ? { color: "bg-amber-400", text: "text-amber-600 dark:text-amber-400", label: `${minutosEsperando}m` }
            : { color: "bg-red-500", text: "text-red-600 dark:text-red-400", label: `${minutosEsperando}m` };
          const isCasePinned = isCasePinnedInScope(c);
          const hasPinned = (Array.isArray(c.histcliente) && c.histcliente.some((m: any) => m?.pinned)) ||
                            (Array.isArray(c.histtecnico) && c.histtecnico.some((m: any) => m?.pinned));
          return (
            <li
              key={id}
              role="option"
              aria-selected={active}
              className={cn(
                "group relative flex items-stretch border-b border-border/50 min-w-0 transition-colors",
                isCasePinned && "bg-amber-500/[0.04] border-l-4 border-l-amber-500"
              )}
            >
              {/* Botón principal de selección - con overflow hidden para truncar texto */}
              <button
                onClick={() => onSelect(remoteOnlyIds.has(id) ? String(c._group?.targetCaseId || id) : id)}
                onMouseDown={() => {
                  prefetchCaseHistory(supabase, c);
                }}
                className={cn(
                  "flex-1 min-w-0 text-left flex items-start gap-2.5 sm:gap-3 px-3 sm:px-4 py-2.5 sm:py-3 transition-colors focus-visible:outline-none focus-visible:bg-muted active:bg-muted/80",
                  active ? "bg-brand-50 dark:bg-brand-900/30" : "hover:bg-muted/60"
                )}
              >
                <Avatar
                  src={ci.avatar_url || null}
                  phone={canalKind === "whatsapp" ? ((c as any).customer_phone || ci.telefono || null) : null}
                  name={display}
                  channel={canalKind as any}
                  size={40}
                  zoomOnClick
                />
                <div className="flex-1 min-w-0 overflow-hidden">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                      <p className="font-semibold text-[14px] sm:text-sm truncate min-w-0">{display}</p>
                      {isCasePinned && (
                        <span className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 shrink-0" title="Chat fijado arriba">
                          <Pin className="h-2.5 w-2.5 fill-amber-500 text-amber-500" />
                          <span className="hidden sm:inline">Fijado</span>
                        </span>
                      )}
                      {!isCasePinned && hasPinned && (
                        <span title="Tiene mensajes fijados">
                          <Pin className="h-3 w-3 fill-amber-500 text-amber-500 shrink-0" />
                        </span>
                      )}
                      {c._group?.avgRating && (
                        <div className="flex items-center gap-0.5 text-amber-500 font-bold text-[10px] shrink-0">
                          <Star className="h-2.5 w-2.5 fill-amber-500" />
                          {c._group.avgRating.toFixed(1)}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {semaforo && (
                        <span suppressHydrationWarning className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${semaforo.text} bg-current/10`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${semaforo.color}`} />
                          <Clock className="h-2.5 w-2.5" />
                          {semaforo.label}
                        </span>
                      )}
                      <span className="text-[11px] sm:text-xs text-muted-foreground tabular-nums" suppressHydrationWarning>{timeStr}</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <p className="text-[13px] sm:text-sm text-muted-foreground truncate min-w-0 flex-1">{preview}</p>
                    {c.unread_count > 0 && (
                      <span className="shrink-0 min-w-[18px] h-[18px] px-1.5 rounded-full bg-brand-600 text-white text-[10px] font-bold grid place-items-center tabular-nums">
                        {c.unread_count}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                    {isSaliente && (
                      <Badge variant="muted" className="text-[10px] bg-violet-500/15 text-violet-600 dark:text-violet-400">Saliente</Badge>
                    )}
                    {ci.cuenta && <Badge variant="muted" className="text-[10px] max-w-[125px] truncate">{ci.cuenta}</Badge>}
                    {ci.ticket && (
                      <Badge variant="muted" className="text-[10px] bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                        #{ci.ticket.replace(/^#/, "")}
                      </Badge>
                    )}
                    {/* Etiqueta de estado y conteo de casos agrupados */}
                    {c._group && c._group.totalCases > 1 && (
                      <Badge variant="muted" className="text-[10px]">
                        {c._group.totalCases} casos{c._group.openCases > 0 ? ` · ${c._group.openCases} ab.` : ''}
                      </Badge>
                    )}
                    {(estadoLower === "cerrado" || estadoLower === "resuelto") && (
                      <Badge variant="success" className="text-[10px]">Cerrado</Badge>
                    )}
                    {estadoLower === "escalado" && (
                      <Badge variant="danger" className="text-[10px]">Esperando agente</Badge>
                    )}
                    {estadoLower === "ia_atendiendo" && (
                      <Badge variant="muted" className="text-[10px]">IA</Badge>
                    )}
                    {(estadoLower === "abierto" || estadoLower === "asignado") && (() => {
                      const isAssignedToMe = currentAgentEmail && c.assigned_to?.toLowerCase() === currentAgentEmail.toLowerCase();
                      const agente = c.assigned_to
                        ? (c.assigned_to as string).split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, l => l.toUpperCase())
                        : null;
                      if (effectiveCanSupervise && containerType === "mi-gestion" && !isAssignedToMe && agente) {
                        return (
                          <Badge variant="warning" className="text-[10px] max-w-[140px] truncate bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                            👤 {agente}
                          </Badge>
                        );
                      }
                      return (
                        <Badge variant="warning" className="text-[10px] max-w-[145px] truncate">
                          {agente ? (isAssignedToMe ? "Tuyo" : agente) : "En proceso"}
                        </Badge>
                      );
                    })()}
                    {(estadoLower === "pendiente" || estadoLower === "" || !estadoLower) && (
                      <Badge variant="default" className="text-[10px]">Nuevo</Badge>
                    )}
                    {c.prioridad === "urgente" && <Badge variant="danger" className="text-[10px]">Urgente</Badge>}
                  </div>
                </div>
              </button>

              {/* Acciones en escritorio (visibles en md+) */}
              <div className="hidden md:flex shrink-0 items-center px-1.5 border-l border-border/30 bg-transparent gap-0.5">
                {canPinCases && (
                  <button
                    onClick={(e) => handleTogglePinCase(e, id)}
                    disabled={pinningId === id}
                    className={cn(
                      "p-1.5 rounded-lg transition-all touch-target",
                      isCasePinned
                        ? "text-amber-500 hover:bg-amber-500/20 opacity-100"
                        : "text-muted-foreground hover:text-amber-500 hover:bg-muted/80 opacity-40 hover:opacity-100 group-hover:opacity-100"
                    )}
                    title={isCasePinned ? "Desfijar chat" : "Fijar chat arriba"}
                  >
                    <Pin className={cn("h-4 w-4", isCasePinned && "fill-amber-500 text-amber-500")} />
                  </button>
                )}

                {canDeleteCases && (
                  <>
                    {confirmId === id ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <button 
                          onClick={(e) => { e.stopPropagation(); handleDelete(id); }} 
                          disabled={deletingId === id}
                          className="text-[10px] px-2 py-1 rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {deletingId === id ? "..." : "Eliminar"}
                        </button>
                        <button 
                          onClick={(e) => { e.stopPropagation(); setConfirmId(null); }}
                          className="text-[10px] px-2 py-1 rounded bg-muted hover:bg-border whitespace-nowrap shrink-0"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={(e) => { e.stopPropagation(); setConfirmId(id); }}
                        className="p-1.5 text-muted-foreground/40 hover:text-red-500 hover:bg-muted/80 rounded-lg transition-colors group-hover:text-muted-foreground touch-target"
                        aria-label="Eliminar conversación" title="Eliminar conversación"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </>
                )}
              </div>

              {/* Acción compacta en móvil (< md) para no robar ~96px de ancho al chat */}
              {(canPinCases || canDeleteCases) && (
                <div className="md:hidden relative shrink-0 flex items-center pr-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMobileMenuId(mobileMenuId === id ? null : id);
                    }}
                    className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted touch-target flex items-center justify-center"
                    aria-label="Opciones de conversación"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </button>
                  {mobileMenuId === id && (
                    <>
                      <div
                        className="fixed inset-0 z-30"
                        onClick={(e) => { e.stopPropagation(); setMobileMenuId(null); setConfirmId(null); }}
                      />
                      <div
                        className="absolute right-2 top-10 z-40 w-44 rounded-xl border border-border bg-card shadow-xl py-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canPinCases && (
                          <button
                            type="button"
                            onClick={(e) => {
                              setMobileMenuId(null);
                              handleTogglePinCase(e, id);
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium hover:bg-muted text-left"
                          >
                            <Pin className={cn("h-3.5 w-3.5", isCasePinned && "fill-amber-500 text-amber-500")} />
                            <span>{isCasePinned ? "Desfijar chat" : "Fijar arriba"}</span>
                          </button>
                        )}
                        {canDeleteCases && (
                          confirmId === id ? (
                            <div className="px-3 py-2 flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setMobileMenuId(null); handleDelete(id); }}
                                disabled={deletingId === id}
                                className="flex-1 text-[11px] py-1 rounded bg-red-600 text-white font-semibold"
                              >
                                {deletingId === id ? "..." : "Confirmar"}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setConfirmId(null); setMobileMenuId(null); }}
                                className="flex-1 text-[11px] py-1 rounded bg-muted"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setConfirmId(id); }}
                              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-rose-500 hover:bg-muted text-left"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Eliminar chat</span>
                            </button>
                          )
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
        {containerType === "inbox" && onLoad30Days && !hasLoaded30Days && (
          <li className="p-3">
            <button
              type="button"
              disabled={loading30Days}
              onClick={onLoad30Days}
              className="w-full py-2 px-3 rounded-lg border border-border bg-muted/40 hover:bg-muted text-xs font-medium text-muted-foreground hover:text-foreground transition-colors flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {loading30Days ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{loading30Days ? "Cargando últimos 30 días..." : "Cargar últimos 30 días"}</span>
            </button>
          </li>
        )}
      </ul>

      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-foreground/40 backdrop-blur-sm p-4" role="dialog" aria-modal="true" onClick={() => setOpen(false)}>
          <form
            onClick={e => e.stopPropagation()}
            onSubmit={handleSubmit}
            className="w-full max-w-md rounded-2xl bg-card border border-border p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Nueva conversación</h3>
              <button type="button" onClick={() => setOpen(false)} className="p-1 rounded-md hover:bg-muted text-muted-foreground">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setChannel("whatsapp")}
                className={cn(
                  "flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-medium border transition-colors",
                  channel === "whatsapp"
                    ? "bg-green-500/10 border-green-500 text-green-700 dark:text-green-400"
                    : "border-border hover:bg-muted"
                )}
              >
                <Smartphone className="h-4 w-4" /> WhatsApp
              </button>
              <button
                type="button"
                onClick={() => setChannel("widget")}
                className={cn(
                  "flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-medium border transition-colors",
                  channel === "widget"
                    ? "bg-blue-500/10 border-blue-500 text-blue-700 dark:text-blue-400"
                    : "border-border hover:bg-muted"
                )}
              >
                <Globe className="h-4 w-4" /> Widget
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Nombre de cliente o número de teléfono
              </label>
              <div className="relative">
                <Input
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  placeholder="Buscar por nombre (ej: Jonathan Alvarado) o número..."
                  required
                  autoFocus
                  className="h-11 text-base pr-8"
                  onKeyDown={e => { if (e.key === "Enter" && phone.trim() && !loading) handleSubmit(e as any); }}
                />
                {phone && (
                  <button
                    type="button"
                    onClick={() => setPhone("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-1"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1.5">
                Escribe un nombre para buscar clientes existentes, o escribe un número nuevo para iniciar un chat <strong>Saliente</strong>.
              </p>
            </div>

            {/* Lista de coincidencias encontradas en tiempo real */}
            {existingMatches.length > 0 && (
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1 -mt-1">
                <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Contactos existentes encontrados ({existingMatches.length}):
                </p>
                <div className="space-y-1.5">
                  {existingMatches.map(m => {
                    const isClosed = ["cerrado", "resuelto"].includes(m.estado.toLowerCase());
                    return (
                      <div
                        key={m.id}
                        className="flex items-center justify-between p-2.5 rounded-xl border border-border/70 bg-muted/40 hover:bg-muted/70 transition-colors group gap-2"
                      >
                        <div
                          className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer"
                          onClick={() => {
                            if (isClosed) {
                              startNewChat({ phone: m.phone, name: m.name, account: m.account, forceNew: true });
                            } else {
                              onSelect(m.id);
                              router.replace(`?c=${m.id}`, { scroll: false });
                              setOpen(false);
                              setPhone("");
                              toast.success(`Abriendo conversación activa de ${m.name}`);
                            }
                          }}
                        >
                          <div className="h-8 w-8 rounded-full bg-brand-500/10 text-brand-500 flex items-center justify-center shrink-0">
                            <User className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold truncate group-hover:text-brand-500 transition-colors">
                              {m.name}
                            </p>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {m.phone ? `📞 ${m.phone}` : "Sin teléfono"} {m.account ? `· ${m.account}` : ""}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {isClosed ? (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelect(m.id);
                                  router.replace(`?c=${m.id}`, { scroll: false });
                                  setOpen(false);
                                  setPhone("");
                                  toast.info(`Viendo caso cerrado anterior de ${m.name}`);
                                }}
                                className="text-[10px] px-2 py-1 rounded-md border border-border bg-background hover:bg-muted text-muted-foreground transition-colors"
                                title="Ver conversación anterior cerrada"
                              >
                                Ver anterior
                              </button>
                              <button
                                type="button"
                                disabled={loading}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  startNewChat({ phone: m.phone, name: m.name, account: m.account, forceNew: true });
                                }}
                                className="text-[10px] font-semibold px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1 shadow-sm transition-colors"
                                title="Crear un nuevo caso con contador en 0m hoy"
                              >
                                <Plus className="h-3 w-3" /> Nuevo caso
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelect(m.id);
                                router.replace(`?c=${m.id}`, { scroll: false });
                                setOpen(false);
                                setPhone("");
                                toast.success(`Abriendo conversación activa de ${m.name}`);
                              }}
                              className="text-[10px] font-medium px-2 py-1 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 transition-colors"
                            >
                              Activo · Abrir
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex-1 px-4 py-2.5 rounded-lg border border-border text-sm font-medium hover:bg-muted"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={loading || !phone.trim()}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-brand-600 text-white text-sm font-medium hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Abrir chat
              </button>
            </div>
          </form>
        </div>
      )}
    </aside>
  );
}
