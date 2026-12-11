/**
 * Pure grading helpers (no I/O, unit-tested): output comparison, mapping a
 * Judge0 status to a verdict, and the score rule (the database applies the
 * same rule in record_submission_grading; this copy is for previews).
 */

export type ComparisonMode = "exact" | "trim_trailing" | "ignore_whitespace";

export type Verdict =
  | "accepted"
  | "wrong_answer"
  | "compilation_error"
  | "runtime_error"
  | "time_limit_exceeded"
  | "memory_limit_exceeded"
  | "internal_error";

/** Line endings typed in a browser textarea arrive as CRLF; never let that decide a verdict. */
function normalizeNewlines(s: string): string {
  return s.replace(/\r\n?/g, "\n");
}

/** Compares program output with the expected output using the question's mode. */
export function outputsMatch(actual: string, expected: string, mode: ComparisonMode): boolean {
  const a = normalizeNewlines(actual);
  const e = normalizeNewlines(expected);
  switch (mode) {
    case "exact":
      return a === e;
    case "ignore_whitespace": {
      const tokens = (s: string) => s.split(/\s+/).filter(Boolean);
      const ta = tokens(a);
      const te = tokens(e);
      return ta.length === te.length && ta.every((t, i) => t === te[i]);
    }
    case "trim_trailing":
    default: {
      const lines = (s: string) => {
        const out = s.split("\n").map((l) => l.replace(/[ \t\f\v]+$/, ""));
        while (out.length > 0 && out[out.length - 1] === "") out.pop();
        return out;
      };
      const la = lines(a);
      const le = lines(e);
      return la.length === le.length && la.every((l, i) => l === le[i]);
    }
  }
}

/** Judge0 status ids (same in Judge0 CE and Extra CE). */
export const JUDGE0_STATUS = {
  IN_QUEUE: 1,
  PROCESSING: 2,
  ACCEPTED: 3,
  WRONG_ANSWER: 4,
  TIME_LIMIT_EXCEEDED: 5,
  COMPILATION_ERROR: 6,
  // 7–12: runtime errors (SIGSEGV, SIGXFSZ, SIGFPE, SIGABRT, NZEC, other)
  INTERNAL_ERROR: 13,
  EXEC_FORMAT_ERROR: 14,
} as const;

const PYTHON_SYNTAX = /\b(SyntaxError|IndentationError|TabError)\b/;
const MEMORY_ERROR = /\bMemoryError\b|std::bad_alloc|OutOfMemoryError|Out of memory/i;

export type RawExecution = {
  statusId: number;
  stdout: string;
  stderr: string;
  compileOutput: string;
  memoryKb: number | null;
};

/**
 * The verdict of one execution. Judge0 is asked to run the program only (no
 * expected output is sent), so "Accepted" from Judge0 means "finished
 * normally" and the output comparison happens here.
 *
 * `expected` null means a run with the student's own input: there is nothing
 * to compare, and a normal finish is reported as "accepted".
 */
export function verdictOf(
  run: RawExecution,
  expected: string | null,
  opts: { mode: ComparisonMode; memoryLimitKb: number; languageKey: string },
): Verdict {
  const { statusId } = run;
  if (statusId === JUDGE0_STATUS.ACCEPTED || statusId === JUDGE0_STATUS.WRONG_ANSWER) {
    if (expected === null) return "accepted";
    return outputsMatch(run.stdout, expected, opts.mode) ? "accepted" : "wrong_answer";
  }
  if (statusId === JUDGE0_STATUS.TIME_LIMIT_EXCEEDED) return "time_limit_exceeded";
  if (statusId === JUDGE0_STATUS.COMPILATION_ERROR) return "compilation_error";
  if (statusId >= 7 && statusId <= 12) {
    // Python has no compile step: a syntax error shows up as a runtime error.
    if (opts.languageKey.startsWith("python") && PYTHON_SYNTAX.test(lastLines(run.stderr))) {
      return "compilation_error";
    }
    // Judge0 has no separate memory status; the program is killed or raises.
    if (
      MEMORY_ERROR.test(run.stderr) ||
      (run.memoryKb !== null && opts.memoryLimitKb > 0 && run.memoryKb >= opts.memoryLimitKb * 0.95)
    ) {
      return "memory_limit_exceeded";
    }
    return "runtime_error";
  }
  return "internal_error";
}

function lastLines(s: string): string {
  return s.trimEnd().split("\n").slice(-2).join("\n");
}

/** Score of a submission (mirror of the database rule, for teacher previews). */
export function scoreOf(
  cases: { weight: number; verdict: Verdict }[],
  maxScore: number,
  mode: "partial" | "all_or_nothing",
): number {
  const total = cases.reduce((s, c) => s + c.weight, 0);
  if (cases.length === 0 || total <= 0) return 0;
  if (mode === "all_or_nothing") return cases.every((c) => c.verdict === "accepted") ? maxScore : 0;
  const passed = cases.filter((c) => c.verdict === "accepted").reduce((s, c) => s + c.weight, 0);
  return Math.min(maxScore, Math.round((maxScore * passed * 100) / total) / 100);
}

/** Judge0 CPU limit (seconds) and wall limit from a question's limit in ms, clamped to the instance maximum. */
export function judge0Limits(
  timeLimitMs: number,
  memoryLimitKb: number,
  max: { cpuSeconds: number; wallSeconds: number; memoryKb: number },
) {
  const cpu = Math.min(Math.max(timeLimitMs / 1000, 0.1), max.cpuSeconds);
  // Wall time allows for a busy judge (and for programs waiting on input).
  const wall = Math.max(cpu, Math.min(Math.max(cpu * 3, cpu + 2), max.wallSeconds));
  const memory = Math.min(Math.max(memoryLimitKb, 2048), max.memoryKb);
  return {
    cpu_time_limit: Math.round(cpu * 1000) / 1000,
    wall_time_limit: Math.round(wall * 1000) / 1000,
    memory_limit: memory,
  };
}
