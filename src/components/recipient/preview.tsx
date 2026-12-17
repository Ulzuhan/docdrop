import { useCallback, useEffect, useState } from "react";
import {
  LockKeyhole,
  FolderArchive,
  File,
  Image,
  FileText,
  FileAudio,
  Film,
  FileSearch,
  KeyRound,
  Clock3,
  CircleOff,
  WifiOff,
  ShieldAlert,
  LoaderCircle,
  CircleCheck,
} from "lucide-react";
import { useCopy } from "@/lib/i18n";
import { formatBytes } from "@/lib/format";
import { fileKind } from "@/lib/file-kind";
import { filenameParts, type RecipientFile } from "@/lib/recipient";
import {
  mediaType,
  previewKind,
  readExcerpt,
  readInventory,
  type Excerpt,
  type Inventory,
  type PreviewFacts,
} from "@/lib/preview";
import { Player } from "./player";
import { PDFPreview } from "./pdf";
import { Viewer } from "./viewer";

const icons = {
  expired: Clock3,
  exhausted: CircleOff,
  incomplete: KeyRound,
  invalid: KeyRound,
  missing: FileSearch,
  damaged: ShieldAlert,
  offline: WifiOff,
  unsupported: ShieldAlert,
  saved: CircleCheck,
  secure: LockKeyhole,
  unavailable: File,
  limited: FileText,
  password: LockKeyhole,
};

export type BlockReason = Exclude<
  keyof typeof icons,
  "saved" | "secure" | "unavailable" | "limited" | "password"
>;

export function Blocked({ reason }: { reason: keyof typeof icons }) {
  const t = useCopy();
  const Icon = icons[reason];
  const secure = reason === "secure";
  const help = secure
    ? "lockedBody"
    : reason === "limited"
      ? "previewLimited"
      : reason === "password"
        ? "previewPassword"
        : reason === "unavailable"
          ? "previewDownload"
          : null;
  return (
    <div className="preview unavailable" data-reason={reason}>
      <div
        className={
          "blocked" + (help ? " captioned" : "") + (secure ? " ice" : reason === "saved" ? " delivered" : "")
        }
      >
        <div className="scanner" aria-hidden>
          <i />
          <i />
          <div>
            <Icon size={42} strokeWidth={1.45} />
          </div>
        </div>
        {help && (
          <div className="locked-copy">
            <strong>{t(secure ? "shield" : "previewUnavailable")}</strong>
            <p>{t(help)}</p>
          </div>
        )}
      </div>
    </div>
  );
}

export function PreviewLoading() {
  const t = useCopy();
  return (
    <div className="preview unavailable" aria-busy="true" role="status">
      <LoaderCircle className="spin" aria-hidden />
      <span className="visually-hidden">{t("previewLoading")}</span>
    </div>
  );
}

function Archive({ name, index }: { name: string; index: Inventory }) {
  const t = useCopy();
  const more = index.total - index.entries.length;
  return (
    <div className="preview zip">
      <div className="archive" tabIndex={0} role="region" aria-label={t("preview")}>
        <div className="ziphead">
          <FolderArchive />
          <b dir="auto">{filenameParts(name).stem}</b>
          <span>{index.total === 1 ? t("archiveOne") : index.total + " " + t("files")}</span>
        </div>
        {index.entries.map((item, i) => {
          const { stem, suffix } = filenameParts(item.name);
          const kind = fileKind("", item.name);
          const Icon =
            kind === "image"
              ? Image
              : kind === "audio"
                ? FileAudio
                : kind === "video"
                  ? Film
                  : kind === "document"
                    ? FileText
                    : kind === "archive"
                      ? FolderArchive
                      : File;
          return (
            <div key={i} data-kind={kind}>
              <Icon />
              <bdi title={stem + suffix}>{stem + suffix}</bdi>
              <span>{formatBytes(item.size)}</span>
            </div>
          );
        })}
        {more > 0 && <small>{more === 1 ? t("archiveMoreOne") : t("archiveRest", { n: more })}</small>}
      </div>
    </div>
  );
}

