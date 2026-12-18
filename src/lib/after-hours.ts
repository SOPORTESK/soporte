import { formatHolidayMessage, getDateStrCR, type HolidayItem } from "@/lib/cr-holidays";

export type AfterHoursMode = "normal" | "holidays" | "holiday_season";

export interface AfterHoursConfig {
  enabled: boolean;
  mode: AfterHoursMode;
  message: string;
  seasonal_message: string;
  seasonal_start: string | null;
  seasonal_end: string | null;
}

export const DEFAULT_AFTER_HOURS_MSG =
  "Gracias por contactarnos.\n\nEn este momento nos encontramos fuera de nuestro horario de atención.\n\nLe invitamos a comunicarse con nosotros en nuestro horario de servicio, de lunes a viernes, de 7:30 a. m. a 5:00 p. m.";

export const DEFAULT_SEASONAL_CLOSURE_MSG =
  "Gracias por contactarnos.\n\nEn este momento nos encontramos cerrados por motivo de cierre de temporada festiva.\n\nCon gusto le atenderemos nuevamente a nuestro regreso, en nuestro horario habitual de lunes a viernes, de 7:30 a. m. a 5:00 p. m.";

export const DEFAULT_AFTER_HOURS_CONFIG: AfterHoursConfig = {
  enabled: false,
  mode: "normal",
  message: DEFAULT_AFTER_HOURS_MSG,
  seasonal_message: DEFAULT_SEASONAL_CLOSURE_MSG,
  seasonal_start: null,
  seasonal_end: null,
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function sanitizeDateOpt(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.trim() : "";
  return DATE_RE.test(s) ? s : null;
}

export function normalizeAfterHoursConfig(raw: any): AfterHoursConfig {
  const mode: AfterHoursMode =
    raw?.mode === "holiday_season"
      ? "holiday_season"
      : raw?.mode === "holidays"
        ? "holidays"
        : "normal";
  const message =
    typeof raw?.message === "string" && raw.message.trim()
      ? raw.message.trim()
      : DEFAULT_AFTER_HOURS_MSG;
  const seasonalMessage =
    typeof raw?.seasonal_message === "string" && raw.seasonal_message.trim()
      ? raw.seasonal_message.trim()
      : DEFAULT_SEASONAL_CLOSURE_MSG;
  let seasonalStart = sanitizeDateOpt(raw?.seasonal_start);
  let seasonalEnd = sanitizeDateOpt(raw?.seasonal_end);

  if (seasonalStart && seasonalEnd && seasonalEnd < seasonalStart) {
    [seasonalStart, seasonalEnd] = [seasonalEnd, seasonalStart];
  }

  return {
    enabled: Boolean(raw?.enabled),
    mode,
    message,
    seasonal_message: seasonalMessage,
    seasonal_start: seasonalStart,
    seasonal_end: seasonalEnd,
  };
}

/**
 * Determina si el cierre por rango de fechas de temporada festiva aplica en la fecha CR dada.
 * Requiere al menos una fecha (Desde o Hasta) para no cerrar días hábiles normales por accidente.
 * Si Desde/Hasta están vacíos, el modo "holiday_season" aplica únicamente en los feriados /
 * fechas especiales configurados en Horario Operativo.
 */
export function isSeasonalClosureActiveToday(
  cfg: AfterHoursConfig,
  todayCR: string = getDateStrCR()
): boolean {
  if (cfg.mode !== "holiday_season") return false;
  if (!cfg.seasonal_start && !cfg.seasonal_end) return false;
  if (cfg.seasonal_start && todayCR < cfg.seasonal_start) return false;
  if (cfg.seasonal_end && todayCR > cfg.seasonal_end) return false;
  return true;
}

/**
 * Selecciona la plantilla correcta cuando el día actual coincide con un feriado o fecha especial activo.
 * - "holidays": usa siempre la plantilla de feriados con {feriado}.
 * - "normal" o "holiday_season" (sin rango activo): fechas ESPECIAL (isCustom) usan seasonal_message
 *   y los feriados de ley (OBLIGATORIO / NO OBLIG.) usan la plantilla de feriados con {feriado}.
 */
export function resolveHolidayReplyMessage(
  cfg: AfterHoursConfig,
  holiday: Pick<HolidayItem, "name" | "isCustom">,
  holidayTemplate?: string | null
): string {
  if (cfg.mode === "holidays") {
    return formatHolidayMessage(holidayTemplate, holiday.name);
  }
  if (holiday.isCustom) {
    return cfg.seasonal_message;
  }
  return formatHolidayMessage(holidayTemplate, holiday.name);
}

const g = globalThis as typeof globalThis & {
  __sekAfterHoursCache?: { config: AfterHoursConfig; ts: number };
};

export function getCachedAfterHoursConfig(): { config: AfterHoursConfig; ts: number } | undefined {
  return g.__sekAfterHoursCache;
}

export function setCachedAfterHoursConfig(config: AfterHoursConfig): void {
  g.__sekAfterHoursCache = { config, ts: Date.now() };
}

export function clearCachedAfterHoursConfig(): void {
  g.__sekAfterHoursCache = undefined;
}

export async function getAfterHoursConfigServer(
  supabase: any,
  ttlMs: number = 60_000
): Promise<AfterHoursConfig> {
  const cached = getCachedAfterHoursConfig();
  if (cached && Date.now() - cached.ts < ttlMs) {
    return cached.config;
  }
  try {
    const { data: settingRow } = await supabase
      .from("sek_app_settings")
      .select("value")
      .eq("key", "after_hours_config")
      .maybeSingle();

    if (settingRow?.value) {
      const parsed =
        typeof settingRow.value === "string"
          ? JSON.parse(settingRow.value)
          : settingRow.value;
      if (parsed) {
        const res = normalizeAfterHoursConfig(parsed);
        setCachedAfterHoursConfig(res);
        return res;
      }
    }
  } catch {
    // Fallback al caché previo o valores por defecto
  }
  return cached?.config || { ...DEFAULT_AFTER_HOURS_CONFIG };
}

