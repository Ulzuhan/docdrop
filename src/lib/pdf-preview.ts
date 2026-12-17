import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import workerURL from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { PDF_LIMIT } from "./preview";

// Imported only by the PDF view. Render page pixels, without embedding an
// active document, rendering forms, following links or loading a CDN viewer.
GlobalWorkerOptions.workerSrc = workerURL;

export function openPDF(bytes: ArrayBuffer) {
  if (bytes.byteLength > PDF_LIMIT || !new TextDecoder().decode(bytes.slice(0, 1024)).includes("%PDF-")) {
    throw new Error("Invalid PDF");
  }
  return getDocument({
    data: new Uint8Array(bytes),
    enableXfa: false,
    useWasm: false,
    useWorkerFetch: false,
    maxImageSize: 16_777_216,
    canvasMaxAreaInBytes: 32 * 1024 * 1024,
    verbosity: 0,
  });
}
