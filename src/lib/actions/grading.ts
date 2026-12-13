"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parseManualScore } from "@/lib/exam/grading";
import { formText, isUuid, staffGuard, type FormState } from "./helpers";

/**
 * The teacher's own score for one answer (essays, or overriding an automatic
 * score). Goes through the teacher's session: the database checks that they
 * teach the course, that the score fits the question, and records who graded
 * it and when. An empty score clears the teacher's score.
 */
export async function gradeSubmission(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const submissionId = formData.get("submissionId");
  if (!isUuid(examId) || !isUuid(submissionId)) return { error: "forbidden" };

  const score = parseManualScore(formText(formData, "score"));
  if (score === "invalid") return { fields: { score: "invalid_number" } };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("grade_submission_manually", {
    p_submission_id: submissionId,
    // null clears the teacher's score (the generated types say number only).
    p_score: score as number,
    p_note: formText(formData, "note").slice(0, 5000),
  });
  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("GRADE_SCORE_RANGE")) return { fields: { score: "grade_score_range" } };
    if (msg.includes("GRADE_FORBIDDEN") || error.code === "42501") return { error: "forbidden" };
    console.error("[gradeSubmission]", msg);
    return { error: "server" };
  }

  revalidatePath(`/teacher/exams/${examId}/submissions`, "layout");
  revalidatePath(`/teacher/exams/${examId}/grade`, "layout");
  return {
    ok: true,
    nonce: Date.now(),
    info: { finalScore: data?.final_score === null || data?.final_score === undefined ? "" : String(data.final_score) },
  };
}
