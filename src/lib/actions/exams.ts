"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/types/database";
import { fieldErrors } from "@/lib/validation/users";
import {
  EXAM_STATUS_ACTIONS,
  examColumns,
  examFormValues,
  examSchema,
  logicQuestionFormValues,
  logicQuestionSchema,
  questionFormValues,
  questionSchema,
  testCaseFormValues,
  testCaseSchema,
  type ExamStatusAction,
} from "@/lib/validation/exams";
import { buildLogicQuestion, parseLineList, shortAnswerList } from "@/lib/exam/logic";
import { dbErrorState, formText, isUuid, staffGuard, type FormState } from "./helpers";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Keeps examination_languages equal to the chosen, enabled languages. */
async function syncLanguages(supabase: Supabase, examId: string, wanted: string[]) {
  const { data: enabled, error: langError } = await supabase
    .from("programming_languages")
    .select("key")
    .eq("is_enabled", true);
  if (langError) return langError;
  const allowed = new Set((enabled ?? []).map((l) => l.key));
  const target = new Set(wanted.filter((k) => allowed.has(k)));

  const { data: current, error } = await supabase
    .from("examination_languages")
    .select("language_key")
    .eq("examination_id", examId);
  if (error) return error;
  const have = new Set((current ?? []).map((l) => l.language_key));

  const remove = [...have].filter((k) => !target.has(k));
  const add = [...target].filter((k) => !have.has(k));
  if (remove.length > 0) {
    const { error: e } = await supabase
      .from("examination_languages")
      .delete()
      .eq("examination_id", examId)
      .in("language_key", remove);
    if (e) return e;
  }
  if (add.length > 0) {
    const { error: e } = await supabase
      .from("examination_languages")
      .insert(add.map((language_key) => ({ examination_id: examId, language_key })));
    if (e) return e;
  }
  return null;
}

function revalidateExam(examId: string, courseId?: string) {
  revalidatePath(`/teacher/exams/${examId}`, "layout");
  if (courseId) revalidatePath(`/teacher/courses/${courseId}`);
}

// -----------------------------------------------------------------------------
// Examinations
// -----------------------------------------------------------------------------
export async function createExam(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const courseId = formData.get("courseId");
  if (!isUuid(courseId)) return { error: "forbidden" };
  const parsed = examSchema.safeParse(examFormValues(formData));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const id = crypto.randomUUID();
  const { error } = await supabase.from("examinations").insert({
    id,
    course_id: courseId,
    created_by: g.user.id,
    ...examColumns(parsed.data),
  });
  if (error) return dbErrorState(error, "exams.create");
  const langError = await syncLanguages(supabase, id, parsed.data.languages);
  if (langError) return dbErrorState(langError, "exams.languages");

  revalidatePath(`/teacher/courses/${courseId}`);
  redirect(`/teacher/exams/${id}`);
}

export async function updateExam(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  if (!isUuid(examId)) return { error: "forbidden" };
  const parsed = examSchema.safeParse(examFormValues(formData));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("examinations")
    .update(examColumns(parsed.data))
    .eq("id", examId)
    .select("course_id");
  if (error) return dbErrorState(error, "exams.update");
  if (!data?.length) return { error: "forbidden" };
  const langError = await syncLanguages(supabase, examId, parsed.data.languages);
  if (langError) return dbErrorState(langError, "exams.languages");

  revalidateExam(examId, data[0].course_id);
  return { ok: true, nonce: Date.now() };
}

export async function changeExamStatus(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const action = formText(formData, "action") as ExamStatusAction;
  if (!isUuid(examId) || !(action in EXAM_STATUS_ACTIONS)) return { error: "forbidden" };

  // The database checks the transition and, for publishing, completeness.
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("examinations")
    .update({ status: EXAM_STATUS_ACTIONS[action].to })
    .eq("id", examId)
    .in("status", [...EXAM_STATUS_ACTIONS[action].from])
    .select("course_id");
  if (error) return dbErrorState(error, "exams.status");
  if (!data?.length) return { error: "exam_invalid_transition" };
  revalidateExam(examId, data[0].course_id);
  return { ok: true, nonce: Date.now() };
}

export async function deleteExam(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  if (!isUuid(examId)) return { error: "forbidden" };

  // RLS allows deleting drafts only.
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("examinations")
    .delete()
    .eq("id", examId)
    .select("course_id");
  if (error) return dbErrorState(error, "exams.delete");
  if (!data?.length) return { error: "exam_delete_draft_only" };
  revalidatePath(`/teacher/courses/${data[0].course_id}`);
  redirect(`/teacher/courses/${data[0].course_id}`);
}

