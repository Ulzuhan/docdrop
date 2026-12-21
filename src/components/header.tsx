import type { ReactNode } from "react";
import { HardDrive, LogIn } from "lucide-react";
import {Header as SuiteHeader} from "@/navigation/Header";
import {useLocale, choose, pilot, type Key} from "@/navigation/locale";
import catalog from "@/navigation/catalog.json";
import {SIGN_IN_URL} from "@/lib/api";
import type { StorageInfo } from "@/lib/api";
import { formatBytes } from "@/lib/format";

function Gauge({ storage }: { storage: StorageInfo }) {
  const fraction = storage.totalBytes > 0 ? storage.usedBytes / storage.totalBytes : 0;
  const pct = Math.min(100, fraction * 100);
  const label = useLocale().text("storageLabel");
  const text = `${label} · ${formatBytes(storage.usedBytes)} / ${formatBytes(storage.totalBytes)}`;
  return (
    <div className="gauge" data-level={fraction > 0.9 ? "high" : undefined} title={text}>
      <HardDrive size={14} aria-hidden />
      <div className="gauge-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={label} aria-valuetext={text}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <span className="num">
        {formatBytes(storage.usedBytes)} / {formatBytes(storage.totalBytes)}
      </span>
    </div>
  );
}

/**
 * The header: brand on the left; storage gauge, the screen's own actions and
 * the theme toggle on the right. On a phone the gauge moves to a line under it.
 */
export function Header({
  storage,
  showSwitcher,
  signedIn,
  center,
  children,
}: {
  storage?: StorageInfo | null;
  showSwitcher?: boolean;
  signedIn?: boolean;
  center?: ReactNode;
  children?: ReactNode;
}) {
  const switcherVisible =
    showSwitcher ??
    (typeof document !== "undefined" && document.getElementById("app")?.dataset.footerLinks === "on");
  const isSignedIn =
    signedIn ??
    Boolean(typeof document !== "undefined" && document.getElementById("app")?.dataset.email);

  const {lang, text, labs, account, destinations}=useLocale();
  const signedLink=account+(isSignedIn?"/":"/entrar")+"?lang="+lang;
  const entries=switcherVisible ? destinations.filter(d=>d.in_switcher).map(d=>({
    ...d, href:isSignedIn && !d.app_path && d.slug!=="docdrop" && !pilot ? d.url+"/?sso=1" : d.href,
  })) : [];
  const languages=Object.entries(catalog.langs).map(([code,name])=>({
    code,name,href:location.pathname==="/"?"/?lang="+code:location.pathname,
  }));
  const signin=<a href={SIGN_IN_URL} className="kn-login" aria-label={text("loginLabel")}>
    <LogIn aria-hidden="true"/><span>{text("loginLabel")}</span>
  </a>;
  return (
    <>
      <SuiteHeader current="docdrop" name="DocDrop" brandHref="/" sprite="/kc/studio/icons-v1.svg?v=68144469"
        language={lang} languages={languages} onLanguage={choose} text={k=>text(k as Key)}
        links={{labs:labs+"/",account:signedLink,status:destinations.find(d=>d.slug==="statusdrop")!.url+"/?lang="+lang}}
        entries={entries} center={center} actions={<>{storage && <Gauge storage={storage} />}{children ?? (!isSignedIn && signin)}</>}/>
      {storage && (
        <div className="container gauge-mobile">
          <Gauge storage={storage} />
        </div>
      )}
    </>
  );
}
