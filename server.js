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

  server.on('upgrade', (req, socket, head) => {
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
  });
});
