const fs = require('fs');
const path = require('path');
const os = require('os');

let _pstMod = null;
function getPstModule() {
  if (_pstMod) return _pstMod;
  try {
    _pstMod = require('pst-extractor');
    return _pstMod;
  } catch (err) {
    return null;
  }
}

function getSearchRoots() {
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const roots = [
    path.join(home, 'Documents', 'Archivos de Outlook'),
    path.join(home, 'Documents', 'Outlook Files'),
    path.join(home, 'Documentos', 'Archivos de Outlook'),
    path.join(home, 'OneDrive', 'Documents', 'Archivos de Outlook'),
    path.join(home, 'OneDrive', 'Documents', 'Outlook Files'),
    path.join(home, 'OneDrive', 'Documentos', 'Archivos de Outlook'),
    path.join(localAppData, 'Microsoft', 'Outlook'),
  ];
  return Array.from(new Set(roots));
}

function discoverLocalPstFiles() {
  const found = [];
  const seen = new Set();
  for (const dir of getSearchRoots()) {
    try {
      if (!fs.existsSync(dir)) continue;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        if (!entry.name.toLowerCase().endsWith('.pst')) continue;
        const fullPath = path.join(dir, entry.name);
        if (seen.has(fullPath.toLowerCase())) continue;
        seen.add(fullPath.toLowerCase());
        try {
          const stat = fs.statSync(fullPath);
          found.push({
            name: entry.name,
            path: fullPath,
            size: stat.size,
            modifiedAt: stat.mtime.toISOString(),
            dir,
          });
        } catch {}
      }
    } catch {}
  }
  found.sort((a, b) => a.name.localeCompare(b.name));
  return { files: found, available: Boolean(getPstModule()) };
}

function openPstFile(pstPath) {
  const mod = getPstModule();
  if (!mod || !mod.PSTFile) {
    throw new Error('Módulo pst-extractor no disponible en esta versión de escritorio.');
  }
  if (!pstPath || !fs.existsSync(pstPath)) {
    throw new Error('Archivo PST no encontrado en la PC.');
  }
  try {
    return new mod.PSTFile(pstPath);
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (err?.code === 'EBUSY' || /ebusy|locked|access|permission/i.test(msg)) {
      throw new Error('El archivo PST está bloqueado por Outlook. Cierra Outlook de escritorio para leerlo.');
    }
    throw err;
  }
}

function collectFolders(folder, prefix, out) {
  if (!folder) return;
  const subFolders = folder.hasSubfolders ? folder.getSubFolders() : [];
  for (const sub of subFolders) {
    const name = sub.displayName || 'Carpeta';
    const fullPath = prefix ? `${prefix}/${name}` : name;
    out.push({
      path: fullPath,
      name,
      contentCount: Number(sub.contentCount) || 0,
      unreadCount: Number(sub.unreadCount) || 0,
    });
    if (sub.hasSubfolders) {
      collectFolders(sub, fullPath, out);
    }
  }
}

function findFolderByPath(rootFolder, targetPath) {
  if (!targetPath) return rootFolder;
  const parts = String(targetPath).split('/').filter(Boolean);
  let cur = rootFolder;
  for (const part of parts) {
    const subs = cur.hasSubfolders ? cur.getSubFolders() : [];
    const next = subs.find((s) => (s.displayName || '') === part);
    if (!next) return null;
    cur = next;
  }
  return cur;
}

function listPstFolders(pstPath) {
  const pst = openPstFile(pstPath);
  const out = [];
  collectFolders(pst.getRootFolder(), '', out);
  return { folders: out };
}

function listPstMessages(pstPath, folderPath, page = 1, limit = 40, q = '') {
  const pst = openPstFile(pstPath);
  const folder = findFolderByPath(pst.getRootFolder(), folderPath);
  if (!folder || folder.contentCount <= 0) {
    return { messages: [], total: 0, page, limit };
  }

  const query = String(q || '').trim().toLowerCase();
  const matched = [];
  const totalInFolder = Number(folder.contentCount) || 0;
  const maxScan = Math.min(totalInFolder, query ? 1200 : 600);

  folder.moveChildCursorTo(0);
  for (let i = 0; i < maxScan; i++) {
    let email;
    try {
      email = folder.getNextChild();
    } catch {
      break;
    }
    if (!email) break;
    const subject = String(email.subject || '(Sin asunto)');
    const senderName = String(email.senderName || '');
    const senderEmail = String(email.senderEmailAddress || '');
    const displayTo = String(email.displayTo || '');
    if (query) {
      const hay = `${subject} ${senderName} ${senderEmail} ${displayTo}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }
    let dtIso = null;
    try {
      const dt = email.messageDeliveryTime || email.clientSubmitTime;
      if (dt && !Number.isNaN(new Date(dt).getTime())) {
        dtIso = new Date(dt).toISOString();
      }
    } catch {}
    matched.push({
      nodeId: String(email.descriptorNodeId || i),
      subject,
      from: [{ name: senderName, address: senderEmail }],
      to: displayTo ? [{ name: displayTo, address: '' }] : [],
      date: dtIso,
      seen: true,
      flagged: false,
      hasAttachments: Boolean(email.hasAttachments),
      size: Number(email.messageSize) || 0,
    });
  }

  matched.sort((a, b) => {
    const ta = a.date ? new Date(a.date).getTime() : 0;
    const tb = b.date ? new Date(b.date).getTime() : 0;
    return tb - ta;
  });

  const start = Math.max(0, (page - 1) * limit);
  const pageItems = matched.slice(start, start + limit);
  return {
    messages: pageItems,
    total: matched.length,
    page,
    limit,
  };
}

function getPstMessage(pstPath, folderPath, nodeId) {
  const pst = openPstFile(pstPath);
  const folder = findFolderByPath(pst.getRootFolder(), folderPath);
  if (!folder) return { message: null };

  const target = String(nodeId || '');
  const maxScan = Math.min(Number(folder.contentCount) || 0, 1200);
  folder.moveChildCursorTo(0);
  for (let i = 0; i < maxScan; i++) {
    let email;
    try {
      email = folder.getNextChild();
    } catch {
      break;
    }
    if (!email) break;
    if (String(email.descriptorNodeId || i) === target) {
      let dtIso = null;
      try {
        const dt = email.messageDeliveryTime || email.clientSubmitTime;
        if (dt && !Number.isNaN(new Date(dt).getTime())) {
          dtIso = new Date(dt).toISOString();
        }
      } catch {}
      return {
        message: {
          nodeId: target,
          subject: String(email.subject || '(Sin asunto)'),
          from: [{ name: String(email.senderName || ''), address: String(email.senderEmailAddress || '') }],
          to: email.displayTo ? [{ name: String(email.displayTo), address: '' }] : [],
          cc: email.displayCC ? [{ name: String(email.displayCC), address: '' }] : [],
          date: dtIso,
          html: String(email.bodyHTML || ''),
          text: String(email.body || ''),
          hasAttachments: Boolean(email.hasAttachments),
        },
      };
    }
  }
  return { message: null };
}

module.exports = {
  discoverLocalPstFiles,
  listPstFolders,
  listPstMessages,
  getPstMessage,
};