export async function duplicateExam(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  if (!isUuid(examId)) return { error: "forbidden" };
  const title = formText(formData, "title").trim().slice(0, 200);

  const supabase = await createClient();
  const { data: newId, error } = await supabase.rpc("duplicate_examination", {
    p_examination_id: examId,
    p_title: title,
  });
  if (error || !newId) return dbErrorState(error, "exams.duplicate");
  redirect(`/teacher/exams/${newId}`);
}

// -----------------------------------------------------------------------------
// Questions
// -----------------------------------------------------------------------------
export async function saveQuestion(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const questionId = formData.get("questionId");
  if (!isUuid(examId) || (questionId && !isUuid(questionId))) return { error: "forbidden" };
  const parsed = questionSchema.safeParse(questionFormValues(formData));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const v = parsed.data;
  const columns = {
    title: v.title,
    description: v.description,
    max_score: v.maxScore,
    time_limit_ms: v.timeLimitMs,
    memory_limit_kb: v.memoryLimitMb * 1024,
    scoring_mode: v.scoringMode,
    comparison_mode: v.comparisonMode,
    starter_code: v.starterCode,
  };

  const supabase = await createClient();
  if (questionId) {
    const { data, error } = await supabase
      .from("examination_questions")
      .update(columns)
      .eq("id", questionId)
      .eq("examination_id", examId)
      .select("id");
    if (error) return dbErrorState(error, "questions.update");
    if (!data?.length) return { error: "forbidden" };
    revalidateExam(examId);
    return { ok: true, nonce: Date.now() };
  }

  const { data: last } = await supabase
    .from("examination_questions")
    .select("position")
    .eq("examination_id", examId)
    .order("position", { ascending: false })
    .limit(1);
  const id = crypto.randomUUID();
  const { error } = await supabase.from("examination_questions").insert({
    id,
    examination_id: examId,
    position: (last?.[0]?.position ?? 0) + 1,
    ...columns,
  });
  if (error) return dbErrorState(error, "questions.create");
  revalidateExam(examId);
  redirect(`/teacher/exams/${examId}/questions/${id}`);
}

/**
 * Saves a question answered without running code (multiple choice,
 * true/false, short answer, essay, Parsons, fill-in, predict output, find the
 * bug). The teacher's input is split into what students see (content) and
 * the answer key, which is stored where only teachers can read it.
 */
export async function saveLogicQuestion(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const questionId = formData.get("questionId");
  if (!isUuid(examId) || (questionId && !isUuid(questionId))) return { error: "forbidden" };
  const parsed = logicQuestionSchema.safeParse(logicQuestionFormValues(formData));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const v = parsed.data;

  const bugLines = v.questionType === "find_bug" ? parseLineList(v.bugLines) : [];
  if (bugLines === null) return { fields: { bugLines: "logic_bug_line_range" } };
  const built = buildLogicQuestion({
    type: v.questionType,
    language: v.language,
    source: v.source,
    parsonsIndent: v.parsonsIndent,
    ignoreCase: v.ignoreCase,
    ignoreWhitespace: v.ignoreWhitespace,
    expectedOutputs: [v.expectedOutput, v.altOutput],
    bugLines,
    revealBugCount: v.revealBugCount,
    options: v.options,
    correctOptions: v.correctOptions,
    multipleAnswers: v.multipleAnswers,
    shuffleOptions: v.shuffleOptions,
    trueFalseAnswer: v.trueFalseAnswer,
    shortAnswers: shortAnswerList(v.shortAnswers),
    tolerance: v.tolerance,
    essayMaxLength: v.essayMaxLength,
    essayGuide: v.essayGuide,
  });
  if (!built.ok) return { fields: { [built.field]: built.error } };

  const columns = {
    title: v.title,
    description: v.description,
    max_score: v.maxScore,
    scoring_mode: v.scoringMode,
    comparison_mode: v.comparisonMode,
    content: built.content as NonNullable<Json>,
  };

  const supabase = await createClient();
  let id = typeof questionId === "string" && questionId ? questionId : null;
  if (id) {
    // The type of an existing question never changes.
    const { data, error } = await supabase
      .from("examination_questions")
      .update(columns)
      .eq("id", id)
      .eq("examination_id", examId)
      .eq("question_type", v.questionType)
      .select("id");
    if (error) return dbErrorState(error, "questions.update");
    if (!data?.length) return { error: "forbidden" };
  } else {
    const { data: last } = await supabase
      .from("examination_questions")
      .select("position")
      .eq("examination_id", examId)
      .order("position", { ascending: false })
      .limit(1);
    id = crypto.randomUUID();
    const { error } = await supabase.from("examination_questions").insert({
      id,
      examination_id: examId,
      position: (last?.[0]?.position ?? 0) + 1,
      question_type: v.questionType,
      ...columns,
    });
    if (error) return dbErrorState(error, "questions.create");
  }

  const { error: keyError } = await supabase
    .from("question_answer_keys")
    .upsert({ question_id: id, answer_key: built.answerKey as NonNullable<Json> }, { onConflict: "question_id" });
  if (keyError) return dbErrorState(keyError, "questions.answer_key");

  revalidateExam(examId);
  if (!questionId) redirect(`/teacher/exams/${examId}/questions/${id}`);
  return { ok: true, nonce: Date.now() };
}

