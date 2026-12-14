const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync, execSync } = require('child_process');

const REPO_ROOT = process.env.SEKUNET_REPO_ROOT || '/home/ubuntu/sekunet-chat';
const STANDBY_DIR = __dirname;
const SNAPSHOT_DIR = path.join(STANDBY_DIR, 'snapshot');
const RESTORE_SCRIPT = path.join(STANDBY_DIR, 'restore-snapshot.cjs');

function loadEnvFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.warn('[Oracle WA] No se pudo leer .env.local:', err.message);
  }
}

loadEnvFile(path.join(REPO_ROOT, '.env.local'));

const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('[Oracle WA] Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en .env.local');
  process.exit(1);
}

const EVO_LOCAL_URL = 'http://127.0.0.1:28080';
const EVO_KEY = (process.env.EVOLUTION_API_KEY || 'SEKUNET_EVO_KEY_123').trim();
const EVO_INSTANCE = (process.env.EVOLUTION_INSTANCE || 'sekunet').trim();
const RELAY_PORT = Number(process.env.WA_RELAY_PORT || 28082);
const EVO_CONTAINER = 'sekunet-evolution-api';
const TUNNEL_CONTAINER = 'sekunet-evolution-tunnel';
const WA_OUTBOX_KEY = 'wa_outbox_queue';
const FAILOVER_KEY = 'wa_failover_state';

let supabaseClient = null;
try {
  const { createClient } = require(path.join(REPO_ROOT, 'node_modules', '@supabase', 'supabase-js'));
  supabaseClient = createClient(SUPABASE_URL, SUPABASE_KEY, {
    realtime: { params: { eventsPerSecond: 4 } },
  });
} catch (err) {
  console.warn('[Oracle WA] Realtime Supabase no disponible, usando solo polling:', err.message);
}

