import { currentLocale, useLocale } from "@/navigation/locale";
import { messages, type Message } from "./messages";

export function translate(key: Message, values: Record<string, string | number> = {}, lang = currentLocale()) {
  return messages[lang][key].replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ""));
}

export function useCopy() {
  const {lang} = useLocale();
  return (key: Message, values?: Record<string, string | number>) => translate(key, values, lang);
}

export function failureMessage(error: string | undefined) {
  const message = error ?? "";
  return translate(message === "FILE_MISMATCH" ? "fileMismatch" :
    message === "ALREADY_QUEUED" ? "alreadyQueued" :
    /too large/i.test(message) ? "large" :
    /empty|positive integer/i.test(message) ? "emptyFile" :
    /fetch upload status|fetch file status/i.test(message) ? "checkFailed" :
    /network|fetch|connection|load failed|internet|timeout|timed out/i.test(message) ? "offline" :
    /storage|space/i.test(message) ? "quota" :
    /rate limit|too many/i.test(message) ? "rate" :
    /no longer allows/i.test(message) ? "guestClosed" : "failed");
}
