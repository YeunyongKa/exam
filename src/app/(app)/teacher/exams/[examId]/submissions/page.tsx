import Link from "next/link";
import { perStudentMaxScore } from "@/lib/exam/randomize";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, CircleAlert } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { isUuid } from "@/lib/actions/helpers";
import { formatDateTime } from "@/lib/format";
import { sessionIsRunning } from "@/lib/exam/workspace";
import { judge0About } from "@/lib/judge0/client";
import { SectionFilter } from "@/components/section-filter";
import { loadSectionCounts, loadStudentSections } from "@/lib/load-sections";
import { inSection, parseSectionParam } from "@/lib/sections";
import { Card } from "@/components/ui/card";
import { RegradeExamButtons } from "./regrade-buttons";
import { CorrectionHistory } from "../questions/correction-history";
import { isManualType } from "@/lib/exam/logic";

export const metadata = { title: "Grading results" };
// "Regrade" runs on Judge0 inside the Server Action request.
export const maxDuration = 300;

async function judgeStatus(): Promise<{ ok: true; version: string } | { ok: false; error: string }> {
  try {
    const about = await judge0About();
    return { ok: true, version: about.version ?? "?" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Final submission of every student for each question (Phase 4). Row Level
 * Security returns only examinations the teacher manages. The full results
 * dashboard, manual review and Excel export come in Phase 7.
 */
export default async function SubmissionsPage({ params, searchParams }: PageProps<"/teacher/exams/[examId]/submissions">) {
  await requireRole("teacher", "admin");
  const { examId } = await params;
  if (!isUuid(examId)) notFound();
  const section = parseSectionParam((await searchParams).section);
  const { dict, locale } = await getDictionary();
  const L = dict.judge;
  const supabase = await createClient();

  const { data: exam } = await supabase
    .from("examinations")
    .select(
      "id, course_id, title, status, end_at, examination_questions (id, position, title, max_score, question_type, draw_group_id), examination_question_groups (id, draw_count)",
    )
    .eq("id", examId)
    .maybeSingle();
  if (!exam) notFound();
  const questions = [...exam.examination_questions].sort((a, b) => a.position - b.position);
  // Same for every student, also when each one gets their own questions.
  const maxTotal = perStudentMaxScore(questions, exam.examination_question_groups);
  const hasCode = questions.some((q) => q.question_type === "code");
  const manualIds = new Set(questions.filter((q) => isManualType(q.question_type)).map((q) => q.id));
  const G = dict.grading;

  const [{ data: sessions }, judge, sectionCounts, sectionOf] = await Promise.all([
    supabase
      .from("examination_sessions")
      .select(
        `id, student_id, status, deadline_at, extra_seconds, submitted_at, student:profiles (full_name, student_id),
         submissions (id, question_id, status, final_score, manual_score, max_score, passed_count, total_count, is_final),
         examination_session_questions (question_id)`,
      )
      .eq("examination_id", examId)
      .eq("submissions.is_final", true),
    hasCode ? judgeStatus() : Promise.resolve(null),
    loadSectionCounts(supabase, exam.course_id),
    loadStudentSections(supabase, exam.course_id),
  ]);
  const waitingByQ = new Map<string, number>();
  for (const s of sessions ?? []) {
    for (const x of s.submissions) {
      if (x.is_final && manualIds.has(x.question_id) && x.manual_score === null) {
        waitingByQ.set(x.question_id, (waitingByQ.get(x.question_id) ?? 0) + 1);
      }
    }
  }
  const rows = (sessions ?? []).filter((s) => inSection(sectionOf.get(s.student_id), section)).sort((a, b) =>
    (a.student?.student_id ?? "").localeCompare(b.student?.student_id ?? ""),
  );
  const ws = dict.examWorkspace;
  const sessionLabel: Record<string, string> = {
    in_progress: ws.sessionInProgress,
    submitted: ws.sessionSubmitted,
    auto_submitted: ws.sessionAutoSubmitted,
    terminated: ws.sessionTerminated,
  };

  return (
    <div className="space-y-6">
      <Link href={`/teacher/exams/${examId}`} className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {exam.title}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{L.submissionsTitle}</h1>
          {judge ? (
          <p className="mt-1 flex items-center gap-1.5 text-sm" data-testid="judge-status">
            <span className="text-slate-600">{L.judgeStatus}:</span>
            {judge.ok ? (
              <span className="inline-flex items-center gap-1 text-emerald-700">
                <CheckCircle2 className="size-4" aria-hidden />
                {t(L.judgeOk, { version: judge.version })}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-red-700" title={judge.error}>
                <CircleAlert className="size-4" aria-hidden />
                {L.judgeDown} ({judge.error})
              </span>
            )}
          </p>
          ) : null}
          {manualIds.size > 0 ? (
            <ul className="mt-3 space-y-1 text-sm" data-testid="essay-links">
              {questions
                .filter((q) => manualIds.has(q.id))
                .map((q) => {
                  const n = waitingByQ.get(q.id) ?? 0;
                  return (
                    <li key={q.id}>
                      <Link href={`/teacher/exams/${examId}/grade/${q.id}`} className="text-brand-700 hover:underline">
                        {t(G.gradeQuestion, { n: q.position, title: q.title })}
                      </Link>{" "}
                      <span className={n > 0 ? "font-medium text-amber-700" : "text-emerald-700"}>
                        ({n > 0 ? t(G.waitingCount, { n }) : G.allGraded})
                      </span>
                    </li>
                  );
                })}
            </ul>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-2">
          <Link href={`/teacher/exams/${examId}/monitor`} className="text-sm text-brand-700 hover:underline" data-testid="monitor-link">
            {dict.monitor.link} →
          </Link>
          <RegradeExamButtons examId={examId} L={L} errors={dict.errors} />
        </div>
      </div>

      <SectionFilter
        sections={sectionCounts}
        current={section}
        href={(s) => `/teacher/exams/${examId}/submissions${s === null ? "" : `?section=${encodeURIComponent(s)}`}`}
        labels={dict.sections}
      />

      <Card className="overflow-x-auto">
        {rows.length === 0 ? (
          <p className="p-5 text-sm text-slate-600">{L.noSessions}</p>
        ) : (
          <table className="min-w-full text-sm" data-testid="submissions-table">
            <thead className="bg-slate-50 text-left text-xs text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">{L.studentId}</th>
                <th className="px-4 py-2 font-medium">{L.student}</th>
                <th className="px-4 py-2 font-medium">{L.sessionStatus}</th>
                {questions.map((q, i) => (
                  <th key={q.id} className="px-4 py-2 text-center font-medium" title={q.title}>
                    {t(ws.question, { n: i + 1 })}
                    <span className="block font-normal text-slate-400">/{Number(q.max_score)}</span>
                  </th>
                ))}
                <th className="px-4 py-2 text-right font-medium">
                  {L.total}
                  <span className="block font-normal text-slate-400">/{maxTotal}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((s) => {
                const byQ = new Map(s.submissions.filter((x) => x.is_final).map((x) => [x.question_id, x]));
                // Questions this student got (all of them when the exam is not drawn per student).
                const own = s.examination_session_questions.length
                  ? new Set(s.examination_session_questions.map((x) => x.question_id))
                  : null;
                const total = [...byQ.values()].reduce((sum, x) => sum + Number(x.final_score ?? 0), 0);
                return (
                  <tr key={s.id} data-testid="submission-row">
                    <td className="px-4 py-2 font-mono">{s.student?.student_id ?? "–"}</td>
                    <td className="px-4 py-2">
                      {s.student?.full_name ?? "–"}
                      {sectionOf.get(s.student_id) ? (
                        <span className="block text-xs text-slate-500">
                          {t(dict.sections.one, { section: sectionOf.get(s.student_id)! })}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2 text-slate-600" data-testid="session-status">
                      {s.status === "in_progress" && !sessionIsRunning(s, exam)
                        ? ws.timeUp
                        : (sessionLabel[s.status] ?? s.status)}
                      {s.status === "submitted" && s.submitted_at ? (
                        <span className="block text-xs text-slate-400">{formatDateTime(s.submitted_at, locale)}</span>
                      ) : null}
                    </td>
                    {questions.map((q) => {
                      const sub = byQ.get(q.id);
                      if (own && !own.has(q.id) && !sub) {
                        return (
                          <td
                            key={q.id}
                            className="bg-slate-50 px-4 py-2 text-center text-slate-300"
                            title={dict.randomize.notAssigned}
                            data-testid="not-assigned"
                          >
                            ·
                          </td>
                        );
                      }
                      if (!sub) return <td key={q.id} className="px-4 py-2 text-center text-slate-400">–</td>;
                      const waiting = manualIds.has(q.id) && sub.manual_score === null;
                      return (
                        <td key={q.id} className="px-4 py-2 text-center">
                          <Link
                            href={`/teacher/exams/${examId}/submissions/${sub.id}`}
                            className={`inline-block rounded px-1.5 py-0.5 hover:underline ${
                              waiting
                                ? "bg-amber-50 text-amber-800"
                                : sub.status === "error"
                                ? "bg-red-50 text-red-800"
                                : sub.status === "graded"
                                  ? "text-slate-900"
                                  : "bg-slate-100 text-slate-600"
                            }`}
                            data-testid="submission-cell"
                          >
                            {waiting ? (
                              G.stateWaiting
                            ) : sub.status === "graded" ? (
                              <>
                                <span className="font-semibold tabular-nums">{Number(sub.final_score ?? 0)}</span>
                                {manualIds.has(q.id) ? null : (
                                  <span className="ml-1 text-xs text-slate-500">
                                    ({sub.passed_count}/{sub.total_count})
                                  </span>
                                )}
                              </>
                            ) : sub.status === "error" ? (
                              L.statusError.split(" (")[0]
                            ) : sub.status === "grading" ? (
                              L.statusGrading
                            ) : (
                              L.statusPending
                            )}
                          </Link>
                        </td>
                      );
                    })}
                    <td className="px-4 py-2 text-right font-semibold tabular-nums">{total}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>

      <CorrectionHistory
        examId={examId}
        title={dict.corrections.examHistory}
        L={dict.corrections}
        locale={locale}
        showQuestion
      />
    </div>
  );
}
