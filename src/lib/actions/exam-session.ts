"use server";

import { redirect } from "next/navigation";
import { authorize } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, LIMITS } from "@/lib/rate-limit";
import { getRequestInfo } from "@/lib/request";
import { sessionErrorKey } from "@/lib/exam/workspace";
import { previewLogicAnswerSchema, saveAnswerSchema, saveLogicAnswerSchema } from "@/lib/validation/answers";
import type { Json } from "@/types/database";
import { grantSeb, verifySebRequest } from "@/lib/seb/server";
import { formText, isUuid, type FormState } from "./helpers";

/**
 * Starts the examination, or resumes the student's existing session, then
 * opens the workspace. The database decides everything (enrolment, time
 * window, deadline); this action only adds the request details.
 */
export async function startExam(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await authorize("student");
  if (!user) return { error: "forbidden" };
  const examId = formText(formData, "examId");
  if (!isUuid(examId)) return { error: "session_not_found" };
  if (!(await rateLimit(`exam-start:${user.id}`, LIMITS.examStart.limit, LIMITS.examStart.windowSeconds))) {
    return { error: "rate_limited" };
  }

  const supabase = await createClient();

  // Safe Exam Browser: verify this request (headers, or the JavaScript API
  // values the page put in the form) and let the database know it passed.
  const { data: examRow } = await supabase.from("examinations").select("require_seb").eq("id", examId).maybeSingle();
  if (examRow?.require_seb) {
    const sebUrl = formText(formData, "sebUrl");
    const sebConfigKey = formText(formData, "sebConfigKey");
    const js = sebUrl && sebConfigKey
      ? { url: sebUrl.slice(0, 2000), configKey: sebConfigKey.slice(0, 64), browserExamKey: formText(formData, "sebBrowserExamKey").slice(0, 64) || null }
      : null;
    if (!(await verifySebRequest(examId, js))) return { error: "session_seb_required" };
    if (!(await grantSeb(examId, user.id))) return { error: "server" };
  }

  const { data, error } = await supabase.rpc("start_examination_session", { p_examination_id: examId });
  const row = data?.[0];
  if (error || !row) {
    const key = sessionErrorKey(error);
    if (key === "server") console.error("[startExam]", error?.message);
    return { error: key };
  }

  // A session the teacher reopened: the extra minutes start now.
  const { error: claimError } = await supabase.rpc("claim_reopened_time", { p_session_id: row.session_id });
  if (claimError) console.error("[startExam] claim", claimError.message);

  if (!row.resumed) {
    // Informational only. Written with the service role because students
    // have no UPDATE privilege on their session row.
    const { ip, userAgent } = await getRequestInfo();
    const { error: infoError } = await createAdminClient()
      .from("examination_sessions")
      .update({ ip_address: ip === "unknown" ? null : ip, user_agent: userAgent || null })
      .eq("id", row.session_id)
      .eq("student_id", user.id);
    if (infoError) console.error("[startExam] request info", infoError.message);
  }

  redirect(`/student/take/${examId}`);
}

export type SaveAnswerResult =
  | { ok: true; revision: number; savedAt: string }
  | { ok: false; error: string };

/**
 * Saves the code of one question. Row Level Security only accepts it for the
 * student's own running session, before the deadline, for a question of that
 * examination and an allowed language; the revision and saved_at come from
 * the database.
 */
export async function saveAnswer(input: unknown): Promise<SaveAnswerResult> {
  const user = await authorize("student");
  if (!user) return { ok: false, error: "session" };
  const parsed = saveAnswerSchema.safeParse(input);
  if (!parsed.success) {
    const tooLong = parsed.error.issues.some((i) => i.message === "code_too_long");
    return { ok: false, error: tooLong ? "code_too_long" : "invalid_value" };
  }
  if (!(await rateLimit(`answer:${user.id}`, LIMITS.answerSave.limit, LIMITS.answerSave.windowSeconds))) {
    return { ok: false, error: "rate_limited" };
  }

  const { sessionId, questionId, languageKey, sourceCode } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("student_answers")
    .upsert(
      { session_id: sessionId, question_id: questionId, language_key: languageKey, source_code: sourceCode },
      { onConflict: "session_id,question_id" },
    )
    .select("revision, saved_at")
    .single();

  if (error || !data) {
    // Safe Exam Browser examination, but SEB was not verified recently.
    if (error?.message?.includes("SEB_REQUIRED")) return { ok: false, error: "seb_required" };
    // 42501 = the RLS check failed: time is up, the session is finished,
    // or the request is not for the student's own session.
    if (error?.code === "42501") return { ok: false, error: "save_closed" };
    console.error("[saveAnswer]", error?.message);
    return { ok: false, error: "server" };
  }
  return { ok: true, revision: data.revision, savedAt: data.saved_at };
}

/**
 * Saves the answer of a code-logic question. The database checks the
 * session exactly as for code, then saves AND grades the answer in one step
 * (public.save_logic_answer), so the latest answer always counts.
 */
