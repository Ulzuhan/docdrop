import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  Inbox,
  KeyRound,
  Link2,
  LoaderCircle,
  QrCode,
  ShieldCheck,
  Unlink,
  X,
  ExternalLink,
} from "lucide-react";
import { createGuestLink, revokeGuestLink, fetchFileInfo, type GuestLink } from "@/lib/api";
import { consolidarClave, entradaLlavero, type EntradaLlavero } from "@/lib/e2ee-client";
import { unlock } from "@/lib/recipient";
import { formatDateTime } from "@/lib/format";
import { useLang } from "@/navigation/locale";
import { useT, type Key } from "./copy";
import { Dialog, IconButton, PanelTitle, Pick } from "./Control";
import { type Item, timeLeft, H, live, nameOf } from "./data";
import { bundleURL, keyFromURL, request, type Bundle } from "./links";

type Notify = (key: Key, error?: boolean) => void;
type Shared = { now: number; close: () => void; notify: Notify };
type LinkTools = { copy: (text: string) => void };
export function QR({ url }: { url: string }) {
  const t = useT();
  const [data, setData] = useState<{ url: string; image: string }>();
  useEffect(() => {
    let ignore = false;
    import("qrcode")
      .then((module) =>
        module.default.toDataURL(url, {
          margin: 4,
          width: url.length > 600 ? 940 : 540,
          color: { dark: "#121a2e", light: "#fff" },
        }),
      )
      .then(
        (image) => {
          if (!ignore) setData({ url, image });
        },
        () => {
          if (!ignore) setData({ url, image: "" });
        },
      );
    return () => {
      ignore = true;
    };
  }, [url]);
  return (
    <div className="qr-panel">
      {data?.url !== url ? (
        <span>{t("loading")}</span>
      ) : data.image ? (
        <img alt={t("qr")} src={data.image} width={url.length > 600 ? 340 : 224} />
      ) : (
        <p role="alert">{t("qrFail")}</p>
      )}
      <a href={url} target="_blank" rel="noreferrer">
        {url}
        <ExternalLink />
      </a>
      {url.includes("#") && <p>{t("fullLink")}</p>}
    </div>
  );
}
function TTL({
  value,
  set,
  choices = [1, 6, 24, 72],
}: {
  value: number;
  set: (n: number) => void;
  choices?: number[];
}) {
  const t = useT(),
    lang = useLang();
  return (
    <Pick
      label={t("expire")}
      entries={choices.map((n) => [n, n ? timeLeft(n * H, lang) : t("keep")] as const)}
      value={value}
      change={set}
    />
  );
}
function InlineError({ error }: { error?: Key }) {
  const t = useT();
  return error ? (
    <p role="alert" className="access-error">
      {t(error)}
    </p>
  ) : null;
}
export function Access({
  mode,
  files,
  all,
  close,
  now,
  notify,
  copy,
  onFilter,
  onCreated,
}: Shared &
  LinkTools & {
    mode: "requests" | "groups";
    files?: Item[];
    all: Item[];
    onFilter: (link: GuestLink) => void;
    onCreated: () => void;
  }) {
  const t = useT();
  const guest = mode === "requests";
  const title = t(guest ? "request" : files ? "oneLink" : "links");
  const [name, setName] = useState("");
  const [ttl, setTtl] = useState(24);
  const [rows, setRows] = useState<(GuestLink | Bundle)[] | null>(files ? [] : null);
  const [error, setError] = useState<Key>();
  const [pending, working] = useState(false);
  const [confirm, setConfirm] = useState<string>();
  const [qr, setQr] = useState<string>();
  const [newest, created] = useState<string>();
  const [reload, refresh] = useState(0);
  const index = new Map(all.map((item) => [item.id, item]));
  useEffect(() => {
    if (files) return;
    const abort = new AbortController();
    async function load() {
      const res = await request<{ links?: GuestLink[]; bundles?: Bundle[] }>(
        guest ? "/api/guest-links" : "/api/bundles",
        "GET",
        undefined,
        abort.signal,
      );
      if (abort.signal.aborted) return;
      if (!res.ok) {
        setError(res.status === 401 ? "signedOut" : "network");
        return;
      }
      setError(undefined);
      setRows(res.value.links ?? res.value.bundles ?? []);
    }
    void load();
    return () => abort.abort();
  }, [guest, files, reload]);
  async function create() {
    if (pending || !rows) return;
    working(true);
    setError(undefined);
    try {
      let result: GuestLink | Bundle;
      if (guest) {
        const req = await createGuestLink({ ttlHours: ttl, label: name.trim() });
        if (!req.ok) {
          setError("error");
          return;
        }
        result = req.link;
        setName("");
      } else {
        if (
          !files ||
          !files.every((x) => {
            const f = index.get(x.id);
            return f && !f.locked && live(f, now);
          })
        ) {
          setError("unavailable");
          return;
        }
        const set = await request<Bundle>("/api/bundles", "POST", {
          ids: files.map((x) => x.id),
          ttlHours: ttl,
        });
        if (!set.ok) {
          setError(set.status === 409 ? "bundleFull" : set.status === 404 ? "unavailable" : "error");
          return;
        }
        result = set.value;
        onCreated();
      }
      setRows((previous) => [result, ...(previous ?? [])]);
      created("token" in result ? result.token : result.key);
      setConfirm(undefined);
      setQr(undefined);
    } finally {
      working(false);
    }
  }
  async function revoke(row: GuestLink | Bundle) {
    if (pending) return;
    working(true);
    setError(undefined);
    try {
      const key = "token" in row ? row.token : row.key;
      const ok =
        "token" in row
          ? await revokeGuestLink(row.token)
          : (await request("/api/bundles/" + key, "DELETE")).ok;
      if (!ok) {
        setError("error");
        return;
      }
      setRows((existing) => existing?.filter((x) => x !== row) ?? []);
      if (key === newest) created(undefined);
      setConfirm(undefined);
      setQr(undefined);
      notify("revoked");
    } finally {
      working(false);
    }
  }
  const active = rows?.filter((row) => row.expiresAt > now);
  const stop = () => {
    if (!pending) close();
  };
  return (
    <Dialog label={title} onClose={stop} className="side-panel access">
      <PanelTitle text={title} close={stop} />
      <div className="panel-body">
        {guest ? (
          <p>{t("requestHint")}</p>
        ) : !files && !active?.length ? (
          <p>{t("bundleEmpty")}</p>
        ) : (
          <p>{t("bundleHint")}</p>
        )}
        {((guest && !newest) || (files && !newest)) && (
          <form
            className="share-form"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            {guest ? (
              <>
                <label className="control-field">
                  {t("requestName")}
                  <input
                    data-name
                    maxLength={40}
                    autoComplete="off"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <small>{t("labelHint")}</small>
              </>
            ) : (
              <div className="file-summary">
                <strong>{t("bundleCount", { n: files?.length || 0 })}</strong>
                {files?.slice(0, 4).map((x) => (
                  <bdi key={x.id}>{nameOf(x, t)}</bdi>
                ))}
                {files && files.length > 4 && <small>+{files.length - 4}</small>}
              </div>
            )}
            <TTL value={ttl} set={setTtl} />
            <button type="submit" className="dd-btn primary" data-create disabled={!rows || pending}>
              {guest ? <Inbox /> : <Link2 />}
              {t(guest ? "createRequest" : "bundleCreate")}
            </button>
          </form>
        )}
        {guest && (
          <div className="trust-note">
            <KeyRound />
            {t("guestKey")}
          </div>
        )}
        <InlineError error={error} />
        {!rows &&
          (!error ? (
            <p role="status">{t("loading")}</p>
          ) : (
            <button className="dd-btn" onClick={() => refresh((n) => n + 1)}>
              {t("retry")}
            </button>
          ))}
        {guest && !!active?.length && (
          <h3>
            {t("activeRequests")} · {active.length}
          </h3>
        )}
        <div className="link-rows">
          {active?.map((row) => {
            const invite = "token" in row;
            const id = invite ? row.token : row.key;
            const url = invite ? location.origin + "/guest/" + row.token : bundleURL(row, index, now);
            const members = invite
              ? []
              : row.ids.map((member) => index.get(member)).filter((x): x is Item => !!x && live(x, now));
            const label = invite ? row.label || t("invite") : t("bundleCount", { n: row.ids.length });
            return (
              <article className={"link-row" + (newest === id ? " added" : "")} key={id}>
                {newest === id && (
                  <span className="ready" role="status">
                    <Check />
                    {t("bundleReady")}
                  </span>
                )}
                <h4>
                  <bdi>{label}</bdi>
                </h4>
                <small>
                  {t("expire")} · {formatDateTime(row.expiresAt)}
                </small>
                {invite ? (
                  <button className="text-action" data-received onClick={() => onFilter(row)}>
                    <Inbox />
                    {t("receivedFiles")} ·{" "}
                    {all.filter((file) => file.requestId === row.requestId && live(file, now)).length}
                  </button>
                ) : (
                  <p>
                    {members.length
                      ? members
                          .slice(0, 3)
                          .map((x) => nameOf(x, t))
                          .join(" · ") + (members.length > 3 ? " …" : "")
                      : t("unavailable")}
                  </p>
                )}
                {!url && !!members.length && <p>{t("missingOwner")}</p>}
                {url && newest === id && (
                  <input
                    className="link-value"
                    aria-label={t("clipboard")}
                    value={url}
                    readOnly
                    onFocus={(e) => e.target.select()}
                  />
                )}
                {url.includes("#") && <small>{t("fullLink")}</small>}
                {confirm === id ? (
                  <div className="inline-confirm">
                    <p>{t(invite ? "revokeRequest" : "revokeGroup")}</p>
                    <button className="dd-btn quiet" disabled={pending} onClick={() => setConfirm(undefined)}>
                      {t("cancel")}
                    </button>
                    <button
                      className="dd-btn destructive"
                      data-confirm
                      disabled={pending}
                      onClick={() => void revoke(row)}
                    >
                      {t("revoke")}
                    </button>
                  </div>
                ) : (
                  <div className="link-actions-row">
                    {url && (
                      <>
                        <button
                          type="button"
                          className={"dd-btn" + (id === newest ? " primary" : "")}
                          data-copy
                          onClick={() => copy(url)}
                        >
                          <Copy />
                          {t("copy")}
                        </button>
                        <IconButton
                          className="dd-btn square"
                          label={t("qr")}
                          aria-pressed={qr === id}
                          data-qr
                          onClick={() => setQr(qr === id ? undefined : id)}
                        >
                          <QrCode />
                        </IconButton>
                        <a
                          className="dd-btn square"
                          aria-label={t("open")}
                          title={t("open")}
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <ExternalLink />
                        </a>
                      </>
                    )}
                    <IconButton
                      className="dd-btn square danger"
                      label={t("revoke")}
                      disabled={pending}
                      data-revoke
                      onClick={() => {
                        setConfirm(id);
                        setQr(undefined);
                      }}
                    >
                      <Unlink />
                    </IconButton>
                  </div>
                )}
                {url && qr === id && <QR url={url} />}
              </article>
            );
          })}
        </div>
      </div>
      <div className="panel-foot">
        {guest && newest && (
          <button className="text-action" onClick={() => created(undefined)}>
            {t("createRequest")}
          </button>
        )}
        <button className="dd-btn quiet" onClick={stop} disabled={pending}>
          {t("done")}
        </button>
      </div>
    </Dialog>
  );
}

