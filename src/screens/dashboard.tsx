import { takeIncoming } from "@/lib/incoming";
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, CloudUpload, FileUp, Inbox, Link2, TriangleAlert, X, RefreshCw } from "lucide-react";
import { Header } from "@/components/header";
import { AccountMenu } from "@/components/account-menu";
import { useLocale } from "@/navigation/locale";
import { SIGN_IN_URL, accountHeaders, deleteFile, type GuestLink } from "@/lib/api";
import { olvidarClave, entradaLlavero, uploadSize } from "@/lib/e2ee-client";
import { useWindowDrop, usePasteFiles, usePickers } from "@/lib/dropzone";
import { useUploadQueue, type QueueOptions } from "@/lib/upload-queue";
import { useCopy } from "@/lib/i18n";
import { useT, type Key } from "@/components/library/copy";
import {
  type Section,
  type Item,
  type Job,
  type Params,
  type Filters,
  type Sort,
  sections,
  bySection,
  visible,
  live,
  shareable,
  fileURL,
  binarySize,
  capacityParts,
  defaults,
  clearFilters,
} from "@/components/library/data";
import { useLibrary, useModel } from "@/components/library/useLibrary";
import { request, eachLimit } from "@/components/library/links";
import { Dropzone, Dialog, IconButton, Searchbox, PanelTitle } from "@/components/library/Control";
import { NavButton, Side, MobileNav, SpaceOverview, counts } from "@/components/library/Navigation";
import {
  type Actions,
  type View,
  Empty,
  Toolbar,
  Chips,
  Row,
  TableHead,
  Bulk,
} from "@/components/library/Library";
import { FilterPanel, Setup, Confirm, Queue } from "@/components/library/Panels";
import { DiscardDialog, Recovery, ticketFor, useSavedUploads, type DiscardTarget } from "@/components/library/Recovery";
import { Details } from "@/components/library/Details";
import { Access, Recover, Policy, Forget } from "@/components/library/Access";
import "@/styles/library.css";

type Layer =
  | { type: "settings" | "more" | "filters" | "requests" | "groups" }
  | { type: "detail" | "qr"; id: string }
  | { type: "recover" | "policy" | "forget"; item: Item }
  | { type: "bundle" | "delete"; items: Item[] }
  | { type: "upload"; files: File[] }
  | { type: "discard"; target: DiscardTarget }
  | { type: "clipboard"; text: string };
