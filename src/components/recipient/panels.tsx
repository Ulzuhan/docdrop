import { useEffect, useState, useRef } from "react";
import { Check, Copy, File, Link2, QrCode, RotateCcw, Share2 } from "lucide-react";
import QRCode from "qrcode";
import { absoluteUrl } from "@/components/link-actions";
import { useCopy } from "@/lib/i18n";
import { formatBytes, formatDateTime } from "@/lib/format";
import type { Message } from "@/lib/messages";
import { readableType, type PreviewFacts } from "@/lib/preview";
import { filenameParts, type RecipientFile } from "@/lib/recipient";
import type { BlockReason } from "./preview";
import { Action, Modal } from "./controls";

type Props = { file: RecipientFile; close: () => void };

function FileSummary({ name }: { name: string }) {
  const { stem, suffix } = filenameParts(name);
  return (
    <div className="file-summary">
      <File size={21} />
      <bdi>{stem + suffix}</bdi>
    </div>
  );
}

export function Share({ file, close }: Props) {
  const t = useCopy();
  const link = absoluteUrl("/d/" + file.info.id + (file.key ? window.location.hash : ""));
  const [show, toggle] = useState(false);
  const [qr, setQR] = useState("");
  const [feedback, setFeedback] = useState<Message>();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!show) return;
    let active = true;
    QRCode.toDataURL(link, { width: 480, margin: 4, color: { dark: "#101722" } })
      .then((value) => {
        if (active) setQR(value);
      })
      .catch(() => {
        if (active) setFeedback("shareFail");
      });
    return () => {
      active = false;
    };
  }, [show, link]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setFeedback("copied");
    } catch {
      input.current?.select();
      setFeedback("copyManual");
    }
  }
  async function share() {
    try {
      await navigator.share({ title: "DocDrop", url: link });
    } catch (error) {
      if ((error as Error).name !== "AbortError") setFeedback("shareFail");
    }
  }
  return (
    <Modal title={t("share")} close={close}>
      <FileSummary name={file.name} />
      <p>{t(file.key ? "fullKey" : "shareHelp")}</p>
      <input
        readOnly
        spellCheck={false}
        autoComplete="off"
        value={link}
        aria-label={t("share")}
        ref={input}
        onClick={(e) => e.currentTarget.select()}
      />
      <div className="actions">
        <button className="primary" onClick={copy}>
          {feedback === "copied" ? <Check /> : <Link2 />}
          {t(feedback === "copied" ? "copied" : "copy")}
        </button>
        {typeof navigator.share === "function" && (
          <Action className="secondary" label={t("shareSystem")} onClick={share}>
            <Share2 />
          </Action>
        )}
        <Action
          className={"secondary" + (show ? " chosen" : "")}
          label={t("qr")}
          aria-expanded={show}
          onClick={() => toggle(!show)}
        >
          <QrCode />
        </Action>
      </div>
      <div role="status">
        {feedback && <small className={feedback === "copied" ? "visually-hidden" : ""}>{t(feedback)}</small>}
      </div>
      {show && qr && <img className="link-qr" src={qr} alt={t("qrAlt")} />}
    </Modal>
  );
}

export function Details({ file, close, facts }: Props & { facts: PreviewFacts }) {
  const t = useCopy();
  const { info } = file;
  const rows: [Message, string | number | undefined][] = [
    ["type", readableType(file) || t("file")],
    ["weight", formatBytes(file.size)],
    ["dimensions", facts.dimensions],
    ["duration", facts.duration],
    ["pages", facts.pages],
    ["created", formatDateTime(info.uploadedAt)],
    ["until", formatDateTime(info.expiresAt)],
  ];
  return (
    <Modal title={t("details")} close={close}>
      <FileSummary name={file.name} />
      <dl>
        {rows.map(
          ([key, value]) =>
            value != null && (
              <div key={key}>
                <dt>{t(key)}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
    </Modal>
  );
}

const notices: Record<BlockReason, [Message, Message, Message]> = {
  expired: ["expired", "expiredTitle", "expiredBody"],
  exhausted: ["exhausted", "exhaustedTitle", "exhaustedBody"],
  missing: ["notFound", "missingTitle", "missingBody"],
  incomplete: ["incompleteLink", "incompleteTitle", "incompleteBody"],
  invalid: ["invalidLink", "badKey", "incompleteBody"],
  damaged: ["damagedLink", "missingTitle", "downloadStopped"],
  offline: ["connectionError", "checkLink", "offline"],
  unsupported: ["encrypted", "checkLink", "unsupportedCrypto"],
};

export function Unavailable({
  reason,
  rate,
  retry,
}: {
  reason: BlockReason;
  rate?: boolean;
  retry: () => void;
}) {
  const t = useCopy();
  const [status, setStatus] = useState<"copiedRequest" | "copyManual">();
  const text = t(reason === "incomplete" || reason === "invalid" ? "keyText" : "requestText");
  const [label, heading, body] = notices[reason];
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copiedRequest");
    } catch {
      setStatus("copyManual");
    }
  }
  return (
    <div className="info gone">
      <div className="eyebrow">{t(label)}</div>
      <h1>{t(heading)}</h1>
      <p>{t(rate ? "rate" : body)}</p>
      {reason === "offline" || reason === "unsupported" ? (
        <button className="primary" onClick={retry}>
          <RotateCcw />
          {t("retry")}
        </button>
      ) : (
        <button className="primary" onClick={copy}>
          {status === "copiedRequest" ? <Check /> : <Copy />}
          {t(status === "copiedRequest" ? "copied" : "copyRequest")}
        </button>
      )}
      {status && (
        <p className="helper" role="status">
          {t(status)}
        </p>
      )}
      {status === "copyManual" && (
        <textarea
          readOnly
          aria-label={t("copyRequest")}
          onFocus={(e) => e.currentTarget.select()}
          value={text}
        />
      )}
      <a className="subbtn" href="/">
        {t("home")}
      </a>
    </div>
  );
}