export async function deleteQuestion(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const questionId = formData.get("questionId");
  if (!isUuid(examId) || !isUuid(questionId)) return { error: "forbidden" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("examination_questions")
    .delete()
    .eq("id", questionId)
    .eq("examination_id", examId)
    .select("id");
  if (error) return dbErrorState(error, "questions.delete");
  if (!data?.length) return { error: "forbidden" };

  // Close the gap so positions stay 1..n.
  const { data: rest } = await supabase
    .from("examination_questions")
    .select("id")
    .eq("examination_id", examId)
    .order("position");
  if (rest && rest.length > 0) {
    await supabase.rpc("reorder_exam_questions", {
      p_examination_id: examId,
      p_question_ids: rest.map((q) => q.id),
    });
  }
  revalidateExam(examId);
  if (formData.get("redirect") === "exam") redirect(`/teacher/exams/${examId}`);
  return { ok: true, nonce: Date.now() };
}

export async function moveQuestion(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const questionId = formData.get("questionId");
  const direction = formData.get("direction");
  if (!isUuid(examId) || !isUuid(questionId) || (direction !== "up" && direction !== "down")) {
    return { error: "forbidden" };
  }

  const supabase = await createClient();
  const { data: list, error } = await supabase
    .from("examination_questions")
    .select("id")
    .eq("examination_id", examId)
    .order("position");
  if (error) return dbErrorState(error, "questions.move");
  const ids = (list ?? []).map((q) => q.id);
  const i = ids.indexOf(questionId);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return { ok: true };
  [ids[i], ids[j]] = [ids[j], ids[i]];

  const { error: e } = await supabase.rpc("reorder_exam_questions", {
    p_examination_id: examId,
    p_question_ids: ids,
  });
  if (e) return dbErrorState(e, "questions.reorder");
  revalidateExam(examId);
  return { ok: true, nonce: Date.now() };
}

// -----------------------------------------------------------------------------
// Test cases
// -----------------------------------------------------------------------------
export async function saveTestCase(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const questionId = formData.get("questionId");
  const testCaseId = formData.get("testCaseId");
  if (!isUuid(examId) || !isUuid(questionId) || (testCaseId && !isUuid(testCaseId))) {
    return { error: "forbidden" };
  }
  const parsed = testCaseSchema.safeParse(testCaseFormValues(formData));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const v = parsed.data;
  const columns = {
    input: v.input,
    expected_output: v.expectedOutput,
    is_hidden: v.isHidden,
    weight: v.weight,
    note: v.note,
  };

  const supabase = await createClient();
  if (testCaseId) {
    const { data, error } = await supabase
      .from("test_cases")
      .update(columns)
      .eq("id", testCaseId)
      .eq("question_id", questionId)
      .select("id");
    if (error) return dbErrorState(error, "testcases.update");
    if (!data?.length) return { error: "forbidden" };
  } else {
    const { data: last } = await supabase
      .from("test_cases")
      .select("position")
      .eq("question_id", questionId)
      .order("position", { ascending: false })
      .limit(1);
    const { error } = await supabase.from("test_cases").insert({
      question_id: questionId,
      position: (last?.[0]?.position ?? 0) + 1,
      ...columns,
    });
    if (error) return dbErrorState(error, "testcases.create");
  }
  revalidateExam(examId);
  return { ok: true, nonce: Date.now() };
}

export async function deleteTestCase(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const testCaseId = formData.get("testCaseId");
  if (!isUuid(examId) || !isUuid(testCaseId)) return { error: "forbidden" };

  const supabase = await createClient();
  const { data, error } = await supabase.from("test_cases").delete().eq("id", testCaseId).select("id");
  if (error) return dbErrorState(error, "testcases.delete");
  if (!data?.length) return { error: "forbidden" };
  revalidateExam(examId);
  return { ok: true, nonce: Date.now() };
}
