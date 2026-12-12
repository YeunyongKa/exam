import { z } from "zod";
import { MAX_SOURCE_LENGTH } from "@/lib/exam/workspace";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

/** What the browser sends to save one answer. */
export const saveAnswerSchema = z.object({
  sessionId: uuid,
  questionId: uuid,
  languageKey: z.string().regex(/^[a-z0-9_+-]{1,32}$/),
  sourceCode: z.string().max(MAX_SOURCE_LENGTH, "code_too_long"),
});

export type SaveAnswerInput = z.infer<typeof saveAnswerSchema>;

/** What the browser sends to save one answer of a code-logic question. */
export const saveLogicAnswerSchema = z.object({
  sessionId: uuid,
  questionId: uuid,
  answer: z
    .record(z.string(), z.unknown())
    .refine((a) => JSON.stringify(a).length <= 100_000, "code_too_long"),
});

/** A teacher trying an answer in preview. */
export const previewLogicAnswerSchema = z.object({
  questionId: uuid,
  answer: z
    .record(z.string(), z.unknown())
    .refine((a) => JSON.stringify(a).length <= 100_000, "code_too_long"),
});
