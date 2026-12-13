"use server";

import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { rateLimit, LIMITS } from "@/lib/rate-limit";
import { Judge0Error } from "@/lib/judge0/client";
import { gradeSubmission, judge0LanguageId, loadCases, loadQuestionSpec, runAgainst, type CaseResult } from "@/lib/judge0/grading";
import { scoreOf } from "@/lib/judge0/verdict";
import { clip, type DisplayCase, type RunResult, type SubmitResult } from "@/lib/exam/judge-types";
import { loadSubmissionSummary } from "@/lib/exam/submissions";
import { sessionSebAllowed } from "@/lib/seb/server";
import { runCodeSchema, submitAnswerSchema } from "@/lib/validation/judge";
import { formText, isUuid, type FormState } from "./helpers";
import { checkJudge0, type Judge0Check } from "@/lib/judge0/self-test";
import { createAdminClient } from "@/lib/supabase/admin";

function judgeErrorKey(e: unknown): string {
  if (e instanceof Judge0Error) {
    if (e.kind === "not_configured") return "judge_not_configured";
    if (e.kind === "timeout") return "judge_timeout";
    if (e.kind === "rejected") return "judge_rejected";
    return "judge_unavailable";
  }
  return "server";
}

function issueKey(issues: { message: string }[]): string {
  const known = ["code_empty", "code_too_long", "input_too_long"];
  return issues.map((i) => i.message).find((m) => known.includes(m)) ?? "invalid_value";
}

function display(r: CaseResult, input: string, expected: string | null): DisplayCase {
  return {
    position: r.position,
    hidden: r.isHidden,
    input: clip(input),
    expected: expected === null ? null : clip(expected),
    stdout: clip(r.stdout),
    stderr: clip(r.stderr),
    compileOutput: clip(r.compileOutput),
    verdict: r.verdict,
    timeMs: r.timeMs,
    memoryKb: r.memoryKb,
  };
}

/**
 * Run Code. The browser sends the code; the server checks the session (or,
 * for a teacher preview, the right to manage the examination), then runs it
 * on Judge0 against the PUBLIC sample test cases, or once with the student's
 * own input. Nothing is stored and no score is given. Hidden test cases are
 * only used for a teacher's "check all test cases" in preview.
 */
export async function runCode(input: unknown): Promise<RunResult> {
  const user = await authorize("student", "teacher", "admin");
  if (!user) return { ok: false, error: "session" };
  const parsed = runCodeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: issueKey(parsed.error.issues) };
  const { sessionId, questionId, languageKey, sourceCode, customInput, allCases } = parsed.data;
  const isStudent = user.role === "student";
  if (isStudent && (!sessionId || allCases)) return { ok: false, error: "forbidden" };

  if (!(await rateLimit(`run:${user.id}`, LIMITS.codeRun.limit, LIMITS.codeRun.windowSeconds))) {
    return { ok: false, error: "run_rate_limited" };
  }

  const supabase = await createClient();
  if (isStudent) {
    // Own session, running, before the deadline, allowed language: checked by the database.
    const { data: allowed, error } = await supabase.rpc("examination_can_run", {
      p_session_id: sessionId!,
      p_question_id: questionId,
      p_language_key: languageKey,
    });
    if (error) console.error("[runCode] can_run", error.message);
    if (allowed !== true) return { ok: false, error: "run_closed" };
    // Safe Exam Browser examinations: only from SEB (verified in the last minutes).
    if (!(await sessionSebAllowed(sessionId!, user.id))) return { ok: false, error: "seb_required" };
  }

  // Through the caller's client: RLS returns the question only to students of
  // a started examination or to its teachers.
  const question = await loadQuestionSpec(supabase, questionId);
  if (!question) return { ok: false, error: "forbidden" };
  if (!isStudent) {
    const { data: lang } = await supabase
      .from("examination_languages")
      .select("language_key")
      .eq("examination_id", question.examinationId)
      .eq("language_key", languageKey)
      .maybeSingle();
    if (!lang) return { ok: false, error: "forbidden" };
  }
  const languageId = await judge0LanguageId(supabase, languageKey);
  if (languageId === null) return { ok: false, error: "forbidden" };

  try {
    const code = { languageKey, languageId, sourceCode };
    if (typeof customInput === "string") {
      const [r] = await runAgainst(code, question, { customInput });
      return { ok: true, kind: "custom", cases: [display(r, customInput, null)] };
    }
    // Students: RLS only ever returns public test cases, and publicOnly filters again.
    const cases = await loadCases(supabase, questionId, isStudent || !allCases);
    if (cases.length === 0) return { ok: true, kind: "samples", cases: [] };
    const results = await runAgainst(code, question, cases);
    const shown = results.map((r, i) => display(r, cases[i].input, cases[i].expectedOutput));
    if (allCases && !isStudent) {
      const score = scoreOf(
        results.map((r, i) => ({ weight: cases[i].weight, verdict: r.verdict })),
        question.maxScore,
        question.scoringMode,
      );
      return { ok: true, kind: "all", cases: shown, score, maxScore: question.maxScore };
    }
    return { ok: true, kind: "samples", cases: shown };
  } catch (e) {
    const key = judgeErrorKey(e);
    console.error("[runCode]", e instanceof Error ? e.message : e);
    return { ok: false, error: key };
  }
}

function submitErrorKey(error: { message?: string; code?: string } | null): string {
  const msg = error?.message ?? "";
  if (msg.includes("SEB_REQUIRED")) return "seb_required";
  if (msg.includes("SUBMIT_IN_PROGRESS")) return "submit_in_progress";
  if (msg.includes("SUBMIT_CLOSED")) return "submit_closed";
  if (msg.includes("SUBMIT_FORBIDDEN")) return "forbidden";
  if (msg.includes("SUBMIT_INVALID")) return "invalid_value";
  return "server";
}

