"use client";

/**
 * El lado del navegador del cifrado: la fuente cifrada y el llavero local.
 *
 * LA FUENTE CIFRADA es la idea que hace que el transporte no cambie. El cliente
 * troceado sube "un fichero" por rangos de bytes (`slice(start, end)`); esto le
 * da un fichero que no existe — el bulto cifrado — materializando cada rango en
 * el momento en que lo pide. Como los nonces son deterministas por índice
 * (ver `e2ee.ts`), volver a cifrar el mismo trozo produce los mismos bytes, así
 * que la REANUDACIÓN funciona sola: tras cerrar el navegador a mitad de subida,
 * la fuente se reconstruye con la misma clave y los rangos vuelven a salir
 * idénticos. El servidor ve un fichero normal de tamaño fijo; el protocolo de
 * partes, los checksums y el estado de reanudación no saben que existe el
 * cifrado.
 *
 * EL LLAVERO LOCAL es la decisión 1 de docs/24: las claves viven en ESTE
 * navegador y en ningún otro sitio. Mientras una subida está en vuelo, la clave
 * cuelga de la huella del fichero y del contexto (la misma que usa la
 * reanudación); al completar, pasa a colgar del id del fichero, que es lo que
 * el panel usa para enseñar el nombre de verdad y montar enlaces completos.
 * En otro dispositivo no hay llavero: filas sin nombre, y borrar sigue
 * funcionando porque borrar no necesita clave.
 */

import type { DownloadControl } from "./download-stream";
import {
  type CabeceraE2EE,
  ETIQUETA,
  TROZO_CLARO,
  cifrarCabecera,
  cifrarTrozo,
  claveAFragmento,
  empaquetarPrefijo,
  nuevaClave,
} from "./e2ee";

/** Lo que el transporte necesita de un "fichero": tamaño y rangos de bytes. */
export interface FuenteSubida {
  size: number;
  rango(start: number, end: number): Promise<Uint8Array>;
}

/** El nombre que ve el servidor en lugar del de verdad. Neutro a propósito. */
export const NOMBRE_CIFRADO = "encrypted";
export const TIPO_CIFRADO = "application/octet-stream";

export interface FuenteCifrada extends FuenteSubida {
  /** La mitad del enlace que el servidor nunca ve. */
  fragmento: string;
}

type FileHeader = Pick<File, "name" | "type" | "size">;
function headerFor(file: FileHeader): CabeceraE2EE {
  return { name: file.name, mimeType: file.type || "application/octet-stream", size: file.size };
}

/** Exact DDE1 envelope length before opening a reservation, including the encrypted header. */
export function uploadSize(file: FileHeader, encrypted: boolean) {
  if (!encrypted) return file.size;
  const length = new TextEncoder().encode(JSON.stringify(headerFor(file))).length + ETIQUETA;
  const prefixBytes = empaquetarPrefijo(new Uint8Array(length), TROZO_CLARO).byteLength;
  return prefixBytes + file.size + Math.max(1, Math.ceil(file.size / TROZO_CLARO)) * ETIQUETA;
}

export async function fuenteCifrada(file: File, claveExistente?: Uint8Array): Promise<FuenteCifrada> {
  const clave = claveExistente ?? nuevaClave();
  const cabecera = headerFor(file);
  const prefijo = empaquetarPrefijo(await cifrarCabecera(clave, cabecera), TROZO_CLARO);

  const trozos = Math.max(1, Math.ceil(file.size / TROZO_CLARO));
  const size = prefijo.length + file.size + trozos * ETIQUETA;

  // Los dos últimos trozos cifrados, por índice: la subida va con dos obreros en
  // paralelo y avanza en orden, así que con dos entradas casi nunca se recifra.
  const cache = new Map<number, Uint8Array>();

  async function trozoCifrado(indice: number): Promise<Uint8Array> {
    const guardado = cache.get(indice);
    if (guardado) return guardado;
    const inicio = indice * TROZO_CLARO;
    const claro = new Uint8Array(await file.slice(inicio, Math.min(inicio + TROZO_CLARO, file.size)).arrayBuffer());
    const cifrado = await cifrarTrozo(clave, claro, indice, indice === trozos - 1);
    cache.set(indice, cifrado);
    for (const clave2 of cache.keys()) {
      if (cache.size <= 4) break;
      cache.delete(clave2);
    }
    return cifrado;
  }

  return {
    size,
    fragmento: claveAFragmento(clave),
    async rango(start, end) {
      const fin = Math.min(end, size);
      const salida = new Uint8Array(fin - start);
      let escrito = 0;
      let cursor = start;

      // El trozo del prefijo, si el rango lo pilla.
      if (cursor < prefijo.length) {
        const parte = prefijo.subarray(cursor, Math.min(fin, prefijo.length));
        salida.set(parte, escrito);
        escrito += parte.length;
        cursor += parte.length;
      }

      // Y los datos: cada trozo cifrado i ocupa [i·(C+16), …) tras el prefijo.
      const porTrozo = TROZO_CLARO + ETIQUETA;
      while (cursor < fin) {
        const enDatos = cursor - prefijo.length;
        const indice = Math.floor(enDatos / porTrozo);
        const cifrado = await trozoCifrado(indice);
        const desde = enDatos - indice * porTrozo;
        const parte = cifrado.subarray(desde, Math.min(desde + (fin - cursor), cifrado.length));
        salida.set(parte, escrito);
        escrito += parte.length;
        cursor += parte.length;
      }
      return salida;
    },
  };
}

// ─── La descarga en flujo, vía service worker ───────────────────────────────

