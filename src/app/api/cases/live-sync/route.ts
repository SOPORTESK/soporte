import "@/lib/dns-boost";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const CASE_LIST_FIELDS =
  "id,estado,canal,cliente,assigned_to,last_message_at,last_message_preview,unread_count,created_at,updated_at,title,prioridad,tags,customer_phone,es_test,marca,modelo";

const CASE_FULL_FIELDS =
  "id,estado,canal,cliente,assigned_to,customer_phone,created_at,updated_at,last_message_at,last_message_preview,unread_count,histcliente,histtecnico,marca,modelo,problema,resolucion,title";

const CASE_WATERMARK_FIELDS = "id,updated_at,last_message_at,estado,assigned_to,unread_count,title,marca,modelo";

const validAgentEmailCache = new Map<string, number>();
const VALID_AGENT_TTL_MS = 30 * 60_000;

let latestWatermarkCache: { maxUpdatedAt: string; at: number } | null = null;
const LATEST_WM_TTL_MS = 15_000;

let escalatedIdsCache: { ids: string[]; at: number } | null = null;
const ESCALATED_IDS_TTL_MS = 20_000;

const listFullMetaCache = new Map<string, { cases: any[]; maxUpdatedAt: string; at: number }>();
const LIST_FULL_TTL_MS = 5 * 60_000;

const deltaListCache = new Map<string, { cases: any[]; at: number }>();
const DELTA_LIST_TTL_MS = 15_000;

const siblingsLookupCache = new Map<string, { ids: string[]; at: number }>();
const SIBLINGS_TTL_MS = 60_000;

// Caché por caso individual para no re-descargar histcliente/histtecnico de casos hermanos sin cambios
const singleCaseCache = new Map<string, { watermark: string; row: any; at: number }>();
const SINGLE_CASE_TTL_MS = 30 * 60_000;
const CLOSED_CASE_SKIP_WM_MS = 15 * 60_000;

function computeSingleRowWatermark(r: any): string {
  return [
    r?.id || "",
    toEpochMs(r?.updated_at),
    toEpochMs(r?.last_message_at),
    r?.estado || "",
    r?.assigned_to || "",
    r?.unread_count ?? 0,
    r?.title || "",
    r?.marca || "",
    r?.modelo || "",
  ].join("|");
}

function setBoundedCache<K, V>(map: Map<K, V>, key: K, val: V, maxSize: number) {
  if (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, val);
}

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
};

const toEpochMs = (v: unknown): number => {
  if (!v) return 0;
  const t = new Date(String(v)).getTime();
  return isNaN(t) ? 0 : t;
};

function computeCasesHash(rows: any[]): string {
  const sorted = [...rows].sort((a, b) => String(a?.id || "").localeCompare(String(b?.id || "")));
  return sorted
    .map((r) => {
      const msgSig = (arr: any[]) =>
        Array.isArray(arr)
          ? arr
              .map(
                (m: any) =>
                  `${m?.time || ""}:${String(m?.content || "").length}:${m?.edited ? 1 : 0}:${m?.deleted ? 1 : 0}:${m?.read_at || ""}:${m?.pinned ? 1 : 0}:${m?.starred ? 1 : 0}:${Array.isArray(m?.reactions) ? m.reactions.length : 0}`
              )
              .join(",")
          : "";
      const hc = Array.isArray(r?.histcliente) ? r.histcliente : [];
      const ht = Array.isArray(r?.histtecnico) ? r.histtecnico : [];
      return [
        r?.id || "",
        toEpochMs(r?.updated_at),
        toEpochMs(r?.last_message_at),
        r?.estado || "",
        r?.assigned_to || "",
        r?.marca || "",
        r?.modelo || "",
        r?.title || "",
        String(r?.last_message_preview || "").slice(0, 60),
        hc.length,
        ht.length,
        msgSig(hc),
        msgSig(ht),
      ].join("|");
    })
    .join("||");
}

