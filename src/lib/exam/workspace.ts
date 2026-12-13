/**
 * Pure helpers for the examination workspace (no I/O, unit-tested).
 */

export const MAX_SOURCE_LENGTH = 100_000;

/** Maps a database error from start_examination_session to a dictionary error key. */
export function sessionErrorKey(error: { message?: string; code?: string } | null | undefined): string {
  const msg = error?.message ?? "";
  if (msg.includes("SESSION_NOT_STARTED")) return "session_not_started";
  if (msg.includes("SESSION_EXAM_ENDED")) return "session_exam_ended";
  if (msg.includes("SESSION_EXAM_CLOSED")) return "session_exam_closed";
  if (msg.includes("SESSION_SEB_REQUIRED")) return "session_seb_required";
  if (msg.includes("SESSION_EXAM_NOT_FOUND")) return "session_not_found";
  if (msg.includes("SESSION_NOT_STUDENT")) return "forbidden";
  return "server";
}

/**
 * Milliseconds until the session closes, measured on the server clock.
 * `clockOffsetMs` = server time − browser time, taken when the page loaded,
 * so a wrong clock on the student's computer does not change the countdown.
 */
export function remainingMs(closesAtIso: string, browserNow: number, clockOffsetMs: number): number {
  const closes = new Date(closesAtIso).getTime();
  if (Number.isNaN(closes)) return 0;
  return Math.max(0, closes - (browserNow + clockOffsetMs));
}

/**
 * The session closes at the earlier of its own deadline and the examination
 * end plus the extra time a teacher gave this one student (same rule as
 * private.session_closes_at in the database).
 */
export function sessionClosesAt(deadlineIso: string, examEndIso: string, extraSeconds = 0): string {
  const extraMs = Math.max(0, extraSeconds || 0) * 1000;
  const deadline = new Date(deadlineIso).getTime();
  const end = new Date(examEndIso).getTime() + extraMs;
  if (deadline <= end) return deadlineIso;
  return extraMs === 0 ? examEndIso : new Date(end).toISOString();
}

/** "1:05:09" or "05:09". Rounds up, so "00:00" means really over. */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Colour of the countdown: calm, then amber under 10 minutes, red under 2. */
export function timerTone(ms: number): "normal" | "warning" | "danger" {
  if (ms <= 2 * 60_000) return "danger";
  if (ms <= 10 * 60_000) return "warning";
  return "normal";
}

export type LanguageOption = { key: string; name: string; monaco: string; template: string };

/**
 * The code each language starts with for one question: the saved answer for
 * its language, otherwise the question's starter code, otherwise the
 * language's default template.
 */
export function initialDrafts(
  languages: LanguageOption[],
  starterCode: unknown,
  saved: { language_key: string; source_code: string } | null | undefined,
): Record<string, string> {
  const starters = starterCode && typeof starterCode === "object" && !Array.isArray(starterCode)
    ? (starterCode as Record<string, unknown>)
    : {};
  const drafts: Record<string, string> = {};
  for (const lang of languages) {
    const s = starters[lang.key];
    drafts[lang.key] = typeof s === "string" && s.length > 0 ? s : lang.template;
  }
  if (saved && saved.language_key in drafts) drafts[saved.language_key] = saved.source_code;
  return drafts;
}

/** Starter code of one language for a question (for "reset"). */
export function starterFor(lang: LanguageOption, starterCode: unknown): string {
  const s =
    starterCode && typeof starterCode === "object" && !Array.isArray(starterCode)
      ? (starterCode as Record<string, unknown>)[lang.key]
      : undefined;
  return typeof s === "string" && s.length > 0 ? s : lang.template;
}

/** Initial language for a question: the saved one if still allowed, else the first allowed. */
export function initialLanguage(languages: LanguageOption[], savedKey: string | null | undefined): string {
  if (savedKey && languages.some((l) => l.key === savedKey)) return savedKey;
  return languages[0]?.key ?? "";
}

/** Formats limits for display. */
export function formatTimeLimit(ms: number): string {
  return ms % 1000 === 0 ? `${ms / 1000} s` : `${(ms / 1000).toFixed(1)} s`;
}
export function formatMemoryLimit(kb: number): string {
  return kb % 1024 === 0 ? `${kb / 1024} MB` : `${(kb / 1024).toFixed(1)} MB`;
}

/** Whether a session can still be worked on (server clock by default). */
export function sessionIsRunning(
  session: { status: string; deadline_at: string; extra_seconds?: number | null },
  exam: { status: string; end_at: string },
  now: number = Date.now(),
): boolean {
  return (
    session.status === "in_progress" &&
    exam.status === "published" &&
    new Date(sessionClosesAt(session.deadline_at, exam.end_at, session.extra_seconds ?? 0)).getTime() > now
  );
}

export type FinishQuestionState = {
  /** Question number shown to the student (1-based). */
  n: number;
  /** Programming question (graded from "Submit Answer"), not an auto-graded one. */
  isCode: boolean;
  /** An answer is stored on the server. */
  saved: boolean;
  /** Changed in the browser since the last save. */
  dirty: boolean;
  savedAt: string | null;
  /** Time of the final submission of a programming question. */
  submittedAt: string | null;
};

/**
 * What the "hand in" dialog warns about.
 * - unanswered: nothing saved and nothing typed (any question type).
 * - notSubmitted: programming questions whose current code was never sent
 *   with "Submit Answer" (no submission, or code changed after the last
 *   one). Only the last submission is graded, as when time runs out.
 */
export function finishChecklist(qs: FinishQuestionState[]): { unanswered: number[]; notSubmitted: number[] } {
  const unanswered: number[] = [];
  const notSubmitted: number[] = [];
  for (const q of qs) {
    const hasAnswer = q.saved || q.dirty || Boolean(q.submittedAt);
    if (!hasAnswer) {
      unanswered.push(q.n);
      continue;
    }
    if (!q.isCode) continue;
    const changedAfterSubmit =
      q.dirty ||
      (q.savedAt !== null && q.submittedAt !== null && new Date(q.savedAt).getTime() > new Date(q.submittedAt).getTime());
    if (!q.submittedAt || changedAfterSubmit) notSubmitted.push(q.n);
  }
  return { unanswered, notSubmitted };
}

/**
 * Reopened by the teacher and waiting for the student: the extra minutes
 * start when the student opens the examination again (before resume-by).
 */
export function sessionWaitsForStudent(
  session: { status: string; pending_extra_minutes?: number | null; pending_resume_by?: string | null },
  now: number = Date.now(),
): boolean {
  return (
    session.status === "in_progress" &&
    (session.pending_extra_minutes ?? 0) > 0 &&
    !!session.pending_resume_by &&
    new Date(session.pending_resume_by).getTime() > now
  );
}
