import { useCallback, useEffect, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpRight,
  CircleCheck,
  Clock3,
  Download,
  Info,
  KeyRound,
  Link2,
  Pause,
  Play,
  RotateCcw,
  Share2,
  ShieldCheck,
  TriangleAlert,
  WifiOff,
  X,
} from "lucide-react";
import { Header } from "@/components/header";
import { Action } from "@/components/recipient/controls";
import { Blocked, Preview, PreviewLoading, type BlockReason } from "@/components/recipient/preview";
import { Details, Share, Unavailable } from "@/components/recipient/panels";
import { useDelivery } from "@/components/recipient/use-delivery";
import { fetchFileInfo } from "@/lib/api";
import { descargaEnFlujoDisponible } from "@/lib/e2ee-client";
import { formatAgo, formatBytes, formatRemaining } from "@/lib/format";
import { useCopy } from "@/lib/i18n";
import { routeParams } from "@/lib/navigation";
import { previewKind, type PreviewFacts } from "@/lib/preview";
import { filenameParts, unlock, type RecipientFile } from "@/lib/recipient";
import { useNow } from "@/lib/use-now";
import { useLocale } from "@/navigation/locale";

type State = { file: RecipientFile } | { reason: BlockReason; rate?: boolean };

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase();
}

function Closed({ reason, rate, retry }: { reason: BlockReason; rate?: boolean; retry: () => void }) {
  return (
    <section className="transfer closed">
      <Blocked reason={reason} />
      <Unavailable key={reason} reason={reason} rate={rate} retry={retry} />
    </section>
  );
}

