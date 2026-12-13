import { describe, expect, it } from "vitest";
import {
  authoringFromStored,
  buildLogicQuestion,
  coerceAnswer,
  countWords,
  emptyAnswer,
  imageMarkdown,
  isAnswered,
  isManualType,
  isProgrammingType,
  parseContent,
  parseNumber,
  shortAnswerList,
  splitImages,
  type LogicAuthoring,
} from "@/lib/exam/logic";
import { correctedAnswerKey, correctionDefaults } from "@/lib/exam/answer-key-correction";
import { gradingState, parseManualScore } from "@/lib/exam/grading";
import { imageContentType, newImagePath } from "@/lib/exam/images";
import { logicQuestionSchema } from "@/lib/validation/exams";

const base: LogicAuthoring = {
  type: "true_false",
  language: "",
  source: "",
  parsonsIndent: false,
  ignoreCase: true,
  ignoreWhitespace: false,
  expectedOutputs: [],
  bugLines: [],
  revealBugCount: false,
};

const EXAM = "11111111-2222-4333-8444-555555555555";
const FILE = "66666666-7777-4888-9999-aaaaaaaaaaaa";

describe("true / false", () => {
  it("needs a choice and stores only the key", () => {
    expect(buildLogicQuestion({ ...base, trueFalseAnswer: null })).toMatchObject({ ok: false, field: "trueFalseAnswer" });
    expect(buildLogicQuestion({ ...base, trueFalseAnswer: false })).toEqual({ ok: true, content: {}, answerKey: { correct: false } });
  });

  it("answers: empty, coerced, answered", () => {
    const c = parseContent("true_false", {});
    expect(emptyAnswer(c)).toEqual({ value: null });
    expect(coerceAnswer(c, { value: true })).toEqual({ value: true });
    expect(coerceAnswer(c, { value: "yes" })).toEqual({ value: null });
    expect(isAnswered(c, { value: false })).toBe(true);
    expect(isAnswered(c, { value: null })).toBe(false);
  });

  it("round-trips through the edit form", () => {
    expect(authoringFromStored("true_false", {}, { correct: true }).trueFalseAnswer).toBe(true);
  });
});

describe("short answer", () => {
  it("one accepted answer per line, blanks and repeats dropped", () => {
    expect(shortAnswerList("  Bangkok \n\nกรุงเทพ\nBangkok\n  New   York ")).toEqual(["Bangkok", "กรุงเทพ", "New York"]);
  });

  it("builds the key", () => {
    const r = buildLogicQuestion({ ...base, type: "short_answer", shortAnswers: ["H2O", "water"], ignoreCase: true });
    expect(r).toEqual({
      ok: true,
      content: {},
      answerKey: { answers: ["H2O", "water"], ignore_case: true, ignore_whitespace: false, tolerance: null },
    });
  });

  it("refuses no answers, too many, and a tolerance without a number", () => {
    expect(buildLogicQuestion({ ...base, type: "short_answer", shortAnswers: [] })).toMatchObject({ ok: false, error: "short_no_answers" });
    expect(
      buildLogicQuestion({ ...base, type: "short_answer", shortAnswers: Array.from({ length: 21 }, (_, i) => `a${i}`) }),
    ).toMatchObject({ ok: false, error: "short_too_many" });
    expect(buildLogicQuestion({ ...base, type: "short_answer", shortAnswers: ["abc"], tolerance: 0.1 })).toMatchObject({
      ok: false,
      error: "short_tolerance_needs_number",
    });
    expect(buildLogicQuestion({ ...base, type: "short_answer", shortAnswers: ["3.14"], tolerance: -1 })).toMatchObject({ ok: false });
  });

  it("reads numbers like the database", () => {
    expect(parseNumber("3.14")).toBe(3.14);
    expect(parseNumber(" 1,000 ")).toBe(1000);
    expect(parseNumber("-2e3")).toBe(-2000);
    expect(parseNumber(".5")).toBe(0.5);
    expect(parseNumber("abc")).toBeNull();
    expect(parseNumber("1.2.3")).toBeNull();
    expect(parseNumber("")).toBeNull();
  });

  it("answer text is kept short", () => {
    const c = parseContent("short_answer", {});
    expect(coerceAnswer(c, { text: "x".repeat(2000) })).toEqual({ text: "x".repeat(1000) });
    expect(isAnswered(c, { text: "   " })).toBe(false);
  });

  it("answer key correction: more answers and a tolerance", () => {
    const q = buildLogicQuestion({ ...base, type: "short_answer", shortAnswers: ["9.8"] });
    if (!q.ok) throw new Error("build");
    const r = correctedAnswerKey("short_answer", q.content, q.answerKey, {
      answers: "9.8\n9.81",
      tolerance: 0.05,
      ignoreCase: true,
      ignoreWhitespace: false,
    });
    expect(r).toEqual({
      ok: true,
      key: { answers: ["9.8", "9.81"], ignore_case: true, ignore_whitespace: false, tolerance: 0.05 },
    });
    expect(correctedAnswerKey("short_answer", q.content, q.answerKey, { answers: "" })).toMatchObject({ ok: false, field: "answers" });
    expect(correctionDefaults("short_answer", q.content, q.answerKey)).toEqual({
      answers: "9.8",
      tolerance: null,
      ignoreCase: true,
      ignoreWhitespace: false,
    });
  });

  it("true/false key correction flips the answer", () => {
    expect(correctedAnswerKey("true_false", {}, { correct: true }, { trueFalse: false })).toEqual({ ok: true, key: { correct: false } });
    expect(correctedAnswerKey("true_false", {}, { correct: true }, { trueFalse: null })).toMatchObject({ ok: false });
    expect(correctionDefaults("true_false", {}, { correct: true })).toEqual({ trueFalse: true });
  });
});

