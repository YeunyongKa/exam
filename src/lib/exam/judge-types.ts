/**
 * Shapes exchanged between the judge Server Actions and the browser.
 * Hidden test cases never appear in a student's result: students only receive
 * cases with `hidden: false`, and their pass counts only when scores are released.
 */
import type { Verdict } from "@/lib/judge0/verdict";
import type { Dictionary } from "@/lib/i18n/dictionaries";

export type { Verdict };

export type DisplayCase = {
  /** Test case number, or null for a run with the student's own input. */
  position: number | null;
  hidden: boolean;
  input: string;
  expected: string | null;
  stdout: string;
  stderr: string;
  compileOutput: string;
  verdict: Verdict;
  timeMs: number | null;
  memoryKb: number | null;
};

export type RunResult =
  | { ok: true; kind: "samples" | "custom" | "all"; cases: DisplayCase[]; score?: number; maxScore?: number }
  | { ok: false; error: string };

export type PublicCaseVerdict = { position: number; verdict: Verdict; timeMs: number | null; memoryKb: number | null };

export type SubmissionView = {
  questionId: string;
  submissionId: string;
  languageKey: string;
  status: "pending" | "grading" | "graded" | "error";
  submittedAt: string;
  gradedAt: string | null;
  scoresVisible: boolean;
  score: number | null;
  maxScore: number;
  passed: number | null;
  total: number | null;
  publicResults: PublicCaseVerdict[];
};

export type SubmitResult = { ok: true; submission: SubmissionView } | { ok: false; error: string };

/** Output shown in the browser is cut to this many characters per stream. */
export const DISPLAY_OUTPUT_LIMIT = 20_000;

export function clip(s: string, limit = DISPLAY_OUTPUT_LIMIT): string {
  return s.length > limit ? `${s.slice(0, limit)}\n…` : s;
}

/** Label of a submission status (usable on the server and in the browser). */
export function submissionStatusLabel(L: Dictionary["judge"], s: SubmissionView["status"]): string {
  return s === "graded" ? L.statusGraded : s === "error" ? L.statusError : s === "grading" ? L.statusGrading : L.statusPending;
}
