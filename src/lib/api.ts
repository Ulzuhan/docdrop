/**
 * The HTTP surface the screens talk to, typed once. Every function swallows
 * network failures into a result the caller can render; nothing here throws
 * for an expected server answer.
 */

// A tab may outlive its account cookie. An optional consistency check,
// never a credential, keeps it from working against another account.
const marker = typeof document !== "undefined" && document.getElementById("app")?.dataset.account;
export const accountHeaders: Record<string, string> = marker ? { "X-DocDrop-Account": marker } : {};

export interface FileInfo {
  id: string;
  originalName: string;
  size: number;
  mimeType: string;
  uploadedAt: number;
  expiresAt: number;
  downloadCount: number;
  maxDownloads: number;
  uploadedBy?: string;
  /** The content is an encrypted bundle: name and type above are placeholders. */
  encrypted?: boolean;
}

/** What `/api/info` adds for whoever holds a link. */
export interface PublicFileInfo extends FileInfo {
  /** The bundle's encrypted header in base64; only the key in the link opens it. */
  header?: string;
}

export interface StorageInfo {
  usedBytes: number;
  totalBytes: number;
}

export interface GuestLink {
  requestId: string;
  token: string;
  label?: string | null;
  createdAt: number;
  expiresAt: number;
  uploadCount: number;
}

export interface GuestInfo {
  label: string | null;
  expiresAt: number;
}

export async function deleteFile(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/files/${id}`, { method: "DELETE", headers: accountHeaders });
    return res.ok;
  } catch {
    return false;
  }
}

export async function createGuestLink(input: {
  ttlHours: number;
  label?: string;
}): Promise<{ ok: true; link: GuestLink } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/guest-links", {
      method: "POST",
      headers: { ...accountHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ ttlHours: input.ttlHours, label: input.label || undefined }),
    });
    const data = (await res.json().catch(() => ({}))) as { link?: GuestLink; error?: string };
    if (!res.ok || !data.link) return { ok: false, error: data.error || "Could not create the link" };
    return { ok: true, link: data.link };
  } catch {
    return { ok: false, error: "Network error" };
  }
}

export async function revokeGuestLink(token: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/guest-links/${token}`, { method: "DELETE", headers: accountHeaders });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchGuestInfo(token: string): Promise<GuestInfo | null> {
  try {
    const res = await fetch(`/api/guest/${token}`);
    if (!res.ok) return null;
    return (await res.json()) as GuestInfo;
  } catch {
    return null;
  }
}

export type InfoResult =
  | { ok: true; info: PublicFileInfo }
  | { ok: false; error: string; status: number; reason: "expired" | "exhausted" | null };

export async function fetchFileInfo(id: string): Promise<InfoResult> {
  if (!/^(?:[0-9a-f]{12,64}|x[0-9a-f]{64})$/.test(id)) return { ok: false, status: 404, error: "File not found", reason: null };
  try {
    const res = await fetch(`/api/info/${id}`, {cache: "no-store", redirect: "error"});
    const data = (await res.json().catch(() => ({}))) as Partial<PublicFileInfo> & {
      error?: string;
      reason?: string;
    };
    if (!res.ok) {
      const reason = data.reason === "expired" || data.reason === "exhausted" ? data.reason : null;
      return { ok: false, error: data.error || "File not found", status: res.status, reason };
    }
    if (data.id !== id || typeof data.originalName !== "string" || typeof data.mimeType !== "string" ||
        !Number.isSafeInteger(data.size) || !Number.isFinite(data.expiresAt) || !Number.isFinite(data.uploadedAt) ||
        !Number.isSafeInteger(data.downloadCount) || !Number.isSafeInteger(data.maxDownloads)) {
      return { ok: false, error: "Invalid file information", status: 502, reason: null };
    }
    return { ok: true, info: data as PublicFileInfo };
  } catch {
    return { ok: false, error: "Could not load the file information", status: 0, reason: null };
  }
}

/** Closes the session here and returns where to go to close it at the provider. */
export async function signOut(): Promise<string> {
  try {
    const res = await fetch("/api/auth/logout", { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as { next?: string };
    return typeof data.next === "string" && data.next ? data.next : "/";
  } catch {
    return "/";
  }
}

export const SIGN_IN_URL = "/api/auth/login";
