import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Fixed-window rate limit stored in Postgres (private.rate_limits), so it
 * works across Vercel serverless instances.
 *
 * Fails open if the database call itself errors, so a rate-limit outage does
 * not lock students out during an exam; the error is logged.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number) {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("check_rate_limit", {
    p_key: key,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    console.error("[rate-limit] check failed", error.message);
    return true;
  }
  return data === true;
}

export const LIMITS = {
  // A whole computer lab may share one public IP, so the per-IP limit is generous.
  loginPerIp: { limit: 300, windowSeconds: 300 },
  loginPerIdentifier: { limit: 10, windowSeconds: 900 },
  adminWrites: { limit: 120, windowSeconds: 60 },
  staffWrites: { limit: 240, windowSeconds: 60 },
  // Each import may create hundreds of accounts.
  studentImport: { limit: 20, windowSeconds: 600 },
  passwordChange: { limit: 5, windowSeconds: 900 },
  // Starting / resuming an examination (page reloads included).
  examStart: { limit: 30, windowSeconds: 300 },
  // Saving code: manual saves, question switches and (Phase 5) auto-save.
  answerSave: { limit: 90, windowSeconds: 60 },
  // Judge0: Run Code, Submit Answer and teachers' "grade again".
  codeRun: { limit: 20, windowSeconds: 60 },
  submit: { limit: 10, windowSeconds: 60 },
  regrade: { limit: 20, windowSeconds: 60 },
  // Behaviour log batches from the examination page (Phase 6).
  activity: { limit: 120, windowSeconds: 60 },
  // The open examination page asks every 30 s whether the teacher gave extra time.
  sessionTiming: { limit: 30, windowSeconds: 60 },
} as const;
