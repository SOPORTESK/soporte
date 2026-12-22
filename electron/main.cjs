// ─── ELECTRON MAIN — Shell robusto para Sekunet Chat ───────────────────────────
const { app, BrowserWindow, Notification, ipcMain, shell, Menu, session, dialog, nativeImage } = require('electron');
const path = require('path');
const fs   = require('fs');
const { autoUpdater } = require('electron-updater');

// Desactivar aceleración por hardware en Windows para evitar pantallas negras/azules por GPU
// Prevenir multiples instancias duplicadas en segundo plano
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
});

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-software-rasterizer');

// ─── ACTIVITY TRACKER (global desktop-level) ──────────────────────────────────
const { resolveActiveServerUrl, isAppOrigin } = require('./server-resolver.cjs');
const { startDesktopTracking, stopDesktopTracking, setServerBaseUrl, setManualTaskState } = require('./tracker.cjs');

// IPC para recibir el email del agente desde la web
ipcMain.on('activity-start', (_, { email, name }) => startDesktopTracking(email, name));
ipcMain.on('activity-stop', () => stopDesktopTracking());
ipcMain.on('manual-task-state', (_, data) => setManualTaskState(Boolean(data?.active), data?.label, data?.startMs));

const DEV_URL = 'http://localhost:3100';
const isDev = !app.isPackaged && process.env.NODE_ENV === 'development';

let _activeServerUrl = null;
let _reconnecting = false;

const APP_ICON = fs.existsSync(path.join(__dirname, '../public/logo.ico'))
  ? path.join(__dirname, '../public/logo.ico')
  : path.join(__dirname, '../public/icon-app-512.png');

if (process.platform === 'win32') {
  app.setAppUserModelId('com.sekunet.soporte');
}

process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

let win = null;
let splashWin = null;

