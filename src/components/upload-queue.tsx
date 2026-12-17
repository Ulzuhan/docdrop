import { useEffect, useRef } from "react";
import { useCopy, failureMessage } from "@/lib/i18n";
import { Check, CircleAlert, CircleCheck, KeyRound, Lock, Pause, Play, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { FileIcon } from "@/components/file-icon";
import { LinkBox } from "@/components/link-box";
import { QrButton, ShareButton } from "@/components/link-actions";
import { fileKind } from "@/lib/file-kind";
import { formatBytes, formatEta, formatRate, formatRemaining } from "@/lib/format";
import type { QueueItem } from "@/lib/upload-queue";
import { useNow } from "@/lib/use-now";

interface Props {
  items: QueueItem[];
  onCancel: (key: string) => void;
  onRetry: (key: string) => void;
  onRemove: (key: string) => void;
  onClearFinished: () => void;
  /**
   * Whoever uploads through a guest link is NOT the recipient: the file is for
   * whoever sent the link, and with encryption born in this browser the only
   * copy of the key is in the download link just produced. In this mode every
   * finished upload says so plainly and makes copying the main action.
   */
  guestMode?: boolean;
}

export function UploadQueue({ items, onCancel, onRetry, onRemove, onClearFinished, guestMode = false }: Props) {
  const t = useCopy();
  const now = useNow(1000);
  const list = useRef<HTMLUListElement>(null);
  const previous = useRef(0);
  // On a phone the result would appear below both the picker and the settings.
  // Reveal a newly added batch once. Progress updates must never steal the scroll.
  useEffect(() => {
    if (items.length > previous.current) {
      const first = list.current?.children[previous.current];
      if (first && first.getBoundingClientRect().top > window.innerHeight - 240) {
        first.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      }
    }
    previous.current = items.length;
  }, [items.length]);
  if (items.length === 0) return null;

  const active = items.filter((i) => i.state === "uploading" || i.state === "pending");
  const done = items.filter((i) => i.state === "done");
  const totalBytes = items.reduce((sum, i) => sum + i.total, 0);
  const loadedBytes = items.reduce((sum, i) => sum + (i.state === "done" ? i.total : i.loaded), 0);
  const overall = totalBytes > 0 ? (loadedBytes / totalBytes) * 100 : 0;
  const moving = items.some((i) => i.state === "uploading");
  const finished = done.length > 0;

  return (
    <section aria-label={t("queue")} className="card queue">
      <div className="queue-head">
        <div className="queue-head-row" role="status">
          {active.length ? <span className="spinner" aria-hidden /> : done.length === items.length ?
            <CircleCheck size={18} color="var(--ok-text)" aria-hidden /> : <CircleAlert size={18} aria-hidden />}
          <strong>{active.length ? t(items.length === 1 ? "singleUpload" : "uploading", {n:done.length,total:items.length})
            : done.length === items.length ? t(done.length === 1 ? "complete" : "completed", {n:done.length})
            : items.length === 1 ? t(items[0].state === "cancelled" ? "paused" : "issue")
            : t("incomplete",{n:done.length,total:items.length})}</strong>
          {moving && <span className="muted">{t("stay")}</span>}
          <span className="num">{formatBytes(loadedBytes)} / {formatBytes(totalBytes)}</span>
        </div>
        {items.length > 1 && <Progress value={overall} live={moving} size="sm" label={t("overall")} />}
      </div>
      <ul ref={list} className="queue-list" data-many={items.length > 1 || undefined}>
        {items.map((item) => (
          <QueueRow
            key={item.key}
            item={item}
            now={now}
            guestMode={guestMode}
            onCancel={onCancel}
            onRetry={onRetry}
            onRemove={onRemove}
          />
        ))}
      </ul>

      {finished && (
        <div className="queue-foot">
          <Button variant="ghost" size="sm" onClick={onClearFinished}>
            {t("clearDone")}
          </Button>
        </div>
      )}
    </section>
  );
}

function QueueRow({
  item,
  now,
  guestMode,
  onCancel,
  onRetry,
  onRemove,
}: {
  item: QueueItem;
  now: number;
  guestMode: boolean;
  onCancel: (key: string) => void;
  onRetry: (key: string) => void;
  onRemove: (key: string) => void;
}) {
  const t = useCopy();
  const name = item.file.name;
  const stopped = item.state === "cancelled" || item.state === "error";
  const canResume = item.state === "cancelled" || item.confirmed > 0;
  const kind = fileKind(item.file.type, name);
  const pct = item.state === "done" ? 100 : item.total > 0 ? (item.loaded / item.total) * 100 : 0;

  // Average rate of this attempt: stable, no jitter, and right for a resume
  // because the bytes that were already there do not count.
  const elapsed = item.startedAt ? (now - item.startedAt) / 1000 : 0;
  const rate = elapsed > 2 ? (item.loaded - (item.baseline ?? 0)) / elapsed : 0;
  const eta = rate > 0 ? (item.total - item.loaded) / rate : NaN;

  return (
    <li className="qi" data-state={item.state}>
      <div className="qi-row">
        <FileIcon kind={kind} size="sm" />
        <div className="qi-main">
          <p className="qi-name truncate" title={name}>
            {name}
          </p>
          <p className="qi-status">
            {item.state === "pending" && <span>{t("pending")}</span>}
            {item.state === "uploading" && item.finishing && <span>{t("finishing")}</span>}
            {item.state === "uploading" && !item.finishing && (
              <>
                <span className="num">
                  {formatBytes(item.loaded)} / {formatBytes(item.total)} · {Math.min(99, Math.round(pct))}%
                </span>
                {rate > 0 && <span className="num">{formatRate(rate)}</span>}
                {Number.isFinite(eta) && <span>{formatEta(eta)}</span>}
                {item.resumed && <span className="ok">{t("resumed")}</span>}
              </>
            )}
            {item.state === "done" && (
              <>
                <span className="num">{formatBytes(item.file.size)}</span>
                {item.result?.expiresAt && <span>{t("expiresIn",{time:formatRemaining(item.result.expiresAt, now)})}</span>}
                {item.result?.encrypted && (
                  <span className="ok">
                    <Lock size={11} aria-hidden style={{ display: "inline", verticalAlign: "-1px", marginRight: 4 }} />
                    {t("localEncryption")}
                  </span>
                )}
              </>
            )}
            {stopped && <span>{t("confirmed", {size:formatBytes(item.confirmed)})} · {Math.round(pct)}%</span>}
          </p>
        </div>

        <div className="qi-actions">
          {(item.state === "uploading" || item.state === "pending") && !item.finishing && (
            <Button variant="outline" size="icon" aria-label={t("pause")+" "+name} title={t("pause")} onClick={() => onCancel(item.key)}>
              <Pause />
            </Button>
          )}
          {item.state === "done" && item.result && !guestMode && (
            <>
              <ShareButton path={item.result.downloadUrl} title={item.result.originalName} size="icon-sm" />
              <QrButton path={item.result.downloadUrl} filename={item.result.originalName} size="icon-sm" />
            </>
          )}
          {item.state === "done" && (
            <span className="qi-done-icon" aria-label={t("uploaded")} role="img">
              <Check />
            </span>
          )}
        </div>
      </div>

      {item.state !== "done" && (
        <Progress value={pct} live={item.state === "uploading"} size="sm" label={t("progress")+" "+name} />
      )}

      {stopped && (
        <>
          {item.state === "error" && <p className="qi-help" role="alert">{failureMessage(item.error)}</p>}
          <div className="qi-actions qi-recovery">
            <Button variant="primary" size="sm" aria-label={t(canResume ? "resumeUpload" : "retry")+" "+name} onClick={() => onRetry(item.key)}>
              {canResume ? <Play /> : <RotateCcw />}{t(canResume ? "resumeUpload" : "retry")}
            </Button>
            <Button variant="ghost" size="sm" aria-label={t("remove")+" "+name} onClick={() => onRemove(item.key)}>
              {t("remove")}
            </Button>
          </div>
        </>
      )}

      {item.state === "done" && item.result && !guestMode && <LinkBox path={item.result.downloadUrl} />}

      {guestMode && item.state === "done" && item.result && !item.result.encrypted && (
        <div className="note" data-tone="ok">
          <p className="note-title">
            <CircleCheck aria-hidden />
            {t("delivered")}
          </p>
          <p>{t("deliveredHint")}</p>
        </div>
      )}

      {guestMode && item.state === "done" && item.result && item.result.encrypted && (
        /* The screen that must be impossible to ignore: this link IS the file.
           The server keeps a bundle it cannot open, and the only key is here,
           in this browser, inside this link. */
        <div className="note" data-tone="ice">
          <p className="note-title">
            <KeyRound aria-hidden />
            {t("sendKey")}
          </p>
          <p>
            {t("sendKeyHint")}
          </p>
          <LinkBox path={item.result.downloadUrl} />
        </div>
      )}
    </li>
  );
}
