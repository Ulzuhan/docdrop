import { lazy, Suspense, useEffect } from "react";
import { useLocale } from "@/navigation/locale";
import { useCopy } from "@/lib/i18n";
import { Footer } from "@/components/footer";
import { ServiceWorkerRegistration } from "@/components/service-worker";
import { Toaster } from "@/components/ui/toaster";

import { DownloadPage } from "@/screens/download";
import { GuestPage } from "@/screens/guest";
import { Landing } from "@/screens/landing";
import { NotFoundPage } from "@/screens/not-found";

const Dashboard = lazy(() => import("@/screens/dashboard"));
const Bundle = lazy(() => import("@/screens/bundle"));

/**
 * Go composes the document with the session already resolved and leaves in
 * `#app` what the browser cannot work out: which screen, who is signed in,
 * which file or guest link, and the deployment's own URLs. React mounts the
 * screen that corresponds; a direct reload works because the server serves
 * every route.
 */
export function App() {
  const data = document.getElementById("app")?.dataset ?? ({} as DOMStringMap);

  const { lang } = useLocale();
  const t = useCopy();
  const title = t(data.page === "guest" ? "upload" : (data.page === "download"||data.page==="bundle") ? "download" :
    data.page === "notfound" ? "notHere" : "send");
  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = title + " · DocDrop";
  }, [title, lang]);

  let screen;
  switch (data.page) {
    case "dashboard":
      screen = <Dashboard email={data.email ?? ""} accountUrl={data.accountUrl || null} />;
      break;
    case "bundle":
      screen = <Bundle />;
      break;
    case "download":
      screen = <DownloadPage />;
      break;
    case "guest":
      screen = <GuestPage />;
      break;
    case "notfound":
      screen = <NotFoundPage />;
      break;
    default:
      screen = (
        <Landing
          enrollUrl={data.enrollUrl?.trim() || null}
          sessionUrl={data.sessionUrl?.trim() || null}
        />
      );
  }

  const standard = !["dashboard","bundle","download"].includes(data.page||"");
  return (
    <>
      {standard && <div className="canvas" aria-hidden />}
      <Suspense fallback={<main aria-busy="true" className="container"><h1>DocDrop</h1></main>}>{screen}</Suspense>
      {standard && <Footer links={data.footerLinks === "on"} />}
      <Toaster />
      <ServiceWorkerRegistration />
    </>
  );
}
