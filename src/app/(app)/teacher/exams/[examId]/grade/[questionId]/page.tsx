import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { isUuid } from "@/lib/actions/helpers";
import { compareStudentIds } from "@/lib/export/scores";
import { gradingState } from "@/lib/exam/grading";
import { isLogicType, isManualType } from "@/lib/exam/logic";
import { SectionFilter } from "@/components/section-filter";
import { loadSectionCounts, loadStudentSections } from "@/lib/load-sections";
import { inSection, parseSectionParam } from "@/lib/sections";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Markdown } from "@/components/markdown";
import { LogicReview } from "@/components/exam/logic-review";
import { ManualGradeForm } from "@/components/exam/manual-grade-form";

export const metadata = { title: "Grading" };

/**
 * Every student's answer to one question, one after another, each with a
 * score box: the quick way to grade essays. Answers waiting for a score come
 * first. Row Level Security returns only examinations the teacher manages.
 */
export default async function GradeQuestionPage({ params, searchParams }: PageProps<"/teacher/exams/[examId]/grade/[questionId]">) {
  await requireRole("teacher", "admin");
  const { examId, questionId } = await params;
  const sp = await searchParams;
  const show = sp.show;
  const section = parseSectionParam(sp.section);
  const pageHref = (onlyWaiting: boolean, s: string | null) => {
    const qs = new URLSearchParams();
    if (onlyWaiting) qs.set("show", "waiting");
    if (s !== null) qs.set("section", s);
    return `/teacher/exams/${examId}/grade/${questionId}${qs.size ? `?${qs}` : ""}`;
  };
  if (!isUuid(examId) || !isUuid(questionId)) notFound();
  const { dict } = await getDictionary();
  const L = dict.grading;
  const supabase = await createClient();

  const [{ data: question }, { data: key }, { data: subs }] = await Promise.all([
    supabase
      .from("examination_questions")
      .select("id, position, title, description, max_score, question_type, content, examination:examinations (id, title, course_id)")
      .eq("id", questionId)
      .eq("examination_id", examId)
      .maybeSingle(),
    supabase.from("question_answer_keys").select("answer_key").eq("question_id", questionId).maybeSingle(),
    supabase
      .from("submissions")
      .select(
        "id, answer, logic_feedback, max_score, auto_score, manual_score, final_score, review_status, review_note, is_full_credit_placeholder, session:examination_sessions (student_id, student:profiles (full_name, student_id))",
      )
      .eq("question_id", questionId)
      .eq("is_final", true),
  ]);
  if (!question || !isLogicType(question.question_type)) notFound();
  const type = question.question_type;
  const courseId = question.examination?.course_id;
  if (!courseId) notFound();
  const [sectionCounts, sectionOf] = await Promise.all([
    loadSectionCounts(supabase, courseId),
    loadStudentSections(supabase, courseId),
  ]);
  const manual = isManualType(type);

  const rows = (subs ?? [])
    .filter((s) => inSection(sectionOf.get(s.session?.student_id ?? ""), section))
    .map((s) => ({ ...s, state: gradingState(s, manual) }))
    .sort((a, b) =>
      (a.state === "waiting" ? 0 : 1) - (b.state === "waiting" ? 0 : 1) ||
      compareStudentIds(a.session?.student?.student_id ?? "", b.session?.student?.student_id ?? ""),
    );
  const waiting = rows.filter((r) => r.state === "waiting").length;
  const visible = show === "waiting" ? rows.filter((r) => r.state === "waiting") : rows;

  return (
    <div className="space-y-6">
      <Link href={`/teacher/exams/${examId}/submissions`} className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {dict.judge.submissionsTitle}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">
          {t(L.title, { n: question.position })}: {question.title}
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <span>{dict.logic.typeShort[type]}</span>
          <span>· {t(dict.questions.points, { n: Number(question.max_score) })}</span>
          <Badge tone={waiting > 0 ? "amber" : "green"}>
            <span data-testid="waiting-count">{waiting > 0 ? t(L.waitingCount, { n: waiting }) : L.allGraded}</span>
          </Badge>
          <span>· {t(L.answerCount, { n: rows.length })}</span>
        </p>
        <p className="mt-2 flex gap-3 text-sm">
          <Link
            href={pageHref(false, section)}
            className={show === "waiting" ? "text-brand-700 hover:underline" : "font-semibold"}
          >
            {L.showAll}
          </Link>
          <Link
            href={pageHref(true, section)}
            className={show === "waiting" ? "font-semibold" : "text-brand-700 hover:underline"}
          >
            {L.showWaiting}
          </Link>
        </p>
      </div>
      <SectionFilter
        sections={sectionCounts}
        current={section}
        href={(s) => pageHref(show === "waiting", s)}
        labels={dict.sections}
      />

      <Card className="p-5">
        <details>
          <summary className="cursor-pointer text-sm font-medium">{L.questionText}</summary>
          <Markdown className="mt-3 text-slate-800">{question.description || "–"}</Markdown>
        </details>
      </Card>

      {visible.length === 0 ? (
        <p className="text-sm text-slate-600">{rows.length === 0 ? L.noAnswers : L.nothingWaiting}</p>
      ) : (
        <ol className="space-y-4" data-testid="grade-list">
          {visible.map((r, i) => (
            <li key={r.id} data-testid="grade-item">
              <Card className="space-y-4 p-5">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-slate-400 tabular-nums">{i + 1}.</span>
                  <span className="font-mono">{r.session?.student?.student_id ?? "–"}</span>
                  <span className="font-medium">{r.session?.student?.full_name ?? "–"}</span>
                  <Badge tone={r.state === "waiting" ? "amber" : r.state === "graded" ? "green" : "slate"}>
                    {r.state === "waiting" ? L.stateWaiting : r.state === "graded" ? L.stateGraded : L.stateAuto}
                  </Badge>
                  {r.is_full_credit_placeholder ? <Badge tone="green">{dict.corrections.fullCreditActive}</Badge> : null}
                  <span className="ml-auto text-slate-600 tabular-nums">
                    {L.finalScore}: <span className="font-semibold text-slate-900">{r.final_score ?? "–"}</span> / {Number(r.max_score)}
                  </span>
                  <Link href={`/teacher/exams/${examId}/submissions/${r.id}`} className="text-xs text-brand-700 hover:underline">
                    {L.details}
                  </Link>
                </div>
                <LogicReview
                  type={type}
                  content={question.content}
                  answerKey={key?.answer_key}
                  answer={r.answer}
                  feedback={r.logic_feedback}
                  L={dict.logic}
                />
                <ManualGradeForm
                  examId={examId}
                  submissionId={r.id}
                  maxScore={Number(r.max_score)}
                  score={r.manual_score === null ? null : Number(r.manual_score)}
                  note={r.review_note}
                  L={L.form}
                  errors={dict.errors}
                  compact
                />
              </Card>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
