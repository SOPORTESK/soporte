import "@/lib/dns-boost";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const COOLDOWN_MS = 5 * 60 * 1000;
let lastRunAt = 0;
let lastPayload: any = null;

interface KeepAliveTarget {
  name: string;
  url: string;
  key: string;
  path: string;
}

function getTargets(): KeepAliveTarget[] {
  const candidates: KeepAliveTarget[] = [
    {
      name: "principal",
      url: (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/+$/, ""),
      key: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
      path: "/rest/v1/sek_app_settings?select=key&limit=1",
    },
    {
      name: "garantias",
      url: (process.env.NEXT_PUBLIC_GARANTIAS_SUPABASE_URL || "").replace(/\/+$/, ""),
      key: process.env.GARANTIAS_SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_GARANTIAS_SUPABASE_ANON_KEY || "",
      path: "/rest/v1/garantias?select=id&limit=1",
    },
    {
      name: "hr",
      url: (process.env.HR_SUPABASE_URL || "").replace(/\/+$/, ""),
      key: process.env.HR_SUPABASE_SERVICE_ROLE_KEY || "",
      path: "/rest/v1/perfiles?select=email&limit=1",
    },
    {
      name: "flowmetrics",
      url: (process.env.FLOWMETRICS_SUPABASE_URL || "").replace(/\/+$/, ""),
      key: process.env.FLOWMETRICS_SUPABASE_SERVICE_KEY || process.env.FLOWMETRICS_SUPABASE_ANON_KEY || "",
      path: "/rest/v1/activity_logs?select=id&limit=1",
    },
  ];
  return candidates.filter((t) => Boolean(t.url && t.key));
}

export async function GET() {
  const now = Date.now();
  if (lastPayload && now - lastRunAt < COOLDOWN_MS) {
    return NextResponse.json(
      { ...lastPayload, cached: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const targets = getTargets();
  const results = await Promise.all(
    targets.map(async (t) => {
      const started = Date.now();
      try {
        const res = await fetch(`${t.url}${t.path}`, {
          method: "GET",
          headers: {
            apikey: t.key,
            Authorization: `Bearer ${t.key}`,
          },
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        });
        await res.body?.cancel?.().catch(() => {});
        return { name: t.name, ok: res.ok, status: res.status, ms: Date.now() - started };
      } catch (err: any) {
        return {
          name: t.name,
          ok: false,
          status: 0,
          ms: Date.now() - started,
          error: err?.message || "fetch_failed",
        };
      }
    })
  );

  lastRunAt = now;
  lastPayload = {
    ok: results.every((r) => r.ok),
    results,
    ts: new Date().toISOString(),
  };

  return NextResponse.json(lastPayload, {
    status: lastPayload.ok ? 200 : 207,
    headers: { "Cache-Control": "no-store" },
  });
}