function dockerCmd(args) {
  return execFileSync('sudo', ['docker', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function isContainerRunning(name) {
  try {
    return dockerCmd(['inspect', '-f', '{{.State.Running}}', name]) === 'true';
  } catch {
    return false;
  }
}

function stopEvoContainer() {
  if (!isContainerRunning(EVO_CONTAINER)) return;
  console.log(`[Oracle WA] Deteniendo ${EVO_CONTAINER} (fencing standby)...`);
  try {
    dockerCmd(['stop', EVO_CONTAINER]);
  } catch (err) {
    console.error(`[Oracle WA] Error deteniendo ${EVO_CONTAINER}:`, err.message);
  }
}

// ─── SUPABASE SETTINGS HELPERS ──────────────────────────────────────────────
let supabaseOfflineBackoffMs = 0;
let nextSupabaseAttemptAt = 0;

function noteSupabaseSuccess() {
  supabaseOfflineBackoffMs = 0;
  nextSupabaseAttemptAt = 0;
}

function noteSupabaseOffline() {
  supabaseOfflineBackoffMs = supabaseOfflineBackoffMs
    ? Math.min(supabaseOfflineBackoffMs * 2, 30000)
    : 10000;
  nextSupabaseAttemptAt = Date.now() + supabaseOfflineBackoffMs;
}

async function readAppSettings(keys) {
  const inList = keys.map((k) => encodeURIComponent(k)).join(',');
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/sek_app_settings?key=in.(${inList})&select=key,value,updated_at`,
    {
      headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
      signal: AbortSignal.timeout(7000),
    }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  noteSupabaseSuccess();
  const rows = await res.json();
  const out = {};
  for (const row of rows || []) {
    if (!row?.key) continue;
    let val = row.value;
    if (typeof val === 'string') {
      try { val = JSON.parse(val); } catch {}
    }
    out[row.key] = { value: val, updated_at: row.updated_at || null };
  }
  return out;
}

async function writeAppSetting(key, valObj) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/sek_app_settings?on_conflict=key`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      Prefer: 'resolution=merge-duplicates',
    },
    body: JSON.stringify({
      key,
      value: typeof valObj === 'string' ? valObj : JSON.stringify(valObj),
      iv: 'none',
      tag: 'none',
      updated_at: new Date().toISOString(),
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Supabase write ${key} HTTP ${res.status}`);
  noteSupabaseSuccess();
}

// ─── TUNNEL MONITOR (Oracle Evolution Tunnel :28081) ──────────────────────────
let tunnelFailCount = 0;
let lastTunnelRestart = 0;
let currentOracleTunnelUrl = '';
let lastSyncedEvoUrl = '';
let lastSyncedEvoAt = 0;

async function readOracleTunnelStatus() {
  const res = await fetch('http://127.0.0.1:28081/metrics', { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Metrics HTTP ${res.status}`);
  const text = await res.text();
  const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  if (!match || !match[0]) throw new Error('Sin URL trycloudflare en métricas');
  const haMatch = text.match(/^cloudflared_tunnel_ha_connections\s+(\d+)/m);
  const haConnections = haMatch ? parseInt(haMatch[1], 10) : 1;
  return { url: match[0], haConnections };
}

async function maintainOracleTunnel() {
  try {
    const status = await readOracleTunnelStatus();
    currentOracleTunnelUrl = status.url;
    if (status.haConnections <= 0) {
      try {
        const net = await fetch('https://1.1.1.1/cdn-cgi/trace', { signal: AbortSignal.timeout(3000) });
        if (!net.ok) return;
      } catch {
        return;
      }
      throw new Error('cloudflared_tunnel_ha_connections=0');
    }
    tunnelFailCount = 0;
  } catch (err) {
    tunnelFailCount++;
    if (tunnelFailCount >= 12 && Date.now() - lastTunnelRestart > 900000) {
      lastTunnelRestart = Date.now();
      tunnelFailCount = 0;
      console.warn(`[Oracle Tunnel] Reiniciando ${TUNNEL_CONTAINER} (${err.message})...`);
      try {
        dockerCmd(['restart', TUNNEL_CONTAINER]);
      } catch (e) {
        console.error('[Oracle Tunnel] Error reiniciando:', e.message);
      }
    }
  }
}

// ─── WEBHOOK RELAY (0.0.0.0:28082) ───────────────────────────────────────────
const IGNORED_EVENTS = new Set([
  'CONNECTION_UPDATE',
  'CHATS_SET',
  'CHATS_UPSERT',
  'CHATS_UPDATE',
  'CHATS_DELETE',
  'CONTACTS_SET',
  'CONTACTS_UPSERT',
  'CONTACTS_UPDATE',
  'GROUPS_UPSERT',
  'GROUP_UPDATE',
  'GROUP_PARTICIPANTS_UPDATE',
  'LABELS_EDIT',
  'LABELS_ASSOCIATION',
  'CALL',
  'SEND_MESSAGE',
  'NEW_JWT_TOKEN',
  'LOGOUT_INSTANCE',
  'REMOVE_INSTANCE',
  'APPLICATION_STARTUP',
  'TYPEBOT_START',
  'TYPEBOT_CHANGE_STATUS',
]);

const relayQueue = [];
let relayProcessing = false;
let cachedAppUrl = '';
let cachedAppUrlAt = 0;

function shouldForwardWebhook(payload) {
  if (!payload || typeof payload !== 'object') return false;
  const normalizedEvent = String(payload.event || '').trim().replace(/\./g, '_').toUpperCase();
  if (!normalizedEvent || IGNORED_EVENTS.has(normalizedEvent)) return false;

  if (normalizedEvent === 'MESSAGES_UPDATE') {
    const updates = Array.isArray(payload.data) ? payload.data : (payload.data ? [payload.data] : []);
    return updates.some((item) => {
      if (!item) return false;
      if (Array.isArray(item.update?.reactions) && item.update.reactions.length > 0) return true;
      const status = String(item.update?.status || item.status || '').toUpperCase();
      return status === 'READ' || status === 'PLAYED';
    });
  }
  return true;
}

async function getActiveAppWebhookUrl() {
  if (cachedAppUrl && Date.now() - cachedAppUrlAt < 120000) {
    return cachedAppUrl;
  }
  try {
    const settings = await readAppSettings(['active_app_server']);
    const url = settings.active_app_server?.value?.url;
    if (typeof url === 'string' && url.startsWith('https://')) {
      cachedAppUrl = `${url.replace(/\/+$/, '')}/api/webhooks/evolution`;
      cachedAppUrlAt = Date.now();
      return cachedAppUrl;
    }
  } catch {}
  return cachedAppUrl || '';
}

async function postWebhookTarget(url, rawBody) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: rawBody,
    signal: AbortSignal.timeout(25000),
  });
  return res.ok;
}

