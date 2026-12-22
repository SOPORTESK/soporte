export interface LocalCachedMail {
  id: string; // `${folder}:${uid}` or `eml:${key}`
  source: "imap" | "eml";
  folder: string;
  uid: number;
  subject: string;
  from: Array<{ name: string; address: string }>;
  to: Array<{ name: string; address: string }>;
  cc?: Array<{ name: string; address: string }>;
  date: string | null;
  seen: boolean;
  flagged: boolean;
  hasAttachments: boolean;
  size: number;
  html?: string;
  text?: string;
  cachedAt: number;
}

const DB_NAME = "sekunet_mail_local_v1";
const STORE_NAME = "messages";
const DB_VERSION = 1;

function openMailDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !window.indexedDB) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
          store.createIndex("folder", "folder", { unique: false });
          store.createIndex("source", "source", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLocalMails(items: LocalCachedMail[]): Promise<void> {
  if (!items.length) return;
  const db = await openMailDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getAllLocalMails(): Promise<LocalCachedMail[]> {
  const db = await openMailDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as LocalCachedMail[]) : [];
        rows.sort((a, b) => {
          const ta = a.date ? new Date(a.date).getTime() : 0;
          const tb = b.date ? new Date(b.date).getTime() : 0;
          return tb - ta;
        });
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function searchLocalMails(
  query: string,
  source?: "imap" | "eml"
): Promise<LocalCachedMail[]> {
  const all = await getAllLocalMails();
  const q = String(query || "").trim().toLowerCase();
  return all.filter((m) => {
    if (source && m.source !== source) return false;
    if (!q) return true;
    const fromText = (m.from || []).map((a) => `${a.name} ${a.address}`).join(" ").toLowerCase();
    const toText = (m.to || []).map((a) => `${a.name} ${a.address}`).join(" ").toLowerCase();
    return (
      String(m.subject || "").toLowerCase().includes(q) ||
      fromText.includes(q) ||
      toText.includes(q) ||
      String(m.text || "").toLowerCase().includes(q)
    );
  });
}

export async function clearLocalMailsBySource(source: "imap" | "eml"): Promise<void> {
  const db = await openMailDb();
  if (!db) return;
  const all = await getAllLocalMails();
  const ids = all.filter((m) => m.source === source).map((m) => m.id);
  if (!ids.length) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const id of ids) store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function parseSimpleEml(filename: string, raw: string): LocalCachedMail {
  const norm = raw.replace(/\r\n/g, "\n");
  const splitIdx = norm.indexOf("\n\n");
  const headerBlock = splitIdx >= 0 ? norm.slice(0, splitIdx) : norm;
  const bodyBlock = splitIdx >= 0 ? norm.slice(splitIdx + 2) : "";

  const unfolded = headerBlock.replace(/\n[ \t]+/g, " ");
  const headers: Record<string, string> = {};
  for (const line of unfolded.split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const k = line.slice(0, colon).trim().toLowerCase();
    const v = line.slice(colon + 1).trim();
    if (!headers[k]) headers[k] = v;
  }

  const parseAddr = (rawAddr: string | undefined) => {
    if (!rawAddr) return [];
    return rawAddr
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const m = part.match(/^(?:"?([^"]*)"?\s*)?<([^>]+)>$/);
        if (m) return { name: (m[1] || "").trim(), address: m[2].trim() };
        return { name: "", address: part };
      });
  };

  let dateIso: string | null = null;
  if (headers["date"]) {
    const dt = new Date(headers["date"]);
    if (!Number.isNaN(dt.getTime())) dateIso = dt.toISOString();
  }

  const looksHtml = /<(html|body|div|table|p|br)\b/i.test(bodyBlock);
  return {
    id: `eml:${filename}:${dateIso || Date.now()}`,
    source: "eml",
    folder: "LOCAL_EML",
    uid: Math.floor(Math.random() * 1_000_000_000),
    subject: headers["subject"] || filename.replace(/\.eml$/i, ""),
    from: parseAddr(headers["from"]),
    to: parseAddr(headers["to"]),
    cc: parseAddr(headers["cc"]),
    date: dateIso,
    seen: true,
    flagged: false,
    hasAttachments: false,
    size: raw.length,
    html: looksHtml ? bodyBlock : "",
    text: looksHtml ? bodyBlock.replace(/<[^>]+>/g, " ") : bodyBlock,
    cachedAt: Date.now(),
  };
}
