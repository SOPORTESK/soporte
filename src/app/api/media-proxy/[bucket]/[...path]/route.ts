import "@/lib/dns-boost";
import { NextRequest, NextResponse } from "next/server";
import { ALLOWED_MEDIA_BUCKETS } from "@/lib/media-proxy";
import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import os from "os";

export const runtime = "nodejs";

const MAX_DISK_FILE_BYTES = 50 * 1024 * 1024; // 50 MB cached on Oracle local disk (covers videos, PDFs, audio, images)
const MAX_RAM_FILE_BYTES = 2 * 1024 * 1024; // Keep small hot files (<=2 MB) in RAM for instant hits
const ONE_YEAR_IMMUTABLE = "public, max-age=31536000, s-maxage=31536000, immutable";
const RAM_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours in RAM
const DISK_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days on Oracle disk (1 download from Supabase per file)
const MAX_RAM_ENTRIES = 60;
const MAX_RAM_TOTAL_BYTES = 36 * 1024 * 1024; // 36 MB RAM cap (safe for 1 GB Micro VM)
const MAX_DISK_TOTAL_BYTES = 1500 * 1024 * 1024; // 1.5 GB disk cap on Oracle
const DISK_CACHE_DIR = process.env.MEDIA_CACHE_DIR || path.join(os.tmpdir(), "sek-media-cache");

type MediaMeta = {
  contentType: string;
  etag?: string | null;
  contentDisposition?: string | null;
  size: number;
  ts: number;
};

type MediaCacheItem = MediaMeta & {
  buf: Buffer;
};

type DiskCacheHit = MediaMeta & {
  binPath: string;
};

const globalMediaState = globalThis as unknown as {
  __sekMediaProxyCache?: Map<string, MediaCacheItem>;
  __sekMediaInFlight?: Map<string, Promise<DiskCacheHit | MediaCacheItem | { errorStatus: number } | { redirect: true }>>;
  __sekMediaDiskWrites?: number;
  __sekMediaDirReady?: Promise<void>;
};

function getMediaCache(): Map<string, MediaCacheItem> {
  if (!globalMediaState.__sekMediaProxyCache) {
    globalMediaState.__sekMediaProxyCache = new Map();
  }
  return globalMediaState.__sekMediaProxyCache;
}

function getInFlightMap() {
  if (!globalMediaState.__sekMediaInFlight) {
    globalMediaState.__sekMediaInFlight = new Map();
  }
  return globalMediaState.__sekMediaInFlight;
}

function ensureCacheDir(): Promise<void> {
  if (!globalMediaState.__sekMediaDirReady) {
    globalMediaState.__sekMediaDirReady = fs.mkdir(DISK_CACHE_DIR, { recursive: true }).then(() => undefined);
  }
  return globalMediaState.__sekMediaDirReady;
}

function diskPathsForKey(key: string) {
  const hash = createHash("sha256").update(key).digest("hex");
  return {
    binPath: path.join(DISK_CACHE_DIR, `${hash}.bin`),
    metaPath: path.join(DISK_CACHE_DIR, `${hash}.meta.json`),
  };
}

function getRamCachedMedia(key: string): MediaCacheItem | null {
  const cache = getMediaCache();
  const item = cache.get(key);
  if (!item) return null;
  if (Date.now() - item.ts > RAM_CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, item);
  return item;
}

function setRamCachedMedia(key: string, item: MediaCacheItem) {
  if (item.buf.byteLength > MAX_RAM_FILE_BYTES) return;
  const cache = getMediaCache();
  if (cache.has(key)) cache.delete(key);
  cache.set(key, item);

  let totalBytes = 0;
  cache.forEach((v) => {
    totalBytes += v.buf.byteLength;
  });

  while (cache.size > MAX_RAM_ENTRIES || totalBytes > MAX_RAM_TOTAL_BYTES) {
    const oldestKey = cache.keys().next().value;
    if (!oldestKey) break;
    const evicted = cache.get(oldestKey);
    cache.delete(oldestKey);
    if (evicted) totalBytes -= evicted.buf.byteLength;
  }
}

async function getDiskCachedMedia(key: string): Promise<DiskCacheHit | null> {
  try {
    const { binPath, metaPath } = diskPathsForKey(key);
    const [metaRaw, stat] = await Promise.all([fs.readFile(metaPath, "utf8"), fs.stat(binPath)]);
    const meta = JSON.parse(metaRaw) as MediaMeta;
    if (!meta || typeof meta.size !== "number" || stat.size !== meta.size) return null;
    if (Date.now() - meta.ts > DISK_CACHE_TTL_MS) return null;
    return { ...meta, binPath };
  } catch {
    return null;
  }
}

