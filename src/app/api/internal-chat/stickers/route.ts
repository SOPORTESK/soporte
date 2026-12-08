import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import type { SavedSticker } from "@/lib/internal-chat-types";
import { randomUUID } from "crypto";

export const runtime = "nodejs";

const STICKERS_KEY_PREFIX = "internal_chat_stickers_";
const MAX_SAVED_STICKERS = 120;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 min RAM cache to avoid repeated DB egress

const stickersCache = new Map<string, { data: SavedSticker[]; expires: number }>();

function getStickersSettingKey(email: string): string {
  return `${STICKERS_KEY_PREFIX}${email.trim().toLowerCase().replace(/[^a-z0-9_@.-]/g, "_")}`;
}

function normalizeStickerMediaType(rawType?: string | null, url?: string | null): string {
  const cleaned = String(rawType || "")
    .split(";")[0]
    .trim()
    .toLowerCase()
    .replace(/\+sticker$/i, "");

  if (cleaned.startsWith("video/") || cleaned.startsWith("image/")) {
    return `${cleaned}+sticker`;
  }

  const ext = String(url || "")
    .split("?")[0]
    .split(".")
    .pop()
    ?.toLowerCase();

  if (ext === "mp4") return "video/mp4+sticker";
  if (ext === "webm") return "video/webm+sticker";
  if (ext === "mov") return "video/quicktime+sticker";
  if (ext === "gif") return "image/gif+sticker";
  if (ext === "png") return "image/png+sticker";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg+sticker";
  return "image/webp+sticker";
}

async function loadUserStickers(email: string): Promise<SavedSticker[]> {
  const key = getStickersSettingKey(email);
  const cached = stickersCache.get(key);
  if (cached && Date.now() < cached.expires) {
    return cached.data;
  }

  const service = createServiceClient();
  const { data, error } = await service
    .from("sek_app_settings")
    .select("value")
    .eq("key", key)
    .maybeSingle();

  if (error || !data?.value) {
    stickersCache.set(key, { data: [], expires: Date.now() + CACHE_TTL_MS });
    return [];
  }

  try {
    const parsed = JSON.parse(data.value);
    const list: SavedSticker[] = Array.isArray(parsed) ? parsed : [];
    stickersCache.set(key, { data: list, expires: Date.now() + CACHE_TTL_MS });
    return list;
  } catch {
    stickersCache.set(key, { data: [], expires: Date.now() + CACHE_TTL_MS });
    return [];
  }
}

async function persistUserStickers(email: string, list: SavedSticker[]): Promise<void> {
  const key = getStickersSettingKey(email);
  const service = createServiceClient();
  const trimmed = list.slice(0, MAX_SAVED_STICKERS);

  const { error } = await service.from("sek_app_settings").upsert(
    {
      key,
      value: JSON.stringify(trimmed),
      iv: "none",
      tag: "none",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "key" }
  );

  if (error) throw new Error(error.message);
  stickersCache.set(key, { data: trimmed, expires: Date.now() + CACHE_TTL_MS });
}

export async function GET() {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }

    const stickers = await loadUserStickers(user.email);
    return NextResponse.json({ success: true, stickers });
  } catch (err: any) {
    console.error("[GET /api/internal-chat/stickers] error:", err);
    return NextResponse.json({ error: err?.message || "Error al cargar stickers" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }

    const body = await req.json();
    const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
    if (!rawUrl || (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://") && !rawUrl.startsWith("/api/media-proxy/"))) {
      return NextResponse.json({ error: "URL de sticker inválida" }, { status: 400 });
    }

    const mediaType = normalizeStickerMediaType(body?.mediaType, rawUrl);
    const isVideo = mediaType.startsWith("video/");
    const audioUrl = typeof body?.audioUrl === "string" && body.audioUrl.trim() ? body.audioUrl.trim() : null;
    const hasAudio = Boolean(body?.hasAudio ?? (isVideo || Boolean(audioUrl)));
    const label =
      (typeof body?.label === "string" && body.label.trim().slice(0, 48)) ||
      (isVideo ? "Sticker animado" : "Sticker");
    const emoji = typeof body?.emoji === "string" ? body.emoji.trim().slice(0, 8) : undefined;

    const existing = await loadUserStickers(user.email);
    const prevMatch = existing.find((s) => s.url === rawUrl || (body?.id && s.id === body.id));

    const sticker: SavedSticker = {
      id: prevMatch?.id || `stk_${Date.now()}_${randomUUID().slice(0, 6)}`,
      url: rawUrl,
      mediaType,
      label,
      ...(emoji ? { emoji } : prevMatch?.emoji ? { emoji: prevMatch.emoji } : {}),
      hasAudio,
      audioUrl: audioUrl !== null ? audioUrl : prevMatch?.audioUrl || null,
      createdAt: prevMatch?.createdAt || new Date().toISOString(),
    };

    const next = [
      sticker,
      ...existing.filter((s) => s.id !== sticker.id && s.url !== sticker.url),
    ].slice(0, MAX_SAVED_STICKERS);

    await persistUserStickers(user.email, next);

    return NextResponse.json({ success: true, sticker, stickers: next });
  } catch (err: any) {
    console.error("[POST /api/internal-chat/stickers] error:", err);
    return NextResponse.json({ error: err?.message || "Error al guardar sticker" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user?.email) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }

    const idParam = req.nextUrl.searchParams.get("id");
    const urlParam = req.nextUrl.searchParams.get("url");
    let targetId = idParam || "";
    let targetUrl = urlParam || "";

    if (!targetId && !targetUrl) {
      const body = await req.json().catch(() => ({}));
      targetId = typeof body?.id === "string" ? body.id : "";
      targetUrl = typeof body?.url === "string" ? body.url : "";
    }

    if (!targetId && !targetUrl) {
      return NextResponse.json({ error: "id o url requerido" }, { status: 400 });
    }

    const existing = await loadUserStickers(user.email);
    const next = existing.filter((s) => {
      if (targetId && s.id === targetId) return false;
      if (targetUrl && s.url === targetUrl) return false;
      return true;
    });

    await persistUserStickers(user.email, next);
    return NextResponse.json({ success: true, stickers: next });
  } catch (err: any) {
    console.error("[DELETE /api/internal-chat/stickers] error:", err);
    return NextResponse.json({ error: err?.message || "Error al eliminar sticker" }, { status: 500 });
  }
}
