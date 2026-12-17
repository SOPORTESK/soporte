"use client";

import * as React from "react";
import { toast } from "sonner";
import {
  KeyRound,
  Plus,
  Trash2,
  Pencil,
  Eye,
  EyeOff,
  Save,
  X,
  ExternalLink,
  Cpu,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  ShieldAlert,
  ShieldQuestion,
  Sparkles,
  MessageSquare,
  Globe,
  Image as ImageIcon,
  Mic,
  Brain,
  BookOpen,
  Timer,
  FileSearch,
  Activity,
  Wrench,
} from "lucide-react";

interface Provider {
  id: string;
  nombre: string;
  base_url: string | null;
  activo: boolean;
  orden: number;
  docs_url: string | null;
  api_key_masked: string | null;
  has_key: boolean;
  key_status: "valid" | "invalid" | "no-key" | "unchecked";
  models_up: number;
  models_total: number;
}

interface Model {
  id: string;
  provider_id: string;
  modelo: string;
  proposito: string | null;
  activo: boolean;
  orden: number;
  roles: string[] | null;
  last_status: "up" | "down" | "no-key" | null;
  last_latency_ms: number | null;
  last_error: string | null;
}

interface RoleDef {
  id: string;
  nombre: string;
  descripcion: string | null;
}

interface ProviderProbeState {
  status: string;
  latencyMs?: number;
  error?: string;
  modelsAvailable?: number | null;
}

const ROLE_META: Record<string, { label: string; Icon: React.ComponentType<{ className?: string }> }> = {
  chat:           { label: "Chat Principal",       Icon: MessageSquare },
  tech_assistant: { label: "Asistente Técnico",    Icon: Wrench },
  meta_chat:      { label: "Chat Entrenamiento",   Icon: Brain },
  vision:         { label: "Visión y Archivos",    Icon: ImageIcon },
  transcribe:     { label: "Audio / Voz",          Icon: Mic },
  web_search:     { label: "Búsqueda Web",         Icon: Globe },
  learn:          { label: "Aprendizaje RAG",      Icon: BookOpen },
  auto_close:     { label: "Cierre Automático",    Icon: Timer },
  extract:        { label: "Extracción de Datos",  Icon: FileSearch },
  activity:       { label: "Análisis Actividad",   Icon: Activity },
};

const PROVIDER_STYLE: Record<string, { grad: string; dot: string; name: string }> = {
  google:                           { grad: "from-violet-500 to-indigo-600",  dot: "bg-violet-500",  name: "Google" },
  groq:                             { grad: "from-orange-500 to-red-600",     dot: "bg-orange-500",  name: "Groq" },
  openrouter:                       { grad: "from-sky-500 to-blue-600",       dot: "bg-sky-500",     name: "OpenRouter" },
  nvidia:                           { grad: "from-lime-500 to-emerald-600",   dot: "bg-lime-500",    name: "NVIDIA" },
  openai:                           { grad: "from-teal-500 to-cyan-600",      dot: "bg-teal-500",    name: "OpenAI" },
  serper:                           { grad: "from-emerald-500 to-teal-600",   dot: "bg-emerald-500", name: "Serper" },
  "67d3697263e070f885c00bb2aff07a0c": { grad: "from-amber-500 to-orange-600", dot: "bg-amber-500",   name: "Cloudflare" },
};
const fallbackStyle = { grad: "from-slate-600 to-slate-800", dot: "bg-slate-500", name: "API" };

const KEY_ST = {
  valid:     { Icon: ShieldCheck,    label: "Key válida",     chip: "bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400" },
  invalid:   { Icon: ShieldAlert,    label: "Key rechazada",  chip: "bg-rose-500/10 border-rose-500/25 text-rose-600 dark:text-rose-400" },
  "no-key":  { Icon: KeyRound,       label: "Sin configurar", chip: "bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400" },
  unchecked: { Icon: ShieldQuestion, label: "Sin validar",    chip: "bg-muted/60 border-border text-muted-foreground" },
} as const;