export function Policy({ file, close, now, notify, refresh }: Shared & { file: Item; refresh: () => void }) {
  const t = useT();
  const [ttl, setTtl] = useState(0);
  const [value, change] = useState(String(file.limit));
  const [pending, work] = useState(false);
  const [error, fail] = useState<Key>();
  const limit = Number(value);
  const received = file.origin !== "sent";
  const choices = [0, 1, 6, 24, 72, 168].filter(
    (n) => n === 0 || ((!received || now + n * H < file.end) && now + n * H <= file.added + 720 * H),
  );
  const validLimit =
    value !== "" &&
    Number.isInteger(limit) &&
    limit >= 0 &&
    limit <= 10000 &&
    (limit === 0 || limit > file.count) &&
    (!received || !file.limit || (!!limit && limit <= file.limit));
  async function save() {
    if (!validLimit || pending || !choices.includes(ttl)) return;
    work(true);
    const result = await request("/api/files/" + file.id + "/policy", "PUT", {
      ifExpiresAt: file.end,
      ifMaxDownloads: file.limit,
      maxDownloads: limit,
      ttlHours: ttl,
    });
    work(false);
    refresh();
    if (!result.ok) {
      fail(result.status === 409 ? "conflict" : result.status === 404 ? "unavailable" : "error");
      return;
    }
    close();
    notify("policyUpdated");
  }
  const stop = () => {
    if (!pending) close();
  };
  return (
    <Dialog className="setup access" label={t("policy")} onClose={stop}>
      <PanelTitle text={t("policy")} close={stop} />
      <form
        className="panel-body share-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <strong>
          <bdi>{nameOf(file, t)}</bdi>
        </strong>
        <p>
          {t("expire")} · {formatDateTime(file.end)}
        </p>
        {choices.length > 1 && <TTL value={ttl} set={setTtl} choices={choices} />}
        <label className="control-field">
          {t("limit")}
          <input
            required
            data-limit
            type="number"
            inputMode="numeric"
            min={received && file.limit ? file.count + 1 : 0}
            max={received && file.limit ? file.limit : 10000}
            value={value}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        <small>
          {received && file.limit
            ? t("downloads") + " · " + file.count + " / " + file.limit
            : t("currentLimit", { n: file.count })}
        </small>
        {!validLimit && <InlineError error="minLimit" />}
        <div className="trust-note">
          <ShieldCheck />
          {t(received ? "tightenOnly" : "policyHint")}
        </div>
        <InlineError error={error} />
        <button
          type="submit"
          data-save
          className="dd-btn primary"
          disabled={pending || !validLimit || (!ttl && file.limit === limit) || !choices.includes(ttl)}
        >
          <Check />
          {t("save")}
        </button>
      </form>
    </Dialog>
  );
}

