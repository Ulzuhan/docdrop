import { useEffect, useState, useRef } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { PreviewFacts } from "@/lib/preview";
import { useCopy } from "@/lib/i18n";
import { Viewer } from "./viewer";

function Page({
  doc,
  num,
  resolution,
  fail,
}: {
  doc: PDFDocumentProxy;
  num: number;
  resolution: number;
  fail: () => void;
}) {
  const t = useCopy();
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    let task: RenderTask | undefined;
    let active = true;
    async function paint() {
      const page = await doc.getPage(num);
      if (!active) return;
      const { width, height } = page.getViewport({ scale: 1 });
      const scale = Math.min(4096, resolution) / Math.max(width, height);
      if (!Number.isFinite(scale) || scale <= 0) throw new Error("Invalid PDF page");
      const viewport = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      task = page.render({ canvas, viewport });
      await task.promise;
      if (active) canvas.dataset.painted = "true";
    }
    const timer = setTimeout(fail, 20_000);
    paint()
      .catch(() => {
        if (active) fail();
      })
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
      task?.cancel();
      canvas.width = canvas.height = 0;
    };
  }, [doc, num, resolution, fail]);
  return <canvas ref={ref} role="img" aria-label={t("page") + " " + num} />;
}

export function PDFPreview({
  name,
  url,
  blob,
  report,
  fail,
  loading,
}: {
  name: string;
  url: string;
  blob?: Blob;
  report: (data: PreviewFacts) => void;
  fail: (reason?: "password") => void;
  loading: React.ReactNode;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  useEffect(() => {
    const abort = new AbortController();
    let task: PDFDocumentLoadingTask | undefined;
    async function readBytes() {
      if (blob) return blob.arrayBuffer();
      const response = await fetch(url, { signal: abort.signal, cache: "no-store", redirect: "error" });
      if (!response.ok) throw new Error("No PDF");
      return response.arrayBuffer();
    }
    const timer = setTimeout(fail, 20_000);
    async function start() {
      const [{ openPDF }, bytes] = await Promise.all([import("@/lib/pdf-preview"), readBytes()]);
      if (abort.signal.aborted) return;
      task = openPDF(bytes);
      task.onPassword = () => {
        if (!abort.signal.aborted) fail("password");
      };
      const pdf = await task.promise;
      if (abort.signal.aborted) return;
      if (!pdf.numPages) throw new Error("Empty PDF");
      report({ pages: pdf.numPages });
      setDoc(pdf);
    }
    start()
      .catch(() => {
        if (!abort.signal.aborted) fail();
      })
      .finally(() => clearTimeout(timer));
    return () => {
      abort.abort();
      clearTimeout(timer);
      void task?.destroy().catch(() => {});
    };
  }, [url, blob, report, fail]);
  if (!doc) return loading;
  return (
    <Viewer
      kind="pdf"
      name={name}
      pages={doc.numPages}
      render={(page, full, zoom) => (
        <Page key={page} doc={doc} num={page} resolution={full ? 2048 * zoom : 1440} fail={fail} />
      )}
    />
  );
}
