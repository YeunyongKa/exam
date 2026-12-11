import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { PublicCaseVerdict, SubmissionView } from "./judge-types";

type Row = Database["public"]["Functions"]["examination_submission_summary"]["Returns"][number];

function toView(r: Row): SubmissionView {
  const pub = Array.isArray(r.public_results) ? (r.public_results as Record<string, unknown>[]) : [];
  return {
    questionId: r.question_id,
    submissionId: r.submission_id,
    languageKey: r.language_key,
    status: r.status,
    submittedAt: r.submitted_at,
    gradedAt: r.graded_at,
    scoresVisible: r.scores_visible,
    score: r.score === null ? null : Number(r.score),
    maxScore: Number(r.max_score),
    passed: r.passed_count,
    total: r.total_count,
    publicResults: pub.map(
      (p): PublicCaseVerdict => ({
        position: Number(p.position),
        verdict: p.verdict as PublicCaseVerdict["verdict"],
        timeMs: typeof p.time_ms === "number" ? p.time_ms : null,
        memoryKb: typeof p.memory_kb === "number" ? p.memory_kb : null,
      }),
    ),
  };
}

/** Final submission of each question of a session, as the caller may see it (database decides). */
export async function loadSubmissionSummary(
  db: SupabaseClient<Database>,
  sessionId: string,
): Promise<Record<string, SubmissionView>> {
  const { data, error } = await db.rpc("examination_submission_summary", { p_session_id: sessionId });
  if (error) console.error("[loadSubmissionSummary]", error.message);
  const out: Record<string, SubmissionView> = {};
  for (const r of data ?? []) out[r.question_id] = toView(r);
  return out;
}
