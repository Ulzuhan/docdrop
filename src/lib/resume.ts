import { claveDesdeFragmento } from "./e2ee";

const prefix = "docdrop:resume:v2:";
const day = 24 * 3600 * 1000;

export interface Checkpoint {
  id: string;
  fragment?: string;
  legacy?: boolean;
  created: number;
  confirmed: number;
}

export async function scopeFor(account: string) {
  if (!globalThis.crypto?.subtle) return "";
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(account));
  return prefix + Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("") + ":";
}

// Neither an invitation nor an account address belongs in a storage key.
export function markerFor(scope: string, file: Pick<File, "name" | "type" | "size" | "lastModified">, encrypted: boolean, hours: number, limit: number) {
  if (!scope) return "";
  return scope + JSON.stringify([file.name, file.type, file.size, file.lastModified, encrypted, hours, limit]);
}

export function readMarker(key: string, encrypted?: boolean): Checkpoint | undefined {
  if (!key) return;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const value: Checkpoint = JSON.parse(raw);
    if (!/^[a-f0-9]{12,64}$/.test(value.id) || !Number.isFinite(value.created) ||
        !Number.isSafeInteger(value.confirmed) || value.confirmed < 0) return;
    if (value.created + day <= Date.now()) {
      localStorage.removeItem(key);
      return;
    }
    if (encrypted === true && !claveDesdeFragmento(value.fragment ?? "")) return;
    if (encrypted === false && value.fragment !== undefined) return;
    return value;
  } catch { return; }
}

// Commit the session and its key together. Never pair a new key with old bytes.
export function writeMarker(key: string, value: Checkpoint) {
  if (!key) return;
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage unavailable. */ }
}

export function forgetMarker(key: string, id: string) {
  try {
    if (readMarker(key)?.id === id) localStorage.removeItem(key);
  } catch { /* Storage unavailable. */ }
}

export async function hasPending(account: string) {
  const scope = await scopeFor(account);
  try {
    return Boolean(scope) && Object.keys(localStorage).some(k => k.startsWith(scope) && readMarker(k));
  } catch { return false; }
}

// v3.3.2 used two independent entries shared across accounts on this browser.
// They are only candidates until the server confirms ownership and the client
// verifies the bytes. Keep both entries until the same upload has finished.
function oldKeys(file: File) {
  const suffix = [file.name, file.size, file.lastModified].join(":");
  return ["docdrop:upload:" + suffix, "docdrop:e2ee:pendiente:" + suffix];
}

export function legacyMarker(file: File, encrypted: boolean): Checkpoint | undefined {
  try {
    const [upload, key] = oldKeys(file);
    const id = localStorage.getItem(upload);
    if (!id || !/^[a-f0-9]{12,64}$/.test(id)) return;
    const fragment = localStorage.getItem(key) ?? undefined;
    if (encrypted ? !fragment || !claveDesdeFragmento(fragment) : fragment !== undefined) return;
    return { id, fragment, created: Date.now(), confirmed: 0, legacy: true };
  } catch { return; }
}

export function forgetLegacy(file: File, id: string, fragment?: string) {
  try {
    const [upload, key] = oldKeys(file);
    if (localStorage.getItem(upload) !== id || (localStorage.getItem(key) ?? undefined) !== fragment) return;
    localStorage.removeItem(upload);
    if (fragment) localStorage.removeItem(key);
  } catch { /* Storage unavailable. */ }
}

/** The server never receives a key or an encrypted file's original name. */
export interface PendingUpload {
  id: string;
  name?: string;
  size: number;
  confirmedBytes: number;
  sessionExpiresAt: number;
  ttlHours: number;
  maxDownloads: number;
  encrypted: boolean;
  active: boolean;
}

export interface LocalResume {
  marker: string;
  checkpoint: Checkpoint;
  name: string;
  type: string;
  size: number;
  encrypted: boolean;
  hours: number;
  limit: number;
}

export async function localResumes(account: string): Promise<Map<string, LocalResume>> {
  const scope = await scopeFor(account);
  const found = new Map<string, LocalResume>();
  if (!scope) return found;
  try {
    for (const marker of Object.keys(localStorage)) {
      if (!marker.startsWith(scope)) continue;
      try {
        const [name, type, size, modified, encrypted, hours, limit] = JSON.parse(marker.slice(scope.length));
        if (typeof name !== "string" || typeof type !== "string" || typeof encrypted !== "boolean" ||
            !Number.isSafeInteger(size) || size < 0 || !Number.isFinite(modified) ||
            !Number.isSafeInteger(hours) || !Number.isSafeInteger(limit)) continue;
        const checkpoint = readMarker(marker, encrypted);
        if (checkpoint) found.set(checkpoint.id, { marker, checkpoint, name, type, size, encrypted, hours, limit });
      } catch { /* Ignore one unreadable entry, keep the rest. */ }
    }
  } catch { /* Browser storage disabled. Server-side reservations remain visible. */ }
  return found;
}

export function matchesOriginal(file: File, session: PendingUpload, local?: LocalResume) {
  if (session.encrypted && (!local?.checkpoint.fragment || !local.encrypted || local.checkpoint.id !== session.id)) return false;
  if (local && (file.name !== local.name || file.size !== local.size ||
    (session.encrypted && (file.type || "application/octet-stream") !== (local.type || "application/octet-stream")))) return false;
  return session.encrypted || (file.size === session.size && (!!local || file.name === session.name));
}
