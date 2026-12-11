import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { isUuid } from "@/lib/actions/helpers";
import { deleteQuestion, deleteTestCase } from "@/lib/actions/exams";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { ActionButton } from "@/components/forms";
import { QuestionForm, TestCaseForm } from "./question-forms";

function preview(text: string, empty: string) {
  const line = text.split("\n").slice(0, 2).join(" ⏎ ");
  return line.length > 0 ? (line.length > 60 ? `${line.slice(0, 60)}…` : line) : empty;
}

/** Shared by /questions/new and /questions/[questionId]. */
export async function QuestionPage({ examId, questionId }: { examId: string; questionId?: string }) {
  await requireRole("teacher", "admin");
  if (!isUuid(examId) || (questionId !== undefined && !isUuid(questionId))) notFound();
  const { dict } = await getDictionary();
  const supabase = await createClient();

  const [{ data: exam }, { data: question }, { data: locked }] = await Promise.all([
    supabase
      .from("examinations")
      .select("id, title, examination_languages (language_key, language:programming_languages (key, name, default_template, sort_order))")
      .eq("id", examId)
      .maybeSingle(),
    questionId
      ? supabase
          .from("examination_questions")
          .select("*, test_cases (id, position, input, expected_output, is_hidden, weight, note)")
          .eq("id", questionId)
          .eq("examination_id", examId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.rpc("examination_is_locked", { p_examination_id: examId }),
  ]);
  if (!exam || (questionId && !question)) notFound();

  const isLocked = locked === true;
  const languages = exam.examination_languages
    .flatMap((l) => (l.language ? [l.language] : []))
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((l) => ({ key: l.key, name: l.name, template: l.default_template }));
  const cases = [...(question?.test_cases ?? [])].sort((a, b) => a.position - b.position);
  const confirm = { prompt: dict.common.confirm, yes: dict.common.yes, cancel: dict.common.cancel };

  return (
    <div className="space-y-6">
      <Link href={`/teacher/exams/${examId}`} className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {exam.title}
      </Link>
      {isLocked ? <Alert>{dict.exams.locked}</Alert> : null}

      <Card>
        <CardHeader
          title={question ? `${dict.questions.edit}: ${question.title}` : dict.questions.newTitle}
          action={
            question && !isLocked ? (
              <ActionButton
                action={deleteQuestion}
                fields={{ examId, questionId: question.id, redirect: "exam" }}
                label={dict.questions.delete}
                variant="ghost"
                size="sm"
                confirm={confirm}
                errors={dict.errors}
              />
            ) : null
          }
        />
        <div className="p-5">
          <QuestionForm
            examId={examId}
            question={
              question
                ? {
                    id: question.id,
                    title: question.title,
                    description: question.description,
                    maxScore: Number(question.max_score),
                    timeLimitMs: question.time_limit_ms,
                    memoryLimitMb: Math.round(question.memory_limit_kb / 1024),
                    scoringMode: question.scoring_mode,
                    comparisonMode: question.comparison_mode,
                    starterCode: (question.starter_code ?? {}) as Record<string, string>,
                  }
                : undefined
            }
            languages={languages}
            locked={isLocked}
            labels={dict.questions}
            errors={dict.errors}
          />
        </div>
      </Card>

      {question ? (
        <Card>
          <CardHeader title={`${dict.testCases.title} (${cases.length})`} />
          <div className="space-y-4 p-5">
            <p className="text-sm text-slate-600">{dict.testCases.hint}</p>
            {cases.length > 0 ? (
              <ul className="space-y-2">
                {cases.map((c, i) => (
                  <li key={c.id} className="rounded-md border border-slate-200">
                    <details>
                      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 px-4 py-2">
                        <span className="font-medium">{t(dict.testCases.case, { n: i + 1 })}</span>
                        <Badge tone={c.is_hidden ? "violet" : "green"}>
                          {c.is_hidden ? dict.testCases.hiddenBadge : dict.testCases.publicBadge}
                        </Badge>
                        <span className="text-xs text-slate-500">
                          {dict.testCases.weight} {Number(c.weight)}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-mono text-xs text-slate-500">
                          {preview(c.input, dict.testCases.empty)} → {preview(c.expected_output, dict.testCases.empty)}
                        </span>
                        <span className="text-sm text-brand-700">{dict.common.edit}</span>
                      </summary>
                      <div className="space-y-3 border-t border-slate-200 bg-slate-50 p-4">
                        <TestCaseForm
                          examId={examId}
                          questionId={question.id}
                          testCase={{
                            id: c.id,
                            input: c.input,
                            expectedOutput: c.expected_output,
                            isHidden: c.is_hidden,
                            weight: Number(c.weight),
                            note: c.note,
                          }}
                          locked={isLocked}
                          labels={dict.testCases}
                          errors={dict.errors}
                        />
                        {!isLocked ? (
                          <ActionButton
                            action={deleteTestCase}
                            fields={{ examId, testCaseId: c.id }}
                            label={dict.testCases.delete}
                            variant="ghost"
                            size="sm"
                            confirm={confirm}
                            errors={dict.errors}
                          />
                        ) : null}
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-amber-700">{dict.testCases.none}</p>
            )}
            {!isLocked ? (
              <div className="rounded-md border border-dashed border-slate-300 p-4">
                <h3 className="mb-3 text-sm font-semibold">{dict.testCases.add}</h3>
                <TestCaseForm
                  examId={examId}
                  questionId={question.id}
                  locked={isLocked}
                  labels={dict.testCases}
                  errors={dict.errors}
                />
              </div>
            ) : null}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
