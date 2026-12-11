import type { Locale } from "@/lib/i18n/dictionaries";
import { APP_TIME_ZONE } from "@/lib/datetime";

/** Formats a timestamp in the university's time zone (not the viewer's machine). */
export function formatDateTime(value: string | null | undefined, locale: Locale): string {
  if (!value) return "–";
  return new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: APP_TIME_ZONE,
  }).format(new Date(value));
}
