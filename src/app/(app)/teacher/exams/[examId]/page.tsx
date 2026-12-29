import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowUp, ClipboardCheck, Dices, Eye, Library, Lock, Pencil, Plus, Trash2, ShieldAlert } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { formatDateTime } from "@/lib/format";
import { APP_TIME_ZONE, isoToZonedInput } from "@/lib/datetime";
import { isUuid } from "@/lib/actions/helpers";
import { availableStatusActions } from "@/lib/validation/exams";
import { changeExamStatus, deleteExam, deleteQuestion, moveQuestion } from "@/lib/actions/exams";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { buttonClass } from "@/components/ui/button";
import { ActionButton } from "@/components/forms";
import { EXAM_STATUS_TONE } from "@/components/exam-status";
import { loadSectionCounts } from "@/lib/load-sections";
import { ExamForm } from "../exam-form";
import { DeleteArchivedExamForm } from "./delete-archived-form";
import { DuplicateExamForm } from "./duplicate-form";
import { SebSettingsForm } from "./seb-settings-form";
import { SaveToBankForm } from "@/app/(app)/teacher/bank/forms";
import { loadBankCategories } from "@/app/(app)/teacher/bank/data";
import { deleteGroup } from "@/lib/actions/randomize";
import { GroupCountForm, QuestionOrderForm } from "@/components/randomize-forms";
import { DifficultyBadge } from "@/components/difficulty";
import {
  isDifficulty,
  isQuestionOrder,
  perStudentMaxScore,
  perStudentQuestionCount,
  type QuestionOrder,
} from "@/lib/exam/randomize";

