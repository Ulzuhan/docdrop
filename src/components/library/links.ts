import { claveDesdeFragmento } from "@/lib/e2ee";
import { accountHeaders, type PublicFileInfo } from "@/lib/api";
import { live, type Item } from "./data";

export interface Bundle {
  key: string;
  ids: string[];
  createdAt: number;
  expiresAt: number;
}
export interface Manifest {
  expiresAt: number;
  files: (PublicFileInfo | null)[];
}

// Positional fragments only exist on the client. Blank slots keep every
// following key aligned after a file expires or the owner removes it.
export function bundleURL(bundle: Bundle, items: Map<string, Item>, now: number): string {
  const entries = bundle.ids.map((id) => items.get(id));
  if (bundle.expiresAt <= now || !entries.some((item) => item && live(item, now))) return "";
  const keys: string[] = [];
  for (const file of entries) {
    if (file && live(file, now) && file.encrypted) {
      if (!file.fragment || !claveDesdeFragmento(file.fragment)) return "";
      keys.push(file.fragment);
    } else keys.push("");
  }
  return location.origin + "/s/" + bundle.key + (keys.some(Boolean) ? "#" + keys.join(".") : "");
}
export function bundleKeys(hash: string, length: number) {
  const parts = hash.slice(1).split(".");
  if (parts.length !== length || length > 32) return [];
  return parts.map((k) => (/^[A-Za-z0-9_-]{43}$/.test(k) ? k : ""));
}
export function keyFromURL(input: string, id: string) {
  try {
    const u = new URL(input.trim());
    if (u.origin !== location.origin || u.username || u.password || u.pathname !== "/d/" + id) return null;
    const key = u.hash.slice(1);
    return claveDesdeFragmento(key) ? key : null;
  } catch {
    return null;
  }
}
type Result<T> = { ok: true; value: T; headers: Headers } | { ok: false; status: number };
export async function request<T>(
  path: string,
  method = "GET",
  body?: object,
  signal?: AbortSignal,
  etag?: string,
): Promise<Result<T>> {
  const control = new AbortController();
  const cancel = () => control.abort();
  if (signal?.aborted) return { ok: false, status: 0 };
  const timer = setTimeout(cancel, 20000);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const res = await fetch(path, {
      method,
      cache: "no-store",
      redirect: "error",
      signal: control.signal,
      headers: {
        ...accountHeaders,
        ...(body ? { "Content-Type": "application/json" } : etag ? { "If-None-Match": etag } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return res.ok
      ? { ok: true, value: (await res.json()) as T, headers: res.headers }
      : { ok: false, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export async function eachLimit<T>(items: T[], task: (item: T) => Promise<boolean>) {
  let i = 0,
    failures = 0;
  const run = async () => {
    while (i < items.length) {
      const item = items[i++];
      try {
        if (!(await task(item))) failures++;
      } catch {
        failures++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(items.length, 4) }, run));
  return failures;
}
