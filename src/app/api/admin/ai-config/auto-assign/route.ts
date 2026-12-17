import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { AiRole, invalidateAiConfigCache, splitApiKeys } from "@/lib/ai/config";
import {
  ProviderRow,
  RankedCandidate,
  selectTopModelsForProvider,
  testProviderKeyAndListModels,
} from "@/lib/ai/discovery";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

async function requireAdmin() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, res: NextResponse.json({ error: "No autenticado" }, { status: 401 }) };
  const { data: agent } = await supabase.from("sek_agent_config").select("rol").ilike("email", user.email!).maybeSingle();
  if (!["admin", "superadmin"].includes(agent?.rol ?? "")) {
    return { ok: false as const, res: NextResponse.json({ error: "Sin permisos" }, { status: 403 }) };
  }
  return { ok: true as const };
}

async function pingCandidateModel(
  p: ProviderRow,
  modelo: string
): Promise<{ status: "up" | "down"; latencyMs: number; error?: string }> {
  const keys = splitApiKeys(p.api_key);
  if (keys.length === 0) return { status: "down", latencyMs: 0, error: "Sin key" };

  let lastErr = "Sin respuesta";
  let lastLatency = 0;

  for (const apiKey of keys) {
    const start = Date.now();
    try {
      let res: Response;
      if (p.id === "google") {
        const base = (p.base_url || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
        res = await fetch(`${base}/models/${modelo}:generateContent?key=${apiKey}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: "OK" }] }],
            generationConfig: { maxOutputTokens: 5, temperature: 0 },
          }),
          signal: AbortSignal.timeout(12000),
        });
      } else {
        const base = (p.base_url || "").replace(/\/+$/, "");
        if (!base) return { status: "down", latencyMs: 0, error: "base_url no configurada" };
        res = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: modelo,
            messages: [{ role: "user", content: "OK" }],
            max_tokens: 12,
            temperature: 0,
          }),
          signal: AbortSignal.timeout(12000),
        });
      }

      lastLatency = Date.now() - start;
      if (res.ok) return { status: "up", latencyMs: lastLatency };

      const data = await res.json().catch(() => ({} as any));
      lastErr = String(data?.error?.message || data?.error || `HTTP ${res.status}`).slice(0, 200);
    } catch (e: any) {
      lastLatency = Date.now() - start;
      lastErr = (e?.message || "Timeout").slice(0, 200);
    }
  }
  return { status: "down", latencyMs: lastLatency, error: lastErr };
}

/**
 * Descubre los modelos disponibles por proveedor, prueba los candidatos más potentes
 * y los inyecta automáticamente en `sek_ai_models` según la función de cada asistente.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.res;

  const body = await req.json().catch(() => ({}));
  const targetProviderId: string | undefined = body?.provider_id || undefined;

  const db = createServiceClient();
  const [{ data: providers, error: pErr }, { data: existingModels }] = await Promise.all([
    db.from("sek_ai_providers").select("id, nombre, api_key, base_url, activo").order("orden"),
    db.from("sek_ai_models").select("id, provider_id, modelo, activo, roles, orden"),
  ]);

  if (pErr) {
    return NextResponse.json({ error: pErr.message }, { status: 500 });
  }

  const allProviders = (providers ?? []) as ProviderRow[];
  const targetProviders = targetProviderId
    ? allProviders.filter((p) => p.id === targetProviderId)
    : allProviders.filter((p) => p.activo && splitApiKeys(p.api_key).length > 0);

  // 1. Consultar listas reales de modelos de cada proveedor en paralelo
  const discoveryEntries = await Promise.all(
    targetProviders.map(async (p) => {
      const testRes = await testProviderKeyAndListModels(p);
      return { provider: p, testRes };
    })
  );

  // 2. Seleccionar candidatos top por proveedor y verificar cuáles responden UP
  type CheckedCandidate = RankedCandidate & {
    status: "up" | "down";
    latencyMs: number;
    error?: string;
  };

  const checkedAll: CheckedCandidate[] = [];
  const providerSummary: Array<{
    id: string;
    nombre: string;
    keyStatus: string;
    latencyMs: number;
    availableCount: number;
    injectedModels: string[];
    error?: string;
  }> = [];

  await Promise.all(
    discoveryEntries.map(async ({ provider, testRes }) => {
      if (testRes.status !== "valid") {
        providerSummary.push({
          id: provider.id,
          nombre: provider.nombre,
          keyStatus: testRes.status,
          latencyMs: testRes.latencyMs,
          availableCount: 0,
          injectedModels: [],
          error: testRes.error,
        });
        return;
      }

      const ranked = selectTopModelsForProvider(provider.id, testRes.modelList || []);
      const chatCandidates = ranked.filter((c) => !c.isWhisperAudioOnly && !c.isSearchOnly);
      const chatResults = await Promise.all(
        chatCandidates.map(async (c) => {
          const ping = await pingCandidateModel(provider, c.modelo);
          return { ...c, ...ping };
        })
      );

      // Si todos los pings de chat de este proveedor fallaron por cuota/auth (429/401/403), no activar Whisper tampoco
      const providerQuotaDead =
        chatResults.length > 0 &&
        chatResults.every((r) => r.status === "down" && /quota|billing|401|402|403|exceeded/i.test(r.error || ""));

      const specialResults: CheckedCandidate[] = ranked
        .filter((c) => c.isWhisperAudioOnly || c.isSearchOnly)
        .map((c) => ({
          ...c,
          status: providerQuotaDead ? "down" : "up",
          latencyMs: testRes.latencyMs,
          error: providerQuotaDead ? "Cuota agotada en el proveedor" : undefined,
        }));

      const combined = [...chatResults, ...specialResults];
      checkedAll.push(...combined);

      providerSummary.push({
        id: provider.id,
        nombre: provider.nombre,
        keyStatus: "valid",
        latencyMs: testRes.latencyMs,
        availableCount: testRes.modelsAvailable || 0,
        injectedModels: combined.filter((c) => c.status === "up").map((c) => c.modelo),
        error: testRes.error,
      });
    })
  );

  // 3. Asignar orden global por potencia (UP primero ordenados por priorityScore desc)
  const sortedOperational = checkedAll
    .filter((c) => c.status === "up")
    .sort((a, b) => b.priorityScore - a.priorityScore || a.latencyMs - b.latencyMs);

  const existingByKey = new Map<string, any>();
  for (const m of existingModels ?? []) {
    existingByKey.set(`${m.provider_id}::${m.modelo}`, m);
  }

  const nowIso = new Date().toISOString();
  const touchedKeys = new Set<string>();
  const ops: PromiseLike<any>[] = [];

  // Guardar modelos operativos ordenados del #1 más potente en adelante
  sortedOperational.forEach((c, idx) => {
    const key = `${c.provider_id}::${c.modelo}`;
    touchedKeys.add(key);
    const existing = existingByKey.get(key);
    const orden = idx + 1;

    if (existing) {
      ops.push(
        db
          .from("sek_ai_models")
          .update({
            proposito: c.proposito,
            roles: c.roles,
            orden,
            activo: true,
            last_status: "up",
            last_latency_ms: c.latencyMs,
            last_error: null,
            last_checked_at: nowIso,
            updated_at: nowIso,
          })
          .eq("id", existing.id)
      );
    } else {
      ops.push(
        db.from("sek_ai_models").insert({
          provider_id: c.provider_id,
          modelo: c.modelo,
          proposito: c.proposito,
          usado_en: c.roles,
          roles: c.roles,
          orden,
          activo: true,
          last_status: "up",
          last_latency_ms: c.latencyMs,
          last_error: null,
          last_checked_at: nowIso,
        })
      );
    }
  });

  // Registrar los que fallaron ping como DOWN e inactivos para no estorbar cadenas
  for (const c of checkedAll.filter((x) => x.status === "down")) {
    const key = `${c.provider_id}::${c.modelo}`;
    touchedKeys.add(key);
    const existing = existingByKey.get(key);
    if (existing) {
      ops.push(
        db
          .from("sek_ai_models")
          .update({
            activo: false,
            last_status: "down",
            last_latency_ms: c.latencyMs,
            last_error: c.error || "No operativo",
            last_checked_at: nowIso,
            updated_at: nowIso,
          })
          .eq("id", existing.id)
      );
    }
  }

  // Si fue sincronización completa, desactivar modelos viejos que ya no entraron al ranking óptimo
  if (!targetProviderId) {
    for (const m of existingModels ?? []) {
      const key = `${m.provider_id}::${m.modelo}`;
      if (!touchedKeys.has(key) && m.activo) {
        ops.push(
          db
            .from("sek_ai_models")
            .update({ activo: false, updated_at: nowIso })
            .eq("id", m.id)
        );
      }
    }
  }

  await Promise.all(ops);
  invalidateAiConfigCache();

  // 4. Armar resumen por asistente/rol para respuesta inmediata
  const roleKeys: AiRole[] = [
    "chat",
    "meta_chat",
    "vision",
    "transcribe",
    "web_search",
    "learn",
    "auto_close",
    "extract",
    "activity",
    "tech_assistant",
  ];
  const assignmentsByRole: Record<string, { primary: string | null; provider: string | null; backups: number }> = {};
  for (const role of roleKeys) {
    const matches = sortedOperational.filter((c) => c.roles.includes(role));
    assignmentsByRole[role] = {
      primary: matches[0]?.modelo || null,
      provider: matches[0]?.provider_id || null,
      backups: Math.max(0, matches.length - 1),
    };
  }

  return NextResponse.json({
    success: true,
    checkedAt: nowIso,
    totalOperational: sortedOperational.length,
    providersSummary: providerSummary,
    assignmentsByRole,
  });
}
