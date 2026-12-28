import type { Locale } from "@/navigation/locale";
import type { Key, T } from "./copy";
import { fileKind } from "@/lib/file-kind";
import type { FileInfo, StorageInfo } from "@/lib/api";
import { entradaLlavero, type EntradaLlavero } from "@/lib/e2ee-client";
import { claveDesdeFragmento } from "@/lib/e2ee";
import type { PendingUpload } from "@/lib/resume";
import type { QueueItem } from "@/lib/upload-queue";
import type { RecipientFile } from "@/lib/recipient";

export const sections = [
  "all",
  "sent",
  "received",
  "favorites",
  "transfers",
  "soon",
  "history",
  "storage",
] as const;
export type Section = (typeof sections)[number];
export const types = ["image", "document", "video", "audio", "archive", "other"] as const;
export type Kind = (typeof types)[number];
export const sorts = ["recent", "oldest", "largest", "soonest", "most", "name"] as const;
export type Sort = (typeof sorts)[number];
export type Params = { ttl: number; limit: number; encrypted: boolean };
export const defaults: Params = { ttl: 24, limit: 0, encrypted: true };
export const GB = 1e9,
  MB = 1e6,
  H = 3600000;

export type StoredFile = FileInfo & {
  origin?: "sent" | "received";
  requestId?: string;
  favorite?: boolean;
  burnedAt?: number;
  burnedReason?: "expired" | "exhausted";
};
export type Capacity = StorageInfo & {
  maxFileBytes: number;
  reservedBytes: number;
  partialBytes?: number;
  availableBytes?: number;
  diskLimited?: boolean;
};
export type Snapshot = { files: StoredFile[]; history: StoredFile[]; storage: Capacity; pendingUploads?: PendingUpload[] };
export type Item = {
  info?: StoredFile;
  fragment?: string;
  origin?: StoredFile["origin"];
  requestId?: string;
  inactive?: StoredFile["burnedReason"];
  id: string;
  name: string;
  size: number;
  kind: Kind;
  source?: string;
  encrypted: boolean;
  locked?: boolean;
  favorite: boolean;
  count: number;
  limit: number;
  added: number;
  end: number;
};
export type Job = {
  item: Item;
  state: "running" | "paused" | "interrupted" | "waiting";
  progress: number;
  speed: number;
  transfer: QueueItem;
};
export type Model = { items: Item[]; jobs: Job[]; completed: string[]; latest: string[]; storage: Capacity };
export function family(mime: string, name: string): Kind {
  const v = fileKind(mime, name);
  if (v === "file" || v === "encrypted") return "other";
  return v === "pdf" || v === "document" || v === "sheet" || v === "slides" || v === "code" ? "document" : v;
}
export function fromInfo(f: StoredFile, local?: EntradaLlavero): Item {
  const secret = f.encrypted ? (local ?? entradaLlavero(f.id)) : null;
  const fragment = secret && claveDesdeFragmento(secret.k) ? secret.k : undefined;
  const locked = !!f.encrypted && !fragment;
  const name = secret && fragment ? secret.name : f.originalName;
  return {
    info: f,
    fragment,
    origin: f.origin,
    requestId: f.requestId,
    inactive: f.burnedReason,
    id: f.id,
    name,
    encrypted: !!f.encrypted,
    locked,
    kind: locked ? "other" : family(f.mimeType, name),
    size: f.size,
    source: f.origin === "received" ? f.uploadedBy : undefined,
    favorite: !!f.favorite,
    count: f.downloadCount,
    limit: f.maxDownloads,
    added: f.uploadedAt,
    end: f.expiresAt,
  };
}
export function forPreview(x: Item): RecipientFile | null {
  return x.info && !x.encrypted
    ? { info: x.info, name: x.name, size: x.size, mimeType: x.info.mimeType }
    : null;
}
export function fileURL(x: Item) {
  if (x.locked || (x.encrypted && !x.fragment)) return "";
  return location.origin + "/d/" + x.id + (x.fragment ? "#" + x.fragment : "");
}
export function jobFor(transfer: QueueItem, at: number): Job {
  const { file, total, state, loaded, startedAt, baseline } = transfer;
  const seconds = startedAt ? (at - startedAt) / 1000 : 0;
  return {
    transfer,
    state:
      state === "uploading"
        ? "running"
        : state === "error"
          ? "interrupted"
          : state === "cancelled"
            ? "paused"
            : "waiting",
    progress: total ? Math.min(1, loaded / total) : 0,
    speed: seconds > 0.2 ? Math.max(0, loaded - (baseline || 0)) / seconds : 0,
    item: {
      id: transfer.key,
      name: file.name,
      size: total,
      kind: family(file.type, file.name),
      encrypted: transfer.settings.encrypt,
      favorite: false,
      count: 0,
      limit: transfer.settings.maxDownloads,
      added: 0,
      end: Infinity,
    },
  };
}
export type Filters = {
  kind: Kind | "any";
  expires: "any" | "next6" | "next24" | "after24";
  secure: "any" | "plain" | "encrypted" | "noKey";
  uses: "any" | "noneYet" | "hasDownloads" | "limited" | "last";
};
export const clearFilters: Filters = { kind: "any", expires: "any", secure: "any", uses: "any" };
export const usedUp = (item: Item) =>
  item.inactive === "exhausted" || (!!item.limit && item.count >= item.limit);
