"use client";

import { Check } from "lucide-react";
import { gradeSubmission } from "@/lib/actions/grading";
import { t } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { fieldError, useFormAction, type Messages } from "@/components/forms";

export type ManualGradeLabels = {
  score: string;
  outOf: string;
  note: string;
  notePlaceholder: string;
  save: string;
  saved: string;
  clearHint: string;
};

/** The teacher's score (and a note) for one answer. */
export function ManualGradeForm({
  examId,
  submissionId,
  maxScore,
  score,
  note,
  L,
  errors,
  compact = false,
}: {
  examId: string;
  submissionId: string;
  maxScore: number;
  score: number | null;
  note: string | null;
  L: ManualGradeLabels;
  errors: Messages;
  compact?: boolean;
}) {
  const { state, onSubmit, pending } = useFormAction(gradeSubmission);
  const err = fieldError(state, errors, "score");
  const id = (k: string) => `grade-${submissionId}-${k}`;
  return (
    <form onSubmit={onSubmit} className={compact ? "space-y-2" : "space-y-3"} noValidate data-testid="manual-grade-form">
      <input type="hidden" name="examId" value={examId} />
      <input type="hidden" name="submissionId" value={submissionId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm" htmlFor={id("score")}>
          <span className="block font-medium text-slate-700">{L.score}</span>
          <span className="mt-1 flex items-center gap-1.5">
            <input
              id={id("score")}
              name="score"
              inputMode="decimal"
              defaultValue={score ?? ""}
              className={`w-24 rounded-md border px-2 py-1.5 text-right tabular-nums ${err ? "border-red-500" : "border-slate-300"}`}
              aria-invalid={!!err}
              data-testid="manual-score"
            />
            <span className="text-slate-500">{t(L.outOf, { max: maxScore })}</span>
          </span>
        </label>
        <label className="min-w-48 flex-1 text-sm" htmlFor={id("note")}>
          <span className="block font-medium text-slate-700">{L.note}</span>
          <input
            id={id("note")}
            name="note"
            defaultValue={note ?? ""}
            maxLength={5000}
            placeholder={L.notePlaceholder}
            className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5"
          />
        </label>
        <Button type="submit" disabled={pending} className="!py-1.5" data-testid="manual-grade-save">
          <Check className="size-4" aria-hidden />
          {L.save}
        </Button>
      </div>
      {err ? (
        <p className="text-xs text-red-700" role="alert">
          {err}
        </p>
      ) : state.error ? (
        <p className="text-xs text-red-700" role="alert">
          {errors[state.error] ?? errors.server}
        </p>
      ) : state.ok ? (
        <p className="text-xs text-emerald-700" role="status" data-testid="manual-grade-saved">
          {L.saved}
        </p>
      ) : compact ? null : (
        <p className="text-xs text-slate-500">{L.clearHint}</p>
      )}
    </form>
  );
}
