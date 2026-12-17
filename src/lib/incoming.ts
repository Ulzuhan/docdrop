// Only the random handoff id follows a sign-in within this tab. The bytes
// and filename stay in Cache Storage until the upload review takes them.
const pending = "docdrop:incoming";
const valid = /^(?:1|[a-f0-9]{32}|error)$/;
function incomingId() {
  const url = new URL(location.href);
  const value = url.searchParams.get("shared");
  if (value === null) return null;
  url.searchParams.delete("shared");
  history.replaceState(history.state, "", url);
  return valid.test(value) ? value : "error";
}

export function holdIncoming() {
  const id = incomingId();
  if (id) {
    try {
      sessionStorage.setItem(pending, id);
    } catch {
      /* session storage disabled */
    }
  }
}

export function takeIncoming() {
  let id = incomingId();
  try {
    id ??= sessionStorage.getItem(pending);
    sessionStorage.removeItem(pending);
  } catch {
    /* no persisted handoff */
  }
  if (!id) return null;
  return readIncoming(id);
}

async function readIncoming(id: string) {
  if (!valid.test(id) || id === "error") throw new Error("Share failed");
  // An already installed 3.5 worker uses a single legacy slot.
  const path = "/__shared-file__" + (id === "1" ? "" : "/" + id);
  const cache = await caches.open("docdrop-share");
  const hit = await cache.match(path);
  if (!hit || !(await cache.delete(path))) throw new Error("No pending share");
  if (id !== "1" && Number(hit.headers.get("X-Shared-Until")) <= Date.now()) throw new Error("Expired share");
  const name = decodeURIComponent(hit.headers.get("X-Shared-Filename") || "shared");
  const blob = await hit.blob();
  return new File([blob], name, { type: blob.type });
}