async function drainRelayQueue() {
  if (relayProcessing) return;
  relayProcessing = true;
  try {
    while (relayQueue.length > 0) {
      const job = relayQueue.shift();
      let ok = false;
      const primaryTarget = await getActiveAppWebhookUrl();
      if (primaryTarget) {
        try {
          ok = await postWebhookTarget(primaryTarget, job.rawBody);
        } catch (e) {
          console.warn(`[Oracle Relay] Falló webhook activo (${primaryTarget}):`, e.message);
        }
      }
      if (!ok) {
        try {
          ok = await postWebhookTarget('http://127.0.0.1:3100/api/webhooks/evolution', job.rawBody);
          if (ok) console.log('[Oracle Relay] Reenviado a frontend local Oracle :3100:', job.event);
        } catch (e2) {
          console.warn('[Oracle Relay] Falló fallback :3100:', e2.message);
        }
      }
    }
  } finally {
    relayProcessing = false;
  }
}

function startWebhookRelayServer() {
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    if (req.method === 'GET' && (urlPath === '/health' || urlPath === '/')) {
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, mode: activeMode, relayQueue: relayQueue.length }));
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'method_not_allowed' }));
      return;
    }

    const chunks = [];
    let totalBytes = 0;
    const MAX_BYTES = 20 * 1024 * 1024;
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BYTES) {
        aborted = true;
        res.writeHead(413, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'payload_too_large' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', async () => {
      if (aborted) return;
      const rawBody = Buffer.concat(chunks).toString('utf8');

      if (urlPath === '/send-local') {
        if (activeMode !== 'oracle') {
          res.writeHead(503, { ...corsHeaders, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'standby_not_active' }));
          return;
        }
        try {
          const job = JSON.parse(rawBody);
          const result = await deliverJobWithDeduplication(job, 'oracle-direct');
          res.writeHead(result.ok ? 200 : 502, { ...corsHeaders, 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
          if (result.ok) setTimeout(() => processOutboxQueue(true), 200);
        } catch (err) {
          res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
        return;
      }

      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end('{"ok":true}');

      let payload = null;
      try { payload = JSON.parse(rawBody); } catch { return; }
      if (!shouldForwardWebhook(payload)) return;

      if (relayQueue.length > 500) relayQueue.shift();
      relayQueue.push({ event: String(payload.event || ''), rawBody });
      drainRelayQueue();
    });

    req.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(400, corsHeaders);
        res.end();
      }
    });
  });

  server.listen(RELAY_PORT, '0.0.0.0', () => {
    console.log(`[Oracle Relay] Escuchando en http://0.0.0.0:${RELAY_PORT}/webhook y /health`);
  });
}

// ─── OUTBOX WORKER (solo activo durante failover en Oracle) ───────────────────
let outboxRunning = false;
let lastOutboxUpdatedAt = null;
const deliveredJobIds = new Map();
const deliveredSigMap = new Map();
const inFlightJobPromises = new Map();

function getJobSignature(job) {
  if (job.action === 'delete' && job.deletePayload) {
    return `delete|${job.deletePayload.id || job.id}`;
  }
  const dest = String(job.case_id || job.to || '').trim();
  const body = String(job.text || job.mediaUrl || job.fileName || '').trim().slice(0, 160);
  return `${dest}|${body}`;
}

