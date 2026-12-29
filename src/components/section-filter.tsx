import Link from "next/link";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { NO_SECTION, type SectionCount } from "@/lib/sections";

/** Links that narrow a list to one section. Nothing is shown for a course without sections. */
export function SectionFilter({
  sections,
  current,
  href,
  labels,
}: {
  sections: SectionCount[];
  current: string | null;
  href: (section: string | null) => string;
  labels: Dictionary["sections"];
}) {
  if (current === null && !sections.some((s) => s.section !== null)) return null;
  const items = [
    { value: null as string | null, label: labels.all },
    ...sections.map((s) => ({
      value: s.section ?? NO_SECTION,
      label: `${s.section === null ? labels.none : t(labels.one, { section: s.section })} (${s.total})`,
    })),
  ];
  return (
    <nav aria-label={labels.title} className="flex flex-wrap items-center gap-2 text-sm" data-testid="section-filter">
      <span className="text-slate-600">{labels.title}:</span>
      {items.map((x) => (
        <Link
          key={x.value ?? "all"}
          href={href(x.value)}
          aria-current={x.value === current ? "true" : undefined}
          className={`rounded-md border px-2.5 py-1 ${
            x.value === current
              ? "border-brand-700 bg-brand-700 text-white"
              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          }`}
        >
          {x.label}
        </Link>
      ))}
    </nav>
  );
}