type Message = { key: Key; args?: Record<string, string | number>; error?: boolean };
const initial = new URLSearchParams(location.search);
const initialSection = () => {
  const section = initial.get("section") as Section;
  return sections.includes(section) ? section : "all";
};
function firstView(): View {
  const requested = initial.get("view");
  if (requested === "list" || requested === "grid") return requested;
  try {
    return localStorage.getItem("docdrop:view") === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}
function order(s: Section): Sort {
  return s === "storage" ? "largest" : s === "soon" ? "soonest" : "recent";
}
function navigate(url: string, newTab = false) {
  const link = document.createElement("a");
  link.href = url;
  if (newTab) {
    link.target = "_blank";
    link.rel = "noreferrer";
  } else link.download = "";
  document.body.append(link);
  link.click();
  link.remove();
}
function Toast({ msg, clear }: { msg: Message; clear: () => void }) {
  const t = useT();
  const [root, setRoot] = useState<Element>(document.body);
  useLayoutEffect(() => {
    setRoot(document.querySelector("dialog[open]") || document.body);
  }, [msg]);
  useEffect(() => {
    const timer = window.setTimeout(clear, 3400);
    return () => window.clearTimeout(timer);
  }, [clear, msg]);
  return createPortal(
    <div className="dd-toast" role="status">
      {msg.error ? <TriangleAlert /> : <Check />}
      <span>{t(msg.key, msg.args)}</span>
      <IconButton label={t("close")} onClick={clear}>
        <X />
      </IconButton>
    </div>,
    root,
  );
}

// A shared file is served once by the service worker. Keep the in-flight
// read across StrictMode's mount check and never send it without review.
function useSharedFile(choose: (files: File[]) => void, error: () => void) {
  const cb = useRef({ choose, error });
  useLayoutEffect(() => {
    cb.current = { choose, error };
  });
  useEffect(() => {
    const read = takeIncoming();
    if (read)
      void read.then(
        (file) => cb.current.choose([file]),
        () => cb.current.error(),
      );
  }, []);
}

const pageSize = 64;
export default function Dashboard({ email, accountUrl }: { email: string; accountUrl: string | null }) {
  const t = useT(),
    common = useCopy(),
    { lang, labs, text } = useLocale();
  const { refresh, remember, files, storage, pendingUploads, now, problem, expired, loading } = useLibrary();
  const account = "user:" + email;
  const [mismatch, setMismatch] = useState<string>();
  const saved = useSavedUploads(account, pendingUploads, files, remember);
  const [section, changeSection] = useState<Section>(initialSection);
  const [view, chooseView] = useState<View>(firstView);
  const [sort, setSort] = useState<Sort>(() => order(initialSection()));
  const [filters, setFilters] = useState<Filters>(clearFilters);
  const [invitation, filterRequest] = useState<GuestLink>();
  const [query, search] = useState("");
  const q = useDeferredValue(query);
  const [layer, setLayer] = useState<Layer | null>(null);
  const [params, setParams] = useState<Params>(defaults);
  const [selected, select] = useState<string[]>([]);
  const [selecting, multi] = useState(false);
  const [notice, notify] = useState<Message | null>(null);
  const [pending, stage] = useState<{ files: Item[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [count, extend] = useState(pageSize);
  const historyView = section === "history",
    queue = section === "transfers";
  const hideNotice = useCallback(() => notify(null), []);
  const show = useCallback((key: Key, error = false) => notify({ key, error }), []);
  const openGroups = () => setLayer({ type: "groups" }),
    requests = () => setLayer({ type: "requests" });
  const close = useCallback(() => setLayer(null), []);
  const endSelection = useCallback(() => {
    select([]);
    multi(false);
  }, []);
  const completed = useCallback<NonNullable<QueueOptions["onCompleted"]>>(
    (result) => {
      const key = result.downloadUrl.split("#")[1];
      if (result.encrypted && key && !entradaLlavero(result.id)) {
        remember(result.id, { name: result.originalName, k: key });
        show("ephemeral");
      }
      refresh();
    },
    [refresh, remember, show],
  );
  const {
    items: transfers,
    enqueue,
    recoverable,
    cancel,
    retry,
    remove,
    discard,
    clearFinished,
  } = useUploadQueue({
    account,
    onReservation: refresh,
    onRejected: (id, reason) => {
      if (reason === "FILE_MISMATCH") setMismatch(id);
      else show("uploadGone", true);
    },
    headers: accountHeaders,
    ttlHours: params.ttl,
    maxDownloads: params.limit,
    encrypt: params.encrypted,
    onUnauthorized: expired,
    onCompleted: completed,
  });
  const localIDs = new Set(transfers.map(it => it.ticket?.checkpoint.id ?? it.result?.id));
  const remaining = saved.filter(({ session }) => !localIDs.has(session.id));
  const matching = remaining.filter(({ session, local }) =>
    (local?.name || session.name || t("lockedName")).toLowerCase().includes(q.toLowerCase().trim()),
  );
  const inFlight = transfers.some((x) => x.state === "uploading" || x.state === "pending");
  const activeFiles = useMemo(() => {
    if (!pending) return files;
    const marked = new Set(pending.files.map((x) => x.id));
    return files.filter((x) => !marked.has(x.id));
  }, [files, pending]);
  const m = useModel(activeFiles, storage, transfers);
  const changeJob = (j: Job) => {
    if (!j.transfer.finishing) (j.state === "running" ? cancel : retry)(j.transfer.key);
  };
  const cancelJob = (j: Job) => {
    if (j.transfer.finishing) return;
    if (j.state === "running" || j.state === "waiting") cancel(j.transfer.key);
    else if (j.transfer.ticket) setLayer({
      type: "discard",
      target: {
        ticket: { ...j.transfer.ticket, checkpoint: { ...j.transfer.ticket.checkpoint, confirmed: j.transfer.confirmed } },
        name: j.item.name,
        size: j.transfer.total,
      },
    });
    else remove(j.transfer.key);
  };
  const choose = useCallback((batch: File[]) => {
    if (batch.length)
      setLayer((existing) =>
        existing?.type === "upload"
          ? { type: "upload", files: [...existing.files, ...batch] }
          : { type: "upload", files: batch },
      );
  }, []);
  const pickers = usePickers(choose);
  const dragging = useWindowDrop(choose, (!layer || layer.type === "upload") && problem !== "signedOut");
  usePasteFiles(choose, !layer && problem !== "signedOut");
  useSharedFile(choose, () => show("error", true));
  const maxFile = Math.min(storage.maxFileBytes, storage.totalBytes || Infinity);
  const maxSize = maxFile ? binarySize(maxFile, lang) : "…";
  const upload = {
    files: pickers.openFiles,
    folder: pickers.openFolder,
    request: requests,
    options: params,
    maxSize,
    settings: () => setLayer({ type: "settings" }),
  };
  const setQuery = (value: string) => {
    search(value);
    endSelection();
    extend(pageSize);
  };
  const changeFilters = (v: Filters) => {
    setFilters(v);
    endSelection();
    extend(pageSize);
  };
  function clear() {
    setQuery("");
    setFilters(clearFilters);
    filterRequest(undefined);
  }
  function go(s: Section) {
    close();
    changeSection(s);
    clear();
    setSort(order(s));
    const url = new URL(location.href);
    if (s === "all") url.searchParams.delete("section");
    else url.searchParams.set("section", s);
    history.replaceState(history.state, "", url);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function setView(v: View) {
    chooseView(v);
    try {
      localStorage.setItem("docdrop:view", v);
    } catch {
      /* in-memory preference */
    }
    const url = new URL(location.href);
    if (url.searchParams.has("view")) {
      url.searchParams.set("view", v);
      history.replaceState(history.state, "", url);
    }
  }
  function submit(options: Params, batch: File[]) {
    if (problem === "signedOut") return t(problem);
    if (maxFile && batch.some((f) => f.size > maxFile)) return t("tooLarge", { size: maxSize });
    if (maxFile && options.encrypted && batch.some((f) => uploadSize(f, true) > maxFile)) {
      return t("encryptedTooLarge", { size: maxSize });
    }
    if (batch.some((f) => !f.size && !options.encrypted)) return common("emptyFile");
    if (
      !recoverable &&
      storage.totalBytes > 0 &&
      batch.reduce((sum, f) => sum + uploadSize(f, options.encrypted), 0) > capacityParts(storage).available
    )
      return t("noRoom");
    enqueue(batch, { ttlHours: options.ttl, maxDownloads: options.limit, encrypt: options.encrypted });
    go("transfers");
  }
  useEffect(() => {
    if (!pending && !inFlight && !busy) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending, inFlight, busy]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        document.querySelector("dialog[open]") ||
        e.defaultPrevented ||
        (e.target as HTMLElement).closest("input,textarea,select,button[aria-expanded=true]")
      )
        return;
      if (e.key === "Escape") endSelection();
      if (e.key === "/" && !e.ctrlKey && !e.metaKey) {
        const field = Array.from(document.querySelectorAll<HTMLInputElement>(".search input")).find(
          (x) => x.offsetWidth,
        );
        if (field) {
          e.preventDefault();
          field.focus();
        }
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [endSelection]);

  const store = useMemo(() => {
    const items = bySection(m.items, section, now);
    return invitation ? items.filter((x) => x.requestId === invitation.requestId) : items;
  }, [m.items, section, now, invitation]);
  const rows = useMemo(
    () => visible(store, filters, q, sort, now, t, lang),
    [store, filters, q, sort, now, t, lang],
  );
  const activeFilters = Object.values(filters).some((x) => x !== "any");
  const queued = m.jobs.length + remaining.length;
  const stats = useMemo(() => counts(m.items, queued, now), [m.items, queued, now]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const selection = rows.filter((x) => selectedSet.has(x.id) && live(x, now));
  const isSelecting = selecting || !!selection.length;
  const allSelected = !!rows.length && selection.length === rows.length;
  const selectAll = () => {
    select(allSelected ? [] : rows.map((x) => x.id));
    multi(!allSelected);
  };
  const detail =
    layer?.type === "detail" || layer?.type === "qr" ? m.items.find((x) => x.id === layer.id) : undefined;
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      const n = text.split("\n").length;
      notify({ key: n === 1 ? "copied" : "copiedMany", args: { n } });
    } catch {
      setLayer({ type: "clipboard", text });
    }
  }, []);
  const commitDelete = useCallback(
    async (batch: Item[]) => {
      stage(null);
      setBusy(true);
      const n = await eachLimit(batch, async (item) => {
        const ok = await deleteFile(item.id);
        if (ok) {
          olvidarClave(item.id);
          remember(item.id);
        }
        return ok;
      });
      setBusy(false);
      refresh();
      notify(n ? { key: "partial", args: { n }, error: true } : { key: "deleted" });
    },
    [refresh, remember],
  );
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => void commitDelete(pending.files), 6000);
    return () => window.clearTimeout(timer);
  }, [pending, commitDelete]);
  const toggleStar = useCallback(
    async (batch: Item[]) => {
      setBusy(true);
      const favorite = !batch.every((x) => x.favorite);
      const n = await eachLimit(
        batch,
        async (item) => (await request("/api/files/" + item.id + "/favorite", "PUT", { favorite })).ok,
      );
      if (n) notify({ key: "partial", error: true, args: { n } });
      if (batch.length > 1) endSelection();
      setBusy(false);
      refresh();
    },
    [endSelection, refresh],
  );
  const act = useCallback<Actions>(
    (op, batch) => {
      const x = batch[0];
      if (!x) return;
      switch (op) {
        case "select":
          select((ids) => (ids.includes(x.id) ? ids.filter((id) => id !== x.id) : [...ids, x.id]));
          return;
        case "detail":
        case "qr":
          setLayer({ type: op, id: x.id });
          return;
        case "policy":
        case "recover":
        case "forget":
          setLayer({ type: op, item: x });
          return;
        case "delete":
          if (!pending) setLayer({ type: op, items: batch });
          else show("pendingDelete");
          return;
        case "star":
          if (!busy) void toggleStar(batch);
          return;
        case "bundle":
          if (batch.length >= 2 && batch.length <= 32 && batch.every((item) => shareable(item, now)))
            setLayer({ type: op, items: batch });
          else show("groupHint", true);
          return;
        case "copy":
          if (batch.every((item) => shareable(item, now))) void copy(batch.map(fileURL).join("\n"));
          else show("copiesHint", true);
          return;
        case "download":
          if (shareable(x, now)) navigate(x.encrypted ? fileURL(x) : "/api/download/" + x.id, x.encrypted);
          return;
        case "zip":
          if (batch.length <= 100 && batch.every((item) => live(item, now) && !item.encrypted))
            navigate("/api/zip?ids=" + batch.map((x) => x.id).join(","));
          return;
      }
    },
    [busy, copy, now, pending, show, toggleStar],
  );
  const hasDrop = section === "all" || section === "sent";
  const intro =
    section === "received"
      ? "receivedHint"
      : historyView
        ? "historyHint"
        : section === "soon"
          ? "soonHint"
          : null;
  const mobileMore = () => setLayer({ type: "more" });
  const detailsIndex = detail ? rows.findIndex((x) => x.id === detail.id) : -1;
  const tools = { close, notify: show, now };
  const signedOut = problem === "signedOut";
  return (
    <>
      <Header center={!signedOut && <Searchbox query={query} setQuery={setQuery} />} signedIn={!signedOut}>
        {!signedOut ? <AccountMenu email={email} accountUrl={accountUrl} /> : null}
      </Header>
      <input ref={pickers.fileInput} type="file" multiple hidden onChange={pickers.onChange} />
      <input
        ref={pickers.folderInput}
        type="file"
        multiple
        hidden
        onChange={pickers.onChange}
        {...({ webkitdirectory: "" } as Record<string, string>)}
      />
      {signedOut ? (
        <main className="session-ended">
          <p>{t("signedOut")}</p>
          <a className="dd-btn primary" href={SIGN_IN_URL}>
            {t("signIn")}
          </a>
        </main>
      ) : (
        <>
          <div className="frame">
            <Side
              section={section}
              select={go}
              total={stats}
              model={m}
              now={now}
              changeJob={changeJob}
              groups={openGroups}
            />
            <main className="workspace" data-section={section}>
              {problem && (
                <div className="library-note" role="alert">
                  <TriangleAlert />
                  <span>{t(problem)}</span>
                  <button className="dd-btn" onClick={refresh}>
                    <RefreshCw />
                    {t("refresh")}
                  </button>
                </div>
              )}
              {!!remaining.length && !queue && section !== "storage" && (
                <div className="library-note recovery-link">
                  <span>{t("unfinished")}</span>
                  <button className="dd-btn" onClick={() => go("transfers")}>{t("showQueue")}</button>
                </div>
              )}
              {recoverable && !transfers.length && !remaining.length && !loading && problem && (
                <div className="library-note">
                  <span>{t("previous")}</span>
                  <button className="dd-btn" onClick={pickers.openFiles}>
                    {t("choose")}
                  </button>
                </div>
              )}
              {hasDrop && <Dropzone {...upload} />}
              <div className="titlebar">
                <div className="title">
                  <h1>{t(section)}</h1>
                  {section !== "storage" && (
                    <span className="count" aria-live="polite">
                      {queue ? queued : rows.length}
                    </span>
                  )}
                </div>
                {section !== "storage" && (
                  <div className="mobile-search">
                    <Searchbox query={query} setQuery={setQuery} />
                  </div>
                )}
                {!queue && section !== "storage" ? (
                  <Toolbar
                    view={view}
                    setView={setView}
                    sort={sort}
                    setSort={setSort}
                    filters={filters}
                    showFilters={() => setLayer({ type: "filters" })}
                    selection={isSelecting}
                    multi={() => (isSelecting ? endSelection() : multi(true))}
                    history={historyView}
                    empty={!rows.length}
                  />
                ) : queue ? (
                  <button className="dd-btn primary" onClick={pickers.openFiles}>
                    <FileUp />
                    <span>{t("upload")}</span>
                  </button>
                ) : null}
              </div>
              {section === "storage" && (
                <>
                  <SpaceOverview
                    storage={m.storage}
                    items={m.items}
                    hasTransfers={queued > 0}
                    now={now}
                    selected={filters.kind}
                    showQueue={() => go("transfers")}
                    choose={(kind) =>
                      changeFilters({ ...filters, kind: filters.kind === kind ? "any" : kind })
                    }
                  />
                  <div className="titlebar storage-header">
                    <h2>{t("files")}</h2>
                    <div className="mobile-search">
                      <Searchbox query={query} setQuery={setQuery} />
                    </div>
                    <Toolbar
                      view={view}
                      setView={setView}
                      sort={sort}
                      setSort={setSort}
                      filters={filters}
                      showFilters={() => setLayer({ type: "filters" })}
                      selection={isSelecting}
                      multi={() => (isSelecting ? endSelection() : multi(true))}
                      history={false}
                      empty={!rows.length}
                    />
                  </div>
                </>
              )}

              {section === "received" ? (
                <div className="requests-lead">
                  <p className="section-hint">{t("receivedHint")}</p>
                  <button className="dd-btn" data-request onClick={requests}>
                    <Inbox />
                    {t("request")}
                  </button>
                </div>
              ) : (
                intro && <p className="section-hint">{t(intro)}</p>
              )}
              {invitation && (
                <div className="chips">
                  <button type="button" onClick={() => filterRequest(undefined)}>
                    {invitation.label || t("invite")}
                    <X />
                  </button>
                </div>
              )}
              {activeFilters && <Chips filters={filters} set={changeFilters} />}
              {loading && !queue ? (
                <p aria-busy="true" role="status" className="loading-state">
                  {t("loading")}
                </p>
              ) : queue ? (
                <>
                  <Recovery
                    rows={matching}
                    now={now}
                    mismatch={mismatch}
                    discard={target => setLayer({ type: "discard", target })}
                    select={(file, row) => {
                      setMismatch(undefined);
                      const { ttlHours, maxDownloads, encrypted: encrypt } = row.session;
                      enqueue([file], { ttlHours, maxDownloads, encrypt }, ticketFor(row));
                    }}
                  />
                  <Queue
                    hasSaved={!!matching.length || loading}
                    model={m}
                    changeJob={changeJob}
                    cancelJob={cancelJob}
                    clear={clearFinished}
                    act={act}
                    now={now}
                    query={q}
                    clearSearch={clear}
                  />
                </>
              ) : !rows.length ? (
                <Empty section={section} filtered={!!q || activeFilters || !!invitation} clear={clear} />
              ) : (
                <>
                  <div
                    className={
                      "library " + view + (isSelecting ? " picking" : "") + (historyView ? " history" : "")
                    }
                    data-layout={view}
                  >
                    {view === "list" && (
                      <TableHead
                        selectAll={selectAll}
                        selected={allSelected}
                        partial={!allSelected && !!selection.length}
                        sort={sort}
                        setSort={setSort}
                        closed={historyView}
                      />
                    )}
                    {rows.slice(0, count).map((item) => (
                      <Row
                        key={item.id}
                        item={item}
                        now={now}
                        act={act}
                        selected={selectedSet.has(item.id)}
                        selecting={isSelecting}
                        received={section === "received"}
                      />
                    ))}
                  </div>
                  {rows.length > count && (
                    <div className="load-next">
                      <button className="dd-btn" data-load-next onClick={() => extend((n) => n + pageSize)}>
                        {t("moreFiles")} · {rows.length - count}
                      </button>
                    </div>
                  )}
                  {isSelecting && (
                    <Bulk
                      all={allSelected}
                      files={selection}
                      act={act}
                      selectAll={selectAll}
                      clear={endSelection}
                      now={now}
                      busy={busy}
                    />
                  )}
                </>
              )}

              <footer>
                <a href={labs + "/"} rel="noreferrer" target="_blank">
                  <img src="/kaicorp-mark.png" alt="" />
                  KaiCorp Labs
                </a>
                <a href={labs + "/privacy/"} target="_blank" rel="noreferrer">
                  {text("privacyLabel")}
                </a>
              </footer>
            </main>
          </div>
          <MobileNav section={section} total={stats} select={go} more={mobileMore} />
          {dragging && (
            <div className="dragover">
              <CloudUpload />
              {t("dropNow")}
            </div>
          )}
          {layer?.type === "more" && (
            <Dialog label={t("more")} onClose={close} className="extra-nav">
              <PanelTitle text={t("more")} close={close} />
              <div className="panel-body">
                {(["favorites", "soon", "history", "storage"] as Section[]).map((s) => (
                  <NavButton section={s} key={s} active={section} select={go} total={stats} />
                ))}

                <button type="button" className="nav-item" data-request onClick={requests}>
                  <Inbox />
                  {t("requests")}
                </button>
                <button type="button" className="nav-item" onClick={openGroups}>
                  <Link2 />
                  {t("links")}
                </button>
              </div>
            </Dialog>
          )}
          {layer?.type === "filters" && (
            <FilterPanel
              close={close}
              filters={filters}
              count={rows.length}
              change={changeFilters}
              history={historyView}
            />
          )}

          {(layer?.type === "upload" || layer?.type === "settings") && (
            <Setup
              init={params}
              close={close}
              apply={(p) => {
                setParams(p);
                close();
                show("saved");
              }}
              send={submit}
              files={layer.type === "upload" ? layer.files : undefined}
            />
          )}
          {layer?.type === "discard" && (
            <DiscardDialog target={layer.target} close={close} discard={discard} />
          )}
          {layer?.type === "delete" && (
            <Confirm
              files={layer.items}
              close={close}
              remove={() => {
                close();
                endSelection();
                stage({ files: layer.items });
              }}
            />
          )}
          {(layer?.type === "detail" || layer?.type === "qr") &&
            (detail ? (
              <Details
                key={detail.id}
                item={detail}
                start={layer.type}
                act={act}
                now={now}
                close={close}
                step={
                  rows.length > 1 && detailsIndex >= 0
                    ? (dir) =>
                        setLayer({
                          type: "detail",
                          id: rows[(detailsIndex + dir + rows.length) % rows.length].id,
                        })
                    : undefined
                }
              />
            ) : (
              <Dialog label={t("unavailable")} onClose={close}>
                <PanelTitle text={t("unavailable")} close={close} />
              </Dialog>
            ))}
          {(layer?.type === "requests" || layer?.type === "groups" || layer?.type === "bundle") && (
            <Access
              key={layer.type}
              {...tools}
              copy={copy}
              mode={layer.type === "requests" ? "requests" : "groups"}
              files={layer.type === "bundle" ? layer.items : undefined}
              all={m.items}
              onCreated={endSelection}
              onFilter={(link) => {
                go("received");
                filterRequest(link);
                refresh();
              }}
            />
          )}
          {layer?.type === "policy" && <Policy {...tools} file={layer.item} refresh={refresh} />}
          {layer?.type === "recover" && <Recover {...tools} file={layer.item} remember={remember} />}
          {layer?.type === "forget" && (
            <Forget
              close={close}
              confirm={() => {
                const id = layer.item.id;
                olvidarClave(id);
                if (entradaLlavero(id)) {
                  show("error", true);
                  return;
                }
                remember(id);
                transfers.filter((it) => it.result?.id === id).forEach((it) => remove(it.key));
                close();
                show("forgot");
              }}
            />
          )}
          {layer?.type === "clipboard" && (
            <Dialog label={t("clipboard")} onClose={close}>
              <PanelTitle text={t("clipboard")} close={close} />
              <div className="panel-body">
                <textarea
                  aria-label={t("clipboard")}
                  readOnly
                  autoFocus
                  value={layer.text}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </div>
            </Dialog>
          )}
          {pending && (
            <div className="dd-toast delete-toast" role="status">
              <span>{t("pendingDelete")}</span>
              <button onClick={() => stage(null)} data-undo>
                {t("undo")}
              </button>
              <button onClick={() => void commitDelete(pending.files)}>{t("deleteNow")}</button>
            </div>
          )}
          {notice && !pending && <Toast msg={notice} clear={hideNotice} />}
        </>
      )}
    </>
  );
}
