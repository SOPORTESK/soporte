"use client";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { subscribeCasesRealtime, isTabVisible } from "@/lib/cases-realtime-bus";
import type { SekCase, SekHistEntry } from "@/lib/types";
import { ConversationList } from "./conversation-list";
import { ChatView, invalidateCaseHistoryCache } from "./chat-view";
import { Inbox as InboxIcon, Crown } from "lucide-react";
import { toast } from "sonner";
import { clienteInfo, asText, customerKey } from "@/lib/utils";

/* ── Filtrar casos según el tipo de contenedor ── */
function filterCasesByContainer(
  cases: SekCase[],
  containerType: string | undefined,
  currentAgentEmail: string | null,
  currentAgentName: string | null,
  isAdmin?: boolean,
  adminFilterMode?: "mine" | "all" | string
): SekCase[] {
  // Filtrar casos de prueba — NUNCA deben aparecer en bandejas reales
  cases = cases.filter(c => !(c as any).es_test);

  // Smart Inbox: casos nuevos que la IA está atendiendo
  if (containerType === "smart-inbox") {
    return cases.filter(c => {
      const e = String(c.estado || "").toLowerCase();
      return e === "ia_atendiendo";
    });
  }

  // Soporte Avanzado: casos escalados por la IA que aún NO ha tomado ningún agente
  if (containerType === "soporte-avanzado") {
    return cases.filter(c => {
      const estado = String(c.estado || "").toLowerCase();
      return estado === "escalado" && !c.assigned_to;
    });
  }

  // Mi Bandeja de Gestión:
  if (containerType === "mi-gestion") {
    if (!currentAgentEmail) return cases;
    if (isAdmin) {
      if (adminFilterMode === "all") {
        // En Supervisión: mostrar casos activos de todos los técnicos
        return cases.filter(c => {
          const e = String(c.estado || "").toLowerCase();
          return Boolean(c.assigned_to) && e !== "cerrado" && e !== "resuelto";
        });
      }
      if (adminFilterMode && adminFilterMode !== "mine") {
        // Filtrar por técnico específico
        return cases.filter(c => {
          const e = String(c.estado || "").toLowerCase();
          return c.assigned_to?.toLowerCase() === adminFilterMode.toLowerCase() && e !== "cerrado" && e !== "resuelto";
        });
      }
    }
    // "Mis Casos": TODOS los casos asignados a este agente (abiertos y cerrados, sin perder nada)
    return cases.filter(c => c.assigned_to?.toLowerCase() === currentAgentEmail.toLowerCase());
  }

  // Bandeja: SOLO casos cerrados (inbox general)
  return cases.filter(c => ["cerrado", "resuelto"].includes(String(c.estado || "").toLowerCase()));
}

/* ── Agrupar casos por chat: cada chat es independiente.
    Se agrupa por teléfono limpio; si no hay teléfono, cada caso es su propio chat.
    NUNCA se agrupa por nombre de cuenta, para que diferentes personas de la misma
    empresa aparezcan en chats separados. ── */
function chatGroupKey(c: SekCase): string {
  const ci = clienteInfo(c.cliente);
  const tel = (ci.telefono || c.customer_phone || "").trim().replace(/[^0-9]/g, "");
  return tel ? `tel:${tel}` : `case:${c.id ?? Math.random().toString(36).slice(2)}`;
}

function getStableChatViewKey(c: SekCase): string {
  const rawId = String(c.id || "");
  if (rawId.startsWith("tel:")) return rawId;
  const ci = clienteInfo(c.cliente);
  const tel = (ci.telefono || c.customer_phone || "").trim().replace(/[^0-9]/g, "");
  if (tel) return `tel:${tel}`;
  const targetId = c._group?.targetCaseId ?? c.id;
  return String(targetId || "").replace(/^case:/, "");
}

function mergeGroups(rawCases: SekCase[]): SekCase[] {
  const groups = new Map<string, SekCase[]>();
  for (const c of rawCases) {
    const key = chatGroupKey(c);
    const arr = groups.get(key);
    if (arr) arr.push(c); else groups.set(key, [c]);
  }
  const out: SekCase[] = [];
  groups.forEach((items, key) => {
    /* Ordenar casos por created_at ascendente para historial cronológico */
    const sorted = [...items].sort((a, b) =>
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
    );
    /* Caso "objetivo" para escrituras: el más reciente abierto, o si no hay, el último */
    const openCases = sorted.filter(c => {
      const e = String(c.estado || "").toLowerCase();
      return e !== "cerrado" && e !== "resuelto";
    });
    const target = openCases[openCases.length - 1] ?? sorted[sorted.length - 1];
    /* Historial de TODOS los casos abiertos del grupo, no solo del objetivo.
       Cuando dos mensajes del cliente llegan casi simultáneamente, el webhook
       puede crear dos casos abiertos para el mismo teléfono; si aquí se leyera
       solo el historial del objetivo, los mensajes que cayeron en el caso
       hermano quedarían invisibles en el chat aunque sí estén en la BD.
       Cada entrada se etiqueta con _sourceCaseId para que editar/eliminar/
       reaccionar sigan apuntando al caso real que la contiene.
       Las conversaciones ya cerradas se ven en el CaseHistoryDrawer. */
    const mergeFrom = openCases.length > 0 ? openCases : [target];
    const tag = (arr: unknown, caseId: SekCase["id"]): SekHistEntry[] =>
      (Array.isArray(arr) ? arr : []).map(e =>
        (e && typeof e === "object" && (e as any)._sourceCaseId === undefined)
          ? { ...(e as SekHistEntry), _sourceCaseId: caseId } as SekHistEntry
          : e as SekHistEntry
      );
    const histcliente: SekHistEntry[] = mergeFrom.flatMap(c => tag(c.histcliente, c.id));
    const histtecnico: SekHistEntry[] = mergeFrom.flatMap(c => tag(c.histtecnico, c.id));
    /* Estado agregado: abierto si hay alguno abierto, si no, el del último */
    const anyOpen = openCases.length > 0;
    /* Prioridad agregada: máxima */
    const prioOrder: Record<string, number> = { baja: 1, media: 2, alta: 3, urgente: 4 };
    const maxPrio = sorted.reduce<string | null>((acc, c) => {
      const p = String(c.prioridad || "").toLowerCase();
      if (!acc) return p || null;
      return (prioOrder[p] ?? 0) > (prioOrder[acc] ?? 0) ? p : acc;
    }, null);

    const ratings = sorted
      .map(c => {
        try {
          const clientObj = typeof c.cliente === "string" ? JSON.parse(c.cliente) : c.cliente;
          return Number(clientObj?.calificacion_agente);
        } catch (e) { return NaN; }
      })
      .filter(r => !isNaN(r) && r > 0);
    const avgRating = ratings.length > 0 ? (ratings.reduce((a, b) => a + b, 0) / ratings.length) : null;

    const last = target;
    /* Mejor info de cliente disponible en el grupo: algunos casos (p. ej. creados
       por un mensaje saliente) pueden no tener nombre. Tomamos el primer valor
       no vacío de cada campo recorriendo todos los casos del grupo para no perder
       la identificación del cliente. */
    const bestCliente: Record<string, unknown> =
      typeof target.cliente === "object" && target.cliente ? { ...(target.cliente as Record<string, unknown>) } : {};
    for (const cc of sorted) {
      const co = typeof cc.cliente === "object" && cc.cliente ? (cc.cliente as Record<string, unknown>) : {};
      const ci = clienteInfo(cc.cliente);
      if (!bestCliente.nombre && ci.nombre) bestCliente.nombre = ci.nombre;
      if (!bestCliente.correo && ci.correo) bestCliente.correo = ci.correo;
      if (!bestCliente.cuenta && ci.cuenta) bestCliente.cuenta = ci.cuenta;
      if (!bestCliente.cedula && ci.cedula) bestCliente.cedula = ci.cedula;
      if (!bestCliente.telefono && ci.telefono) bestCliente.telefono = ci.telefono;
      if (!bestCliente.telefono_real && co.telefono_real) bestCliente.telefono_real = co.telefono_real;
    }
    const synthetic: SekCase = {
      ...last,
      id: key,
      cliente: bestCliente as SekCase["cliente"],
      histcliente,
      histtecnico,
      estado: (anyOpen ? (target.estado ?? "abierto") : (last.estado ?? "cerrado")) as SekCase["estado"],
      prioridad: (maxPrio ?? last.prioridad) as SekCase["prioridad"],
      unread_count: sorted.reduce((s, c) => s + (c.unread_count || 0), 0),
      _group: {
        caseIds: sorted.map(c => c.id),
        openCaseIds: openCases.length > 0 ? openCases.map(c => c.id) : [target.id],
        targetCaseId: target.id,
        targetHisttecnico: Array.isArray(target.histtecnico) ? target.histtecnico : [],
        targetEstado: target.estado ?? null,
        totalCases: sorted.length,
        openCases: openCases.length,
        avgRating,
      },
    };
    out.push(synthetic);
  });
  /* Ordenar grupos por última actividad */
  out.sort((a, b) => {
    const tA = new Date(a.last_message_at || a.updated_at || a.created_at).getTime();
    const tB = new Date(b.last_message_at || b.updated_at || b.created_at).getTime();
    return tB - tA;
  });
  return out;
}

const BASE_TITLE = "Chat Sekunet - Atención al cliente";

// Campos para la lista del inbox (consulta ligera sin historiales pesados).
// Las notificaciones de mensajes nuevos usan unread_count y last_message_at.
const CASE_LIST_FIELDS = "id,estado,canal,cliente,assigned_to,last_message_at,last_message_preview,unread_count,created_at,updated_at,title,prioridad,tags,customer_phone,es_test,marca,modelo";

