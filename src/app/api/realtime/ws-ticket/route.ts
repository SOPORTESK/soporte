import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { issueOracleWsTicket } from "@/lib/oracle-realtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const ticket = issueOracleWsTicket(user.email);
    return NextResponse.json(
      { ok: true, ticket },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } }
    );
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Failed to issue ticket" }, { status: 500 });
  }
}
