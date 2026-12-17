import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  ExternalLink,
  KeyRound,
  Link2,
  LockKeyhole,
  LockKeyholeOpen,
  QrCode,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { formatDateTime } from "@/lib/format";
import { useLang } from "@/navigation/locale";
import { Preview } from "@/components/recipient/preview";
import { previewKind } from "@/lib/preview";
import { useT } from "./copy";
import { Dialog, IconButton } from "./Control";
import { Thumbnail } from "./Art";
import { QR } from "./Access";
import {
  type Item,
  bytes,
  status,
  live,
  shareable,
  nameOf,
  fileURL,
  forPreview,
  timeLeft,
  usedUp,
} from "./data";
import type { Actions } from "./Library";

const ignore = () => {};
export function Details({
  item: x,
  now,
  act,
  close,
  step,
  start,
}: {
  item: Item;
  now: number;
  act: Actions;
  close: () => void;
  step?: (dir: number) => void;
  start: "detail" | "qr";
}) {
  const t = useT(),
    lang = useLang();
  const [mode, setMode] = useState(start);
  const open = live(x, now),
    canShare = shareable(x, now),
    state = status(x, now);
  const name = nameOf(x, t),
    file = forPreview(x),
    url = fileURL(x);
  const title = mode === "qr" ? t("qr") : t("details");
  const back = () => (mode === "detail" ? close() : setMode("detail"));
  useEffect(() => {
    if (!step || mode !== "detail") return;
    function onKey(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        document.querySelectorAll("dialog[open]").length !== 1 ||
        (e.target as HTMLElement).closest("video,audio,input,textarea,.preview")
      )
        return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        step?.(e.key === "ArrowLeft" ? -1 : 1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, mode]);
  return (
    <Dialog label={title} className="side-panel file-detail" onClose={back}>
      <div className="panel-title">
        {mode === "qr" && (
          <IconButton label={t("back")} onClick={back}>
            <ArrowLeft />
          </IconButton>
        )}
        <h2>{title}</h2>
        {step && mode === "detail" && (
          <div className="step">
            <IconButton label={t("prev")} onClick={() => step(-1)}>
              <ChevronLeft />
            </IconButton>
            <IconButton label={t("next")} onClick={() => step(1)}>
              <ChevronRight />
            </IconButton>
          </div>
        )}
        <IconButton data-dismiss label={t("close")} onClick={close}>
          <X />
        </IconButton>
      </div>
      <div className="panel-body">
        {!canShare ? (
          <div className="unavailable">
            <Thumbnail item={x} closed={!open} />
            <p>{t(!open ? "unavailable" : "lockedHint")}</p>
          </div>
        ) : mode === "qr" ? (
          <QR url={url} />
        ) : file && previewKind(file, false) !== "none" ? (
          <div className="recipient inline-view">
            <Preview file={file} report={ignore} />
          </div>
        ) : (
          <div className="unavailable">
            <Thumbnail item={x} />
            {x.encrypted && <p>{t("encryptedView")}</p>}
          </div>
        )}
        <div className="detail-title">
          <h3>
            <bdi>{name}</bdi>
          </h3>
          {open && (
            <IconButton
              label={t(x.favorite ? "removeStar" : "addStar")}
              aria-pressed={x.favorite}
              className="star"
              onClick={() => act("star", [x])}
            >
              <Star fill={x.favorite ? "currentColor" : "none"} />
            </IconButton>
          )}
        </div>
        <div className="detail-sub">
          <span className={"dd-badge tag-" + state}>
            <i />
            {t(state)}
          </span>
          <span>{bytes(x.size, lang)}</span>
          {!x.locked && x.name.includes(".") && (
            <span>{x.name.split(".").at(-1)?.toUpperCase().slice(0, 7)}</span>
          )}
        </div>
        {mode === "detail" && (
          <>
            <dl className="facts">
              <div>
                <dt>
                  <ArrowLeftRight />
                  {t("origin")}
                </dt>
                <dd>
                  <bdi>
                    {x.source ||
                      t(x.origin === "sent" ? "you" : x.origin === "received" ? "received" : "legacy")}
                  </bdi>
                </dd>
              </div>
              <div>
                <dt>
                  <Clock3 />
                  {t("uploadDate")}
                </dt>
                <dd>{formatDateTime(x.added)}</dd>
              </div>
              <div>
                <dt>
                  <Clock3 />
                  {t(open ? "expiresIn" : "expire")}
                </dt>
                <dd title={formatDateTime(x.end)}>
                  {open ? timeLeft(x.end - now, lang) : t(usedUp(x) ? "exhausted" : "expired")}
                </dd>
              </div>
              <div>
                <dt>
                  <Download />
                  {t("downloads")}
                </dt>
                <dd>
                  {x.count} / {x.limit || "∞"}
                </dd>
              </div>
              <div>
                <dt>
                  {x.encrypted ? <LockKeyhole /> : <LockKeyholeOpen />}
                  {t("encryption")}
                </dt>
                <dd>{t(x.encrypted ? "encrypted" : "plain")}</dd>
              </div>
            </dl>
            {open && (
              <div className="detail-controls">
                <button className="text-action" data-policy onClick={() => act("policy", [x])}>
                  <SlidersHorizontal />
                  {t("policy")}
                </button>
                {x.encrypted && !x.locked && (
                  <button className="text-action" data-forget onClick={() => act("forget", [x])}>
                    <KeyRound />
                    {t("forget")}
                  </button>
                )}
                <button className="text-action danger" onClick={() => act("delete", [x])}>
                  <Trash2 />
                  {t("delete")}
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {open && (
        <div className="panel-foot detail-actions">
          {canShare ? (
            <>
              <button className="dd-btn primary" data-detail-copy onClick={() => act("copy", [x])}>
                <Link2 />
                {t("copy")}
              </button>
              {mode === "detail" && (
                <IconButton className="dd-btn square" label={t("qr")} data-qr onClick={() => setMode("qr")}>
                  <QrCode />
                </IconButton>
              )}
              <a
                className="dd-btn square"
                aria-label={t("open")}
                title={t("open")}
                data-open
                href={url}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink />
              </a>
              {!x.encrypted && (
                <IconButton
                  className="dd-btn square"
                  label={t("download")}
                  data-download
                  onClick={() => act("download", [x])}
                >
                  <Download />
                </IconButton>
              )}
            </>
          ) : (
            <button className="dd-btn primary" data-recover onClick={() => act("recover", [x])}>
              <KeyRound />
              {t("recover")}
            </button>
          )}
        </div>
      )}
    </Dialog>
  );
}
