import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicFileInfo } from "./api";
import { cifrarFichero, claveAFragmento, leerPrefijo, nuevaClave } from "./e2ee";
import { DownloadControl } from "./download-stream";
import { PDF_LIMIT, previewKind, readExcerpt, readInventory } from "./preview";
import { filenameParts, mediaTime, receive, unlock, type RecipientFile } from "./recipient";

function plain(mimeType: string, name: string, maxDownloads = 0): RecipientFile {
  const info: PublicFileInfo = {
    id: "1234567890abcdef01",
    originalName: name,
    mimeType,
    size: 256,
    maxDownloads,
    downloadCount: 0,
    uploadedAt: 0,
    expiresAt: 10000,
  };
  return { name, info, mimeType, size: info.size };
}

describe("preview policy", () => {
  it.each([
    ["image/svg+xml", "not-a-photo.png", "none"],
    ["image/svg+xml; charset=UTF-8", "vector.svg", "none"],
    ["text/html", "note.txt", "none"],
    ["application/octet-stream", "unnamed.jpg", "none"],
    ["application/octet-stream", "unnamed.pdf", "none"],
    ["application/octet-stream", "notes.TXT", "text"],
    ["application/octet-stream", "archive.ZIP", "zip"],
    ["application/pdf; version=1.4", "file", "pdf"],
    ["IMAGE/JPEG", "photo.jpg", "photo"],
    ["video/mp4; codecs=h264", "clip.mp4", "video"],
    ["audio/mpeg", "song.mp3", "audio"],
  ])("maps %s %s to a safe path", (type, name, expected) => {
    expect(previewKind(plain(type, name), false)).toBe(expected);
  });

  it("bounds PDF rendering and waits for the local copy for limited text", () => {
    const file = plain("text/plain", "note.txt", 1);
    expect(previewKind(file, false)).toBe("limited");
    expect(previewKind(file, true)).toBe("text");
    expect(previewKind({ ...plain("application/pdf", "file.pdf"), size: PDF_LIMIT + 1 }, false)).toBe("none");
  });

  it("does not split UTF-8 or accept a binary prefix as text", async () => {
    const text = "z".repeat(32 * 1024 - 1);
    await expect(readExcerpt(new Blob([text, "é"]))).resolves.toEqual({ text, truncated: true });
    await expect(readExcerpt(new Blob(["hello\0world"]))).rejects.toThrow();
    await expect(readExcerpt(new Blob([new Uint8Array([255])]))).rejects.toThrow();
  });

  it("reads a ZIP listing from a bounded tail without decompressing", async () => {
    const name = new TextEncoder().encode("sub/é.txt");
    const n = 46 + name.length;
    const offset = 600000;
    const tail = new DataView(new ArrayBuffer(n + 22));
    tail.setUint32(0, 0x02014b50, true);
    tail.setUint32(24, 524288, true);
    tail.setUint16(28, name.length, true);
    new Uint8Array(tail.buffer, 46, name.length).set(name);
    tail.setUint32(n, 0x06054b50, true);
    tail.setUint16(n + 8, 1, true);
    tail.setUint16(n + 10, 1, true);
    tail.setUint32(n + 12, n, true);
    tail.setUint32(n + 16, offset, true);
    const blob = () => new Blob([new Uint8Array(offset), tail.buffer]);
    await expect(readInventory(blob())).resolves.toEqual({
      total: 1,
      entries: [{ name: "sub/é.txt", size: 524288 }],
    });
    tail.setUint16(28, 2000, true);
    await expect(readInventory(blob())).rejects.toThrow();
    await expect(readInventory(new Blob(["truncated"]))).rejects.toThrow();
  });

  it("keeps the extension visible and formats long media", () => {
    expect(filenameParts(".hidden")).toEqual({ stem: ".hidden", suffix: "" });
    expect(filenameParts("cover.\u202epdf.exe")).toEqual({ stem: "cover.pdf", suffix: ".exe" });
    expect(mediaTime(3970.1)).toBe("1:06:10");
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("opening an encrypted link", () => {
  it("checks the key and size before a counted GET and keeps private fields off the wire", async () => {
    const key = nuevaClave();
    const fragment = "#" + claveAFragmento(key);
    const bytes = new TextEncoder().encode("local");
    const privateHeader = { name: "café.txt", mimeType: "text/plain", size: bytes.byteLength };
    const encrypted = await cifrarFichero(key, privateHeader, bytes);
    const prefix = leerPrefijo(encrypted)!;
    const info = {
      ...plain("application/octet-stream", "encrypted", 1).info,
      size: encrypted.length,
      encrypted: true,
      header: btoa(String.fromCharCode(...encrypted.slice(0, prefix.datosDesde))),
    };
    const send = vi.fn(async () => new Response(encrypted.slice()));
    vi.stubGlobal("fetch", send);
    expect(await unlock(info, "")).toBe("incomplete");
    expect(await unlock(info, "#short")).toBe("invalid");
    expect(await unlock(info, "#" + claveAFragmento(nuevaClave()))).toBe("invalid");
    expect(await unlock({ ...info, header: undefined }, fragment)).toBe("damaged");
    expect(await unlock({ ...info, size: 1 }, fragment)).toBe("damaged");
    const result = await unlock(info, fragment);
    expect(send).not.toHaveBeenCalled();
    expect(result).toMatchObject(privateHeader);
    if (typeof result === "string") throw new Error("Expected an unlocked file");
    const saved = await receive(result, new DownloadControl(vi.fn()), vi.fn());
    expect(await saved.blob?.text()).toBe("local");
    expect(saved.blob?.type).toBe("application/octet-stream");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "/api/download/" + info.id,
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(JSON.stringify(send.mock.calls)).not.toContain(fragment.slice(1));
    expect(JSON.stringify(send.mock.calls)).not.toContain(privateHeader.name);
  });
});
