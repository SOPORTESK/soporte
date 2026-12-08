import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const folder = (formData.get("folder") as string) || "attachments";
    const customPath = formData.get("path") as string | null;

    if (!file) {
      return NextResponse.json({ error: "No se proporcionó ningún archivo" }, { status: 400 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json({ error: "Configuración de Supabase incompleta en servidor" }, { status: 500 });
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const safeFolder = folder
      .split("/")
      .map((seg) => seg.trim().replace(/[^a-zA-Z0-9._-]/g, "_"))
      .filter((seg) => seg && seg !== "." && seg !== "..")
      .join("/") || "attachments";

    const cleanName = (file.name || "archivo.bin").replace(/[^a-zA-Z0-9._-]/g, "_");
    const safeCustomPath = customPath
      ? customPath
          .split("/")
          .map((seg) => seg.trim().replace(/[^a-zA-Z0-9._-]/g, "_"))
          .filter((seg) => seg && seg !== "." && seg !== "..")
          .join("/")
      : null;

    const filePath = safeCustomPath || `${safeFolder}/${Date.now()}_${cleanName}`;

    const rawMime = ((formData.get("contentType") as string) || file.type || "").split(";")[0].trim();
    const ext = cleanName.split(".").pop()?.toLowerCase() || "";
    const inferredAudioMime =
      !rawMime || rawMime === "application/octet-stream"
        ? ext === "ogg" || ext === "opus"
          ? "audio/ogg"
          : ext === "m4a"
          ? "audio/mp4"
          : ext === "mp3"
          ? "audio/mpeg"
          : ext === "wav"
          ? "audio/wav"
          : cleanName.startsWith("nota_voz") && ext === "webm"
          ? "audio/webm"
          : ""
        : "";
    const contentType = rawMime || inferredAudioMime || "application/octet-stream";

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const { error: upErr } = await supabase.storage
      .from("attachments")
      .upload(filePath, buffer, {
        contentType,
        cacheControl: "31536000",
        upsert: true,
      });

    if (upErr) {
      return NextResponse.json({ error: upErr.message }, { status: 500 });
    }

    const { data: pubData } = supabase.storage.from("attachments").getPublicUrl(filePath);

    return NextResponse.json({
      success: true,
      url: pubData.publicUrl,
      fileName: file.name,
      fileSize: file.size,
      mediaType: contentType,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Error interno al procesar subida" }, { status: 500 });
  }
}
