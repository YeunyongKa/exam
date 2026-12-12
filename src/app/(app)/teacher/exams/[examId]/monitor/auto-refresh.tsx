"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { t } from "@/lib/i18n/dictionaries";

/**
 * Re-renders the server page every 15 seconds while the box is ticked, so
 * the teacher sees new events during the examination without reloading.
 */
export function AutoRefresh({
  defaultOn,
  renderedAt,
  labels,
}: {
  defaultOn: boolean;
  /** Formatted time of the current render. */
  renderedAt: string;
  labels: { autoRefresh: string; refresh: string; updatedAt: string };
}) {
  const router = useRouter();
  const [on, setOn] = useState(defaultOn);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") startTransition(() => router.refresh());
    }, 15_000);
    return () => clearInterval(id);
  }, [on, router]);

  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label className="inline-flex items-center gap-1.5 text-slate-700">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} data-testid="auto-refresh" />
        {labels.autoRefresh}
      </label>
      <button
        type="button"
        onClick={() => startTransition(() => router.refresh())}
        className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-100"
      >
        <RefreshCw className={`size-3.5 ${pending ? "animate-spin" : ""}`} aria-hidden />
        {labels.refresh}
      </button>
      <span className="text-xs text-slate-500">{t(labels.updatedAt, { time: renderedAt })}</span>
    </div>
  );
}
