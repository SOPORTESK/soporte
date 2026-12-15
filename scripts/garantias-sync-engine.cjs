/**
 * Motor de Sincronización Automática Bidireccional
 * Garantías (Supabase externo) <-> Soporte (Chat sek_cases)
 *
 * Escucha cambios en tiempo real en la tabla `garantias` y mantiene
 * la tabla `sek_cases` del Chat 100% sincronizada sin modificar el proyecto de Garantías.
 */
const dns = require('dns');
if (dns && dns.setDefaultResultOrder) {
  try {
    dns.setDefaultResultOrder('ipv4first');
  } catch {}
}
const { createClient } = require('@supabase/supabase-js');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.local') });

const GARANTIAS_URL = process.env.NEXT_PUBLIC_GARANTIAS_SUPABASE_URL || 'https://syngvbgelcfyunjggpwo.supabase.co';
const GARANTIAS_KEY = process.env.GARANTIAS_SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_GARANTIAS_SUPABASE_ANON_KEY;
const CHAT_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const CHAT_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!GARANTIAS_URL || !GARANTIAS_KEY || !CHAT_URL || !CHAT_SERVICE_KEY) {
  console.warn('[Sync Garantías] Variables de entorno incompletas para sincronización automática.');
}

const gClient = createClient(GARANTIAS_URL, GARANTIAS_KEY);
const chatClient = createClient(CHAT_URL, CHAT_SERVICE_KEY);

/**
 * Sincroniza un registro de Garantías hacia sek_cases en la BD de Soporte
 */
async function syncGarantiaToSoporte(rec) {
  if (!rec || !rec.id) return;

  try {
    const ticketVal = String(rec.ticket || '').trim().replace(/^#/, '');
    const clientName = String(rec.nombre || '').trim();
    const clientSerie = String(rec.numero_serie || rec.serie || '').trim();

    let matchedCases = [];

    // 1. Buscar por ticket
    if (ticketVal) {
      const { data: byTicket } = await chatClient
        .from('sek_cases')
        .select('id, cliente, marca, modelo, problema')
        .or(`cliente->>ticket.eq.${ticketVal},cliente->>ticket.eq.#${ticketVal},title.ilike.%${ticketVal}%`)
        .limit(5);
      if (byTicket && byTicket.length > 0) matchedCases = byTicket;
    }

    // 2. Buscar por número de serie
    if (matchedCases.length === 0 && clientSerie && clientSerie.length >= 4) {
      const { data: bySerie } = await chatClient
        .from('sek_cases')
        .select('id, cliente, marca, modelo, problema')
        .or(`cliente->>serie.eq.${clientSerie},cliente->>modelo.eq.${clientSerie}`)
        .limit(5);
      if (bySerie && bySerie.length > 0) matchedCases = bySerie;
    }

    // 3. Buscar por cliente (nombre o cuenta)
    if (matchedCases.length === 0 && clientName && clientName.length >= 4) {
      const { data: byName } = await chatClient
        .from('sek_cases')
        .select('id, cliente, marca, modelo, problema')
        .or(`cliente->>nombre.ilike.%${clientName}%,cliente->>cuenta.ilike.%${clientName}%`)
        .limit(5);
      if (byName && byName.length > 0) matchedCases = byName;
    }

    if (matchedCases.length > 0) {
      const now = new Date().toISOString();
      let actualUpdatesCount = 0;
      const broadcastMessages = [];
      for (const c of matchedCases) {
        const cCliente = (c.cliente && typeof c.cliente === 'object') ? { ...c.cliente } : {};
        if (rec.marca) cCliente.marca = rec.marca;
        if (rec.serie) cCliente.modelo = rec.serie;
        if (rec.numero_serie) cCliente.serie = rec.numero_serie;
        if (rec.falla || rec.descripcion) {
          cCliente.descripcion = rec.falla || rec.descripcion;
        }
        if (rec.ticket) cCliente.ticket = rec.ticket;
        if (rec.boleta) cCliente.boleta = rec.boleta;
        if (rec.estatus) cCliente.estatus_garantia = rec.estatus;
        if (rec.dev) cCliente.dev = rec.dev;

        const prevClienteStr = JSON.stringify(c.cliente || {});
        const nextClienteStr = JSON.stringify(cCliente);
        const marcaChanged = Boolean(rec.marca && rec.marca !== c.marca);
        const modeloChanged = Boolean(rec.serie && rec.serie !== c.modelo);
        const problemaChanged = Boolean(rec.falla && rec.falla !== c.problema);

        // Si ya está sincronizado e idéntico, saltar update para no saturar la BD ni disparar realtime
        if (prevClienteStr === nextClienteStr && !marcaChanged && !modeloChanged && !problemaChanged) {
          continue;
        }

        const updates = {
          cliente: cCliente,
          updated_at: now
        };
        if (rec.marca) updates.marca = rec.marca;
        if (rec.serie) updates.modelo = rec.serie;
        if (rec.falla) updates.problema = rec.falla;

        await chatClient.from('sek_cases').update(updates).eq('id', c.id);
        actualUpdatesCount++;
        broadcastMessages.push({
          topic: 'sek_cases_live',
          event: 'case_event',
          payload: {
            eventType: 'UPDATE',
            action: 'meta',
            caseId: String(c.id),
            new: { id: c.id, cliente: cCliente, updated_at: now },
            ts: Date.now(),
          },
        });
      }
      if (broadcastMessages.length > 0 && CHAT_URL && CHAT_SERVICE_KEY) {
        fetch(`${CHAT_URL.replace(/\/$/, '')}/realtime/v1/api/broadcast`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: CHAT_SERVICE_KEY,
            Authorization: `Bearer ${CHAT_SERVICE_KEY}`,
          },
          body: JSON.stringify({ messages: broadcastMessages }),
          signal: AbortSignal.timeout(2500),
        }).catch(() => {});
      }
      if (actualUpdatesCount > 0) {
        console.log(`[Sync Garantías->Soporte] Sincronizado boleta ${rec.boleta} (Ticket: ${rec.ticket || '—'}) con ${actualUpdatesCount} caso(s) en Soporte.`);
      }
    }
  } catch (err) {
    console.error(`[Sync Garantías->Soporte] Error al sincronizar registro ${rec.id}:`, err.message);
  }
}

