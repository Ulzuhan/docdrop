import { memo, type ReactNode } from "react";
import {
  LayoutGrid,
  List,
  ArrowDownWideNarrow,
  SlidersHorizontal,
  ChevronDown,
  Check,
  X,
  Star,
  Link2,
  Layers,
  MoreHorizontal,
  Trash2,
  Download,
  QrCode,
  Info,
  LockKeyhole,
  ArrowDownLeft,
  Clock3,
  CheckSquare,
  FileArchive,
  SearchX,
  CircleAlert,
  KeyRound,
  ArrowUpRight,
} from "lucide-react";
import { useT, type Key } from "./copy";
import { useLang } from "@/navigation/locale";
import { Popup, IconButton } from "./Control";
import { Thumbnail } from "./Art";
import {
  bytes,
  live,
  shareable,
  nameOf,
  status,
  timeLeft,
  sorts,
  clearFilters,
  type Item,
  type Section,
  type Filters,
  type Sort,
} from "./data";
import { navIcons } from "./Navigation";

export type View = "grid" | "list";
export type Op =
  | "select"
  | "detail"
  | "star"
  | "delete"
  | "qr"
  | "copy"
  | "download"
  | "zip"
  | "bundle"
  | "policy"
  | "recover"
  | "forget";
export type Actions = (op: Op, items: Item[]) => void;
type ToolbarProps = {
  view: View;
  setView: (v: View) => void;
  sort: Sort;
  setSort: (s: Sort) => void;
  filters: Filters;
  showFilters: () => void;
  selection: boolean;
  multi: () => void;
  history: boolean;
  empty: boolean;
};
export function Toolbar({
  view,
  setView,
  sort,
  setSort,
  filters,
  showFilters,
  selection,
  multi,
  history,
  empty,
}: ToolbarProps) {
  const t = useT();
  const count = Object.values(filters).filter((x) => x !== "any").length;
  return (
    <div className="dd-tools">
      {!history && !empty && (
        <IconButton
          className="tool multi-toggle"
          label={t("select")}
          aria-pressed={selection}
          onClick={multi}
        >
          <CheckSquare />
        </IconButton>
      )}
      <button
        className="tool filter"
        data-filter
        onClick={showFilters}
        title={t("filters")}
        aria-label={t("filters") + (count ? " " + count : "")}
        aria-pressed={count > 0}
      >
        <SlidersHorizontal />
        <span>{t("filters")}</span>
        {count > 0 && <b>{count}</b>}
      </button>
      <Popup
        btn="tool sort"
        marker="sort"
        label={t(sort) + " · " + t("sort")}
        trigger={
          <>
            <ArrowDownWideNarrow />
            <span>{t(sort)}</span>
            <ChevronDown className="chev" />
          </>
        }
      >
        <h3>{t("sort")}</h3>
        {sorts
          .filter((s) => !history || s !== "soonest")
          .map((s) => (
            <button key={s} aria-pressed={sort === s} data-sort={s} onClick={() => setSort(s)}>
              {t(s)}
              {sort === s && <Check className="end" />}
            </button>
          ))}
      </Popup>
      <div className="view-toggle">
        {(["grid", "list"] as const).map((v) => (
          <IconButton key={v} label={t(v)} data-view={v} aria-pressed={v === view} onClick={() => setView(v)}>
            {v === "grid" ? <LayoutGrid /> : <List />}
          </IconButton>
        ))}
      </div>
    </div>
  );
}
export function Chips({ filters, set }: { filters: Filters; set: (filters: Filters) => void }) {
  const t = useT();
  return (
    <div className="chips">
      {(Object.keys(clearFilters) as Array<keyof Filters>)
        .filter((k) => filters[k] !== "any")
        .map((k) => (
          <button key={k} onClick={() => set({ ...filters, [k]: "any" })}>
            {t(filters[k])}
            <X />
          </button>
        ))}
      <button data-reset-filters onClick={() => set(clearFilters)}>
        {t("resetFilters")}
      </button>
    </div>
  );
}
export function Empty({
  section,
  filtered,
  clear,
}: {
  section: Section;
  filtered: boolean;
  clear: () => void;
}) {
  const t = useT();
  const Icon = filtered ? SearchX : navIcons[section];
  const title = filtered
    ? "emptySearch"
    : section === "all"
      ? "noFiles"
      : section === "favorites"
        ? "noStars"
        : section === "transfers"
          ? "noTransfers"
          : "empty";
  return (
    <div className="empty-state">
      <span>
        <Icon />
      </span>
      <h3>{t(title)}</h3>
      {filtered ? (
        <>
          <p>{t("searchHint")}</p>
          <button className="dd-btn" onClick={clear}>
            {t("clearResults")}
          </button>
        </>
      ) : section === "favorites" ? (
        <p>{t("starHint")}</p>
      ) : section === "transfers" ? (
        <p>{t("noJobs")}</p>
      ) : null}
    </div>
  );
}
export function Checkmark({
  selected,
  click,
  label,
  partial = false,
}: {
  selected: boolean;
  click: () => void;
  label: string;
  partial?: boolean;
}) {
  return (
    <button
      type="button"
      className="check-mark"
      aria-label={label}
      role="checkbox"
      aria-checked={partial ? "mixed" : selected}
      onClick={click}
    >
      <span>{selected ? <Check /> : partial ? "–" : null}</span>
    </button>
  );
}
function FileOptions({
  item,
  available,
  canCopy,
  act,
}: {
  item: Item;
  available: boolean;
  canCopy: boolean;
  act: Actions;
}) {
  const t = useT(),
    focus = (op: Op) => () => act(op, [item]);
  return (
    <Popup
      btn="icon dots"
      marker="item"
      label={t("actions") + " · " + nameOf(item, t)}
      trigger={<MoreHorizontal />}
    >
      <button data-op="detail" onClick={focus("detail")}>
        <Info />
        {t("details")}
      </button>
      {canCopy && (
        <>
          <button data-op="copy" onClick={focus("copy")}>
            <Link2 />
            {t("copy")}
          </button>
          <button data-op="qr" onClick={focus("qr")}>
            <QrCode />
            {t("qr")}
          </button>
        </>
      )}
      {available && !item.locked && (
        <button data-op="download" onClick={focus("download")}>
          <Download />
          {t(item.encrypted ? "open" : "download")}
        </button>
      )}
      {available && (
        <>
          {item.locked ? (
            <button data-op="recover" onClick={focus("recover")}>
              <KeyRound />
              {t("recover")}
            </button>
          ) : (
            <button data-op="policy" onClick={focus("policy")}>
              <SlidersHorizontal />
              {t("policy")}
            </button>
          )}
          <button data-op="star" onClick={focus("star")}>
            <Star />
            {t(item.favorite ? "removeStar" : "addStar")}
          </button>
          <button data-op="select" onClick={focus("select")}>
            <CheckSquare />
            {t("select")}
          </button>
          <hr />
          <button className="danger" data-op="delete" onClick={focus("delete")}>
            <Trash2 />
            {t("delete")}
          </button>
        </>
      )}
    </Popup>
  );
}
function Expiry({ item, now }: { item: Item; now: number }) {
  const t = useT(),
    lang = useLang();
  const st = status(item, now);
  const icon = st === "noKey" ? <KeyRound /> : st === "last" ? <CircleAlert /> : <Clock3 />;
  return (
    <span
      className={"expiry tag-" + st}
      title={live(item, now) ? t("expiresIn") + " " + timeLeft(item.end - now, lang) : t(st)}
    >
      {icon}
      {st === "active" || st === "soon" ? (
        timeLeft(item.end - now, lang)
      ) : st === "last" || st === "noKey" ? (
        <>
          <span className="wide-label">{t(st)}</span>
          <span className="small-label">{t(st === "last" ? "lastShort" : "lockedShort")}</span>
        </>
      ) : (
        t(st)
      )}
    </span>
  );
}
type RowProps = {
  item: Item;
  now: number;
  act: Actions;
  selected: boolean;
  selecting: boolean;
  received: boolean;
};
export const Row = memo(function Row({ item, now, act, selected, selecting, received }: RowProps) {
  const t = useT(),
    lang = useLang();
  const ok = live(item, now),
    canCopy = shareable(item, now);
  const name = nameOf(item, t),
    action = (key: Op) => () => act(key, [item]);
  const selectingHere = selecting && ok;
  const press = action(selectingHere ? "select" : "detail");
  const tag = status(item, now);
  const filetype = item.locked ? "" : item.name.split(".").pop()?.toUpperCase().slice(0, 6);
  const receivedBy =
    item.origin === "received"
      ? item.source
        ? t("receivedFrom", { name: item.source })
        : t("received")
      : item.origin === "sent"
        ? t("sentOne")
        : t("legacy");
  return (
    <article
      className={"entry" + (selected ? " picked" : "")}
      data-id={item.id}
      data-file-id={item.id}
      data-status={tag}
      aria-label={name}
    >
      {ok && <Checkmark selected={selected} label={t("select") + " " + name} click={action("select")} />}
      <button type="button" className="entry-open" onClick={press} title={name}>
        <span className="visually-hidden">{t(selectingHere ? "select" : "details")} · </span>
        <span className="figure">
          <Thumbnail item={item} closed={!ok} />
          {ok && !item.locked && <span className="format">{filetype}</span>}
        </span>
        <span className="entry-label">
          <span className="filename">
            <b>{name}</b>
            {item.encrypted && <LockKeyhole className="dd-file-lock" aria-label={t("encrypted")} />}
          </span>
          <span className="origin-line" title={receivedBy}>
            {item.origin === "received" ? <ArrowDownLeft /> : item.origin && <ArrowUpRight />}
            {receivedBy}
          </span>
          <span className="card-meta">
            <span>{bytes(item.size, lang)}</span>
            <i />
            <Expiry item={item} now={now} />
          </span>
          {received && item.source && <span className="mobile-source">{receivedBy}</span>}
        </span>
        <span className="table-size">{bytes(item.size, lang)}</span>
        <span className="table-downloads">
          <Download />
          {item.count}
          {!!item.limit && <span> / {item.limit}</span>}
        </span>
        <span className="table-status">
          <Expiry item={item} now={now} />
        </span>
      </button>
      {ok && !selecting && (
        <IconButton
          label={t(item.favorite ? "removeStar" : "addStar") + " · " + name}
          className="star"
          aria-pressed={item.favorite}
          onClick={action("star")}
        >
          <Star fill={item.favorite ? "currentColor" : "none"} />
        </IconButton>
      )}
      {!selecting && (
        <div className="entry-actions">
          {canCopy && (
            <IconButton label={t("copy") + " · " + name} className="direct" onClick={action("copy")}>
              <Link2 />
            </IconButton>
          )}
          <FileOptions act={act} item={item} available={ok} canCopy={canCopy} />
        </div>
      )}
      {received && item.source && <span className="credit">{item.source}</span>}
    </article>
  );
});
export function TableHead({
  selectAll,
  selected,
  partial,
  sort,
  setSort,
  closed,
}: {
  selectAll: () => void;
  selected: boolean;
  partial: boolean;
  sort: Sort;
  setSort: (s: Sort) => void;
  closed: boolean;
}) {
  const t = useT();
  const head = (label: Key, s: Sort) => (
    <button
      disabled={closed && s === "soonest"}
      type="button"
      onClick={() => setSort(sort === s ? "recent" : s)}
      data-active={s === sort}
    >
      {t(label)}
      {s === sort && <ChevronDown />}
    </button>
  );
  return (
    <div className="table-head">
      {!closed && (
        <Checkmark selected={selected} partial={partial} click={selectAll} label={t("selectAll")} />
      )}
      <div className="head-inner">
        {head("name", "name")}
        {head("size", "largest")}
        {head("downloads", "most")}
        {head("status", "soonest")}
      </div>
    </div>
  );
}
export function Bulk({
  files,
  all,
  selectAll,
  clear,
  act,
  now,
  busy,
}: {
  files: Item[];
  all: boolean;
  selectAll: () => void;
  clear: () => void;
  act: Actions;
  now: number;
  busy: boolean;
}) {
  const t = useT(),
    lang = useLang();
  const canCopy = files.length > 0 && files.every((x) => shareable(x, now));
  const canZip = files.length > 0 && files.every((x) => !x.encrypted) && files.length <= 100;
  const favorite = files.every((x) => x.favorite);
  const action = (op: Op, key: Key, icon: ReactNode, disabled = false, hint?: Key) => (
    <IconButton
      label={t(disabled && hint ? hint : key)}
      className={op === "delete" ? "danger" : ""}
      data-bulk={op}
      disabled={!files.length || disabled || busy}
      onClick={() => act(op, files)}
    >
      {icon}
      <span>{t(key)}</span>
    </IconButton>
  );
  return (
    <div role="group" aria-label={t("selection")} className="bulk">
      <div>
        <Checkmark selected={all} partial={!all && !!files.length} click={selectAll} label={t("selectAll")} />
        <strong>
          {files.length
            ? t("selectionSize", {
                n: files.length,
                size: bytes(
                  files.reduce((n, x) => n + x.size, 0),
                  lang,
                ),
              })
            : t("selectAll")}
        </strong>
      </div>
      <div className="bulk-ops">
        {files.length >= 2 &&
          action("bundle", "oneLink", <Layers />, !canCopy || files.length > 32, "groupHint")}
        {action("copy", "copyMany", <Link2 />, !canCopy, "copiesHint")}
        {action("zip", "downloadZip", <FileArchive />, !canZip, "zipHint")}
        {action("star", favorite ? "removeStar" : "addStar", <Star />)}
        {action("delete", "delete", <Trash2 />)}
      </div>
      <IconButton label={t("deselect")} data-end-selection onClick={clear}>
        <X />
      </IconButton>
    </div>
  );
}
