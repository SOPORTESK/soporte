export interface StoredManualTask {
  type: string;
  label: string;
  subcategory?: string;
  start: number;
  agentEmail?: string;
}

export interface StoredStoppedManualTask {
  label: string;
  stoppedAt: number;
  agentEmail?: string;
}

const LEGACY_MANUAL_TASK_KEY = "sekunet_manual_task";
const LEGACY_MANUAL_TASK_STOPPED_KEY = "sekunet_manual_task_stopped";
const MAX_TASK_AGE_MS = 8 * 60 * 60 * 1000;

export function normalizeAgentEmail(email?: string | null): string {
  return String(email || "").trim().toLowerCase();
}

export function getManualTaskStorageKey(email?: string | null): string {
  const norm = normalizeAgentEmail(email);
  return norm ? `${LEGACY_MANUAL_TASK_KEY}_${norm}` : "";
}

export function getManualTaskStoppedKey(email?: string | null): string {
  const norm = normalizeAgentEmail(email);
  return norm ? `${LEGACY_MANUAL_TASK_STOPPED_KEY}_${norm}` : "";
}

function getCostaRicaDateStr(ts: number): string {
  return new Date(ts).toLocaleDateString("en-CA", { timeZone: "America/Costa_Rica" });
}

export function isValidManualTaskForAgent(
  parsed: unknown,
  email?: string | null,
  maxAgeMs = MAX_TASK_AGE_MS
): parsed is StoredManualTask {
  if (!parsed || typeof parsed !== "object") return false;
  const task = parsed as Partial<StoredManualTask>;
  if (!task.label || !task.start || typeof task.start !== "number") return false;

  const norm = normalizeAgentEmail(email);
  if (!norm) return false;

  // Reject tasks saved for a different user (prevents cross-account leak on shared origin)
  if (task.agentEmail && normalizeAgentEmail(task.agentEmail) !== norm) {
    return false;
  }

  const sameDay = getCostaRicaDateStr(task.start) === getCostaRicaDateStr(Date.now());
  return sameDay && Date.now() - task.start < maxAgeMs;
}

export function readScopedManualTask(
  email?: string | null,
  maxAgeMs = MAX_TASK_AGE_MS
): StoredManualTask | null {
  if (typeof window === "undefined") return null;
  const key = getManualTaskStorageKey(email);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isValidManualTaskForAgent(parsed, email, maxAgeMs)) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeScopedManualTask(
  email: string | null | undefined,
  task: Omit<StoredManualTask, "agentEmail">
): void {
  if (typeof window === "undefined") return;
  const norm = normalizeAgentEmail(email);
  const key = getManualTaskStorageKey(norm);
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify({ ...task, agentEmail: norm }));
    localStorage.removeItem(LEGACY_MANUAL_TASK_KEY);
  } catch {}
}

export function removeScopedManualTask(email?: string | null): void {
  if (typeof window === "undefined") return;
  const key = getManualTaskStorageKey(email);
  try {
    if (key) localStorage.removeItem(key);
    // Clean legacy unscoped key so it cannot leak into another user session
    localStorage.removeItem(LEGACY_MANUAL_TASK_KEY);
  } catch {}
}

export function readScopedStoppedTask(email?: string | null): StoredStoppedManualTask | null {
  if (typeof window === "undefined") return null;
  const key = getManualTaskStoppedKey(email);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredStoppedManualTask>;
    if (!parsed?.label || !parsed?.stoppedAt) return null;
    if (parsed.agentEmail && normalizeAgentEmail(parsed.agentEmail) !== normalizeAgentEmail(email)) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed as StoredStoppedManualTask;
  } catch {
    return null;
  }
}

export function writeScopedStoppedTask(
  email: string | null | undefined,
  data: Omit<StoredStoppedManualTask, "agentEmail">
): void {
  if (typeof window === "undefined") return;
  const norm = normalizeAgentEmail(email);
  const key = getManualTaskStoppedKey(norm);
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify({ ...data, agentEmail: norm }));
    localStorage.removeItem(LEGACY_MANUAL_TASK_STOPPED_KEY);
  } catch {}
}

export function removeScopedStoppedTask(email?: string | null): void {
  if (typeof window === "undefined") return;
  const key = getManualTaskStoppedKey(email);
  try {
    if (key) localStorage.removeItem(key);
    localStorage.removeItem(LEGACY_MANUAL_TASK_STOPPED_KEY);
  } catch {}
}