export function Recover({
  file,
  close,
  notify,
  remember,
}: Omit<Shared, "now"> & { file: Item; remember: (id: string, key?: EntradaLlavero) => void }) {
  const t = useT();
  const [input, change] = useState("");
  const [pending, work] = useState(false);
  const [error, fail] = useState<Key>();
  const stop = () => {
    if (!pending) close();
  };
  async function recover() {
    if (pending) return;
    fail(undefined);
    const key = keyFromURL(input, file.id);
    if (!key) {
      fail("invalidKey");
      return;
    }
    work(true);
    try {
      const res = await fetchFileInfo(file.id);
      if (!res.ok) {
        fail(res.status === 0 ? "network" : "unavailable");
        return;
      }
      const decrypted = await unlock(res.info, key);
      if (!res.info.encrypted || typeof decrypted === "string") {
        fail("invalidKey");
        return;
      }
      consolidarClave(decrypted, file.id, key);
      const saved = entradaLlavero(file.id)?.k === key;
      remember(file.id, saved ? undefined : { k: key, name: decrypted.name });
      notify(saved ? "recovered" : "ephemeral");
      close();
    } catch {
      fail("invalidKey");
    } finally {
      work(false);
    }
  }
  return (
    <Dialog label={t("recover")} onClose={stop} className="access">
      <PanelTitle text={t("recover")} close={stop} />
      <form
        className="panel-body share-form"
        onSubmit={(e) => {
          e.preventDefault();
          void recover();
        }}
      >
        <label className="control-field">
          {t("pasteLink")}
          <input
            required
            type="password"
            data-restore
            autoComplete="off"
            spellCheck={false}
            value={input}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        <p className="trust-note">
          <ShieldCheck />
          {t("recoverHint")}
        </p>
        <InlineError error={error} />
        <button type="submit" className="dd-btn primary" disabled={pending || !input}>
          {pending ? <LoaderCircle /> : <KeyRound />}
          {t("recover")}
        </button>
      </form>
    </Dialog>
  );
}

export function Forget({ close, confirm }: { close: () => void; confirm: () => void }) {
  const t = useT();
  return (
    <Dialog label={t("forget")} onClose={close} className="confirm">
      <PanelTitle text={t("forget")} close={close} />
      <div className="panel-body">
        <p>{t("forgetHint")}</p>
      </div>
      <div className="panel-foot">
        <button className="dd-btn quiet" onClick={close}>
          <X />
          {t("cancel")}
        </button>
        <button className="dd-btn destructive" data-confirm onClick={confirm}>
          <KeyRound />
          {t("forget")}
        </button>
      </div>
    </Dialog>
  );
}
