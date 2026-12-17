import type { PublicFileInfo } from "./api";
import {
  abrirFlujo,
  claveDesdeFragmento,
  descifrarCabecera,
  leerPrefijo,
  ETIQUETA,
  type CabeceraE2EE,
} from "./e2ee";
import { descargaEnFlujoDisponible, descargarEnFlujo } from "./e2ee-client";
import { DownloadControl, DownloadError, resilientBody, verifiedBlob } from "./download-stream";

// Bound the optional local replay. Large transfers go straight to disk where
// the browser allows it. WebKit still needs authenticated Blob parts for E2EE.
export const REPLAY_BYTES = 64 * 1024 * 1024;
export type RecipientFile = CabeceraE2EE & { info: PublicFileInfo; key?: Uint8Array };
export type Delivery = { saved: boolean; blob?: Blob };

export async function unlock(
  info: PublicFileInfo,
  fragment: string,
): Promise<RecipientFile | "incomplete" | "invalid" | "damaged"> {
  if (!info.encrypted) return { info, name: info.originalName, size: info.size, mimeType: info.mimeType };
  const key = claveDesdeFragmento(fragment);
  if (!key) return fragment ? "invalid" : "incomplete";
  if (!info.header) return "damaged";
  let prefix: ReturnType<typeof leerPrefijo>;
  try {
    prefix = leerPrefijo(Uint8Array.from(atob(info.header), (c) => c.charCodeAt(0)));
  } catch {
    return "damaged";
  }
  if (!prefix) return "damaged";
  let header: CabeceraE2EE;
  try {
    header = await descifrarCabecera(key, prefix.cabeceraCifrada);
  } catch {
    return "invalid";
  }
  if (
    !header ||
    typeof header.name !== "string" ||
    !header.name ||
    typeof header.mimeType !== "string" ||
    !Number.isSafeInteger(header.size) ||
    header.size < 0 ||
    prefix.datosDesde + header.size + Math.max(1, Math.ceil(header.size / prefix.trozoClaro)) * ETIQUETA !==
      info.size
  ) {
    return "damaged";
  }
  return { ...header, info, key };
}

/** One counted response for both save paths. Only a verified file can be
 * retained for the subsequent preview or "Save a copy" action. */
export async function receive(
  file: RecipientFile,
  control: DownloadControl,
  progress: (done: number) => void,
): Promise<Delivery> {
  const url = "/api/download/" + file.info.id;
  const useWorker = descargaEnFlujoDisponible() && (!!file.key || file.size > REPLAY_BYTES);
  if (!file.key && !useWorker && file.size > REPLAY_BYTES) {
    throw new Error("Native download required");
  }
  const response = await fetch(url, { signal: control.signal, cache: "no-store", redirect: "error" });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new DownloadError(response.status);
  }
  const body = resilientBody(response, url, control);
  const opened = file.key ? await abrirFlujo(file.key, body) : { cabecera: file, datos: body };
  if (
    !opened ||
    opened.cabecera.name !== file.name ||
    opened.cabecera.size !== file.size ||
    opened.cabecera.mimeType !== file.mimeType
  )
    throw new Error("Mismatched file header");
  if (useWorker) {
    const parts: Blob[] = [];
    let bytes = 0;
    const { stem, suffix } = filenameParts(file.name);
    const saved = await descargarEnFlujo(
      { name: stem + suffix, size: file.size, mimeType: file.mimeType },
      opened.datos,
      control,
      (chunk) => {
        bytes += chunk.byteLength;
        if (bytes > file.size) throw new Error("Unexpected file length");
        if (file.size <= REPLAY_BYTES) parts.push(new Blob([chunk as BlobPart]));
        progress(bytes);
      },
    );
    if (saved) {
      if (bytes !== file.size) throw new Error("Unexpected file length");
      const blob =
        file.size <= REPLAY_BYTES ? new Blob(parts, { type: "application/octet-stream" }) : undefined;
      return { saved, blob };
    }
    if (!file.key && file.size > REPLAY_BYTES) throw new Error("No streaming support");
  }
  const blob = await verifiedBlob(opened.datos, "application/octet-stream", progress);
  await control.wait();
  if (blob.size !== file.size) throw new Error("Unexpected file length");
  return { saved: false, blob };
}

export function filenameParts(name: string) {
  // Remove directional overrides from displayed and suggested names. The
  // suffix must stay readable even when the stem uses right-to-left text.
  const safe = name.replace(/[\u202a-\u202e\u2066-\u2069]/g, "");
  const at = safe.lastIndexOf(".");
  if (at < 1 || !/^\.[A-Za-z0-9]{1,12}$/.test(safe.slice(at))) return { stem: safe, suffix: "" };
  return { stem: safe.slice(0, at), suffix: safe.slice(at) };
}

export function mediaTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "–:––";
  const mm = Math.floor(seconds / 60);
  const pad = (v: number) => String(Math.floor(v % 60)).padStart(2, "0");
  return (mm >= 60 ? Math.floor(mm / 60) + ":" + pad(mm) : mm) + ":" + pad(seconds);
}
