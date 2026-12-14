import { useCopy } from "@/lib/i18n";
import { Compass } from "lucide-react";
import { Header } from "@/components/header";
import { LinkButton } from "@/components/ui/button";

export function NotFoundPage() {
  const t = useCopy();
  return (
    <>
      <Header />
      <main className="container-sm dl pb-safe">
        <div className="card state rise">
          <span className="badge" data-tone="danger">
            <Compass aria-hidden />
            404
          </span>
          <h1>{t("notHere")}</h1>
          <p>{t("pageHint")}</p>
          <LinkButton href="/" variant="primary">
            {t("home")}
          </LinkButton>
        </div>
      </main>
    </>
  );
}
