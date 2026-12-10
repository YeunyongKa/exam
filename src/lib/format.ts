import type { Locale } from "@/lib/i18n/dictionaries";

const TIME_ZONE = process.env.NEXT_PUBLIC_APP_TIME_ZONE || "Asia/Bangkok";

/** Formats a timestamp in the university's time zone (not the viewer's machine). */
export function formatDateTime(value: string | null | undefined, locale: Locale): string {
  if (!value) return "–";
  return new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: TIME_ZONE,
  }).format(new Date(value));
}