/**
 * Desvincula boleta eliminada desde Garantías en los casos vinculados de Soporte
 */
async function clearGarantiaFromSoporte(oldRec) {
  if (!oldRec?.boleta) return;
  try {
    const { data: linkedCases } = await chatClient
      .from('sek_cases')
      .select('id, cliente')
      .eq('cliente->>boleta', String(oldRec.boleta))
      .limit(10);
    if (!linkedCases || linkedCases.length === 0) return;

    const now = new Date().toISOString();
    const broadcastMessages = [];
    for (const c of linkedCases) {
      const cCliente = (c.cliente && typeof c.cliente === 'object') ? { ...c.cliente } : {};
      delete cCliente.boleta;
      delete cCliente.estatus_garantia;
      await chatClient.from('sek_cases').update({ cliente: cCliente, updated_at: now }).eq('id', c.id);
      broadcastMessages.push({
        topic: 'sek_cases_live',
        event: 'case_event',
        payload: {
          eventType: 'UPDATE',
          action: 'meta',
          caseId: String(c.id),
          new: { id: c.id, cliente: cCliente, updated_at: now },
          ts: Date.now(),
        },
      });
    }
    if (broadcastMessages.length > 0 && CHAT_URL && CHAT_SERVICE_KEY) {
      fetch(`${CHAT_URL.replace(/\/$/, '')}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: CHAT_SERVICE_KEY,
          Authorization: `Bearer ${CHAT_SERVICE_KEY}`,
        },
        body: JSON.stringify({ messages: broadcastMessages }),
        signal: AbortSignal.timeout(2500),
      }).catch(() => {});
    }
    console.log(`[Sync Garantías->Soporte] Desvinculada boleta eliminada ${oldRec.boleta} en ${linkedCases.length} caso(s).`);
  } catch (err) {
    console.warn('[Sync Garantías->Soporte] Error limpiando boleta eliminada:', err.message);
  }
}

let pollBackoffMs = 120000;
let pollTimer = null;
let lastPollOfflineLogAt = 0;

/**
 * Escaneo periódico de cambios recientes como respaldo de seguridad (con backoff si está offline)
 */
async function pollRecentChanges(lookbackMsOverride) {
  let ok = false;
  try {
    const lookbackMs = lookbackMsOverride || Math.max(2 * 60 * 1000, pollBackoffMs + 30000);
    const sinceIso = new Date(Date.now() - lookbackMs).toISOString();
    const { data: recs, error } = await gClient
      .from('garantias')
      .select('id, ticket, nombre, numero_serie, serie, marca, falla, descripcion, boleta, estatus, dev, fecha_modificacion, fecha_creacion')
      .or(`fecha_modificacion.gte.${sinceIso},fecha_creacion.gte.${sinceIso}`)
      .limit(80);

    if (error) {
      const now = Date.now();
      if (now - lastPollOfflineLogAt > 300000) {
        lastPollOfflineLogAt = now;
        console.warn('[Sync Garantías Poll] Error al consultar cambios recientes:', error.message);
      }
    } else {
      ok = true;
      if (recs && recs.length > 0) {
        for (const r of recs) {
          await syncGarantiaToSoporte(r);
        }
      }
    }
  } catch (e) {
    const now = Date.now();
    if (now - lastPollOfflineLogAt > 300000) {
      lastPollOfflineLogAt = now;
      console.warn('[Sync Garantías Poll] Error en ciclo:', e.message);
    }
  }

  pollBackoffMs = ok ? 120000 : Math.min(pollBackoffMs * 2, 600000);
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = setTimeout(pollRecentChanges, pollBackoffMs);
}

/**
 * Inicia el motor de sincronización
 */
function initGarantiasSyncEngine() {
  try {
    // 1. Suscripción Realtime
    const channel = gClient
      .channel('garantias_sync_stream')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'garantias' }, (payload) => {
        if (payload.new) {
          syncGarantiaToSoporte(payload.new);
        }
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'garantias' }, (payload) => {
        if (payload.new) {
          syncGarantiaToSoporte(payload.new);
        }
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'garantias' }, (payload) => {
        if (payload.old) {
          clearGarantiaFromSoporte(payload.old);
        }
      })
      .subscribe((status) => {
        console.log(`[Sync Garantías Realtime] Estado canal: ${status}`);
      });

    // 2. Barrido inicial de recuperación (últimos 60 min) tras reinicio + Polling adaptativo
    setTimeout(() => {
      pollRecentChanges(60 * 60 * 1000);
    }, 3000);
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => pollRecentChanges(), 120000);

    console.log('[Sync Garantías] Motor autónomo de sincronización iniciado (Realtime + Polling adaptativo).');
  } catch (e) {
    console.error('[Sync Garantías] Fallo al inicializar motor:', e.message);
  }
}

module.exports = {
  initGarantiasSyncEngine,
  syncGarantiaToSoporte,
};