export const live = (item: Item, now: number) => !item.inactive && item.end > now && !usedUp(item);
export const soon = (item: Item, now: number) => live(item, now) && item.end - now <= 6 * H;
export const shareable = (item: Item, now: number) => !item.locked && live(item, now);
export const usage = (items: Item[], now: number) =>
  items.reduce((n, x) => n + (live(x, now) ? x.size : 0), 0);
// Chunked reservations are already in usedBytes. Streaming reservations aren't.
export function capacityParts(storage: Capacity, personal = 0) {
  const occupied = storage.usedBytes + storage.reservedBytes;
  const reserved = (storage.partialBytes ?? 0) + storage.reservedBytes;
  const other = Math.max(0, occupied - reserved - personal);
  const remaining = Math.max(0, storage.totalBytes - occupied);
  const available = Math.max(0, Math.min(remaining, storage.availableBytes ?? remaining));
  return { occupied, reserved, other, available, unavailable: remaining - available };
}
export const nameOf = (x: Item, t: T) => (x.locked ? t("lockedName") : x.name);
export function status(x: Item, now: number): Key {
  if (usedUp(x)) return "exhausted";
  if (x.inactive === "expired" || x.end <= now) return "expired";
  if (x.locked) return "noKey";
  if (x.limit - x.count === 1) return "last";
  if (soon(x, now)) return "soon";
  return "active";
}
const formatters = new Map<Locale, Intl.NumberFormat>();
const fmt = (lang: Locale, n: number) => {
  let f = formatters.get(lang);
  if (!f) {
    f = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
    formatters.set(lang, f);
  }
  return f.format(n);
};
export function binarySize(n: number, lang: Locale) {
  const k = n >= 1024 ** 3 ? 3 : n >= 1024 ** 2 ? 2 : n >= 1024 ? 1 : 0;
  return fmt(lang, n / 1024 ** k) + " " + (lang === "fr" ? ["o", "Kio", "Mio", "Gio"] : ["B", "KiB", "MiB", "GiB"])[k];
}
export function bytes(n: number, lang: Locale) {
  const k = n >= GB ? 3 : n >= MB ? 2 : n >= 1000 ? 1 : 0;
  return (
    fmt(lang, n / 1000 ** k) + " " + (lang === "fr" ? ["o", "ko", "Mo", "Go"] : ["B", "kB", "MB", "GB"])[k]
  );
}
export function timeLeft(ms: number, lang: Locale) {
  const mins = Math.max(1, Math.round(ms / 60000)),
    h = Math.floor(mins / 60),
    d = Math.floor(h / 24);
  const unit = lang === "de" ? " Std." : " h";
  if (h === 0) return mins + (lang === "de" ? " Min." : " min");
  if (h >= 24)
    return d + { de: " T.", fr: " j", es: " d", en: " d" }[lang] + (h % 24 ? " " + (h % 24) + unit : "");
  return h + unit + (h < 6 && mins % 60 ? " " + (mins % 60) + (lang === "de" ? " Min." : " min") : "");
}
export function bySection(files: Item[], section: Section, now: number) {
  return files.filter((x) =>
    section === "history"
      ? !live(x, now)
      : live(x, now) &&
        (section === "all" ||
          section === "storage" ||
          (section === "sent" && x.origin === "sent") ||
          (section === "received" && x.origin === "received") ||
          (section === "favorites" && x.favorite) ||
          (section === "soon" && soon(x, now))),
  );
}
function norm(s: string) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}
export function visible(
  input: Item[],
  filters: Filters,
  query: string,
  sort: Sort,
  now: number,
  t: T,
  lang: Locale,
) {
  const q = norm(query),
    { kind, expires, secure, uses } = filters;
  const results = input.filter((x) => {
    if (
      q &&
      !norm(
        [nameOf(x, t), x.source || (x.origin ? t(x.origin) : ""), x.locked ? "" : t(x.kind)].join(" "),
      ).includes(q)
    )
      return false;
    if (kind !== "any" && (x.locked ? "other" : x.kind) !== kind) return false;
    if (
      (expires === "next6" && !soon(x, now)) ||
      (expires === "next24" && x.end - now > 24 * H) ||
      (expires === "after24" && x.end - now <= 24 * H)
    )
      return false;
    if (
      (secure === "encrypted" && !x.encrypted) ||
      (secure === "plain" && x.encrypted) ||
      (secure === "noKey" && !x.locked)
    )
      return false;
    if (
      (uses === "last" && x.limit - x.count !== 1) ||
      (uses === "noneYet" && x.count > 0) ||
      (uses === "hasDownloads" && !x.count) ||
      (uses === "limited" && !x.limit)
    )
      return false;
    return true;
  });
  const collator = new Intl.Collator(lang, { numeric: true, sensitivity: "base" });
  return results.sort((a, b) => {
    switch (sort) {
      case "name":
        return collator.compare(nameOf(a, t), nameOf(b, t));
      case "largest":
        return b.size - a.size;
      case "soonest":
        return a.end - b.end;
      case "most":
        return b.count - a.count;
      case "oldest":
        return a.added - b.added;
      default:
        return b.added - a.added;
    }
  });
}