function pruneDeduplicationMaps() {
  const now = Date.now();
  for (const [k, v] of deliveredJobIds.entries()) {
    if (now - v.ts > 10 * 60 * 1000) deliveredJobIds.delete(k);
  }
  for (const [k, v] of deliveredSigMap.entries()) {
    if (now - v.ts > 25000) deliveredSigMap.delete(k);
  }
}

function detectMediaTypeFromMime(mime, fileName) {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  const ext = String(fileName || '').split('.').pop().toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) return 'image';
  if (['mp4', 'mov', 'avi', 'webm', 'mkv'].includes(ext)) return 'video';
  if (['mp3', 'ogg', 'wav', 'aac', 'm4a', 'opus'].includes(ext)) return 'audio';
  return 'document';
}

async function revokeOutboxItemViaLocalEvo(job) {
  const payload = job.deletePayload ? { ...job.deletePayload } : null;
  if (!payload || !payload.id || !payload.remoteJid) {
    return { ok: false, status: 400, errorText: 'deletePayload incompleto' };
  }
  const url = `${EVO_LOCAL_URL}/chat/deleteMessageForEveryone/${encodeURIComponent(EVO_INSTANCE)}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', apikey: EVO_KEY },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, status: res.status, errorText: `evo_${res.status}: ${JSON.stringify(data).slice(0, 160)}` };
  }
  return { ok: true, status: res.status, messageId: payload.id };
}

async function sendOutboxItemViaLocalEvo(job) {
  const instance = encodeURIComponent(EVO_INSTANCE);
  let evoEndpoint;
  let evoBody;

  if (job.mediaUrl) {
    const mediatype = detectMediaTypeFromMime(job.mediaType, job.fileName);
    if (mediatype === 'audio') {
      evoEndpoint = `${EVO_LOCAL_URL}/message/sendWhatsAppAudio/${instance}`;
      evoBody = { number: job.to, audio: job.mediaUrl, ...(job.quoted ? { quoted: job.quoted } : {}) };
    } else {
      evoEndpoint = `${EVO_LOCAL_URL}/message/sendMedia/${instance}`;
      evoBody = {
        number: job.to,
        mediatype,
        mimetype: job.mediaType || undefined,
        caption: job.text || undefined,
        media: job.mediaUrl,
        fileName: job.fileName || undefined,
        ...(job.quoted ? { quoted: job.quoted } : {}),
      };
    }
  } else {
    evoEndpoint = `${EVO_LOCAL_URL}/message/sendText/${instance}`;
    evoBody = { number: job.to, text: job.text || '', ...(job.quoted ? { quoted: job.quoted } : {}) };
  }

  let res = await fetch(evoEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: EVO_KEY },
    body: JSON.stringify(evoBody),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok && job.quoted && (res.status === 400 || res.status === 422 || res.status === 500)) {
    const fallbackBody = { ...evoBody };
    delete fallbackBody.quoted;
    res = await fetch(evoEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: EVO_KEY },
      body: JSON.stringify(fallbackBody),
      signal: AbortSignal.timeout(15000),
    });
  }

  const data = await res.json().catch(() => ({}));
  return {
    ok: res.ok,
    status: res.status,
    messageId: data?.key?.id || data?.messageId || null,
    errorText: res.ok ? null : `evo_${res.status}: ${JSON.stringify(data).slice(0, 180)}`,
  };
}

async function markCaseQueuedMessageDelivered(job, realMsgId, failed) {
  if (!job.case_id) return;
  try {
    const getRes = await fetch(
      `${SUPABASE_URL}/rest/v1/sek_cases?id=eq.${encodeURIComponent(job.case_id)}&select=histtecnico`,
      {
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!getRes.ok) return;
    const rows = await getRes.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row || !Array.isArray(row.histtecnico)) return;

    const hist = [...row.histtecnico];
    let idx = hist.findIndex((m) => m && m.messageId === job.id);
    if (idx < 0 && job.matchContent) {
      for (let i = hist.length - 1; i >= 0; i--) {
        const m = hist[i];
        if (m && m.role === 'tecnico' && m.content === job.matchContent && (!m.messageId || String(m.messageId).startsWith('queued-'))) {
          idx = i;
          break;
        }
      }
    }
    if (idx < 0) return;

    hist[idx] = {
      ...hist[idx],
      queued: false,
      fromMe: true,
      ...(realMsgId ? { messageId: realMsgId } : {}),
      ...(failed ? { sendError: true } : {}),
    };

    const patchRes = await fetch(`${SUPABASE_URL}/rest/v1/sek_cases?id=eq.${encodeURIComponent(job.case_id)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
      },
      body: JSON.stringify({ histtecnico: hist }),
      signal: AbortSignal.timeout(8000),
    });
    if (patchRes.ok) {
      fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
        },
        body: JSON.stringify({
          messages: [{
            topic: 'sek_cases_live',
            event: 'case_event',
            payload: {
              eventType: 'UPDATE',
              action: 'refresh_history',
              caseId: String(job.case_id),
              new: { id: job.case_id, updated_at: new Date().toISOString() },
              ts: Date.now(),
            },
          }],
        }),
        signal: AbortSignal.timeout(2500),
      }).catch(() => {});
    }
  } catch {}
}

