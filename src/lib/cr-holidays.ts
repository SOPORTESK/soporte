export interface HolidayItem {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
  enabled: boolean; // true = feriado cerrado (no laboral); false = desactivado (se trabaja)
  mandatory: boolean; // true = pago obligatorio, false = pago no obligatorio
  isCustom?: boolean;
}

export const DEFAULT_HOLIDAY_MESSAGE =
  "Gracias por contactarnos.\n\nHoy nos encontramos cerrados por motivo del feriado ({feriado}).\n\nCon gusto le atenderemos en nuestro próximo día hábil, en horario regular de lunes a viernes, de 7:30 a. m. a 5:00 p. m.";

export function formatHolidayMessage(template: string | null | undefined, holidayName: string): string {
  const raw = String(template || "").trim() || DEFAULT_HOLIDAY_MESSAGE;
  return raw.replace(/\{feriado\}/gi, holidayName);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Calcula Domingo de Pascua gregoriano (algoritmo Meeus/Jones/Butcher)
 * para derivar Jueves Santo (-3 días) y Viernes Santo (-2 días) cada año.
 */
export function getEasterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { month, day };
}

function formatUTCDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getDateStrCR(refDate: Date = new Date()): string {
  try {
    return refDate.toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
  } catch {
    const shifted = new Date(refDate.getTime() - 6 * 3600 * 1000);
    return formatUTCDate(shifted);
  }
}

export function getCurrentYearCR(refDate: Date = new Date()): number {
  const str = getDateStrCR(refDate);
  const yr = parseInt(str.slice(0, 4), 10);
  return Number.isFinite(yr) ? yr : refDate.getUTCFullYear();
}

/**
 * Devuelve los 12 días feriados de ley de Costa Rica (Art. 148 Código de Trabajo)
 * para un año calendario dado, activos por defecto.
 */
export function getCostaRicaHolidays(year: number): HolidayItem[] {
  const easter = getEasterSunday(year);
  const easterUtc = new Date(Date.UTC(year, easter.month - 1, easter.day, 12, 0, 0));
  const juevesSanto = new Date(easterUtc.getTime() - 3 * 86400_000);
  const viernesSanto = new Date(easterUtc.getTime() - 2 * 86400_000);

  const items: HolidayItem[] = [
    { id: "cr-ano-nuevo",          name: "Año Nuevo",                   date: `${year}-01-01`,               enabled: true, mandatory: true },
    { id: "cr-juan-santamaria",    name: "Día de Juan Santamaría",      date: `${year}-04-11`,               enabled: true, mandatory: true },
    { id: "cr-jueves-santo",       name: "Jueves Santo",                date: formatUTCDate(juevesSanto),  enabled: true, mandatory: true },
    { id: "cr-viernes-santo",      name: "Viernes Santo",               date: formatUTCDate(viernesSanto), enabled: true, mandatory: true },
    { id: "cr-dia-trabajador",     name: "Día del Trabajador",          date: `${year}-05-01`,               enabled: true, mandatory: true },
    { id: "cr-anexion-nicoya",     name: "Anexión del Partido de Nicoya", date: `${year}-07-25`,             enabled: true, mandatory: true },
    { id: "cr-virgen-angeles",     name: "Virgen de los Ángeles",       date: `${year}-08-02`,               enabled: true, mandatory: false },
    { id: "cr-dia-madre",          name: "Día de la Madre",             date: `${year}-08-15`,               enabled: true, mandatory: true },
    { id: "cr-persona-negra",      name: "Día de la Persona Negra",     date: `${year}-08-31`,               enabled: true, mandatory: false },
    { id: "cr-independencia",      name: "Día de la Independencia",     date: `${year}-09-15`,               enabled: true, mandatory: true },
    { id: "cr-abolicion-ejercito", name: "Abolición del Ejército",      date: `${year}-12-01`,               enabled: true, mandatory: false },
    { id: "cr-navidad",            name: "Navidad",                     date: `${year}-12-25`,               enabled: true, mandatory: true },
  ];

  return items.sort((a, b) => a.date.localeCompare(b.date));
}

