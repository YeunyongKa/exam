import { z } from "zod";
import { zonedInputToIso } from "@/lib/datetime";
import { normalizeSection } from "@/lib/sections";

const checkbox = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());
const optionalText = (max: number) =>
  z
    .string()
    .max(max, "too_long")
    .transform((v) => (v.trim() ? v : null));
const dateTime = z
  .string()
  .min(1, "required")
  .transform((v, ctx) => {
    const iso = zonedInputToIso(v);
    if (!iso) {
      ctx.addIssue({ code: "custom", message: "invalid_datetime" });
      return z.NEVER;
    }
    return iso;
  });

export const examSchema = z
  .object({
    title: z.string().trim().min(1, "required").max(200, "too_long"),
    description: optionalText(10000),
    instructions: optionalText(20000),
    startAt: dateTime,
    endAt: dateTime,
    durationMinutes: z
      .string()
      .trim()
      .transform((v) => (v === "" ? null : Number(v)))
      .pipe(z.number().int("invalid_number").min(1, "invalid_duration").max(1440, "invalid_duration").nullable()),
    languages: z.array(z.string().regex(/^[a-z0-9_+-]{1,32}$/)).max(20),
    /** all = every section; some = only `sections`; absent = the form did not ask. */
    audience: z.enum(["all", "some"]).optional(),
    sections: z
      .array(z.string())
      .max(100)
      .transform((list) => [...new Set(list.map(normalizeSection).filter((s): s is string => Boolean(s)))]),
    showScoresToStudents: checkbox,
    showFeedbackToStudents: checkbox,
    requireFullscreen: checkbox,
    maxTabSwitchWarnings: z.coerce.number().int("invalid_number").min(0, "invalid_number").max(100, "invalid_number"),
    maxFullscreenExits: z.coerce.number().int("invalid_number").min(0, "invalid_number").max(100, "invalid_number"),
    allowCopyPaste: checkbox,
    allowRightClick: checkbox,
    allowLeavePage: checkbox,
    showWarnings: checkbox,
    requireSeb: checkbox,
  })
  .superRefine((v, ctx) => {
    if (new Date(v.endAt) <= new Date(v.startAt)) {
      ctx.addIssue({ code: "custom", path: ["endAt"], message: "end_before_start" });
    }
    if (v.audience === "some" && v.sections.length === 0) {
      ctx.addIssue({ code: "custom", path: ["sections"], message: "choose_section" });
    }
  });

export type ExamInput = z.infer<typeof examSchema>;

export function examFormValues(formData: FormData) {
  const s = (k: string) => String(formData.get(k) ?? "");
  return {
    title: s("title"),
    description: s("description"),
    instructions: s("instructions"),
    startAt: s("startAt"),
    endAt: s("endAt"),
    durationMinutes: s("durationMinutes"),
    languages: formData.getAll("languages").map(String),
    audience: s("audience") || undefined,
    sections: formData.getAll("sections").map(String),
    showScoresToStudents: formData.get("showScoresToStudents"),
    showFeedbackToStudents: formData.get("showFeedbackToStudents"),
    requireFullscreen: formData.get("requireFullscreen"),
    maxTabSwitchWarnings: s("maxTabSwitchWarnings") || "3",
    maxFullscreenExits: s("maxFullscreenExits") || "3",
    allowCopyPaste: formData.get("allowCopyPaste"),
    allowRightClick: formData.get("allowRightClick"),
    allowLeavePage: formData.get("allowLeavePage"),
    showWarnings: formData.get("showWarnings"),
    requireSeb: formData.get("requireSeb"),
  };
}

