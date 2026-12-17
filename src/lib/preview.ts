import type { RecipientFile } from "./recipient";
import { filenameParts } from "./recipient";

export type PreviewKind = "photo" | "audio" | "video" | "pdf" | "text" | "zip" | "limited" | "none";
export type PreviewFacts = { dimensions?: string; duration?: string; pages?: number };
export type Inventory = { entries: { name: string; size: number }[]; total: number };
export type Excerpt = { text: string; truncated: boolean };
export const PDF_LIMIT = 24 * 1024 * 1024;
const TEXT_LIMIT = 32 * 1024;

export function mediaType(type: string) {
  return type.split(";", 1)[0].trim().toLowerCase();
}

/** Never choose the inline download route by extension. An unsupported
 * inline request would be served as a counted attachment. */
export function previewKind(file: RecipientFile, local: boolean): PreviewKind {
  const type = mediaType(file.mimeType);
  const suffix = filenameParts(file.name).suffix.toLowerCase();
  const generic = !type || type === "application/octet-stream";
  if (/^image\/(jpeg|png|gif|webp|avif|bmp|apng|pjpeg|x-icon)$/.test(type) && file.size <= 48 * 1024 * 1024)
    return "photo";
  if (/^video\/(mp4|webm|ogg|quicktime|mpeg|x-m4v|x-matroska)$/.test(type)) return "video";
  if (/^audio\/(mpeg|mp3|wav|x-wav|ogg|opus|flac|x-flac|aac|mp4|webm|x-m4a|aiff)$/.test(type)) return "audio";
  if ((type === "application/pdf" || (local && generic && suffix === ".pdf")) && file.size <= PDF_LIMIT)
    return "pdf";
  if (type === "application/zip" || type === "application/x-zip-compressed" || (generic && suffix === ".zip"))
    return "zip";
  if (type === "text/plain" || (generic && suffix === ".txt")) {
    return !local && file.info.maxDownloads > 0 ? "limited" : "text";
  }
  return "none";
}

export function readableType(file: RecipientFile) {
  const suffix = filenameParts(file.name).suffix.slice(1).toUpperCase();
  const type = mediaType(file.mimeType);
  const known: Record<string, string> = {
    "image/jpeg": "JPEG",
    "application/pdf": "PDF",
    "application/zip": "ZIP",
    "application/x-zip-compressed": "ZIP",
    "text/plain": "TXT",
    "audio/mpeg": "MP3",
    "audio/mp4": "M4A",
    "video/quicktime": "MOV",
  };
  return Object.hasOwn(known, type)
    ? known[type]
    : suffix || (/^[a-z]+\/[a-z0-9]{1,8}$/.test(type) ? type.split("/")[1].toUpperCase() : "");
}

export async function readExcerpt(blob: Blob): Promise<Excerpt> {
  const truncated = blob.size > TEXT_LIMIT;
  const data = await blob.slice(0, TEXT_LIMIT).arrayBuffer();
  const text = new TextDecoder("utf-8", { fatal: true }).decode(data, { stream: truncated });
  if (text.includes("\0")) throw new Error("Binary data");
  return { text, truncated };
}

/** An encrypted ZIP can only be inspected here after authentication. Read
 * just the classic central directory, never file bodies, paths or ZIP64
 * offsets. Unsupported or inconsistent archives keep their save action. */
export async function readInventory(blob: Blob): Promise<Inventory> {
  const start = Math.max(0, blob.size - 512 * 1024);
  const data = new DataView(await blob.slice(start).arrayBuffer());
  const u16 = (i: number) => data.getUint16(i, true);
  const u32 = (i: number) => data.getUint32(i, true);
  const invalid = new Error("Unsupported archive");
  let end = data.byteLength - 22;
  while (
    end >= Math.max(0, data.byteLength - 65557) &&
    !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === data.byteLength)
  )
    end--;
  if (end < 0 || u32(end) !== 0x06054b50 || u32(end + 4) !== 0 || u16(end + 8) !== u16(end + 10))
    throw invalid;
  const count = u16(end + 10);
  let cursor = u32(end + 16) - start;
  if (count > 4096 || cursor < 0 || cursor + u32(end + 12) !== end) throw invalid;
  const list: Inventory = { entries: [], total: 0 };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50) throw invalid;
    const size = u32(cursor + 24);
    const length = u16(cursor + 28);
    if (!length || length > 1024 || size === 0xffffffff || cursor + 46 + length > end) throw invalid;
    const name = decoder.decode(new Uint8Array(data.buffer, cursor + 46, length));
    if (!name.endsWith("/")) {
      if (list.total < 100) list.entries.push({ name, size });
      list.total++;
    }
    cursor += 46 + length + u16(cursor + 30) + u16(cursor + 32);
  }
  if (cursor !== end) throw invalid;
  return list;
}
