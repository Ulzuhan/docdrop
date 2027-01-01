import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { binarySize, capacityParts, bySection, clearFilters, fileURL, fromInfo, shareable, visible, type StoredFile } from "./data";
import { bundleKeys, bundleURL, keyFromURL } from "./links";
import { translate, terms } from "./copy";

vi.mock("@/navigation/locale", () => ({ useLang: () => "es" }));
const fixture = (id: string, changes: Partial<StoredFile> = {}): StoredFile => ({
  id,
  originalName: "Málaga.txt",
  size: 1024,
  mimeType: "text/plain",
  uploadedAt: 1,
  expiresAt: 100,
  downloadCount: 0,
  maxDownloads: 0,
  ...changes,
});
const value = "a".repeat(43);
const l = "1".repeat(18),
  m = "2".repeat(18),
  r = "3".repeat(18);
const origin = "https://drop.example.invalid";
beforeEach(() => vi.stubGlobal("location", { origin }));
afterEach(() => {
  vi.unstubAllGlobals();
});

it("preserves all placeholders in the four versions of every library string", () => {
  const fields = (s: string) => s.match(/{\w+}/g)?.sort() ?? [];
  for (const [key, translations] of Object.entries(terms)) {
    expect(translations).toHaveLength(4);
    for (const translation of translations) {
      expect(translation.trim(), key).not.toBe("");
      expect(fields(translation), key).toEqual(fields(translations[1]));
    }
  }
});
it("keeps legacy files accessible without inventing an invitation or a sender", () => {
  const old = fromInfo(fixture(l, { uploadedBy: "Ambiguous label" }));
  const via = fromInfo(fixture(m, { origin: "received", requestId: "abc", favorite: true }));
  const mine = fromInfo(fixture(r, { origin: "sent", uploadedBy: "Ambiguous label" }));
  const all = [mine, via, old];
  expect(bySection(all, "sent", 2)).toEqual([mine]);
  expect(bySection(all, "received", 2)).toEqual([via]);
  expect(bySection(all, "favorites", 2)).toEqual([via]);
  expect(bySection(all, "all", 2)).toEqual(all);
  expect(visible(all, clearFilters, "malaga", "name", 2, translate("es"), "es")).toHaveLength(3);
  expect(bySection(all, "history", 101)).toHaveLength(3);
});
it("never shares an expired, exhausted or locked item", () => {
  const locked = fromInfo(fixture(l, { encrypted: true }));
  const expired = fromInfo(fixture(m, { burnedReason: "expired" }));
  const spent = fromInfo(fixture(r, { downloadCount: 2, maxDownloads: 2 }));
  for (const item of [locked, expired, spent]) expect(shareable(item, 2)).toBe(false);
  expect(fileURL(locked)).toBe("");
});
it("keeps bundle keys client-side and aligned when an item is unavailable", () => {
  const key = "c".repeat(64);
  const bundle = { key, createdAt: 1, expiresAt: 40, ids: [l, m, r] };
  const first = fromInfo(fixture(l, { encrypted: true }), { k: value, name: "private.pdf" });
  const last = fromInfo(fixture(r, { encrypted: true }), { k: "b".repeat(43), name: "file.mp3" });
  const table = new Map([
    [l, first],
    [r, last],
  ]);
  const url = new URL(bundleURL(bundle, table, 20));
  expect(url.pathname).toBe("/s/" + key);
  expect(url.search).toBe("");
  expect(bundleKeys(url.hash, 3)).toEqual([first.fragment, "", last.fragment]);
  expect(bundleKeys(url.hash, 2)).toEqual([]);
  expect(bundleURL(bundle, table, 50)).toBe("");
  table.set(m, fromInfo(fixture(m, { encrypted: true })));
  expect(bundleURL(bundle, table, 20)).toBe("");
});
it("matches full recovery links to one origin and file only", () => {
  const url = origin + "/d/" + l + "?lang=fr#" + value;
  expect(keyFromURL(url, l)).toBe(value);
  expect(keyFromURL(url, m)).toBeNull();
  expect(keyFromURL(url.replace("drop.", "other."), l)).toBeNull();
  expect(keyFromURL(url.split("#")[0], l)).toBeNull();
  expect(keyFromURL(url + "x", l)).toBeNull();
});

it("counts partial files once, adds direct writes and respects physical space", () => {
  const storage = { totalBytes: 20, maxFileBytes: 10, usedBytes: 9, partialBytes: 4, reservedBytes: 3 };
  expect(capacityParts(storage, 2)).toEqual({ occupied: 12, reserved: 7, other: 3, available: 8, unavailable: 0 });
  expect(capacityParts({ ...storage, availableBytes: 1 }, 2).unavailable).toBe(7);
  expect(capacityParts({ ...storage, usedBytes: 21 }).available).toBe(0);
  expect(capacityParts({ ...storage, availableBytes: 50 }).available).toBe(8);
  expect(binarySize(10 * 1024 ** 3, "es")).toBe("10 GiB");
  expect(binarySize(20 * 1024 ** 3, "fr")).toBe("20 Gio");
});
