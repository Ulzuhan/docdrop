export type DownloadPhase = "running" | "retrying" | "paused" | "interrupted";

/** Flow control belongs to the tab that owns the partial bytes. Keep the same
 * reader on pause, including for a last-use link. Refetching the response just
 * to pause it risks losing a download already delivered to the network stack. */
export class DownloadControl {
  private abort = new AbortController();
  readonly signal = this.abort.signal;
  private wake?: () => void;
  private pending?: Promise<void>;
  private state: DownloadPhase = "running";

  constructor(private notify: (phase: DownloadPhase) => void) {}

  pause(reason: "paused" | "interrupted" = "paused") {
    if (this.signal.aborted || this.pending) return;
    this.pending = new Promise<void>((resolve) => {
      this.wake = resolve;
    });
    this.notify(reason);
  }

  resume() {
    if (!this.pending) return;
    this.wake?.();
    this.pending = this.wake = undefined;
    if (!this.signal.aborted) this.notify(this.state);
  }

  cancel() {
    this.abort.abort();
    this.resume();
  }

  reconnecting(retrying: boolean) {
    this.state = retrying ? "retrying" : "running";
    if (!this.pending && !this.signal.aborted) this.notify(this.state);
  }

  async wait() {
    while (this.pending) await this.pending;
    this.signal.throwIfAborted();
  }
}

export class DownloadError extends Error {
  constructor(readonly status: number) {
    super("Download " + status);
  }
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

/** Retry only transport interruptions, before decryption. The decryptor keeps
 * its authenticated chunk boundaries and checks the complete byte stream. */
export function resilientBody(
  response: Response,
  url: string,
  control?: DownloadControl,
): ReadableStream<Uint8Array> {
  if (!response.body) throw new TypeError("No download body");
  const total = Number(response.headers.get("Content-Length"));
  const encoding = response.headers.get("Content-Encoding");
  const resumable =
    response.status === 200 &&
    Number.isSafeInteger(total) &&
    total > 0 &&
    (!encoding || encoding === "identity") &&
    response.headers.get("Accept-Ranges") === "bytes";
  const abort = new AbortController();
  let reader = response.body.getReader();
  let offset = 0;
  let retries = 0;
  const cancel = () => {
    abort.abort();
    return reader.cancel().catch(() => {});
  };
  control?.signal.addEventListener("abort", cancel, { once: true });
  const cleanup = () => control?.signal.removeEventListener("abort", cancel);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (!abort.signal.aborted) {
          await control?.wait();
          let next: ReadableStreamReadResult<Uint8Array>;
          try {
            next = await reader.read();
            if (next.done && resumable && offset !== total) throw new TypeError("Incomplete response");
          } catch (error) {
            if (abort.signal.aborted || !resumable || offset >= total) throw error;
            await reader.cancel().catch(() => {});
            control?.reconnecting(true);
            for (;;) {
              if (retries >= 3) {
                if (!control) throw new TypeError("Download interrupted", { cause: error });
                control.pause("interrupted");
                await control.wait();
                retries = 0;
              } else {
                await delay(600 * 2 ** retries++, abort.signal);
              }
              await control?.wait();
              abort.signal.throwIfAborted();
              let part: Response;
              try {
                part = await fetch(url, {
                  signal: abort.signal,
                  cache: "no-store",
                  redirect: "error",
                  headers: { Range: "bytes=" + offset + "-" },
                });
              } catch (cause) {
                if (abort.signal.aborted) throw cause;
                continue;
              }
              if (
                part.status === 206 &&
                part.body &&
                part.headers.get("Content-Range") === "bytes " + offset + "-" + (total - 1) + "/" + total &&
                Number(part.headers.get("Content-Length")) === total - offset &&
                !part.headers.has("Content-Encoding")
              ) {
                reader = part.body.getReader();
                control?.reconnecting(false);
                break;
              }
              await part.body?.cancel().catch(() => {});
              if (part.status >= 500) continue;
              if (!part.ok) throw new DownloadError(part.status);
              throw new TypeError("Download cannot be resumed", { cause: error });
            }
            continue;
          }
          await control?.wait();
          if (next.done) {
            cleanup();
            controller.close();
            return;
          }
          offset += next.value.byteLength;
          if (resumable && offset > total) throw new TypeError("Unexpected response length");
          controller.enqueue(next.value);
          return;
        }
        control?.signal.throwIfAborted();
      } catch (error) {
        cleanup();
        await cancel();
        throw error;
      }
    },
    cancel() {
      cleanup();
      return cancel();
    },
  });
}

/** WebKit can crash trying to flatten a multi-GiB Response into one buffer.
 * Keep a separate Blob per authenticated chunk. Do not expose the result
 * until the decryptor has also verified the end of the stream. */
export async function verifiedBlob(
  stream: ReadableStream<Uint8Array>,
  type: string,
  progress: (bytes: number) => void,
): Promise<Blob> {
  const reader = stream.getReader();
  const parts: Blob[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new Blob(parts, { type });
      // Web Crypto returns ordinary ArrayBuffers. Preserve the view's bounds.
      parts.push(new Blob([value as BlobPart]));
      bytes += value.byteLength;
      progress(bytes);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
