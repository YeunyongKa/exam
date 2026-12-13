"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/types/database";
import { correctedAnswerKey, type CorrectionInput } from "@/lib/exam/answer-key-correction";
import { isLogicType } from "@/lib/exam/logic";
import { formText, isUuid, staffGuard, type FormState } from "./helpers";

/**
 * Corrections of an answer key after students have started. Every call goes
 * through the teacher's own session (RLS + auth.uid() recorded as the author);
 * the database stores the new key, grades every stored answer of the question
 * again and writes one row of history, all in one transaction.
 */

type DbError = { message?: string; code?: string } | null;

function correctionErrorKey(error: DbError): string {
  const msg = error?.message ?? "";
  if (msg.includes("CORRECT_NO_CHANGE")) return "correct_no_change";
  if (msg.includes("CORRECT_KEY_INVALID")) return "correct_key_invalid";
  if (msg.includes("CORRECT_LAST_TEST_CASE")) return "correct_last_test_case";
  if (msg.includes("CORRECT_WRONG_TYPE") || msg.includes("CORRECT_INVALID")) return "invalid_value";
  if (msg.includes("CORRECT_FORBIDDEN") || error?.code === "42501") return "forbidden";
  return "server";
}

function done(examId: string, result: unknown): FormState {
  revalidatePath(`/teacher/exams/${examId}`, "layout");
  const r = (result && typeof result === "object" ? result : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0));
  return {
    ok: true,
    nonce: Date.now(),
    info: {
      regraded: num(r.regraded),
      changed: num(r.changed),
      before: num(r.total_before),
      after: num(r.total_after),
    },
  };
}

function failed(error: DbError, context: string): FormState {
  const key = correctionErrorKey(error);
  if (key === "server") console.error(`[${context}]`, error?.message);
  return { error: key };
}

/** "" → null (exact match), otherwise a number (NaN when it is not one). */
function toleranceOf(text: string): number | null {
  const v = text.trim().replace(",", ".");
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

const reasonOf = (formData: FormData) => formText(formData, "reason").trim().slice(0, 1000);

/** New answer key of a code-logic / multiple-choice question. */
export async function correctAnswerKey(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const questionId = formData.get("questionId");
  if (!isUuid(examId) || !isUuid(questionId)) return { error: "forbidden" };

  const supabase = await createClient();
  const [{ data: question }, { data: key }] = await Promise.all([
    supabase
      .from("examination_questions")
      .select("id, question_type, content")
      .eq("id", questionId)
      .eq("examination_id", examId)
      .maybeSingle(),
    supabase.from("question_answer_keys").select("answer_key").eq("question_id", questionId).maybeSingle(),
  ]);
  if (!question || !isLogicType(question.question_type)) return { error: "forbidden" };

  const input: CorrectionInput = {
    correct: formData.getAll("correct").filter((v): v is string => typeof v === "string"),
    blanks: formData.getAll("blank").map((v) => (typeof v === "string" ? v : "")),
    outputs: formData.getAll("output").map((v) => (typeof v === "string" ? v : "")),
    lines: formData
      .getAll("line")
      .map((v) => (typeof v === "string" && /^\d{1,4}$/.test(v) ? Number(v) : NaN)),
    source: formText(formData, "source"),
    ignoreCase: formData.get("ignoreCase") === "on",
    ignoreWhitespace: formData.get("ignoreWhitespace") === "on",
    trueFalse: formText(formData, "trueFalse") === "true" ? true : formText(formData, "trueFalse") === "false" ? false : null,
    answers: formText(formData, "answers").slice(0, 20000),
    tolerance: toleranceOf(formText(formData, "tolerance")),
  };
  if (input.tolerance !== null && Number.isNaN(input.tolerance)) return { fields: { tolerance: "invalid_number" } };
  const built = correctedAnswerKey(question.question_type, question.content, key?.answer_key, input);
  if (!built.ok) return { fields: { [built.field]: built.error } };

  const { data, error } = await supabase.rpc("correct_answer_key", {
    p_question_id: questionId,
    p_answer_key: built.key as Json,
    p_reason: reasonOf(formData),
  });
  if (error) return failed(error, "answerKey.correct");
  return done(examId, data);
}

/** Full marks for everyone who started the examination, or back to normal grading. */
export async function setFullCredit(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const questionId = formData.get("questionId");
  const value = formText(formData, "fullCredit");
  if (!isUuid(examId) || !isUuid(questionId) || (value !== "on" && value !== "off")) return { error: "forbidden" };

  const supabase = await createClient();
  const { data: question } = await supabase
    .from("examination_questions")
    .select("id")
    .eq("id", questionId)
    .eq("examination_id", examId)
    .maybeSingle();
  if (!question) return { error: "forbidden" };

  const { data, error } = await supabase.rpc("set_question_full_credit", {
    p_question_id: questionId,
    p_full_credit: value === "on",
    p_reason: reasonOf(formData),
  });
  if (error) return failed(error, "answerKey.fullCredit");
  return done(examId, data);
}

/** Programming question: new expected output / weight of a test case, or remove it. */
export async function correctTestCase(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const questionId = formData.get("questionId");
  const testCaseId = formData.get("testCaseId");
  if (!isUuid(examId) || !isUuid(questionId) || !isUuid(testCaseId)) return { error: "forbidden" };
  const remove = formText(formData, "delete") === "1";

  const supabase = await createClient();
  const { data: tc } = await supabase
    .from("test_cases")
    .select("id, expected_output, weight, question:examination_questions!inner (examination_id)")
    .eq("id", testCaseId)
    .eq("question_id", questionId)
    .eq("question.examination_id", examId)
    .maybeSingle();
  if (!tc) return { error: "forbidden" };

  let expected = tc.expected_output;
  let weight = Number(tc.weight);
  if (!remove) {
    expected = formText(formData, "expectedOutput").replace(/\r\n?/g, "\n");
    const w = Number(formText(formData, "weight"));
    if (!Number.isFinite(w) || w <= 0 || w > 999999) return { fields: { weight: "invalid_value" } };
    if (expected.length > 1_000_000) return { fields: { expectedOutput: "too_long" } };
    weight = Math.round(w * 100) / 100;
  }

  const { data, error } = await supabase.rpc("correct_test_case", {
    p_test_case_id: testCaseId,
    p_expected_output: expected,
    p_weight: weight,
    p_delete: remove,
    p_reason: reasonOf(formData),
  });
  if (error) return failed(error, "answerKey.testCase");
  return done(examId, data);
}
