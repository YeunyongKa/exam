"use client";

import { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, CircleAlert, Clock, Loader2, XCircle } from "lucide-react";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { submissionStatusLabel, type DisplayCase, type PublicCaseVerdict, type RunResult, type SubmissionView, type Verdict } from "@/lib/exam/judge-types";

type JL = Dictionary["judge"];

export function verdictLabel(L: JL, verdict: Verdict, custom = false): string {
  if (custom && verdict === "accepted") return L.verdicts.finished;
  return L.verdicts[verdict];
}

export function VerdictBadge({ verdict, L, custom = false }: { verdict: Verdict; L: JL; custom?: boolean }) {
  const ok = verdict === "accepted";
  const cls = ok
    ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
    : verdict === "wrong_answer"
      ? "bg-red-50 text-red-800 ring-red-200"
      : verdict === "internal_error"
        ? "bg-slate-100 text-slate-700 ring-slate-300"
        : "bg-amber-50 text-amber-900 ring-amber-200";
  const Icon = ok ? CheckCircle2 : verdict === "wrong_answer" ? XCircle : CircleAlert;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${cls}`} data-verdict={verdict}>
      <Icon className="size-3.5" aria-hidden />
      {verdictLabel(L, verdict, custom)}
    </span>
  );
}

function Stream({ label, text, L, tone = "plain" }: { label: string; text: string; L: JL; tone?: "plain" | "error" }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-slate-500">{label}</p>
      <pre
        className={`mt-0.5 max-h-48 overflow-auto rounded border px-2 py-1 font-mono text-xs whitespace-pre ${
          tone === "error" ? "border-red-200 bg-red-50 text-red-900" : "border-slate-200 bg-slate-50 text-slate-900"
        }`}
      >
        {text === "" ? <span className="text-slate-400 italic">{L.empty}</span> : text}
      </pre>
    </div>
  );
}

function limits(c: { timeMs: number | null; memoryKb: number | null }, L: JL) {
  const parts: string[] = [];
  if (c.timeMs !== null) parts.push(t(L.time, { ms: c.timeMs }));
  if (c.memoryKb !== null) parts.push(t(L.memory, { mb: (c.memoryKb / 1024).toFixed(1) }));
  return parts.join(" · ");
}

function CaseRow({ c, L, defaultOpen }: { c: DisplayCase; L: JL; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const custom = c.position === null;
  const title = custom ? L.customRun : c.hidden ? t(L.hiddenCase, { n: c.position! }) : t(L.sampleCase, { n: c.position! });
  return (
    <li className="rounded-md border border-slate-200 bg-white" data-testid="run-case">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm"
        aria-expanded={open}
      >
        {open ? <ChevronDown className="size-4 text-slate-400" aria-hidden /> : <ChevronRight className="size-4 text-slate-400" aria-hidden />}
        <span className="font-medium">{title}</span>
        <VerdictBadge verdict={c.verdict} L={L} custom={custom} />
        <span className="ml-auto text-xs text-slate-500 tabular-nums">{limits(c, L)}</span>
      </button>
      {open ? (
        <div className="grid gap-2 border-t border-slate-100 p-3 md:grid-cols-2">
          <Stream label={L.input} text={c.input} L={L} />
          {c.expected !== null ? <Stream label={L.expected} text={c.expected} L={L} /> : <div className="hidden md:block" />}
          <Stream label={L.yourOutput} text={c.stdout} L={L} />
          {c.compileOutput ? <Stream label={L.compileOutput} text={c.compileOutput} L={L} tone="error" /> : null}
          {c.stderr ? <Stream label={L.stderr} text={c.stderr} L={L} tone="error" /> : null}
        </div>
      ) : null}
    </li>
  );
}

/** Results of Run Code (or of a teacher's "check all test cases"). */
export function RunResults({
  result,
  L,
  errors,
}: {
  result: RunResult;
  L: JL;
  errors: Record<string, string>;
}) {
  if (!result.ok) {
    return (
      <p role="alert" className="flex items-center gap-1.5 text-sm text-red-700" data-testid="run-error">
        <CircleAlert className="size-4" aria-hidden />
        {errors[result.error] ?? errors.server}
      </p>
    );
  }
  if (result.cases.length === 0) return <p className="text-sm text-slate-600">{L.noSamples}</p>;
  const passed = result.cases.filter((c) => c.verdict === "accepted").length;
  // Open the first failing case, or the first case when everything passed.
  const firstFail = Math.max(0, result.cases.findIndex((c) => c.verdict !== "accepted"));
  return (
    <div data-testid="run-results">
      {result.kind !== "custom" ? (
        <p className="mb-2 text-sm font-medium" data-testid="run-summary">
          {t(L.passedOf, { passed, total: result.cases.length })}
          {result.kind === "all" && result.score !== undefined ? (
            <span className="ml-2 text-slate-600">· {t(L.scoreOf, { score: result.score, max: result.maxScore ?? 0 })}</span>
          ) : null}
        </p>
      ) : null}
      <ul className="space-y-1.5">
        {result.cases.map((c, i) => (
          <CaseRow key={i} c={c} L={L} defaultOpen={result.kind === "custom" || i === firstFail} />
        ))}
      </ul>
    </div>
  );
}

/** The final submission of a question as the student may see it. */
export function SubmissionSummary({
  submission,
  L,
  timeFmt,
}: {
  submission: SubmissionView | undefined;
  L: JL;
  timeFmt: Intl.DateTimeFormat;
}) {
  if (!submission) {
    return (
      <p className="text-sm text-slate-600" data-testid="submission-summary">
        {L.notSubmitted}
      </p>
    );
  }
  const s = submission;
  return (
    <div className="space-y-2 text-sm" data-testid="submission-summary" data-status={s.status}>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1 font-medium text-slate-900">
          <Clock className="size-4 text-slate-500" aria-hidden />
          {t(L.submittedAt, { time: timeFmt.format(new Date(s.submittedAt)) })}
        </span>
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
            s.status === "graded"
              ? "bg-emerald-50 text-emerald-800"
              : s.status === "error"
                ? "bg-red-50 text-red-800"
                : "bg-slate-100 text-slate-700"
          }`}
          data-testid="submission-status"
        >
          {submissionStatusLabel(L, s.status)}
        </span>
        {s.status === "graded" ? (
          s.scoresVisible && s.score !== null ? (
            <span className="font-semibold" data-testid="submission-score">
              {t(L.scoreOf, { score: s.score, max: s.maxScore })}
              {s.passed !== null && s.total !== null ? (
                <span className="ml-2 font-normal text-slate-600">({t(L.passedOf, { passed: s.passed, total: s.total })})</span>
              ) : null}
            </span>
          ) : (
            <span className="text-slate-500" data-testid="score-hidden">
              {L.scoreHidden}
            </span>
          )
        ) : null}
      </p>
      {s.status === "graded" && s.publicResults.length > 0 ? (
        <div>
          <p className="text-xs text-slate-500">{L.sampleResults}</p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {s.publicResults.map((r: PublicCaseVerdict) => (
              <li key={r.position} className="inline-flex items-center gap-1 text-xs">
                {t(L.sampleCase, { n: r.position })}
                <VerdictBadge verdict={r.verdict} L={L} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {s.status === "graded" ? <p className="text-xs text-slate-500">{L.hiddenNote}</p> : null}
    </div>
  );
}

export function Spinner() {
  return <Loader2 className="size-4 animate-spin" aria-hidden />;
}
