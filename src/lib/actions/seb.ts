"use server";

import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit, LIMITS } from "@/lib/rate-limit";
import { parseKeyList } from "@/lib/seb/config";
import { grantSeb, parseJsKeys, verifySebRequest } from "@/lib/seb/server";
import { dbErrorState, formText, isUuid, staffGuard, type FormState } from "./helpers";

export type SebCheckResult = { ok: true } | { ok: false; error: string };

/**
 * Called by the examination page inside Safe Exam Browser when it opens and
 * then every minute. When the request really comes from SEB with this
 * examination's configuration, the student may save answers for the next
 * few minutes. A normal browser never passes, so its saves are refused by the
 * database.
 */
export async function refreshSebAccess(input: unknown): Promise<SebCheckResult> {
  const user = await authorize("student");
  if (!user) return { ok: false, error: "session" };
  const r = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const examId = r.examId;
  if (!isUuid(examId)) return { ok: false, error: "session_not_found" };
  if (!(await rateLimit(`seb:${user.id}`, LIMITS.activity.limit, LIMITS.activity.windowSeconds))) {
    return { ok: false, error: "rate_limited" };
  }

  if (await verifySebRequest(examId, parseJsKeys(r.keys))) {
    return (await grantSeb(examId, user.id)) ? { ok: true } : { ok: false, error: "server" };
  }

  // Keep a trace for the teacher when a running session fails the check.
  const admin = createAdminClient();
  const { data: session } = await admin
    .from("examination_sessions")
    .select("id, status")
    .eq("examination_id", examId)
    .eq("student_id", user.id)
    .maybeSingle();
  if (session?.status === "in_progress") {
    const { error } = await admin.from("exam_activity_logs").insert({
      examination_id: examId,
      session_id: session.id,
      student_id: user.id,
      event_type: "seb_check_failed",
      severity: "warning",
      details: { js: Boolean(r.keys) },
    });
    if (error) console.error("[refreshSebAccess] log", error.message);
  }
  return { ok: false, error: "seb_required" };
}

/** Teacher: quit password and (optional) extra keys of an examination's SEB setup. */
export async function saveSebSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const guard = await staffGuard();
  if ("error" in guard) return { error: guard.error };
  const examId = formText(formData, "examId");
  if (!isUuid(examId)) return { error: "forbidden" };

  const quitPassword = formText(formData, "quitPassword").trim();
  if (quitPassword && (quitPassword.length < 4 || quitPassword.length > 100)) {
    return { fields: { quitPassword: "seb_quit_password_length" } };
  }
  const rawConfig = formText(formData, "configKeys");
  const rawBek = formText(formData, "browserExamKeys");
  const configKeys = parseKeyList(rawConfig);
  const browserExamKeys = parseKeyList(rawBek);
  const fields: Record<string, string> = {};
  if (rawConfig.trim() && configKeys.length === 0) fields.configKeys = "seb_key_format";
  if (rawBek.trim() && browserExamKeys.length === 0) fields.browserExamKeys = "seb_key_format";
  if (Object.keys(fields).length) return { fields };

  // RLS: only teachers of the examination's course (or an administrator).
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("examination_seb_settings")
    .upsert(
      {
        examination_id: examId,
        quit_password: quitPassword || null,
        config_key_hashes: configKeys,
        browser_exam_keys: browserExamKeys,
      },
      { onConflict: "examination_id" },
    )
    .select("examination_id");
  if (error || !data?.length) return dbErrorState(error ?? { code: "42501" }, "saveSebSettings");
  revalidatePath(`/teacher/exams/${examId}`);
  return { ok: true, nonce: Date.now() };
}
