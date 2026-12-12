import { describe, expect, it } from "vitest";
import {
  buildLogicQuestion,
  coerceAnswer,
  codeLines,
  emptyAnswer,
  indentLevels,
  lcs,
  moveBlock,
  parseBlanks,
  parseContent,
  parseLineList,
  setIndent,
  toggleLine,
  authoringFromStored,
  optionOrder,
  toggleOption,
  type LogicAuthoring,
} from "@/lib/exam/logic";

const base: LogicAuthoring = {
  type: "parsons",
  language: "Python 3",
  source: "",
  parsonsIndent: false,
  ignoreCase: false,
  ignoreWhitespace: true,
  expectedOutputs: [],
  bugLines: [],
  revealBugCount: false,
};

describe("parsons", () => {
  const source = "total = 0\nfor i in range(3):\n    total += i\n\nprint(total)\n";

  it("keeps every non-empty line, shuffled away from the answer", () => {
    const r = buildLogicQuestion({ ...base, source });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const lines = r.content.lines as string[];
    const key = r.answerKey.order as string[];
    expect(key).toEqual(["total = 0", "for i in range(3):", "    total += i", "print(total)"]);
    expect([...lines].sort()).toEqual([...key].sort());
    expect(lines).not.toEqual(key);
    // The answer key never reaches the student content.
    expect(JSON.stringify(r.content)).not.toContain("order");
  });

  it("strips indentation and keys it by level when students indent", () => {
    const r = buildLogicQuestion({ ...base, source, parsonsIndent: true });
    if (!r.ok) throw new Error();
    expect((r.content.lines as string[]).every((l) => l === l.trim())).toBe(true);
    expect(r.answerKey.order).toEqual(["0:total = 0", "0:for i in range(3):", "1:total += i", "0:print(total)"]);
  });

  it("needs two different lines", () => {
    expect(buildLogicQuestion({ ...base, source: "x = 1" })).toMatchObject({ ok: false, error: "logic_need_two_lines" });
    expect(buildLogicQuestion({ ...base, source: "}\n}" })).toMatchObject({ ok: false });
  });

  it("indent levels use the smallest indentation as one level", () => {
    expect(indentLevels(["a", "  b", "    c", "\tc"])).toEqual([0, 1, 2, 2]);
  });

  it("moves blocks with their indentation", () => {
    const a = { order: [2, 0, 1], indent: [0, 1, 2] };
    expect(moveBlock(a, 0, 2)).toEqual({ order: [0, 1, 2], indent: [1, 2, 0] });
    expect(moveBlock(a, 0, 5)).toBe(a);
    expect(setIndent(a, 0, -1).indent).toEqual([0, 1, 2]);
    expect(setIndent(a, 2, 1).indent).toEqual([0, 1, 3]);
  });

  it("lcs", () => {
    expect(lcs(["a", "b", "c", "d"], ["a", "c", "b", "d"])).toBe(3);
    expect(lcs([], ["a"])).toBe(0);
  });
});

describe("fill in the blanks", () => {
  it("splits code around blanks with alternatives", () => {
    expect(parseBlanks("if ({{x > 0 ||| 0 < x}}) {{y++}};")).toEqual({
      parts: ["if (", ") ", ";"],
      blanks: [["x > 0", "0 < x"], ["y++"]],
    });
  });

  it("keeps || inside an answer", () => {
    expect(parseBlanks("{{a || b}}")).toEqual({ parts: ["", ""], blanks: [["a || b"]] });
  });

  it("reports missing or empty blanks", () => {
    expect(parseBlanks("x = 1")).toEqual({ error: "logic_no_blanks" });
    expect(parseBlanks("x = {{ }}")).toEqual({ error: "logic_blank_empty" });
    expect(parseBlanks("x = {{a\nb}}")).toEqual({ error: "logic_blank_multiline" });
  });

  it("student content holds no answers", () => {
    const r = buildLogicQuestion({ ...base, type: "fill_blank", source: "while ({{i < 10}}) i++;" });
    if (!r.ok) throw new Error();
    expect(JSON.stringify(r.content)).not.toContain("i < 10");
    expect(r.answerKey).toMatchObject({ blanks: [["i < 10"]], ignore_whitespace: true, ignore_case: false });
  });
});

describe("predict output and find the bug", () => {
  it("predict output needs an expected output", () => {
    expect(buildLogicQuestion({ ...base, type: "predict_output", source: "print(1)" })).toMatchObject({
      ok: false,
      field: "expectedOutput",
    });
    const r = buildLogicQuestion({ ...base, type: "predict_output", source: "print(1)\n", expectedOutputs: ["1\r\n", ""] });
    expect(r).toMatchObject({ ok: true, content: { code: "print(1)" }, answerKey: { outputs: ["1\n"] } });
  });

  it("find the bug checks line numbers", () => {
    const src = "a = 1\nif a = 1:\n  print(a)";
    expect(buildLogicQuestion({ ...base, type: "find_bug", source: src, bugLines: [] })).toMatchObject({ error: "logic_no_bug_lines" });
    expect(buildLogicQuestion({ ...base, type: "find_bug", source: src, bugLines: [4] })).toMatchObject({ error: "logic_bug_line_range" });
    const r = buildLogicQuestion({ ...base, type: "find_bug", source: src, bugLines: [2, 2], revealBugCount: true });
    expect(r).toMatchObject({ ok: true, content: { bug_count: 1 }, answerKey: { lines: [2] } });
  });

  it("parses line lists", () => {
    expect(parseLineList("3, 7 9")).toEqual([3, 7, 9]);
    expect(parseLineList("")).toEqual([]);
    expect(parseLineList("3, x")).toBeNull();
  });

  it("toggles lines", () => {
    expect(toggleLine({ lines: [5] }, 2)).toEqual({ lines: [2, 5] });
    expect(toggleLine({ lines: [2, 5] }, 2)).toEqual({ lines: [5] });
  });
});