function Ready({ file, retry }: { file: RecipientFile; retry: () => void }) {
  const t = useCopy();
  const { info, key, size } = file;
  const [facts, setFacts] = useState<PreviewFacts>({});
  const [modal, setModal] = useState<"share" | "details">();
  const [closed, setClosed] = useState<BlockReason>();
  const [remaining, setRemaining] = useState(
    info.maxDownloads ? info.maxDownloads - info.downloadCount : null,
  );
  const now = useNow(30_000);
  useEffect(() => {
    // The API allows 30 days, beyond the signed 32-bit setTimeout limit.
    // The regular clock brings us into the last minute for an exact cutoff.
    if (info.expiresAt <= now || info.expiresAt - now > 60_000) return;
    const timer = setTimeout(() => setClosed("expired"), Math.max(0, info.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [info.expiresAt, now]);
  const refresh = useCallback(async () => {
    const result = await fetchFileInfo(info.id);
    if (result.ok) {
      const next = result.info;
      if (next.maxDownloads) {
        setRemaining((previous) =>
          Math.min(previous ?? next.maxDownloads, next.maxDownloads - next.downloadCount),
        );
      }
    } else if (result.reason || result.status === 404) {
      setClosed(result.reason ?? "missing");
    }
  }, [info.id]);

  // A link can expire, be removed or be used up in a second tab. Do not
  // replace a running reader or a locally verified copy when this happens.
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => document.removeEventListener("visibilitychange", onReturn);
  }, [refresh]);

  const delivery = useDelivery(file, refresh);
  const { transfer, complete, failure, native } = delivery;
  const gone = info.expiresAt <= now ? "expired" : closed;
  const shareable = !gone && !(complete && info.maxDownloads - info.downloadCount === 1) && !native;
  const last = remaining === 1;
  const { stem, suffix } = filenameParts(file.name);
  const letters = Array.from(stem);
  const title =
    letters.length > 48 ? letters.slice(0, 24).join("") + "…" + letters.slice(-11).join("") : stem;
  const amount = formatBytes(size);
  const held = transfer?.phase === "paused" || transfer?.phase === "interrupted";
  const percent = transfer && size ? Math.min(100, Math.floor((transfer.bytes / size) * 100)) : 0;
  const phase = transfer?.phase;
  const memoryWarning = !!key && size > 1.5 * 1024 ** 3 && !descargaEnFlujoDisponible();

  if (gone && !complete && !transfer && !native) return <Closed reason={gone} retry={retry} />;
  // Only local authenticated bytes may ever replace the encrypted placeholder.
  // Keep a running media element alive through playback and language changes.
  const local =
    key || (info.maxDownloads > 0 && (gone || last || previewKind(file, false) === "limited"))
      ? complete?.blob
      : undefined;
  return (
    <section className="transfer" aria-label={t("shared")}>
      {complete && !complete.blob ? (
        <Blocked reason="saved" />
      ) : (
        <Preview key={local ? "local" : "remote"} file={file} blob={local} report={setFacts} />
      )}
      <div className="info">
        <div className={"eyebrow" + (key ? " protected" : "")}>
          {key ? (
            <>
              <ShieldCheck size={16} />
              {t("e2e")}
            </>
          ) : (
            t("shared")
          )}
        </div>
        <h1
          className={letters.length > 28 ? "long" : ""}
          title={delivery.filename}
          aria-label={delivery.filename}
        >
          <bdi>{title}</bdi>
          <span>{suffix}</span>
        </h1>
        <div className="byline">
          {info.uploadedBy && (
            <>
              <i aria-hidden>{initials(info.uploadedBy)}</i>
              <span>
                {t("senderLabel")}{" "}
                <b>
                  <bdi>{info.uploadedBy}</bdi>
                </b>
              </span>
              <i className="sep" />
            </>
          )}
          <span>{formatAgo(info.uploadedAt, now)}</span>
          {(key || complete || native) && (
            <>
              <i className="sep" />
              <span>{amount}</span>
            </>
          )}
        </div>
        {complete || native ? (
          <div className="notice saved" role="status">
            {native ? <Download /> : <CircleCheck />}
            <div>
              {complete && <b>{t("success")}</b>}
              <p>
                {t(
                  native
                    ? "nativeDownload"
                    : complete?.manual
                      ? "saveLocal"
                      : complete?.url
                        ? "savedNote"
                        : "diskReady",
                )}
              </p>
            </div>
          </div>
        ) : transfer ? (
          <div className="delivery-progress">
            <div role="status">
              {(phase === "interrupted" || phase === "retrying") && <WifiOff />}
              {t(
                phase === "paused"
                  ? "downloadPaused"
                  : phase === "interrupted"
                    ? "interrupted"
                    : phase === "retrying"
                      ? "retryingDownload"
                      : key
                        ? "decrypting"
                        : "inProgress",
              )}
            </div>
            <progress max={100} value={percent} aria-label={t("progress")} />
            <div className="numbers">
              <span>
                {formatBytes(transfer.bytes)} / {amount}
              </span>
              <b>{percent}%</b>
            </div>
            <small>{t(phase === "interrupted" ? "keepTab" : "downloadTab")}</small>
          </div>
        ) : (
          <dl className="meta">
            <div>
              <dt>
                <Clock3 />
                {t("expiresLabel")}
              </dt>
              <dd>{formatRemaining(info.expiresAt, now)}</dd>
            </div>
            <div>
              <dt>
                <ArrowDownToLine />
                {t("remainingLabel")}
              </dt>
              <dd className={last ? "warn" : ""}>{last ? t("one") : (remaining ?? t("unlimited"))}</dd>
            </div>
          </dl>
        )}
        {!transfer && !complete && !native && (last || memoryWarning) && (
          <div className="notice warning">
            <TriangleAlert />
            <div>
              {last && <p>{t("lastHelp")}</p>}
              {memoryWarning && <p>{t("memory")}</p>}
            </div>
          </div>
        )}
        {failure && (
          <p className="delivery-error" role="alert">
            {t(failure.key, { status: failure.status ?? "" })}
          </p>
        )}
        <div className="actions dl-actions">
          {transfer ? (
            <>
              <button className="primary" onClick={delivery.toggle}>
                {held ? <Play /> : <Pause />}
                {t(held ? "resume" : "pause")}
              </button>
              <Action label={t("cancel")} className="secondary" onClick={delivery.cancel}>
                <X />
              </Action>
            </>
          ) : (
            <>
              {native && (
                <button className="primary" onClick={retry}>
                  <RotateCcw />
                  {t("refreshLink")}
                </button>
              )}
              {!complete && !native && (
                <button className="primary btn-primary" onClick={delivery.start}>
                  {key ? <KeyRound /> : <Download />}
                  <span>{t(key ? "decrypt" : "download")}</span>
                  {!key && (
                    <>
                      <i />
                      <span>{amount}</span>
                    </>
                  )}
                </button>
              )}
              {complete?.url && (
                <a className="primary" href={complete.url} download={delivery.filename}>
                  <Download />
                  {t(complete.manual ? "saveFile" : "saveCopy")}
                </a>
              )}
              {delivery.canShare && (
                <Action className="secondary share-file" label={t("shareFile")} onClick={delivery.shareFile}>
                  <Share2 />
                </Action>
              )}
              {complete && !complete.url ? (
                shareable ? (
                  <button className="primary share-link" onClick={() => setModal("share")}>
                    <Share2 />
                    {t("share")}
                  </button>
                ) : (
                  <a href="/" className="primary">
                    {t("sendFile")}
                    <ArrowUpRight />
                  </a>
                )
              ) : (
                shareable &&
                !delivery.canShare && (
                  <Action
                    className="secondary share-link"
                    label={t("share")}
                    onClick={() => setModal("share")}
                  >
                    <Share2 />
                  </Action>
                )
              )}
            </>
          )}
        </div>
        <div className="extras">
          <button className="subbtn" onClick={() => setModal("details")}>
            <Info size={16} />
            {t("details")}
          </button>
          {shareable && delivery.canShare && (
            <button className="subbtn share-link" onClick={() => setModal("share")}>
              <Link2 size={16} />
              {t("share")}
            </button>
          )}
        </div>
      </div>
      {modal === "share" && shareable && <Share file={file} close={() => setModal(undefined)} />}
      {modal === "details" && <Details file={file} facts={facts} close={() => setModal(undefined)} />}
    </section>
  );
}

function Recipient({ id, fragment }: { id: string; fragment: string }) {
  const [state, setState] = useState<State>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    async function load(): Promise<State> {
      const result = await fetchFileInfo(id);
      if (!result.ok) {
        return {
          reason: result.reason ?? (result.status === 404 ? "missing" : "offline"),
          rate: result.status === 429,
        };
      }
      if (result.info.encrypted && fragment && !globalThis.crypto?.subtle) return { reason: "unsupported" };
      const file = await unlock(result.info, fragment);
      return typeof file === "string" ? { reason: file } : { file };
    }
    void load()
      .then((result) => {
        if (active) setState(result);
      })
      .catch(() => {
        if (active) setState({ reason: "damaged" });
      });
    return () => {
      active = false;
    };
  }, [id, fragment, attempt]);
  const reload = () => {
    setState(undefined);
    retry((n) => n + 1);
  };
  if (!state)
    return (
      <section className="transfer">
        <PreviewLoading />
      </section>
    );
  return "file" in state ? <Ready file={state.file} retry={reload} /> : <Closed {...state} retry={reload} />;
}

export function DownloadPage() {
  const t = useCopy();
  const { id } = routeParams();
  const { labs } = useLocale();
  const [fragment, setFragment] = useState(() => window.location.hash);
  useEffect(() => {
    const change = () => setFragment(window.location.hash);
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  return (
    <>
      <Header />
      <div className="recipient">
        <main className="dl">
          <Recipient key={fragment} id={id} fragment={fragment} />
        </main>
        <footer>
          <div>
            <a href={labs + "/"} target="_blank" rel="noreferrer">
              <img src="/k-ribbon-v1.svg" alt="" width="21" height="21" />
              KaiCorp Labs
            </a>
            <a href="/">
              {t("sendFile")}
              <ArrowUpRight size={16} />
            </a>
          </div>
        </footer>
      </div>
    </>
  );
}
