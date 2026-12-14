import { Clock3, Download, Infinity as Unlimited, Lock, LockOpen, SlidersHorizontal } from "lucide-react";
import { Segmented } from "@/components/ui/segmented";
import { hoursLabel } from "@/lib/format";
import { useCopy } from "@/lib/i18n";

export const ttlOptions = () => [1, 6, 24, 72].map(value => ({ value, label: hoursLabel(value) }));

export function EncryptionChoice({ value, onChange }: { value: boolean; onChange: (encrypt: boolean) => void }) {
  const t = useCopy();
  return (
    <div className="encryption" data-enabled={value}>
      <button type="button" className="encryption-control" role="switch" aria-checked={value}
        aria-describedby="encrypt-note" onClick={() => onChange(!value)}>
        {value ? <Lock aria-hidden /> : <LockOpen aria-hidden />}
        {t("encryption")}<span aria-hidden />
      </button>
      <p id="encrypt-note">{t(value ? "onHint" : "offHint")}</p>
    </div>
  );
}

interface Props {
  ttl: number;
  setTtl: (hours: number) => void;
  maxDownloads: number;
  setMaxDownloads: (n: number) => void;
  encrypt: boolean;
  setEncrypt: (on: boolean) => void;
}

export function UploadOptions({ ttl, setTtl, maxDownloads, setMaxDownloads, encrypt, setEncrypt }: Props) {
  const t = useCopy();
  return (
    <section className="card opts" aria-label={t("settings")}>
      <h2><SlidersHorizontal aria-hidden />{t("settings")}</h2>
      <Segmented id="ttl" label={t("expire")} icon={<Clock3 aria-hidden />} options={ttlOptions()} value={ttl} onChange={setTtl} />
      <Segmented id="downloads" label={t("limit")} icon={<Download aria-hidden />}
        options={[0,1,5,20].map(value => ({
          value, label: value || <Unlimited aria-hidden />,
          ariaLabel: !value ? t("unlimited") : t(value === 1 ? "downloadOne" : "downloadMany", {n:value})
        }))}
        value={maxDownloads} onChange={setMaxDownloads} />
      <EncryptionChoice value={encrypt} onChange={setEncrypt} />
    </section>
  );
}
