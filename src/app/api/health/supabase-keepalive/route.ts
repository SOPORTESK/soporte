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

function getCandidates(): KeepAliveTarget[] {
  return [
    {
      name: "principal",
      url: (process.env.NEXT_PUBLIC_SUPABASE_URL || "https://kzcyxeracvfxynddyjld.supabase.co").replace(/\/+$/, ""),
      key:
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt6Y3l4ZXJhY3ZmeHluZGR5amxkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU1MTE5NTQsImV4cCI6MjA5MTA4Nzk1NH0.DvEnK-g5rMxzFec4Fl3rJ5VDYVJ7-ua9ssqf3s-QKtU",
      path: "/rest/v1/sek_app_settings?select=key&limit=1",
    },
    {
      name: "garantias",
      url: (process.env.NEXT_PUBLIC_GARANTIAS_SUPABASE_URL || "https://syngvbgelcfyunjggpwo.supabase.co").replace(/\/+$/, ""),
      key:
        process.env.GARANTIAS_SUPABASE_SERVICE_ROLE_KEY ||
        process.env.NEXT_PUBLIC_GARANTIAS_SUPABASE_ANON_KEY ||
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN5bmd2YmdlbGNmeXVuamdncHdvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY3MDkyNDIsImV4cCI6MjEwMjI4NTI0Mn0.4_w_wLY1O-PSik2HfbiStDhLG_JFszZEwLgpXQ3GlVw",
      path: "/rest/v1/garantias?select=id&limit=1",
    },
    {
      name: "hr",
      url: (process.env.HR_SUPABASE_URL || "").replace(/\/+$/, ""),
      key: process.env.HR_SUPABASE_SERVICE_ROLE_KEY || process.env.HR_SUPABASE_ANON_KEY || "",
      path: "/rest/v1/perfiles?select=email&limit=1",
    },
    {
      name: "flowmetrics",
      url: (process.env.FLOWMETRICS_SUPABASE_URL || "https://xargzsvwrlmntnwqyloz.supabase.co").replace(/\/+$/, ""),
      key:
        process.env.FLOWMETRICS_SUPABASE_SERVICE_KEY ||
        process.env.FLOWMETRICS_SUPABASE_ANON_KEY ||
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhhcmd6c3Z3cmxtbnRud3F5bG96Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0OTQwMjAsImV4cCI6MjEwMjA3MDAyMH0.htcGm2KwaY77M1t2pRErp-D9RS7kqo76IGhqIsW4d8I",
      path: "/rest/v1/activity_logs?select=id&limit=1",
    },
  ];
}

export async function GET() {
  const now = Date.now();
  if (lastPayload && now - lastRunAt < COOLDOWN_MS) {
    return NextResponse.json(
      { ...lastPayload, cached: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const candidates = getCandidates();
  const targets = candidates.filter((t) => Boolean(t.url && t.key));
  const skipped = candidates.filter((t) => !(t.url && t.key)).map((t) => t.name);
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
    skipped,
    ts: new Date().toISOString(),
  };

  return NextResponse.json(lastPayload, {
    status: lastPayload.ok ? 200 : 207,
    headers: { "Cache-Control": "no-store" },
  });
}
