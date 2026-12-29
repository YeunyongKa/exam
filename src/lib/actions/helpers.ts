import "server-only";
import { authorize, type CurrentUser } from "@/lib/auth/dal";
import { rateLimit, LIMITS } from "@/lib/rate-limit";

/** Result of every form action in the course / exam area. */
export type FormState = {
  ok?: boolean;
  error?: string;
  /** Extra error keys, e.g. what is missing before publishing. */
  details?: string[];
  fields?: Record<string, string>;
  /** Changes on every successful submit so forms can reset. */
  nonce?: number;
  /** Free-form information for the UI (counts, unknown IDs...). */
  info?: Record<string, string | number | string[]>;
};

/** Signed-in teacher or administrator, within the write rate limit. */
export async function staffGuard(): Promise<{ user: CurrentUser } | { error: string }> {
  const user = await authorize("teacher", "admin");
  if (!user) return { error: "forbidden" };
  const ok = await rateLimit(`staff:${user.id}`, LIMITS.staffWrites.limit, LIMITS.staffWrites.windowSeconds);
  if (!ok) return { error: "rate_limited" };
  return { user };
}

type DbError = { message?: string; code?: string; details?: string | null } | null | undefined;

/**
 * Maps a PostgREST / Postgres error to a dictionary error key. The database
 * raises named exceptions (EXAM_...) from the Phase 2 triggers.
 */
export function dbErrorKey(error: DbError): string {
  const msg = error?.message ?? "";
  if (msg.includes("EXAM_CONTENT_LOCKED")) return "exam_locked";
  if (msg.includes("EXAM_HAS_SESSIONS")) return "exam_has_sessions";
  if (msg.includes("EXAM_NOT_PUBLISHABLE")) return "exam_not_publishable";
  if (msg.includes("EXAM_INVALID_TRANSITION")) return "exam_invalid_transition";
  if (msg.includes("EXAM_NOT_ARCHIVED")) return "exam_not_archived";
  if (msg.includes("EXAM_TITLE_MISMATCH")) return "exam_title_mismatch";
  if (msg.includes("COURSE_CODE_MISMATCH")) return "course_code_mismatch";
  if (msg.includes("STUDENTS_IN_EXAM")) return "students_in_exam";
  if (msg.includes("EXAM_COURSE_IMMUTABLE")) return "forbidden";
  if (msg.includes("BANK_FORBIDDEN")) return "forbidden";
  if (msg.includes("BANK_TOO_MANY")) return "bank_too_many";
  if (msg.includes("BANK_COUNT_RANGE")) return "bank_count_range";
  if (msg.includes("BANK_POOL_TOO_SMALL")) return "bank_pool_too_small";
  if (msg.includes("GROUP_OTHER_EXAM")) return "forbidden";
  if (msg.includes("BANK_FOLDER_PARENT")) return "forbidden";
  if (msg.includes("BANK_FOLDER_CYCLE")) return "bank_folder_cycle";
  if (msg.includes("BANK_FOLDER_DEPTH")) return "bank_folder_depth";
  if (msg.includes("question_bank_categories_sibling_name_key")) return "bank_folder_exists";
  if (msg.includes("question_bank_categories_name_no_slash")) return "bank_folder_slash";
  if (/not a teacher/i.test(msg)) return "not_a_teacher";
  if (/not a student/i.test(msg)) return "not_a_student";
  switch (error?.code) {
    case "23505":
      return "duplicate";
    case "23503":
      return "in_use";
    case "42501":
      return "forbidden";
    case "23514":
      return "invalid_value";
    default:
      return "server";
  }
}

export function dbErrorState(error: DbError, context: string): FormState {
  const key = dbErrorKey(error);
  if (key === "server") console.error(`[${context}]`, error?.message);
  if (key === "exam_not_publishable") {
    return { error: key, details: (error?.details ?? "").split(",").filter(Boolean) };
  }
  return { error: key };
}

export function formText(formData: FormData, key: string): string {
  const v = formData.get(key);
  return typeof v === "string" ? v : "";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}