/**
 * Submit Answer. The database creates the submission (only for the student's
 * own running session, before the deadline), then the server grades it with
 * Judge0 against ALL test cases and the database computes the score. The
 * student receives only what examination_submission_summary allows.
 */
export async function submitAnswer(input: unknown): Promise<SubmitResult> {
  const user = await authorize("student");
  if (!user) return { ok: false, error: "session" };
  const parsed = submitAnswerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: issueKey(parsed.error.issues) };
  if (!(await rateLimit(`submit:${user.id}`, LIMITS.submit.limit, LIMITS.submit.windowSeconds))) {
    return { ok: false, error: "rate_limited" };
  }

  const { sessionId, questionId, languageKey, sourceCode } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("submit_answer", {
    p_session_id: sessionId,
    p_question_id: questionId,
    p_language_key: languageKey,
    p_source_code: sourceCode,
  });
  const row = data?.[0];
  if (error || !row) {
    const key = submitErrorKey(error);
    if (key === "server") console.error("[submitAnswer]", error?.message);
    return { ok: false, error: key };
  }

  await gradeSubmission(row.submission_id);

  const summary = await loadSubmissionSummary(supabase, sessionId);
  const submission = summary[questionId];
  if (!submission) return { ok: false, error: "server" };
  return { ok: true, submission };
}

// -----------------------------------------------------------------------------
// Teachers: grade again (after a Judge0 outage, or to re-check)
// -----------------------------------------------------------------------------

/** How many submissions one "grade again" click handles (keeps the request short). */
const REGRADE_BATCH = 25;

async function staffForRegrade() {
  const user = await authorize("teacher", "admin");
  if (!user) return null;
  if (!(await rateLimit(`regrade:${user.id}`, LIMITS.regrade.limit, LIMITS.regrade.windowSeconds))) return "rate_limited" as const;
  return user;
}

export async function regradeSubmission(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await staffForRegrade();
  if (!user) return { error: "forbidden" };
  if (user === "rate_limited") return { error: "rate_limited" };
  const id = formText(formData, "submissionId");
  if (!isUuid(id)) return { error: "invalid_value" };

  // RLS: only teachers of the course (and admins) see the submission.
  const supabase = await createClient();
  const { data: sub } = await supabase
    .from("submissions")
    .select("id, session:examination_sessions (examination_id)")
    .eq("id", id)
    .maybeSingle();
  if (!sub) return { error: "forbidden" };

  const outcome = await gradeSubmission(id);
  const examId = sub.session?.examination_id;
  if (examId) revalidatePath(`/teacher/exams/${examId}/submissions`, "layout");
  return outcome.ok ? { ok: true, nonce: Date.now() } : { error: `judge_${outcome.reason === "server" ? "unavailable" : outcome.reason}` };
}

/**
 * Grades again the final submissions of an examination. `scope` = "failed"
 * (error / stuck) or "all". Handles REGRADE_BATCH per click and reports how
 * many are left.
 */
export async function regradeExamination(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await staffForRegrade();
  if (!user) return { error: "forbidden" };
  if (user === "rate_limited") return { error: "rate_limited" };
  const examId = formText(formData, "examId");
  const scope = formText(formData, "scope") === "all" ? "all" : "failed";
  const after = formText(formData, "after");
  if (!isUuid(examId)) return { error: "invalid_value" };

  const supabase = await createClient();
  let q = supabase
    .from("submissions")
    .select("id, status, submitted_at, session:examination_sessions!inner (examination_id)")
    .eq("session.examination_id", examId)
    .eq("is_final", true)
    .order("id");
  if (scope === "failed") {
    const stuck = new Date(Date.now() - 2 * 60_000).toISOString();
    q = q.or(`status.eq.error,and(status.in.(pending,grading),submitted_at.lt.${stuck})`);
  }
  if (scope === "all" && isUuid(after)) q = q.gt("id", after);
  const { data: rows, error } = await q.limit(REGRADE_BATCH + 1);
  if (error) {
    console.error("[regradeExamination]", error.message);
    return { error: "server" };
  }
  const batch = (rows ?? []).slice(0, REGRADE_BATCH);
  let failed = 0;
  // A few at a time, so one examination does not flood Judge0.
  for (let i = 0; i < batch.length; i += 3) {
    const outcomes = await Promise.all(batch.slice(i, i + 3).map((r) => gradeSubmission(r.id)));
    failed += outcomes.filter((o) => !o.ok).length;
  }
  revalidatePath(`/teacher/exams/${examId}/submissions`, "layout");
  const more = (rows ?? []).length > REGRADE_BATCH;
  return {
    ok: true,
    nonce: Date.now(),
    info: {
      graded: batch.length - failed,
      failed,
      more: more ? 1 : 0,
      after: scope === "all" && more ? batch[batch.length - 1].id : "",
    },
  };
}

/**
 * Admin dashboard "Test Judge0": checks the connection and the API key, then
 * runs a two-line Python program with the Python language id stored in the
 * database. Uses one or two Judge0 submissions, so it is rate limited.
 */
export async function testJudge0(): Promise<Judge0Check | { error: string }> {
  const admin = await authorize("admin");
  if (!admin) return { error: "forbidden" };
  if (!(await rateLimit(`judge0-test:${admin.id}`, 6, 60))) return { error: "run_rate_limited" };
  const { data } = await createAdminClient()
    .from("programming_languages")
    .select("judge0_language_id")
    .eq("key", "python3")
    .maybeSingle();
  return checkJudge0(data?.judge0_language_id ?? 71);
}
