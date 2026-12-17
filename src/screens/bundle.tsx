import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Clock3,
  FileArchive,
  Files,
  KeyRound,
  Link2Off,
  LockKeyhole,
  RefreshCw,
} from "lucide-react";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { useLang } from "@/navigation/locale";
import { routeParams } from "@/lib/navigation";
import { formatDateTime } from "@/lib/format";
import { unlock } from "@/lib/recipient";
import { useNow } from "@/lib/use-now";
import { bundleKeys, request, type Manifest } from "@/components/library/links";
import { bytes, fromInfo, fileURL, live, nameOf, type Item } from "@/components/library/data";
import { Thumbnail } from "@/components/library/Art";
import { useT } from "@/components/library/copy";
import "@/styles/library.css";

type Page = { expiresAt: number; files: (Item | null)[] };
type State = Page | "loading" | "fetchError" | "bundleExpired";

async function readBundle(id: string, signal: AbortSignal): Promise<State> {
  if (!/^[0-9a-f]{64}$/.test(id)) return "bundleExpired";
  const res = await request<Manifest>("/api/s/" + id, "GET", undefined, signal);
  if (!res.ok) return res.status === 404 ? "bundleExpired" : "fetchError";
  const { expiresAt, files } = res.value;
  if (!Array.isArray(files) || files.length < 2 || files.length > 32 || !Number.isFinite(expiresAt))
    return "fetchError";
  const keys = bundleKeys(location.hash, files.length);
  const rows = await Promise.all(
    files.map(async (f, i) => {
      if (!f || !/^x[a-f0-9]{64}$/.test(f.id)) return null;
      if (!f.encrypted) return fromInfo(f);
      if (keys[i]) {
        const opened = await unlock(f, keys[i]);
        if (typeof opened !== "string")
          return { ...fromInfo(f, { name: opened.name, k: keys[i] }), size: opened.size };
      }
      // Alias keys are never saved on a recipient's device.
      return { ...fromInfo(f), locked: true, fragment: undefined };
    }),
  );
  return { expiresAt, files: rows };
}

export default function Bundle() {
  const { id } = routeParams();
  const t = useT(),
    lang = useLang(),
    now = useNow(10000);
  const [state, setState] = useState<State>("loading");
  const [retry, reload] = useState(0);
  useEffect(() => {
    let controller: AbortController | undefined;
    function refresh() {
      controller?.abort();
      const next = new AbortController();
      controller = next;
      void readBundle(id, next.signal).then(
        (v) => {
          if (!next.signal.aborted) setState(v);
        },
        () => {
          if (!next.signal.aborted) setState("fetchError");
        },
      );
    }
    function change() {
      setState("loading");
      refresh();
    }
    function visible() {
      if (document.visibilityState === "visible") refresh();
    }
    function restore(e: PageTransitionEvent) {
      if (e.persisted) change();
    }
    refresh();
    window.addEventListener("hashchange", change);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", visible);
    const timer = window.setInterval(visible, 60000);
    return () => {
      controller?.abort();
      window.removeEventListener("hashchange", change);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", visible);
      window.clearInterval(timer);
    };
  }, [id, retry]);
  const page = typeof state === "object" && state.expiresAt > now ? state : null;
  const active = page?.files.filter((x): x is Item => !!x && live(x, now)) ?? [];
  const zip = active.length >= 2 && active.every((x) => !x.encrypted);
  const locked = active.some((x) => x.locked);
  return (
    <>
      <Header />
      <main className="bundle-page">
        <div className="bundle-lead">
          <span className="bundle-glyph">{page || state === "loading" ? <Files /> : <Link2Off />}</span>
          <div>
            <h1>{t("sharedFiles")}</h1>
            {page && (
              <p className="dd-hint">
                <Clock3 />
                {t("expire")} · {formatDateTime(page.expiresAt)}
              </p>
            )}
          </div>
        </div>
        {!page ? (
          <div className="bundle-notice" role="status">
            {t(state === "loading" || state === "fetchError" ? state : "bundleExpired")}
            {state === "fetchError" && (
              <button className="dd-btn" onClick={() => reload((n) => n + 1)}>
                <RefreshCw />
                {t("retry")}
              </button>
            )}
          </div>
        ) : (
          <>
            {!!active.length && <p className="dd-hint">{t("groupHelp")}</p>}
            {locked && (
              <p className="trust-note">
                <KeyRound />
                {t("missingKeys")}
              </p>
            )}
            <ul className="bundle-files">
              {page.files.map((x, i) => {
                if (!x || !live(x, now))
                  return (
                    <li key={i} className="closed-file">
                      <Link2Off />
                      {t("unavailable")}
                    </li>
                  );
                const url = fileURL(x);
                return (
                  <li key={x.id}>
                    <Thumbnail item={x} tiny />
                    <div>
                      <h2>
                        <bdi>{nameOf(x, t)}</bdi>
                        {x.encrypted && <LockKeyhole aria-hidden />}
                      </h2>
                      <small>
                        {bytes(x.size, lang)} · {t("expire")} {formatDateTime(x.end)}
                        {x.limit ? " · " + t("downloads") + " " + x.count + "/" + x.limit : ""}
                      </small>
                    </div>
                    {url ? (
                      <a
                        className="dd-btn"
                        href={url}
                        rel="noreferrer"
                        aria-label={t("open") + " " + nameOf(x, t)}
                      >
                        <span>{t("open")}</span>
                        <ArrowUpRight />
                      </a>
                    ) : (
                      <span className="key-needed">
                        <KeyRound />
                        {t("noKey")}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            {zip && (
              <div className="bundle-download">
                <a
                  className="dd-btn primary"
                  href={"/api/zip?ids=" + active.map((x) => x.id).join(",")}
                  download
                >
                  <FileArchive />
                  {t("downloadZip")}
                </a>
                <small>{t("zipCost")}</small>
              </div>
            )}
          </>
        )}
      </main>
      <Footer links={document.getElementById("app")?.dataset.footerLinks === "on"} />
    </>
  );
}
