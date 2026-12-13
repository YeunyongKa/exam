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

/** Maps a database error from extend_examination_session to a dictionary error key. */
function extendErrorKey(error: { message?: string; code?: string } | null): string {
  const msg = error?.message ?? "";
  if (msg.includes("EXTEND_EXAM_NOT_PUBLISHED")) return "extend_exam_not_published";
  if (msg.includes("EXTEND_TERMINATED")) return "extend_terminated";
  if (msg.includes("EXTEND_INVALID")) return "invalid_value";
  if (msg.includes("EXTEND_FORBIDDEN") || error?.code === "42501") return "forbidden";
  return "server";
}

/**
 * Teacher gives one student extra minutes (internet or computer failure...).
 * The database checks that the teacher teaches this examination, moves the
 * session's closing time, reopens it if its time had run out or it was
 * handed in, keeps a history row and writes the audit log, in one step.
 */
export async function extendSessionTime(_prev: FormState, formData: FormData): Promise<FormState> {
  const guard = await staffGuard();
  if ("error" in guard) return { error: guard.error };
  const sessionId = formText(formData, "sessionId");
  const examId = formText(formData, "examId");
  if (!isUuid(sessionId) || !isUuid(examId)) return { error: "invalid_value" };
  const minutesText = formText(formData, "minutes").trim();
  const minutes = /^\d{1,3}$/.test(minutesText) ? Number(minutesText) : NaN;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 600) {
    return { fields: { minutes: "extend_minutes_range" } };
  }
  const reason = formText(formData, "reason").trim();
  if (reason.length > 500) return { fields: { reason: "too_long" } };

  const supabase = await createClient();
  // The session must belong to this examination (the page's URL).
  const { data: owned } = await supabase
    .from("examination_sessions")
    .select("id")
    .eq("id", sessionId)
    .eq("examination_id", examId)
    .maybeSingle();
  if (!owned) return { error: "forbidden" };

  const { data, error } = await supabase.rpc("extend_examination_session", {
    p_session_id: sessionId,
    p_minutes: minutes,
    p_reason: reason || undefined,
  });
  const row = data?.[0];
  if (error || !row) {
    const key = extendErrorKey(error);
    if (key === "server") console.error("[extendSessionTime]", error?.message);
    return { error: key };
  }
  revalidatePath(`/teacher/exams/${examId}/monitor`);
  revalidatePath(`/teacher/exams/${examId}/monitor/${sessionId}`);
  revalidatePath(`/teacher/exams/${examId}/submissions`);
  return {
    ok: true,
    nonce: Date.now(),
    info: {
      minutes: row.reopened ? row.pending_minutes : minutes,
      closesAt: row.closes_at ?? "",
      waitsUntil: row.waits_until ?? "",
      reopened: row.reopened ? 1 : 0,
    },
  };
}
