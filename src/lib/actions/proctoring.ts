"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { writeAudit } from "@/lib/audit";
import { formText, isUuid, staffGuard, type FormState } from "./helpers";

const STATUSES = ["required", "reviewed", "not_required"] as const;

/**
 * Teacher marks a session's behaviour log as reviewed (or as needing review).
 * Row Level Security allows it only for teachers of the examination; the
 * column privilege allows nothing but review_status.
 */
export async function setSessionReviewStatus(_prev: FormState, formData: FormData): Promise<FormState> {
  const guard = await staffGuard();
  if ("error" in guard) return { error: guard.error };
  const sessionId = formText(formData, "sessionId");
  const examId = formText(formData, "examId");
  const status = formText(formData, "status") as (typeof STATUSES)[number];
  if (!isUuid(sessionId) || !isUuid(examId) || !STATUSES.includes(status)) return { error: "invalid_value" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("examination_sessions")
    .update({ review_status: status })
    .eq("id", sessionId)
    .eq("examination_id", examId)
    .select("id");
  if (error || !data || data.length === 0) {
    if (error) console.error("[setSessionReviewStatus]", error.message);
    return { error: error ? "server" : "forbidden" };
  }
  await writeAudit({
    actorId: guard.user.id,
    action: "exam.session_review_status",
    tableName: "examination_sessions",
    recordId: sessionId,
    details: { review_status: status },
  });
  revalidatePath(`/teacher/exams/${examId}/monitor`);
  revalidatePath(`/teacher/exams/${examId}/monitor/${sessionId}`);
  return { ok: true, nonce: Date.now() };
}
