"use client";

import { useActionState } from "react";
import { Loader2, Play } from "lucide-react";
import { startExam } from "@/lib/actions/exam-session";
import type { FormState } from "@/lib/actions/helpers";
import { Alert } from "@/components/ui/alert";
import { SebKeyFields } from "@/components/exam/seb";

export function StartExamForm({
  examId,
  label,
  pendingLabel,
  note,
  errors,
}: {
  examId: string;
  label: string;
  pendingLabel: string;
  note?: string;
  errors: Record<string, string>;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(startExam, {});
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="examId" value={examId} />
      <SebKeyFields />
      {state.error ? <Alert>{errors[state.error] ?? errors.server}</Alert> : null}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-800 disabled:bg-brand-700/60"
        data-testid="start-exam"
      >
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Play className="size-4" aria-hidden />}
        {pending ? pendingLabel : label}
      </button>
      {note ? <p className="text-xs text-slate-600">{note}</p> : null}
    </form>
  );
}
