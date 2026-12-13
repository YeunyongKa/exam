import { describe, expect, it } from "vitest";
import {
  formatMemoryLimit,
  formatRemaining,
  formatTimeLimit,
  initialDrafts,
  initialLanguage,
  remainingMs,
  sessionClosesAt,
  sessionErrorKey,
  sessionIsRunning,
  starterFor,
  timerTone,
  type LanguageOption,
} from "@/lib/exam/workspace";
import { finishChecklist } from "@/lib/exam/workspace";
import { saveAnswerSchema } from "@/lib/validation/answers";

const py: LanguageOption = { key: "python3", name: "Python 3", monaco: "python", template: "# py\n" };
const c: LanguageOption = { key: "c", name: "C", monaco: "c", template: "int main(){}\n" };

describe("countdown", () => {
  it("uses the server clock offset, not the browser clock", () => {
    const closes = "2026-12-20T10:00:00.000Z";
    const server = Date.parse("2026-12-20T09:50:00.000Z");
    const browserWrongBy1h = server + 3600_000;
    expect(remainingMs(closes, browserWrongBy1h, server - browserWrongBy1h)).toBe(600_000);
    expect(remainingMs(closes, server + 700_000, 0)).toBe(0);
    expect(remainingMs("not a date", server, 0)).toBe(0);
  });

  it("closes at the earlier of the deadline and the examination end", () => {
    expect(sessionClosesAt("2026-12-20T10:00:00Z", "2026-12-20T09:30:00Z")).toBe("2026-12-20T09:30:00Z");
    expect(sessionClosesAt("2026-12-20T09:00:00Z", "2026-12-20T09:30:00Z")).toBe("2026-12-20T09:00:00Z");
  });

  it("lets extra time for one student run past the examination end", () => {
    // 15 minutes granted after the end: deadline and allowance both moved.
    expect(sessionClosesAt("2026-12-20T09:45:00Z", "2026-12-20T09:30:00Z", 900)).toBe("2026-12-20T09:45:00Z");
    // The examination end moved 10 minutes earlier: still 15 minutes after it.
    expect(sessionClosesAt("2026-12-20T09:45:00Z", "2026-12-20T09:20:00Z", 900)).toBe("2026-12-20T09:35:00.000Z");
    const now = Date.parse("2026-12-20T09:40:00Z");
    const exam = { status: "published", end_at: "2026-12-20T09:30:00Z" };
    expect(sessionIsRunning({ status: "in_progress", deadline_at: "2026-12-20T09:45:00Z", extra_seconds: 900 }, exam, now)).toBe(true);
    expect(sessionIsRunning({ status: "in_progress", deadline_at: "2026-12-20T09:45:00Z", extra_seconds: 0 }, exam, now)).toBe(false);
  });

  it("formats remaining time and rounds up", () => {
    expect(formatRemaining(0)).toBe("00:00");
    expect(formatRemaining(1)).toBe("00:01");
    expect(formatRemaining(65_000)).toBe("01:05");
    expect(formatRemaining(3_909_000)).toBe("1:05:09");
    expect(formatRemaining(-5)).toBe("00:00");
  });

  it("changes colour near the end", () => {
    expect(timerTone(30 * 60_000)).toBe("normal");
    expect(timerTone(10 * 60_000)).toBe("warning");
    expect(timerTone(60_000)).toBe("danger");
  });

  it("knows whether a session is still running", () => {
    const now = Date.parse("2026-12-20T09:00:00Z");
    const exam = { status: "published", end_at: "2026-12-20T10:00:00Z" };
    expect(sessionIsRunning({ status: "in_progress", deadline_at: "2026-12-20T09:30:00Z" }, exam, now)).toBe(true);
    expect(sessionIsRunning({ status: "in_progress", deadline_at: "2026-12-20T08:59:00Z" }, exam, now)).toBe(false);
    expect(sessionIsRunning({ status: "submitted", deadline_at: "2026-12-20T09:30:00Z" }, exam, now)).toBe(false);
    expect(
      sessionIsRunning({ status: "in_progress", deadline_at: "2026-12-20T09:30:00Z" }, { ...exam, status: "closed" }, now),
    ).toBe(false);
  });
});