function getSplashHTML() {
  let iconDataUrl = '';
  try {
    const candidates = [
      path.join(__dirname, '../public/icon-app-512.png'),
      path.join(__dirname, '../public/logo.png'),
      path.join(__dirname, '../public/iSoTienda3D.png'),
    ];
    const iconPath = candidates.find((p) => fs.existsSync(p));
    if (iconPath) {
      iconDataUrl = 'data:image/png;base64,' + fs.readFileSync(iconPath).toString('base64');
    }
  } catch {}

  return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Sekunet</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; }
    html, body {
      width: 100%; height: 100%; overflow: hidden;
      background: radial-gradient(circle at 50% 42%, #09183a 0%, #030b20 48%, #01081a 100%);
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      perspective: 1100px;
      border: 1px solid rgba(148, 163, 184, 0.14);
      border-radius: 22px;
      -webkit-app-region: drag;
    }
    .grid {
      position: absolute; inset: -25%;
      background-image:
        linear-gradient(to right, rgba(59,130,246,0.06) 1px, transparent 1px),
        linear-gradient(to bottom, rgba(59,130,246,0.06) 1px, transparent 1px);
      background-size: 44px 44px;
      mask-image: radial-gradient(circle at 50% 44%, rgba(0,0,0,0.9) 0%, transparent 65%);
      transform: rotateX(55deg) translateY(-10%);
      pointer-events: none;
    }
    .stage {
      position: relative; width: 210px; height: 210px;
      display: flex; align-items: center; justify-content: center;
      transform-style: preserve-3d;
    }
    @keyframes spinA { from { transform: rotateX(70deg) rotateY(-16deg) rotateZ(0deg); } to { transform: rotateX(70deg) rotateY(-16deg) rotateZ(360deg); } }
    @keyframes spinB { from { transform: rotateX(-64deg) rotateY(18deg) rotateZ(360deg); } to { transform: rotateX(-64deg) rotateY(18deg) rotateZ(0deg); } }
    .ringA, .ringB { position: absolute; border-radius: 50%; pointer-events: none; }
    .ringA {
      inset: -12%; border: 1.5px solid rgba(245,158,11,0.28);
      border-top-color: rgba(251,191,36,0.9); border-right-color: rgba(59,130,246,0.6);
      animation: spinA 6.5s linear infinite;
    }
    .ringB {
      inset: -2%; border: 1px solid rgba(59,130,246,0.28);
      border-bottom-color: rgba(96,165,250,0.9);
      animation: spinB 5s linear infinite;
    }
    @keyframes float3d {
      0%, 100% { transform: translateY(0px) rotateY(0deg); }
      50% { transform: translateY(-6px) rotateY(-4deg); }
    }
    .medallion {
      width: 164px; height: 164px; border-radius: 30px; overflow: hidden;
      background: #01081a;
      border: 1px solid rgba(148,163,184,0.24);
      box-shadow: 0 24px 55px rgba(0,0,0,0.75), 0 0 40px rgba(37,99,235,0.28), inset 0 1px 1px rgba(255,255,255,0.22);
      animation: float3d 3.8s ease-in-out infinite;
    }
    .medallion img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .brand {
      margin-top: 22px; font-size: 24px; font-weight: 900; letter-spacing: 0.28em; padding-left: 0.28em;
      background: linear-gradient(135deg, #ffffff 0%, #cbd5e1 45%, #fbbf24 80%, #f59e0b 100%);
      -webkit-background-clip: text; -webkit-text-fill-color: transparent;
    }
    .sub {
      margin-top: 6px; font-size: 11px; font-weight: 600; letter-spacing: 0.32em; padding-left: 0.32em;
      color: rgba(148,163,184,0.85); text-transform: uppercase;
    }
    .track {
      margin-top: 22px; width: 170px; height: 3px; border-radius: 999px;
      background: rgba(255,255,255,0.08); overflow: hidden;
    }
    @keyframes sweep { from { transform: translateX(-100%); } to { transform: translateX(260%); } }
    .bar {
      width: 42%; height: 100%; border-radius: 999px;
      background: linear-gradient(90deg, #2563eb, #f59e0b, #fbbf24);
      box-shadow: 0 0 12px rgba(245,158,11,0.7);
      animation: sweep 1.2s ease-in-out infinite;
    }
    .foot {
      position: absolute; bottom: 18px; font-size: 10px;
      letter-spacing: 0.2em; color: rgba(148,163,184,0.45); text-transform: uppercase;
    }
  </style>
</head>
<body>
  <div class="grid"></div>
  <div class="stage">
    <div class="ringA"></div>
    <div class="ringB"></div>
    <div class="medallion">${iconDataUrl ? '<img src="' + iconDataUrl + '" alt="Sekunet" />' : ''}</div>
  </div>
  <div class="brand">SEKUNET</div>
  <div class="sub">Soporte Inteligente</div>
  <div class="track"><div class="bar"></div></div>
  <div class="foot">Iniciando plataforma</div>
</body>
</html>`);
}

function createSplashWindow() {
  splashWin = new BrowserWindow({
    width: 440,
    height: 490,
    frame: false,
    transparent: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    alwaysOnTop: true,
    center: true,
    icon: APP_ICON,
    backgroundColor: '#01081a',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  splashWin.loadURL(getSplashHTML());
  splashWin.on('closed', () => { splashWin = null; });
}

function closeSplashWindow() {
  if (splashWin && !splashWin.isDestroyed()) {
    splashWin.close();
  }
  splashWin = null;
}

function getErrorHTML(url, errorDesc) {
  return `data:text/html;charset=utf-8,` + encodeURIComponent(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>Soporte Sekunet - Reconectando</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
          body { background: #090d16; color: #f1f5f9; display: flex; align-items: center; justify-content: center; height: 100vh; padding: 20px; }
          .card { background: #131b2e; border: 1px solid #233152; border-radius: 20px; padding: 40px 32px; max-width: 480px; text-align: center; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.5); }
          .icon { width: 56px; height: 56px; background: rgba(124, 58, 237, 0.15); border: 1px solid rgba(124, 58, 237, 0.3); border-radius: 16px; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 20px; color: #a78bfa; font-size: 24px; }
          h2 { font-size: 18px; font-weight: 800; margin-bottom: 8px; color: #fff; }
          p { font-size: 13px; color: #94a3b8; line-height: 1.5; margin-bottom: 24px; }
          .btn-group { display: flex; gap: 10px; justify-content: center; }
          button { background: #7c3aed; color: #fff; border: none; padding: 12px 24px; border-radius: 12px; font-size: 13px; font-weight: 700; cursor: pointer; transition: 0.2s; }
          button:hover { background: #6d28d9; }
          .btn-sec { background: #1e293b; color: #cbd5e1; border: 1px solid #334155; }
          .btn-sec:hover { background: #334155; color: #fff; }
          .timer { font-size: 11px; color: #64748b; margin-top: 16px; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="icon">⚡</div>
          <h2>Conectando con Soporte Sekunet</h2>
          <p>No se pudo conectar inmediatamente con el servidor de Soporte Sekunet (${errorDesc}). Verificando enlace activo y reintentando automáticamente...</p>
          <div class="btn-group">
            <button onclick="if(window.electronAPI&&window.electronAPI.reconectarServidor){window.electronAPI.reconectarServidor();}else{window.location.reload();}">Reconectar ahora</button>
            <button class="btn-sec" onclick="window.location.href='${DEV_URL}'">Abrir servidor local</button>
          </div>
          <div class="timer" id="count">Reintentando en <span id="sec">6</span> segundos...</div>
        </div>
        <script>
          let s = 6;
          setInterval(() => {
            s--;
            if (s > 0) {
              document.getElementById('sec').innerText = s;
            } else {
              s = 6;
              document.getElementById('sec').innerText = s;
              if (window.electronAPI && window.electronAPI.reconectarServidor) {
                window.electronAPI.reconectarServidor();
              } else {
                window.location.reload();
              }
            }
          }, 1000);
        </script>
      </body>
    </html>
  `);
}

async function reconnectToActiveServer() {
  if (_reconnecting) return;
  _reconnecting = true;
  try {
    const freshUrl = isDev ? DEV_URL : await resolveActiveServerUrl({ forceRefresh: true });
    _activeServerUrl = freshUrl;
    setServerBaseUrl(freshUrl);
    console.log(`[electron] Reconectando ventana principal a ${freshUrl}...`);
    if (win && !win.isDestroyed()) {
      await win.webContents.session.clearCache().catch(() => {});
      win.loadURL(freshUrl);
    }
  } catch (e) {
    console.error('[electron] Error reconectando al servidor activo:', e.message);
  } finally {
    _reconnecting = false;
  }
}

async function createWindow() {
  createSplashWindow();

  win = new BrowserWindow({
    width          : 1400,
    height         : 900,
    minWidth       : 900,
    minHeight      : 600,
    title          : 'Soporte Sekunet',
    icon           : APP_ICON,
    backgroundColor: '#01081a',
    show           : false, // Esperar a ready-to-show para evitar flash
    webPreferences : {
      preload         : path.join(__dirname, 'preload.cjs'),
      nodeIntegration : false,
      contextIsolation: true,
      partition       : 'persist:sekunet',
      backgroundThrottling: false, // No suspender procesos en segundo plano
    },
  });

  win.once('ready-to-show', () => {
    setTimeout(() => {
      closeSplashWindow();
      if (win && !win.isDestroyed()) win.show();
    }, 350);
  });
  setTimeout(() => {
    closeSplashWindow();
    if (win && !win.isDestroyed() && !win.isVisible()) {
      win.show();
    }
  }, 5500);

  const targetURL = isDev ? DEV_URL : await resolveActiveServerUrl({ forceRefresh: true });
  _activeServerUrl = targetURL;
  setServerBaseUrl(targetURL);

  win.on('focus', () => {
    try {
      win.flashFrame(false);
      if (!_taskbarPulseTimer) {
        if (typeof win.setProgressBar === 'function') win.setProgressBar(-1);
        if (typeof win.setOverlayIcon === 'function') win.setOverlayIcon(null, '');
      }
    } catch {}
  });

  // Cargar URL
  const ses = win.webContents.session;
  ses.clearCache().then(() => {
    console.log(`[electron] Cargando ${targetURL}...`);
    win.loadURL(targetURL);
  }).catch(() => {
    win.loadURL(targetURL);
  });

  // Hard reload con Ctrl+Shift+R (ignora cache)
  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'R' && (input.control || input.meta) && input.shift) {
      console.log('[electron] Hard reload (Ctrl+Shift+R)');
      win.webContents.reloadIgnoringCache();
      event.preventDefault();
    }
    if (input.key === 'F5' || (input.key === 'r' && (input.control || input.meta))) {
      win.webContents.reload();
      event.preventDefault();
    }
  });

  if (isDev) {
    win.webContents.once('did-finish-load', () => {
      win.webContents.openDevTools({ mode: 'detach' });
    });
  }

  // Ventanas secundarias del mismo origen (popouts de Chat Interno, Agenda, Garantías, Actividad)
  // se abren como ventanas independientes nativas compartiendo la sesión; links externos van al navegador.
  const configureChildWindow = (targetContents) => {
    targetContents.setWindowOpenHandler(({ url }) => {
      if (!isAppOrigin(url)) {
        shell.openExternal(url);
        return { action: 'deny' };
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          icon: APP_ICON,
          backgroundColor: '#090d16',
          autoHideMenuBar: true,
          minWidth: 380,
          minHeight: 460,
          webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            nodeIntegration: false,
            contextIsolation: true,
            partition: 'persist:sekunet',
            backgroundThrottling: false,
          },
        },
      };
    });

    targetContents.on('did-create-window', (childWin) => {
      try {
        childWin.setMenuBarVisibility(false);
        childWin.setAutoHideMenuBar(true);
        childWin.on('focus', () => {
          try {
            childWin.flashFrame(false);
            if (!_taskbarPulseTimer) {
              if (typeof childWin.setProgressBar === 'function') childWin.setProgressBar(-1);
              if (typeof childWin.setOverlayIcon === 'function') childWin.setOverlayIcon(null, '');
            }
          } catch {}
        });
      } catch {}
      configureChildWindow(childWin.webContents);
    });
  };

  configureChildWindow(win.webContents);

  // ─── MANEJO DE ERRORES Y AUTO-RECUPERACIÓN ─────────────────────────────────
  let reloadAttempts = 0;

  win.webContents.on('did-fail-load', (_, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (errorCode === -3 || isMainFrame === false || (validatedURL && validatedURL.startsWith('data:'))) return; // ERR_ABORTED / subframes / pantalla interna
    console.error(`[did-fail-load] ${errorCode}: ${errorDescription} | URL: ${validatedURL}`);

    closeSplashWindow();
    if (win && !win.isDestroyed()) {
      if (!win.isVisible()) win.show();
      // Nunca dejar atrapada la ventana en chrome-error://chromewebdata/
      win.loadURL(getErrorHTML(validatedURL, errorDescription));
    }

    if (reloadAttempts < 2) {
      reloadAttempts++;
      console.log('[electron] Reintentando resolver servidor activo automáticamente...');
      setTimeout(() => {
        reconnectToActiveServer();
      }, 2000);
    }
  });

  win.webContents.on('did-finish-load', () => {
    const loadedUrl = win && !win.isDestroyed() ? win.webContents.getURL() : '';
    if (!loadedUrl || loadedUrl.startsWith('data:')) return;
    const title = win.webContents.getTitle() || '';
    if (/530|502|503|deployment.*paused|argo tunnel|error 1033|origin.*unreachable/i.test(title)) {
      console.warn(`[electron] Detectada página de error (${title}); re-resolviendo servidor activo en 5s...`);
      setTimeout(() => {
        reconnectToActiveServer();
      }, 5000);
      return;
    }
    reloadAttempts = 0;
  });

  // Si el proceso de renderizado crashea
  win.webContents.on('render-process-gone', (_, details) => {
    console.error(`[render-process-gone] reason: ${details.reason} | exitCode: ${details.exitCode}`);
    setTimeout(() => {
      reconnectToActiveServer();
    }, 2000);
  });

  // Si la pagina se congela
  win.webContents.on('unresponsive', () => {
    console.error('[unresponsive] la pagina dejo de responder, recargando...');
    setTimeout(() => {
      if (win && !win.isDestroyed()) {
        win.webContents.reload();
      }
    }, 3000);
  });
}