async function deliverJobWithDeduplication(job, sourceLabel = 'oracle-outbox') {
  pruneDeduplicationMaps();
  const jobId = String(job.id || '');
  const sig = getJobSignature(job);

  if (jobId && deliveredJobIds.has(jobId)) {
    const prev = deliveredJobIds.get(jobId);
    return { ok: true, status: 200, messageId: prev.messageId, deduplicated: true };
  }
  if (sig && deliveredSigMap.has(sig)) {
    const prev = deliveredSigMap.get(sig);
    if (jobId) deliveredJobIds.set(jobId, prev);
    return { ok: true, status: 200, messageId: prev.messageId, deduplicated: true };
  }

  const lockKey = jobId || sig;
  if (lockKey && inFlightJobPromises.has(lockKey)) {
    return inFlightJobPromises.get(lockKey);
  }

  const runPromise = (async () => {
    const isDelete = job.action === 'delete';
    const result = isDelete ? await revokeOutboxItemViaLocalEvo(job) : await sendOutboxItemViaLocalEvo(job);
    if (result.ok) {
      const entry = { messageId: result.messageId, ts: Date.now() };
      if (jobId) deliveredJobIds.set(jobId, entry);
      if (sig) deliveredSigMap.set(sig, entry);
      console.log(`[Oracle Outbox:${sourceLabel}] ${isDelete ? 'Revocado' : 'Entregado'} ${jobId || sig} -> id=${result.messageId}`);
      if (!isDelete) await markCaseQueuedMessageDelivered(job, result.messageId, false);
    }
    return result;
  })();

  if (lockKey) inFlightJobPromises.set(lockKey, runPromise);
  try {
    return await runPromise;
  } finally {
    if (lockKey) inFlightJobPromises.delete(lockKey);
  }
}

