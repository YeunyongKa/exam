import { z } from "zod";
import { MAX_SOURCE_LENGTH } from "@/lib/exam/workspace";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

export const MAX_CUSTOM_INPUT = 100_000;

/**
 * Run Code. Students pass their sessionId; teachers previewing an exam
 * pass none. `customInput` null = run the public sample test cases.
 */
export const runCodeSchema = z.object({
  sessionId: uuid.nullable().optional(),
  questionId: uuid,
  languageKey: z.string().regex(/^[a-z0-9_+-]{1,32}$/),
  sourceCode: z.string().min(1, "code_empty").max(MAX_SOURCE_LENGTH, "code_too_long"),
  customInput: z.string().max(MAX_CUSTOM_INPUT, "input_too_long").nullable().optional(),
  /** Teachers only: grade against every test case (hidden included). Nothing is stored. */
  allCases: z.boolean().optional(),
});

export const submitAnswerSchema = z.object({
  sessionId: uuid,
  questionId: uuid,
  languageKey: z.string().regex(/^[a-z0-9_+-]{1,32}$/),
  sourceCode: z.string().min(1, "code_empty").max(MAX_SOURCE_LENGTH, "code_too_long"),
});
