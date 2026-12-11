"use client";

import { startTransition, useActionState } from "react";
import { RefreshCw } from "lucide-react";
import type { FormState } from "@/lib/actions/helpers";
import { regradeExamination, regradeSubmission } from "@/lib/actions/judge";
import { t } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";

type Labels = { regradeFailed: string; regradeAll: string; regradeOne: string; regradeDone: string; regradeMore: string };

function Result({ state, L, errors }: { state: FormState; L: Labels; errors: Record<string, string> }) {
  if (state.error) {
    return (
      <span role="alert" className="text-xs text-red-700">
        {errors[state.error] ?? errors.server}
      </span>
    );
  }
  if (state.ok && state.info) {
    return (
      <span role="status" className="text-xs text-slate-700" data-testid="regrade-result">
        {t(L.regradeDone, { graded: Number(state.info.graded ?? 0), failed: Number(state.info.failed ?? 0) })}
        {state.info.more ? ` · ${L.regradeMore}` : ""}
      </span>
    );
  }
  return null;
}

/** "Regrade failed" and "Regrade all" for one examination (25 per click). */
export function RegradeExamButtons({ examId, L, errors }: { examId: string; L: Labels; errors: Record<string, string> }) {
  const [state, dispatch, pending] = useActionState<FormState, FormData>(regradeExamination, {});
  const run = (scope: "failed" | "all") => {
    const fd = new FormData();
    fd.set("examId", examId);
    fd.set("scope", scope);
    // "Regrade all" continues after the last one graded by the previous click.
    if (scope === "all" && state.info?.after) fd.set("after", String(state.info.after));
    startTransition(() => dispatch(fd));
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" disabled={pending} onClick={() => run("failed")} data-testid="regrade-failed">
        <RefreshCw className={`size-4 ${pending ? "animate-spin" : ""}`} aria-hidden />
        {L.regradeFailed}
      </Button>
      <Button variant="ghost" disabled={pending} onClick={() => run("all")} data-testid="regrade-all">
        {L.regradeAll}
      </Button>
      <Result state={state} L={L} errors={errors} />
    </div>
  );
}

export function RegradeOneButton({ submissionId, L, errors }: { submissionId: string; L: Labels; errors: Record<string, string> }) {
  const [state, dispatch, pending] = useActionState<FormState, FormData>(regradeSubmission, {});
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="secondary"
        disabled={pending}
        onClick={() => {
          const fd = new FormData();
          fd.set("submissionId", submissionId);
          startTransition(() => dispatch(fd));
        }}
        data-testid="regrade-one"
      >
        <RefreshCw className={`size-4 ${pending ? "animate-spin" : ""}`} aria-hidden />
        {L.regradeOne}
      </Button>
      {state.error ? (
        <span role="alert" className="text-xs text-red-700">
          {errors[state.error] ?? errors.server}
        </span>
      ) : null}
    </div>
  );
}