async function processOutboxQueue(forceRead = false) {
  if (activeMode !== 'oracle') return;
  if (outboxRunning || Date.now() < nextSupabaseAttemptAt) return;
  outboxRunning = true;
  try {
    if (!forceRead) {
      const metaRes = await fetch(
        `${SUPABASE_URL}/rest/v1/sek_app_settings?key=eq.${WA_OUTBOX_KEY}&select=updated_at`,
        {
          headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
          signal: AbortSignal.timeout(6000),
        }
      );
      if (!metaRes.ok) return;
      noteSupabaseSuccess();
      const metaRows = await metaRes.json().catch(() => []);
      const rowUpdatedAt = Array.isArray(metaRows) && metaRows[0] ? metaRows[0].updated_at : null;
      if (!rowUpdatedAt || (lastOutboxUpdatedAt && rowUpdatedAt === lastOutboxUpdatedAt)) return;
      lastOutboxUpdatedAt = rowUpdatedAt;
    }

    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/sek_app_settings?key=eq.${WA_OUTBOX_KEY}&select=value,updated_at`,
      {
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
        signal: AbortSignal.timeout(7000),
      }
    );
    if (!res.ok) return;
    noteSupabaseSuccess();
    const rows = await res.json().catch(() => []);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row?.value) return;
    if (row.updated_at) lastOutboxUpdatedAt = row.updated_at;

    let queue = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
    if (!Array.isArray(queue) || queue.length === 0) return;

    const pendingJobs = queue.filter((j) => j && j.status === 'pending' && (j.attempts || 0) < 8);
    if (pendingJobs.length === 0) return;

    console.log(`[Oracle Outbox] Despachando ${pendingJobs.length} mensaje(s) pendiente(s)...`);
    let queueModified = false;
    const deliveredIds = new Set();

    for (const job of pendingJobs) {
      try {
        const result = await deliverJobWithDeduplication(job, 'oracle-queue');
        if (result.ok) {
          deliveredIds.add(job.id);
          queueModified = true;
        } else {
          job.attempts = (job.attempts || 0) + 1;
          job.last_error = result.errorText;
          if (result.status === 400 || job.attempts >= 8) {
            job.status = 'failed';
            await markCaseQueuedMessageDelivered(job, null, true);
          }
          queueModified = true;
        }
      } catch (err) {
        job.attempts = (job.attempts || 0) + 1;
        job.last_error = err.message;
        if (job.attempts >= 8) {
          job.status = 'failed';
          await markCaseQueuedMessageDelivered(job, null, true);
        }
        queueModified = true;
      }
    }

    if (queueModified) {
      let latestQueue = queue;
      try {
        const latestRes = await fetch(
          `${SUPABASE_URL}/rest/v1/sek_app_settings?key=eq.${WA_OUTBOX_KEY}&select=value`,
          {
            headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
            signal: AbortSignal.timeout(5000),
          }
        );
        if (latestRes.ok) {
          const latestRows = await latestRes.json().catch(() => []);
          const latestRaw = Array.isArray(latestRows) && latestRows[0] ? latestRows[0].value : null;
          if (latestRaw) {
            const parsedLatest = typeof latestRaw === 'string' ? JSON.parse(latestRaw) : latestRaw;
            if (Array.isArray(parsedLatest)) latestQueue = parsedLatest;
          }
        }
      } catch {}

      const updatedMap = new Map(queue.map((j) => [j && j.id, j]));
      const remaining = latestQueue
        .filter((j) => j && !deliveredIds.has(j.id))
        .map((j) => updatedMap.get(j.id) || j);
      const newUpdatedAt = new Date().toISOString();
      await fetch(`${SUPABASE_URL}/rest/v1/sek_app_settings?on_conflict=key`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
          Prefer: 'resolution=merge-duplicates',
        },
        body: JSON.stringify({
          key: WA_OUTBOX_KEY,
          value: JSON.stringify(remaining),
          iv: 'none',
          tag: 'none',
          updated_at: newUpdatedAt,
        }),
        signal: AbortSignal.timeout(7000),
      });
      lastOutboxUpdatedAt = newUpdatedAt;
    }
  } catch {
    noteSupabaseOffline();
  } finally {
    outboxRunning = false;
  }
}

// ─── MÁQUINA DE ESTADOS FAILOVER ACTIVO-PASIVO ───────────────────────────────
let activeMode = 'standby'; // 'standby' | 'oracle'
let failoverRunning = false;
let primaryFailCount = 0;
let cachedSettings = null;
let cachedSettingsAt = 0;
let lastOracleExportAt = 0;
let lastHeartbeatAt = 0;

async function probeEvolutionOpen(baseUrl, timeoutMs = 8000) {
  if (!baseUrl || !baseUrl.startsWith('http')) return false;
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/instance/connectionState/${encodeURIComponent(EVO_INSTANCE)}`, {
      headers: { apikey: EVO_KEY },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    return String(data?.instance?.state || '').toLowerCase() === 'open';
  } catch {
    return false;
  }
}

async function getCachedFailoverSettings(force = false) {
  if (!force && cachedSettings && Date.now() - cachedSettingsAt < 60000) {
    return cachedSettings;
  }
  const s = await readAppSettings([FAILOVER_KEY, 'evolution_api_config', 'active_app_server']);
  cachedSettings = s;
  cachedSettingsAt = Date.now();
  return s;
}

async function promoteOracleToActive(settings) {
  const snapRedis = path.join(SNAPSHOT_DIR, 'redis-db1.json.gz');
  if (!fs.existsSync(snapRedis)) {
    console.warn('[Oracle Failover] Primario caído, pero aún no existe snapshot en', SNAPSHOT_DIR);
    return;
  }

  try {
    const net = await fetch('https://1.1.1.1/cdn-cgi/trace', { signal: AbortSignal.timeout(4000) });
    if (!net.ok) return;
  } catch {
    return;
  }

  console.warn('[Oracle Failover] Primario caído (3 fallos seguidos). Promoviendo Oracle a nodo ACTIVO...');
  const oracleUrl = currentOracleTunnelUrl || (await readOracleTunnelStatus().catch(() => ({ url: '' }))).url;
  const nowIso = new Date().toISOString();

  await writeAppSetting(FAILOVER_KEY, {
    activeNode: 'oracle',
    handbackInProgress: false,
    since: nowIso,
    updatedAt: nowIso,
    tunnelUrl: oracleUrl || null,
  });

  stopEvoContainer();
  execFileSync('node', [RESTORE_SCRIPT, 'import', SNAPSHOT_DIR], { stdio: 'inherit' });
  dockerCmd(['start', EVO_CONTAINER]);

  let open = false;
  const deadline = Date.now() + 40000;
  while (Date.now() < deadline) {
    if (await probeEvolutionOpen(EVO_LOCAL_URL, 4000)) {
      open = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 2500));
  }

  if (!open) {
    console.error('[Oracle Failover] Evolution en Oracle arrancó pero aún no reporta state=open.');
  } else {
    console.log('[Oracle Failover] Evolution en Oracle ONLINE con state=open.');
  }

  const finalUrl = oracleUrl || (await readOracleTunnelStatus().catch(() => ({ url: '' }))).url;
  if (finalUrl) {
    await writeAppSetting('evolution_api_config', {
      url: finalUrl,
      apiKey: EVO_KEY,
      instance: EVO_INSTANCE,
    });
    lastSyncedEvoUrl = finalUrl;
    lastSyncedEvoAt = Date.now();
  }

  activeMode = 'oracle';
  primaryFailCount = 0;
  lastHeartbeatAt = Date.now();
  cachedSettings = null;
  await processOutboxQueue(true);
}