export default async function ExamPage({ params }: PageProps<"/teacher/exams/[examId]">) {
  const user = await requireRole("teacher", "admin");
  const { examId } = await params;
  if (!isUuid(examId)) notFound();
  const { dict, locale } = await getDictionary();
  const supabase = await createClient();

  const { data: exam } = await supabase
    .from("examinations")
    .select(
      `*, course:courses (id, code, name),
       examination_languages (language_key),
       examination_questions (id, position, title, max_score, question_type, difficulty, draw_group_id, test_cases (is_hidden)),
       examination_question_groups (id, label, draw_count, created_at)`,
    )
    .eq("id", examId)
    .maybeSingle();
  if (!exam || !exam.course) notFound();

  // RLS: only teachers of the course can read the SEB settings.
  const { data: sebRow } = await supabase
    .from("examination_seb_settings")
    .select("quit_password, config_key_hashes, browser_exam_keys")
    .eq("examination_id", examId)
    .maybeSingle();

  const [{ data: languages }, { data: problems }, { data: locked }, bank, { count: startedCount }, courseSections] = await Promise.all([
    supabase.from("programming_languages").select("key, name").eq("is_enabled", true).order("sort_order"),
    supabase.rpc("examination_publish_problems", { p_examination_id: examId }),
    supabase.rpc("examination_is_locked", { p_examination_id: examId }),
    loadBankCategories(supabase, user.id),
    supabase
      .from("examination_sessions")
      .select("id", { count: "exact", head: true })
      .eq("examination_id", examId),
    loadSectionCounts(supabase, exam.course_id),
  ]);

  const questions = [...exam.examination_questions].sort((a, b) => a.position - b.position);
  const groups = [...exam.examination_question_groups].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const groupName = new Map(
    groups.map((g, i) => [g.id, g.label || t(dict.randomize.groupUnnamed, { n: i + 1 })]),
  );
  const totalScore = perStudentMaxScore(questions, groups);
  const perStudentCount = perStudentQuestionCount(questions, groups);
  const questionOrder: QuestionOrder = isQuestionOrder(exam.question_order) ? exam.question_order : "fixed";
  const randomized = groups.length > 0 || questionOrder !== "fixed";
  const actions = availableStatusActions(exam.status);
  const confirm = { prompt: dict.common.confirm, yes: dict.common.yes, cancel: dict.common.cancel };
  const isLocked = locked === true;
  const showProblems = (exam.status === "draft" || exam.status === "closed") && (problems?.length ?? 0) > 0;

  return (
    <div className="space-y-6">
      <Link
        href={`/teacher/courses/${exam.course.id}`}
        className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {exam.course.code} {exam.course.name}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
            {exam.title}
            <Badge tone={EXAM_STATUS_TONE[exam.status]}>{dict.dashboard.status[exam.status]}</Badge>
            {exam.sections ? (
              <Badge tone="violet">{t(dict.sections.only, { list: exam.sections.join(", ") })}</Badge>
            ) : null}
            {isLocked ? (
              <Badge tone="amber">
                <Lock className="mr-1 size-3" aria-hidden />
                {dict.exams.lockedShort}
              </Badge>
            ) : null}
          </h1>
          <p className="text-sm text-slate-600">
            {t(dict.exams.window, {
              start: formatDateTime(exam.start_at, locale),
              end: formatDateTime(exam.end_at, locale),
            })}{" "}
            · {t(dict.exams.questionCount, { n: groups.length ? perStudentCount : questions.length })}
            {groups.length ? ` (${dict.randomize.perStudentShort})` : ""} · {dict.exams.totalScore} {totalScore}
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          {questions.length > 0 ? (
            <Link href={`/teacher/preview/${examId}`} className={buttonClass("secondary")} data-testid="preview-exam">
              <Eye className="size-4" aria-hidden />
              {dict.examWorkspace.preview}
            </Link>
          ) : null}
          {exam.status !== "draft" ? (
            <Link href={`/teacher/exams/${examId}/submissions`} className={buttonClass("secondary")} data-testid="submissions-link">
              <ClipboardCheck className="size-4" aria-hidden />
              {dict.judge.submissionsLink}
            </Link>
          ) : null}
          {exam.status !== "draft" ? (
            <Link href={`/teacher/exams/${examId}/monitor`} className={buttonClass("secondary")} data-testid="monitor-link">
              <ShieldAlert className="size-4" aria-hidden />
              {dict.monitor.link}
            </Link>
          ) : null}
          {actions.map((a) => (
            <ActionButton
              key={a}
              action={changeExamStatus}
              fields={{ examId, action: a }}
              label={dict.exams.actions[a]}
              title={dict.exams.actionHints[a]}
              variant={a === "publish" ? "primary" : "secondary"}
              confirm={a === "publish" ? undefined : confirm}
              errors={dict.errors}
              details={dict.publishProblems}
            />
          ))}
        </div>
      </div>

      {isLocked ? <Alert>{dict.exams.locked}</Alert> : null}
      {showProblems ? (
        <Alert tone="warning">
          <p className="font-semibold">{dict.exams.notReady}</p>
          <ul className="list-disc pl-5 font-normal">
            {problems!.map((p) => (
              <li key={p}>{(dict.publishProblems as Record<string, string>)[p] ?? p}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <Card>
        <CardHeader
          title={dict.questions.title}
          action={
            isLocked ? null : (
              <span className="flex flex-wrap gap-2">
                <Link
                  href={`/teacher/exams/${examId}/bank`}
                  className={buttonClass("secondary", "!py-1.5")}
                  data-testid="add-from-bank"
                >
                  <Library className="size-4" aria-hidden />
                  {dict.bank.addFromBank}
                </Link>
                <Link href={`/teacher/exams/${examId}/questions/new`} className={buttonClass("primary", "!py-1.5")}>
                  <Plus className="size-4" aria-hidden />
                  {dict.questions.add}
                </Link>
              </span>
            )
          }
        />
        {randomized && questions.length > 0 ? (
          <p className="border-b border-slate-100 bg-sky-50 px-5 py-2 text-xs text-sky-900">{dict.randomize.teacherOrderNote}</p>
        ) : null}
        {questions.length > 0 ? (
          <ol className="divide-y divide-slate-100">
            {questions.map((q, i) => {
              const hidden = q.test_cases.filter((c) => c.is_hidden).length;
              return (
                <li key={q.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <span className="w-6 text-right font-semibold tabular-nums text-slate-500">{i + 1}.</span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/teacher/exams/${examId}/questions/${q.id}`} className="font-medium hover:underline">
                      {q.title}
                    </Link>
                    <p className="text-xs text-slate-500">
                      {isDifficulty(q.difficulty) ? (
                        <DifficultyBadge level={q.difficulty} labels={dict.randomize} className="mr-1.5" />
                      ) : null}
                      {q.draw_group_id ? (
                        <span className="mr-1.5 rounded bg-sky-50 px-1.5 py-0.5 font-medium text-sky-800">
                          {t(dict.randomize.inGroup, { name: groupName.get(q.draw_group_id) ?? "" })}
                        </span>
                      ) : null}
                      {t(dict.questions.points, { n: Number(q.max_score) })} ·{" "}
                      {q.question_type !== "code" ? (
                        <span className="text-violet-700">{dict.logic.typeShort[q.question_type]}</span>
                      ) : q.test_cases.length === 0 ? (
                        <span className="font-medium text-red-700">{dict.questions.noTestCases}</span>
                      ) : (
                        t(dict.questions.testCases, { n: q.test_cases.length, hidden })
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Link
                      href={`/teacher/exams/${examId}/questions/${q.id}`}
                      className={buttonClass("ghost", "!px-2 !py-1")}
                      aria-label={dict.questions.edit}
                      title={dict.questions.edit}
                    >
                      <Pencil className="size-4" aria-hidden />
                    </Link>
                    {!isLocked ? (
                      <>
                        {i > 0 ? (
                          <ActionButton
                            action={moveQuestion}
                            fields={{ examId, questionId: q.id, direction: "up" }}
                            label=""
                            icon={<ArrowUp className="size-4" aria-hidden />}
                            title={dict.questions.moveUp}
                            variant="ghost"
                            size="sm"
                            errors={dict.errors}
                          />
                        ) : null}
                        {i < questions.length - 1 ? (
                          <ActionButton
                            action={moveQuestion}
                            fields={{ examId, questionId: q.id, direction: "down" }}
                            label=""
                            icon={<ArrowDown className="size-4" aria-hidden />}
                            title={dict.questions.moveDown}
                            variant="ghost"
                            size="sm"
                            errors={dict.errors}
                          />
                        ) : null}
                        <ActionButton
                          action={deleteQuestion}
                          fields={{ examId, questionId: q.id }}
                          label=""
                          icon={<Trash2 className="size-4" aria-hidden />}
                          title={dict.questions.delete}
                          variant="ghost"
                          size="sm"
                          confirm={confirm}
                          errors={dict.errors}
                        />
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="px-5 py-6 text-sm text-slate-500">{dict.questions.none}</p>
        )}
      </Card>

      <Card>
        <CardHeader title={dict.randomize.title} />
        <div className="space-y-5 p-5" data-testid="randomize-card">
          <p className="text-sm font-medium text-slate-800">
            {groups.length ? dict.randomize.currentB : randomized ? dict.randomize.currentA : dict.randomize.currentNone}
            {questions.length ? ` · ${t(dict.randomize.perStudent, { n: perStudentCount, score: totalScore })}` : ""}
          </p>
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="space-y-2">
              <p className="text-sm font-semibold">{dict.randomize.modeA}</p>
              <p className="text-sm text-slate-600">{dict.randomize.modeAHint}</p>
              <QuestionOrderForm
                examId={examId}
                value={questionOrder}
                locked={isLocked}
                labels={dict.randomize}
                errors={dict.errors}
              />
            </div>
            <div className="space-y-2">
              <p className="text-sm font-semibold">{dict.randomize.modeB}</p>
              <p className="text-sm text-slate-600">{dict.randomize.modeBHint}</p>
              {groups.length ? (
                <ul className="divide-y divide-slate-100 rounded-md border border-slate-200" data-testid="random-groups">
                  {groups.map((g) => {
                    const pool = questions.filter((q) => q.draw_group_id === g.id);
                    const scores = [...new Set(pool.map((q) => Number(q.max_score)))];
                    return (
                      <li key={g.id} className="space-y-1.5 px-3 py-2">
                        <p className="text-sm font-medium text-slate-900">{groupName.get(g.id)}</p>
                        <p className={`text-xs ${pool.length < g.draw_count || scores.length > 1 ? "font-medium text-red-700" : "text-slate-500"}`}>
                          {t(dict.randomize.groupLine, { count: g.draw_count, pool: pool.length, score: scores.join("/") || 0 })}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <GroupCountForm
                            examId={examId}
                            groupId={g.id}
                            count={g.draw_count}
                            locked={isLocked}
                            labels={dict.randomize}
                            errors={dict.errors}
                          />
                          {!isLocked ? (
                            <ActionButton
                              action={deleteGroup}
                              fields={{ examId, groupId: g.id }}
                              label={dict.randomize.deleteGroup}
                              icon={<Trash2 className="size-4" aria-hidden />}
                              variant="ghost"
                              size="sm"
                              confirm={confirm}
                              errors={dict.errors}
                            />
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">{dict.randomize.noGroups}</p>
              )}
              {!isLocked ? (
                <Link href={`/teacher/exams/${examId}/bank#group`} className={buttonClass("secondary", "!py-1.5")} data-testid="add-random-group">
                  <Dices className="size-4" aria-hidden />
                  {dict.randomize.addGroup}
                </Link>
              ) : null}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title={dict.exams.settings} />
        <div className="p-5">
          <ExamForm
            exam={{
              id: exam.id,
              title: exam.title,
              description: exam.description,
              instructions: exam.instructions,
              startAt: isoToZonedInput(exam.start_at),
              endAt: isoToZonedInput(exam.end_at),
              durationMinutes: exam.duration_minutes,
              languages: exam.examination_languages.map((l) => l.language_key),
              sections: exam.sections,
              showScoresToStudents: exam.show_scores_to_students,
              showFeedbackToStudents: exam.show_feedback_to_students,
              requireFullscreen: exam.require_fullscreen,
              maxTabSwitchWarnings: exam.max_tab_switch_warnings,
              maxFullscreenExits: exam.max_fullscreen_exits,
              allowCopyPaste: exam.allow_copy_paste,
              allowRightClick: exam.allow_right_click,
              allowLeavePage: exam.allow_leave_page,
              showWarnings: exam.show_warnings,
              requireSeb: exam.require_seb,
            }}
            defaults={{ startAt: "", endAt: "" }}
            languages={languages ?? []}
            courseSections={courseSections}
            locked={isLocked}
            timeZone={APP_TIME_ZONE}
            labels={dict.exams}
            errors={dict.errors}
          />
        </div>
      </Card>

      <Card>
        <CardHeader title={dict.seb.teacherTitle} />
        <div className="p-5">
          {exam.require_seb ? (
            <SebSettingsForm
              examId={exam.id}
              initial={{
                quitPassword: sebRow?.quit_password ?? "",
                configKeys: (sebRow?.config_key_hashes ?? []).join("\n"),
                browserExamKeys: (sebRow?.browser_exam_keys ?? []).join("\n"),
              }}
              labels={dict.seb}
              errors={dict.errors}
            />
          ) : (
            <p className="text-sm text-slate-600">{dict.seb.teacherOff}</p>
          )}
        </div>
      </Card>

      {questions.length > 0 ? (
        <Card>
          <CardHeader title={dict.bank.saveToBank} />
          <div className="p-5">
            <SaveToBankForm
              examId={examId}
              questions={questions.map((q) => ({ id: q.id, title: q.title, position: q.position }))}
              categories={bank.categories.map((c) => ({ id: c.id, name: c.name }))}
              defaultNew={bank.categories.length === 0 ? `${exam.course.code} ${exam.title}`.slice(0, 300) : ""}
              labels={dict.bank}
              errors={dict.errors}
            />
          </div>
        </Card>
      ) : null}

      <Card>
        <CardHeader title={dict.exams.duplicate} />
        <div className="p-5">
          <DuplicateExamForm
            examId={examId}
            defaultTitle={`${exam.title} ${dict.exams.copySuffix}`.slice(0, 200)}
            labels={dict.exams}
            errors={dict.errors}
          />
        </div>
      </Card>

      {exam.status === "draft" ? (
        <Card>
          <CardHeader title={dict.exams.delete} />
          <div className="space-y-3 p-5">
            <p className="text-sm text-slate-600">{dict.exams.deleteHint}</p>
            <ActionButton
              action={deleteExam}
              fields={{ examId }}
              label={dict.exams.delete}
              variant="danger"
              confirm={confirm}
              errors={dict.errors}
            />
          </div>
        </Card>
      ) : null}

      {exam.status === "archived" ? (
        <Card>
          <CardHeader title={dict.exams.deleteForever} />
          <div className="p-5">
            <DeleteArchivedExamForm
              examId={examId}
              title={exam.title}
              startedText={
                startedCount === 0
                  ? dict.exams.deleteForeverNobody
                  : t(dict.exams.deleteForeverStarted, { n: startedCount ?? "?" })
              }
              labels={dict.exams}
              errors={dict.errors}
            />
          </div>
        </Card>
      ) : null}
    </div>
  );
}
