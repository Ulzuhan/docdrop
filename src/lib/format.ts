import { currentLocale } from "@/navigation/locale";
import { translate as t } from "./i18n";

export function formatBytes(bytes: number): string {
  const lang = currentLocale();
  const units = lang === "fr" ? ["o", "Ko", "Mo", "Go", "To"] : ["B", "KB", "MB", "GB", "TB"];
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 " + units[0];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** i;
  return value.toLocaleString(lang, { maximumFractionDigits: value >= 10 || !i ? 0 : 1 }) + " " + units[i];
}

export function formatRemaining(expiresAt: number, now: number): string {
  if (expiresAt <= now) return t("expired");
  const minutes = Math.max(1, Math.ceil((expiresAt - now) / 60000));
  if (minutes >= 1440) {
    const hours = Math.floor(minutes / 60) % 24;
    return Math.floor(minutes / 1440) + " " + t("day") + (hours ? " " + hours + " " + t("hour") : "");
  }
  if (minutes >= 60) return Math.floor(minutes / 60) + " " + t("hour") + (minutes % 60 ? " " + minutes % 60 + " min" : "");
  return minutes + " min";
}

export function formatAgo(timestamp: number, now: number) {
  const minutes = Math.floor((now - timestamp) / 60000);
  if (minutes < 1) return t("now");
  const time = minutes < 60 ? minutes + " min" : minutes < 1440 ?
    Math.floor(minutes / 60) + " " + t("hour") : Math.floor(minutes / 1440) + " " + t("day");
  return t("ago", {time});
}

export function formatDateTime(timestamp: number) {
  return new Intl.DateTimeFormat(currentLocale(), {dateStyle:"medium",timeStyle:"short"}).format(timestamp);
}

export function lifeElapsed(uploadedAt: number, expiresAt: number, now: number): number {
  const total = expiresAt - uploadedAt;
  return total <= 0 ? 1 : Math.min(1, Math.max(0, (now - uploadedAt) / total));
}

export function formatRate(bytesPerSecond: number) {
  return formatBytes(bytesPerSecond) + "/s";
}

export function formatEta(seconds: number) {
  if (seconds < 8) return t("few");
  return t("eta",{time:seconds < 60 ? Math.round(seconds) + " s" : formatRemaining(seconds * 1000,0)});
}

export function hoursLabel(hours: number) {
  return hours === 72 ? "3 " + t("day") : hours + " " + t("hour");
}
