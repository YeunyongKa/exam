import { describe, expect, it } from "vitest";
import { buildLogicQuestion, type LogicAuthoring } from "@/lib/exam/logic";
import { correctedAnswerKey, correctionDefaults, fillBlankSource } from "@/lib/exam/answer-key-correction";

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

function build(a: Partial<LogicAuthoring>) {
  const r = buildLogicQuestion({ ...base, ...a }, () => 0.42);
  if (!r.ok) throw new Error(`${r.field}: ${r.error}`);
  return r;
}

describe("correctedAnswerKey", () => {
  it("multiple choice: another correct option, unknown ids refused", () => {
    const q = build({ type: "multiple_choice", options: ["A", "B", "C"], correctOptions: [1] });
    const r = correctedAnswerKey("multiple_choice", q.content, q.answerKey, { correct: ["c", "b"] });
    expect(r).toEqual({ ok: true, key: { correct: ["b", "c"] } });
    expect(correctedAnswerKey("multiple_choice", q.content, q.answerKey, { correct: [] })).toMatchObject({ ok: false, error: "choice_no_correct" });
    expect(correctedAnswerKey("multiple_choice", q.content, q.answerKey, { correct: ["z"] })).toMatchObject({ ok: false });
  });

  it("fill blank: more accepted answers, source rebuilt for the edit form", () => {
    const q = build({ type: "fill_blank", source: "for i in {{range(n)}}:\n    s += {{i}}" });
    const r = correctedAnswerKey("fill_blank", q.content, q.answerKey, {
      blanks: ["range(n) ||| range(0, n)", "i"],
      ignoreWhitespace: true,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.key.blanks).toEqual([["range(n)", "range(0, n)"], ["i"]]);
    expect(r.key.source).toBe("for i in {{range(n) ||| range(0, n)}}:\n    s += {{i}}");
    // The rebuilt source gives the same question again.
    const again = build({ type: "fill_blank", source: String(r.key.source) });
    expect(again.content.parts).toEqual(q.content.parts);
    expect(correctedAnswerKey("fill_blank", q.content, q.answerKey, { blanks: ["x"] })).toMatchObject({ ok: false });
    expect(correctedAnswerKey("fill_blank", q.content, q.answerKey, { blanks: ["x", " ||| "] })).toMatchObject({
      ok: false,
      field: "blank1",
      error: "logic_blank_empty",
    });
  });

  it("predict output: accepted outputs, blanks dropped", () => {
    const q = build({ type: "predict_output", source: "print(1)", expectedOutputs: ["1"] });
    const r = correctedAnswerKey("predict_output", q.content, q.answerKey, { outputs: ["1\r\n", "", "1.0"] });
    expect(r).toEqual({ ok: true, key: { outputs: ["1\n", "1.0"], ignore_case: false } });
    expect(correctedAnswerKey("predict_output", q.content, q.answerKey, { outputs: [" "] })).toMatchObject({ ok: false });
  });

  it("find the bug: lines inside the code, not every line", () => {
    const q = build({ type: "find_bug", source: "a = 1\nb = 2\nprint(a + c)", bugLines: [3] });
    expect(correctedAnswerKey("find_bug", q.content, q.answerKey, { lines: [2, 3, 3] })).toMatchObject({
      ok: true,
      key: { lines: [2, 3] },
    });
    expect(correctedAnswerKey("find_bug", q.content, q.answerKey, { lines: [4] })).toMatchObject({ ok: false });
    expect(correctedAnswerKey("find_bug", q.content, q.answerKey, { lines: [1, 2, 3] })).toMatchObject({ ok: false });
  });

  it("parsons: same lines in another order; changed text refused", () => {
    const q = build({ type: "parsons", source: "a = 1\nb = 2\nprint(a + b)", parsonsIndent: false });
    const r = correctedAnswerKey("parsons", q.content, q.answerKey, { source: "b = 2\na = 1\nprint(a + b)" });
    expect(r).toMatchObject({ ok: true, key: { order: ["b = 2", "a = 1", "print(a + b)"] } });
    expect(correctedAnswerKey("parsons", q.content, q.answerKey, { source: "a = 1\nb = 3\nprint(a + b)" })).toMatchObject({
      ok: false,
      error: "correct_parsons_lines",
    });
  });

  it("parsons with indentation: re-indenting is a key change", () => {
    const q = build({ type: "parsons", source: "for i in x:\n    print(i)\nprint('done')", parsonsIndent: true });
    const r = correctedAnswerKey("parsons", q.content, q.answerKey, {
      source: "for i in x:\n    print(i)\n    print('done')",
    });
    expect(r).toMatchObject({ ok: true, key: { order: ["0:for i in x:", "1:print(i)", "1:print('done')"] } });
  });
});

describe("correctionDefaults", () => {
  it("fills the form from the stored key", () => {
    const q = build({ type: "fill_blank", source: "x = {{1 ||| one}} + {{2}}" });
    expect(correctionDefaults("fill_blank", q.content, q.answerKey)).toEqual({
      blanks: ["1 ||| one", "2"],
      ignoreCase: false,
      ignoreWhitespace: true,
    });
    expect(fillBlankSource(["a", "b", "c"], [["1"], ["2", "3"]])).toBe("a{{1}}b{{2 ||| 3}}c");
  });
});