async function tickFailover() {
  if (failoverRunning || Date.now() < nextSupabaseAttemptAt) return;
  failoverRunning = true;
  try {
    await maintainOracleTunnel();
    const settings = await getCachedFailoverSettings(false);
    const failoverState = settings[FAILOVER_KEY]?.value || {};
    const evoCfg = settings.evolution_api_config?.value || {};
    const remoteActiveNode = failoverState.activeNode || 'local';

    if (remoteActiveNode === 'oracle') {
      activeMode = 'oracle';
      if (!isContainerRunning(EVO_CONTAINER)) {
        console.warn('[Oracle Failover] Modo activo=oracle pero contenedor detenido; arrancando...');
        dockerCmd(['start', EVO_CONTAINER]);
      }

      if (currentOracleTunnelUrl && (currentOracleTunnelUrl !== lastSyncedEvoUrl || Date.now() - lastSyncedEvoAt > 6 * 3600 * 1000)) {
        await writeAppSetting('evolution_api_config', {
          url: currentOracleTunnelUrl,
          apiKey: EVO_KEY,
          instance: EVO_INSTANCE,
        });
        lastSyncedEvoUrl = currentOracleTunnelUrl;
        lastSyncedEvoAt = Date.now();
      }

      await processOutboxQueue(false);

      if (Date.now() - lastHeartbeatAt >= 120000) {
        lastHeartbeatAt = Date.now();
        await writeAppSetting(FAILOVER_KEY, {
          ...failoverState,
          activeNode: 'oracle',
          handbackInProgress: false,
          updatedAt: new Date().toISOString(),
          tunnelUrl: currentOracleTunnelUrl || failoverState.tunnelUrl || null,
        });
      }

      if (Date.now() - lastOracleExportAt >= 120000) {
        lastOracleExportAt = Date.now();
        try {
          execFileSync('node', [RESTORE_SCRIPT, 'export', SNAPSHOT_DIR], { stdio: 'inherit' });
        } catch (expErr) {
          console.warn('[Oracle Failover] Error exportando snapshot en Oracle:', expErr.message);
        }
      }
      return;
    }

    // Modo standby
    activeMode = 'standby';
    stopEvoContainer();

    if (failoverState.handbackInProgress === true) {
      const updatedMs = Date.parse(failoverState.updatedAt || '');
      if (Number.isFinite(updatedMs) && Date.now() - updatedMs < 90000) {
        primaryFailCount = 0;
        return;
      }
    }

    const primaryUrl = String(evoCfg.url || '').trim();
    const looksLikeOracle = Boolean(currentOracleTunnelUrl && primaryUrl === currentOracleTunnelUrl);
    const healthy = !looksLikeOracle && await probeEvolutionOpen(primaryUrl, 8000);
    if (healthy) {
      primaryFailCount = 0;
      return;
    }

    // Re-consultar directo en Supabase por si cambió la URL del túnel o inició handback
    const fresh = await getCachedFailoverSettings(true);
    const freshFailover = fresh[FAILOVER_KEY]?.value || {};
    if (freshFailover.activeNode === 'oracle') {
      activeMode = 'oracle';
      primaryFailCount = 0;
      return;
    }
    if (freshFailover.handbackInProgress === true) {
      const updatedMs = Date.parse(freshFailover.updatedAt || '');
      if (Number.isFinite(updatedMs) && Date.now() - updatedMs < 90000) {
        primaryFailCount = 0;
        return;
      }
    }

    const freshUrl = String(fresh.evolution_api_config?.value?.url || '').trim();
    if (freshUrl && freshUrl !== primaryUrl && (!currentOracleTunnelUrl || freshUrl !== currentOracleTunnelUrl)) {
      if (await probeEvolutionOpen(freshUrl, 8000)) {
        primaryFailCount = 0;
        return;
      }
    }

    primaryFailCount++;
    console.warn(`[Oracle Standby] Primario no responde (${primaryFailCount}/3): ${freshUrl || 'sin URL'}`);
    if (primaryFailCount >= 3) {
      await promoteOracleToActive(fresh);
    }
  } catch (err) {
    noteSupabaseOffline();
    console.warn('[Oracle WA] Error en tickFailover:', err.message);
  } finally {
    failoverRunning = false;
  }
}

function startOutboxRealtime() {
  if (!supabaseClient) return;
  try {
    supabaseClient
      .channel('oracle-wa-standby-watch')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sek_app_settings', filter: `key=eq.${WA_OUTBOX_KEY}` },
        () => {
          if (activeMode !== 'oracle') return;
          lastOutboxUpdatedAt = null;
          processOutboxQueue(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sek_app_settings', filter: `key=eq.${FAILOVER_KEY}` },
        () => {
          cachedSettings = null;
          tickFailover();
        }
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          console.log('[Oracle WA] Realtime suscrito a wa_outbox_queue y wa_failover_state');
        }
      });
  } catch (err) {
    console.warn('[Oracle WA] Error suscribiendo Realtime:', err.message);
  }
}

console.log('[Oracle WA] Iniciando Watchdog Standby + Relay (:28082)...');
startWebhookRelayServer();
startOutboxRealtime();
setInterval(tickFailover, 30000);
tickFailover();
