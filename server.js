process.env.UV_THREADPOOL_SIZE = process.env.UV_THREADPOOL_SIZE || '16';
require('./scripts/dns-boost.cjs');

const { createServer } = require('http');
const { parse } = require('url');
const next = require('next');
const path = require('path');
const { handleRealtimeUpgrade } = require('./scripts/oracle-ws-bridge.cjs');

const dev = false;
const app = next({ dev, dir: __dirname });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const server = createServer((req, res) => {
    const parsedUrl = parse(req.url, true);
    handle(req, res, parsedUrl);
  });

  // Evitar que Next.js (que adjunta su propio listener `upgrade` tras el primer request HTTP)
  // escriba "Internal Server Error" sobre sockets ya promovidos de /ws/realtime.
  const wrapUpgradeListener = (listener) => {
    if (typeof listener !== 'function' || listener.__sekRealtimeWrapped) return listener;
    const wrapped = function (req, socket, head) {
      const parsedUrl = parse(req.url || '', true);
      if (parsedUrl.pathname === '/ws/realtime') return;
      return listener.call(this, req, socket, head);
    };
    wrapped.__sekRealtimeWrapped = true;
    return wrapped;
  };

  const origOn = server.on.bind(server);
  const origAddListener = server.addListener.bind(server);
  const origPrependListener = server.prependListener.bind(server);
  server.on = (ev, fn) => origOn(ev, ev === 'upgrade' ? wrapUpgradeListener(fn) : fn);
  server.addListener = (ev, fn) => origAddListener(ev, ev === 'upgrade' ? wrapUpgradeListener(fn) : fn);
  server.prependListener = (ev, fn) => origPrependListener(ev, ev === 'upgrade' ? wrapUpgradeListener(fn) : fn);

  origOn('upgrade', (req, socket, head) => {
    const parsedUrl = parse(req.url || '', true);
    if (parsedUrl.pathname === '/ws/realtime') {
      handleRealtimeUpgrade(req, socket, parsedUrl, head);
    }
  });

  server.listen(3100, '0.0.0.0', (err) => {
    if (err) throw err;
    console.log('> Ready on http://localhost:3100 (Production)');

    // Motor autónomo de auto-cierre del backend (revisa cada 90 segundos con filtro escalar liviano)
    try {
      const { runAutoClose } = require('./scripts/auto-close-engine.cjs');
      runAutoClose().catch((e) => console.error('[AutoClose Backend] Error inicial:', e.message));
      setInterval(() => {
        runAutoClose().catch((e) => console.error('[AutoClose Backend] Error cíclico:', e.message));
      }, 45000);
      console.log('[AutoClose Backend] Motor de auto-cierre activo en server.js (intervalo 45s)');
    } catch (e) {
      console.error('[AutoClose Backend] Error cargando motor:', e.message);
    }

    // Motor autónomo de sincronización bidireccional de Garantías con Soporte
    try {
      const { initGarantiasSyncEngine } = require('./scripts/garantias-sync-engine.cjs');
      initGarantiasSyncEngine();
    } catch (e) {
      console.error('[Sync Garantías] Error cargando motor de sincronización:', e.message);
    }

    // Motor autónomo de limpieza de archivos expirados en Google Drive
    try {
      const { initDriveCleanupEngine } = require('./scripts/drive-cleanup-engine.cjs');
      initDriveCleanupEngine();
    } catch (e) {
      console.error('[DriveCleanup] Error cargando motor de limpieza:', e.message);
    }

    // Motor autónomo Keep-Alive para evitar pausas por inactividad en proyectos Supabase Free
    try {
      const { initSupabaseKeepAliveEngine } = require('./scripts/supabase-keepalive-engine.cjs');
      initSupabaseKeepAliveEngine();
    } catch (e) {
      console.error('[Supabase KeepAlive] Error cargando motor:', e.message);
    }
  });
});
