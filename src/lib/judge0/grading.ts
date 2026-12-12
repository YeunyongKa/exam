import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import { executeAll, Judge0Error, type ExecutionResult } from "./client";
import { verdictOf, type ComparisonMode, type Verdict } from "./verdict";

type Db = SupabaseClient<Database>;

export type QuestionSpec = {
  id: string;
  timeLimitMs: number;
  memoryLimitKb: number;
  comparison: ComparisonMode;
  scoringMode: "partial" | "all_or_nothing";
  maxScore: number;
};

export type CaseSpec = {
  id: string;
  position: number;
  input: string;
  expectedOutput: string;
  isHidden: boolean;
  weight: number;
};

export type CaseResult = {
  caseId: string | null;
  position: number | null;
  isHidden: boolean;
  verdict: Verdict;
  stdout: string;
  stderr: string;
  compileOutput: string;
  timeMs: number | null;
  memoryKb: number | null;
  token: string;
  statusId: number;
};

/** Loads the question limits and comparison rules through the given client (RLS applies). */
export async function loadQuestionSpec(db: Db, questionId: string): Promise<(QuestionSpec & { examinationId: string }) | null> {
  const { data } = await db
    .from("examination_questions")
    .select("id, examination_id, time_limit_ms, memory_limit_kb, comparison_mode, scoring_mode, max_score")
    .eq("id", questionId)
    .maybeSingle();
  if (!data) return null;
  return {
    id: data.id,
    examinationId: data.examination_id,
    timeLimitMs: data.time_limit_ms,
    memoryLimitKb: data.memory_limit_kb,
    comparison: data.comparison_mode,
    scoringMode: data.scoring_mode,
    maxScore: Number(data.max_score),
  };
}

/** Test cases of a question through the given client: students only ever receive public ones. */
export async function loadCases(db: Db, questionId: string, publicOnly: boolean): Promise<CaseSpec[]> {
  let q = db
    .from("test_cases")
    .select("id, position, input, expected_output, is_hidden, weight")
    .eq("question_id", questionId)
    .order("position");
  if (publicOnly) q = q.eq("is_hidden", false);
  const { data, error } = await q;
  if (error) throw new Error(`load test cases: ${error.message}`);
  return (data ?? []).map((c) => ({
    id: c.id,
    position: c.position,
    input: c.input,
    expectedOutput: c.expected_output,
    isHidden: c.is_hidden,
    weight: Number(c.weight),
  }));
}

export async function judge0LanguageId(db: Db, languageKey: string): Promise<number | null> {
  const { data } = await db
    .from("programming_languages")
    .select("judge0_language_id")
    .eq("key", languageKey)
    .maybeSingle();
  return data?.judge0_language_id ?? null;
}

/** Runs the code against each case (or once with `customInput`) and judges the output. */
export async function runAgainst(
  code: { languageKey: string; languageId: number; sourceCode: string },
  question: QuestionSpec,
  cases: CaseSpec[] | { customInput: string },
): Promise<CaseResult[]> {
  const list = Array.isArray(cases) ? cases : null;
  const inputs = list ? list.map((c) => c.input) : [(cases as { customInput: string }).customInput];
  const results: ExecutionResult[] = await executeAll(
    inputs.map((stdin) => ({
      languageId: code.languageId,
      sourceCode: code.sourceCode,
      stdin,
      timeLimitMs: question.timeLimitMs,
      memoryLimitKb: question.memoryLimitKb,
    })),
  );
  return results.map((r, i) => {
    const c = list?.[i];
    return {
      caseId: c?.id ?? null,
      position: c?.position ?? null,
      isHidden: c?.isHidden ?? false,
      verdict: verdictOf(r, c ? c.expectedOutput : null, {
        mode: question.comparison,
        memoryLimitKb: question.memoryLimitKb,
        languageKey: code.languageKey,
      }),
      stdout: r.stdout,
      stderr: r.stderr || r.message,
      compileOutput: r.compileOutput,
      timeMs: r.timeMs,
      memoryKb: r.memoryKb,
      token: r.token,
      statusId: r.statusId,
    };
  });
}

export type GradeOutcome =
  | { ok: true; status: "graded"; score: number; passed: number; total: number }
  | { ok: false; status: "error"; reason: string };

/**
 * Grades one stored submission against ALL test cases of its question
 * (hidden included) with the service role, then stores the results through
 * record_submission_grading, which computes the score in the database.
 * Only call this after the caller has been authorised for the submission.
 */
export async function gradeSubmission(submissionId: string): Promise<GradeOutcome> {
  const admin = createAdminClient();
  const { data: sub, error } = await admin
    .from("submissions")
    .select("id, question_id, language_key, source_code, answer")
    .eq("id", submissionId)
    .maybeSingle();
  if (error || !sub) return { ok: false, status: "error", reason: "not_found" };

  // Code-logic questions are graded by the database, without Judge0.
  if (sub.answer !== null || sub.language_key === null) {
    const { data: graded, error: logicErr } = await admin.rpc("regrade_logic_submission", {
      p_submission_id: submissionId,
    });
    if (logicErr || !graded) {
      console.error("[gradeSubmission] logic", submissionId, logicErr?.message);
      return { ok: false, status: "error", reason: "server" };
    }
    return {
      ok: true,
      status: "graded",
      score: Number(graded.auto_score ?? 0),
      passed: graded.passed_count,
      total: graded.total_count,
    };
  }
  const languageKey = sub.language_key;

  await admin.from("submissions").update({ status: "grading" }).eq("id", submissionId);

  try {
    const question = await loadQuestionSpec(admin, sub.question_id);
    const languageId = await judge0LanguageId(admin, languageKey);
    if (!question || languageId === null) throw new Error("question or language missing");
    const cases = await loadCases(admin, sub.question_id, false);
    const results = await runAgainst(
      { languageKey, languageId, sourceCode: sub.source_code },
      question,
      cases,
    );
    const payload = results.map((r) => ({
      test_case_id: r.caseId,
      verdict: r.verdict,
      stdout: r.stdout,
      stderr: r.stderr,
      compile_output: r.compileOutput,
      time_ms: r.timeMs,
      memory_kb: r.memoryKb,
      judge0_token: r.token,
      judge0_status_id: r.statusId,
    }));
    const { data: graded, error: recErr } = await admin.rpc("record_submission_grading", {
      p_submission_id: submissionId,
      p_results: payload,
    });
    if (recErr || !graded) throw new Error(`record grading: ${recErr?.message}`);
    return {
      ok: true,
      status: "graded",
      score: Number(graded.auto_score ?? 0),
      passed: graded.passed_count,
      total: graded.total_count,
    };
  } catch (e) {
    const reason = e instanceof Judge0Error ? e.kind : "server";
    console.error("[gradeSubmission]", submissionId, e instanceof Error ? e.message : e);
    const { error: markErr } = await admin.rpc("record_submission_grading", {
      p_submission_id: submissionId,
      p_results: [],
      p_error: true,
    });
    if (markErr) console.error("[gradeSubmission] mark error", markErr.message);
    return { ok: false, status: "error", reason };
  }
}