export async function saveLogicAnswer(input: unknown): Promise<SaveAnswerResult> {
  const user = await authorize("student");
  if (!user) return { ok: false, error: "session" };
  const parsed = saveLogicAnswerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_value" };
  if (!(await rateLimit(`answer:${user.id}`, LIMITS.answerSave.limit, LIMITS.answerSave.windowSeconds))) {
    return { ok: false, error: "rate_limited" };
  }

  const { sessionId, questionId, answer } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("save_logic_answer", {
    p_session_id: sessionId,
    p_question_id: questionId,
    p_answer: answer as Json,
  });
  const row = data?.[0];
  if (error || !row) {
    const msg = error?.message ?? "";
    if (msg.includes("SEB_REQUIRED")) return { ok: false, error: "seb_required" };
    if (msg.includes("SAVE_CLOSED") || error?.code === "42501") return { ok: false, error: "save_closed" };
    if (msg.includes("SAVE_INVALID")) return { ok: false, error: "invalid_value" };
    console.error("[saveLogicAnswer]", msg);
    return { ok: false, error: "server" };
  }
  return { ok: true, revision: row.revision, savedAt: row.saved_at };
}

export type PreviewLogicResult =
  | { ok: true; score: number; correct: number; total: number; maxScore: number }
  | { ok: false; error: string };

/** Teacher preview: grades an answer with the real answer key; nothing is stored. */
export async function previewLogicAnswer(input: unknown): Promise<PreviewLogicResult> {
  const user = await authorize("teacher", "admin");
  if (!user) return { ok: false, error: "forbidden" };
  const parsed = previewLogicAnswerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_value" };
  const supabase = await createClient();
  const [{ data, error }, { data: q }] = await Promise.all([
    supabase.rpc("preview_logic_answer", { p_question_id: parsed.data.questionId, p_answer: parsed.data.answer as Json }),
    supabase.from("examination_questions").select("max_score").eq("id", parsed.data.questionId).maybeSingle(),
  ]);
  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    if (error) console.error("[previewLogicAnswer]", error.message);
    return { ok: false, error: error?.code === "42501" ? "forbidden" : "server" };
  }
  const r = data as Record<string, unknown>;
  return {
    ok: true,
    score: Number(r.score ?? 0),
    correct: Number(r.correct ?? 0),
    total: Number(r.total ?? 0),
    maxScore: Number(q?.max_score ?? 0),
  };
}

export type FinishExamResult = { ok: true; submittedAt: string } | { ok: false; error: string };

/**
 * Hand in the examination before time is up. The database checks that the
 * session is the student's own and still running, then sets it to
 * 'submitted'; from then on every save, run and submit is refused by the
 * database. The browser saves pending answers before calling this.
 */
export async function finishExam(input: unknown): Promise<FinishExamResult> {
  const user = await authorize("student");
  if (!user) return { ok: false, error: "session" };
  const sessionId =
    input && typeof input === "object" ? (input as Record<string, unknown>).sessionId : undefined;
  if (typeof sessionId !== "string" || !isUuid(sessionId)) return { ok: false, error: "session_not_found" };
  if (!(await rateLimit(`exam-finish:${user.id}`, LIMITS.examStart.limit, LIMITS.examStart.windowSeconds))) {
    return { ok: false, error: "rate_limited" };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finish_examination_session", { p_session_id: sessionId });
  const row = data?.[0];
  if (error || !row) {
    const msg = error?.message ?? "";
    if (msg.includes("FINISH_CLOSED")) return { ok: false, error: "finish_closed" };
    if (msg.includes("FINISH_NOT_FOUND")) return { ok: false, error: "session_not_found" };
    if (msg.includes("FINISH_FORBIDDEN")) return { ok: false, error: "forbidden" };
    console.error("[finishExam]", msg);
    return { ok: false, error: "server" };
  }
  return { ok: true, submittedAt: row.submitted_at };
}

export type SessionTimingResult =
  | { ok: true; status: string; closesAt: string; running: boolean; serverNow: string }
  | { ok: false; error: string };

/**
 * Status and closing time of the student's own session, on the database
 * clock. The open examination page calls it now and then so extra time given
 * by the teacher (or a reopened session) shows up without a reload.
 */
export async function getSessionTiming(input: unknown): Promise<SessionTimingResult> {
  const user = await authorize("student");
  if (!user) return { ok: false, error: "session" };
  const sessionId =
    input && typeof input === "object" ? (input as Record<string, unknown>).sessionId : undefined;
  if (typeof sessionId !== "string" || !isUuid(sessionId)) return { ok: false, error: "session_not_found" };
  if (!(await rateLimit(`exam-timing:${user.id}`, LIMITS.sessionTiming.limit, LIMITS.sessionTiming.windowSeconds))) {
    return { ok: false, error: "rate_limited" };
  }

  const supabase = await createClient();
  // The page is open again after the teacher reopened the session: start the minutes.
  await supabase.rpc("claim_reopened_time", { p_session_id: sessionId });
  const { data, error } = await supabase.rpc("examination_session_timing", { p_session_id: sessionId });
  const row = data?.[0];
  if (error || !row) {
    if (error) console.error("[getSessionTiming]", error.message);
    return { ok: false, error: error ? "server" : "session_not_found" };
  }
  return { ok: true, status: row.status, closesAt: row.closes_at, running: row.running, serverNow: row.server_now };
}