describe("stored answers and editing", () => {
  it("rejects saved answers that no longer fit", () => {
    const c = parseContent("parsons", { lines: ["a", "b"], indent: false });
    expect(coerceAnswer(c, { order: [1, 1] })).toEqual(emptyAnswer(c));
    expect(coerceAnswer(c, { order: [1, 0], indent: [0, 99] })).toEqual({ order: [1, 0], indent: [0, 10] });
    const f = parseContent("find_bug", { lines: ["a", "b"] });
    expect(coerceAnswer(f, { lines: [1, 9, "2"] })).toEqual({ lines: [1] });
    const b = parseContent("fill_blank", { parts: ["a", "b", "c"] });
    expect(coerceAnswer(b, null)).toEqual({ blanks: ["", ""] });
  });

  it("rebuilds the teacher's input from what was stored", () => {
    const r = buildLogicQuestion({ ...base, type: "find_bug", source: "a\nb\nc", bugLines: [3], revealBugCount: true });
    if (!r.ok) throw new Error();
    expect(authoringFromStored("find_bug", r.content, r.answerKey)).toMatchObject({
      source: "a\nb\nc",
      bugLines: [3],
      revealBugCount: true,
      language: "Python 3",
    });
  });

  it("codeLines trims blank edges and trailing spaces", () => {
    expect(codeLines("\n a  \r\nb\n\n")).toEqual([" a", "b"]);
  });
});

describe("multiple choice", () => {
  const mc = (o: Partial<LogicAuthoring>) =>
    buildLogicQuestion({ ...base, type: "multiple_choice", options: ["1", "2", "", "3"], correctOptions: [1], ...o });

  it("keeps non-empty options with ids and hides the answer", () => {
    const r = mc({ shuffleOptions: true });
    expect(r).toMatchObject({
      ok: true,
      content: { options: [{ id: "a", text: "1" }, { id: "b", text: "2" }, { id: "c", text: "3" }], multiple: false, shuffle: true },
      answerKey: { correct: ["b"] },
    });
    if (r.ok) expect(JSON.stringify(r.content)).not.toContain("correct");
  });

  it("maps correct options across dropped empty ones", () => {
    expect(mc({ correctOptions: [3] })).toMatchObject({ answerKey: { correct: ["c"] } });
  });

  it("validates options", () => {
    expect(mc({ options: ["only"], correctOptions: [0] })).toMatchObject({ error: "choice_need_two_options" });
    expect(mc({ correctOptions: [] })).toMatchObject({ error: "choice_no_correct" });
    expect(mc({ correctOptions: [0, 1] })).toMatchObject({ error: "choice_single_needs_one" });
    expect(mc({ correctOptions: [0, 1], multipleAnswers: true })).toMatchObject({ ok: true, answerKey: { correct: ["a", "b"] } });
    expect(mc({ options: ["x", " x "], correctOptions: [0] })).toMatchObject({ error: "choice_duplicate_options" });
  });

  it("shuffles the same way for the same student, differently across students", () => {
    const r = mc({ options: ["a", "b", "c", "d", "e", "f"], correctOptions: [0], shuffleOptions: true });
    if (!r.ok) throw new Error();
    const c = parseContent("multiple_choice", r.content);
    if (c.type !== "multiple_choice") throw new Error();
    const one = optionOrder(c, "s1:q").map((o) => o.id);
    expect(optionOrder(c, "s1:q").map((o) => o.id)).toEqual(one);
    const others = ["s2:q", "s3:q", "s4:q", "s5:q"].map((s) => optionOrder(c, s).map((o) => o.id).join(""));
    expect(others.some((o) => o !== one.join(""))).toBe(true);
    expect([...one].sort()).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(optionOrder({ ...c, shuffle: false }, "s1:q").map((o) => o.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("toggles options and coerces saved answers", () => {
    expect(toggleOption({ selected: ["a"] }, "b", false)).toEqual({ selected: ["b"] });
    expect(toggleOption({ selected: ["c"] }, "a", true)).toEqual({ selected: ["a", "c"] });
    expect(toggleOption({ selected: ["a", "c"] }, "a", true)).toEqual({ selected: ["c"] });
    const c = parseContent("multiple_choice", { options: [{ id: "a", text: "1" }, { id: "b", text: "2" }], multiple: false });
    expect(coerceAnswer(c, { selected: ["b", "a", "z"] })).toEqual({ selected: ["b"] });
  });

  it("rebuilds the edit form", () => {
    const r = mc({ correctOptions: [3], multipleAnswers: false, shuffleOptions: true });
    if (!r.ok) throw new Error();
    expect(authoringFromStored("multiple_choice", r.content, r.answerKey)).toMatchObject({
      options: ["1", "2", "3"],
      correctOptions: [2],
      shuffleOptions: true,
      multipleAnswers: false,
    });
  });
});
