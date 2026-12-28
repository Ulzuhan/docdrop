import { afterEach, expect, it, vi } from "vitest";
import { uploadFileInChunks } from "./chunked-upload";
import { fuenteCifrada, uploadSize } from "./e2ee-client";
import { TROZO_CLARO } from "./e2ee";
import { readMarker } from "./resume";

const id = "abcdef0123456789";
const file = new File(["test"], "t.txt", { type: "text/plain" });
const marker = "local";
const opts = { marker, ttlHours: 24 };
const checkpoint = { id, confirmed: 4, created: Date.now() };
afterEach(() => { vi.unstubAllGlobals(); });

it.each([0, 1, TROZO_CLARO, TROZO_CLARO + 1])("uses the exact size of the encrypted upload for %i bytes", async size => {
  const f = new File([new Uint8Array(size)], '旅行 "Málaga" 📆.txt', { type: size ? "text/plain" : "" });
  expect(uploadSize(f, true)).toBe((await fuenteCifrada(f)).size);
  expect(uploadSize(f, false)).toBe(size);
});

it("keeps an acknowledged upload when pause arrives during init, without starting any PUT", async () => {
  const local = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => local.get(k), setItem: (k: string, v: string) => local.set(k, v) });
  const expires = Date.now() + 80000000;
  const fetch = vi.fn(async () => Response.json({
    uploadId: id, chunkSize: 1048576, totalParts: 1, sessionExpiresAt: expires,
  }));
  vi.stubGlobal("fetch", fetch);
  const onSession = vi.fn();
  const upload = uploadFileInChunks(file, { ...opts, onSession });
  upload.abort();
  await expect(upload.promise).rejects.toThrow("ABORTED");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(onSession).toHaveBeenCalledOnce();
  expect(readMarker(marker)).toEqual({ id, confirmed: 0, created: expires - 86400000 });
});

it("recovers a lost publication receipt without re-uploading or spending a download", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ id, size: file.size, expiresAt: Date.now() + 50000 }));
  vi.stubGlobal("fetch", fetch);
  const upload = uploadFileInChunks(file, { ...opts, checkpoint });
  await expect(upload.promise).resolves.toMatchObject({ id, downloadUrl: "/d/" + id });
  expect(fetch.mock.calls.map(args => args[0])).toEqual(["/api/upload/" + id, "/api/info/" + id]);
});

it("stops on a different file, even with an identical name, byte length and modification date", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ uploadId: id, size: file.size, encrypted: false,
      chunkSize: 2, totalParts: 2, received: [1] }))
    .mockResolvedValueOnce(Response.json({ sha256: "0".repeat(64) }));
  vi.stubGlobal("fetch", fetch);
  const onVerify = vi.fn();
  const upload = uploadFileInChunks(file, { ...opts, checkpoint, onVerify });
  await expect(upload.promise).rejects.toThrow("FILE_MISMATCH");
  expect(onVerify).toHaveBeenCalledWith(true);
  expect(fetch.mock.calls.map(args => args[0])).toEqual(["/api/upload/" + id, "/api/upload/" + id + "?verify=1"]);
});
