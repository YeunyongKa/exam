import type { FormState } from "@/lib/actions/helpers";
import { fieldErrors } from "@/lib/validation/users";
import { logicQuestionFormValues, logicQuestionSchema, type LogicQuestionInput } from "@/lib/validation/exams";
import { buildLogicQuestion, parseLineList, shortAnswerList, type BuildResult } from "@/lib/exam/logic";

type Built = Extract<BuildResult, { ok: true }>;

/**
 * Reads the question form (any type answered without running code) and
 * builds what students see and the answer key. Shared by examination
 * questions and the question bank.
 */
export function parseLogicQuestionForm(
  formData: FormData,
): { ok: true; v: LogicQuestionInput; built: Built } | { ok: false; state: FormState } {
  const parsed = logicQuestionSchema.safeParse(logicQuestionFormValues(formData));
  if (!parsed.success) return { ok: false, state: { fields: fieldErrors(parsed.error) } };
  const v = parsed.data;

  const bugLines = v.questionType === "find_bug" ? parseLineList(v.bugLines) : [];
  if (bugLines === null) return { ok: false, state: { fields: { bugLines: "logic_bug_line_range" } } };
  const built = buildLogicQuestion({
    type: v.questionType,
    language: v.language,
    source: v.source,
    parsonsIndent: v.parsonsIndent,
    ignoreCase: v.ignoreCase,
    ignoreWhitespace: v.ignoreWhitespace,
    expectedOutputs: [v.expectedOutput, v.altOutput],
    bugLines,
    revealBugCount: v.revealBugCount,
    options: v.options,
    correctOptions: v.correctOptions,
    multipleAnswers: v.multipleAnswers,
    shuffleOptions: v.shuffleOptions,
    trueFalseAnswer: v.trueFalseAnswer,
    shortAnswers: shortAnswerList(v.shortAnswers),
    tolerance: v.tolerance,
    essayMaxLength: v.essayMaxLength,
    essayGuide: v.essayGuide,
  });
  if (!built.ok) return { ok: false, state: { fields: { [built.field]: built.error } } };
  return { ok: true, v, built };
}
