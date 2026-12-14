import { useState } from "react";
import { Download, Infinity as Unlimited, Loader, Lock, Trash2 } from "lucide-react";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Ring } from "./ui/ring";
import { FileIcon } from "./file-icon";
import { LinkActions } from "./link-actions";
import { deleteFile, type FileInfo } from "@/lib/api";
import { entradaLlavero } from "@/lib/e2ee-client";
import { fileKind } from "@/lib/file-kind";
import { formatAgo, formatBytes, formatDateTime, formatRemaining, lifeElapsed } from "@/lib/format";
import { translate, useCopy } from "@/lib/i18n";
import { toast } from "@/lib/toast";

interface Props {
  file: FileInfo;
  now: number;
  selected: boolean;
  onToggle: (id: string) => void;
  onDeleted: (id: string) => void;
}

// Decrypted filenames are for local rendering and filtering only.
export function displayName(file: FileInfo) {
  return file.encrypted ? (entradaLlavero(file.id)?.name ?? translate("encryptedFile")) : file.originalName;
}

export function FileCard({ file, now, selected, onToggle, onDeleted }: Props) {
  const t = useCopy();
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const keyring = file.encrypted ? entradaLlavero(file.id) : null;
  const name = displayName(file);
  const path = "/d/" + file.id + (keyring ? "#" + keyring.k : "");
  const missingKey = Boolean(file.encrypted && !keyring);
  const kind = missingKey ? "encrypted" : fileKind(file.mimeType, name);
  const remaining = formatRemaining(file.expiresAt, now);
  const left = 1 - lifeElapsed(file.uploadedAt, file.expiresAt, now);
  const soon = file.expiresAt - now < 3_600_000;
  const available = file.expiresAt > now && (!file.maxDownloads || file.downloadCount < file.maxDownloads);

  async function remove() {
    setDeleting(true);
    if (await deleteFile(file.id)) {
      setConfirm(false);
      onDeleted(file.id);
      toast.success(t("deleted"), name);
    } else {
      toast.error(t("deleteFail"));
      setDeleting(false);
    }
  }

  return (
    <li className="fc" data-file-id={file.id} data-selected={selected || undefined}>
      <div className="fc-main">
        {file.encrypted ? <span className="file-lock" title={t("zipDisabled")}><Lock size={15} aria-label={t("encrypted")} /></span> :
          <input type="checkbox" checked={selected} disabled={!available} onChange={() => onToggle(file.id)}
            aria-label={t("select",{name})} title={t("zipHint")} />}
        <FileIcon kind={kind} />
        <div className="fc-info">
          <a className="fc-name truncate" href={path} title={name} target="_blank" rel="noopener">{name}</a>
          <p className="fc-meta">
            <span>{formatBytes(file.size)}</span> · {formatAgo(file.uploadedAt, now)}
            {file.uploadedBy && <span> · {t("from",{name:file.uploadedBy})}</span>}
          </p>
          {missingKey && <p className="missing-key">{t("keyMissing")}</p>}
        </div>
      </div>
      <div className="fc-time" data-soon={soon} title={formatDateTime(file.expiresAt)}>
        <Ring fraction={left} size={17} stroke={2.4} tone={soon ? "danger" : undefined}
          title={available ? t("expiresIn",{time:remaining}) : t("expired")} />
        {remaining}
      </div>
      <div className="fc-count num" role="group" aria-label={t("downloads")}>
        <Download size={15} aria-hidden />{file.downloadCount} <span>/</span>
        {file.maxDownloads || <Unlimited size={16} aria-label={t("unlimited")} />}
      </div>
      <div className="fc-actions">
        {!missingKey && available && <>
          <LinkActions path={path} title={name} size="icon-sm" />
          <a className="btn btn-ghost btn-icon-sm" href={file.encrypted ? path : "/api/download/" + file.id}
            target={file.encrypted ? "_blank" : undefined} rel={file.encrypted ? "noopener" : undefined}
            aria-label={t("download")+" "+name} title={t("download")}><Download /></a>
        </>}
        <Button variant="ghost" size="icon-sm" className="btn-danger-hover" aria-label={t("delete")+" "+name}
          title={t("delete")} onClick={() => setConfirm(true)}><Trash2 /></Button>
      </div>
      <Dialog open={confirm} onClose={() => setConfirm(false)} size="sm" title={t("confirmDelete")}
        description={t("deleteHint",{name})}>
        <div className="dialog-actions">
          <Button variant="ghost" onClick={() => setConfirm(false)}>{t("cancel")}</Button>
          <Button variant="danger" data-action="confirm-delete" onClick={remove} disabled={deleting}>
            {deleting ? <Loader className="spin" /> : <Trash2 />}{t("delete")}
          </Button>
        </div>
      </Dialog>
    </li>
  );
}
