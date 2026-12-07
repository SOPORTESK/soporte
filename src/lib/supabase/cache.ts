/**
 * Cache en memoria para consultas a Supabase.
 * Cuando Supabase está caído, devuelve la última respuesta exitosa.
 * La caché vive durante la vida del proceso (warm requests en Vercel).
 */

const store = new Map<string, { data: any; ts: number }>();
const MAX_AGE_MS = 30 * 60 * 1000; // 30 minutos máximo de datos stale en servidor persistente
const MAX_SIZE = 250; // máximo de entradas para no crecer infinito

function pruneOldest() {
  if (store.size <= MAX_SIZE) return;
  let oldest: { key: string; ts: number } | null = null;
  for (const [k, v] of store) {
    if (!oldest || v.ts < oldest.ts) oldest = { key: k, ts: v.ts };
  }
  if (oldest) store.delete(oldest.key);
}

export function cacheGet(key: string): any | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.ts > MAX_AGE_MS) {
    store.delete(key);
    return undefined;
  }
  return entry.data;
}

export function cacheGetFresh(key: string, maxAgeMs: number): any | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.ts > maxAgeMs) {
    return undefined;
  }
  return entry.data;
}

export function cacheSet(key: string, data: any): void {
  pruneOldest();
  store.set(key, { data, ts: Date.now() });
}

export function cacheDelete(key: string): void {
  store.delete(key);
}

export function cacheDeletePrefix(prefix: string): void {
  for (const k of Array.from(store.keys())) {
    if (k.startsWith(prefix)) {
      store.delete(k);
    }
  }
}