// ─── AUTO-ACTUALIZACIÓN ───────────────────────────────────────────────────────
let _updateInstalling = false;

function setupAutoUpdater() {
  if (isDev) return;

  try {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    const checkSilently = () => {
      if (_updateInstalling) return;
      try {
        Promise.resolve(autoUpdater.checkForUpdates()).catch(() => {});
      } catch {}
    };

    checkSilently();
    setInterval(checkSilently, 30 * 60 * 1000);

    autoUpdater.on('update-downloaded', () => {
      // Silencioso y sin interrupciones: se aplica al cerrar/reabrir la aplicación
      // gracias a autoUpdater.autoInstallOnAppQuit = true.
    });

    autoUpdater.on('error', (err) => {
      console.error('[updater] Error:', err.message);
    });
  } catch (e) {
    console.error('[updater] init error:', e);
  }
}

// ─── IPC ──────────────────────────────────────────────────────────────────────
ipcMain.on('recargar', () => win?.webContents.reload());
ipcMain.on('reconectar-servidor', () => { reconnectToActiveServer(); });

// ─── CORREO LOCAL (.pst en disco) ─────────────────────────────────────────────
const localMail = require('./local-mail.cjs');

ipcMain.handle('mail-local-discover', async (_event, payload) => {
  try {
    return localMail.discoverLocalPstFiles(payload?.email);
  } catch (err) {
    return { files: [], available: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('mail-outlook-import', async (_event, payload) => {
  try {
    return localMail.importOutlookProfileForEmail(payload?.email);
  } catch (err) {
    return {
      email: payload?.email || '',
      signatureHtml: '',
      folders: [],
      rules: [],
      groups: [],
      source: 'error',
      error: err?.message || String(err),
    };
  }
});

ipcMain.handle('mail-local-pst-folders', async (_event, { pstPath }) => {
  try {
    return localMail.listPstFolders(pstPath);
  } catch (err) {
    return { folders: [], error: err?.message || String(err) };
  }
});

ipcMain.handle('mail-local-pst-messages', async (_event, payload) => {
  try {
    return localMail.listPstMessages(
      payload?.pstPath,
      payload?.folderPath || '',
      payload?.page || 1,
      payload?.limit || 40,
      payload?.q || ''
    );
  } catch (err) {
    return { messages: [], total: 0, error: err?.message || String(err) };
  }
});

ipcMain.handle('mail-local-pst-message', async (_event, payload) => {
  try {
    return localMail.getPstMessage(
      payload?.pstPath,
      payload?.folderPath || '',
      payload?.nodeId
    );
  } catch (err) {
    return { message: null, error: err?.message || String(err) };
  }
});

ipcMain.on('abrir-impersonar', (_, { url, nombre }) => {
  const impWin = new BrowserWindow({
    width: 1400, height: 900, minWidth: 900, minHeight: 600,
    title: `Vista: ${nombre}`,
    icon: APP_ICON,
    backgroundColor: '#090d16',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      partition: `persist:imp-${nombre.replace(/\s+/g, '-').toLowerCase()}`,
    },
  });
  impWin.loadURL(url);
  impWin.webContents.setWindowOpenHandler(({ url: u }) => {
    if (!isAppOrigin(u)) { 
      shell.openExternal(u); 
      return { action: 'deny' }; 
    }
    return { action: 'allow' };
  });
});

ipcMain.on('notificar-n2', (_, data) => {
  if (!Notification.isSupported()) return;
  const notif = new Notification({
    title      : '🔔 TRANSFERENCIA A NIVEL 2',
    body       : `Cliente: ${data.cliente}\nTeléfono: ${data.telefono}\nAsignado a: ${data.agente}`,
    icon       : APP_ICON,
    urgency    : 'critical',
    timeoutType: 'never',
  });
  notif.on('click', () => { win?.show(); win?.focus(); });
  notif.show();
});

ipcMain.on('notificar-modo-manual', () => {
  if (!Notification.isSupported()) return;
  const notif = new Notification({
    title  : '⚠️ MODO MANUAL ACTIVO',
    body   : 'El agente IA no responde. Los agentes humanos deben atender directamente.',
    icon   : APP_ICON,
    urgency: 'critical',
  });
  notif.on('click', () => { win?.show(); win?.focus(); });
  notif.show();
});

ipcMain.on('notificar-mensaje-interno', (_, data) => {
  if (win && (!win.isFocused() || win.isMinimized())) {
    win.flashFrame(true);
  }
  if (!Notification.isSupported()) return;
  const isGroup = data?.isGroup || data?.channelId === 'group_general';
  const sender = data?.senderName || 'Compañero';
  const notif = new Notification({
    title  : isGroup ? `👥 MENSAJE GRUPAL: ${sender}` : `💬 MENSAJE DE: ${sender}`,
    body   : data?.content || (data?.mediaUrl ? '📎 Archivo adjunto' : 'Nuevo mensaje interno'),
    icon   : APP_ICON,
  });
  notif.on('click', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      win.flashFrame(false);
    }
  });
  notif.show();
});

let _nudgeTimer = null;
let _taskbarPulseTimer = null;
let _cachedNudgeOverlay = null;

function getNudgeOverlayIcon() {
  if (_cachedNudgeOverlay) return _cachedNudgeOverlay;
  try {
    const size = 16;
    const buf = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = x - 7.5;
        const dy = y - 7.5;
        const r = Math.sqrt(dx * dx + dy * dy);
        const idx = (y * size + x) * 4;
        if (r <= 7.4) {
          // Marca blanca vertical en el centro (!) sobre círculo naranja/rojo vivo (BGRA en Windows)
          const isMark =
            Math.abs(x - 7.5) <= 1.1 &&
            ((y >= 3 && y <= 9) || (y >= 11 && y <= 12));
          if (isMark) {
            buf[idx] = 255;
            buf[idx + 1] = 255;
            buf[idx + 2] = 255;
            buf[idx + 3] = 255;
          } else {
            buf[idx] = 0;       // B
            buf[idx + 1] = 115; // G
            buf[idx + 2] = 255; // R
            buf[idx + 3] = 255; // A
          }
        }
      }
    }
    _cachedNudgeOverlay = nativeImage.createFromBitmap(buf, { width: size, height: size });
    return _cachedNudgeOverlay;
  } catch {
    return null;
  }
}

