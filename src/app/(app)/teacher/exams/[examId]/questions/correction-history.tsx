import { History } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { t, type Dictionary, type Locale } from "@/lib/i18n/dictionaries";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

type L = Dictionary["corrections"];

function clip(s: string, n = 120): string {
  const one = s.replace(/\n/g, " ⏎ ");
  return one.length > n ? `${one.slice(0, n)}…` : one;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** A short, readable summary of an answer key / test case snapshot. */
export function summarize(action: string, data: unknown, L: L): string {
  const d = obj(data);
  if (data === null || data === undefined) return "–";
  if (action === "full_credit_on" || action === "full_credit_off") {
    return d.full_credit ? L.fullCreditActive : "–";
  }
  if (action === "test_case_update" || action === "test_case_delete") {
    const weight = d.weight !== undefined ? ` · w=${Number(d.weight)}` : "";
    return `${t(L.testCaseN, { n: Number(d.position ?? 0) })}: ${clip(String(d.expected_output ?? ""))}${weight}`;
  }
  if (Array.isArray(d.correct)) {
    return d.correct.map((id) => (typeof id === "string" ? id.toUpperCase() : "?")).join(", ");
  }
  if (Array.isArray(d.blanks)) {
    return d.blanks
      .map((b, i) => `[${i + 1}] ${Array.isArray(b) ? b.join(" | ") : ""}`)
      .join("  ");
  }
  if (Array.isArray(d.outputs)) return d.outputs.map((o) => clip(String(o), 60)).join("  |  ");
  if (Array.isArray(d.lines)) return d.lines.join(", ");
  if (Array.isArray(d.order)) return clip(d.order.map(String).join(" ⏎ "));
  return "–";
}

/** History of answer key corrections of one question (or of the whole examination). */
export async function CorrectionHistory({
  examId,
  questionId,
  title,
  L,
  locale,
  showQuestion = false,
}: {
  examId: string;
  questionId?: string;
  title: string;
  L: L;
  locale: Locale;
  showQuestion?: boolean;
}) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("answer_key_correction_history", {
    p_examination_id: examId,
    ...(questionId ? { p_question_id: questionId } : {}),
  });
  if (error) console.error("[CorrectionHistory]", error.message);
  const rows = data ?? [];
  if (showQuestion && rows.length === 0) return null;

  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            <History className="size-4" aria-hidden />
            {title} ({rows.length})
          </span>
        }
      />
      <div className="p-5">
        {rows.length === 0 ? (
          <p className="text-sm text-slate-500">{L.historyEmpty}</p>
        ) : (
          <ol className="space-y-3" data-testid="correction-history">
            {rows.map((r) => (
              <li key={r.id} className="rounded-md border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={r.action === "full_credit_on" ? "green" : r.action === "test_case_delete" ? "red" : "amber"}>
                    {L.actions[r.action as keyof L["actions"]] ?? r.action}
                  </Badge>
                  {showQuestion && r.question_title ? <span className="font-medium">{r.question_title}</span> : null}
                  <span className="text-slate-500">
                    {formatDateTime(r.created_at, locale)} · {L.by} {r.corrected_by_name || L.unknownUser}
                  </span>
                </div>
                {r.reason ? <p className="mt-1 text-slate-800">“{r.reason}”</p> : null}
                {r.action === "answer_key" || r.action.startsWith("test_case") ? (
                  <dl className="mt-2 grid gap-1 font-mono text-xs sm:grid-cols-[auto_1fr] sm:gap-x-3">
                    <dt className="text-slate-500">{L.before}</dt>
                    <dd className="break-all text-slate-700">{summarize(r.action, r.before_data, L)}</dd>
                    <dt className="text-slate-500">{L.after}</dt>
                    <dd className="break-all text-slate-900">{summarize(r.action, r.after_data, L)}</dd>
                  </dl>
                ) : null}
                <p className="mt-2 text-xs text-slate-600">
                  {t(L.historyCounts, {
                    regraded: r.regraded_count,
                    changed: r.changed_count,
                    before: Number(r.total_before ?? 0),
                    after: Number(r.total_after ?? 0),
                  })}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Card>
  );
}
