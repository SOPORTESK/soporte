const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

let _pstMod = null;
function getPstModule() {
  if (_pstMod) return _pstMod;
  try {
    _pstMod = require('pst-extractor');
    return _pstMod;
  } catch {
    return null;
  }
}

function normalizeEmail(raw) {
  const e = String(raw || '').trim().toLowerCase();
  return e && e.includes('@') ? e : '';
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

function discoverLocalPstFiles(targetEmail) {
  const emailFilter = normalizeEmail(targetEmail);
  const found = [];
  const seen = new Set();
  for (const dir of getSearchRoots()) {
    try {
      if (!fs.existsSync(dir)) continue;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const lowerName = entry.name.toLowerCase();
        if (!lowerName.endsWith('.pst')) continue;
        // Seguridad: si se indicó un correo, filtrar ESTRICTAMENTE por ese correo
        if (emailFilter && !lowerName.includes(emailFilter)) continue;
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

// ─── IMPORTADOR AUTOMÁTICO DE PERFIL OUTLOOK (FILTRADO POR CORREO EXACTO) ────

const SYSTEM_FOLDER_NAMES = new Set([
  'inbox', 'bandeja de entrada',
  'sent', 'sent items', 'sent messages', 'elementos enviados', 'enviados',
  'drafts', 'borradores',
  'deleted items', 'elementos eliminados', 'trash', 'papelera',
  'junk email', 'junk e-mail', 'correo electrónico no deseado', 'correo no deseado', 'spam', 'junk',
  'outbox', 'bandeja de salida',
  'calendar', 'calendario',
  'contacts', 'contactos', 'suggested contacts', 'contactos sugeridos',
  'tasks', 'tareas',
  'notes', 'notas',
  'journal', 'diario',
  'rss feeds', 'fuentes rss', 'suscripciones rss',
  'sync issues', 'problemas de sincronización',
  'conversation history', 'historial de conversaciones',
  'quick step settings', 'configuración de pasos rápidos',
  'yammer root', 'files', 'archivos', 'social activity notifications',
  'externalcontacts', 'personmetadata', 'recipient cache', 'gal contacts',
  'top of personal folders', 'parte superior del archivo de datos de outlook',
  'search root', 'raíz de búsqueda', 'common views', 'finder', 'shortcuts',
  'views', 'recoverable items', 'archive', 'archivo',
]);

function isSystemFolderName(name) {
  return SYSTEM_FOLDER_NAMES.has(String(name || '').trim().toLowerCase());
}

function readSignatureForEmail(targetEmail) {
  const email = normalizeEmail(targetEmail);
  if (!email) return '';

  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const sigDir = path.join(appData, 'Microsoft', 'Signatures');
  if (!fs.existsSync(sigDir)) return '';

  let files;
  try {
    files = fs.readdirSync(sigDir);
  } catch {
    return '';
  }

  // Coincidencia ESTRICTA con el correo de sesión
  const exactToken = `(${email})`;
  const htmCandidates = files.filter((f) => {
    const fl = f.toLowerCase();
    return (fl.endsWith('.htm') || fl.endsWith('.html')) && (fl.includes(exactToken) || fl.includes(email));
  });

  if (htmCandidates.length > 0) {
    const sigFile = path.join(sigDir, htmCandidates[0]);
    try {
      const buf = fs.readFileSync(sigFile);
      let raw = buf.toString('utf8');
      if (raw.includes('\uFFFD')) {
        raw = buf.toString('latin1');
      }

      // Extraer contenido dentro de <body>
      const bodyMatch = raw.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
      let html = bodyMatch ? bodyMatch[1] : raw;

      // Limpiar comentarios condicionales de Word/Outlook y etiquetas propietarias
      html = html.replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '');
      html = html.replace(/<!--[\s\S]*?-->/g, '');
      html = html.replace(/<\/?o:[^>]*>/gi, '');
      html = html.replace(/<\/?v:[^>]*>/gi, '');
      html = html.replace(/<\/?w:[^>]*>/gi, '');
      html = html.replace(/\s+class="Mso[^"]*"/gi, '');
      html = html.replace(/\s+style="([^"]*)"/gi, (_m, s) => {
        const cleaned = s.replace(/mso-[^;"]+;?/gi, '').trim();
        return cleaned ? ` style="${cleaned}"` : '';
      });

      // Incrustar imágenes locales (hasta 2 MB) de *_archivos / *_files
      html = html.replace(/(<img[^>]+src=["'])([^"']+)(["'])/gi, (match, pre, src, post) => {
        if (/^(https?:|data:|cid:)/i.test(src)) return match;
        try {
          const normalizedSrc = src.replace(/\\/g, '/');
          let decoded = normalizedSrc;
          try {
            decoded = decodeURIComponent(normalizedSrc);
          } catch {}
          let imgPath = path.resolve(sigDir, decoded);
          if (!fs.existsSync(imgPath)) {
            imgPath = path.resolve(sigDir, normalizedSrc);
          }
          if (!fs.existsSync(imgPath)) {
            const baseFile = path.basename(decoded);
            const subDirs = files.filter((entry) => {
              const el = entry.toLowerCase();
              return (
                (el.includes(exactToken) || el.includes(email)) &&
                (el.endsWith('_archivos') || el.endsWith('_files'))
              );
            });
            for (const sub of subDirs) {
              const candidate = path.resolve(sigDir, sub, baseFile);
              if (fs.existsSync(candidate)) {
                imgPath = candidate;
                break;
              }
            }
          }
          if (!imgPath.toLowerCase().startsWith(sigDir.toLowerCase())) return match;
          if (!fs.existsSync(imgPath)) return match;
          const st = fs.statSync(imgPath);
          if (st.size > 2 * 1024 * 1024) return match;
          const ext = path.extname(imgPath).toLowerCase();
          const mime =
            ext === '.png' ? 'image/png' :
            ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' :
            ext === '.gif' ? 'image/gif' :
            ext === '.webp' ? 'image/webp' : '';
          if (!mime) return match;
          const b64 = fs.readFileSync(imgPath).toString('base64');
          return `${pre}data:${mime};base64,${b64}${post}`;
        } catch {
          return match;
        }
      });

      html = html.trim();
      if (html) return html;
    } catch {}
  }

  // Fallback a .txt del mismo correo exacto
  const txtCandidates = files.filter((f) => {
    const fl = f.toLowerCase();
    return fl.endsWith('.txt') && (fl.includes(exactToken) || fl.includes(email));
  });
  if (txtCandidates.length > 0) {
    try {
      const txt = fs.readFileSync(path.join(sigDir, txtCandidates[0]), 'utf8').trim();
      if (txt) return txt.replace(/\r?\n/g, '<br/>');
    } catch {}
  }

  return '';
}

function readOutlookViaPowerShellCom(targetEmail) {
  const email = normalizeEmail(targetEmail);
  if (!email || process.platform !== 'win32') {
    return { folders: [], rules: [], groups: [], source: 'none' };
  }

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$target = $env:SEK_OUTLOOK_EMAIL.ToLower().Trim()
if (-not $target) { Write-Output '{}'; exit 0 }

$outlook = $null
try {
  $outlook = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application')
} catch {
  try {
    $outlook = New-Object -ComObject Outlook.Application
  } catch {
    Write-Output '{"error":"COM_UNAVAILABLE"}'
    exit 0
  }
}

$ns = $outlook.GetNamespace('MAPI')
$matchedStoreIds = New-Object 'System.Collections.Generic.HashSet[string]'
$matchedStores = @()

foreach ($acct in $ns.Accounts) {
  $smtp = ''
  try { $smtp = [string]$acct.SmtpAddress } catch {}
  if ($smtp -and $smtp.ToLower().Trim() -eq $target) {
    try {
      $ds = $acct.DeliveryStore
      if ($ds -and $matchedStoreIds.Add($ds.StoreID)) {
        $matchedStores += $ds
      }
    } catch {}
  }
}

foreach ($st in $ns.Stores) {
  $dn = ''
  try { $dn = [string]$st.DisplayName } catch {}
  if ($dn -and $dn.ToLower().Contains($target)) {
    if ($matchedStoreIds.Add($st.StoreID)) {
      $matchedStores += $st
    }
  }
}

$foldersOut = New-Object System.Collections.ArrayList
$rulesOut = New-Object System.Collections.ArrayList
$groupsOut = New-Object System.Collections.ArrayList
$seenFolders = New-Object 'System.Collections.Generic.HashSet[string]'
$skipNames = @(
  'inbox','bandeja de entrada','sent','sent items','sent messages','elementos enviados','enviados',
  'drafts','borradores','deleted items','elementos eliminados','trash','papelera',
  'junk email','junk e-mail','correo electrónico no deseado','correo no deseado','spam','junk',
  'outbox','bandeja de salida','calendar','calendario','contacts','contactos','suggested contacts',
  'contactos sugeridos','tasks','tareas','notes','notas','journal','diario','rss feeds','fuentes rss',
  'suscripciones rss','sync issues','problemas de sincronización','conversation history',
  'historial de conversaciones','quick step settings','configuración de pasos rápidos',
  'yammer root','files','archivos','social activity notifications','externalcontacts',
  'personmetadata','recipient cache','gal contacts','archive','archivo'
)

function Walk-Folders($parent, $prefix, $depth) {
  if ($depth -gt 5 -or $foldersOut.Count -ge 120) { return }
  foreach ($f in $parent.Folders) {
    if ($foldersOut.Count -ge 120) { break }
    $name = ''
    try { $name = ([string]$f.Name).Trim() } catch {}
    if (-not $name) { continue }
    $low = $name.ToLower()
    $isRootInbox = ($low -eq 'inbox' -or $low -eq 'bandeja de entrada')
    $isSystem = ($skipNames -contains $low) -or ($low -eq 'junk mail') -or $low.Contains('(solo este pc)') -or $low.Contains('(this computer only)') -or ($low -eq 'configuración de acción de conversación')
    if ($isSystem) {
      if ($isRootInbox -and $f.Folders.Count -gt 0 -and $depth -le 1) {
        Walk-Folders $f '' ($depth + 1)
      }
      continue
    }
    $pathVal = if ($prefix) { "$prefix/$name" } else { $name }
    if ($seenFolders.Add($pathVal.ToLower())) {
      [void]$foldersOut.Add($pathVal)
    }
    try {
      if ($f.Folders.Count -gt 0) {
        Walk-Folders $f $pathVal ($depth + 1)
      }
    } catch {}
  }
}

foreach ($st in $matchedStores) {
  try {
    $root = $st.GetRootFolder()
    if ($root) { Walk-Folders $root '' 0 }
  } catch {}

  # Reglas activas
  try {
    $rules = $st.GetRules()
    if ($rules) {
      foreach ($r in $rules) {
        if (-not $r.Enabled) { continue }
        $rName = ([string]$r.Name).Trim()
        $field = ''
        $match = ''

        try {
          if ($r.Conditions.From.Enabled -and $r.Conditions.From.Recipients.Count -gt 0) {
            $rc = $r.Conditions.From.Recipients.Item(1)
            $field = 'from'
            $match = if ($rc.Address -and $rc.Address.Contains('@')) { [string]$rc.Address } else { [string]$rc.Name }
          } elseif ($r.Conditions.SenderAddress.Enabled -and $r.Conditions.SenderAddress.Address.Count -gt 0) {
            $field = 'from'
            $match = [string]$r.Conditions.SenderAddress.Address[0]
          } elseif ($r.Conditions.Subject.Enabled -and $r.Conditions.Subject.Text.Count -gt 0) {
            $field = 'subject'
            $match = [string]$r.Conditions.Subject.Text[0]
          } elseif ($r.Conditions.BodyOrSubject.Enabled -and $r.Conditions.BodyOrSubject.Text.Count -gt 0) {
            $field = 'any'
            $match = [string]$r.Conditions.BodyOrSubject.Text[0]
          } elseif ($r.Conditions.SentTo.Enabled -and $r.Conditions.SentTo.Recipients.Count -gt 0) {
            $rc = $r.Conditions.SentTo.Recipients.Item(1)
            $field = 'to'
            $match = if ($rc.Address -and $rc.Address.Contains('@')) { [string]$rc.Address } else { [string]$rc.Name }
          }
        } catch {}

        if (-not $match) { continue }

        $action = ''
        $targetFolderName = ''
        $forwardTo = ''
        try {
          if ($r.Actions.MoveToFolder.Enabled -and $r.Actions.MoveToFolder.Folder) {
            $action = 'move'
            $targetFolderName = [string]$r.Actions.MoveToFolder.Folder.Name
          } elseif ($r.Actions.Delete.Enabled -or $r.Actions.DeletePermanently.Enabled) {
            $action = 'delete'
          } elseif ($r.Actions.Forward.Enabled -and $r.Actions.Forward.Recipients.Count -gt 0) {
            $action = 'forward'
            $forwardTo = [string]$r.Actions.Forward.Recipients.Item(1).Address
          } elseif ($r.Actions.MarkAsTask.Enabled) {
            $action = 'flag'
          }
        } catch {}

        if ($action) {
          [void]$rulesOut.Add(@{
            name = $rName
            field = $field
            match = $match.Trim()
            action = $action
            targetFolderName = $targetFolderName.Trim()
            forwardTo = $forwardTo.Trim()
          })
        }
      }
    }
  } catch {}

  # Grupos de distribución (DistListItem = Class 69)
  try {
    $contactsFolder = $st.GetDefaultFolder(10)
    if ($contactsFolder -and $contactsFolder.Items) {
      foreach ($item in $contactsFolder.Items) {
        if ($item.Class -eq 69) {
          $gName = ([string]$item.DLName).Trim()
          $emails = New-Object System.Collections.ArrayList
          $mc = 0
          try { $mc = $item.MemberCount } catch {}
          for ($i = 1; $i -le $mc; $i++) {
            try {
              $mem = $item.GetMember($i)
              $addr = ([string]$mem.Address).Trim().ToLower()
              if ($addr -and $addr.Contains('@')) {
                [void]$emails.Add($addr)
              }
            } catch {}
          }
          if ($gName -and $emails.Count -gt 0) {
            [void]$groupsOut.Add(@{
              name = $gName
              emails = @($emails)
            })
          }
        }
      }
    }
  } catch {}
}

$result = @{
  source = 'outlook_com'
  storesMatched = $matchedStores.Count
  folders = @($foldersOut)
  rules = @($rulesOut)
  groups = @($groupsOut)
}
$result | ConvertTo-Json -Depth 6 -Compress
`;

  try {
    const stdout = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      {
        env: { ...process.env, SEK_OUTLOOK_EMAIL: email },
        encoding: 'utf8',
        timeout: 25000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      }
    );
    const trimmed = String(stdout || '').trim();
    if (!trimmed) return { folders: [], rules: [], groups: [], source: 'empty' };
    const lastLine = trimmed.split(/\r?\n/).pop() || '{}';
    const parsed = JSON.parse(lastLine);
    if (parsed.error) {
      return { folders: [], rules: [], groups: [], source: parsed.error };
    }
    return {
      source: parsed.source || 'outlook_com',
      folders: Array.isArray(parsed.folders) ? parsed.folders : [],
      rules: Array.isArray(parsed.rules) ? parsed.rules : [],
      groups: Array.isArray(parsed.groups) ? parsed.groups : [],
    };
  } catch {
    return { folders: [], rules: [], groups: [], source: 'com_failed' };
  }
}

function readFoldersFromUserPstFallback(targetEmail) {
  const email = normalizeEmail(targetEmail);
  if (!email) return [];
  const { files } = discoverLocalPstFiles(email);
  if (files.length === 0) return [];
  try {
    const { folders } = listPstFolders(files[0].path);
    return folders
      .map((f) => String(f.path || '').trim())
      .filter((p) => {
        if (!p) return false;
        const firstPart = p.split('/')[0];
        return !isSystemFolderName(firstPart);
      })
      .slice(0, 120);
  } catch {
    return [];
  }
}

function importOutlookProfileForEmail(targetEmail) {
  const email = normalizeEmail(targetEmail);
  if (!email) {
    return {
      email: '',
      signatureHtml: '',
      folders: [],
      rules: [],
      groups: [],
      source: 'invalid_email',
    };
  }

  const signatureHtml = readSignatureForEmail(email);
  const comData = readOutlookViaPowerShellCom(email);
  let folders = comData.folders || [];
  let source = comData.source;

  if (folders.length === 0) {
    const pstFolders = readFoldersFromUserPstFallback(email);
    if (pstFolders.length > 0) {
      folders = pstFolders;
      source = source === 'outlook_com' ? 'outlook_com+pst' : 'pst_fallback';
    }
  }

  return {
    email,
    signatureHtml,
    folders,
    rules: comData.rules || [],
    groups: comData.groups || [],
    source,
  };
}

module.exports = {
  discoverLocalPstFiles,
  listPstFolders,
  listPstMessages,
  getPstMessage,
  importOutlookProfileForEmail,
};