ipcMain.on('zumbido-alerta', () => {
  try {
    const targets = BrowserWindow.getAllWindows().filter((w) => w && !w.isDestroyed() && w !== splashWin);
    if (targets.length === 0) return;

    if (_taskbarPulseTimer) {
      clearInterval(_taskbarPulseTimer);
      _taskbarPulseTimer = null;
    }
    if (_nudgeTimer) {
      clearInterval(_nudgeTimer);
      _nudgeTimer = null;
    }

    const overlay = getNudgeOverlayIcon();
    for (const w of targets) {
      try { w.flashFrame(true); } catch {}
    }

    // Pulso visible en el botón de la barra de tareas de Windows (incluso con ventana enfocada o maximizada)
    let pulseStep = 0;
    const applyPulse = (step) => {
      const active = step % 2 === 0;
      const mode = step % 4 === 0 ? 'error' : 'paused';
      for (const w of targets) {
        if (!w || w.isDestroyed()) continue;
        try {
          if (typeof w.setProgressBar === 'function') {
            w.setProgressBar(active ? 1 : -1, active ? { mode } : undefined);
          }
          if (typeof w.setOverlayIcon === 'function') {
            w.setOverlayIcon(active && overlay ? overlay : null, active ? '¡Zumbido!' : '');
          }
        } catch {}
      }
    };

    applyPulse(0);
    _taskbarPulseTimer = setInterval(() => {
      pulseStep++;
      if (pulseStep >= 16) {
        clearInterval(_taskbarPulseTimer);
        _taskbarPulseTimer = null;
        for (const w of targets) {
          if (!w || w.isDestroyed()) continue;
          try {
            if (typeof w.setProgressBar === 'function') w.setProgressBar(-1);
            if (typeof w.setOverlayIcon === 'function') w.setOverlayIcon(null, '');
            if (!w.isFocused()) w.flashFrame(true);
          } catch {}
        }
        return;
      }
      applyPulse(pulseStep);
    }, 140);

    // Sacudida física para ventanas visibles que no estén minimizadas ni maximizadas
    const shakeEntries = targets
      .filter((w) => !w.isMinimized() && !w.isMaximized() && w.isVisible())
      .map((w) => ({ w, origin: w.getBounds() }));

    if (shakeEntries.length > 0) {
      const offsets = [
        [-10, -6], [10, 6], [-12, 5], [12, -5],
        [-9, 7], [9, -7], [-6, 4], [6, -4], [0, 0],
      ];
      let step = 0;
      _nudgeTimer = setInterval(() => {
        if (step >= offsets.length) {
          clearInterval(_nudgeTimer);
          _nudgeTimer = null;
          for (const { w, origin } of shakeEntries) {
            try { if (w && !w.isDestroyed()) w.setBounds(origin); } catch {}
          }
          return;
        }
        const [dx, dy] = offsets[step++];
        for (const { w, origin } of shakeEntries) {
          try {
            if (w && !w.isDestroyed()) {
              w.setBounds({ x: origin.x + dx, y: origin.y + dy, width: origin.width, height: origin.height });
            }
          } catch {}
        }
      }, 45);
    }
  } catch (e) {
    console.warn('[electron] Error en zumbido-alerta:', e?.message);
  }
});

