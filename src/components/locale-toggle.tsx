import { Languages } from "lucide-react";
import { setLocale } from "@/lib/actions/auth";
import type { Locale } from "@/lib/i18n/dictionaries";

export function LocaleToggle({ locale, label, back }: { locale: Locale; label: string; back?: string }) {
  return (
    <form action={setLocale}>
      <input type="hidden" name="locale" value={locale === "th" ? "en" : "th"} />
      {back ? <input type="hidden" name="back" value={back} /> : null}
      <button
        type="submit"
        className="inline-flex items-center gap-1.5 rounded-md bg-sky-50 px-2.5 py-1.5 text-sm font-medium text-sky-800 ring-1 ring-inset ring-sky-200 hover:bg-sky-100"
      >
        <Languages className="size-4" aria-hidden />
        {label}
      </button>
    </form>
  );
}
