/**
 * The upload queue.
 *
 * Touch screens send one file at a time. Other devices send two: firing them all at once splits the bandwidth
 * across many connections and nothing finishes, which with multi-GB videos is
 * the worst possible outcome. Two keeps the link busy and something visibly
 * moving.
 *
 * Encryption is on by default and decided per upload. When it is on, the key
 * is born here, written to the local keyring before the first byte leaves
 * (a resume with a lost key would produce a Frankenstein bundle), and moved to
 * hang off the file id once the upload completes. The transport underneath
 * (`chunked-upload.ts`) keeps the checkpoint local to this browser.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { claveDesdeFragmento } from "./e2ee";
import { type Checkpoint, forgetLegacy, legacyMarker, forgetMarker, hasPending, markerFor, readMarker, scopeFor } from "./resume";
import { uploadFileInChunks, type UploadHandle, type UploadResult } from "@/lib/chunked-upload";
import {
  NOMBRE_CIFRADO,
  TIPO_CIFRADO,
  consolidarClave,
  fuenteCifrada,
  uploadSize,
} from "@/lib/e2ee-client";

export type ItemState = "pending" | "uploading" | "done" | "error" | "cancelled";

export type Ticket = { marker?: string; checkpoint: Checkpoint };

export interface QueueItem {
  ticket?: Ticket;
  verifying?: boolean;
  discarding?: boolean;
  key: string;
  batch:number;
  batchSize:number;
  file: File;
  state: ItemState;
  settings: Pick<QueueOptions, "ttlHours" | "maxDownloads" | "encrypt">;
  confirmed: number;
  finishing?: boolean;
  /** Live progress includes bytes that may still need retransmission. */
  loaded: number;
  /** Bytes on the wire for this upload (the encrypted bundle is a little larger). */
  total: number;
  resumed: boolean;
  /** When this attempt started moving bytes, and how many it already had then. */
  startedAt?: number;
  baseline?: number;
  error?: string;
  result?: UploadResult & { encrypted: boolean };
}

export interface QueueOptions {
  account: string;
  ttlHours: number;
  maxDownloads: number;
  /** Encrypt in the browser before the first byte leaves it. */
  encrypt: boolean;
  onReservation?: () => void;
  onRejected?: (id: string, reason: "FILE_MISMATCH" | "START_FRESH") => void;
  onCompleted?: (result: UploadResult & {encrypted:boolean}) => void;
  /** Extra headers on every upload request: how the guest page authenticates. */
  headers?: Record<string, string>;
  /** Called on 401. The dashboard signs in again; the guest page shows its own message. */
  onUnauthorized?: () => void;
}

const MAX_PARALLEL = 2;

