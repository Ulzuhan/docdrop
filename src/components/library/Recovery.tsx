
import { useEffect, useRef, useState } from "react";
import { Clock3, FileUp, LockKeyhole, Trash2, CirclePause, TriangleAlert } from "lucide-react";
import { useLang } from "@/navigation/locale";
import { failureMessage, useCopy } from "@/lib/i18n";
import { consolidarClave, entradaLlavero, uploadSize } from "@/lib/e2ee-client";
import { forgetMarker, localResumes, matchesOriginal, type LocalResume, type PendingUpload } from "@/lib/resume";
import type { Ticket } from "@/lib/upload-queue";
import { binarySize, family, timeLeft, type Item } from "./data";
import { icons } from "./Art";
import { useT } from "./copy";
import { Dialog, IconButton, PanelTitle } from "./Control";

export type Saved = { session: PendingUpload; local?: LocalResume };
export type DiscardTarget = { ticket: Ticket; name: string; size: number };

export function useSavedUploads(
  account: string,
  sessions: PendingUpload[],
  files: Item[],
  remember: (id: string) => void,
) {
  const [state, set] = useState<{ account: string; locals: Map<string, LocalResume> }>();
  useEffect(() => {
    let current = true;
    async function sync() {
      const locals = await localResumes(account);
      if (!current) return;
      // A completed file can reach the library after the browser lost the
      // completion response. Keep the key locally, even across a full reload.
      if (locals.size) {
        for (const file of files) {
          const entry = locals.get(file.id);
          if (!entry || file.origin === "received" || file.inactive || entry.encrypted !== file.encrypted ||
            uploadSize(entry, entry.encrypted) !== file.size) continue;
          if (file.encrypted) {
            const fragment = entry.checkpoint.fragment;
            if (!fragment) continue;
            if (!entradaLlavero(file.id)) consolidarClave(entry, file.id, fragment);
            if (entradaLlavero(file.id)?.k !== fragment) continue;
            if (!file.fragment) remember(file.id);
          }
          forgetMarker(entry.marker, file.id);
          locals.delete(file.id);
        }
      }
      set({ account, locals });
    }
    void sync();
    return () => { current = false; };
  }, [account, sessions, files, remember]);
  return sessions.map(session => {
    const local = state?.account === account ? state.locals.get(session.id) : undefined;
    return { session, local: local?.encrypted === session.encrypted ? local : undefined };
  });
}

export function ticketFor({ session, local }: Saved): Ticket {
  return {
    marker: local?.marker,
    checkpoint: {
      id: session.id,
      confirmed: session.confirmedBytes,
      created: session.sessionExpiresAt - 86400000,
      fragment: local?.checkpoint.fragment,
    },
  };
}

type Props = {
  rows: Saved[];
  now: number;
  mismatch?: string;
  select: (file: File, row: Saved) => void;
  discard: (target: DiscardTarget) => void;
};
export function Recovery({ rows, ...props }: Props) {
  const t = useT();
  if (!rows.length) return null;
  return (
    <section className="saved-uploads" aria-label={t("savedTransfers")}>
      <h2><CirclePause />{t("savedTransfers")}</h2>
      <p className="dd-hint">{t("savedHint")}</p>
      <div className="saved-list">
        {rows.map(row => <SavedRow key={row.session.id} row={row} {...props} />)}
      </div>
    </section>
  );
}

function SavedRow({ row, now, mismatch, select, discard }: Omit<Props, "rows"> & { row: Saved }) {
  const t = useT();
  const lang = useLang();
  const input = useRef<HTMLInputElement>(null);
  const [wrong, setWrong] = useState(false);
  const { session: s, local } = row;
  const name = local?.name || s.name || t("lockedName");
  const locked = s.encrypted && !local?.checkpoint.fragment;
  const Icon = locked ? LockKeyhole : icons[family(local?.type ?? "", name)];
  const left = s.sessionExpiresAt - now;
  const percent = Math.min(s.confirmedBytes === s.size ? 100 : 99, Math.round(100 * s.confirmedBytes / s.size));
  const progress = t("partSaved", { size: binarySize(s.confirmedBytes, lang), total: binarySize(s.size, lang) });
  return (
    <article className="saved-row" data-recovery="" data-locked={locked} aria-label={name}>
      <span className="saved-icon" data-kind={locked ? "other" : family(local?.type ?? "", name)} aria-hidden="true"><Icon /></span>
      <div className="saved-main">
        <div className="saved-name">
          <strong title={name}><bdi>{name}</bdi></strong>
          {s.encrypted && <LockKeyhole aria-label={t("encrypted")} />}
          <span className={"saved-time" + (left < 3600000 ? " urgent" : "")}>
            <Clock3 />{left > 0 ? t("savedFor", { time: left > 86340000 ? (lang === "de" ? "24 Std." : "24 h") : timeLeft(left, lang) }) : t("expired")}
          </span>
        </div>
        <div className="saved-meter" role="progressbar" aria-label={name} aria-valuenow={percent} aria-valuetext={progress}>
          <i style={{ width: percent + "%" }} />
        </div>
        <div className="saved-value"><span>{progress}</span><b>{percent}%</b></div>
      </div>
      <div className="saved-actions">
        {s.active ? <span className="dd-hint" role="status">{t("busyElsewhere")}</span> : (
          <>
            {!locked && left > 0 && (
              <>
                <input ref={input} type="file" hidden aria-label={t("chooseOriginal") + " · " + name}
                  onChange={e => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = "";
                    if (!file) return;
                    if (!matchesOriginal(file, s, local) || uploadSize(file, s.encrypted) !== s.size) {
                      setWrong(true);
                      return;
                    }
                    setWrong(false);
                    select(file, row);
                  }} />
                <button type="button" className="dd-btn saved-choose" onClick={() => input.current?.click()}>
                  <FileUp />{t("chooseOriginal")}
                </button>
              </>
            )}
            <IconButton className="saved-discard" label={t("discard") + " · " + name}
              onClick={() => discard({ name, ticket: ticketFor(row), size: s.size })}>
              <Trash2 />
            </IconButton>
          </>
        )}
      </div>
      {locked && <p className="dd-hint">{t("originalBrowser")}</p>}
      {(wrong || mismatch === s.id) && <p className="text-fail" role="alert"><TriangleAlert />{failureMessage("FILE_MISMATCH")}</p>}
    </article>
  );
}

export function DiscardDialog({ target, close, discard }: {
  target: DiscardTarget;
  close: () => void;
  discard: (ticket: Ticket) => Promise<boolean>;
}) {
  const t = useT();
  const copy = useCopy();
  const lang = useLang();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const cancel = () => { if (!busy) close(); };
  return (
    <Dialog className="confirm" label={t("discardTitle")} onClose={cancel}>
      <PanelTitle text={t("discardTitle")} close={cancel} />
      <div className="panel-body">
        <div className="deletions"><span><bdi>{target.name}</bdi></span></div>
        <p>{t("discardHint", { size: binarySize(target.size, lang) })}</p>
        {error && <p role="alert" className="text-fail">{copy("discardFailed")}</p>}
      </div>
      <div className="panel-foot">
        <button className="dd-btn quiet" disabled={busy} onClick={cancel}>{t("cancel")}</button>
        <button className="dd-btn destructive" data-confirm disabled={busy} onClick={async () => {
          setBusy(true);
          if (await discard(target.ticket)) close();
          else { setError(true); setBusy(false); }
        }}><Trash2 />{t("discard")}</button>
      </div>
    </Dialog>
  );
}
