// ─── PRELOAD — puente seguro entre Electron y la app web ─────────────────────
const { contextBridge, ipcRenderer } = require('electron');

process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron      : true,
  recargar        : () => ipcRenderer.send('recargar'),
  notificarN2     : (data) => ipcRenderer.send('notificar-n2', data),
  notificarModoManual: () => ipcRenderer.send('notificar-modo-manual'),
  notificarMensajeInterno: (data) => ipcRenderer.send('notificar-mensaje-interno', data),
  notificarRecordatorio: (data) => ipcRenderer.send('notificar-recordatorio', data),
  zumbidoAlerta          : () => ipcRenderer.send('zumbido-alerta'),
  abrirImpersonar        : (url, nombre) => ipcRenderer.send('abrir-impersonar', { url, nombre }),
  reconectarServidor : () => ipcRenderer.send('reconectar-servidor'),
  activityStart      : (email, name) => ipcRenderer.send('activity-start', { email, name }),
  activityStop       : () => ipcRenderer.send('activity-stop'),
  setManualTask      : (active, label, startMs) => ipcRenderer.send('manual-task-state', { active: Boolean(active), label: label || '', startMs: Number(startMs) || Date.now() }),
  mailLocalDiscover    : (email) => ipcRenderer.invoke('mail-local-discover', { email }),
  mailLocalPstFolders  : (pstPath) => ipcRenderer.invoke('mail-local-pst-folders', { pstPath }),
  mailLocalPstMessages : (payload) => ipcRenderer.invoke('mail-local-pst-messages', payload),
  mailLocalPstMessage  : (payload) => ipcRenderer.invoke('mail-local-pst-message', payload),
  mailOutlookImport    : (email) => ipcRenderer.invoke('mail-outlook-import', { email }),
});
