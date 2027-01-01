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
  binarySize,
  capacityParts,
  type Capacity,
  usage,
  bySection,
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
  const personal = breakdown.reduce((total, b) => total + b.amount, 0);
  const { other, reserved, unavailable } = capacityParts(storage, personal);
  return (
    <div className="buckets" aria-hidden="true">
      {[
        { kind: "mine", amount: personal },
        { kind: "shared", amount: other },
        { kind: "pending", amount: reserved },
        { kind: "unavailable", amount: unavailable },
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
  const { totalBytes: CAP } = m.storage;
  const { occupied, available } = capacityParts(m.storage);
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
        <span>{t("used", { size: binarySize(occupied, lang), max: binarySize(CAP, lang) })}</span>
        {available < CAP * 0.05 && CAP > 0 && (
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
  hasTransfers,
  now,
  choose,
  selected,
  showQueue,
  storage,
}: {
  storage: Capacity;
  showQueue: () => void;
  items: Item[];
  hasTransfers: boolean;
  now: number;
  choose: (kind: (typeof types)[number]) => void;
  selected: string;
}) {
  const lang = useLang(),
    t = useT(),
    { totalBytes: CAP } = storage;
  const personal = usage(items, now);
  const { occupied, reserved, other, available, unavailable } = capacityParts(storage, personal);
  const breakdown = categories(items, now);
  return (
    <section className="space-inspect">
      <div className="space-total">
        <span>
          <strong>{binarySize(occupied, lang)}</strong> / {binarySize(CAP, lang)}
        </span>
        <span className={available < 0.05 * CAP ? "warn" : ""}>
          {t("free", { size: binarySize(available, lang) })}
        </span>
      </div>
      <Buckets breakdown={breakdown} storage={storage} />
      <dl className="space-metrics">
        <div data-kind="mine"><dt>{t("mine")}</dt><dd>{binarySize(personal, lang)}</dd></div>
        <div data-kind="shared"><dt>{t("othersStored")}</dt><dd>{binarySize(other, lang)}</dd></div>
        <div data-kind="pending"><dt>{t("reservations")}</dt><dd>{binarySize(reserved, lang)}</dd></div>
        {storage.diskLimited && <div data-kind="unavailable">
          <dt>{t("limitedSpace")}</dt><dd>{binarySize(unavailable, lang)}</dd>
        </div>}
      </dl>
      <div className="space-advice">
        <p className="dd-hint">{t("spaceHint")}</p>
        {hasTransfers && <button type="button" className="dd-btn" onClick={showQueue}>
          <ArrowLeftRight />{t("showQueue")}<ChevronRight />
        </button>}
      </div>
      {storage.diskLimited && <p className="dd-hint warn disk-warning" role="status">
        <TriangleAlert />{t("diskWarning")}
      </p>}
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
              <b>{binarySize(amount, lang)}</b>
            </button>
          );
        })}
      </div>
    </section>
  );
}
