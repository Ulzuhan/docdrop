import { useEffect, useMemo, useRef, useState } from "react";
import { DownloadControl, DownloadError, type DownloadPhase } from "@/lib/download-stream";
import { descargaEnFlujoDisponible, entornoSinFlujo, esIOS } from "@/lib/e2ee-client";
import type { Message } from "@/lib/messages";
import { filenameParts, REPLAY_BYTES, receive, type RecipientFile } from "@/lib/recipient";

type Transfer = {
  phase: DownloadPhase;
  bytes: number;
};
type Complete = {
  url?: string;
  blob?: Blob;
  manual: boolean;
};
type Failure = { key: Message; status?: number };

export function useDelivery(file: RecipientFile, refresh: () => void) {
  const [transfer, setTransfer] = useState<Transfer>();
  const [complete, setComplete] = useState<Complete>();
  const [native, setNative] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const task = useRef<DownloadControl | null>(null);
  const url = useRef<string | undefined>(undefined);
  const name = filenameParts(file.name);
  const filename = name.stem + name.suffix;
  useEffect(
    () => () => {
      const previous = task.current;
      task.current = null;
      previous?.cancel();
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  const active = !!transfer;
  useEffect(() => {
    if (!active) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);

  async function start() {
    if (task.current || complete) return;
    setFailure(undefined);
    if (file.info.expiresAt <= Date.now()) {
      refresh();
      return;
    }
    if (!file.key && file.size > REPLAY_BYTES && !descargaEnFlujoDisponible()) {
      // Keep large files out of JS memory on WebKit. The browser owns
      // progress and resumption in this case, and we cannot observe success.
      const link = document.createElement("a");
      link.download = filename;
      link.href = "/api/download/" + file.info.id;
      link.click();
      setNative(true);
      return;
    }
    let bytes = 0;
    let lastPaint = 0;
    let phase: DownloadPhase = "running";
    const control = new DownloadControl((next) => {
      phase = next;
      if (task.current === control) setTransfer({ phase, bytes });
    });
    task.current = control;
    setTransfer({ phase, bytes });
    try {
      const result = await receive(file, control, (done) => {
        bytes = done;
        const now = performance.now();
        if (task.current === control && (now - lastPaint > 80 || done === file.size)) {
          lastPaint = now;
          setTransfer({ phase, bytes });
        }
      });
      if (task.current !== control || control.signal.aborted) return;
      const manual = !result.saved && (esIOS() || (!!file.key && entornoSinFlujo()));
      if (result.blob) {
        url.current = URL.createObjectURL(result.blob);
        if (!result.saved && !manual) {
          const a = document.createElement("a");
          a.href = url.current;
          a.download = filename;
          a.click();
        }
      }
      setComplete({ blob: result.blob, url: url.current, manual });
      refresh();
    } catch (error) {
      if (task.current !== control) return;
      if (!control.signal.aborted) {
        if (error instanceof DownloadError) {
          const status = error.status;
          setFailure({
            key: status === 410 ? "downloadBusy" : status === 429 ? "rate" : "serverError",
            status,
          });
        } else {
          setFailure({ key: error instanceof TypeError ? "downloadNetwork" : "downloadStopped" });
        }
      }
      control.cancel();
      refresh();
    } finally {
      if (task.current === control) {
        task.current = null;
        setTransfer(undefined);
      }
    }
  }

  function toggle() {
    if (transfer?.phase === "paused" || transfer?.phase === "interrupted") task.current?.resume();
    else task.current?.pause();
  }

  const shareable = useMemo(() => {
    if (!complete?.blob || !entornoSinFlujo() || typeof navigator.share !== "function") return;
    try {
      const copy = new File([complete.blob], filename, { type: file.mimeType });
      return navigator.canShare?.({ files: [copy] }) ? copy : undefined;
    } catch {
      // Sharing can be blocked in embedded browsers. The save link still works.
      return;
    }
  }, [complete?.blob, filename, file.mimeType]);

  async function shareFile() {
    if (!shareable) return;
    try {
      await navigator.share({ files: [shareable], title: filename });
    } catch (error) {
      if ((error as Error).name !== "AbortError") setFailure({ key: "shareFail" });
    }
  }
  const canShare = !!shareable;
  return {
    transfer,
    complete,
    native,
    failure,
    start,
    toggle,
    filename,
    canShare,
    shareFile,
    cancel: () => task.current?.cancel(),
  };
}