/** Maps validated input to examinations columns. */
export function examColumns(v: ExamInput) {
  return {
    title: v.title,
    description: v.description,
    instructions: v.instructions,
    start_at: v.startAt,
    end_at: v.endAt,
    duration_minutes: v.durationMinutes,
    ...(v.audience ? { sections: v.audience === "some" ? v.sections : null } : {}),
    show_scores_to_students: v.showScoresToStudents,
    show_feedback_to_students: v.showFeedbackToStudents,
    require_fullscreen: v.requireFullscreen,
    max_tab_switch_warnings: v.maxTabSwitchWarnings,
    max_fullscreen_exits: v.maxFullscreenExits,
    allow_copy_paste: v.allowCopyPaste,
    allow_right_click: v.allowRightClick,
    allow_leave_page: v.allowLeavePage,
    show_warnings: v.showWarnings,
    require_seb: v.requireSeb,
  };
}

export const EXAM_STATUS_ACTIONS = {
  publish: { from: ["draft", "closed"], to: "published" },
  unpublish: { from: ["published"], to: "draft" },
  close: { from: ["published"], to: "closed" },
  archive: { from: ["draft", "closed"], to: "archived" },
  restore: { from: ["archived"], to: "closed" },
} as const;
export type ExamStatusAction = keyof typeof EXAM_STATUS_ACTIONS;
export type ExamStatus = "draft" | "published" | "closed" | "archived";

/** Status actions offered for an examination in the given status. */
export function availableStatusActions(status: ExamStatus): ExamStatusAction[] {
  return (Object.keys(EXAM_STATUS_ACTIONS) as ExamStatusAction[]).filter((a) =>
    (EXAM_STATUS_ACTIONS[a].from as readonly string[]).includes(status),
  );
}

/** Title typed to confirm a deletion; same rule as delete_archived_examination. */
export function sameExamTitle(typed: string, title: string): boolean {
  const clean = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
  return clean(typed) === clean(title);
}

// Questions ---------------------------------------------------------------
export const SCORING_MODES = ["partial", "all_or_nothing"] as const;
export const COMPARISON_MODES = ["trim_trailing", "exact", "ignore_whitespace"] as const;

export const questionSchema = z.object({
  title: z.string().trim().min(1, "required").max(200, "too_long"),
  description: z.string().max(50000, "too_long"),
  maxScore: z.coerce.number("invalid_number").min(0, "invalid_number").max(999999, "invalid_number")
    .refine((n) => Math.round(n * 100) === n * 100, "invalid_number"),
  timeLimitMs: z.coerce.number().int("invalid_number").min(100, "invalid_time_limit").max(20000, "invalid_time_limit"),
  memoryLimitMb: z.coerce.number().int("invalid_number").min(2, "invalid_memory_limit").max(1024, "invalid_memory_limit"),
  scoringMode: z.enum(SCORING_MODES),
  comparisonMode: z.enum(COMPARISON_MODES),
  starterCode: z.record(z.string().regex(/^[a-z0-9_+-]{1,32}$/), z.string().max(20000, "too_long")),
});
export type QuestionInput = z.infer<typeof questionSchema>;

export function questionFormValues(formData: FormData) {
  const starterCode: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (key.startsWith("starter_") && typeof value === "string" && value.trim() !== "") {
      starterCode[key.slice("starter_".length)] = value.replace(/\r\n/g, "\n");
    }
  }
  return {
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? "").replace(/\r\n/g, "\n"),
    maxScore: formData.get("maxScore"),
    timeLimitMs: formData.get("timeLimitMs"),
    memoryLimitMb: formData.get("memoryLimitMb"),
    scoringMode: formData.get("scoringMode"),
    comparisonMode: formData.get("comparisonMode"),
    starterCode,
  };
}

export const testCaseSchema = z.object({
  input: z.string().max(1_000_000, "too_long"),
  expectedOutput: z.string().max(1_000_000, "too_long"),
  isHidden: checkbox,
  weight: z.coerce.number("invalid_number").gt(0, "invalid_weight").max(1000, "invalid_weight")
    .refine((n) => Math.round(n * 100) === n * 100, "invalid_number"),
  note: optionalText(2000),
});
export type TestCaseInput = z.infer<typeof testCaseSchema>;