function Paper({ content }: { content: Excerpt }) {
  const t = useCopy();
  // Keep text as text, including any literal HTML/Markdown present in a note.
  return (
    <article className="paper" aria-label={t("preview")} tabIndex={0}>
      {content.text
        .replace(/\r\n?/g, "\n")
        .split(/\n\n+/)
        .map((part, i) => {
          const [head, ...body] = part.split("\n");
          const title = head.length <= 90 && (!i || body.length > 0);
          return (
            <section key={i} dir="auto">
              {title && (i === 0 ? <h3>{head}</h3> : <b>{head}</b>)}
              <p>{title ? body.join("\n") : part}</p>
            </section>
          );
        })}
      {content.truncated && <small>{t("previewPartial")}</small>}
    </article>
  );
}

export function Preview({
  file,
  blob,
  report,
}: {
  file: RecipientFile;
  blob?: Blob;
  report: (facts: PreviewFacts) => void;
}) {
  const locked = !!file.key && !blob;
  const kind = locked ? "secure" : previewKind(file, !!blob);
  const [error, setError] = useState<"unavailable" | "password">();
  const [data, setData] = useState<Inventory | Excerpt>();
  const [local, setLocal] = useState<{ url: string; blob: Blob }>();
  const [dimensions, setDimensions] = useState<string>();
  const fail = useCallback((reason?: "password") => setError(reason ?? "unavailable"), []);
  const id = file.info.id;
  const inline = "/api/download/" + id + "?inline=1";
  const smallAudio = kind === "audio" && file.size <= 6 * 1024 * 1024;
  const type = mediaType(file.mimeType);

  useEffect(() => {
    const abort = new AbortController();
    let objectURL: string | undefined;
    async function prepare() {
      if (kind === "text" || kind === "zip") {
        let result: Inventory | Excerpt;
        if (blob) result = kind === "text" ? await readExcerpt(blob) : await readInventory(blob);
        else {
          const response = await fetch("/api/preview/" + id, {
            signal: abort.signal,
            cache: "no-store",
            redirect: "error",
          });
          if (!response.ok) throw new Error("No preview");
          result = await response.json();
          if (
            kind === "zip"
              ? !("entries" in result && Array.isArray(result.entries))
              : !("text" in result && typeof result.text === "string")
          ) {
            throw new Error("Invalid preview");
          }
        }
        if (!abort.signal.aborted) setData(result);
      } else if (kind === "photo" || kind === "audio" || kind === "video") {
        let source = blob;
        if (!source && smallAudio) {
          const response = await fetch(inline, {
            signal: abort.signal,
            cache: "no-store",
            redirect: "error",
          });
          if (!response.ok) throw new Error("No audio");
          source = await response.blob();
        }
        if (source && !abort.signal.aborted) {
          const typed = source.slice(0, source.size, type);
          objectURL = URL.createObjectURL(typed);
          setLocal({ url: objectURL, blob: typed });
        }
      }
    }
    void prepare().catch(() => {
      if (!abort.signal.aborted) fail();
    });
    return () => {
      abort.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [id, kind, type, blob, inline, smallAudio, fail]);

  if (error) return <Blocked reason={error} />;
  if (kind === "secure" || kind === "limited") return <Blocked reason={kind} />;
  if (kind === "none") return <Blocked reason="unavailable" />;
  if (kind === "pdf")
    return (
      <PDFPreview
        url={inline}
        name={file.name}
        blob={blob}
        report={report}
        fail={fail}
        loading={<PreviewLoading />}
      />
    );
  if (kind === "zip" || kind === "text") {
    if (!data) return <PreviewLoading />;
    if ("entries" in data) return <Archive name={file.name} index={data} />;
    return <Viewer name={file.name} kind="text" render={() => <Paper content={data} />} />;
  }
  if ((blob || smallAudio) && !local) return <PreviewLoading />;
  const url = local?.url ?? inline;
  if (kind === "video" || kind === "audio") {
    return (
      <Player
        video={kind === "video"}
        url={url}
        name={file.name}
        blob={local?.blob}
        report={report}
        fail={fail}
      />
    );
  }
  return (
    <Viewer
      name={file.name}
      kind="photo"
      dimensions={dimensions}
      render={() => (
        <img
          alt={file.name}
          src={url}
          onError={() => fail()}
          onLoad={(event) => {
            const img = event.currentTarget;
            const value = img.naturalWidth + " × " + img.naturalHeight;
            setDimensions(value);
            report({ dimensions: value + " px" });
          }}
        />
      )}
    />
  );
}
