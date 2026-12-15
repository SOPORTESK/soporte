import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { getOracleBootId } from "@/lib/oracle-realtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

let cachedBuildId: string | null = null;

function resolveBuildId(): string {
  if (cachedBuildId) return cachedBuildId;
  try {
    const buildIdPath = path.join(process.cwd(), ".next", "BUILD_ID");
    if (fs.existsSync(buildIdPath)) {
      const id = fs.readFileSync(buildIdPath, "utf8").trim();
      if (id) {
        cachedBuildId = id;
        return id;
      }
    }
  } catch {}
  cachedBuildId = getOracleBootId();
  return cachedBuildId;
}

export async function GET() {
  return NextResponse.json(
    {
      buildId: resolveBuildId(),
      bootId: getOracleBootId(),
      ts: Date.now(),
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}
