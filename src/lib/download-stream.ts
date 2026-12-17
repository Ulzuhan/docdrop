/** Retry only transport interruptions, before decryption. The decryptor keeps
 * its authenticated chunk boundaries and checks the complete byte stream. */
export function resilientBody(response: Response, url: string): ReadableStream<Uint8Array> {
  if (!response.body) throw new TypeError("No download body");
  const total = Number(response.headers.get("Content-Length"));
  const encoding = response.headers.get("Content-Encoding");
  if (response.status !== 200 || !Number.isSafeInteger(total) || total < 1 ||
      (encoding && encoding !== "identity") || response.headers.get("Accept-Ranges") !== "bytes") {
    return response.body;
  }
  const abort = new AbortController();
  let reader = response.body.getReader();
  let offset = 0;
  let retries = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (!abort.signal.aborted) {
        try {
          const next = await reader.read();
          if (next.done) {
            if (offset !== total) throw new TypeError("Incomplete response");
            controller.close();
            return;
          }
          offset += next.value.byteLength;
          if (offset > total) throw new TypeError("Unexpected response length");
          controller.enqueue(next.value);
          return;
        } catch (error) {
          if (abort.signal.aborted) return;
          await reader.cancel().catch(() => {});
          // WebKit can signal failure before passing the first buffered byte to JS.
          if (offset >= total) throw error;
          for (;;) {
            if (retries >= 3) throw new TypeError("Download interrupted", { cause: error });
            await new Promise(resolve => setTimeout(resolve, 600 * (2 ** retries++)));
            if (abort.signal.aborted) return;
            let part: Response;
            try {
              part = await fetch(url, {
                signal: abort.signal, cache: "no-store", redirect: "error",
                headers: { Range: "bytes=" + offset + "-" }
              });
            } catch { continue; }
            if (part.status === 206 && part.body &&
                part.headers.get("Content-Range") === "bytes " + offset + "-" + (total - 1) + "/" + total &&
                Number(part.headers.get("Content-Length")) === total - offset &&
                !part.headers.has("Content-Encoding")) {
              reader = part.body.getReader();
              break;
            }
            await part.body?.cancel().catch(() => {});
            if (part.status < 500) throw new TypeError("Download cannot be resumed", { cause: error });
          }
        }
      }
    },
    cancel() {
      abort.abort();
      return reader.cancel().catch(() => {});
    },
  });
}
