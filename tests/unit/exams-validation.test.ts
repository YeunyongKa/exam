import { describe, expect, it } from "vitest";
import {
  availableStatusActions,
  sameExamTitle,
  examFormValues,
  examSchema,
  questionFormValues,
  questionSchema,
  testCaseFormValues,
  testCaseSchema,
} from "@/lib/validation/exams";
import { courseSchema, parseStudentIdList } from "@/lib/validation/courses";
import { fieldErrors } from "@/lib/validation/users";

function fd(entries: [string, string][]) {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
}

describe("courseSchema", () => {
  it("normalises the code and accepts a valid course", () => {
    const r = courseSchema.parse({ code: " cs101 ", name: "Programming", description: "", academicYear: "2569", semester: "2", isActive: "on" });
    expect(r).toEqual({ code: "CS101", name: "Programming", description: null, academicYear: 2569, semester: 2, isActive: true });
  });
  it("rejects bad values", () => {
    const r = courseSchema.safeParse({ code: "!", name: "", description: "", academicYear: "99", semester: "4", isActive: null });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(fieldErrors(r.error)).toMatchObject({
        code: "course_code_invalid",
        name: "required",
        academicYear: "invalid_year",
        semester: "invalid_semester",
      });
    }
  });
});

describe("parseStudentIdList", () => {
  it("splits on whitespace, commas and semicolons, de-duplicates", () => {
    expect(parseStudentIdList("65001, 65002;65001\n 65003 bad!id")).toEqual({
      ids: ["65001", "65002", "65003"],
      invalid: ["bad!id"],
    });
  });
});

describe("examSchema", () => {
  const base: [string, string][] = [
    ["title", " Midterm "],
    ["description", ""],
    ["instructions", "Read carefully"],
    ["startAt", "2026-12-20T09:00"],
    ["endAt", "2026-12-20T12:00"],
    ["durationMinutes", ""],
    ["languages", "python3"],
    ["requireFullscreen", "on"],
    ["maxTabSwitchWarnings", "3"],
    ["maxFullscreenExits", "2"],
  ];

  it("converts local times to UTC and checkboxes to booleans", () => {
    const r = examSchema.parse(examFormValues(fd(base)));
    expect(r.title).toBe("Midterm");
    expect(r.description).toBeNull();
    expect(r.startAt).toBe("2026-12-20T02:00:00.000Z");
    expect(r.endAt).toBe("2026-12-20T05:00:00.000Z");
    expect(r.durationMinutes).toBeNull();
    expect(r.languages).toEqual(["python3"]);
    expect(r.requireFullscreen).toBe(true);
    expect(r.allowCopyPaste).toBe(false);
  });

  it("requires the end after the start and a sane duration", () => {
    const values = examFormValues(
      fd(base.map(([k, v]) => (k === "endAt" ? [k, "2026-12-20T08:00"] : k === "durationMinutes" ? [k, "0"] : [k, v]))),
    );
    const r = examSchema.safeParse(values);
    expect(r.success).toBe(false);
    if (!r.success) expect(fieldErrors(r.error)).toMatchObject({ endAt: "end_before_start", durationMinutes: "invalid_duration" });
  });
});

describe("question and test case schemas", () => {
  it("parses a question with starter code and normalises line endings", () => {
    const values = questionFormValues(
      fd([
        ["title", "Sum"],
        ["description", "Add\r\ntwo numbers"],
        ["maxScore", "10.5"],
        ["timeLimitMs", "2000"],
        ["memoryLimitMb", "128"],
        ["scoringMode", "partial"],
        ["comparisonMode", "trim_trailing"],
        ["starter_python3", "print()\r\n"],
        ["starter_c", "   "],
      ]),
    );
    const r = questionSchema.parse(values);
    expect(r.description).toBe("Add\ntwo numbers");
    expect(r.starterCode).toEqual({ python3: "print()\n" });
    expect(r.maxScore).toBe(10.5);
  });

  it("rejects out-of-range limits and scores with more than 2 decimals", () => {
    const r = questionSchema.safeParse({
      title: "x", description: "", maxScore: "1.234", timeLimitMs: "50", memoryLimitMb: "4096",
      scoringMode: "partial", comparisonMode: "exact", starterCode: {},
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(fieldErrors(r.error)).toMatchObject({
        maxScore: "invalid_number",
        timeLimitMs: "invalid_time_limit",
        memoryLimitMb: "invalid_memory_limit",
      });
    }
  });

  it("keeps test case whitespace except CRLF, and requires a positive weight", () => {
    const r = testCaseSchema.parse(testCaseFormValues(fd([["input", "1 2\r\n"], ["expectedOutput", " 3\r\n"], ["isHidden", "on"]])));
    expect(r).toEqual({ input: "1 2\n", expectedOutput: " 3\n", isHidden: true, weight: 1, note: null });
    expect(testCaseSchema.safeParse({ ...r, weight: "0" }).success).toBe(false);
  });
});

describe("availableStatusActions", () => {
  it("offers only valid transitions", () => {
    expect(availableStatusActions("draft")).toEqual(["publish", "archive"]);
    expect(availableStatusActions("published")).toEqual(["unpublish", "close"]);
    expect(availableStatusActions("closed")).toEqual(["publish", "archive"]);
    expect(availableStatusActions("archived")).toEqual(["restore"]);
  });
});

describe("sameExamTitle", () => {
  it("ignores spacing only", () => {
    expect(sameExamTitle(" Exam  1 ", "Exam 1")).toBe(true);
    expect(sameExamTitle("exam 1", "Exam 1")).toBe(false);
    expect(sameExamTitle("", "Exam 1")).toBe(false);
  });
});