const PROVIDER_PRESETS: { id: string; nombre: string; base_url: string; docs_url: string }[] = [
  { id: "deepseek",   nombre: "DeepSeek",   base_url: "https://api.deepseek.com/v1",                                   docs_url: "https://platform.deepseek.com/api_keys" },
  { id: "cloudflare", nombre: "Cloudflare", base_url: "https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1", docs_url: "https://developers.cloudflare.com/workers-ai/get-started/rest-api/" },
  { id: "novita",     nombre: "Novita AI",  base_url: "https://api.novita.ai/v3/openai",                               docs_url: "https://novita.ai/dashboard" },
  { id: "together",   nombre: "Together",   base_url: "https://api.together.xyz/v1",                                   docs_url: "https://api.together.ai/" },
  { id: "fireworks",  nombre: "Fireworks",  base_url: "https://api.fireworks.ai/inference/v1",                         docs_url: "https://fireworks.ai/api-keys" },
  { id: "mistral",    nombre: "Mistral",    base_url: "https://api.mistral.ai/v1",                                     docs_url: "https://console.mistral.ai/api-keys" },
  { id: "cohere",     nombre: "Cohere",     base_url: "https://api.cohere.ai/v1",                                      docs_url: "https://dashboard.cohere.com/api-keys" },
  { id: "serper",     nombre: "Serper",     base_url: "https://google.serper.dev",                                     docs_url: "https://serper.dev/api-key" },
];