const toEpochMs = (v: unknown): number => {
  if (!v) return 0;
  const t = new Date(String(v)).getTime();
  return isNaN(t) ? 0 : t;
};

function getMaxUpdatedAt(list: SekCase[]): string {
  let max = "";
  let maxMs = 0;
  if (!Array.isArray(list)) return max;
  for (const c of list) {
    const ms = toEpochMs(c?.updated_at);
    if (ms > maxMs && c?.updated_at) {
      maxMs = ms;
      max = c.updated_at;
    }
  }
  return max;
}

async function fetchCasesMeta(supabase: any, limit = 100, agentEmail?: string, isAdmin?: boolean) {
  if (agentEmail && isAdmin) {
    // Para administradores en Mi Gestión:
    // Traer TODOS los casos asignados al admin (abiertos y cerrados recientes, sin descargar cientos de cerrados viejos)
    // Y además traer los casos activos de los demás técnicos para supervisión
    const [mineRes, othersRes] = await Promise.all([
      supabase
        .from("sek_cases")
        .select(CASE_LIST_FIELDS)
        .neq("canal", "simulator")
        .neq("es_test", true)
        .eq("assigned_to", agentEmail)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(80),
      supabase
        .from("sek_cases")
        .select(CASE_LIST_FIELDS)
        .neq("canal", "simulator")
        .neq("es_test", true)
        .not("assigned_to", "is", null)
        .neq("assigned_to", agentEmail)
        .neq("estado", "cerrado")
        .neq("estado", "resuelto")
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(100),
    ]);
    const combined = [...(mineRes.data || []), ...(othersRes.data || [])];
    return combined as SekCase[];
  }

  let query = supabase
    .from("sek_cases")
    .select(CASE_LIST_FIELDS)
    .neq("canal", "simulator")
    .neq("es_test", true);
  if (agentEmail && !isAdmin) {
    query = query.eq("assigned_to", agentEmail);
  }
  const { data, error } = await query
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data || []) as SekCase[];
}

let sharedAudioCtx: AudioContext | null = null;
function getSharedAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      sharedAudioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    if (sharedAudioCtx.state === "suspended") {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

let lastNotifAudio = 0;
function playNotif() {
  const now = Date.now();
  if (now - lastNotifAudio < 1500) return;
  lastNotifAudio = now;
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(660, ctx.currentTime + 0.1);
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.35);
  } catch {}
}

let lastN2Audio = 0;
function playN2Alert() {
  const now = Date.now();
  if (now - lastN2Audio < 1500) return;
  lastN2Audio = now;
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    // Tres tonos ascendentes para alerta importante
    [523, 659, 784].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.15);
      gain.gain.setValueAtTime(0.4, ctx.currentTime + i * 0.15);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.15 + 0.3);
      osc.start(ctx.currentTime + i * 0.15);
      osc.stop(ctx.currentTime + i * 0.15 + 0.3);
    });
  } catch {}
}

let lastEscaladoAudio = 0;
function playEscaladoAlert() {
  const now = Date.now();
  if (now - lastEscaladoAudio < 2000) return;
  lastEscaladoAudio = now;
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    // Cinco tonos urgentes y repetitivos a mayor volumen
    [880, 660, 880, 660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.18);
      gain.gain.setValueAtTime(0.8, ctx.currentTime + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.18 + 0.15);
      osc.start(ctx.currentTime + i * 0.18);
      osc.stop(ctx.currentTime + i * 0.18 + 0.15);
    });
  } catch {}
}

let cachedTeamAgentsList: Array<{ email: string; nombre: string; apellido?: string; rol?: string }> | null = null;
const cachedAgentProfileMap = new Map<string, { fullName: string; rol: string }>();
let cachedPermissionGroupsList: any[] | null = null;

