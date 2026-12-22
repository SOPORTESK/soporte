import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { getOracleBootId } from "@/lib/oracle-realtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

let cachedBuildId: string | null = null;
let cachedMeta: {
  appName: string;
  version: string;
  commit: string;
  nextVersion: string;
  nodeVersion: string;
} | null = null;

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

function resolveCommitShort(): string {
  try {
    const gitDir = path.join(process.cwd(), ".git");
    const headPath = path.join(gitDir, "HEAD");
    if (!fs.existsSync(headPath)) return "unknown";
    const head = fs.readFileSync(headPath, "utf8").trim();
    if (head.startsWith("ref:")) {
      const refRel = head.slice(4).trim();
      const refPath = path.join(gitDir, refRel);
      if (fs.existsSync(refPath)) {
        return fs.readFileSync(refPath, "utf8").trim().slice(0, 7);
      }
      const packedPath = path.join(gitDir, "packed-refs");
      if (fs.existsSync(packedPath)) {
        const lines = fs.readFileSync(packedPath, "utf8").split(/\r?\n/);
        const hit = lines.find((l) => l.endsWith(` ${refRel}`));
        if (hit) return hit.split(" ")[0].slice(0, 7);
      }
      return "unknown";
    }
    return head.slice(0, 7);
  } catch {
    return "unknown";
  }
}

function resolveAppMeta() {
  if (cachedMeta) return cachedMeta;
  let version = "0.0.0";
  let nextVersion = "14";
  try {
    const pkgPath = path.join(process.cwd(), "package.json");
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      if (pkg?.version) version = String(pkg.version);
      if (pkg?.dependencies?.next) {
        nextVersion = String(pkg.dependencies.next).replace(/^[\^~]/, "");
      }
    }
  } catch {}

  cachedMeta = {
    appName: "Soporte Sekunet",
    version,
    commit: resolveCommitShort(),
    nextVersion,
    nodeVersion: process.version,
  };
  return cachedMeta;
}

export async function GET() {
  const meta = resolveAppMeta();
  return NextResponse.json(
    {
      buildId: resolveBuildId(),
      bootId: getOracleBootId(),
      appName: meta.appName,
      version: meta.version,
      commit: meta.commit,
      nextVersion: meta.nextVersion,
      nodeVersion: meta.nodeVersion,
      uptimeSeconds: Math.floor(process.uptime()),
      ts: Date.now(),
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}
