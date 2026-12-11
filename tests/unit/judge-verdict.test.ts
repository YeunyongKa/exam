import { describe, expect, it } from "vitest";
import { judge0Limits, outputsMatch, scoreOf, verdictOf, type RawExecution } from "@/lib/judge0/verdict";
import { runCodeSchema, submitAnswerSchema } from "@/lib/validation/judge";
import { clip } from "@/lib/exam/judge-types";

const exec = (over: Partial<RawExecution> = {}): RawExecution => ({
  statusId: 3,
  stdout: "",
  stderr: "",
  compileOutput: "",
  memoryKb: 7000,
  ...over,
});
const py = { mode: "trim_trailing" as const, memoryLimitKb: 131072, languageKey: "python3" };

describe("outputsMatch", () => {
  it("exact compares byte for byte, but not line-ending style", () => {
    expect(outputsMatch("3\n", "3\n", "exact")).toBe(true);
    expect(outputsMatch("3", "3\n", "exact")).toBe(false);
    expect(outputsMatch("3 \n", "3\n", "exact")).toBe(false);
    expect(outputsMatch("1\n2\n", "1\r\n2\r\n", "exact")).toBe(true);
  });

  it("trim_trailing ignores trailing spaces and blank lines at the end only", () => {
    expect(outputsMatch("3  \n\n\n", "3", "trim_trailing")).toBe(true);
    expect(outputsMatch("a b\nc", "a b \nc\n", "trim_trailing")).toBe(true);
    expect(outputsMatch(" 3", "3", "trim_trailing")).toBe(false);
    expect(outputsMatch("1\n\n2", "1\n2", "trim_trailing")).toBe(false);
    expect(outputsMatch("", "", "trim_trailing")).toBe(true);
  });

  it("ignore_whitespace compares tokens", () => {
    expect(outputsMatch("1  2\n3", "1 2 3", "ignore_whitespace")).toBe(true);
    expect(outputsMatch("12 3", "1 2 3", "ignore_whitespace")).toBe(false);
  });
});

describe("verdictOf", () => {
  it("compares output when Judge0 finished normally", () => {
    expect(verdictOf(exec({ stdout: "3\n" }), "3", py)).toBe("accepted");
    expect(verdictOf(exec({ stdout: "4\n" }), "3", py)).toBe("wrong_answer");
  });

  it("a custom-input run that finished is accepted", () => {
    expect(verdictOf(exec({ stdout: "anything" }), null, py)).toBe("accepted");
  });

  it("maps time limit and compilation errors", () => {
    expect(verdictOf(exec({ statusId: 5 }), "3", py)).toBe("time_limit_exceeded");
    expect(verdictOf(exec({ statusId: 6 }), "3", { ...py, languageKey: "c" })).toBe("compilation_error");
  });

  it("Python syntax errors are reported as compilation errors", () => {
    const stderr = '  File "script.py", line 1\n    print(\n         ^\nSyntaxError: unexpected EOF while parsing\n';
    expect(verdictOf(exec({ statusId: 11, stderr }), "3", py)).toBe("compilation_error");
    expect(verdictOf(exec({ statusId: 11, stderr: "IndentationError: expected an indented block" }), "3", py)).toBe(
      "compilation_error",
    );
  });

  it("other runtime errors", () => {
    const stderr = "Traceback (most recent call last):\nZeroDivisionError: integer division or modulo by zero\n";
    expect(verdictOf(exec({ statusId: 11, stderr }), "3", py)).toBe("runtime_error");
    expect(verdictOf(exec({ statusId: 7 }), "3", py)).toBe("runtime_error");
  });

  it("memory limit: MemoryError or killed at the limit", () => {
    expect(verdictOf(exec({ statusId: 11, stderr: "MemoryError" }), "3", py)).toBe("memory_limit_exceeded");
    expect(verdictOf(exec({ statusId: 11, memoryKb: 131072, stderr: "Killed" }), "3", py)).toBe("memory_limit_exceeded");
  });

  it("anything else is a judge error", () => {
    expect(verdictOf(exec({ statusId: 13 }), "3", py)).toBe("internal_error");
    expect(verdictOf(exec({ statusId: 14 }), "3", py)).toBe("internal_error");
  });
});

describe("scoreOf (same rule as the database)", () => {
  const cases = [
    { weight: 1, verdict: "accepted" as const },
    { weight: 3, verdict: "wrong_answer" as const },
  ];
  it("partial uses weights and rounds to 2 decimals", () => {
    expect(scoreOf(cases, 10, "partial")).toBe(2.5);
    expect(scoreOf([{ weight: 1, verdict: "accepted" }, { weight: 2, verdict: "runtime_error" }], 10, "partial")).toBe(3.33);
  });
  it("all or nothing", () => {
    expect(scoreOf(cases, 10, "all_or_nothing")).toBe(0);
    expect(scoreOf([{ weight: 1, verdict: "accepted" }], 10, "all_or_nothing")).toBe(10);
  });
  it("no cases → 0", () => {
    expect(scoreOf([], 10, "partial")).toBe(0);
  });
});

describe("judge0Limits", () => {
  const max = { cpuSeconds: 15, wallSeconds: 20, memoryKb: 512000 };
  it("converts ms to seconds and adds wall time", () => {
    expect(judge0Limits(2000, 131072, max)).toEqual({ cpu_time_limit: 2, wall_time_limit: 6, memory_limit: 131072 });
  });
  it("clamps to what the Judge0 instance accepts", () => {
    const l = judge0Limits(20000, 1048576, max);
    expect(l.cpu_time_limit).toBe(15);
    expect(l.wall_time_limit).toBe(20);
    expect(l.memory_limit).toBe(512000);
  });
});

describe("judge input validation", () => {
  const base = {
    sessionId: "11111111-1111-4111-8111-111111111111",
    questionId: "22222222-2222-4222-8222-222222222222",
    languageKey: "python3",
    sourceCode: "print(1)",
  };
  it("accepts a normal run and submit", () => {
    expect(runCodeSchema.safeParse({ ...base, customInput: "1 2" }).success).toBe(true);
    expect(submitAnswerSchema.safeParse(base).success).toBe(true);
  });
  it("rejects empty or huge code and huge input", () => {
    expect(submitAnswerSchema.safeParse({ ...base, sourceCode: "" }).success).toBe(false);
    expect(runCodeSchema.safeParse({ ...base, sourceCode: "x".repeat(100_001) }).success).toBe(false);
    expect(runCodeSchema.safeParse({ ...base, customInput: "x".repeat(100_001) }).success).toBe(false);
  });
  it("rejects malformed ids", () => {
    expect(submitAnswerSchema.safeParse({ ...base, sessionId: "abc" }).success).toBe(false);
  });
});

describe("clip", () => {
  it("cuts long output", () => {
    expect(clip("abc", 10)).toBe("abc");
    expect(clip("abcdef", 3)).toBe("abc\n…");
  });
});