export function InboxClient({
  initialCases, initialSelectedId, containerType, initialIsAdmin, initialAgentEmail, initialAgentName, initialAgentRole, initialInboxPerms
}: { initialCases: SekCase[]; initialSelectedId: string | null; containerType?: "inbox" | "smart-inbox" | "soporte-avanzado" | "mi-gestion"; initialIsAdmin?: boolean; initialAgentEmail?: string | null; initialAgentName?: string | null; initialAgentRole?: string | null; initialInboxPerms?: Record<string, boolean> }) {
  const router = useRouter();
  const params = useSearchParams();
  const [cases, setCases] = React.useState<SekCase[]>(initialCases);
  const [allCases, setAllCases] = React.useState<SekCase[]>(initialCases); // Sin filtrar, para banner de escalados
  const [selectedId, setSelectedId] = React.useState<string | null>(initialSelectedId);

  // En pantallas móviles (< 768px), si se entró a /mi-gestion sin ?c=, mostrar primero la lista en lugar de abrir un chat automático
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const urlParams = new URLSearchParams(window.location.search);
    if (!urlParams.has("c") && window.innerWidth < 768 && initialSelectedId) {
      setSelectedId(null);
      (window as any).__CURRENT_OPEN_CASE_ID__ = null;
      window.dispatchEvent(new CustomEvent("sek-open-case-change", { detail: { open: false, caseId: null } }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [unreadTotal, setUnreadTotal] = React.useState(0);
  const [pendingSelectId, setPendingSelectId] = React.useState<string | null>(null);
  const [agentEmail, setAgentEmail] = React.useState<string | null>(initialAgentEmail || null);
  const [agentName, setAgentName] = React.useState<string | null>(() => {
    if (initialAgentName) return initialAgentName;
    if (initialAgentEmail && cachedAgentProfileMap.has(initialAgentEmail.toLowerCase())) {
      return cachedAgentProfileMap.get(initialAgentEmail.toLowerCase())!.fullName;
    }
    return null;
  });
  const [agentRole, setAgentRole] = React.useState<string | null>(() => {
    if (initialAgentRole) return initialAgentRole;
    if (initialAgentEmail && cachedAgentProfileMap.has(initialAgentEmail.toLowerCase())) {
      return cachedAgentProfileMap.get(initialAgentEmail.toLowerCase())!.rol;
    }
    return null;
  });
  const [inboxPerms, setInboxPerms] = React.useState<Record<string, boolean> | null>(initialInboxPerms || null);
  const [godModeEmail, setGodModeEmail] = React.useState<string | null>(null);
  const [godModeName, setGodModeName] = React.useState<string | null>(null);
  const [adminFilterMode, setAdminFilterMode] = React.useState<"mine" | "all" | string>("mine");
  const [teamAgents, setTeamAgents] = React.useState<Array<{ email: string; nombre: string; apellido?: string; rol?: string }>>(() => cachedTeamAgentsList || []);
  const isSuperadmin = agentRole === "superadmin";
  const canSupervise = Boolean(
    isSuperadmin ||
    (inboxPerms
      ? (inboxPerms.supervision_en_vivo || inboxPerms.supervision_filtrar_tecnico)
      : (initialIsAdmin ?? (agentRole === "admin" || agentRole === "superadmin")))
  );
  const canFilterByTech = Boolean(
    isSuperadmin ||
    (inboxPerms
      ? inboxPerms.supervision_filtrar_tecnico
      : (initialIsAdmin ?? (agentRole === "admin" || agentRole === "superadmin")))
  );
  const isUserAdmin = canSupervise;
  const supabase = React.useMemo(() => createClient(), []);
  const prevCasesRef = React.useRef<SekCase[]>(initialCases);
  const casesRef = React.useRef<SekCase[]>(initialCases);
  const allCasesRef = React.useRef<SekCase[]>(initialCases);
  const prevInitialCasesRef = React.useRef<SekCase[]>(initialCases);
  const lastKnownMaxUpdatedAtRef = React.useRef<string>(getMaxUpdatedAt(initialCases));
  const alertedCasesRef = React.useRef<Map<string, number>>(new Map());
  const selectedIdRef = React.useRef<string | null>(initialSelectedId);
  const agentEmailRef = React.useRef<string | null>(null);
  const agentNameRef = React.useRef<string | null>(null);
  const isUserAdminRef = React.useRef<boolean>(isUserAdmin);
  const adminFilterModeRef = React.useRef<"mine" | "all" | string>(adminFilterMode);

  React.useEffect(() => { allCasesRef.current = allCases; }, [allCases]);
  React.useEffect(() => { isUserAdminRef.current = isUserAdmin; }, [isUserAdmin]);
  React.useEffect(() => { adminFilterModeRef.current = adminFilterMode; }, [adminFilterMode]);
  React.useEffect(() => {
    if (initialCases === prevInitialCasesRef.current) return;
    prevInitialCasesRef.current = initialCases;
    const mergedMap = new Map<string, SekCase>();
    for (const c of allCasesRef.current) mergedMap.set(String(c.id), c);
    for (const c of initialCases) mergedMap.set(String(c.id), c);
    const nextAll = Array.from(mergedMap.values());
    allCasesRef.current = nextAll;
    setAllCases(nextAll);
    const filtered = filterCasesByContainer(nextAll, containerType, agentEmailRef.current, agentNameRef.current, isUserAdmin, adminFilterMode);
    casesRef.current = filtered;
    setCases(filtered);
    prevCasesRef.current = filtered;
    prevMergedRef.current = mergeGroups(filtered);
  }, [initialCases, containerType, isUserAdmin, adminFilterMode]);

  React.useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);
  React.useEffect(() => { agentEmailRef.current = agentEmail; }, [agentEmail]);
  React.useEffect(() => { agentNameRef.current = agentName; }, [agentName]);

  /* Cargar agentes del equipo para supervisión administrativa en Mi Gestión */
  React.useEffect(() => {
    if (!isUserAdmin || containerType !== "mi-gestion") return;
    if (cachedTeamAgentsList && cachedTeamAgentsList.length > 0) {
      setTeamAgents(cachedTeamAgentsList);
      return;
    }
    supabase
      .from("sek_agent_config")
      .select("email,nombre,apellido,rol")
      .not("rol", "in", "(bot,sistema)")
      .order("nombre", { ascending: true })
      .then(({ data }) => {
        if (data) {
          cachedTeamAgentsList = data as any;
          setTeamAgents(data as any);
        }
      });
  }, [supabase, isUserAdmin, containerType]);

  /* Casos de gestión para contadores */
  const allGestionCases = React.useMemo(() => {
    if (containerType !== "mi-gestion") return [];
    const source = (isUserAdmin && allCases.length > 0) ? allCases : cases;
    return source.filter(c => !(c as any).es_test);
  }, [containerType, isUserAdmin, allCases, cases]);

  // Mis Casos: total de chats del agente (abiertos y cerrados que gestiona)
  const myAssignedCount = React.useMemo(() => {
    if (!agentEmail) return 0;
    const mine = allGestionCases.filter(c => c.assigned_to?.toLowerCase() === agentEmail.toLowerCase());
    return mergeGroups(mine).length;
  }, [allGestionCases, agentEmail]);

  // Supervisión: casos activos actuales de todo el equipo
  const allAssignedCount = React.useMemo(() => {
    const active = allGestionCases.filter(c => {
      const e = String(c.estado || "").toLowerCase();
      return Boolean(c.assigned_to) && e !== "cerrado" && e !== "resuelto";
    });
    return mergeGroups(active).length;
  }, [allGestionCases]);

  /* Técnicos que tienen casos activos actualmente para supervisar */
  const agentsWithCases = React.useMemo(() => {
    const map = new Map<string, { email: string; name: string; count: number }>();
    const active = allGestionCases.filter(c => {
      const e = String(c.estado || "").toLowerCase();
      return Boolean(c.assigned_to) && e !== "cerrado" && e !== "resuelto";
    });
    for (const c of active) {
      if (!c.assigned_to) continue;
      const email = c.assigned_to.toLowerCase();
      const existing = map.get(email);
      if (existing) {
        existing.count += 1;
      } else {
        const found = teamAgents.find(a => a.email.toLowerCase() === email);
        const name = found ? [found.nombre, found.apellido].filter(Boolean).join(" ") : email.split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, l => l.toUpperCase());
        map.set(email, { email: c.assigned_to, name, count: 1 });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [allGestionCases, teamAgents]);

  /* Detectar MODO DIOS desde localStorage */
  React.useEffect(() => {
    if (localStorage.getItem("god_mode_active") === "true") {
      const godEmail = localStorage.getItem("god_mode_target_email");
      const godName = localStorage.getItem("god_mode_target_name");
      if (godEmail) {
        setGodModeEmail(godEmail);
        setGodModeName(godName || godEmail);
        console.log(`[GOD MODE] Actuando como: ${godName || godEmail}`);
      }
    }
  }, []);

  /* Obtener email, nombre y rol del agente actual para filtrar Mi Gestion */
  React.useEffect(() => {
    const targetEmail = godModeEmail || initialAgentEmail || null;
    if (!godModeEmail && initialAgentEmail && initialAgentName && initialAgentRole) {
      cachedAgentProfileMap.set(initialAgentEmail.toLowerCase(), { fullName: initialAgentName, rol: initialAgentRole });
      return;
    }
    if (targetEmail && cachedAgentProfileMap.has(targetEmail.toLowerCase())) {
      const cached = cachedAgentProfileMap.get(targetEmail.toLowerCase())!;
      setAgentEmail(targetEmail);
      setAgentName(cached.fullName);
      setAgentRole(cached.rol);
      return;
    }
    (async () => {
      let effectiveEmail = targetEmail;
      if (!effectiveEmail) {
        const { data } = await supabase.auth.getUser();
        effectiveEmail = data?.user?.email || null;
      }
      if (!effectiveEmail) return;
      setAgentEmail(effectiveEmail);
      const { data: agent } = await supabase
        .from("sek_agent_config")
        .select("nombre,apellido,rol")
        .ilike("email", effectiveEmail)
        .maybeSingle();
      if (agent) {
        const fullName = [agent.nombre, agent.apellido].filter(Boolean).join(" ");
        cachedAgentProfileMap.set(effectiveEmail.toLowerCase(), { fullName, rol: agent.rol });
        setAgentName(fullName);
        setAgentRole(agent.rol);
      }
    })();
  }, [supabase, godModeEmail, initialAgentEmail, initialAgentName, initialAgentRole]);

  /* Sincronizar matriz de permisos de bandeja según rol activo (solo si no vino del servidor o cambió a Modo Dios) */
  React.useEffect(() => {
    if (!agentRole) return;
    if (!godModeEmail && initialInboxPerms && Object.keys(initialInboxPerms).length > 0) return;
    if (cachedPermissionGroupsList) {
      const matched = cachedPermissionGroupsList.find((g: any) => g.id === agentRole) || cachedPermissionGroupsList.find((g: any) => g.id === "tecnico");
      if (matched?.permissions?.inbox?.subcategories) {
        setInboxPerms(matched.permissions.inbox.subcategories);
      }
      return;
    }
    fetch("/api/admin/permission-groups")
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (data?.groups && Array.isArray(data.groups)) {
          cachedPermissionGroupsList = data.groups;
          const matched = data.groups.find((g: any) => g.id === agentRole) || data.groups.find((g: any) => g.id === "tecnico");
          if (matched?.permissions?.inbox?.subcategories) {
            setInboxPerms(matched.permissions.inbox.subcategories);
          }
        }
      })
      .catch(() => {});
  }, [agentRole, godModeEmail, initialInboxPerms]);

  /* Si el usuario cambió a Modo Dios o adquirió supervisión dinámicamente, asegurar carga de casos activos del equipo */
  React.useEffect(() => {
    if (containerType !== "mi-gestion" || !agentEmail) return;
    if (!godModeEmail && Boolean(initialIsAdmin) === Boolean(canSupervise)) return;
    if (!canSupervise && !godModeEmail) return;
    fetchCasesMeta(supabase, 300, agentEmail, canSupervise)
      .then(newCases => {
        const newMax = getMaxUpdatedAt(newCases);
        if (newMax) lastKnownMaxUpdatedAtRef.current = newMax;
        allCasesRef.current = newCases;
        setAllCases(newCases);
        const filteredNew = filterCasesByContainer(newCases, containerType, agentEmail, agentNameRef.current, canSupervise, adminFilterMode);
        casesRef.current = filteredNew;
        setCases(filteredNew);
        prevCasesRef.current = filteredNew;
        prevMergedRef.current = mergeGroups(filteredNew);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, containerType, agentEmail, canSupervise, godModeEmail, initialIsAdmin]);

  const selectCase = React.useCallback((id: string) => {
    // En modo PWA standalone no persistir el chat en la URL para que al reabrir
    // la app siempre muestre la bandeja y no el último chat visitado
    const isPwa = window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as any).standalone === true;
    if (!isPwa) {
      const url = new URL(window.location.href);
      url.searchParams.set("c", id);
      try {
        window.history.replaceState(window.history.state, "", url.pathname + url.search);
      } catch {
        router.replace(url.pathname + url.search, { scroll: false });
      }
    }
    // Las claves de grupo (tel:/case:) siempre provienen de la lista renderizada → seleccionar directo.
    // Solo se carga de Supabase cuando es un id real (numérico/uuid) aún no presente (o desactualizado en Mi Gestión).
    const isGroupKey = id.startsWith("tel:") || id.startsWith("case:");
    const matchedCase = casesRef.current.find(c => String(c.id) === id || (c as any)._group?.caseIds?.some((cid: any) => String(cid) === id));
    const isStaleEscalatedInGestion = Boolean(
      containerType === "mi-gestion" &&
      matchedCase &&
      String(matchedCase.estado || "").toLowerCase() === "escalado"
    );
    const exists = isGroupKey || (Boolean(matchedCase) && !isStaleEscalatedInGestion);
    if (exists) {
      const cleanTel = id.startsWith("tel:") ? id.substring(4).replace(/[^0-9]/g, "") : "";
      const clearMatchUnread = (list: SekCase[]) => {
        let changed = false;
        const next = list.map((c) => {
          const matchesId =
            String(c.id) === id ||
            Boolean((c as any)._group?.caseIds?.some((cid: any) => String(cid) === id)) ||
            Boolean(cleanTel && String(c.customer_phone || "").replace(/[^0-9]/g, "").endsWith(cleanTel.slice(-8)));
          if (matchesId && (Number(c.unread_count) || 0) > 0) {
            changed = true;
            return { ...c, unread_count: 0 };
          }
          return c;
        });
        return changed ? next : list;
      };
      const nextAll = clearMatchUnread(allCasesRef.current);
      if (nextAll !== allCasesRef.current) {
        allCasesRef.current = nextAll;
        setAllCases(nextAll);
      }
      const nextCases = clearMatchUnread(casesRef.current);
      if (nextCases !== casesRef.current) {
        casesRef.current = nextCases;
        setCases(nextCases);
        prevCasesRef.current = nextCases;
        prevMergedRef.current = mergeGroups(nextCases);
      }
      setSelectedId(id);
      if (typeof window !== "undefined") {
        (window as any).__CURRENT_OPEN_CASE_ID__ = id;
        window.dispatchEvent(new CustomEvent("sek-open-case-change", { detail: { open: true, caseId: id } }));
      }
    } else {
      // No está en lista (o vino con estado viejo de caché): marcar pendiente y cargarlo desde Supabase
      setPendingSelectId(id);
      const query = id.length < 36
        ? supabase.from("sek_cases").select(CASE_LIST_FIELDS).ilike("id", `${id}%`).limit(1).maybeSingle()
        : supabase.from("sek_cases").select(CASE_LIST_FIELDS).eq("id", id).maybeSingle();

      query.then(({ data }) => {
        if (data) {
          const row = { ...(data as unknown as SekCase), unread_count: 0 };
          const nextCases = [row, ...casesRef.current.filter(c => String(c.id) !== String(row.id))];
          casesRef.current = nextCases;
          setCases(nextCases);
          const nextAll = [row, ...allCasesRef.current.filter(c => String(c.id) !== String(row.id))];
          allCasesRef.current = nextAll;
          setAllCases(nextAll);
          setSelectedId(String(row.id));
          setPendingSelectId(null);
        } else {
          setPendingSelectId(null);
        }
      });
    }
  }, [router, supabase, containerType]);

  const handleCaseDeleted = React.useCallback((id: string) => {
    if (selectedId === id) {
      setSelectedId(null);
      if (typeof window !== "undefined") {
        (window as any).__CURRENT_OPEN_CASE_ID__ = null;
        window.dispatchEvent(new CustomEvent("sek-open-case-change", { detail: { open: false, caseId: null } }));
      }
    }
    setCases(prev => prev.filter(c => {
      const caseIdStr = String(c.id);
      const matchesId = caseIdStr === id;
      const matchesGroupKey = c._group?.caseIds.some(cid => String(cid) === id);
      const matchesPhoneKey = id.startsWith("tel:") && String(c.customer_phone).includes(id.substring(4));
      return !matchesId && !matchesGroupKey && !matchesPhoneKey;
    }));
  }, [selectedId]);

  /* Casos filtrados según containerType */
  const filteredCases = React.useMemo(() => {
    const effectiveContainer = godModeEmail ? "mi-gestion" : containerType;
    const sourceCases = (containerType === "mi-gestion" && isUserAdmin && allCases.length > 0) ? allCases : cases;
    return filterCasesByContainer(sourceCases, effectiveContainer, agentEmail, agentName, isUserAdmin, adminFilterMode);
  }, [cases, allCases, containerType, agentEmail, agentName, godModeEmail, isUserAdmin, adminFilterMode]);

  /* Mantener casesRef siempre actualizado para evitar stale closure en selectCase */
  React.useEffect(() => { casesRef.current = cases; }, [cases]);

  /* Cuando llega un caso pendiente de abrir, seleccionarlo en cuanto esté disponible */
  React.useEffect(() => {
    if (!pendingSelectId) return;
    // Buscar en la lista sin filtrar (cases) para no depender del filtro de containerType
    const exists = cases.some(c => String(c.id) === pendingSelectId || c._group?.caseIds.some(cid => String(cid) === pendingSelectId));
    if (exists) {
      setSelectedId(pendingSelectId);
      setPendingSelectId(null);
    }
  }, [cases, pendingSelectId]);

  /* Casos agrupados por cliente (un solo chat por cliente, varios casos dentro) */
  const mergedCases = React.useMemo(() => mergeGroups(filteredCases), [filteredCases]);
  const prevMergedRef = React.useRef<SekCase[]>(mergedCases);
  const escaladosPendientes = React.useMemo(() => {
    // Computar desde allCases (SIN FILTRAR) para que el banner aparezca SIEMPRE en todas las bandejas
    const escalated = allCases.filter(c => String(c.estado).toLowerCase() === "escalado");
    return mergeGroups(escalated);
  }, [allCases]);

  const paramCaseId = params.get("c");
  const paramSource = params.get("source");
  React.useEffect(() => {
    if (paramSource === "pwa" && paramCaseId) {
      // En modo PWA, al abrir explícitamente desde el acceso directo (?source=pwa), volver a la bandeja
      setSelectedId(null);
      const url = new URL(window.location.href);
      url.searchParams.delete("c");
      url.searchParams.delete("source");
      router.replace(url.pathname + (url.search || ""), { scroll: false });
    } else if (paramCaseId) {
      // selectCase carga el caso desde la BD si no está en la lista filtrada actual
      selectCase(paramCaseId);
    }
  }, [paramCaseId, paramSource, router, selectCase]);

  /* Intervalo: recordar casos escalados pendientes cada 60s */
  React.useEffect(() => {
    const timer = setInterval(() => {
      if (escaladosPendientes.length > 0) {
        playEscaladoAlert();
      }
    }, 60000);
    return () => clearInterval(timer);
  }, [escaladosPendientes.length]);

  React.useEffect(() => {
    let isMounted = true;
    let realtimeHealthy = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingPayloads: any[] = [];
    const unsubscribeCasesBus = subscribeCasesRealtime(
      supabase,
      (payload) => {
          if ((payload as any)?.action === "typing") return;
          // Ignorar updates triviales donde no cambiaron metadatos de lista (si old está disponible)
          if (payload.eventType === "UPDATE" && payload.action !== "deltaEntry" && payload.action !== "refresh_history") {
            const upd = payload.new as any;
            const old = payload.old as any;
            if (upd && old &&
                old.last_message_at !== undefined &&
                upd.last_message_at === old.last_message_at &&
                upd.estado === old.estado &&
                upd.assigned_to === old.assigned_to &&
                upd.unread_count === old.unread_count &&
                upd.prioridad === old.prioridad &&
                upd.title === old.title &&
                JSON.stringify(upd.tags) === JSON.stringify(old.tags)) {
              return;
            }
          }

          pendingPayloads.push(payload);
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            if (!isMounted) return;
            const batch = pendingPayloads;
            pendingPayloads = [];
            if (batch.length === 0) return;

            const missingFetchIds = new Set<string>();
            const prevSnapshot = allCasesRef.current;
            let nextAll = [...prevSnapshot];

            for (const ev of batch) {
              if (ev.eventType === "INSERT") {
                const rawIns = ev.new as SekCase;
                const insId = String(ev.caseId || rawIns?.id || "");
                if (insId) invalidateCaseHistoryCache(insId);
                if (rawIns && rawIns.canal !== "simulator" && !(rawIns as any).es_test) {
                  const estLower = String(rawIns.estado || "").toLowerCase();
                  const ins: SekCase = {
                    ...rawIns,
                    created_at: rawIns.created_at || rawIns.last_message_at || new Date().toISOString(),
                    unread_count: rawIns.unread_count ?? (estLower === "cerrado" || estLower === "resuelto" ? 0 : 1),
                  };
                  if (ins.id) {
                    nextAll = [ins, ...nextAll.filter(c => String(c.id) !== String(ins.id))];
                  }
                  if (insId && (!ins.id || !ins.canal || !ins.estado)) {
                    missingFetchIds.add(insId);
                  }
                } else if (insId && !rawIns) {
                  missingFetchIds.add(insId);
                }
              } else if (ev.eventType === "UPDATE") {
                const upd = (ev.new || {}) as SekCase;
                const targetCid = String(ev.caseId || upd.id || "");
                if (targetCid) invalidateCaseHistoryCache(targetCid);
                if (targetCid && upd.canal !== "simulator" && !(upd as any).es_test) {
                  if (ev.action === "refresh_history") {
                    // refresh_history llega sin campos escalares nuevos; recargar metadata de ese caso
                    missingFetchIds.add(targetCid);
                  }
                  const idx = nextAll.findIndex(c => String(c.id) === targetCid);
                  const deltaPatch: Record<string, any> = {};
                  if (ev.action === "deltaEntry" && ev.delta?.entry) {
                    const entry = ev.delta.entry;
                    if (!upd.last_message_at) deltaPatch.last_message_at = entry.time || new Date().toISOString();
                    if (!upd.last_message_preview && entry.content) deltaPatch.last_message_preview = String(entry.content).slice(0, 200);
                    if (idx !== -1 && ev.delta.col === "histcliente" && (!entry.role || entry.role === "user") && upd.unread_count === undefined) {
                      deltaPatch.unread_count = (Number(nextAll[idx].unread_count) || 0) + 1;
                    }
                  }
                  if (idx !== -1) {
                    const existingUpdatedAt = nextAll[idx].updated_at;
                    const safeUpd: Record<string, any> = { ...upd };
                    if (existingUpdatedAt && toEpochMs(upd.updated_at) <= toEpochMs(existingUpdatedAt)) {
                      safeUpd.updated_at = existingUpdatedAt;
                    }
                    nextAll[idx] = { ...nextAll[idx], ...safeUpd, ...deltaPatch };
                  } else if (upd.id && upd.canal && upd.estado) {
                    nextAll = [{ ...upd, ...deltaPatch } as SekCase, ...nextAll];
                  } else {
                    missingFetchIds.add(targetCid);
                  }
                }
              } else if (ev.eventType === "DELETE" || ev.action === "delete_bulk") {
                const delIds = new Set<string>([
                  ...(Array.isArray(ev.caseIds) ? ev.caseIds.map(String) : []),
                  ...(ev.caseId ? [String(ev.caseId)] : []),
                  ...((ev.old as any)?.id ? [String((ev.old as any).id)] : []),
                ]);
                if (delIds.size > 0) {
                  nextAll = nextAll.filter(c => !delIds.has(String(c.id)));
                }
              }
            }

            // Ordenar por última actividad
            nextAll.sort((a, b) => {
              const tA = new Date(a.last_message_at || a.updated_at || a.created_at).getTime();
              const tB = new Date(b.last_message_at || b.updated_at || b.created_at).getTime();
              return tB - tA;
            });

            allCasesRef.current = nextAll;
            setAllCases(nextAll);

            const notifyEscaladoIfNew = (caseObj: SekCase, wasEscalated: boolean) => {
              const nuevoEstado = String(caseObj?.estado || "").toLowerCase();
              if (nuevoEstado !== "escalado" || wasEscalated || !caseObj?.id) return;
              const escKey = `escalado-${caseObj.id}`;
              const now = Date.now();
              const lastAlert = alertedCasesRef.current.get(escKey) || 0;
              if (now - lastAlert > 15000) {
                alertedCasesRef.current.set(escKey, now);
                const ci3 = clienteInfo(caseObj.cliente);
                const name3 = ci3.nombre || ci3.telefono || asText(caseObj.title) || "Cliente";
                const equipo3 = (caseObj.cliente as any)?.equipo || "";

                playEscaladoAlert();
                toast.warning(`Nueva conversación: ${name3}`, {
                  id: `toast-escalado-${caseObj.id}`,
                  description: equipo3 ? `Equipo: ${equipo3} · Requiere atención` : "Requiere atención de un agente",
                  duration: 30000,
                  action: { label: "Atender", onClick: () => selectCase(String(caseObj.id)) }
                });
              }
            };

            const notifySmartInsertIfNew = (caseObj: SekCase) => {
              const insEstado = String(caseObj?.estado || "").toLowerCase();
              if (insEstado !== "ia_atendiendo" || !caseObj?.id) return;
              const insertKey = `insert-${caseObj.id}`;
              const now = Date.now();
              const lastAlert = alertedCasesRef.current.get(insertKey) || 0;
              if (now - lastAlert > 10000) {
                alertedCasesRef.current.set(insertKey, now);
                const ci = clienteInfo(caseObj.cliente);
                const name = ci.nombre || ci.telefono || asText(caseObj.title) || "Cliente";
                playNotif();
                toast.info(`🤖 Nuevo caso en Smart Inbox: ${name}`, {
                  id: `toast-insert-${caseObj.id}`,
                  description: "La IA está recopilando la información del cliente.",
                  duration: 10000,
                  action: { label: "Ver", onClick: () => router.push("/smart-inbox") }
                });
              }
            };

            // Si es Mi Gestión y aún no tenemos agentEmail, no filtrar todavía
            if (containerType !== "mi-gestion" || agentEmail) {
              let filteredNewCases = filterCasesByContainer(nextAll, containerType, agentEmail, agentName, isUserAdminRef.current, adminFilterModeRef.current);

              // Preservar caso seleccionado si está abierto
              const curSel = selectedIdRef.current;
              if (curSel) {
                const isMyCasesTab =
                  containerType === "mi-gestion" &&
                  (!isUserAdminRef.current || adminFilterModeRef.current === "mine");
                const findMatch = (list: SekCase[]) =>
                  list.find(c => String(c.id) === curSel) ||
                  list.find(c => c._group?.caseIds?.some(cid => String(cid) === curSel)) ||
                  (curSel.startsWith("tel:") ? list.find(c => {
                    const tel = curSel.substring(4);
                    return c.customer_phone?.includes(tel) || (c.cliente as any)?.telefono?.includes(tel);
                  }) : null) ||
                  null;
                const currentSelected = findMatch(filteredNewCases) || findMatch(nextAll);
                const takenByOther =
                  (containerType === "soporte-avanzado" || isMyCasesTab) &&
                  Boolean(currentSelected?.assigned_to) &&
                  currentSelected!.assigned_to!.toLowerCase() !== (agentEmail || "").toLowerCase();
                if (currentSelected && !takenByOther && !filteredNewCases.some(c => String(c.id) === String(currentSelected.id))) {
                  filteredNewCases = [currentSelected, ...filteredNewCases];
                }
              }

              casesRef.current = filteredNewCases;
              setCases(filteredNewCases);
              const newMerged = mergeGroups(filteredNewCases);

              /* Detectar mensajes nuevos comparando los GRUPOS de cliente (filtrados) */
              if (batch.some(ev => ev.eventType !== "DELETE")) {
                const currentSelId = selectedIdRef.current;
                const changed = newMerged.find(ng => {
                  if (String(ng.id) === currentSelId) return false;
                  const prev = prevMergedRef.current.find(p => String(p.id) === String(ng.id));
                  const prevUnread = prev?.unread_count || 0;
                  const newUnread = ng.unread_count || 0;
                  if (newUnread <= prevUnread) return false;
                  return ng.last_message_at !== prev?.last_message_at;
                });

                if (changed) {
                  const msgTime = changed.last_message_at ? new Date(changed.last_message_at).getTime() : 0;
                  const isRecent = (Date.now() - msgTime) < 5 * 60 * 1000;
                  const alertKey = `msg-${changed.id}-${changed.last_message_at}`;
                  const now = Date.now();
                  const lastAlert = alertedCasesRef.current.get(alertKey) || 0;

                  if (isRecent && (now - lastAlert > 5000)) {
                    alertedCasesRef.current.set(alertKey, now);
                    playNotif();
                    const ci = clienteInfo(changed.cliente);
                    const name = ci.nombre || ci.telefono || asText(changed.title) || "Cliente";
                    const estadoC = String(changed.estado || "").toLowerCase();
                    const esIa = estadoC === "ia_atendiendo";
                    toast.info(esIa ? `🤖 Nuevo caso en Smart Inbox: ${name}` : `💬 Nuevo mensaje de ${name}`, {
                      id: `toast-msg-${changed.id}`,
                      description: asText(changed.last_message_preview).slice(0, 80),
                      duration: 10000,
                      action: { label: "Ver", onClick: () => {
                        if (esIa) router.push("/smart-inbox");
                        selectCase(String(changed.id));
                      }}
                    });
                    setUnreadTotal(p => p + 1);
                  }
                }
              }

              /* 🔔 Nuevo caso / caso escalado / N2 */
              for (const ev of batch) {
                if (ev.eventType === "INSERT" && ev.new) {
                  notifySmartInsertIfNew(ev.new as SekCase);
                }

                if (ev.eventType === "UPDATE" || ev.eventType === "INSERT") {
                  const updCase = (ev.new || {}) as SekCase;
                  const targetCid = String(updCase?.id || ev.caseId || "");
                  const mergedUpd = targetCid ? (nextAll.find(c => String(c.id) === targetCid) || updCase) : updCase;
                  const prevInList = prevCasesRef.current.find(c => String(c.id) === targetCid) || prevSnapshot.find(c => String(c.id) === targetCid);
                  const prevEstadoInList = String(prevInList?.estado || ev.old?.estado || "").toLowerCase();
                  const wasAlreadyEscalated = prevEstadoInList === "escalado";
                  notifyEscaladoIfNew(mergedUpd, wasAlreadyEscalated);
                }

                /* 🔔 Alerta especial para Soporte Avanzado: nuevo caso con etiqueta n2 */
                if (containerType === "soporte-avanzado" && (ev.eventType === "UPDATE" || ev.eventType === "INSERT")) {
                  const newCase = ev.new as SekCase;
                  const oldCase = (ev.old as SekCase) || prevCasesRef.current.find(c => String(c.id) === String(newCase?.id));
                  const newTags = Array.isArray(newCase?.tags) ? newCase.tags : [];
                  const oldTags = Array.isArray(oldCase?.tags) ? oldCase.tags : [];
                  const hasN2Now = newTags.some((t: string) => t.toLowerCase() === "n2" || t.toLowerCase() === "soporte-n2");
                  const hadN2Before = oldTags.some((t: string) => t.toLowerCase() === "n2" || t.toLowerCase() === "soporte-n2");

                  if (hasN2Now && !hadN2Before && newCase?.id) {
                    const n2Key = `n2-${newCase.id}`;
                    const now = Date.now();
                    const lastAlert = alertedCasesRef.current.get(n2Key) || 0;
                    if (now - lastAlert > 10000) {
                      alertedCasesRef.current.set(n2Key, now);
                      playN2Alert();
                      const ci2 = clienteInfo(newCase.cliente);
                      const name2 = ci2.nombre || ci2.telefono || asText(newCase.title) || "Cliente";

                      toast.success("🔧 Nueva solicitud de soporte avanzado", {
                        id: `toast-n2-${newCase.id}`,
                        description: `${name2} ha sido etiquetado como N2`,
                        duration: 8000,
                        action: {
                          label: "Ver caso",
                          onClick: () => selectCase(String(newCase.id))
                        }
                      });
                    }
                  }
                }
              }

              prevCasesRef.current = filteredNewCases;
              prevMergedRef.current = newMerged;
            }

            if (missingFetchIds.size > 0 && isMounted) {
              supabase
                .from("sek_cases")
                .select(CASE_LIST_FIELDS)
                .in("id", Array.from(missingFetchIds))
                .then(({ data: fetchedList }) => {
                  if (!Array.isArray(fetchedList) || fetchedList.length === 0 || !isMounted) return;
                  const valid = fetchedList.filter(
                    (f: any) => f && f.canal !== "simulator" && !f.es_test
                  ) as unknown as SekCase[];
                  if (valid.length === 0) return;

                  const currentSnapshot = allCasesRef.current;
                  const fetchedById = new Map(valid.map(f => [String(f.id), f]));
                  const mergedAll = [
                    ...valid,
                    ...currentSnapshot.filter(c => !fetchedById.has(String(c.id))),
                  ];
                  mergedAll.sort((a, b) => {
                    const tA = new Date(a.last_message_at || a.updated_at || a.created_at).getTime();
                    const tB = new Date(b.last_message_at || b.updated_at || b.created_at).getTime();
                    return tB - tA;
                  });
                  const fetchedMax = getMaxUpdatedAt(valid);
                  if (fetchedMax && toEpochMs(fetchedMax) > toEpochMs(lastKnownMaxUpdatedAtRef.current)) {
                    lastKnownMaxUpdatedAtRef.current = fetchedMax;
                  }

                  allCasesRef.current = mergedAll;
                  setAllCases(mergedAll);

                  if (containerType !== "mi-gestion" || agentEmail) {
                    let filtered = filterCasesByContainer(mergedAll, containerType, agentEmail, agentName, isUserAdminRef.current, adminFilterModeRef.current);
                    const curSelNow = selectedIdRef.current;
                    if (curSelNow) {
                      const keptSel =
                        mergedAll.find(c => String(c.id) === curSelNow) ||
                        mergedAll.find(c => c._group?.caseIds?.some(cid => String(cid) === curSelNow)) ||
                        casesRef.current.find(c => String(c.id) === curSelNow) ||
                        null;
                      if (keptSel && !filtered.some(c => String(c.id) === String(keptSel.id))) {
                        filtered = [keptSel, ...filtered];
                      }
                    }
                    casesRef.current = filtered;
                    setCases(filtered);
                    prevCasesRef.current = filtered;
                    prevMergedRef.current = mergeGroups(filtered);
                  }

                  // Si alguno de estos casos completos recién cargados pasó a escalado o ia_atendiendo, alertar una única vez
                  for (const f of valid) {
                    const prevRow = prevSnapshot.find(p => String(p.id) === String(f.id));
                    const prevEst = String(prevRow?.estado || "").toLowerCase();
                    if (String(f.estado || "").toLowerCase() === "escalado" && prevEst !== "escalado") {
                      notifyEscaladoIfNew(f, false);
                    }
                    if (!prevRow && String(f.estado || "").toLowerCase() === "ia_atendiendo") {
                      notifySmartInsertIfNew(f);
                    }
                  }
                });
            }
          }, 120);
      },
      (status) => {
        if (!isMounted) return;
        if (status === "SUBSCRIBED") {
          realtimeHealthy = true;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          realtimeHealthy = false;
          doRefetch(false);
        }
      }
    );

    /* Refetch silencioso: reutilizado por polling y por focus/visibility */
    let lastRefetch = 0;
    let lastFullOrDeltaSyncAt = Date.now();
    const doRefetch = async (force = false) => {
      // 1. Si la pestaña está oculta en segundo plano y no es forzado, no ejecutar (0 bytes en segundo plano)
      if (typeof document !== "undefined" && document.visibilityState === "hidden" && !force) return;

      if (!force && Date.now() - lastRefetch < 1200) return;
      lastRefetch = Date.now();
      try {
        if (containerType === "mi-gestion" && !agentEmail) return;

        const curIsAdmin = isUserAdminRef.current;
        const curFilterMode = adminFilterModeRef.current;
        const fetchEmail = containerType === "mi-gestion" ? (agentEmail || undefined) : undefined;
        let newCases: SekCase[] | null = null;
        let serverMaxUpdatedAt = "";
        const dirtySelectedIds: string[] = [];
        const newlyMessagedIds: string[] = [];
        const matchesSelected = (c: any, curSel: string | null): boolean => {
          if (!curSel) return false;
          if (String(c.id) === curSel) return true;
          if (c._group?.caseIds?.some((cid: any) => String(cid) === curSel)) return true;
          if (curSel.startsWith("tel:")) {
            const selDigits = curSel.substring(4).replace(/[^0-9]/g, "");
            const rowDigits = String(c.customer_phone || (c.cliente as any)?.telefono || "").replace(/[^0-9]/g, "");
            if (selDigits.length >= 8 && rowDigits.length >= 8) {
              return rowDigits === selDigits || rowDigits.endsWith(selDigits.slice(-8)) || selDigits.endsWith(rowDigits.slice(-8));
            }
          }
          return false;
        };

        try {
          const params = new URLSearchParams({
            mode: "list",
            isAdmin: curIsAdmin ? "1" : "0",
            force: force || allCasesRef.current.length === 0 ? "1" : "0",
          });
          if (fetchEmail) params.set("agent", fetchEmail);
          if (!force && lastKnownMaxUpdatedAtRef.current) {
            params.set("since", lastKnownMaxUpdatedAtRef.current);
          }

          const syncRes = await fetch(`/api/cases/live-sync?${params.toString()}`, {
            cache: "no-store",
          });
          if (syncRes.ok) {
            const syncData = await syncRes.json().catch(() => null);
            if (syncData?.ok) {
              if (syncData.maxUpdatedAt) serverMaxUpdatedAt = String(syncData.maxUpdatedAt);
              if (!syncData.changed) {
                if (serverMaxUpdatedAt && toEpochMs(serverMaxUpdatedAt) > toEpochMs(lastKnownMaxUpdatedAtRef.current)) {
                  lastKnownMaxUpdatedAtRef.current = serverMaxUpdatedAt;
                }
                return;
              }
              const rows = Array.isArray(syncData.cases) ? (syncData.cases as SekCase[]) : [];
              lastFullOrDeltaSyncAt = Date.now();
              if (syncData.isFull) {
                newCases = rows;
              } else {
                const curSelNow = selectedIdRef.current;
                const byId = new Map<string, SekCase>();
                for (const c of allCasesRef.current) byId.set(String(c.id), c);
                for (const d of rows) {
                  const prev = byId.get(String(d.id));
                  const hasNewerMsg =
                    !prev ||
                    toEpochMs(d.last_message_at) > toEpochMs(prev.last_message_at) ||
                    Boolean(d.last_message_preview && d.last_message_preview !== prev.last_message_preview && toEpochMs(d.updated_at) > toEpochMs(prev.updated_at));
                  const hasUpdated =
                    !prev ||
                    hasNewerMsg ||
                    toEpochMs(d.updated_at) > toEpochMs(prev.updated_at) ||
                    d.estado !== prev.estado ||
                    d.assigned_to !== prev.assigned_to ||
                    d.title !== prev.title ||
                    (d as any).marca !== (prev as any).marca ||
                    (d as any).modelo !== (prev as any).modelo;
                  if (hasUpdated) {
                    invalidateCaseHistoryCache(String(d.id));
                  }
                  const isSelectedRow = matchesSelected(d, curSelNow) || (prev ? matchesSelected(prev, curSelNow) : false);
                  if (isSelectedRow && hasUpdated) {
                    dirtySelectedIds.push(String(d.id));
                  }
                  const estLower = String(d.estado || "").toLowerCase();
                  const isClosed = estLower === "cerrado" || estLower === "resuelto";
                  let mergedRow: SekCase = d;
                  if (isSelectedRow) {
                    mergedRow = { ...d, unread_count: 0 };
                  } else if (hasNewerMsg && !isClosed) {
                    const nextUnread = Math.max(Number(d.unread_count) || 0, (Number(prev?.unread_count) || 0) + 1);
                    mergedRow = { ...d, unread_count: nextUnread };
                    newlyMessagedIds.push(String(d.id));
                  } else if (prev && (Number(prev.unread_count) || 0) > 0 && (Number(d.unread_count) || 0) === 0 && toEpochMs(d.updated_at) === toEpochMs(prev.updated_at)) {
                    mergedRow = { ...d, unread_count: prev.unread_count };
                  }
                  byId.set(String(d.id), mergedRow);
                }
                newCases = Array.from(byId.values()).sort((a, b) => {
                  const ta = String(a.last_message_at || a.created_at || "");
                  const tb = String(b.last_message_at || b.created_at || "");
                  return tb.localeCompare(ta);
                });
              }
            }
          }
        } catch {}

        // Respaldo directo si live-sync no respondió
        if (!newCases) {
          lastFullOrDeltaSyncAt = Date.now();
          newCases = await fetchCasesMeta(supabase, 150, fetchEmail, curIsAdmin);
        }

        // Actualizar el timestamp más reciente conocido usando comparación numérica desde Postgres
        const newMax = getMaxUpdatedAt(newCases);
        const bestMax =
          toEpochMs(serverMaxUpdatedAt) > toEpochMs(newMax)
            ? serverMaxUpdatedAt
            : newMax;
        if (bestMax && toEpochMs(bestMax) > toEpochMs(lastKnownMaxUpdatedAtRef.current)) {
          lastKnownMaxUpdatedAtRef.current = bestMax;
        }
        allCasesRef.current = newCases;
        setAllCases(newCases);
        const filteredNewCases = filterCasesByContainer(newCases, containerType, agentEmail, agentName, curIsAdmin, curFilterMode);
        const curSel = selectedIdRef.current;
        const isMyCasesTab = containerType === "mi-gestion" && (!curIsAdmin || curFilterMode === "mine");
        const findRefetchMatch = (list: SekCase[]) =>
          list.find(c => String(c.id) === curSel) ||
          list.find(c => c._group?.caseIds?.some(cid => String(cid) === curSel)) ||
          (curSel && curSel.startsWith("tel:") ? list.find(c => {
            const tel = curSel.substring(4);
            return c.customer_phone?.includes(tel) || (c.cliente as any)?.telefono?.includes(tel);
          }) : null) ||
          null;
        const currentSelected = curSel ? (
          findRefetchMatch(filteredNewCases) ||
          findRefetchMatch(newCases) ||
          casesRef.current.find(c => String(c.id) === curSel) ||
          null
        ) : null;
        const takenByOther =
          (containerType === "soporte-avanzado" || isMyCasesTab) &&
          Boolean(currentSelected?.assigned_to) &&
          currentSelected!.assigned_to!.toLowerCase() !== (agentEmail || "").toLowerCase();
        if (currentSelected && !takenByOther && !filteredNewCases.some(c => String(c.id) === String(currentSelected.id))) {
          filteredNewCases.unshift(currentSelected);
        }
        casesRef.current = filteredNewCases;
        setCases(filteredNewCases);
        prevCasesRef.current = filteredNewCases;
        prevMergedRef.current = mergeGroups(filteredNewCases);

        if (dirtySelectedIds.length > 0 && typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("sek-case-poll-dirty", { detail: { caseIds: dirtySelectedIds } }));
        }
        if (newlyMessagedIds.length > 0) {
          const newSet = new Set(newlyMessagedIds);
          const candidate = filteredNewCases.find(c => newSet.has(String(c.id)) && !matchesSelected(c, curSel));
          if (candidate) {
            const msgTime = candidate.last_message_at ? new Date(candidate.last_message_at).getTime() : 0;
            const isRecent = (Date.now() - msgTime) < 5 * 60 * 1000;
            const alertKey = `msg-${candidate.id}-${candidate.last_message_at}`;
            const now = Date.now();
            const lastAlert = alertedCasesRef.current.get(alertKey) || 0;
            if (isRecent && (now - lastAlert > 5000)) {
              alertedCasesRef.current.set(alertKey, now);
              playNotif();
              const ci = clienteInfo(candidate.cliente);
              const name = ci.nombre || ci.telefono || asText(candidate.title) || "Cliente";
              const estadoC = String(candidate.estado || "").toLowerCase();
              const esIa = estadoC === "ia_atendiendo";
              toast.info(esIa ? `🤖 Nuevo caso en Smart Inbox: ${name}` : `💬 Nuevo mensaje de ${name}`, {
                id: `toast-msg-${candidate.id}`,
                description: asText(candidate.last_message_preview).slice(0, 80),
                duration: 10000,
                action: {
                  label: "Ver",
                  onClick: () => {
                    if (esIa) router.push("/smart-inbox");
                    selectCase(String(candidate.id));
                  },
                },
              });
              setUnreadTotal(p => p + 1);
            }
          }
        }
      } catch (e) {
        console.error("[inbox] refetch error:", e);
      }
    };

    /* Verificación ultraliviana de IDs en Soporte Avanzado vía caché compartida del servidor (evita golpear PostgREST directo) */
    let lastSoporteSyncAt = Date.now();
    const syncSoporteAvanzadoIds = async () => {
      if (containerType !== "soporte-avanzado" || !isMounted) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      lastSoporteSyncAt = Date.now();
      try {
        const res = await fetch("/api/cases/live-sync?mode=escalated-ids", { cache: "no-store" });
        if (!res.ok || !isMounted) return;
        const body = await res.json().catch(() => null);
        if (!body?.ok || !Array.isArray(body.ids) || !isMounted) return;
        const liveSet = new Set<string>(body.ids.map((id: any) => String(id)));
        const curIds = casesRef.current
          .filter(c => String(c.estado || "").toLowerCase() === "escalado" && !c.assigned_to)
          .map(c => String(c.id));
        const hasRemoved = curIds.some(id => !liveSet.has(id));
        const missingIds = Array.from(liveSet).filter(id => !allCasesRef.current.some(c => String(c.id) === id));
        if (!hasRemoved && missingIds.length === 0) return;

        let nextAll = allCasesRef.current.filter(c => {
          const isOldEscalated = String(c.estado || "").toLowerCase() === "escalado" && !c.assigned_to;
          return !isOldEscalated || liveSet.has(String(c.id));
        });

        if (missingIds.length > 0) {
          const { data: newRows } = await supabase
            .from("sek_cases")
            .select(CASE_LIST_FIELDS)
            .in("id", missingIds.slice(0, 50));
          if (Array.isArray(newRows) && newRows.length > 0) {
            const byId = new Map<string, SekCase>();
            for (const c of nextAll) byId.set(String(c.id), c);
            for (const r of newRows as unknown as SekCase[]) byId.set(String(r.id), r);
            nextAll = Array.from(byId.values()).sort((a, b) => {
              const ta = String(a.last_message_at || a.created_at || "");
              const tb = String(b.last_message_at || b.created_at || "");
              return tb.localeCompare(ta);
            });
          }
        }

        if (!isMounted) return;
        allCasesRef.current = nextAll;
        setAllCases(nextAll);
        let filtered = filterCasesByContainer(nextAll, containerType, agentEmail, agentName, isUserAdminRef.current, adminFilterModeRef.current);
        const curSel = selectedIdRef.current;
        if (curSel) {
          const prevSel = casesRef.current.find(c =>
            String(c.id) === curSel ||
            c._group?.caseIds?.some(cid => String(cid) === curSel) ||
            (curSel.startsWith("tel:") && (c.customer_phone?.includes(curSel.substring(4)) || (c.cliente as any)?.telefono?.includes(curSel.substring(4))))
          );
          if (
            prevSel &&
            prevSel.assigned_to &&
            prevSel.assigned_to.toLowerCase() === (agentEmail || "").toLowerCase() &&
            !filtered.some(c => String(c.id) === String(prevSel.id))
          ) {
            filtered = [prevSel, ...filtered];
          }
        }
        casesRef.current = filtered;
        setCases(filtered);
        prevCasesRef.current = filtered;
        prevMergedRef.current = mergeGroups(filtered);
      } catch {}
    };

    const soporteTimer = containerType === "soporte-avanzado"
      ? setInterval(() => {
          if (!isTabVisible()) return;
          const minGap = realtimeHealthy ? 90000 : 25000;
          if (Date.now() - lastSoporteSyncAt < minGap) return;
          syncSoporteAvanzadoIds();
        }, 15000)
      : null;

    /* Polling adaptativo de respaldo: cada 120s si Realtime está activo, cada 15s si falla */
    const poll = setInterval(() => {
      if (!isTabVisible()) return;
      const minGap = realtimeHealthy ? 120000 : 15000;
      if (Date.now() - lastRefetch < minGap) return;
      doRefetch(false);
    }, 10000);

    /* Refetch rápido al volver de segundo plano o reconectar (especialmente al desbloquear el móvil) */
    const handleFocus = () => {
      if (containerType === "soporte-avanzado" && Date.now() - lastSoporteSyncAt >= 15000) {
        syncSoporteAvanzadoIds();
      }
      if (Date.now() - lastRefetch >= 4000) {
        doRefetch(false);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        if (containerType === "soporte-avanzado" && Date.now() - lastSoporteSyncAt >= 15000) {
          syncSoporteAvanzadoIds();
        }
        if (Date.now() - lastRefetch >= 4000) {
          doRefetch(false);
        }
      }
    };
    const handleRealtimeReconnected = () => {
      if (containerType === "soporte-avanzado") syncSoporteAvanzadoIds();
      doRefetch(false);
    };
    window.addEventListener("cases_realtime_reconnected", handleRealtimeReconnected);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("pageshow", handleFocus);
    window.addEventListener("online", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);

    const handleCaseUpdated = (e: any) => {
      const detail = e.detail;
      if (!detail?.id) return;
      const targetIdStr = String(detail.id);
      const nowIso = new Date().toISOString();
      const targetGroup =
        detail.applyToGroup
          ? (allCasesRef.current.find(
              c => String(c.id) === targetIdStr || c._group?.caseIds?.some((cid: any) => String(cid) === targetIdStr)
            )?._group?.caseIds?.map(String) || [])
          : [];
      const groupIdSet = new Set<string>([targetIdStr, ...targetGroup]);
      const updateFn = (c: any) => {
        const matches =
          groupIdSet.has(String(c.id)) ||
          Boolean(c._group?.caseIds?.some((cid: any) => groupIdSet.has(String(cid))));
        if (!matches) return c;
        const currentCliente = (c.cliente && typeof c.cliente === "object") ? c.cliente : {};
        const nextGroup =
          detail.applyToGroup && c._group
            ? {
                ...c._group,
                targetEstado: detail.estado !== undefined ? detail.estado : c._group.targetEstado,
                ...(detail.estado && ["cerrado", "resuelto", "calificacion_pendiente"].includes(String(detail.estado).toLowerCase())
                  ? { openCaseIds: [c._group.targetCaseId || c.id] }
                  : {}),
              }
            : c._group;
        return {
          ...c,
          ...(detail.cliente !== undefined ? { cliente: { ...currentCliente, ...detail.cliente } } : {}),
          marca: detail.marca !== undefined ? detail.marca : c.marca,
          modelo: detail.modelo !== undefined ? detail.modelo : c.modelo,
          problema: detail.problema !== undefined ? detail.problema : c.problema,
          title: detail.title !== undefined ? detail.title : c.title,
          customer_phone: detail.customer_phone !== undefined ? detail.customer_phone : c.customer_phone,
          cat: detail.cat !== undefined ? detail.cat : c.cat,
          prioridad: detail.prioridad !== undefined ? detail.prioridad : c.prioridad,
          estado: detail.estado !== undefined ? detail.estado : c.estado,
          closed_at: detail.closed_at !== undefined ? detail.closed_at : c.closed_at,
          last_message_at: detail.last_message_at !== undefined ? detail.last_message_at : c.last_message_at,
          last_message_preview: detail.last_message_preview !== undefined ? detail.last_message_preview : c.last_message_preview,
          assigned_to: detail.assigned_to !== undefined ? detail.assigned_to : c.assigned_to,
          tags: detail.tags !== undefined ? detail.tags : c.tags,
          updated_at: detail.updated_at !== undefined ? detail.updated_at : nowIso,
          _group: nextGroup,
        };
      };
      const nextCases = casesRef.current.map(updateFn);
      casesRef.current = nextCases;
      setCases(nextCases);
      const nextAll = allCasesRef.current.map(updateFn);
      allCasesRef.current = nextAll;
      setAllCases(nextAll);
    };
    window.addEventListener("sek-case-updated", handleCaseUpdated);

    const handleDirectOpenCase = (e: any) => {
      const cid = e.detail?.caseId;
      if (cid) selectCase(String(cid));
    };
    window.addEventListener("sek-open-case", handleDirectOpenCase);

    return () => {
      isMounted = false;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (soporteTimer) clearInterval(soporteTimer);
      clearInterval(poll);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("pageshow", handleFocus);
      window.removeEventListener("online", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("cases_realtime_reconnected", handleRealtimeReconnected);
      window.removeEventListener("sek-case-updated", handleCaseUpdated);
      window.removeEventListener("sek-open-case", handleDirectOpenCase);
      try {
        unsubscribeCasesBus();
      } catch {}
    };
  }, [supabase, containerType, agentEmail, agentName, selectCase]);

  const matchCaseBySel = (list: SekCase[], sel: string | null): SekCase | null => {
    if (!sel) return null;
    const direct =
      list.find(c => String(c.id) === sel) ||
      list.find(c => c._group?.caseIds?.some(cid => String(cid) === sel));
    if (direct) return direct;
    if (sel.startsWith("tel:")) {
      const tel = sel.substring(4).replace(/[^0-9]/g, "");
      if (tel.length >= 8) {
        return (
          list.find(c => {
            const cp = String(c.customer_phone || (c.cliente as any)?.telefono || "").replace(/[^0-9]/g, "");
            return cp === tel || cp.endsWith(tel.slice(-8)) || tel.endsWith(cp.slice(-8));
          }) || null
        );
      }
    }
    return null;
  };

  const selected =
    mergedCases.find(c => String(c.id) === selectedId)
    || mergedCases.find(c => c._group?.caseIds.some(cid => String(cid) === selectedId))
    || escaladosPendientes.find(c => String(c.id) === selectedId)
    || escaladosPendientes.find(c => c._group?.caseIds.some(cid => String(cid) === selectedId))
    // Fallback: buscar en la lista cruda `cases` o `allCases` (incluyendo claves `tel:`) para que ChatView nunca se desmonte en medio de Tomar Caso
    || matchCaseBySel(cases, selectedId)
    || matchCaseBySel(allCases, selectedId);

  // Sincronizar en vivo con MobileBottomNav si hay chat abierto o no (incluye volver atrás o cambiar de vista)
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const isOpen = Boolean(selected);
    if (!isOpen) {
      (window as any).__CURRENT_OPEN_CASE_ID__ = null;
    } else {
      (window as any).__CURRENT_OPEN_CASE_ID__ = String(selected!.id);
    }
    window.dispatchEvent(
      new CustomEvent("sek-open-case-change", {
        detail: { open: isOpen, caseId: isOpen ? String(selected!.id) : null },
      })
    );
  }, [selected]);

  React.useEffect(() => {
    return () => {
      if (typeof window !== "undefined") {
        (window as any).__CURRENT_OPEN_CASE_ID__ = null;
        window.dispatchEvent(new CustomEvent("sek-open-case-change", { detail: { open: false, caseId: null } }));
      }
    };
  }, []);

  /* Título dinámico de la pestaña:
     Cuando hay un chat abierto, ChatView se encarga activamente de mantener el nombre del perfil del contacto.
     Al volver a la lista o no tener ningún chat abierto, regresa al título general ("Chat Sekunet - Atención al cliente"). */
  React.useEffect(() => {
    if (selected) return; // ChatView se encarga del título mientras el chat esté abierto
    const base = BASE_TITLE;
    document.title = unreadTotal > 0 ? `(${unreadTotal}) ${base}` : base;
  }, [unreadTotal, selected]);

  const [listWidth, setListWidth] = React.useState<number>(340);
  const [mounted, setMounted] = React.useState(false);
  const [loading30Days, setLoading30Days] = React.useState(false);
  const [hasLoaded30Days, setHasLoaded30Days] = React.useState(false);

  const handleLoad30Days = React.useCallback(async () => {
    if (loading30Days || hasLoaded30Days) return;
    setLoading30Days(true);
    try {
      const sinceIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await supabase
        .from("sek_cases")
        .select(CASE_LIST_FIELDS)
        .neq("canal", "simulator")
        .neq("es_test", true)
        .in("estado", ["cerrado", "resuelto"])
        .gte("created_at", sinceIso)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(800);
      if (error) throw error;

      const byId = new Map<string, SekCase>();
      for (const c of allCasesRef.current) byId.set(String(c.id), c);
      for (const r of (data || []) as unknown as SekCase[]) byId.set(String(r.id), r);
      const merged = Array.from(byId.values()).sort((a, b) => {
        const ta = String(a.last_message_at || a.created_at || "");
        const tb = String(b.last_message_at || b.created_at || "");
        return tb.localeCompare(ta);
      });

      allCasesRef.current = merged;
      setAllCases(merged);
      const filtered = filterCasesByContainer(merged, containerType, agentEmail, agentName, isUserAdmin, adminFilterMode);
      casesRef.current = filtered;
      setCases(filtered);
      prevCasesRef.current = filtered;
      prevMergedRef.current = mergeGroups(filtered);
      setHasLoaded30Days(true);
      toast.success(`Historial de los últimos 30 días cargado (${data?.length || 0} casos)`);
    } catch (e: any) {
      toast.error("No se pudieron cargar los últimos 30 días");
    } finally {
      setLoading30Days(false);
    }
  }, [supabase, loading30Days, hasLoaded30Days, containerType, agentEmail, agentName, isUserAdmin, adminFilterMode]);
  React.useEffect(() => {
    const stored = Number(localStorage.getItem("inbox_list_width") || 340);
    setListWidth(stored);
    setMounted(true);
  }, []);
  const isDragging = React.useRef(false);
  const containerRef = React.useRef<HTMLDivElement>(null);

  const onDragStart = React.useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    isDragging.current = true;
    const onMove = (ev: MouseEvent) => {
      if (!isDragging.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const newW = Math.min(560, Math.max(240, ev.clientX - rect.left));
      setListWidth(newW);
    };
    const onUp = () => {
      isDragging.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setListWidth(w => { localStorage.setItem("inbox_list_width", String(w)); return w; });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, []);

  return (
    <div ref={containerRef} className="flex flex-1 min-h-0 overflow-hidden flex-col">
      {/* Banner de Modo Dios */}
      {godModeEmail && (
        <div className="shrink-0 bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 text-white px-4 py-2 flex items-center justify-between z-50 relative">
          <div className="flex items-center gap-2">
            <Crown className="h-4 w-4" />
            <span className="text-sm font-bold">
              MODO DIOS — Actuando como: <strong>{godModeName || godModeEmail}</strong>
            </span>
          </div>
          <button
            onClick={() => {
              localStorage.removeItem("god_mode_target_email");
              localStorage.removeItem("god_mode_target_name");
              localStorage.removeItem("god_mode_active");
              window.location.href = "/admin/equipo";
            }}
            className="text-xs bg-white/20 hover:bg-white/30 px-3 py-1 rounded-md transition-colors"
          >
            Salir
          </button>
        </div>
      )}

      <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Lista: visible en móvil solo cuando NO hay caso seleccionado */}
      <div
        className={`${selected ? "hidden md:flex" : "flex"} md:flex flex-col shrink-0 overflow-hidden w-full md:w-auto`}
        style={{ width: mounted && typeof window !== "undefined" && window.innerWidth >= 768 ? listWidth : undefined }}
      >
        <ConversationList
          cases={mergedCases}
          selectedId={selectedId}
          onSelect={selectCase}
          agentRole={agentRole || undefined}
          onDeleteSuccess={handleCaseDeleted}
          containerType={containerType}
          currentAgentEmail={agentEmail}
          adminFilterMode={adminFilterMode}
          onAdminFilterModeChange={setAdminFilterMode}
          teamAgents={teamAgents}
          agentsWithCases={agentsWithCases}
          myAssignedCount={myAssignedCount}
          allAssignedCount={allAssignedCount}
          canSupervise={canSupervise}
          canFilterByTech={canFilterByTech}
          inboxPerms={inboxPerms}
          onLoad30Days={containerType === "inbox" ? handleLoad30Days : undefined}
          loading30Days={loading30Days}
          hasLoaded30Days={hasLoaded30Days}
        />
      </div>
      {/* Divisor arrastrable — solo visible en md+ */}
      <div
        onMouseDown={onDragStart}
        className="hidden md:flex w-1 shrink-0 cursor-col-resize items-center justify-center group hover:bg-brand-500/30 transition-colors bg-border/50"
        title="Arrastrar para redimensionar"
      >
        <div className="h-8 w-0.5 rounded-full bg-border group-hover:bg-brand-400 transition-colors" />
      </div>
      {/* Panel de chat */}
      <div className={`min-h-0 min-w-0 ${selected ? "flex" : "hidden md:flex"} flex-1 flex-col bg-background`}>
        {selected ? (
          <ChatView
            key={getStableChatViewKey(selected)}
            sekCase={selected}
            onBack={() => {
              setSelectedId(null);
              if (typeof window !== "undefined") {
                (window as any).__CURRENT_OPEN_CASE_ID__ = null;
                window.dispatchEvent(new CustomEvent("sek-open-case-change", { detail: { open: false, caseId: null } }));
                try {
                  const url = new URL(window.location.href);
                  if (url.searchParams.has("c")) {
                    url.searchParams.delete("c");
                    window.history.replaceState(window.history.state, "", url.pathname + (url.search || ""));
                  }
                } catch {}
              }
            }}
            containerType={containerType}
            currentAgentEmail={agentEmail}
            inboxPerms={inboxPerms}
          />
        ) : (
          <div className="flex-1 grid place-items-center text-center p-8">
            <div className="max-w-sm">
              <div className="mx-auto h-16 w-16 rounded-full bg-brand-100 dark:bg-brand-900/40 grid place-items-center text-brand-700 dark:text-brand-300 mb-4">
                <InboxIcon className="h-8 w-8" />
              </div>
              <h2 className="text-xl font-semibold">Selecciona una conversación</h2>
              <p className="text-muted-foreground mt-2">Elige un caso de la lista para comenzar a responder.</p>
            </div>
          </div>
        )}
      </div>
      </div>{/* cierre del layout interno */}
    </div>
  );
}