describe("starting code", () => {
  it("uses the saved answer, then the question's starter code, then the language template", () => {
    const d = initialDrafts([py, c], { python3: "print()\n" }, { language_key: "c", source_code: "saved" });
    expect(d).toEqual({ python3: "print()\n", c: "saved" });
    expect(initialDrafts([py], {}, null)).toEqual({ python3: "# py\n" });
    expect(initialDrafts([py], ["bad"], null)).toEqual({ python3: "# py\n" });
    expect(initialDrafts([py], { python3: "" }, null)).toEqual({ python3: "# py\n" });
  });

  it("ignores a saved answer in a language the exam no longer allows", () => {
    expect(initialDrafts([py], null, { language_key: "java", source_code: "x" })).toEqual({ python3: "# py\n" });
    expect(initialLanguage([py, c], "java")).toBe("python3");
    expect(initialLanguage([py, c], "c")).toBe("c");
    expect(initialLanguage([], null)).toBe("");
  });

  it("resets to the starter code of one language", () => {
    expect(starterFor(py, { python3: "x = 1\n" })).toBe("x = 1\n");
    expect(starterFor(c, { python3: "x = 1\n" })).toBe("int main(){}\n");
  });
});

describe("display helpers", () => {
  it("formats limits", () => {
    expect(formatTimeLimit(2000)).toBe("2 s");
    expect(formatTimeLimit(1500)).toBe("1.5 s");
    expect(formatMemoryLimit(131072)).toBe("128 MB");
    expect(formatMemoryLimit(2560)).toBe("2.5 MB");
  });

  it("maps database errors to messages", () => {
    expect(sessionErrorKey({ message: "SESSION_NOT_STARTED" })).toBe("session_not_started");
    expect(sessionErrorKey({ message: "SESSION_EXAM_ENDED" })).toBe("session_exam_ended");
    expect(sessionErrorKey({ message: "SESSION_EXAM_CLOSED" })).toBe("session_exam_closed");
    expect(sessionErrorKey({ message: "SESSION_SEB_REQUIRED" })).toBe("session_seb_required");
    expect(sessionErrorKey({ message: "SESSION_EXAM_NOT_FOUND" })).toBe("session_not_found");
    expect(sessionErrorKey({ message: "SESSION_NOT_STUDENT" })).toBe("forbidden");
    expect(sessionErrorKey({ message: "boom" })).toBe("server");
    expect(sessionErrorKey(null)).toBe("server");
  });
});

describe("save answer input", () => {
  const ok = {
    sessionId: "6f1c2e7a-1111-4a5b-8c9d-0123456789ab",
    questionId: "6f1c2e7a-2222-4a5b-8c9d-0123456789ab",
    languageKey: "python3",
    sourceCode: "print(1)",
  };
  it("accepts a normal save", () => {
    expect(saveAnswerSchema.safeParse(ok).success).toBe(true);
    expect(saveAnswerSchema.safeParse({ ...ok, sourceCode: "" }).success).toBe(true);
  });
  it("rejects bad ids, languages and oversized code", () => {
    expect(saveAnswerSchema.safeParse({ ...ok, sessionId: "x" }).success).toBe(false);
    expect(saveAnswerSchema.safeParse({ ...ok, languageKey: "Python 3" }).success).toBe(false);
    const big = saveAnswerSchema.safeParse({ ...ok, sourceCode: "a".repeat(100_001) });
    expect(big.success).toBe(false);
    expect(big.error?.issues[0].message).toBe("code_too_long");
    expect(saveAnswerSchema.safeParse({ ...ok, sourceCode: 5 }).success).toBe(false);
  });
});

describe("finishChecklist", () => {
  const base = { saved: false, dirty: false, savedAt: null, submittedAt: null };
  it("lists questions with no answer at all", () => {
    expect(
      finishChecklist([
        { n: 1, isCode: false, ...base },
        { n: 2, isCode: true, ...base },
        { n: 3, isCode: false, ...base, dirty: true },
      ]),
    ).toEqual({ unanswered: [1, 2], notSubmitted: [] });
  });
  it("lists programming questions whose latest code was not submitted", () => {
    const t0 = "2026-12-12T10:00:00Z";
    const t1 = "2026-12-12T10:05:00Z";
    expect(
      finishChecklist([
        { n: 1, isCode: true, ...base, saved: true, savedAt: t0 }, // saved, never submitted
        { n: 2, isCode: true, ...base, saved: true, savedAt: t0, submittedAt: t0 }, // submitted as saved
        { n: 3, isCode: true, ...base, saved: true, savedAt: t1, submittedAt: t0 }, // saved after submit
        { n: 4, isCode: true, ...base, saved: true, savedAt: t0, submittedAt: t0, dirty: true }, // typed after
        { n: 5, isCode: false, ...base, saved: true, savedAt: t0 }, // auto-graded: fine
      ]),
    ).toEqual({ unanswered: [], notSubmitted: [1, 3, 4] });
  });
});
