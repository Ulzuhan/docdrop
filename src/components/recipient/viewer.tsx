import { useEffect, useState, useRef, type CSSProperties, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Expand, Image, ZoomIn, ZoomOut } from "lucide-react";
import { useCopy } from "@/lib/i18n";
import { Action, Modal } from "./controls";

export function Viewer({
  kind,
  name,
  render,
  dimensions,
  pages,
}: {
  kind: "pdf" | "photo" | "text";
  name: string;
  dimensions?: string;
  pages?: number;
  render: (page: number, expanded: boolean, zoom: number) => ReactNode;
}) {
  const t = useCopy();
  const [open, show] = useState(false);
  const [page, setPage] = useState(1);
  const [zoom, scale] = useState(1);
  const scroll = useRef<HTMLDivElement>(null);
  function close() {
    show(false);
    scale(1);
  }
  function go(step: number) {
    setPage((n) => Math.max(1, Math.min(pages ?? 1, n + step)));
    scroll.current?.scrollTo(0, 0);
  }
  const controls = pages && (
    <div className="page-tools">
      <Action label={t("prev")} onClick={() => go(-1)} disabled={page <= 1}>
        <ChevronLeft />
      </Action>
      <span aria-live="polite">
        {page} / {pages}
      </span>
      <Action label={t("next")} onClick={() => go(1)} disabled={page >= pages}>
        <ChevronRight />
      </Action>
      {!open && (
        <Action label={t("enlarge")} className="page-expand" onClick={() => show(true)}>
          <Expand />
        </Action>
      )}
    </div>
  );
  useEffect(() => {
    if (!open || !pages) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      setPage((n) => Math.max(1, Math.min(pages, n + (e.key === "ArrowLeft" ? -1 : 1))));
      scroll.current?.scrollTo(0, 0);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, pages]);
  return (
    <div className={"preview " + kind}>
      {kind === "text" ? (
        render(page, false, 1)
      ) : (
        <button className="visual" aria-label={t("enlarge")} onClick={() => show(true)}>
          {render(page, false, 1)}
        </button>
      )}
      {dimensions && (
        <div className="image-caption">
          <Image size={16} />
          {dimensions}
        </div>
      )}
      {controls ?? (
        <Action label={t("enlarge")} className="expand" onClick={() => show(true)}>
          <Expand />
        </Action>
      )}
      {open && (
        <Modal title={name} full close={close}>
          <div className={"zoom-box " + kind} ref={scroll} tabIndex={0}>
            <div style={{ "--z": zoom } as CSSProperties}>{render(page, true, zoom)}</div>
          </div>
          <div className="zoom-tools">
            {controls}
            <div className="zoom-level">
              <Action label={t("zoomOut")} onClick={() => scale((z) => z - 0.25)} disabled={zoom <= 1}>
                <ZoomOut />
              </Action>
              <button aria-label={t("resetZoom")} onClick={() => scale(1)}>
                {Math.round(zoom * 100)}%
              </button>
              <Action label={t("zoomIn")} onClick={() => scale((z) => z + 0.25)} disabled={zoom >= 3}>
                <ZoomIn />
              </Action>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