async function pruneDiskCacheIfNeeded() {
  try {
    const entries = await fs.readdir(DISK_CACHE_DIR);
    const binFiles: { binPath: string; metaPath: string; size: number; mtimeMs: number }[] = [];
    let total = 0;
    for (const name of entries) {
      if (!name.endsWith(".bin")) continue;
      const binPath = path.join(DISK_CACHE_DIR, name);
      const metaPath = binPath.replace(/\.bin$/, ".meta.json");
      try {
        const st = await fs.stat(binPath);
        total += st.size;
        binFiles.push({ binPath, metaPath, size: st.size, mtimeMs: st.mtimeMs });
      } catch {
        // ignore race
      }
    }
    if (total <= MAX_DISK_TOTAL_BYTES) return;
    binFiles.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const target = Math.floor(MAX_DISK_TOTAL_BYTES * 0.8);
    for (const f of binFiles) {
      if (total <= target) break;
      await fs.unlink(f.binPath).catch(() => {});
      await fs.unlink(f.metaPath).catch(() => {});
      total -= f.size;
    }
  } catch {
    // non-fatal
  }
}

async function writeDiskCachedMedia(key: string, buf: Buffer, meta: MediaMeta): Promise<DiskCacheHit | null> {
  try {
    await ensureCacheDir();
    const { binPath, metaPath } = diskPathsForKey(key);
    const tmpBin = `${binPath}.${process.pid}.${Date.now()}.tmp`;
    const tmpMeta = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpBin, buf);
    await fs.writeFile(tmpMeta, JSON.stringify(meta), "utf8");
    await fs.rename(tmpBin, binPath);
    await fs.rename(tmpMeta, metaPath);

    globalMediaState.__sekMediaDiskWrites = (globalMediaState.__sekMediaDiskWrites || 0) + 1;
    if (globalMediaState.__sekMediaDiskWrites % 25 === 0) {
      pruneDiskCacheIfNeeded().catch(() => {});
    }
    return { ...meta, binPath };
  } catch (err) {
    console.warn("[media-proxy] disk cache write skipped:", err);
    return null;
  }
}

function buildBaseHeaders(meta: MediaMeta, cacheSource: string): Record<string, string> {
  const baseHeaders: Record<string, string> = {
    "Content-Type": meta.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": ONE_YEAR_IMMUTABLE,
    "CDN-Cache-Control": "public, max-age=31536000, immutable",
    "Vercel-CDN-Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "X-Media-Cache": cacheSource,
    Vary: "Accept-Encoding",
  };
  if (meta.etag) baseHeaders["ETag"] = meta.etag;
  if (meta.contentDisposition) baseHeaders["Content-Disposition"] = meta.contentDisposition;
  return baseHeaders;
}

