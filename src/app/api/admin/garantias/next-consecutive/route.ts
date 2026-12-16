import { NextRequest, NextResponse } from "next/server";
import {
  buildGarantiaBoletaString,
  computeNextGarantiaConsecutive,
  createGarantiasServiceClient,
} from "@/lib/supabase-garantias";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const tipo = searchParams.get("tipo") || "salida_definitiva";
    const categoria = searchParams.get("categoria") || "";

    const client = createGarantiasServiceClient();
    const nextConsecutive = await computeNextGarantiaConsecutive(client);
    const boletaPreview = buildGarantiaBoletaString(tipo, categoria, nextConsecutive);
    const prefix = boletaPreview.replace(/\d+$/, "");

    return NextResponse.json({
      nextConsecutive,
      boletaPreview,
      prefix,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || "Error al calcular consecutivo" }, { status: 500 });
  }
}
