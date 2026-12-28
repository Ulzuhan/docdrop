import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EntradaLlavero } from "@/lib/e2ee-client";
import { useNow } from "@/lib/use-now";
import {
  fromInfo,
  jobFor,
  type StoredFile,
  type Snapshot,
  type Item,
  type Capacity,
  type Model,
} from "./data";
import { request } from "./links";
import type { PendingUpload } from "@/lib/resume";
import type { QueueItem } from "@/lib/upload-queue";
import type { Key } from "./copy";

const empty: Capacity = { usedBytes: 0, totalBytes: 0, maxFileBytes: 0, reservedBytes: 0 };
const noPending: PendingUpload[] = [];
type Library = { pendingUploads: PendingUpload[]; storage: Capacity; files: StoredFile[]; offset: number };
type Failure = Extract<Key, "network" | "offline" | "signedOut">;
const POLL_MS = 10000;

/** Do not replace a usable snapshot with a network error. Only one poll is
 * allowed at a time. If a write lands during a read, follow it with a fresh
 * snapshot instead of letting the older result win. */
export function useLibrary() {
  const [snapshot, setSnapshot] = useState<Library | null>(null);
  const [problem, fail] = useState<Failure | null>(null);
  const [version, change] = useState(0);
  const refresh = useCallback(() => change((x) => x + 1), []);
  const [secrets, setSecrets] = useState<Map<string, EntradaLlavero>>(() => new Map());
  const remember = useCallback((id: string, key?: EntradaLlavero) => {
    setSecrets((old) => {
      const next = new Map(old);
      if (key) next.set(id, key);
      else next.delete(id);
      return next;
    });
  }, []);
  const signedOut = problem === "signedOut";
  const required = useRef(false);
  useEffect(() => {
    if (signedOut) return;
    let controller: AbortController | undefined, timer: number | undefined, etag: string | undefined;
    function schedule() {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") timer = window.setTimeout(load, POLL_MS);
    }
    async function load() {
      if (controller) {
        required.current = true;
        return;
      }
      if (!navigator.onLine) {
        fail("offline");
        return;
      }
      required.current = false;
      controller = new AbortController();
      const result = await request<Snapshot>("/api/library", "GET", undefined, controller.signal, etag);
      if (controller.signal.aborted) return;
      controller = undefined;
      if (required.current) {
        void load();
        return;
      }
      if (result.ok) {
        const { files, history, storage, pendingUploads = noPending } = result.value;
        etag = result.headers.get("etag") ?? undefined;
        const now = Number(result.headers.get("X-DocDrop-Now"));
        const offset = now ? now - Date.now() : 0;
        const rows = [...files, ...history];
        setSnapshot((old) => {
          const sameFiles =
            old && old.files.length === rows.length && JSON.stringify(old.files) === JSON.stringify(rows);
          const sameClock = old && Math.abs(old.offset - offset) < 1500;
          const samePending = old && JSON.stringify(old.pendingUploads) === JSON.stringify(pendingUploads);
          if (samePending && sameFiles && sameClock && JSON.stringify(old.storage) === JSON.stringify(storage)) return old;
          return { files: sameFiles ? old.files : rows, pendingUploads: samePending ? old.pendingUploads : pendingUploads, storage, offset: sameClock ? old.offset : offset };
        });
        fail(null);
      } else if (result.status === 304) {
        fail(null);
      } else if (result.status === 401) {
        etag = undefined;
        fail("signedOut");
        setSnapshot(null);
        return;
      } else fail(navigator.onLine ? "network" : "offline");
      schedule();
    }
    function visibility() {
      if (document.visibilityState === "visible") void load();
      else window.clearTimeout(timer);
    }
    function offline() {
      fail("offline");
    }
    function storage(e: StorageEvent) {
      const prefix = "docdrop:e2ee:clave:";
      if (e.key === null) setSecrets(new Map());
      else if (e.key.startsWith(prefix)) remember(e.key.slice(prefix.length));
    }
    void load();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("online", load);
    window.addEventListener("offline", offline);
    window.addEventListener("pageshow", visibility);
    window.addEventListener("storage", storage);
    return () => {
      controller?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("online", load);
      window.removeEventListener("offline", offline);
      window.removeEventListener("pageshow", visibility);
      window.removeEventListener("storage", storage);
    };
  }, [version, signedOut, remember]);
  // Key removal must take effect even while offline or when the server
  // answers 304. Derive decrypted display values from the local keyring.
  const files = useMemo(
    () => snapshot?.files.map((f) => fromInfo(f, secrets.get(f.id))) ?? noFiles,
    [snapshot?.files, secrets],
  );
  const localClock = useNow(15000);
  const now = localClock + (snapshot?.offset || 0);
  const expired = useCallback(() => {
    fail("signedOut");
    setSnapshot(null);
  }, []);
  return {
    refresh,
    remember,
    files,
    storage: snapshot?.storage ?? empty,
    pendingUploads: snapshot?.pendingUploads ?? noPending,
    now,
    loading: !snapshot && !problem,
    problem,
    expired,
  };
}
const noFiles: Item[] = [];
export function useModel(files: Item[], storage: Capacity, transfers: QueueItem[]): Model {
  return useMemo(() => {
    const jobs = [],
      completed = [];
    const at = Date.now();
    for (const transfer of transfers) {
      if (transfer.state === "done" && transfer.result) completed.unshift(transfer.result.id);
      else jobs.push(jobFor(transfer, at));
    }
    const batch = transfers.reduce((n, t) => Math.max(n, t.batch), 0);
    const recent = transfers.filter((t) => t.batch === batch);
    const latest =
      recent.length === recent[0]?.batchSize && recent.every((x) => x.state === "done" && x.result)
        ? recent.map((x) => x.result!.id)
        : [];
    return { items: files, jobs, completed, latest, storage };
  }, [files, storage, transfers]);
}
