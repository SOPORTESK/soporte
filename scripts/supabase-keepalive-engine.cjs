/**
 * Motor autónomo Keep-Alive para proyectos Supabase (Free Tier).
 * Realiza 1 consulta mínima (<50 bytes) cada 12 horas a cada proyecto configurado
 * (Soporte principal, Garantías, HR y Flowmetrics) para evitar pausas por 7 días de inactividad.
 */
const dns = require('dns');
if (dns && dns.setDefaultResultOrder) {
  try {
    dns.setDefaultResultOrder('ipv4first');
  } catch {}
}

const path = require('path');
try {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env.local') });
} catch {}

const KEEP_ALIVE_INTERVAL_MS = 12 * 60 * 60 * 1000; // cada 12 horas (2 lecturas/día por BD)
const REQUEST_TIMEOUT_MS = 10_000;

let _initialized = false;

function getTargets() {
  const targets = [
    {
      name: 'principal',
      url: (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, ''),
      key: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '',
      path: '/rest/v1/sek_app_settings?select=key&limit=1',
    },
    {
      name: 'garantias',
      url: (process.env.NEXT_PUBLIC_GARANTIAS_SUPABASE_URL || '').replace(/\/+$/, ''),
      key: process.env.GARANTIAS_SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_GARANTIAS_SUPABASE_ANON_KEY || '',
      path: '/rest/v1/garantias?select=id&limit=1',
    },
    {
      name: 'hr',
      url: (process.env.HR_SUPABASE_URL || '').replace(/\/+$/, ''),
      key: process.env.HR_SUPABASE_SERVICE_ROLE_KEY || '',
      path: '/rest/v1/perfiles?select=email&limit=1',
    },
    {
      name: 'flowmetrics',
      url: (process.env.FLOWMETRICS_SUPABASE_URL || '').replace(/\/+$/, ''),
      key: process.env.FLOWMETRICS_SUPABASE_SERVICE_KEY || process.env.FLOWMETRICS_SUPABASE_ANON_KEY || '',
      path: '/rest/v1/activity_logs?select=id&limit=1',
    },
  ];

  return targets.filter((t) => Boolean(t.url && t.key));
}

async function pingTarget(target) {
  const started = Date.now();
  try {
    const res = await fetch(`${target.url}${target.path}`, {
      method: 'GET',
      headers: {
        apikey: target.key,
        Authorization: `Bearer ${target.key}`,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    await res.body?.cancel?.().catch(() => {});
    return {
      name: target.name,
      ok: res.ok,
      status: res.status,
      ms: Date.now() - started,
    };
  } catch (err) {
    return {
      name: target.name,
      ok: false,
      status: 0,
      ms: Date.now() - started,
      error: err?.message || 'fetch_failed',
    };
  }
}

async function runSupabaseKeepAlive() {
  const targets = getTargets();
  if (targets.length === 0) {
    return { ok: true, results: [], ts: new Date().toISOString() };
  }

  const results = await Promise.all(targets.map(pingTarget));
  const summary = results.map((r) => `${r.name}:${r.status}(${r.ms}ms)`).join(' ');
  console.log(`[Supabase KeepAlive] ${summary}`);
  return {
    ok: results.every((r) => r.ok),
    results,
    ts: new Date().toISOString(),
  };
}

function initSupabaseKeepAliveEngine() {
  if (_initialized) return;
  _initialized = true;

  setTimeout(() => {
    runSupabaseKeepAlive().catch((e) => console.error('[Supabase KeepAlive] Error inicial:', e?.message || e));
  }, 20_000);

  setInterval(() => {
    runSupabaseKeepAlive().catch((e) => console.error('[Supabase KeepAlive] Error cíclico:', e?.message || e));
  }, KEEP_ALIVE_INTERVAL_MS);

  console.log('[Supabase KeepAlive] Motor activo en server.js (intervalo 12h para todos los proyectos Supabase)');
}

module.exports = {
  runSupabaseKeepAlive,
  initSupabaseKeepAliveEngine,
};