export function useUploadQueue({
  account,
  ttlHours,
  maxDownloads,
  encrypt,
  onCompleted,
  onReservation,
  onRejected,
  headers,
  onUnauthorized,
}: QueueOptions) {
  const [recoverable, setRecoverable] = useState(false);
  useEffect(() => {
    let current = true;
    void hasPending(account).then(value => { if (current) setRecoverable(value); });
    return () => { current = false; };
  }, [account]);
  const [items, setItems] = useState<QueueItem[]>([]);
  // The queue lives in a ref and state mirrors it for painting: the logic reads
  // the current list outside the render cycle, and never mutates an object
  // already handed to React.
  const queue = useRef<QueueItem[]>([]);
  const handles = useRef(new Map<string, UploadHandle>());
  const running = useRef(0);
  const batchNumber = useRef(0);
  const acquiring = useRef(false);
  const wakeLock = useRef<WakeLockSentinel | null>(null);
  // Snapshot settings on selection. A retry must keep the original encryption mode.
  const options = useRef({ ttlHours, maxDownloads, encrypt, headers, onCompleted, onUnauthorized, onReservation, onRejected });
  useEffect(() => {
    options.current = { ttlHours, maxDownloads, encrypt, headers, onCompleted, onUnauthorized, onReservation, onRejected };
  }, [ttlHours, maxDownloads, encrypt, headers, onCompleted, onUnauthorized, onReservation, onRejected]);

  const commit = useCallback((next: QueueItem[]) => {
    queue.current = next;
    setItems(next);
  }, []);

  const update = useCallback(
    (key: string, patch: Partial<QueueItem>) => {
      commit(queue.current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
    },
    [commit]
  );

  /**
   * Keeps the screen awake while uploading. On a phone, locking the screen
   * suspends the upload: resuming saves the progress but forces the person to
   * come back and pick the file again. This avoids that in the first place.
   */
  const acquireWakeLock = useCallback(async () => {
    if (acquiring.current || wakeLock.current || !("wakeLock" in navigator)) return;
    acquiring.current = true;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (!running.current) { await lock.release(); return; }
      wakeLock.current = lock;
      lock.addEventListener("release", () => {
        if (wakeLock.current === lock) wakeLock.current = null;
      });
    } catch {
      // The browser may refuse (background tab, low battery).
    } finally {
      acquiring.current = false;
    }
  }, []);

  const releaseWakeLock = useCallback(() => {
    wakeLock.current?.release().catch(() => {});
    wakeLock.current = null;
  }, []);

  // The system drops the lock when the tab is hidden; take it again on return.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === "visible" && running.current > 0) void acquireWakeLock();
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [acquireWakeLock]);

  const pumpRef = useRef<() => void>(() => {});

  const pump = useCallback(() => {
    // Touch screens use one file and one part at a time.
    const limit = matchMedia("(pointer: coarse)").matches ? 1 : MAX_PARALLEL;
    for (const item of queue.current) {
      if (running.current >= limit) break;
      if (item.state !== "pending") continue;

      const { key, file } = item;
      // Two equal fingerprints share a checkpoint (also with older versions).
      // Never allow two writers to resume or overwrite it at the same time.
      if (queue.current.some(other => (other.state === "uploading" || other.discarding) &&
          other.file.size === file.size && other.file.name === file.name &&
          other.file.lastModified === file.lastModified)) continue;
      const opts = { ...options.current, ...item.settings };
      running.current += 1;
      update(key, { state: "uploading" });
      void acquireWakeLock();

      const onProgress = ({ loaded, confirmed, total, resumed }: { loaded: number; confirmed: number; total: number; resumed: boolean }) => {
        const current = queue.current.find((it) => it.key === key);
        const patch: Partial<QueueItem> = { loaded, confirmed, total, resumed, finishing: !current?.verifying && confirmed === total };
        if (!current || current.state !== "uploading") return;
        if (current.startedAt === undefined) {
          patch.startedAt = Date.now();
          patch.baseline = loaded;
        }
        update(key, patch);
      };

      // `fuenteCifrada` is asynchronous (it encrypts the header), so the handle
      // is assembled in two steps: the outer promise chains source → transport,
      // and `abort` is re-pointed at the real transport as soon as it exists.
      let cancelled = false;
      const control = { abort: () => { cancelled = true; } };
      const promise: Promise<UploadResult & { encrypted: boolean }> = (async () => {
        if (!navigator.onLine) throw new Error("Network unavailable");
        const marker = item.ticket?.marker || markerFor(await scopeFor(account), file, opts.encrypt, opts.ttlHours, opts.maxDownloads);
        const checkpoint = item.ticket?.checkpoint ?? readMarker(marker, opts.encrypt) ?? legacyMarker(file, opts.encrypt);
        if (checkpoint && queue.current.some(it => it.key !== key && it.ticket?.checkpoint.id === checkpoint.id)) {
          throw new Error("ALREADY_QUEUED");
        }
        if (checkpoint) update(key, { confirmed: checkpoint.confirmed, loaded: checkpoint.confirmed });
        const send = async (checkpoint?: ReturnType<typeof readMarker>) => {
          const previousKey = checkpoint?.fragment ? claveDesdeFragmento(checkpoint.fragment) : null;
          const source = opts.encrypt ? await fuenteCifrada(file, previousKey ?? undefined) : undefined;
          if (cancelled) throw new Error("ABORTED");
          const inner = uploadFileInChunks(file, {
            marker, checkpoint, fragment: source?.fragmento,
            ttlHours: opts.ttlHours,
            maxDownloads: opts.maxDownloads,
            onSession: (saved) => {
              update(key, { ticket: { marker, checkpoint: { ...saved } } });
              options.current.onReservation?.();
            },
            onVerify: verifying => {
              const job = queue.current.find(it => it.key === key);
              if (job) update(key, { verifying, finishing: !verifying && job.confirmed === job.total });
            },
            onProgress,
            headers: opts.headers,
            fuente: source,
            neutro: { filename: NOMBRE_CIFRADO, mimeType: TIPO_CIFRADO },
          });
          control.abort = () => { cancelled = true; inner.abort(); };
          const result = await inner.promise;
          if (source) consolidarClave(file, result.id, source.fragmento);
          forgetMarker(marker, result.id);
          forgetLegacy(file, result.id, source?.fragmento);
          if (!source) return { ...result, encrypted: false };
          // The useful link carries the key; the real name is the file's own.
          return {
            ...result,
            originalName: file.name,
            downloadUrl: `${result.downloadUrl}#${source.fragmento}`,
            encrypted: true,
          };
        };
        async function attempt() {
          try {
            return await send(checkpoint);
          } catch (error) {
            if (cancelled) throw new Error("ABORTED", { cause: error });
            // A stale session must never lend its encryption key to a new one.
            if (checkpoint && !item.ticket && error instanceof Error && error.message === "START_FRESH") return send();
            throw error;
          }
        }
        // Two tabs must not replace each other's saved key. API checks still
        // apply across devices and when the browser lacks Web Locks.
        if (!marker || !navigator.locks?.request) return attempt();
        return navigator.locks.request(marker, { ifAvailable: true }, lock => {
          if (!lock) throw new Error("ALREADY_QUEUED");
          return attempt();
        });
      })();
      handles.current.set(key, { promise, abort: () => control.abort() });

      promise
        .then((result) => {
          const current = queue.current.find((it) => it.key === key);
          update(key, { state: "done", ticket: undefined, verifying: false, result, loaded: current?.total ?? result.size });
          void hasPending(account).then(setRecoverable);
          options.current.onCompleted?.(result);
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : "Upload failed";
          const ticket = queue.current.find(it => it.key === key)?.ticket;
          options.current.onReservation?.();
          void hasPending(account).then(setRecoverable);
          if (ticket && options.current.onRejected && (message === "FILE_MISMATCH" || message === "START_FRESH")) {
            // Return to the original picker. Retrying an unrelated File would fail again.
            commit(queue.current.filter(it => it.key !== key));
            options.current.onRejected(ticket.checkpoint.id, message);
            return;
          }
          update(key, { verifying: false, ...(message === "FILE_MISMATCH" || message === "START_FRESH" ? {ticket: undefined} : {}) });
          if (message === "UNAUTHORIZED") {
            if (options.current.onUnauthorized) {
              update(key, { state: "error", finishing: false, error: opts.headers?.["x-docdrop-guest"] ? "This link no longer allows uploads" : "UNAUTHORIZED" });
              options.current.onUnauthorized();
            } else {
              window.location.href = "/api/auth/login";
            }
            return;
          }
          const saved = queue.current.find(it => it.key === key)?.confirmed ?? 0;
          update(key, { loaded: saved, finishing: false });
          if (message === "ABORTED") {
            update(key, { state: "cancelled" });
          } else {
            update(key, { state: "error", error: message });
          }
        })
        .finally(() => {
          handles.current.delete(key);
          running.current -= 1;
          if (running.current === 0) releaseWakeLock();
          setTimeout(() => pumpRef.current(), 0);
        });
    }
  }, [account, acquireWakeLock, releaseWakeLock, update, commit]);

  useEffect(() => {
    pumpRef.current = pump;
  }, [pump]);

  const enqueue = useCallback(
    (files: File[], settings?:QueueItem["settings"], ticket?: Ticket) => {
      if (files.length === 0 || (ticket && (files.length !== 1 ||
        queue.current.some(it => it.ticket?.checkpoint.id === ticket.checkpoint.id)))) return;
      const batch=++batchNumber.current;
      const { ttlHours, maxDownloads, encrypt } = settings ?? options.current;
      commit([
        ...queue.current,
        ...files.map((file, i) => ({
          // Stable even when name and size repeat within the same batch.
          key: `${batch}:${i}`,
          batch,batchSize:files.length,
          file,
          settings: { ttlHours, maxDownloads, encrypt },
          state: "pending" as ItemState,
          ticket,
          confirmed: ticket?.checkpoint.confirmed ?? 0,
          loaded: ticket?.checkpoint.confirmed ?? 0,
          total: uploadSize(file, encrypt),
          resumed: false,
        })),
      ]);
      setTimeout(() => pumpRef.current(), 0);
    },
    [commit]
  );

  const cancel = useCallback((key: string) => {
    const item = queue.current.find(it => it.key === key);
    if (item?.state === "pending") update(key, { state: "cancelled" });
    else handles.current.get(key)?.abort();
  }, [update]);

  /** Puts a failed or cancelled item back at the end of the queue. */
  const retry = useCallback(
    (key: string) => {
      const item = queue.current.find((it) => it.key === key);
      if (!item || item.discarding || (item.state !== "error" && item.state !== "cancelled")) return;
      commit([...queue.current.filter(it => it.key !== key), {
        ...item, state: "pending", error: undefined, startedAt: undefined, baseline: undefined
      }]);
      setTimeout(() => pumpRef.current(), 0);
    },
    [commit]
  );

  // Removing a finished row is local. Releasing a reservation is a separate,
  // explicit action, scoped to the upload ID (never a published file URL).
  const remove = useCallback((key: string) => {
    commit(queue.current.filter(it => it.key !== key || it.state === "uploading" || !!it.ticket));
  }, [commit]);

  const discard = useCallback(async (ticket: Ticket) => {
    const { id } = ticket.checkpoint;
    if (!/^[a-f0-9]{12,64}$/.test(id)) return false;
    const item = queue.current.find(it => it.ticket?.checkpoint.id === id);
    if (item && (item.discarding || item.state === "uploading" || item.state === "pending")) return false;
    if (item) update(item.key, { discarding: true });
    try {
      const response = await fetch("/api/upload/" + id, {
        method: "DELETE",
        headers: { ...options.current.headers, "X-DocDrop-Confirmed-Bytes": String(ticket.checkpoint.confirmed) },
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 401) options.current.onUnauthorized?.();
      if (response.status === 404 && item && options.current.onRejected) {
        // A different tab may have published the upload. Leave the local key
        // in place until the refreshed library confirms the result.
        commit(queue.current.filter(it => it.key !== item.key));
        options.current.onRejected(id, "START_FRESH");
        return true;
      }
      if (response.status === 409 && item) {
        // An acknowledgement may have been lost. Refresh the progress, but
        // leave a second discard decision to the user.
        const state = await fetch("/api/upload/" + id, {
          headers: options.current.headers, cache: "no-store", signal: AbortSignal.timeout(15_000),
        });
        if (state.ok) {
          const info = await state.json();
          if (info.uploadId === id && info.size === item.total && Array.isArray(info.received)) {
            const n = info.received.reduce((sum: number, index: number) =>
              sum + Math.min(info.chunkSize, info.size - index * info.chunkSize), 0);
            if (Number.isSafeInteger(n) && n >= 0 && n <= info.size) update(item.key, { loaded: n, confirmed: n });
          }
        }
      }
      if (!response.ok) return false;
      const result = await response.json();
      if (result.ok !== true || result.id !== id) return false;
      if (ticket.marker) forgetMarker(ticket.marker, id);
      if (item) commit(queue.current.filter(it => it.key !== item.key));
      void hasPending(account).then(setRecoverable);
      return true;
    } catch { return false; }
    finally {
      if (item && queue.current.some(it => it.key === item.key)) {
        update(item.key, { discarding: false });
      }
      options.current.onReservation?.();
      pumpRef.current();
    }
  }, [account, commit, update]);

  const clearFinished = useCallback(() => {
    commit(queue.current.filter(it => it.state !== "done"));
  }, [commit]);

  return { recoverable, items, enqueue, cancel, retry, remove, discard, clearFinished };
}
