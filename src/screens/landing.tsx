import { holdIncoming } from "@/lib/incoming";
import { useEffect } from "react";
import { Clock3, FileVideo, LogIn, RotateCcw, ShieldCheck, UserPlus } from "lucide-react";
import { useLocale } from "@/navigation/locale";
import { useCopy, translate } from "@/lib/i18n";
import { Header } from "@/components/header";
import { TransferArt } from "@/components/transfer-art";
import { LinkButton } from "@/components/ui/button";
import { SIGN_IN_URL } from "@/lib/api";
import { toast } from "@/lib/toast";
import { clearLandingSessionSuppression, useLandingSession } from "@/lib/use-landing-session";

export function Landing({ enrollUrl, sessionUrl = null }: { enrollUrl: string | null; sessionUrl?: string | null }) {
  const {text, lang} = useLocale();
  const t = useCopy();
  useEffect(holdIncoming, []);
  const session = useLandingSession(sessionUrl, SIGN_IN_URL);
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.get("error") !== "signin") return;
    url.searchParams.delete("error");
    history.replaceState(history.state, "", url);
    toast.error(translate("signinError"));
  }, []);
  const canLogin = !session || session.kind === "continue";
  return (
    <>
      <Header />
      <main className="container intro pb-safe">
        <section className="intro-hero">
          <div className="intro-copy rise">
            <h1>{t("start")} <span>{t("end")}</span></h1>
            <p>{t("lead")}</p>
            <div className="land-cta">
              {canLogin ? (
                <LinkButton href={SIGN_IN_URL} variant="primary" size="lg" onClick={clearLandingSessionSuppression}>
                  <LogIn />{session ? t("goAs",{name:session.name}) : text("loginLabel")}
                </LinkButton>
              ) : (
                <LinkButton href={session.accountUrl} variant="primary" size="lg">
                  <UserPlus />{session.kind === "requestable" ? t("access") :
                    session.kind === "pending" ? t("waiting") : text("myAccount")}
                </LinkButton>
              )}
              {!session && enrollUrl && <LinkButton href={enrollUrl} variant="outline" size="lg">
                <UserPlus />{t("request")}
              </LinkButton>}
            </div>
            {session && <p className="intro-note">{t("signed",{name:session.name})}
              {session.kind === "pending" ? " · "+t("pendingAccess") : session.kind === "invite_only" ? " · "+t("inviteOnly") : ""}
            </p>}
            <p className="intro-note">{t("guestOpen")}</p>
          </div>
          <div className="intro-art">
            <TransferArt />
            <div className="sample" aria-label={t("exampleFile")} role="img">
              <FileVideo aria-hidden />
              <div><strong>Islas.mp4</strong><span>6 {lang === "fr" ? "Go" : "GB"} · {t("expiresIn",{time:"24 h"})}</span></div>
              <ShieldCheck aria-hidden />
            </div>
          </div>
        </section>
        <div className="benefits">
          {([[ShieldCheck,"encryption","privateHint"],[Clock3,"timing","timingHint"],[RotateCcw,"resumeTitle","resumeHint"]] as const)
            .map(([Icon,title,note]) => <section key={title}><Icon aria-hidden /><h2>{t(title)}</h2><p>{t(note)}</p></section>)}
        </div>
      </main>
    </>
  );
}
