import { createClient as createSupabaseClient } from "@supabase/supabase-js";

const GARANTIAS_URL = process.env.NEXT_PUBLIC_GARANTIAS_SUPABASE_URL || "https://syngvbgelcfyunjggpwo.supabase.co";
const GARANTIAS_ANON = process.env.NEXT_PUBLIC_GARANTIAS_SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN5bmd2YmdlbGNmeXVuamdncHdvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY3MDkyNDIsImV4cCI6MjEwMjI4NTI0Mn0.4_w_wLY1O-PSik2HfbiStDhLG_JFszZEwLgpXQ3GlVw";
const GARANTIAS_SERVICE = process.env.GARANTIAS_SUPABASE_SERVICE_ROLE_KEY || GARANTIAS_ANON;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let singletonGarantiasServiceClient: any = null;

/** Cliente para operaciones de Garantías en servidor */
export function createGarantiasServiceClient() {
  if (!singletonGarantiasServiceClient) {
    singletonGarantiasServiceClient = createSupabaseClient(GARANTIAS_URL, GARANTIAS_SERVICE || GARANTIAS_ANON, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return singletonGarantiasServiceClient as ReturnType<typeof createSupabaseClient<any>>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let singletonGarantiasClient: any = null;

  /** Cliente público/anónimo para Garantías (Singleton para evitar múltiples GoTrueClient) */
export function createGarantiasClient() {
  if (typeof window !== "undefined") {
    if (!singletonGarantiasClient) {
      singletonGarantiasClient = createSupabaseClient(GARANTIAS_URL, GARANTIAS_ANON);
    }
    return singletonGarantiasClient as ReturnType<typeof createSupabaseClient<any>>;
  }
  return createSupabaseClient(GARANTIAS_URL, GARANTIAS_ANON);
}

/** Columnas reales aceptadas al escribir en la tabla central `garantias` */
export const ALLOWED_GARANTIAS_WRITE_COLUMNS = new Set([
  "tipo",
  "categoria",
  "motivo",
  "ticket",
  "sede",
  "nombre",
  "factura",
  "cantidad",
  "fecha_compra",
  "marca",
  "serie",
  "numero_serie",
  "descripcion",
  "falla",
  "registrado_por",
  "estatus",
  "observaciones",
  "seguimiento",
  "articulos_adicionales",
  "excluir_rma",
  "ticket_rma",
  "fecha_rma",
  "serie_fabrica",
  "dev",
  "fecha_dev",
  "factura_salida",
  "fecha_aprobacion",
  "usuario_id",
  "usuario_nombre",
]);

export function sanitizeGarantiasPayload(
  input: Record<string, any> | null | undefined,
  options?: { allowBoletaEdit?: boolean }
): Record<string, any> {
  const out: Record<string, any> = {};
  if (!input || typeof input !== "object") return out;
  for (const [key, val] of Object.entries(input)) {
    if (val === undefined) continue;
    if (
      ALLOWED_GARANTIAS_WRITE_COLUMNS.has(key) ||
      (options?.allowBoletaEdit && (key === "boleta" || key === "numero_consecutivo"))
    ) {
      out[key] = val;
    }
  }
  return out;
}

export type GarantiaRecord = {
  id: string | number;
  boleta?: string | null;
  numero_consecutivo?: number | null;
  tipo?: string | null; // "salida_definitiva" | "salida_temporal"
  categoria?: string | null;
  motivo?: string | null;
  ticket?: string | null;
  sede?: string | null;
  nombre?: string | null; // Nombre cliente
  factura?: string | null;
  cantidad?: number | null;
  fecha_compra?: string | null;
  marca?: string | null;
  serie?: string | null; // Código de artículo o modelo
  numero_serie?: string | null; // Número de serie del equipo
  descripcion?: string | null;
  falla?: string | null;
  fecha_creacion?: string | null;
  fecha_modificacion?: string | null;
  registrado_por?: string | null;
  modificado_por?: string | null;
  estatus?: string | null;
  // Campos RMA
  ticket_rma?: string | null;
  fecha_rma?: string | null;
  serie_fabrica?: string | null;
  excluir_rma?: boolean | null;
  dev?: string | null;
  fecha_dev?: string | null;
  factura_salida?: string | null;
  articulos_adicionales?: string | null;
  observaciones?: string | null;
  seguimiento?: string | null;
  usuario_id?: string | null;
  historial?: Array<{
    fecha: string;
    usuario?: string;
    cambios?: Record<string, unknown>;
    nota?: string;
    estatus_anterior?: string;
    estatus_nuevo?: string;
  }> | null;
};

/** Lee la totalidad de filas de `garantias` paginando de 1000 en 1000 para evitar truncamiento de PostgREST */
export async function fetchAllGarantiasRecords<T = GarantiaRecord>(
  client: ReturnType<typeof createGarantiasServiceClient>,
  selectCols = "*",
  orderBy = "fecha_creacion"
): Promise<T[]> {
  const rows: T[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await client
      .from("garantias")
      .select(selectCols)
      .order(orderBy, { ascending: false })
      .range(offset, offset + 999);
    if (error) throw new Error(`lectura de garantías: ${error.message}`);
    if (!data || data.length === 0) break;
    rows.push(...(data as T[]));
    if (data.length < 1000) break;
    offset += 1000;
  }
  return rows;
}

/** Calcula el prefijo oficial de boleta idéntico al sistema original */
export function buildGarantiaBoletaString(tipo: string, categoria: string, num: number): string {
  let p = tipo === "salida_definitiva" ? "G" : tipo === "salida_temporal" ? "T" : "";
  const esNC = String(categoria || "").toLowerCase().includes("nota_credito");
  if (esNC) p = p ? p + "NC" : "NC";
  return p ? `${p}${num}` : String(num);
}

/** Variantes posibles de boleta para un mismo número consecutivo en ambos sistemas */
export function getBoletaVariantsForConsecutive(num: number): string[] {
  return [String(num), `G${num}`, `T${num}`, `GNC${num}`, `TNC${num}`, `NC${num}`];
}

/** Calcula el siguiente consecutivo único leyendo tanto numero_consecutivo como boleta */
export async function computeNextGarantiaConsecutive(
  client: ReturnType<typeof createGarantiasServiceClient>
): Promise<number> {
  const [{ data: byConsec, error: cErr }, { data: byRecent, error: rErr }] = await Promise.all([
    client
      .from("garantias")
      .select("boleta, numero_consecutivo")
      .lt("numero_consecutivo", 200000)
      .order("numero_consecutivo", { ascending: false })
      .limit(80),
    client
      .from("garantias")
      .select("boleta, numero_consecutivo")
      .order("fecha_creacion", { ascending: false })
      .limit(120),
  ]);

  if (cErr && rErr) {
    throw new Error(cErr.message || rErr.message);
  }

  let maxNum = 29178;
  const combined = [...(byConsec || []), ...(byRecent || [])];
  for (const r of combined) {
    const numCol = Number((r as any)?.numero_consecutivo || 0);
    if (Number.isFinite(numCol) && numCol > maxNum && numCol < 200000) {
      maxNum = numCol;
    }
    const rawBol = String((r as any)?.boleta || "").trim();
    if (/^(GNC|TNC|G|T|NC)/i.test(rawBol)) {
      const m = rawBol.match(/(\d+)$/);
      const parsed = m ? parseInt(m[1], 10) : 0;
      if (parsed > maxNum && parsed < 200000) {
        maxNum = parsed;
      }
    }
  }

  return maxNum + 1;
}
