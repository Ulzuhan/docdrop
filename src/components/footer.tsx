import {useLocale} from "@/navigation/locale";

export function Footer({ links }: { links: boolean }) {
  const {lang,labs,account,destinations,text}=useLocale();
  return (
    <footer lang={lang} className="ftr">
      <div className="container ftr-inner">
        <a href={labs+"/"} className="ftr-by">
          <img src="/kaicorp-mark.png" alt="" width={18} height={18} />
          <span>
            {{es:"Hecho por",en:"Built by",fr:"Par",de:"Von"}[lang]} <b>KaiCorp Labs</b>
          </span>
        </a>
        {links && (
          <nav className="ftr-nav" aria-label={text("applications")}>
            {destinations.map((service) =>
              service.slug === "docdrop" ? (
                <span key={service.slug} aria-current="page" className="ftr-current">
                  {service.name}
                </span>
              ) : (
                <a key={service.slug} href={service.href}>
                  {service.name}
                </a>
              )
            )}
            <span className="ftr-sep" aria-hidden="true">
              ·
            </span>
            <a href={account+"/?lang="+lang}>{text("myAccount")}</a>
            <a href={labs+"/privacy/"}>{text("privacyLabel")}</a>
          </nav>
        )}
      </div>
    </footer>
  );
}
