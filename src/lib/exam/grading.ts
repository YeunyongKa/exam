/**
 * Manual grading (pure helpers, unit-tested).
 */

/** "7.5" → 7.5, "" → null (clear), anything else → "invalid". At most 2 decimals. */
export function parseManualScore(text: string): number | null | "invalid" {
  const v = text.trim().replace(",", ".");
  if (v === "") return null;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(v)) return "invalid";
  return Number(v);
}

export type GradingState = "waiting" | "graded" | "auto";

/**
 * Where an answer stands for the teacher: an essay without the teacher's
 * score is "waiting"; one with it (or any answer the teacher scored) is
 * "graded"; everything else has its automatic score.
 */
export function gradingState(sub: { manual_score: number | null; review_status: string }, manualType: boolean): GradingState {
  if (sub.manual_score !== null) return "graded";
  if (manualType || sub.review_status === "required") return "waiting";
  return "auto";
}
