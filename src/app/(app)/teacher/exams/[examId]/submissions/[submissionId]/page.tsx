import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { isUuid } from "@/lib/actions/helpers";
import { formatDateTime } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { VerdictBadge } from "@/components/exam/judge-panel";
import { submissionStatusLabel } from "@/lib/exam/judge-types";
import { RegradeOneButton } from "../regrade-buttons";
import { LogicReview } from "@/components/exam/logic-review";
import { isLogicType, isManualType } from "@/lib/exam/logic";
import { ManualGradeForm } from "@/components/exam/manual-grade-form";

export const metadata = { title: "Submission" };
export const maxDuration = 60;

function Pre({ text, empty, tone = "plain" }: { text: string | null; empty: string; tone?: "plain" | "error" }) {
  return (
    <pre
      className={`max-h-56 overflow-auto rounded border px-2 py-1 font-mono text-xs whitespace-pre ${
        tone === "error" ? "border-red-200 bg-red-50 text-red-900" : "border-slate-200 bg-slate-50"
      }`}
    >
      {text ? text : <span className="text-slate-400 italic">{empty}</span>}
    </pre>
  );
}

/** One submission with its source code and the result of every test case (hidden included). */
export default async function SubmissionPage({
  params,
}: PageProps<"/teacher/exams/[examId]/submissions/[submissionId]">) {
  await requireRole("teacher", "admin");
  const { examId, submissionId } = await params;
  if (!isUuid(examId) || !isUuid(submissionId)) notFound();
  const { dict, locale } = await getDictionary();
  const L = dict.judge;
  const supabase = await createClient();

  // RLS: only teachers of the course (and admins) can read it.
  const { data: sub } = await supabase
    .from("submissions")
    .select(
      `id, session_id, question_id, language_key, source_code, answer, logic_feedback, status, submitted_at, graded_at,
       max_score, auto_score, manual_score, final_score, passed_count, total_count, review_status, review_note,
       question:examination_questions (position, title, question_type, content, full_credit),
       session:examination_sessions (examination_id, student:profiles (full_name, student_id)),
       language:programming_languages (name),
       grading_results (test_case_id, test_case_was_hidden, verdict, points_awarded, stdout, stderr,
                        compile_output, time_ms, memory_kb,
                        test_case:test_cases (position, input, expected_output, weight))`,
    )
    .eq("id", submissionId)
    .maybeSingle();
  if (!sub || sub.session?.examination_id !== examId) notFound();

  const { count } = await supabase
    .from("submissions")
    .select("id", { count: "exact", head: true })
    .eq("session_id", sub.session_id)
    .eq("question_id", sub.question_id);

  const logicType = sub.question && isLogicType(sub.question.question_type) ? sub.question.question_type : null;
  const { data: key } = logicType
    ? await supabase.from("question_answer_keys").select("answer_key").eq("question_id", sub.question_id).maybeSingle()
    : { data: null };

  const results = [...sub.grading_results].sort(
    (a, b) => (a.test_case?.position ?? 0) - (b.test_case?.position ?? 0),
  );
  const student = sub.session?.student;
  const manual = isManualType(logicType);
  const G = dict.grading;

  return (
    <div className="space-y-6">
      <Link
        href={`/teacher/exams/${examId}/submissions`}
        className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {L.submissionsTitle}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">
            {t(L.detailTitle, { name: student?.full_name ?? "–", n: sub.question?.position ?? "?" })}
          </h1>
          <p className="text-sm text-slate-600">
            {student?.student_id} · {sub.question?.title} ·{" "}
            {logicType
              ? dict.logic.typeShort[logicType]
              : `${L.language}: ${sub.language?.name ?? sub.language_key ?? "–"}`}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={sub.status === "graded" ? "green" : sub.status === "error" ? "red" : "slate"}>
              {submissionStatusLabel(L, sub.status)}
            </Badge>
            {sub.question?.full_credit ? <Badge tone="green">{dict.corrections.fullCreditActive}</Badge> : null}
            <span>{t(L.submittedAt, { time: formatDateTime(sub.submitted_at, locale) })}</span>
            {sub.graded_at ? <span className="text-slate-500">{t(L.gradedAt, { time: formatDateTime(sub.graded_at, locale) })}</span> : null}
            {count && count > 1 ? <span className="text-slate-500">· {t(L.olderSubmissions, { n: count })}</span> : null}
          </p>
        </div>
        {manual ? null : <RegradeOneButton submissionId={sub.id} L={L} errors={dict.errors} />}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs text-slate-500">{L.autoScore}</p>
          <p className="text-xl font-semibold tabular-nums" data-testid="auto-score">
            {sub.auto_score ?? "–"} <span className="text-sm font-normal text-slate-500">/ {Number(sub.max_score)}</span>
          </p>
          <p className="text-xs text-slate-500">
            {manual ? G.noAutoScore : t(L.passedOf, { passed: sub.passed_count, total: sub.total_count })}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500">{L.manualScore}</p>
          <p className="text-xl font-semibold tabular-nums" data-testid="manual-score-value">{sub.manual_score ?? "–"}</p>
          {manual && sub.manual_score === null ? <p className="text-xs font-medium text-amber-700">{G.stateWaiting}</p> : null}
        </Card>
        <Card className="p-4">
          <p className="text-xs text-slate-500">{L.finalScore}</p>
          <p className="text-xl font-semibold tabular-nums">{sub.final_score ?? "–"}</p>
        </Card>
      </div>

      <Card>
        <CardHeader title={manual ? G.gradeTitle : G.overrideTitle} />
        <div className="space-y-2 p-5">
          {manual ? null : <p className="text-sm text-slate-600">{G.overrideHint}</p>}
          <ManualGradeForm
            examId={examId}
            submissionId={sub.id}
            maxScore={Number(sub.max_score)}
            score={sub.manual_score === null ? null : Number(sub.manual_score)}
            note={sub.review_note}
            L={G.form}
            errors={dict.errors}
          />
        </div>
      </Card>

      {logicType ? (
        <Card>
          <CardHeader title={dict.logic.studentAnswer} />
          <div className="p-5" data-testid="logic-review">
            <LogicReview
              type={logicType}
              content={sub.question?.content}
              answerKey={key?.answer_key}
              answer={sub.answer}
              feedback={sub.logic_feedback}
              L={dict.logic}
            />
          </div>
        </Card>
      ) : (
      <>
      <Card>
        <CardHeader title={L.sourceCode} />
        <pre className="max-h-[32rem] overflow-auto bg-slate-900 p-4 font-mono text-xs text-slate-100" data-testid="source-code">
          {sub.source_code}
        </pre>
      </Card>

      <Card>
        <CardHeader title={L.caseResults} />
        <ul className="divide-y divide-slate-100" data-testid="case-results">
          {results.map((r, i) => (
            <li key={r.test_case_id ?? i} className="space-y-2 px-5 py-3">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">
                  {L.caseNo} {r.test_case?.position ?? "?"}
                </span>
                <Badge tone={r.test_case_was_hidden ? "violet" : "blue"}>{r.test_case_was_hidden ? L.hidden : L.public}</Badge>
                <VerdictBadge verdict={r.verdict} L={L} />
                <span className="text-slate-600">
                  {L.points}: {Number(r.points_awarded)}
                </span>
                <span className="ml-auto text-xs text-slate-500 tabular-nums">
                  {r.time_ms !== null ? t(L.time, { ms: r.time_ms }) : ""}
                  {r.memory_kb !== null ? ` · ${t(L.memory, { mb: (r.memory_kb / 1024).toFixed(1) })}` : ""}
                </span>
              </p>
              <details>
                <summary className="cursor-pointer text-xs text-brand-700">
                  {L.input} / {L.expected} / {L.yourOutput}
                </summary>
                <div className="mt-2 grid gap-2 md:grid-cols-3">
                  <div>
                    <p className="text-xs text-slate-500">{L.input}</p>
                    <Pre text={r.test_case?.input ?? null} empty={L.empty} />
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{L.expected}</p>
                    <Pre text={r.test_case?.expected_output ?? null} empty={L.empty} />
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{L.yourOutput}</p>
                    <Pre text={r.stdout} empty={L.empty} />
                  </div>
                </div>
                {r.stderr || r.compile_output ? (
                  <div className="mt-2">
                    <p className="text-xs text-slate-500">{L.stderr}</p>
                    <Pre text={[r.compile_output, r.stderr].filter(Boolean).join("\n")} empty={L.empty} tone="error" />
                  </div>
                ) : null}
              </details>
            </li>
          ))}
        </ul>
      </Card>
      </>
      )}
    </div>
  );
}