export function testCaseFormValues(formData: FormData) {
  // Browsers submit textarea line breaks as CRLF; programs print LF.
  const text = (k: string) => String(formData.get(k) ?? "").replace(/\r\n/g, "\n");
  return {
    input: text("input"),
    expectedOutput: text("expectedOutput"),
    isHidden: formData.get("isHidden"),
    weight: formData.get("weight") || "1",
    note: text("note"),
  };
}

// Questions answered without running code (any subject, and code reading) ----
export const LOGIC_QUESTION_TYPES = [
  "multiple_choice",
  "true_false",
  "short_answer",
  "essay",
  "parsons",
  "fill_blank",
  "predict_output",
  "find_bug",
] as const;

export const logicQuestionSchema = z.object({
  questionType: z.enum(LOGIC_QUESTION_TYPES),
  title: z.string().trim().min(1, "required").max(200, "too_long"),
  description: z.string().max(50000, "too_long"),
  maxScore: z.coerce.number("invalid_number").min(0, "invalid_number").max(999999, "invalid_number")
    .refine((n) => Math.round(n * 100) === n * 100, "invalid_number"),
  scoringMode: z.enum(SCORING_MODES),
  comparisonMode: z.enum(COMPARISON_MODES),
  /** Display name of the code's language, e.g. "Python 3". */
  language: z.string().trim().max(40, "too_long"),
  source: z.string().max(20000, "too_long"),
  parsonsIndent: checkbox,
  ignoreCase: checkbox,
  ignoreWhitespace: checkbox,
  expectedOutput: z.string().max(20000, "too_long"),
  altOutput: z.string().max(20000, "too_long"),
  bugLines: z.string().max(500, "too_long"),
  revealBugCount: checkbox,
  options: z.array(z.string().max(2000, "too_long")).max(10, "choice_too_many_options"),
  correctOptions: z.array(z.coerce.number().int().min(0).max(9)).max(10),
  multipleAnswers: checkbox,
  shuffleOptions: checkbox,
  trueFalseAnswer: z.enum(["true", "false", ""]).transform((v) => (v === "" ? null : v === "true")),
  shortAnswers: z.string().max(20000, "too_long"),
  tolerance: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : Number(v.replace(",", "."))))
    .pipe(z.number("invalid_number").min(0, "invalid_number").max(1e12, "invalid_number").nullable()),
  essayMaxLength: z.coerce.number("invalid_number").int("invalid_number"),
  essayGuide: z.string().max(20000, "too_long"),
});
export type LogicQuestionInput = z.infer<typeof logicQuestionSchema>;

export function logicQuestionFormValues(formData: FormData) {
  const text = (k: string) => String(formData.get(k) ?? "").replace(/\r\n/g, "\n");
  return {
    questionType: formData.get("questionType"),
    title: text("title"),
    description: text("description"),
    maxScore: formData.get("maxScore"),
    scoringMode: formData.get("scoringMode"),
    comparisonMode: formData.get("comparisonMode") || "trim_trailing",
    language: text("language"),
    source: text("source"),
    parsonsIndent: formData.get("parsonsIndent"),
    ignoreCase: formData.get("ignoreCase"),
    ignoreWhitespace: formData.get("ignoreWhitespace"),
    expectedOutput: text("expectedOutput"),
    altOutput: text("altOutput"),
    bugLines: text("bugLines"),
    revealBugCount: formData.get("revealBugCount"),
    options: formData.getAll("optionText").map((v) => String(v).replace(/\r\n/g, "\n")),
    correctOptions: formData.getAll("optionCorrect").map(String),
    multipleAnswers: formData.get("multipleAnswers"),
    shuffleOptions: formData.get("shuffleOptions"),
    trueFalseAnswer: String(formData.get("trueFalseAnswer") ?? ""),
    shortAnswers: text("shortAnswers"),
    tolerance: text("tolerance"),
    essayMaxLength: formData.get("essayMaxLength") || "5000",
    essayGuide: text("essayGuide"),
  };
}
