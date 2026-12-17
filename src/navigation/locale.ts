import {useSyncExternalStore} from "react";
import catalog from "./catalog.json";

export type Locale = keyof typeof catalog.langs;
export type Key = keyof typeof catalog.labels.en;
export const pilot = location.origin === "http://127.0.0.1:4175";
function valid(value?:string|null): value is Locale {
  return !!value && Object.hasOwn(catalog.langs, value);
}
function initial():Locale {
  const explicit = new URLSearchParams(location.search).get("lang");
  if(valid(explicit)) return explicit;
  if(pilot) {
    const hint = document.cookie.split("; ").find(v=>v.startsWith("kc_pilot_lang="))?.split("=")[1];
    if (valid(hint)) return hint;
  }
  try {
    const value=localStorage.getItem("kc-lang");
    if(valid(value)) return value;
  } catch { /* session only */ }
  return "en";
}
let language = initial();
const subscribers = new Set<()=>void>();
function subscribe(callback:()=>void) {
  subscribers.add(callback);
  return ()=>{subscribers.delete(callback)};
}
function persist() {
  try {localStorage.setItem("kc-lang",language)} catch { /* session only */ }
  if (pilot) document.cookie="kc_pilot_lang="+language+"; Path=/; SameSite=Strict";
}
persist();
export function choose(code:string) {
  if (!valid(code)) return;
  language=code;
  persist();
  // Keep capability URLs and fragments intact. An explicit language in a
  // shared URL must not undo a later selection on reload.
  if (location.pathname==="/" || (/^\/(?:d|s|guest)\//.test(location.pathname) && new URLSearchParams(location.search).has("lang"))) {
    const url=new URL(location.href);
    url.searchParams.set("lang",code);
    history.replaceState(history.state,"",url);
  }
  subscribers.forEach(fn=>fn());
}
export function useLang(){return useSyncExternalStore(subscribe,()=>language,()=>"en" as Locale)}
export function useLocale(){
  const lang=useLang();
  const prefix=lang==="en" ? "" : "/"+lang;
  const labs=(pilot?"http://127.0.0.1:4173":"https://kaicorplabs.com")+prefix;
  const account=pilot?"http://127.0.0.1:4174":"https://account.kaicorplabs.com";
  const text=(k:Key)=>catalog.labels[lang][k];
  const destinations=catalog.services.map(s=>({
    ...s,
    href:s.slug==="docdrop"?"/":s.app_path?s.url+s.app_path+"?lang="+lang:pilot?labs+s.project_path:s.url,
    description:text((s.slug+".desc") as Key) || s.name,
  }));
  return {lang,text,labs,account,destinations};
}

/** Formatting helpers and async feedback must follow the live selection. */
export function currentLocale() { return language; }