describe("essay", () => {
  it("stores the length limit for students and the guide for teachers", () => {
    const r = buildLogicQuestion({ ...base, type: "essay", essayMaxLength: 3000, essayGuide: " Mentions ATP \r\n" });
    expect(r).toEqual({ ok: true, content: { max_length: 3000 }, answerKey: { guide: "Mentions ATP" } });
    expect(buildLogicQuestion({ ...base, type: "essay", essayMaxLength: 50 })).toMatchObject({ ok: false, error: "essay_length_range" });
    expect(buildLogicQuestion({ ...base, type: "essay", essayMaxLength: 30_000 })).toMatchObject({ ok: false });
  });

  it("is graded by hand and has no key to correct", () => {
    expect(isManualType("essay")).toBe(true);
    expect(isManualType("short_answer")).toBe(false);
    expect(correctedAnswerKey("essay", {}, {}, {})).toMatchObject({ ok: false });
  });

  it("answers are cut at the limit; words are counted", () => {
    const c = parseContent("essay", { max_length: 200 });
    expect(c).toEqual({ type: "essay", language: "", max_length: 200 });
    expect(coerceAnswer(c, { text: "y".repeat(300) })).toEqual({ text: "y".repeat(200) });
    expect(countWords("  one two\nthree ")).toBe(3);
    expect(countWords("   ")).toBe(0);
  });
});

describe("question types", () => {
  it("are grouped into any-subject and programming", () => {
    expect(isProgrammingType("code")).toBe(true);
    expect(isProgrammingType("parsons")).toBe(true);
    expect(isProgrammingType("essay")).toBe(false);
    expect(isProgrammingType("multiple_choice")).toBe(false);
  });

  it("the form accepts the new fields", () => {
    const v = logicQuestionSchema.parse({
      questionType: "short_answer",
      title: "Capital",
      description: "",
      maxScore: "1",
      scoringMode: "partial",
      comparisonMode: "trim_trailing",
      language: "",
      source: "",
      parsonsIndent: null,
      ignoreCase: "on",
      ignoreWhitespace: null,
      expectedOutput: "",
      altOutput: "",
      bugLines: "",
      revealBugCount: null,
      options: [],
      correctOptions: [],
      multipleAnswers: null,
      shuffleOptions: null,
      trueFalseAnswer: "",
      shortAnswers: "Bangkok",
      tolerance: "0,5",
      essayMaxLength: "5000",
      essayGuide: "",
    });
    expect(v.tolerance).toBe(0.5);
    expect(v.trueFalseAnswer).toBeNull();
    expect(v.ignoreCase).toBe(true);
  });
});

describe("manual grading", () => {
  it("reads a score", () => {
    expect(parseManualScore("7.5")).toBe(7.5);
    expect(parseManualScore(" 8,25 ")).toBe(8.25);
    expect(parseManualScore("")).toBeNull();
    expect(parseManualScore("1.234")).toBe("invalid");
    expect(parseManualScore("-1")).toBe("invalid");
    expect(parseManualScore("abc")).toBe("invalid");
  });

  it("knows what waits for the teacher", () => {
    expect(gradingState({ manual_score: null, review_status: "required" }, true)).toBe("waiting");
    expect(gradingState({ manual_score: 3, review_status: "reviewed" }, true)).toBe("graded");
    expect(gradingState({ manual_score: null, review_status: "not_required" }, false)).toBe("auto");
  });
});

describe("question pictures", () => {
  it("file names and types", () => {
    expect(newImagePath(EXAM, "image/png", FILE)).toBe(`${EXAM}/${FILE}.png`);
    expect(newImagePath(EXAM, "image/jpeg", FILE)).toBe(`${EXAM}/${FILE}.jpg`);
    expect(newImagePath(EXAM, "image/svg+xml", FILE)).toBeNull();
    expect(imageContentType(`${FILE}.webp`)).toBe("image/webp");
    expect(imageContentType("../etc/passwd")).toBeNull();
    expect(imageContentType(`${FILE}.svg`)).toBeNull();
  });

  it("markdown for a picture, and pictures found in option text", () => {
    const md = imageMarkdown(`${EXAM}/${FILE}.png`, "cell [1]");
    expect(md).toBe(`![cell  1 ](/api/exam-image/${EXAM}/${FILE}.png)`);
    expect(splitImages(`A ${md} B`)).toEqual([
      { kind: "text", text: "A " },
      { kind: "image", alt: "cell  1 ", src: `/api/exam-image/${EXAM}/${FILE}.png` },
      { kind: "text", text: " B" },
    ]);
    // Other links stay text.
    expect(splitImages("![x](https://example.com/a.png)")).toEqual([{ kind: "text", text: "![x](https://example.com/a.png)" }]);
  });
});