function parseRange(rangeHeader: string | null, total: number): { start: number; end: number } | null {
  if (!rangeHeader || total <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;
  let start = match[1] ? parseInt(match[1], 10) : 0;
  let end = match[2] ? parseInt(match[2], 10) : total - 1;
  if (!match[1] && match[2]) {
    const suffixLen = parseInt(match[2], 10);
    start = Math.max(0, total - suffixLen);
    end = total - 1;
  }
  if (isNaN(start) || isNaN(end) || start < 0 || start >= total) return null;
  end = Math.min(end, total - 1);
  if (end < start) return null;
  return { start, end };
}

function buildMediaResponse(item: MediaCacheItem, rangeHeader: string | null, cacheSource = "RAM"): NextResponse {
  const total = item.buf.byteLength;
  const baseHeaders = buildBaseHeaders(item, cacheSource);
  const range = parseRange(rangeHeader, total);

  if (range) {
    const slice = item.buf.subarray(range.start, range.end + 1);
    return new NextResponse(new Uint8Array(slice), {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${range.start}-${range.end}/${total}`,
        "Content-Length": String(slice.byteLength),
      },
    });
  }

  return new NextResponse(new Uint8Array(item.buf), {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Length": String(total),
    },
  });
}

async function buildDiskMediaResponse(hit: DiskCacheHit, rangeHeader: string | null): Promise<NextResponse> {
  const total = hit.size;
  const baseHeaders = buildBaseHeaders(hit, "DISK");
  const range = parseRange(rangeHeader, total);

  if (range) {
    const length = range.end - range.start + 1;
    const chunk = Buffer.allocUnsafe(length);
    const fh = await fs.open(hit.binPath, "r");
    try {
      const { bytesRead } = await fh.read(chunk, 0, length, range.start);
      const slice = chunk.subarray(0, bytesRead);
      return new NextResponse(new Uint8Array(slice), {
        status: 206,
        headers: {
          ...baseHeaders,
          "Content-Range": `bytes ${range.start}-${range.start + bytesRead - 1}/${total}`,
          "Content-Length": String(bytesRead),
        },
      });
    } finally {
      await fh.close();
    }
  }

  const buf = await fs.readFile(hit.binPath);
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Length": String(buf.byteLength),
    },
  });
}

function sanitizePathSegments(segments: string[] | undefined): string[] | null {
  if (!Array.isArray(segments) || segments.length === 0) return null;
  const cleaned: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || seg.includes("\\") || seg.includes("\0")) {
      return null;
    }
    if (seg.includes("/") || seg.includes("..")) {
      return null;
    }
    cleaned.push(encodeURIComponent(seg));
  }
  return cleaned;
}

export async function GET(
  req: NextRequest,
  { params }: { params: { bucket: string; path: string[] } }
) {
  const bucket = (params?.bucket || "").trim();
  if (!ALLOWED_MEDIA_BUCKETS.has(bucket)) {
    return NextResponse.json({ error: "Invalid bucket" }, { status: 400 });
  }

  const safeSegments = sanitizePathSegments(params?.path);
  if (!safeSegments) {
    return NextResponse.json({ error: "Invalid object path" }, { status: 400 });
  }

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/+$/, "");
  if (!supabaseUrl) {
    return NextResponse.json({ error: "Storage URL not configured" }, { status: 500 });
  }

  const search = req.nextUrl.search || "";
  const joinedPath = safeSegments.join("/");
  const upstreamUrl = `${supabaseUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${joinedPath}${search}`;
  const cacheKey = `${bucket}/${joinedPath}${search}`;
  const rangeHeader = req.headers.get("range");

  // 1. Hot RAM hit
  const ramCached = getRamCachedMedia(cacheKey);
  if (ramCached) {
    return buildMediaResponse(ramCached, rangeHeader, "RAM");
  }

  // 2. Persistent Oracle disk hit (serves images, audio, PDFs AND video byte-ranges at 0 Supabase egress)
  const diskCached = await getDiskCachedMedia(cacheKey);
  if (diskCached) {
    try {
      if (diskCached.size <= MAX_RAM_FILE_BYTES && !rangeHeader) {
        const buf = await fs.readFile(diskCached.binPath);
        const ramItem: MediaCacheItem = {
          buf,
          contentType: diskCached.contentType,
          etag: diskCached.etag,
          contentDisposition: diskCached.contentDisposition,
          size: diskCached.size,
          ts: Date.now(),
        };
        setRamCachedMedia(cacheKey, ramItem);
        return buildMediaResponse(ramItem, rangeHeader, "DISK");
      }
      return await buildDiskMediaResponse(diskCached, rangeHeader);
    } catch {
      // fall through to upstream if file vanished mid-read
    }
  }

  // 3. Deduplicated single upstream fetch from Supabase Storage, then persist to Oracle disk
  const inFlight = getInFlightMap();
  let pending = inFlight.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const upstreamRes = await fetch(upstreamUrl, {
        method: "GET",
        headers: { "Accept-Encoding": "identity" },
      });

      if (!upstreamRes.ok) {
        await upstreamRes.body?.cancel?.().catch(() => {});
        return { errorStatus: upstreamRes.status };
      }

      const declaredLength = Number(upstreamRes.headers.get("content-length") || "0");
      if (Number.isFinite(declaredLength) && declaredLength > MAX_DISK_FILE_BYTES) {
        await upstreamRes.body?.cancel?.().catch(() => {});
        return { redirect: true as const };
      }

      const buf = Buffer.from(await upstreamRes.arrayBuffer());
      if (buf.byteLength > MAX_DISK_FILE_BYTES) {
        return { redirect: true as const };
      }

      let contentType = upstreamRes.headers.get("content-type") || "application/octet-stream";
      if (contentType.toLowerCase().includes("text/html")) {
        contentType = "application/octet-stream";
      }

      const meta: MediaMeta = {
        contentType,
        etag: upstreamRes.headers.get("etag"),
        contentDisposition: upstreamRes.headers.get("content-disposition"),
        size: buf.byteLength,
        ts: Date.now(),
      };

      const diskHit = await writeDiskCachedMedia(cacheKey, buf, meta);
      if (buf.byteLength <= MAX_RAM_FILE_BYTES) {
        const ramItem: MediaCacheItem = { ...meta, buf };
        setRamCachedMedia(cacheKey, ramItem);
        return ramItem;
      }
      if (diskHit) return diskHit;
      return { ...meta, buf };
    })().finally(() => {
      inFlight.delete(cacheKey);
    });
    inFlight.set(cacheKey, pending);
  }

  try {
    const result = await pending;
    if ("errorStatus" in result) {
      return NextResponse.json(
        { error: "Upstream media error", status: result.errorStatus },
        {
          status: result.errorStatus,
          headers: { "Cache-Control": "public, max-age=60" },
        }
      );
    }
    if ("redirect" in result) {
      return NextResponse.redirect(upstreamUrl, {
        status: 307,
        headers: {
          "Cache-Control": "public, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if ("buf" in result) {
      return buildMediaResponse(result, rangeHeader, "MISS");
    }
    return await buildDiskMediaResponse(result, rangeHeader);
  } catch (err) {
    console.warn("[media-proxy] fetch failed:", err);
    return NextResponse.json(
      { error: "Media fetch failed" },
      {
        status: 502,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
