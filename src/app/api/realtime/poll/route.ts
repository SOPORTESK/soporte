import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getOracleEventsSince } from "@/lib/oracle-realtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sinceSeq = Number(req.nextUrl.searchParams.get("since") || "0") || 0;
  const sinceTs = Number(req.nextUrl.searchParams.get("sinceTs") || "0") || 0;
  const clientBootId = req.nextUrl.searchParams.get("bootId") || undefined;
  const { events, latestSeq, bootId, serverTs } = getOracleEventsSince(
    sinceSeq,
    sinceTs,
    clientBootId
  );

  return NextResponse.json(
    { ok: true, events, latestSeq, bootId, ts: serverTs },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}
