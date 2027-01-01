import { failureMessage } from "@/lib/i18n";
import { useState } from "react";
import {
  LockKeyhole,
  Check,
  FileUp,
  TriangleAlert,
  Layers,
  Link2,
  Clock3,
  X,
  Play,
  Pause,
  RotateCw,
  ArrowLeftRight,
  ChevronRight,
  Trash2,
  CheckCircle2,
} from "lucide-react";
import { useT, type Key } from "./copy";
import { useLang } from "@/navigation/locale";
import {
  bytes,
  types,
  H,
  nameOf,
  timeLeft,
  clearFilters,
  type Params,
  type Item,
  type Model,
  type Filters,
  type Job,
  live,
} from "./data";
import { Thumbnail } from "./Art";
import { Dialog, IconButton, PanelTitle, Pick } from "./Control";
import { Empty, type Actions } from "./Library";

type Closing = { close: () => void };
export function FilterPanel({
  filters,
  history,
  count,
  change,
  close,
}: Closing & { filters: Filters; history: boolean; count: number; change: (v: Filters) => void }) {
  const t = useT();
  function options<K extends keyof Filters>(name: K, label: Key, keys: readonly Filters[K][]) {
    return (
      <Pick<Filters[K]>
        label={t(label)}
        entries={keys.map((k) => [k, t(k)])}
        value={filters[name]}
        change={(v) => change({ ...filters, [name]: v })}
      />
    );
  }
  return (
    <Dialog className="filter-panel side-panel" label={t("filterBy")} onClose={close}>
      <PanelTitle text={t("filterBy")} close={close} />
      <div className="panel-body">
        {options("kind", "kind", ["any", ...types])}
        {!history && options("expires", "expire", ["any", "next6", "next24", "after24"])}
        {options(
          "secure",
          "encryption",
          history ? ["any", "encrypted", "plain"] : ["any", "encrypted", "plain", "noKey"],
        )}
        {options(
          "uses",
          "downloads",
          history
            ? ["any", "noneYet", "hasDownloads", "limited"]
            : ["any", "noneYet", "hasDownloads", "limited", "last"],
        )}
      </div>
      <div className="panel-foot">
        <button className="dd-btn quiet" data-clear onClick={() => change(clearFilters)}>
          {t("clear")}
        </button>
        <button data-show className="dd-btn primary" onClick={close}>
          {t("results")} · {count}
        </button>
      </div>
    </Dialog>
  );
}
export function Preferences({ params, set }: { params: Params; set: (p: Params) => void }) {
  const t = useT(),
    lang = useLang();
  return (
    <div className="upload-options">
      <Pick
        label={t("expire")}
        entries={[1, 6, 24, 72].map((n) => [n, timeLeft(n * H, lang)] as const)}
        value={params.ttl}
        change={(ttl) => set({ ...params, ttl })}
      />
      <Pick
        label={t("limit")}
        entries={[0, 1, 5, 20].map((n) => [n, n || t("unlimited")] as const)}
        value={params.limit}
        change={(limit) => set({ ...params, limit })}
      />
      <button
        className="dd-encryption"
        type="button"
        role="switch"
        aria-checked={params.encrypted}
        onClick={() => set({ ...params, encrypted: !params.encrypted })}
      >
        <LockKeyhole />
        {t("e2ee")}
        <span />
      </button>
      <p className="dd-hint">{t(params.encrypted ? "keyHint" : "plainHint")}</p>
    </div>
  );
}
export function Setup({
  init,
  apply,
  close,
  files,
  send,
}: Closing & {
  init: Params;
  apply: (v: Params) => void;
  files?: File[];
  send: (options: Params, files: File[]) => string | void;
}) {
  const t = useT(),
    lang = useLang();
  const [params, setParams] = useState<Params>(init);
  const [error, fail] = useState("");
  const title = files ? t("upload") : t("options");
  const total = files?.reduce((sum, f) => sum + f.size, 0);
  const sending = !!files;
  return (
    <Dialog onClose={close} label={title} className="setup">
      <PanelTitle text={title} close={close} />
      <div className="panel-body">
        {files && (
          <>
            <div className="personal-files">
              <FileUp />
              <b>
                {files.length === 1 ? files[0].name : t("files") + " · " + files.length}
                <small>{bytes(total || 0, lang)}</small>
              </b>
            </div>
            <p className="dd-hint">{t("sendHint")}</p>
          </>
        )}
        {!sending && <p>{t("settingsNote")}</p>}
        <Preferences params={params} set={setParams} />
      </div>
      {!!error && (
        <p className="text-fail" role="alert">
          <TriangleAlert />
          {error}
        </p>
      )}
      <div className="panel-foot">
        <button className="dd-btn quiet" onClick={close}>
          {t("cancel")}
        </button>
        <button
          type="button"
          className="dd-btn primary"
          data-submit

          onClick={() => {
            if (!sending) apply(params);
            else fail(send(params, files!) || "");
          }}
        >
          {sending ? <FileUp /> : <Check />}
          {t(sending ? "start" : "save")}
        </button>
      </div>
    </Dialog>
  );
}
export function Confirm({ files, remove, close }: Closing & { files: Item[]; remove: () => void }) {
  const t = useT(),
    lang = useLang(),
    title = files.length === 1 ? t("confirmFile") : t("confirmFiles", { n: files.length });
  return (
    <Dialog className="confirm" label={title} onClose={close}>
      <PanelTitle text={title} close={close} />
      <div className="panel-body">
        <div className="deletions">
          {files.slice(0, 3).map((f) => (
            <span key={f.id}>{nameOf(f, t)}</span>
          ))}
          {files.length > 3 && <span>+{files.length - 3}</span>}
        </div>
        <p>
          {t("deleteHint", {
            size: bytes(
              files.reduce((n, x) => n + x.size, 0),
              lang,
            ),
          })}
        </p>
      </div>
      <div className="panel-foot">
        <button className="dd-btn quiet" onClick={close}>
          {t("cancel")}
        </button>
        <button className="dd-btn destructive" data-confirm onClick={remove}>
          <Trash2 />
          {t("delete")}
        </button>
      </div>
    </Dialog>
  );
}
export function Queue({
  hasSaved,
  model: m,
  changeJob,
  cancelJob,
  act,
  now,
  clear,
  query,
  clearSearch,
}: {
  hasSaved: boolean;
  model: Model;
  changeJob: (j: Job) => void;
  cancelJob: (j: Job) => void;
  act: Actions;
  now: number;
  clear: () => void;
  query: string;
  clearSearch: () => void;
}) {
  const t = useT(),
    lang = useLang();
  const matches = (x: Item) => x.name.toLowerCase().includes(query.toLowerCase().trim());
  const byId = new Map(m.items.map((x) => [x.id, x]));
  const done = m.completed
    .map((id) => byId.get(id))
    .filter((x): x is Item => !!x && live(x, now) && matches(x));
  const latest =
    m.latest.length > 32
      ? []
      : m.latest
          .map((id) => byId.get(id))
          .filter((item): item is Item => !!item && live(item, now) && matches(item));
  const waiting = m.jobs.filter((j) => matches(j.item));
  if (!waiting.length && !done.length)
    return hasSaved ? null : <Empty section="transfers" filtered={!!query} clear={clearSearch} />;
  return (
    <div className="queue-view">
      {!!waiting.length && <p className="dd-hint">{t("queueHint")}</p>}
      {waiting.map((j) => {
        const running = j.state === "running",
          stopped = j.state === "interrupted",
          x = j.item;
        return (
          <div key={x.id} className={"job " + j.state} data-job="" data-state={j.transfer.state}>
            <Thumbnail item={x} tiny />
            <div className="job-main">
              <strong title={x.name}>
                <bdi>{x.name}</bdi>
                {x.encrypted && <LockKeyhole />}
              </strong>
              <div>
                <span>
                  {stopped ? <TriangleAlert /> : running ? <ArrowLeftRight /> : <Clock3 />}
                  {t(
                    j.transfer.verifying ? "verifying" : j.transfer.finishing ? "finishing" : j.transfer.resumed && running ? "resumed" : j.state,
                  )}
                </span>
                <span>
                  {bytes(j.progress * x.size, lang)} / {bytes(x.size, lang)}
                </span>
                {running && !j.transfer.verifying && <span>{bytes(j.speed, lang)}/s</span>}
              </div>
            </div>
            <div className="job-actions">
              {!j.transfer.finishing && j.state !== "waiting" && (
                <IconButton
                  label={t(running ? "pause" : stopped ? "retry" : "resume")}
                  className="job-control"
                  onClick={() => changeJob(j)}
                >
                  {running ? <Pause /> : stopped ? <RotateCw /> : <Play />}
                </IconButton>
              )}
              {!running && (
                <IconButton
                  label={t(j.state === "waiting" ? "pause" : j.transfer.ticket ? "discard" : "stop")}
                  className="job-cancel"
                  onClick={() => cancelJob(j)}
                >
                  {j.state === "waiting" ? <Pause /> : j.transfer.ticket ? <Trash2 /> : <X />}
                </IconButton>
              )}
            </div>
            <div className="job-progress">
              <span
                className="meter"
                role="progressbar"
                aria-label={x.name}
                aria-valuenow={Math.min(99, Math.round(j.progress * 100))}
              >
                <i style={{ width: j.progress * 100 + "%" }} />
              </span>
              <b>{Math.min(99, Math.round(j.progress * 100))}%</b>
            </div>
            {stopped && <p className="dd-hint">{failureMessage(j.transfer.error || "")}</p>}
          </div>
        );
      })}
      {!!done.length && (
        <>
          {latest.length === m.latest.length &&
            latest.length >= 2 &&
            latest.length <= 32 &&
            !latest.some((x) => x.locked) && (
              <div className="done-batch">
                <span>{t("lastBatch", { n: latest.length })}</span>
                <button
                  type="button"
                  className="dd-btn primary"
                  data-batch
                  onClick={() => act("bundle", latest)}
                >
                  <Layers />
                  {t("oneLink")}
                </button>
              </div>
            )}
          <div className="done-title">
            <h3>{t("thisSession")}</h3>
            <button type="button" onClick={clear}>
              {t("clear")}
            </button>
          </div>
          {done.map((x) => (
            <div key={x.id} className="done-row">
              <button data-complete={x.id} className="job-done" onClick={() => act("detail", [x])}>
                <Thumbnail item={x} tiny />
                <b>{x.name}</b>
                <span>
                  <CheckCircle2 />
                  {t("complete")}
                </span>
                <ChevronRight />
              </button>
              {!x.locked && (
                <IconButton
                  label={t("copy") + " · " + x.name}
                  className="done-copy"
                  onClick={() => act("copy", [x])}
                >
                  <Link2 />
                </IconButton>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
