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
import { LogicQuestionForm } from "./logic-question-form";
import { parseDifficulty } from "@/lib/exam/randomize";
import {
  authoringFromStored,
  GENERAL_TYPES,
  isLogicType,
  isManualType,
  isProgrammingType,
  parseContent,
  PROGRAMMING_TYPES,
  type QuestionType,
} from "@/lib/exam/logic";
import { correctionDefaults } from "@/lib/exam/answer-key-correction";
import { FullCreditForm, LogicKeyCorrectionForm, TestCaseCorrectionForm } from "./answer-key-correction";
import { CorrectionHistory } from "./correction-history";

function preview(text: string, empty: string) {
  const line = text.split("\n").slice(0, 2).join(" ⏎ ");
  return line.length > 0 ? (line.length > 60 ? `${line.slice(0, 60)}…` : line) : empty;
}

/** Shared by /questions/new and /questions/[questionId]. */
export async function QuestionPage({
  examId,
  questionId,
  newType = "multiple_choice",
}: {
  examId: string;
  questionId?: string;
  newType?: QuestionType;
}) {
  await requireRole("teacher", "admin");
  if (!isUuid(examId) || (questionId !== undefined && !isUuid(questionId))) notFound();
  const { dict, locale } = await getDictionary();
  const supabase = await createClient();

  const [{ data: exam }, { data: question }, { data: locked }, { data: answerKey }, { data: allLanguages }] = await Promise.all([
    supabase
      .from("examinations")
      .select(
        "id, title, examination_questions (question_type), examination_languages (language_key, language:programming_languages (key, name, default_template, sort_order))",
      )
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
    questionId
      ? supabase.from("question_answer_keys").select("answer_key").eq("question_id", questionId).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from("programming_languages").select("name, sort_order").eq("is_enabled", true).order("sort_order"),
  ]);
  if (!exam || (questionId && !question)) notFound();

  const isLocked = locked === true;
  const languages = exam.examination_languages
    .flatMap((l) => (l.language ? [l.language] : []))
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((l) => ({ key: l.key, name: l.name, template: l.default_template }));
  const cases = [...(question?.test_cases ?? [])].sort((a, b) => a.position - b.position);
  const confirm = { prompt: dict.common.confirm, yes: dict.common.yes, cancel: dict.common.cancel };
  const type: QuestionType = question ? question.question_type : newType;
  const logicType = isLogicType(type) ? type : null;
  const stored = logicType && question ? authoringFromStored(logicType, question.content, answerKey?.answer_key) : null;
  // Code-reading types stay folded away until the exam uses one.
  const showProgramming =
    isProgrammingType(type) ||
    exam.examination_languages.length > 0 ||
    exam.examination_questions.some((q) => isProgrammingType(q.question_type));
  const typeLink = (qt: QuestionType) => (
    <Link
      key={qt}
      href={`/teacher/exams/${examId}/questions/new?type=${qt}`}
      role="tab"
      aria-selected={qt === type}
      className={`rounded-md border px-3 py-1.5 text-sm ${
        qt === type
          ? "border-brand-700 bg-brand-700 text-white"
          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
      }`}
      data-testid={`type-${qt}`}
    >
      {dict.logic.types[qt]}
    </Link>
  );

  return (
    <div className="space-y-6">
      <Link href={`/teacher/exams/${examId}`} className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {exam.title}
      </Link>
      {isLocked ? <Alert>{dict.exams.locked}</Alert> : null}
      {type === "code" && languages.length === 0 ? <Alert>{dict.exams.noLanguagesForCode}</Alert> : null}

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
        <div className="space-y-4 p-5">
          {question ? (
            <p className="text-sm text-slate-600">
              {dict.logic.typeLabel}: <span className="font-medium text-slate-900">{dict.logic.types[type]}</span>
            </p>
          ) : (
            <div className="space-y-3">
              <p className="text-sm font-medium text-slate-700">{dict.logic.typeLabel}</p>
              <div>
                <p className="mb-1.5 text-xs text-slate-500">{dict.logic.generalGroup}</p>
                <div className="flex flex-wrap gap-2" role="tablist">
                  {GENERAL_TYPES.map(typeLink)}
                </div>
              </div>
              <details open={showProgramming} className="group">
                <summary className="cursor-pointer text-xs text-slate-500 hover:text-slate-700" data-testid="programming-types">
                  {dict.logic.programmingGroup}
                </summary>
                <div className="mt-1.5 flex flex-wrap gap-2" role="tablist">
                  {PROGRAMMING_TYPES.map(typeLink)}
                </div>
              </details>
              <p className="text-xs text-slate-500">{dict.logic.typeHint}</p>
            </div>
          )}
          {logicType ? (
            <LogicQuestionForm
              key={logicType}
              examId={examId}
              type={logicType}
              question={
                question && stored
                  ? {
                      id: question.id,
                      title: question.title,
                      description: question.description,
                      maxScore: Number(question.max_score),
                      scoringMode: question.scoring_mode,
                      comparisonMode: question.comparison_mode,
                      ...stored,
                    }
                  : undefined
              }
              languageNames={(allLanguages ?? []).map((l) => l.name)}
              locked={isLocked}
              labels={dict.questions}
              logicLabels={dict.logic}
              errors={dict.errors}
              difficulty={{ value: parseDifficulty(question?.difficulty), labels: dict.randomize }}
            />
          ) : (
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
            difficulty={{ value: parseDifficulty(question?.difficulty), labels: dict.randomize }}
          />
          )}
        </div>
      </Card>

      {question && isLocked ? (
        <Card>
          <CardHeader
            title={dict.corrections.title}
            action={question.full_credit ? <Badge tone="green">{dict.corrections.fullCreditActive}</Badge> : null}
          />
          <div className="space-y-6 p-5">
            <p className="text-sm text-slate-600">{dict.corrections.intro}</p>
            {logicType && isManualType(logicType) ? (
              <p className="text-sm text-slate-600">
                {dict.grading.essayCorrectionHint}{" "}
                <Link href={`/teacher/exams/${examId}/grade/${question.id}`} className="text-brand-700 hover:underline">
                  {dict.grading.gradeLink} →
                </Link>
              </p>
            ) : logicType ? (
              <LogicKeyCorrectionForm
                examId={examId}
                questionId={question.id}
                content={parseContent(logicType, question.content)}
                defaults={correctionDefaults(logicType, question.content, answerKey?.answer_key)}
                L={dict.corrections}
                errors={dict.errors}
              />
            ) : (
              <p className="text-sm text-slate-600">{dict.corrections.testCaseHint}</p>
            )}
            <div className="space-y-2 border-t border-slate-200 pt-4">
              <h3 className="text-sm font-semibold">{dict.corrections.fullCreditTitle}</h3>
              <FullCreditForm
                examId={examId}
                questionId={question.id}
                active={question.full_credit}
                L={dict.corrections}
                errors={dict.errors}
              />
            </div>
          </div>
        </Card>
      ) : null}

      {question && !logicType ? (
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
                        {isLocked ? (
                          <TestCaseCorrectionForm
                            examId={examId}
                            questionId={question.id}
                            testCase={{
                              id: c.id,
                              position: i + 1,
                              expectedOutput: c.expected_output,
                              weight: Number(c.weight),
                            }}
                            L={dict.corrections}
                            labels={dict.testCases}
                            errors={dict.errors}
                          />
                        ) : null}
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
              <p className="text-sm font-medium text-red-700">{dict.testCases.none}</p>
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

      {question && isLocked ? (
        <CorrectionHistory
          examId={examId}
          questionId={question.id}
          title={dict.corrections.history}
          L={dict.corrections}
          locale={locale}
        />
      ) : null}
    </div>
  );
}
