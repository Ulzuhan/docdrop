import { forgetMarker, writeMarker, type Checkpoint } from "./resume";

export interface UploadResult {
  id: string;
  originalName: string;
  size: number;
  expiresAt: number;
  downloadUrl: string;
}

export interface UploadHandle {
  promise: Promise<UploadResult>;
  abort: () => void;
}

interface Progress {
  /** Live bytes include in-flight requests. Only confirmed bytes survive a pause. */
  confirmed: number;
  loaded: number;
  total: number;
  /** True when chunks from a previous attempt were reused. */
  resumed: boolean;
}

function check(signal: AbortSignal) {
  if (signal.aborted) throw new Error("ABORTED");
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    check(signal);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(new Error("ABORTED"));
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

class RequestFailure extends Error {
  constructor(public status: number, message: string) {
    super(status === 401 ? "UNAUTHORIZED" : status === 429 ? "Rate limit" : message);
  }
}

async function jsonOrThrow(res: Response, fallback: string): Promise<never | Record<string, unknown>> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new RequestFailure(res.status, (data as { error?: string }).error || fallback);
  return data as Record<string, unknown>;
}

/**
 * SHA-256 of the chunk, so the server can detect corruption.
 *
 * Returns null when it cannot be computed: crypto.subtle only exists in secure
 * contexts (HTTPS or localhost), so over plain HTTP on a local IP it is unavailable.
 * The upload still works in that case, just without this check.
 */
async function sha256Hex(blob: Blob | Uint8Array<ArrayBuffer>): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null;
    const digest = await crypto.subtle.digest("SHA-256", blob instanceof Blob ? await blob.arrayBuffer() : blob);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