export function hasExpiredCustomHolidays(saved: unknown, todayCR: string = getDateStrCR()): boolean {
  if (!Array.isArray(saved)) return false;
  return saved.some(
    (raw: any) =>
      Boolean(raw?.isCustom) &&
      typeof raw?.date === "string" &&
      DATE_RE.test(raw.date.trim()) &&
      raw.date.trim() < todayCR
  );
}

/**
 * Normaliza la lista guardada: garantiza todos los feriados oficiales de CR
 * actualizados al año vigente, conserva toggles `enabled` y fechas trasladadas
 * del año actual, y preserva fechas especiales vigentes (eliminando automáticamente
 * las fechas ESPECIAL ya completadas, date < todayCR).
 */
export function normalizeHolidays(
  saved: unknown,
  year: number = getCurrentYearCR(),
  todayCR: string = getDateStrCR()
): HolidayItem[] {
  const defaults = getCostaRicaHolidays(year);
  if (!Array.isArray(saved) || saved.length === 0) {
    return defaults;
  }

  const savedById = new Map<string, any>();
  const customItems: HolidayItem[] = [];

  for (const raw of saved) {
    if (!raw || typeof raw !== "object") continue;
    const id = String((raw as any).id || "").trim();
    if (!id) continue;
    if ((raw as any).isCustom) {
      const date = String((raw as any).date || "").trim();
      const name = String((raw as any).name || "").trim();
      if (DATE_RE.test(date) && name && date >= todayCR) {
        customItems.push({
          id,
          name,
          date,
          enabled: (raw as any).enabled !== undefined ? Boolean((raw as any).enabled) : true,
          mandatory: Boolean((raw as any).mandatory),
          isCustom: true,
        });
      }
    } else {
      savedById.set(id, raw);
    }
  }

  const mergedStatutory = defaults.map((def) => {
    const prev = savedById.get(def.id);
    if (!prev) return def;
    const prevDate = typeof prev.date === "string" && DATE_RE.test(prev.date) ? prev.date : "";
    const sameYear = prevDate.startsWith(`${year}-`);
    return {
      ...def,
      enabled: prev.enabled !== undefined ? Boolean(prev.enabled) : def.enabled,
      date: sameYear ? prevDate : def.date,
    };
  });

  return [...mergedStatutory, ...customItems].sort((a, b) => a.date.localeCompare(b.date));
}

export function findActiveHoliday(dateStrCR: string, holidays?: HolidayItem[] | null): HolidayItem | null {
  if (!dateStrCR) return null;
  const list = Array.isArray(holidays) && holidays.length > 0
    ? holidays
    : getCostaRicaHolidays(parseInt(dateStrCR.slice(0, 4), 10) || getCurrentYearCR());

  return list.find((h) => h && h.enabled !== false && h.date === dateStrCR) || null;
}

export function isActiveHoliday(dateStrCR: string, holidays?: HolidayItem[] | null): boolean {
  return Boolean(findActiveHoliday(dateStrCR, holidays));
}

const gHol = globalThis as typeof globalThis & {
  __sekScheduleHolidaysCache?: { holidays: HolidayItem[]; holidayMessage: string; ts: number };
};

export function getCachedScheduleHolidays():
  | { holidays: HolidayItem[]; holidayMessage: string; ts: number }
  | undefined {
  return gHol.__sekScheduleHolidaysCache;
}

export function setCachedScheduleHolidays(holidays: HolidayItem[], holidayMessage: string): void {
  gHol.__sekScheduleHolidaysCache = { holidays, holidayMessage, ts: Date.now() };
}

export function clearCachedScheduleHolidays(): void {
  gHol.__sekScheduleHolidaysCache = undefined;
}