export function AiConfigPanel() {
  const [providers, setProviders] = React.useState<Provider[]>([]);
  const [models, setModels] = React.useState<Model[]>([]);
  const [roles, setRoles] = React.useState<RoleDef[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [autoAssigning, setAutoAssigning] = React.useState(false);
  const [testingKey, setTestingKey] = React.useState<string | null>(null);
  const [keyResult, setKeyResult] = React.useState<Record<string, ProviderProbeState>>({});
  const [tableError, setTableError] = React.useState<string | null>(null);

  const [editKey, setEditKey] = React.useState<string | null>(null);
  const [keyValue, setKeyValue] = React.useState("");
  const [showKey, setShowKey] = React.useState(false);
  const [savingKey, setSavingKey] = React.useState(false);

  const [showAddProvider, setShowAddProvider] = React.useState(false);
  const [newProvider, setNewProvider] = React.useState({ id: "", nombre: "", base_url: "", docs_url: "" });
  const [savingProvider, setSavingProvider] = React.useState(false);
  const [deletingProvider, setDeletingProvider] = React.useState<string | null>(null);
  const [accountId, setAccountId] = React.useState("");
  const [editBaseUrl, setEditBaseUrl] = React.useState<string | null>(null);
  const [baseUrlValue, setBaseUrlValue] = React.useState("");

  const providersWithKeyRef = React.useRef<string[]>([]);
  const initialProbeDoneRef = React.useRef(false);

  async function api(url: string, init: RequestInit) {
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  async function load() {
    setLoading(true);
    try {
      const data = await api("/api/admin/ai-config", { cache: "no-store" });
      if (data.error) {
        setTableError(data.error);
        return;
      }
      setTableError(null);
      setProviders(data.providers ?? []);
      setModels(data.models ?? []);
      setRoles(data.roles ?? []);
      providersWithKeyRef.current = (data.providers ?? [])
        .filter((p: Provider) => p.has_key)
        .map((p: Provider) => p.id);
    } catch (e: any) {
      setTableError(e.message);
    } finally {
      setLoading(false);
    }
  }

  React.useEffect(() => {
    load();
  }, []);

  // Probar llaves al cargar una sola vez para tener el conteo compacto de modelos disponibles
  React.useEffect(() => {
    if (loading || initialProbeDoneRef.current || providersWithKeyRef.current.length === 0) return;
    initialProbeDoneRef.current = true;
    Promise.all(
      providersWithKeyRef.current.map((id) =>
        api("/api/admin/ai-config/test-key", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider_id: id }),
        })
          .then((data) => {
            setKeyResult((prev) => ({ ...prev, [id]: data }));
          })
          .catch(() => {})
      )
    );
  }, [loading]);

  async function runAutoAssign(silentSuccess = false) {
    setAutoAssigning(true);
    try {
      const data = await api("/api/admin/ai-config/auto-assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (Array.isArray(data.providersSummary)) {
        const nextResults: Record<string, ProviderProbeState> = {};
        for (const ps of data.providersSummary) {
          nextResults[ps.id] = {
            status: ps.keyStatus,
            latencyMs: ps.latencyMs,
            modelsAvailable: ps.availableCount,
            error: ps.error,
          };
        }
        setKeyResult((prev) => ({ ...prev, ...nextResults }));
      }
      if (!silentSuccess) {
        toast.success(`Sincronizado: ${data.totalOperational ?? 0} modelos potentes activos en tus asistentes`);
      }
      await load();
    } catch (e: any) {
      toast.error(e.message || "Error al auto-asignar modelos");
    } finally {
      setAutoAssigning(false);
    }
  }

  async function testKey(id: string) {
    setTestingKey(id);
    try {
      const data = await api("/api/admin/ai-config/test-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider_id: id }),
      });
      setKeyResult((r) => ({ ...r, [id]: data }));
      if (data.status === "valid") {
        toast.success(
          `Key válida${data.modelsAvailable ? ` · ${data.modelsAvailable} modelos disponibles` : ""} (${data.latencyMs}ms)`
        );
      } else {
        toast.error(`Key ${data.status === "no-key" ? "no configurada" : "rechazada"}: ${data.error || ""}`);
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setTestingKey(null);
    }
  }

  async function saveKey(id: string) {
    setSavingKey(true);
    try {
      await api("/api/admin/ai-config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider_id: id, api_key: keyValue }),
      });
      setEditKey(null);
      setKeyValue("");
      setShowKey(false);
      toast.success("API key guardada · detectando modelos potentes...");
      await runAutoAssign();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSavingKey(false);
    }
  }

  async function toggleProvider(p: Provider) {
    try {
      await api("/api/admin/ai-config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider_id: p.id, activo: !p.activo }),
      });
      setProviders((prev) => prev.map((x) => (x.id === p.id ? { ...x, activo: !x.activo } : x)));
      await runAutoAssign(true);
      toast.success(`${p.nombre} ${!p.activo ? "activado" : "desactivado"} · asistentes actualizados`);
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  async function addProvider() {
    if (!newProvider.id.trim() || !newProvider.nombre.trim()) {
      toast.error("ID y nombre son obligatorios");
      return;
    }
    let baseUrl = newProvider.base_url.trim();
    if (baseUrl.includes("{ACCOUNT_ID}")) {
      if (!accountId.trim()) {
        toast.error("Debe ingresar el Account ID para este proveedor");
        return;
      }
      baseUrl = baseUrl.replace("{ACCOUNT_ID}", accountId.trim());
    }
    setSavingProvider(true);
    try {
      await api("/api/admin/ai-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...newProvider, base_url: baseUrl }),
      });
      toast.success("Proveedor agregado");
      setShowAddProvider(false);
      setNewProvider({ id: "", nombre: "", base_url: "", docs_url: "" });
      setAccountId("");
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSavingProvider(false);
    }
  }

  async function deleteProvider(p: Provider) {
    if (!confirm(`¿Eliminar el proveedor "${p.nombre}" y sus modelos asignados?`)) return;
    setDeletingProvider(p.id);
    try {
      await api(`/api/admin/ai-config?provider_id=${p.id}`, { method: "DELETE" });
      toast.success("Proveedor eliminado");
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setDeletingProvider(null);
    }
  }

  async function saveBaseUrl(id: string) {
    try {
      await api("/api/admin/ai-config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider_id: id, base_url: baseUrlValue }),
      });
      toast.success("Base URL actualizada");
      setEditBaseUrl(null);
      setBaseUrlValue("");
      await load();
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  const activeProviderIds = React.useMemo(
    () => new Set(providers.filter((p) => p.activo && p.has_key).map((p) => p.id)),
    [providers]
  );

  // Cadena inteligente por asistente (solo modelos activos pertenecientes a proveedores activos)
  const roleAssignments = React.useMemo(() => {
    const orderedRoles =
      roles.length > 0
        ? roles
        : Object.keys(ROLE_META).map((id) => ({ id, nombre: ROLE_META[id].label, descripcion: null }));

    return orderedRoles.map((role) => {
      const chain = models
        .filter(
          (m) =>
            m.activo &&
            activeProviderIds.has(m.provider_id) &&
            Array.isArray(m.roles) &&
            m.roles.includes(role.id)
        )
        .sort((a, b) => {
          const aUp = a.last_status === "up" ? 0 : 1;
          const bUp = b.last_status === "up" ? 0 : 1;
          if (aUp !== bUp) return aUp - bUp;
          return (a.orden ?? 99) - (b.orden ?? 99);
        });

      const primary = chain[0] || null;
      return {
        role,
        primary,
        backups: Math.max(0, chain.length - 1),
        chainTooltip: chain
          .map((m, i) => `${i + 1}. ${(PROVIDER_STYLE[m.provider_id] || fallbackStyle).name}: ${m.modelo}`)
          .join(" → "),
      };
    });
  }, [roles, models, activeProviderIds]);

  const validProvidersCount = providers.filter((p) => {
    const live = keyResult[p.id];
    return live ? live.status === "valid" : p.key_status === "valid";
  }).length;

  const totalDiscoveredModels = Object.values(keyResult).reduce(
    (acc, r) => acc + (r.status === "valid" && r.modelsAvailable ? r.modelsAvailable : 0),
    0
  );

  const totalInjectedUp = models.filter(
    (m) => m.activo && activeProviderIds.has(m.provider_id) && m.last_status === "up"
  ).length;

  if (tableError) {
    return (
      <section className="rounded-2xl border-2 border-amber-500/40 bg-amber-500/5 p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-bold text-amber-600">Error cargando configuración IA</h3>
            <p className="text-xs text-muted-foreground mt-1 font-mono">{tableError}</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── CABECERA COMPACTA ───────────────────────────────────────────── */}
      <section className="rounded-2xl border border-border bg-card overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-border/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-sm shrink-0">
              <Cpu className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-black text-base tracking-tight text-foreground">
                Proveedores IA y Enrutamiento Inteligente
              </h2>
              <p className="text-[11px] text-muted-foreground">
                {validProvidersCount}/{providers.length} llaves válidas ·{" "}
                {totalDiscoveredModels > 0 ? `${totalDiscoveredModels} modelos detectados · ` : ""}
                {totalInjectedUp} modelos potentes activos en asistentes
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowAddProvider((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-background hover:bg-muted text-xs font-bold text-foreground transition-colors cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Proveedor
            </button>
            <button
              type="button"
              onClick={() => runAutoAssign(false)}
              disabled={autoAssigning || loading}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-brand-600 to-brand-700 hover:from-brand-500 hover:to-brand-600 text-white text-xs font-bold shadow-sm transition-all disabled:opacity-50 cursor-pointer"
            >
              {autoAssigning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {autoAssigning ? "Detectando e inyectando..." : "Detectar e Inyectar Óptimos"}
            </button>
          </div>
        </div>

        {/* ── MATRIZ COMPACTA DE ASISTENTES POR FUNCIÓN ────────────────── */}
        <div className="p-4 sm:p-5 bg-muted/15 border-b border-border/70">
          <div className="flex items-center justify-between gap-2 mb-3">
            <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
              Asistentes por Función ({roleAssignments.length}) · Inyección Automática
            </span>
            <span className="text-[10px] text-muted-foreground hidden sm:inline">
              Respaldo multi-proveedor automático si hay límite de cuota
            </span>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-14 rounded-xl bg-muted/50 animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {roleAssignments.map(({ role, primary, backups, chainTooltip }) => {
                const meta = ROLE_META[role.id] || { label: role.nombre, Icon: Cpu };
                const RoleIcon = meta.Icon;
                const pStyle = primary ? PROVIDER_STYLE[primary.provider_id] || fallbackStyle : null;

                return (
                  <div
                    key={role.id}
                    title={chainTooltip || role.descripcion || role.nombre}
                    className="rounded-xl border border-border/80 bg-card px-3 py-2.5 flex items-center justify-between gap-2.5 hover:border-brand-500/35 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="h-8 w-8 rounded-lg bg-brand-500/10 border border-brand-500/20 text-brand-600 dark:text-brand-400 grid place-items-center shrink-0">
                        <RoleIcon className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-foreground truncate leading-tight">
                          {meta.label}
                        </p>
                        {primary ? (
                          <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${pStyle?.dot}`} />
                            <span className="text-[10px] font-mono font-semibold text-muted-foreground truncate">
                              {primary.modelo}
                            </span>
                          </div>
                        ) : (
                          <p className="text-[10px] text-amber-500 font-medium mt-0.5">
                            Fallback interno
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col items-end shrink-0">
                      {primary?.last_latency_ms != null && primary.last_status === "up" && (
                        <span className="text-[10px] font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                          {primary.last_latency_ms}ms
                        </span>
                      )}
                      {backups > 0 && (
                        <span className="text-[9px] font-semibold text-muted-foreground">
                          +{backups} resp.
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ── PROVEEDORES COMPACTOS EN LISTA UNIFORME (CERO TARJETAS HUÉRFANAS) ── */}
        <div className="p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
              Proveedores Conectados ({providers.length})
            </span>
            <span className="text-[10px] text-muted-foreground hidden sm:inline">
              Clave API · Endpoint · Modelos inyectados
            </span>
          </div>

          {loading ? (
            <div className="rounded-xl border border-border/80 divide-y divide-border/60 overflow-hidden">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-14 bg-muted/30 animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-border/80 bg-background/60 divide-y divide-border/60 overflow-hidden">
              {providers.map((p) => {
                const st = PROVIDER_STYLE[p.id] || fallbackStyle;
                const live = keyResult[p.id];
                const ks = live
                  ? live.status === "valid"
                    ? KEY_ST.valid
                    : live.status === "no-key"
                      ? KEY_ST["no-key"]
                      : KEY_ST.invalid
                  : KEY_ST[p.key_status];
                const isEditingKey = editKey === p.id;
                const isEditingUrl = editBaseUrl === p.id;

                const injectedActive = models.filter(
                  (m) => m.provider_id === p.id && m.activo && m.last_status === "up"
                );

                return (
                  <div
                    key={p.id}
                    className={`px-3.5 py-2.5 transition-colors hover:bg-muted/20 ${
                      !p.activo ? "opacity-55" : ""
                    }`}
                  >
                    <div className="grid grid-cols-1 lg:grid-cols-[minmax(210px,1.15fr)_minmax(240px,1.15fr)_minmax(230px,1.35fr)_auto] items-center gap-2.5 lg:gap-3">
                      {/* 1. Identidad + conteo */}
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`inline-flex h-8 w-8 rounded-lg bg-gradient-to-br ${st.grad} text-white items-center justify-center shrink-0 shadow-xs`}
                        >
                          <Cpu className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-foreground truncate">{p.nombre}</span>
                            {p.docs_url && (
                              <a
                                href={p.docs_url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-muted-foreground hover:text-brand-600 transition-colors shrink-0"
                                title="Abrir consola de API keys"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                          <p className="text-[10px] text-muted-foreground tabular-nums truncate">
                            {live?.status === "valid" && live.modelsAvailable != null
                              ? `${live.modelsAvailable} modelos disponibles`
                              : `${p.models_total} configurados`}
                            {injectedActive.length > 0 ? ` · ${injectedActive.length} inyectados` : ""}
                          </p>
                        </div>
                      </div>

                      {/* 2. API Key compacta */}
                      <div className="rounded-lg border border-border/70 bg-card px-2.5 py-1.5 min-w-0">
                        {isEditingKey ? (
                          <div className="flex items-center gap-1.5">
                            <div className="relative flex-1 min-w-0">
                              <input
                                type={showKey ? "text" : "password"}
                                value={keyValue}
                                onChange={(e) => setKeyValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") saveKey(p.id);
                                  if (e.key === "Escape") setEditKey(null);
                                }}
                                placeholder="Pegue API key (o varias separadas por coma)..."
                                autoFocus
                                className="w-full pl-2 pr-7 py-1 rounded-md border border-border bg-background text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-brand-500"
                              />
                              <button
                                type="button"
                                onClick={() => setShowKey((v) => !v)}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                              >
                                {showKey ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => saveKey(p.id)}
                              disabled={savingKey}
                              className="p-1 rounded-md bg-emerald-500/15 text-emerald-600 hover:bg-emerald-500/25 disabled:opacity-50"
                              title="Guardar y auto-inyectar"
                            >
                              {savingKey ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditKey(null);
                                setKeyValue("");
                              }}
                              className="p-1 rounded-md bg-muted text-muted-foreground hover:bg-muted/70"
                              title="Cancelar"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[11px] font-mono truncate ${
                                p.has_key ? "text-foreground" : "text-amber-500 italic"
                              }`}
                            >
                              {p.has_key ? p.api_key_masked : "Sin key configurada"}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              {p.has_key && (
                                <button
                                  type="button"
                                  onClick={() => testKey(p.id)}
                                  disabled={testingKey === p.id}
                                  className="text-[10px] font-bold text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  {testingKey === p.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <ShieldCheck className="h-3 w-3" />
                                  )}
                                  Probar
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditKey(p.id);
                                  setKeyValue("");
                                  setShowKey(false);
                                }}
                                className="text-[10px] font-bold text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil className="h-3 w-3" />
                                {p.has_key ? "Cambiar" : "Agregar"}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* 3. Endpoint + Modelos activos */}
                      <div className="flex flex-col gap-1 min-w-0 text-[10px]">
                        {isEditingUrl ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              value={baseUrlValue}
                              onChange={(e) => setBaseUrlValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") saveBaseUrl(p.id);
                                if (e.key === "Escape") setEditBaseUrl(null);
                              }}
                              placeholder="https://api.proveedor.com/v1"
                              autoFocus
                              className="flex-1 min-w-0 px-2 py-1 rounded border border-border bg-background text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-brand-500"
                            />
                            <button
                              type="button"
                              onClick={() => saveBaseUrl(p.id)}
                              className="p-1 rounded bg-emerald-500/15 text-emerald-600"
                            >
                              <Save className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditBaseUrl(null)}
                              className="p-1 rounded bg-muted text-muted-foreground"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditBaseUrl(p.id);
                                setBaseUrlValue(p.base_url || "");
                              }}
                              className="font-mono text-muted-foreground hover:text-foreground truncate text-left flex items-center gap-1 min-w-0 cursor-pointer"
                              title={`Base URL: ${p.base_url || "Sin configurar"} (clic para editar)`}
                            >
                              <Pencil className="h-2.5 w-2.5 shrink-0 opacity-60" />
                              <span className="truncate">{p.base_url || "Sin Base URL"}</span>
                            </button>

                            {injectedActive.length > 0 && (
                              <div className="flex items-center gap-1 flex-wrap">
                                {injectedActive.slice(0, 2).map((m) => (
                                  <span
                                    key={m.id}
                                    title={m.proposito || m.modelo}
                                    className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-mono text-[9px] font-semibold max-w-[140px] truncate"
                                  >
                                    {m.modelo.replace(/^@cf\/[^/]+\//, "")}
                                  </span>
                                ))}
                                {injectedActive.length > 2 && (
                                  <span
                                    className="text-[9px] font-bold text-muted-foreground px-1"
                                    title={injectedActive.map((m) => m.modelo).join(", ")}
                                  >
                                    +{injectedActive.length - 2}
                                  </span>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      {/* 4. Estado + Acciones */}
                      <div className="flex items-center justify-between lg:justify-end gap-1.5 shrink-0">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${ks.chip}`}
                        >
                          <ks.Icon className="h-3 w-3" />
                          <span>{ks.label}</span>
                          {live?.status === "valid" && live.latencyMs != null && (
                            <span className="opacity-75 font-mono">{live.latencyMs}ms</span>
                          )}
                        </span>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => deleteProvider(p)}
                            disabled={deletingProvider === p.id}
                            className="p-1 rounded-md text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-40"
                            title="Eliminar proveedor"
                          >
                            {deletingProvider === p.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleProvider(p)}
                            className={`relative shrink-0 h-5 w-9 rounded-full transition-colors cursor-pointer ${
                              p.activo ? "bg-emerald-500" : "bg-muted-foreground/30"
                            }`}
                            title={p.activo ? "Desactivar proveedor" : "Activar proveedor"}
                          >
                            <span
                              className={`absolute top-0.5 left-0 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                                p.activo ? "translate-x-4" : "translate-x-0.5"
                              }`}
                            />
                          </button>
                        </div>
                      </div>
                    </div>

                    {live?.error && !isEditingKey && (
                      <p className="text-[10px] text-rose-500 font-mono mt-1.5 truncate" title={live.error}>
                        {live.error}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ── FORMULARIO COMPACTO AGREGAR PROVEEDOR ─────────────────────── */}
        {showAddProvider && (
          <div className="border-t border-border p-4 sm:p-5 bg-muted/25 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Plus className="h-3.5 w-3.5 text-brand-600" />
                Agregar Nuevo Proveedor
              </span>
              <button
                type="button"
                onClick={() => setShowAddProvider(false)}
                className="p-1 rounded-md text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PROVIDER_PRESETS.map((preset) => {
                const exists = providers.some((p) => p.id === preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={exists}
                    onClick={() =>
                      setNewProvider({
                        id: preset.id,
                        nombre: preset.nombre,
                        base_url: preset.base_url,
                        docs_url: preset.docs_url,
                      })
                    }
                    className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-border bg-card hover:border-brand-500/40 hover:text-brand-600 disabled:opacity-40 cursor-pointer"
                  >
                    {preset.nombre} {exists && "✓"}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <input
                value={newProvider.id}
                onChange={(e) => setNewProvider((d) => ({ ...d, id: e.target.value }))}
                placeholder="ID interno (ej: deepseek)"
                className="px-3 py-1.5 rounded-lg border border-border bg-background text-xs font-mono focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
              <input
                value={newProvider.nombre}
                onChange={(e) => setNewProvider((d) => ({ ...d, nombre: e.target.value }))}
                placeholder="Nombre visible"
                className="px-3 py-1.5 rounded-lg border border-border bg-background text-xs focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
              <input
                value={newProvider.base_url}
                onChange={(e) => setNewProvider((d) => ({ ...d, base_url: e.target.value }))}
                placeholder="Base URL API"
                className="px-3 py-1.5 rounded-lg border border-border bg-background text-xs font-mono focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
              <input
                value={newProvider.docs_url}
                onChange={(e) => setNewProvider((d) => ({ ...d, docs_url: e.target.value }))}
                placeholder="URL docs (opcional)"
                className="px-3 py-1.5 rounded-lg border border-border bg-background text-xs font-mono focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>

            {newProvider.base_url.includes("{ACCOUNT_ID}") && (
              <input
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                placeholder="Ingrese Account ID para Cloudflare..."
                className="w-full sm:w-80 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-background text-xs font-mono focus:outline-none focus:ring-1 focus:ring-amber-500"
              />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addProvider}
                disabled={savingProvider}
                className="px-4 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
              >
                {savingProvider ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                Crear proveedor
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddProvider(false);
                  setNewProvider({ id: "", nombre: "", base_url: "", docs_url: "" });
                  setAccountId("");
                }}
                className="px-3 py-1.5 rounded-lg bg-muted text-muted-foreground text-xs font-semibold hover:text-foreground cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
