/**
 * Difficulty levels and per-student question sets (mode A: same questions,
 * own order; mode B: own questions drawn from groups). The database draws
 * and stores each student's set; these helpers only read it.
 */

export const DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const QUESTION_ORDERS = ["fixed", "by_level", "shuffle"] as const;
export type QuestionOrder = (typeof QUESTION_ORDERS)[number];

export function isDifficulty(v: unknown): v is Difficulty {
  return typeof v === "string" && (DIFFICULTIES as readonly string[]).includes(v);
}

export function isQuestionOrder(v: unknown): v is QuestionOrder {
  return typeof v === "string" && (QUESTION_ORDERS as readonly string[]).includes(v);
}

/** A form value: a difficulty, or null for "not set" (anything else). */
export function parseDifficulty(v: FormDataEntryValue | null | undefined): Difficulty | null {
  return isDifficulty(v) ? v : null;
}

/** Tailwind classes of the small difficulty badge. */
export const DIFFICULTY_TONE: Record<Difficulty, string> = {
  easy: "bg-emerald-50 text-emerald-800",
  medium: "bg-amber-50 text-amber-800",
  hard: "bg-rose-50 text-rose-800",
};

type ScoredQuestion = { max_score: number | string; draw_group_id?: string | null };
type Group = { id: string; draw_count: number };

/**
 * Full score of one student: every question outside a group, plus
 * draw_count questions of each group (all questions of a group have the
 * same score, which publishing checks).
 */
export function perStudentMaxScore(questions: ScoredQuestion[], groups: Group[]): number {
  let total = 0;
  for (const q of questions) if (!q.draw_group_id) total += Number(q.max_score);
  for (const g of groups) {
    const first = questions.find((q) => q.draw_group_id === g.id);
    if (first) total += Number(first.max_score) * g.draw_count;
  }
  return Math.round(total * 100) / 100;
}

/** How many questions each student answers. */
export function perStudentQuestionCount(questions: { draw_group_id?: string | null }[], groups: Group[]): number {
  const fixed = questions.filter((q) => !q.draw_group_id).length;
  return fixed + groups.reduce((s, g) => s + Math.min(g.draw_count, questions.filter((q) => q.draw_group_id === g.id).length), 0);
}

/**
 * Questions in the order this student sees them. Without a recorded set
 * (examinations without mode A/B) the teacher's order is used.
 */
export function orderForSession<T extends { id: string; position: number }>(
  questions: T[],
  sessionOrder: { question_id: string; position: number }[] | null | undefined,
): T[] {
  if (!sessionOrder || sessionOrder.length === 0) return [...questions].sort((a, b) => a.position - b.position);
  const at = new Map(sessionOrder.map((r) => [r.question_id, r.position]));
  return questions
    .filter((q) => at.has(q.id))
    .sort((a, b) => at.get(a.id)! - at.get(b.id)!);
}
