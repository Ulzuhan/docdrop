import {
  Files,
  Send,
  Inbox,
  Star,
  ArrowLeftRight,
  Timer,
  History,
  HardDrive,
  ChevronRight,
  MoreHorizontal,
  Play,
  Pause,
  RotateCw,
  ArrowUpRight,
  Link2,
  TriangleAlert,
} from "lucide-react";
import { useLang } from "@/navigation/locale";
import { useT } from "./copy";
import {
  type Section,
  type Item,
  type Job,
  type Model,
  sections,
  types,
  reserved,
  type Capacity,
  usage,
  bySection,
  bytes,
} from "./data";
import { icons, Thumbnail } from "./Art";
import { IconButton } from "./Control";

export const navIcons = {
  all: Files,
  sent: Send,
  received: Inbox,
  favorites: Star,
  transfers: ArrowLeftRight,
  soon: Timer,
  history: History,
  storage: HardDrive,
} as const;
export type Stats = Record<Section, number>;
export function counts(items: Item[], queued: number, now: number): Stats {
  return Object.fromEntries(
    sections.map((s) => [s, s === "transfers" ? queued : bySection(items, s, now).length]),
  ) as Stats;
}
function categories(items: Item[], now: number) {
  const amounts = new Map<(typeof types)[number], number>();
  for (const x of bySection(items, "storage", now)) {
    const kind = x.locked ? "other" : x.kind;
    amounts.set(kind, (amounts.get(kind) || 0) + x.size);
  }
  return Array.from(amounts, ([kind, amount]) => ({ kind, amount })).sort((a, b) => b.amount - a.amount);
}
function Buckets({ breakdown, storage }: { breakdown: ReturnType<typeof categories>; storage: Capacity }) {
  return (
    <div className="buckets" aria-hidden="true">
      {[
        ...breakdown,
        {
          kind: "pending",
          amount: Math.max(0, storage.usedBytes - breakdown.reduce((total, b) => total + b.amount, 0)),
        },
      ].map(({ kind, amount }) =>
        amount > 0 ? (
          <i
            key={kind}
            data-kind={kind}
            style={{ width: (amount / Math.max(1, storage.totalBytes)) * 100 + "%" }}
          />
        ) : null,
      )}
    </div>
  );
}
export function NavButton({
  section: s,
  active,
  select,
  total,
}: {
  section: Section;
  active: Section;
  select: (s: Section) => void;
  total: Stats;
}) {
  const t = useT(),
    Icon = navIcons[s];
  return (
    <button
      className="nav-item"
      type="button"
      data-nav={s}
      onClick={() => select(s)}
      aria-current={active === s ? "page" : undefined}
    >
      <Icon />
      <span>{t(s)}</span>
      {s !== "storage" && (
        <small className={s === "transfers" && total[s] > 0 ? "counter" : ""}>{total[s]}</small>
      )}
    </button>
  );
}
type Nav = { section: Section; select: (s: Section) => void; total: Stats; groups: () => void };
export function Side({
  section,
  select,
  total,
  model: m,
  now,
  changeJob,
  groups,
}: { model: Model; now: number; changeJob: (j: Job) => void } & Nav) {
  const t = useT(),
    lang = useLang();
  const nav = (s: Section) => (
    <NavButton key={s} section={s} active={section} total={total} select={select} />
  );
  const { usedBytes: occupied, totalBytes: CAP } = m.storage;
  const job = m.jobs.find((j) => j.state === "running") || m.jobs[0];
  return (
    <aside className="side">
      <nav aria-label={t("library")}>
        <h3>{t("library")}</h3>
        {sections.slice(0, 4).map(nav)}
        <h3>{t("activity")}</h3>
        {sections.slice(4, 7).map(nav)}
      </nav>
      <div className="side-spacer" />
      {job && section !== "transfers" && (
        <div className="mini-transfer">
          <button className="open-transfer" title={t("showQueue")} onClick={() => select("transfers")}>
            <span className="visually-hidden">{t("showQueue")} · </span>
            <span className="mini-thumb">
              <Thumbnail item={job.item} tiny />
            </span>
            <span title={t(job.state)} className="mini-name">
              <b>{job.item.name}</b>
              <small>
                {Math.round(job.progress * 100)}% · {t(job.state === "running" ? "miniRunning" : job.state)}
              </small>
            </span>
          </button>
          {job.state !== "waiting" && !job.transfer.finishing && (
            <IconButton
              label={t(job.state === "running" ? "pause" : job.state === "interrupted" ? "retry" : "resume")}
              onClick={() => changeJob(job)}
            >
              {job.state === "running" ? <Pause /> : job.state === "interrupted" ? <RotateCw /> : <Play />}
            </IconButton>
          )}
          <span className="meter">
            <i style={{ width: job.progress * 100 + "%" }} />
          </span>
        </div>
      )}
      <button
        type="button"
        data-nav="storage"
        className="capacity"
        onClick={() => select("storage")}
        aria-current={section === "storage" ? "page" : undefined}
      >
        <strong>
          <HardDrive />
          {t("serverStorage")}
          <ChevronRight />
        </strong>
        <Buckets breakdown={categories(m.items, now)} storage={m.storage} />
        <span>{t("used", { size: bytes(occupied, lang), max: bytes(CAP, lang) })}</span>
        {occupied > CAP * 0.95 && CAP > 0 && (
          <em>
            <TriangleAlert />
            {t("nearFull")}
          </em>
        )}
      </button>
      <button type="button" className="groups-switch" onClick={groups}>
        <Link2 />
        {t("links")}
        <ArrowUpRight />
      </button>
    </aside>
  );
}
export function MobileNav({ section, select, total, more }: { more: () => void } & Omit<Nav, "groups">) {
  const t = useT();
  const mobile = ["all", "sent", "received", "transfers"] as const;
  return (
    <nav className="mobilebar" aria-label={t("library")}>
      {mobile.map((s) => {
        const Icon = navIcons[s];
        return (
          <button
            key={s}
            data-nav={s}
            aria-current={s === section ? "page" : undefined}
            onClick={() => select(s)}
          >
            <span>
              <Icon />
              {s === "transfers" && total.transfers > 0 && <i>{total.transfers}</i>}
            </span>
            {t(s === "all" ? "files" : s === "transfers" ? "transfersShort" : s)}
          </button>
        );
      })}
      <button
        data-more
        aria-label={t("more")}
        aria-current={!(mobile as readonly string[]).includes(section) ? "page" : undefined}
        onClick={more}
      >
        <MoreHorizontal />
        {t("more")}
      </button>
    </nav>
  );
}
export function SpaceOverview({
  items,
  jobs,
  now,
  choose,
  selected,
  showQueue,
  storage,
}: {
  storage: Capacity;
  showQueue: () => void;
  items: Item[];
  jobs: Job[];
  now: number;
  choose: (kind: (typeof types)[number]) => void;
  selected: string;
}) {
  const lang = useLang(),
    t = useT(),
    { usedBytes: space, totalBytes: CAP } = storage;
  const breakdown = categories(items, now);
  return (
    <section className="space-inspect">
      <div className="space-total">
        <span>
          <strong>{bytes(space, lang)}</strong> / {bytes(CAP, lang)}
        </span>
        <span className={space > 0.95 * CAP ? "warn" : ""}>
          {t("free", { size: bytes(Math.max(CAP - space, 0), lang) })}
        </span>
      </div>
      <Buckets breakdown={breakdown} storage={storage} />
      <p className="dd-hint">{t("personal", { size: bytes(usage(items, now), lang) })}</p>
      <div className="space-colors">
        {breakdown.map(({ kind, amount }) => {
          const Icon = icons[kind];
          return (
            <button
              type="button"
              key={kind}
              data-kind={kind}
              aria-pressed={selected === kind}
              onClick={() => choose(kind)}
            >
              <Icon />
              {t(kind)}
              <b>{bytes(amount, lang)}</b>
            </button>
          );
        })}
        {!!jobs.length && (
          <button type="button" data-kind="pending" onClick={showQueue} title={t("showQueue")}>
            <ArrowLeftRight />
            {t("transfers")}
            <b>{bytes(reserved(jobs), lang)}</b>
            <ChevronRight />
          </button>
        )}
      </div>
    </section>
  );
}
