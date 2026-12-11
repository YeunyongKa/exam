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
