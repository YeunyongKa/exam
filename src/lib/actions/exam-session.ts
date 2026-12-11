"use server";

import { redirect } from "next/navigation";
import { authorize } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, LIMITS } from "@/lib/rate-limit";
import { getRequestInfo } from "@/lib/request";
import { sessionErrorKey } from "@/lib/exam/workspace";
import { saveAnswerSchema } from "@/lib/validation/answers";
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
  const { data, error } = await supabase.rpc("start_examination_session", { p_examination_id: examId });
  const row = data?.[0];
  if (error || !row) {
    const key = sessionErrorKey(error);
    if (key === "server") console.error("[startExam]", error?.message);
    return { error: key };
  }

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
    // 42501 = the RLS check failed: time is up, the session is finished,
    // or the request is not for the student's own session.
    if (error?.code === "42501") return { ok: false, error: "save_closed" };
    console.error("[saveAnswer]", error?.message);
    return { ok: false, error: "server" };
  }
  return { ok: true, revision: data.revision, savedAt: data.saved_at };
}