/** iPhone e iPad, con el iPad moderno que se hace pasar por Mac. */
export function esIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/**
 * Navegadores que no convierten en descarga una navegación servida por un
 * service worker: todo WebKit (en iOS lo es hasta Chrome) y los navegadores
 * incrustados en otras apps. Se detectan por el agente de usuario porque no
 * hay otra forma: la API existe en todos y en estos no hace nada, sin error.
 */
export function entornoSinFlujo(): boolean {
  if (typeof navigator === "undefined") return true;
  const ua = navigator.userAgent;
  if (esIOS()) return true;
  const webkit = /AppleWebKit/.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/.test(ua);
  const incrustado = /\bwv\b|FBAN|FBAV|Instagram|Line\/|WhatsApp|Twitter|MicroMessenger|Snapchat/i.test(ua);
  return webkit || incrustado;
}

/**
 * Si este navegador puede descifrar hacia disco sin pasar por la memoria.
 *
 * Tener un service worker no basta, y es lo que se creía: el primer envío
 * real a un iPhone llegó con la clave entera y se quedó en «Decrypting…»
 * porque Safari no convierte la navegación del iframe en una descarga. Ahí se
 * va por memoria, que es lo que docs/24 decía y el código no hacía.
 */
export function descargaEnFlujoDisponible(): boolean {
  return typeof navigator !== "undefined" &&
    Boolean(navigator.serviceWorker?.controller) &&
    !entornoSinFlujo();
}

/** The worker receives the already opened stream. If it never asks for a
 * byte, the same stream can still be read in memory without a second GET. */
export async function descargarEnFlujo(
  cabecera: CabeceraE2EE,
  datos: ReadableStream<Uint8Array>,
  control: DownloadControl,
  onChunk: (value: Uint8Array) => void
): Promise<boolean> {
  const controlador = navigator.serviceWorker?.controller;
  if (!controlador) return false;
  const token = globalThis.crypto.randomUUID();
  const canal = new MessageChannel();
  let lector: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let plazo: ReturnType<typeof setTimeout>;
  let iframe: HTMLIFrameElement | undefined;

  const hecho = new Promise<boolean>((resolve, reject) => {
    const esperar = () => setTimeout(() => resolve(false), 8_000);
    plazo = esperar();
    canal.port1.onmessage = async (event) => {
      const m = event.data as { tipo: string };
      if (m.tipo === "listo") {
        iframe = document.createElement("iframe");
        iframe.hidden = true;
        iframe.src = `/descarga-local/${token}`;
        document.body.appendChild(iframe);
        clearTimeout(plazo);
        plazo = esperar();
      } else if (m.tipo === "pide") {
        clearTimeout(plazo);
        lector ??= datos.getReader();
        try {
          const { value, done } = await lector.read();
          await control.wait();
          if (done) {
            canal.port1.postMessage({ tipo: "fin" });
            resolve(true);
            return;
          }
          onChunk(value);
          // A network chunk may be a view into a larger buffer.
          const bytes = value.byteOffset === 0 && value.byteLength === value.buffer.byteLength
            ? value.buffer : value.slice().buffer;
          canal.port1.postMessage({ tipo: "bytes", bytes }, [bytes]);
        } catch (error) {
          reject(error);
        }
      } else if (m.tipo === "cancelado") {
        control.cancel();
      }
    };
    controlador.postMessage(
      { tipo: "docdrop-descarga", token, nombre: cabecera.name, tamano: cabecera.size },
      [canal.port2]
    );
  });
  const cancelar = () => {
    canal.port1.postMessage({ tipo: "error", motivo: "cancelled" });
    void lector?.cancel().catch(() => {});
    // Release a handshake that has not yet reached the first pull.
    if (!lector) iframe?.remove();
  };
  let rechazar!: () => void;
  const cancelado = new Promise<never>((_, reject) => {
    rechazar = () => reject(control.signal.reason);
  });
  control.signal.addEventListener("abort", rechazar, { once: true });
  try {
    control.signal.throwIfAborted();
    const completado = await Promise.race([hecho, cancelado]);
    if (!completado) cancelar();
    return completado;
  } catch (error) {
    cancelar();
    throw error;
  } finally {
    clearTimeout(plazo!);
    control.signal.removeEventListener("abort", rechazar);
    canal.port1.close();
    if (iframe) setTimeout(() => iframe?.remove(), 1_000);
  }
}

// ─── El llavero local ───────────────────────────────────────────────────────

const POR_ID = "docdrop:e2ee:clave:";

export interface EntradaLlavero {
  /** El fragmento del enlace, sin `#`. */
  k: string;
  /** El nombre de verdad, para que el panel pueda enseñarlo. */
  name: string;
}

/** Al completar: la clave pasa de la huella del fichero al id del servidor. */
export function consolidarClave(file: Pick<File, "name">, id: string, fragmento: string): void {
  try {
    localStorage.setItem(POR_ID + id, JSON.stringify({ k: fragmento, name: file.name } satisfies EntradaLlavero));
  } catch {
    /* ignorado */
  }
}

export function entradaLlavero(id: string): EntradaLlavero | null {
  try {
    const cruda = localStorage.getItem(POR_ID + id);
    if (!cruda) return null;
    const entrada = JSON.parse(cruda) as EntradaLlavero;
    return typeof entrada.k === "string" && typeof entrada.name === "string" ? entrada : null;
  } catch {
    return null;
  }
}

export function olvidarClave(id: string): void {
  try {
    localStorage.removeItem(POR_ID + id);
  } catch {
    /* ignorado */
  }
}
