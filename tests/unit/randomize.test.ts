import { describe, expect, it } from "vitest";
import {
  isDifficulty,
  orderForSession,
  parseDifficulty,
  perStudentMaxScore,
  perStudentQuestionCount,
} from "@/lib/exam/randomize";

describe("per-student questions", () => {
  const questions = [
    { id: "a", position: 1, max_score: 2, draw_group_id: null },
    { id: "b", position: 2, max_score: "1", draw_group_id: "g" },
    { id: "c", position: 3, max_score: 1, draw_group_id: "g" },
    { id: "d", position: 4, max_score: 1, draw_group_id: "g" },
    { id: "e", position: 5, max_score: 3, draw_group_id: null },
  ];
  const groups = [{ id: "g", draw_count: 2 }];

  it("full score counts draw_count questions of each group", () => {
    expect(perStudentMaxScore(questions, groups)).toBe(7);
    expect(perStudentMaxScore(questions, [])).toBe(5);
    expect(perStudentQuestionCount(questions, groups)).toBe(4);
  });

  it("orders questions as the student saw them, or by position without a set", () => {
    const own = [
      { question_id: "e", position: 1 },
      { question_id: "c", position: 2 },
      { question_id: "a", position: 3 },
    ];
    expect(orderForSession(questions, own).map((q) => q.id)).toEqual(["e", "c", "a"]);
    expect(orderForSession([...questions].reverse(), []).map((q) => q.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(orderForSession(questions, null)).toHaveLength(5);
  });

  it("accepts only easy, medium and hard", () => {
    expect(isDifficulty("easy")).toBe(true);
    expect(isDifficulty("none")).toBe(false);
    expect(parseDifficulty("hard")).toBe("hard");
    expect(parseDifficulty("")).toBeNull();
    expect(parseDifficulty(null)).toBeNull();
  });
});