ipcMain.on('notificar-recordatorio', (_, data) => {
  if (win && (!win.isFocused() || win.isMinimized())) {
    win.flashFrame(true);
  }
  if (!Notification.isSupported()) return;

  const tipo = data?.tipo || 'tarea'; // 'tarea_asignada' | 'tarea_vencida' | 'evento_proximo' | 'recordatorio'
  let titulo = '⏰ RECORDATORIO DE AGENDA';
  if (tipo === 'tarea_asignada') {
    titulo = '📌 NUEVA TAREA ASIGNADA';
  } else if (tipo === 'evento_proximo') {
    titulo = '📅 REUNIÓN / EVENTO PROGRAMADO';
  } else if (tipo === 'tarea_vencida') {
    titulo = '⚠️ TAREA PENDIENTE / VENCIMIENTO';
  }

  const notif = new Notification({
    title  : titulo,
    body   : `${data?.titulo || 'Recordatorio'}${data?.detalle ? `\n${data.detalle}` : ''}`,
    icon   : APP_ICON,
    urgency: 'critical',
  });

  notif.on('click', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      win.flashFrame(false);
    }
  });
  notif.show();
});

// ─── APP READY ────────────────────────────────────────────────────────────────
app.whenReady().then(async () => {
  // Bloquear acceso a cámara explícitamente; permitir audio/notificaciones sin pedir cámara
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    if (permission === 'media') {
      const types = Array.isArray(details?.mediaTypes) ? details.mediaTypes : [];
      const hasAudioOnly = types.length > 0 && types.every((t) => t === 'audio');
      callback(hasAudioOnly);
      return;
    }
    if (permission === 'camera' || permission === 'videoCapture') {
      callback(false);
      return;
    }
    callback(true);
  });

  session.defaultSession.setPermissionCheckHandler((_webContents, permission, _requestingOrigin, details) => {
    if (permission === 'camera' || permission === 'videoCapture') return false;
    if (permission === 'media' && details?.mediaType === 'video') return false;
    return true;
  });

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          "default-src 'self' 'unsafe-inline' 'unsafe-eval' http: https: ws: wss: data: blob:;"
        ],
      },
    });
  });

  await createWindow();
  setupAutoUpdater();

  const menu = Menu.buildFromTemplate([
    {
      label: 'Navegación',
      submenu: [
        { label: '← Atrás',          accelerator: 'Alt+Left',  click: () => win?.webContents.canGoBack()    && win.webContents.goBack() },
        { label: '→ Adelante',        accelerator: 'Alt+Right', click: () => win?.webContents.canGoForward() && win.webContents.goForward() },
        { type: 'separator' },
        { label: '⟳ Recargar',        accelerator: 'F5',        click: () => win?.webContents.reload() },
        { label: 'Recargar sin caché', accelerator: 'Shift+F5', click: () => win?.webContents.reloadIgnoringCache() },
        { label: '🔄 Reconectar al servidor', click: () => reconnectToActiveServer() },
      ],
    },
    {
      label: 'Ver',
      submenu: [
        { role: 'togglefullscreen', label: 'Pantalla completa' },
        { role: 'zoomIn',    label: 'Acercar',     accelerator: 'CmdOrCtrl+=' },
        { role: 'zoomOut',   label: 'Alejar',      accelerator: 'CmdOrCtrl+-' },
        { role: 'resetZoom', label: 'Zoom normal', accelerator: 'CmdOrCtrl+0' },
        { type: 'separator' },
        { role: 'toggleDevTools', label: 'Consola (DevTools)', accelerator: 'F12' },
      ],
    },
    {
      label: 'Ventana',
      submenu: [
        { role: 'minimize', label: 'Minimizar' },
        { role: 'close',    label: 'Cerrar' },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);

  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});