/** Sends one chunk over XMLHttpRequest, so progress can be reported and cancelled. */
function putPart(
  uploadId: string,
  index: number,
  body: Uint8Array<ArrayBuffer>,
  signal: AbortSignal,
  onBytes: (bytes: number) => void,
  checksum: string | null,
  headers?: Record<string, string>
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    check(signal);
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    let idle: ReturnType<typeof setTimeout>;
    let stalled = false;
    function watch() {
      clearTimeout(idle);
      idle = setTimeout(() => { stalled = true; xhr.abort(); }, 60_000);
    }
    xhr.onloadend = () => {
      clearTimeout(idle);
      signal.removeEventListener("abort", abort);
    };
    let lastLoaded = 0;

    xhr.upload.addEventListener("progress", (e) => {
      // Reports the delta, not the total, so parallel chunks can be summed.
      watch();
      onBytes(e.loaded - lastLoaded);
      lastLoaded = e.loaded;
    });

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const receipt = JSON.parse(xhr.responseText);
          if (receipt.ok !== true || receipt.index !== index) throw new Error();
          resolve(receipt.alreadyReceived === true);
        } catch {
          onBytes(-lastLoaded);
          reject(new Error("Missing part confirmation"));
        }
      } else if (xhr.status === 401) {
        reject(new Error("UNAUTHORIZED"));
      } else {
        let message = `Failed to send part ${index + 1} (${xhr.status})`;
        try {
          message = JSON.parse(xhr.responseText).error || message;
        } catch {
          /* non-JSON response */
        }
        // Progress from this attempt does not count: subtract what was added.
        onBytes(-lastLoaded);
        reject(new RequestFailure(xhr.status, message));
      }
    };
    xhr.onerror = () => {
      onBytes(-lastLoaded);
      reject(new Error("Network error"));
    };
    xhr.onabort = () => {
      onBytes(-lastLoaded);
      reject(new Error(stalled ? "Network timeout" : "ABORTED"));
    };

    signal.addEventListener("abort", abort, { once: true });

    xhr.open("PUT", `/api/upload/${uploadId}/part/${index}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    if (checksum) xhr.setRequestHeader("X-Chunk-Sha256", checksum);
    for (const [name, value] of Object.entries(headers ?? {})) {
      xhr.setRequestHeader(name, value);
    }
    xhr.send(body);
    watch();
  });
}

export interface UploadOptions {
  marker: string;
  checkpoint?: Checkpoint;
  fragment?: string;
  ttlHours: number;
  maxDownloads?: number;
  onSession?: (checkpoint: Checkpoint) => void;
  onVerify?: (verifying: boolean) => void;
  onProgress?: (progress: Progress) => void;
  /** Chunks sent at once. More than one uses the link better. */
  concurrency?: number;
  /** Retries per chunk before giving up. */
  retries?: number;
  /** Extra headers on every request — how a guest link authenticates. */
  headers?: Record<string, string>;
  /**
   * La fuente cifrada, cuando la subida va de punta a punta (e2ee-client.ts).
   * Sustituye a los BYTES del fichero — otro tamaño, otro contenido, nombre
   * neutro — pero no a su identidad: la huella de reanudación sigue siendo la
   * del fichero en claro, que es lo que la persona vuelve a elegir. Como los
   * nonces son deterministas, la fuente reconstruida produce bytes idénticos y
   * la reanudación no se entera de que hay cifrado.
   */
  fuente?: { size: number; rango(start: number, end: number): Promise<Uint8Array> };
  /** Lo que el servidor debe apuntar como nombre y tipo cuando hay fuente. */
  neutro?: { filename: string; mimeType: string };
}

export function uploadFileInChunks(file: File, options: UploadOptions): UploadHandle {
  const controller = new AbortController();
  const concurrency = options.concurrency ?? (typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches ? 1 : 2);
  const retries = options.retries ?? 3;

  const { signal } = controller;
  const metadataSignal = () => AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  const { marker, fuente, headers } = options;
  const total = fuente?.size ?? file.size;
  const promise = (async (): Promise<UploadResult> => {
    let checkpoint = options.checkpoint;
    let chunkSize = 0;
    let totalParts = 0;
    let received: number[] = [];

    if (checkpoint) {
      const id = checkpoint.id;
      const res = await fetch(`/api/upload/${id}`, { headers, signal: metadataSignal(), cache: "no-store" });
      if (res.ok) {
        const state = await res.json();
        if (state.uploadId !== id || state.size !== total || state.encrypted !== Boolean(fuente)) {
          throw new Error("FILE_MISMATCH");
        }
        if (Number.isFinite(state.sessionExpiresAt)) checkpoint.created = state.sessionExpiresAt - 86400000;
        chunkSize = state.chunkSize;
        totalParts = state.totalParts;
        received = state.received ?? [];
      } else if (res.status === 404 || res.status === 410) {
        // A completed transfer has the same ID. A lost POST response must
        // never cause a second copy or spend a download to check the first.
        // Old keys are unscoped. A 404 may mean the user switched accounts.
        if (checkpoint.legacy) throw new Error("START_FRESH");
        const finished = await completed(id);
        if (finished) return finished;
        forgetMarker(marker, id);
        throw new Error("START_FRESH");
      } else {
        // Auth, throttling and gateway failures say nothing about the parts.
        throw new RequestFailure(res.status, "Could not fetch upload status");
      }
    }

    async function completed(id: string): Promise<UploadResult | null> {
      const res = await fetch(`/api/info/${id}`, { signal: metadataSignal(), cache: "no-store" });
      if (res.status === 404 || res.status === 410) return null;
      const info = await jsonOrThrow(res, "Could not fetch file status");
      if (info.id !== id || info.size !== total || Boolean(info.encrypted) !== Boolean(fuente) ||
          typeof info.expiresAt !== "number") throw new Error("Incompatible file");
      return { id, size: total, originalName: file.name, expiresAt: info.expiresAt, downloadUrl: "/d/" + id };
    }

    if (!checkpoint) {
      check(signal);
      const res = await fetch("/api/upload/init", {
        // If pause arrives while init is being acknowledged, remember the
        // accepted reservation before stopping. Never send a block after pause.
        method: "POST", signal: AbortSignal.timeout(30_000),
        headers: { "Content-Type": "application/json", ...options.headers },
        body: JSON.stringify({
          filename: fuente ? options.neutro?.filename ?? "encrypted" : file.name,
          size: total,
          mimeType: fuente
            ? options.neutro?.mimeType ?? "application/octet-stream"
            : file.type || "application/octet-stream",
          ttlHours: options.ttlHours,
          maxDownloads: options.maxDownloads ?? 0,
          encrypted: Boolean(fuente),
        }),
      });
      if (res.status === 401) throw new Error("UNAUTHORIZED");
      const data = await jsonOrThrow(res, "Could not start the upload");
      checkpoint = { id: data.uploadId as string, fragment: options.fragment, created: Date.now(), confirmed: 0 };
      chunkSize = data.chunkSize as number;
      totalParts = data.totalParts as number;
      if (!/^[a-f0-9]{12,64}$/.test(checkpoint.id)) throw new Error("Invalid upload ID");
      if (typeof data.sessionExpiresAt === "number") checkpoint.created = data.sessionExpiresAt - 86400000;
      writeMarker(marker, checkpoint);
    }
    const saved = checkpoint;
    options.onSession?.(saved);
    check(signal);
    const uploadId = saved.id;
    if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0 || totalParts !== Math.ceil(total / chunkSize)) {
      throw new Error("Invalid upload geometry");
    }
    const done = new Set(received.filter(i => Number.isInteger(i) && i >= 0 && i < totalParts));
    const pending = Array.from({ length: totalParts }, (_, i) => i).filter(i => !done.has(i));
    const bytes = (i: number) => Math.min(chunkSize, total - i * chunkSize);
    let confirmed = [...done].reduce((sum, i) => sum + bytes(i), 0);
    let inFlight = 0;
    function report(delta: number) {
      inFlight += delta;
      options.onProgress?.({
        loaded: Math.min(total, confirmed + inFlight), confirmed, total, resumed: done.size > 0
      });
    }
    async function verify(index: number, expected: string | null) {
      check(signal);
      const response = await fetch(`/api/upload/${uploadId}?verify=${index}`, { headers, signal: metadataSignal(), cache: "no-store" });
      const verified = await jsonOrThrow(response, "Could not fetch upload status");
      if (!expected || !verified.sha256 || expected !== verified.sha256) throw new Error("FILE_MISMATCH");
    }
    if (done.size) options.onVerify?.(true);
    report(0);
    // Filename, size and modification time are only hints. Verify every
    // committed range before allowing any more bytes into this session.
    for (const index of done) {
      check(signal);
      const start = index * chunkSize;
      const end = start + bytes(index);
      const data = fuente ? await fuente.rango(start, end) as Uint8Array<ArrayBuffer> : file.slice(start, end);
      await verify(index, await sha256Hex(data));
    }
    if (done.size) options.onVerify?.(false);
    saved.confirmed = confirmed;
    delete saved.legacy;
    writeMarker(marker, saved);
    let cursor = 0;
    async function worker() {
      while (cursor < pending.length) {
        check(signal);
        const index = pending[cursor++];
        const start = index * chunkSize;
        const end = start + bytes(index);
        const data = fuente
          ? await fuente.rango(start, end) as Uint8Array<ArrayBuffer>
          : file.slice(start, end);
        check(signal);
        // A service worker can retain Blob-backed XHR bodies beyond the
        // lifetime of the request in Chromium. Send the same bounded byte
        // buffer we hash so multi-GiB transfers do not exhaust the blob pool.
        const body = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
        const checksum = await sha256Hex(body);
        check(signal);
        let attempt = 0;
        let sent = 0;
        for (;;) {
          check(signal);
          try {
            const duplicate = await putPart(uploadId, index, body, signal, delta => {
              sent += delta;
              report(delta);
            }, checksum, headers);
            // Another device may have claimed this part after our initial GET.
            // The API never overwrites it. Check its actual contents before counting it.
            if (duplicate) await verify(index, checksum);
            confirmed += body.byteLength;
            saved.confirmed = confirmed;
            writeMarker(marker, saved);
            report(-sent);
            break;
          } catch (error) {
            check(signal);
            if (error instanceof RequestFailure && error.status < 500 && ![408, 422].includes(error.status)) throw error;
            if (error instanceof Error && ["UNAUTHORIZED", "FILE_MISMATCH"].includes(error.message)) throw error;
            if (sent) { report(-sent); sent = 0; }
            if (navigator.onLine === false || ++attempt > retries) throw error;
            await delay(1000 * attempt, signal);
          }
        }
      }
    }

    try {
      await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, worker));
    } catch (error) {
      // If one worker fails, stop its sibling before releasing this queue slot.
      controller.abort();
      throw error;
    }
    check(signal);
    try {
      const res = await fetch(`/api/upload/${uploadId}/complete`, { method: "POST", headers, signal: metadataSignal() });
      const result = await jsonOrThrow(res, "Could not complete the upload");
      if (result.id !== uploadId || result.size !== total || typeof result.downloadUrl !== "string") {
        throw new Error("Missing upload confirmation");
      }
      return result as unknown as UploadResult;
    } catch (error) {
      check(signal);
      if (error instanceof RequestFailure && error.status < 500) throw error;
      const finished = await completed(uploadId);
      if (finished) return finished;
      throw error;
    }
  })();

  return {
    promise: promise.catch((error: unknown) => {
      if (signal.aborted && error instanceof Error && error.name === "AbortError") throw new Error("ABORTED");
      throw error;
    }),
    abort: () => controller.abort(),
  };
}