async function fetchFullMetaList(serviceClient: any, agentEmail?: string, isAdmin?: boolean) {
  if (agentEmail && isAdmin) {
    const [mineRes, othersRes] = await Promise.all([
      serviceClient
        .from("sek_cases")
        .select(CASE_LIST_FIELDS)
        .neq("canal", "simulator")
        .neq("es_test", true)
        .eq("assigned_to", agentEmail)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(80),
      serviceClient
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
    return [...(mineRes.data || []), ...(othersRes.data || [])];
  }

  let query = serviceClient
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
    .limit(150);
  if (error) throw error;
  return data || [];
}

export async function GET(req: NextRequest) {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const serviceClient = createServiceClient();
    const userEmailLower = user.email.toLowerCase();
    const cachedValidAt = validAgentEmailCache.get(userEmailLower);
    if (!cachedValidAt || Date.now() - cachedValidAt >= VALID_AGENT_TTL_MS) {
      const { data: agentCfg } = await serviceClient
        .from("sek_agent_config")
        .select("email")
        .ilike("email", user.email)
        .maybeSingle();
      if (!agentCfg) {
        return NextResponse.json({ error: "Acceso denegado" }, { status: 403, headers: NO_STORE_HEADERS });
      }
      setBoundedCache(validAgentEmailCache, userEmailLower, Date.now(), 100);
    }

    const { searchParams } = new URL(req.url);
    const mode = searchParams.get("mode") || "list";
    const force = searchParams.get("force") === "1";

    if (mode === "list") {
      const since = searchParams.get("since") || "";
      const agent = searchParams.get("agent") || undefined;
      const isAdmin = searchParams.get("isAdmin") === "1";

      let maxUpdatedAt = "";
      if (!force && latestWatermarkCache && Date.now() - latestWatermarkCache.at < LATEST_WM_TTL_MS) {
        maxUpdatedAt = latestWatermarkCache.maxUpdatedAt;
      } else {
        const { data: latestRow } = await serviceClient
          .from("sek_cases")
          .select("updated_at")
          .neq("canal", "simulator")
          .neq("es_test", true)
          .order("updated_at", { ascending: false, nullsFirst: false })
          .limit(1)
          .maybeSingle();
        maxUpdatedAt = String(latestRow?.updated_at || "");
        latestWatermarkCache = { maxUpdatedAt, at: Date.now() };
      }

      const maxMs = toEpochMs(maxUpdatedAt);
      const sinceMs = toEpochMs(since);

      if (!force && since && sinceMs > 0 && maxMs > 0 && maxMs <= sinceMs) {
        return NextResponse.json(
          { ok: true, changed: false, maxUpdatedAt },
          { headers: NO_STORE_HEADERS }
        );
      }

      let isFull = false;
      let cases: any[] = [];
      const fullCacheKey = `${agent || "all"}|${isAdmin ? "1" : "0"}`;

      if (!force && since && sinceMs > 0) {
        const sinceIso = new Date(Math.max(0, sinceMs - 10_000)).toISOString();
        const sinceBucket = Math.floor(sinceMs / 10_000);
        const deltaKey = `${sinceBucket}|${maxUpdatedAt}`;
        const cachedDelta = deltaListCache.get(deltaKey);
        if (cachedDelta && Date.now() - cachedDelta.at < DELTA_LIST_TTL_MS) {
          cases = cachedDelta.cases;
        } else {
          const { data: deltaRows, error: deltaErr } = await serviceClient
            .from("sek_cases")
            .select(CASE_LIST_FIELDS)
            .neq("canal", "simulator")
            .neq("es_test", true)
            .gte("updated_at", sinceIso)
            .order("updated_at", { ascending: false })
            .limit(80);

          if (!deltaErr && Array.isArray(deltaRows) && deltaRows.length < 80) {
            cases = deltaRows;
            setBoundedCache(deltaListCache, deltaKey, { cases: deltaRows, at: Date.now() }, 40);
          } else {
            isFull = true;
            const cachedFull = listFullMetaCache.get(fullCacheKey);
            if (cachedFull && Date.now() - cachedFull.at < LIST_FULL_TTL_MS && cachedFull.maxUpdatedAt === maxUpdatedAt) {
              cases = cachedFull.cases;
            } else {
              cases = await fetchFullMetaList(serviceClient, agent, isAdmin);
              setBoundedCache(listFullMetaCache, fullCacheKey, { cases, maxUpdatedAt, at: Date.now() }, 30);
            }
          }
        }
      } else {
        isFull = true;
        const cachedFull = listFullMetaCache.get(fullCacheKey);
        if (!force && cachedFull && Date.now() - cachedFull.at < LIST_FULL_TTL_MS && cachedFull.maxUpdatedAt === maxUpdatedAt) {
          cases = cachedFull.cases;
        } else {
          cases = await fetchFullMetaList(serviceClient, agent, isAdmin);
          setBoundedCache(listFullMetaCache, fullCacheKey, { cases, maxUpdatedAt, at: Date.now() }, 30);
        }
      }

      let bestMaxUpdatedAt = maxUpdatedAt;
      let bestMaxMs = maxMs;
      for (const c of cases) {
        const ms = toEpochMs(c?.updated_at);
        if (ms > bestMaxMs && c?.updated_at) {
          bestMaxMs = ms;
          bestMaxUpdatedAt = String(c.updated_at);
        }
      }

      return NextResponse.json(
        { ok: true, changed: true, isFull, maxUpdatedAt: bestMaxUpdatedAt, cases },
        { headers: NO_STORE_HEADERS }
      );
    }

    if (mode === "escalated-ids") {
      if (!force && escalatedIdsCache && Date.now() - escalatedIdsCache.at < ESCALATED_IDS_TTL_MS) {
        return NextResponse.json(
          { ok: true, ids: escalatedIdsCache.ids, cached: true },
          { headers: NO_STORE_HEADERS }
        );
      }
      const { data: liveIds, error: idErr } = await serviceClient
        .from("sek_cases")
        .select("id")
        .eq("estado", "escalado")
        .is("assigned_to", null)
        .neq("canal", "simulator")
        .neq("es_test", true)
        .limit(300);
      if (idErr) throw idErr;
      const ids = (liveIds || []).map((r: any) => String(r.id)).filter(Boolean);
      escalatedIdsCache = { ids, at: Date.now() };
      return NextResponse.json({ ok: true, ids, cached: false }, { headers: NO_STORE_HEADERS });
    }

    if (mode === "case") {
      const rawIds = searchParams.get("ids") || "";
      const phoneDigits = String(searchParams.get("phone") || "").replace(/[^0-9]/g, "");
      const includeOpenSiblings = searchParams.get("includeOpenSiblings") !== "0";
      const assignedTo = (searchParams.get("assignedTo") || "").trim();
      const prevHash = searchParams.get("hash") || "";

      const idSet = new Set(
        rawIds
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 10)
      );

      if (includeOpenSiblings && phoneDigits.length >= 8) {
        const sibKey = `${phoneDigits.slice(-8)}|${assignedTo.toLowerCase()}`;
        const cachedSibs = siblingsLookupCache.get(sibKey);
        let sibIds: string[];
        if (!force && cachedSibs && Date.now() - cachedSibs.at < SIBLINGS_TTL_MS) {
          sibIds = cachedSibs.ids;
        } else {
          let sibQuery = serviceClient
            .from("sek_cases")
            .select("id")
            .ilike("customer_phone", `%${phoneDigits.slice(-8)}%`)
            .neq("canal", "simulator")
            .neq("es_test", true)
            .not("estado", "in", "(cerrado,resuelto)");
          if (assignedTo) {
            sibQuery = sibQuery.ilike("assigned_to", assignedTo);
          }
          const { data: siblings } = await sibQuery
            .order("created_at", { ascending: false })
            .limit(5);
          sibIds = (siblings || []).map((s: any) => String(s?.id || "")).filter(Boolean);
          setBoundedCache(siblingsLookupCache, sibKey, { ids: sibIds, at: Date.now() }, 200);
        }
        for (const sid of sibIds) {
          if (idSet.size >= 10) break;
          idSet.add(sid);
        }
      }

      const targetIds = Array.from(idSet).sort().slice(0, 10);
      if (targetIds.length === 0) {
        return NextResponse.json(
          { ok: true, changed: false, hash: prevHash, cases: [] },
          { headers: NO_STORE_HEADERS }
        );
      }

      const nowMs = Date.now();
      const resolvedById = new Map<string, any>();
      let idsToFetch: string[] = [...targetIds];

      if (!force) {
        // Casos cerrados/resueltos en caché son inmutables: servir desde RAM sin consultar watermark a Supabase
        const idsNeedingWm: string[] = [];
        for (const id of targetIds) {
          const cached = singleCaseCache.get(id);
          const cachedEstado = String(cached?.row?.estado || "").toLowerCase();
          if (
            cached &&
            (cachedEstado === "cerrado" || cachedEstado === "resuelto") &&
            nowMs - cached.at < CLOSED_CASE_SKIP_WM_MS
          ) {
            resolvedById.set(id, cached.row);
          } else {
            idsNeedingWm.push(id);
          }
        }

        idsToFetch = [];
        if (idsNeedingWm.length > 0) {
          // Chequeo ultraliviano de watermark (~250 bytes) por caso individual para descargar SOLO los que cambiaron
          const { data: wmRows, error: wmErr } = await serviceClient
            .from("sek_cases")
            .select(CASE_WATERMARK_FIELDS)
            .in("id", idsNeedingWm);

          if (!wmErr && Array.isArray(wmRows)) {
            const wmById = new Map<string, string>();
            for (const r of wmRows) {
              if (r?.id) wmById.set(String(r.id), computeSingleRowWatermark(r));
            }
            for (const id of idsNeedingWm) {
              const wm = wmById.get(id);
              const cached = singleCaseCache.get(id);
              if (wm && cached && cached.watermark === wm && nowMs - cached.at < SINGLE_CASE_TTL_MS) {
                resolvedById.set(id, cached.row);
              } else if (wm !== undefined) {
                idsToFetch.push(id);
              }
            }
          } else {
            idsToFetch = idsNeedingWm;
          }
        }
      }

      if (idsToFetch.length > 0) {
        const { data: rows, error } = await serviceClient
          .from("sek_cases")
          .select(CASE_FULL_FIELDS)
          .in("id", idsToFetch);
        if (error) throw error;
        for (const r of rows || []) {
          if (!r?.id) continue;
          const sid = String(r.id);
          resolvedById.set(sid, r);
          setBoundedCache(
            singleCaseCache,
            sid,
            { watermark: computeSingleRowWatermark(r), row: r, at: nowMs },
            350
          );
        }
      }

      const cases = targetIds.map((id) => resolvedById.get(id)).filter(Boolean);
      const contentHash = computeCasesHash(cases);

      if (!force && prevHash && prevHash === contentHash) {
        return NextResponse.json(
          { ok: true, changed: false, hash: contentHash },
          { headers: NO_STORE_HEADERS }
        );
      }

      return NextResponse.json(
        { ok: true, changed: true, hash: contentHash, cases },
        { headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json({ error: "Modo inválido" }, { status: 400, headers: NO_STORE_HEADERS });
  } catch (err: any) {
    console.error("[live-sync] error:", err?.message || err);
    return NextResponse.json(
      { error: err?.message || "Error interno" },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
