"use client";

import { useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import { saveLogicQuestion } from "@/lib/actions/exams";
import { codeLines, ESSAY_DEFAULT_LENGTH, ESSAY_MAX_LENGTH, ESSAY_MIN_LENGTH, isProgrammingType, MAX_OPTIONS, parseLineList, type LogicType } from "@/lib/exam/logic";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Checkbox, FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";
import type { FormState } from "@/lib/actions/helpers";
import { NumberedCode } from "@/components/exam/logic-pane";
import { ImageUploadButton } from "@/components/exam/image-upload";
import { DifficultySelect } from "@/components/difficulty";
import type { Difficulty } from "@/lib/exam/randomize";

export type LogicQuestionValues = {
  id: string;
  title: string;
  description: string;
  maxScore: number;
  scoringMode: "partial" | "all_or_nothing";
  comparisonMode: "exact" | "trim_trailing" | "ignore_whitespace";
  language: string;
  source: string;
  parsonsIndent: boolean;
  ignoreCase: boolean;
  ignoreWhitespace: boolean;
  expectedOutputs: string[];
  bugLines: number[];
  revealBugCount: boolean;
  options?: string[];
  correctOptions?: number[];
  multipleAnswers?: boolean;
  shuffleOptions?: boolean;
  trueFalseAnswer?: boolean | null;
  shortAnswers?: string[];
  tolerance?: number | null;
  essayMaxLength?: number;
  essayGuide?: string;
};

/** Teacher form for every question type that is answered without running code. */
export function LogicQuestionForm({
  examId,
  type,
  question,
  languageNames,
  locked,
  labels,
  logicLabels: LL,
  errors,
  action = saveLogicQuestion,
  hidden = {},
  defaultMaxScore = 10,
  difficulty,
}: {
  /** The examination; without one (question bank) pictures cannot be uploaded. */
  examId: string | null;
  type: LogicType;
  question?: LogicQuestionValues;
  languageNames: string[];
  locked: boolean;
  labels: Dictionary["questions"];
  logicLabels: Dictionary["logic"];
  errors: Messages;
  /** Where the form is saved (default: the examination question). */
  action?: (prev: FormState, formData: FormData) => Promise<FormState>;
  /** Extra hidden fields for `action`. */
  hidden?: Record<string, string>;
  defaultMaxScore?: number;
  /** Shown when given: the question's difficulty field. */
  difficulty?: { value: Difficulty | null; labels: Dictionary["randomize"] };
}) {
  const { state, onSubmit, pending } = useFormAction(action);
  const err = (k: string) => fieldError(state, errors, k);
  const [source, setSource] = useState(question?.source ?? "");
  const [bugText, setBugText] = useState((question?.bugLines ?? []).join(", "));
  const bugLines = parseLineList(bugText) ?? [];
  const [options, setOptions] = useState<{ key: number; text: string; correct: boolean }[]>(() => {
    const texts = question?.options?.length ? question.options : ["", "", "", ""];
    return texts.map((text, i) => ({ key: i, text, correct: question?.correctOptions?.includes(i) ?? false }));
  });
  const [multiple, setMultiple] = useState(question?.multipleAnswers ?? false);
  const isChoice = type === "multiple_choice";
  const isCode = isProgrammingType(type);
  // One right answer (or a teacher's score): "partial" means nothing there.
  const hasScoringMode = !["true_false", "short_answer", "essay"].includes(type);
  const languages = question?.language && !languageNames.includes(question.language)
    ? [question.language, ...languageNames]
    : languageNames;

  const sourceLabel =
    type === "parsons" ? LL.sourceParsons : type === "fill_blank" ? LL.sourceFill : type === "predict_output" ? LL.sourcePredict : LL.sourceBug;
  const sourceHint = type === "parsons" ? LL.sourceParsonsHint : type === "fill_blank" ? LL.sourceFillHint : undefined;

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      {examId ? <input type="hidden" name="examId" value={examId} /> : null}
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <input type="hidden" name="questionType" value={type} />
      {question ? <input type="hidden" name="questionId" value={question.id} /> : null}
      <FormAlerts state={state} errors={errors} success={labels.saved} />
      <fieldset disabled={locked} className="space-y-4">
        <Field label={labels.questionTitle} htmlFor="title" error={err("title")}>
          <Input id="title" name="title" defaultValue={question?.title} maxLength={200} required invalid={!!err("title")} />
        </Field>
        <Field
          label={isCode ? labels.description : labels.questionText}
          htmlFor="description"
          error={err("description")}
          hint={examId ? labels.descriptionHint : labels.descriptionHintNoImage}
        >
          <Textarea
            id="description"
            name="description"
            rows={isCode ? 4 : 6}
            defaultValue={question?.description ?? ""}
            invalid={!!err("description")}
            data-testid="question-description"
          />
        </Field>
        {examId ? <ImageUploadButton examId={examId} labels={labels.image} targetId="description" disabled={locked} /> : null}
        {difficulty ? (
          <div className="md:w-1/3">
            <DifficultySelect id="difficulty" value={difficulty.value} labels={difficulty.labels} />
          </div>
        ) : null}
        <div className="grid gap-4 md:grid-cols-3">
          <Field label={labels.maxScore} htmlFor="maxScore" error={err("maxScore")}>
            <Input
              id="maxScore"
              name="maxScore"
              type="number"
              step="0.01"
              min={0}
              defaultValue={question?.maxScore ?? defaultMaxScore}
              invalid={!!err("maxScore")}
            />
          </Field>
          {hasScoringMode ? (
          <div className="md:col-span-2">
            <Field label={labels.scoringMode} htmlFor="scoringMode" hint={LL.scoringHelp[type]}>
              <Select id="scoringMode" name="scoringMode" defaultValue={question?.scoringMode ?? "partial"}>
                <option value="partial">{LL.scoringModes.partial}</option>
                <option value="all_or_nothing">{LL.scoringModes.all_or_nothing}</option>
              </Select>
            </Field>
          </div>
          ) : (
            <div className="md:col-span-2">
              <input type="hidden" name="scoringMode" value="partial" />
              <p className="pt-7 text-xs text-slate-500">{LL.scoringHelp[type]}</p>
            </div>
          )}
          {!isCode || isChoice ? null : (
          <Field label={LL.language} htmlFor="language" error={err("language")}>
            <Select id="language" name="language" defaultValue={question?.language ?? languages[0] ?? ""}>
              <option value="">{LL.languageNone}</option>
              {languages.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </Field>
          )}
        </div>

        {isChoice ? (
          <div className="space-y-3" data-testid="choice-editor">
            <p className="text-xs text-slate-500">{LL.choiceStemHint}</p>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  name="multipleAnswers"
                  checked={multiple}
                  onChange={(e) => setMultiple(e.target.checked)}
                  className="mt-0.5 size-4 rounded border-slate-300"
                />
                {LL.multipleAnswers}
              </label>
              <Checkbox name="shuffleOptions" label={LL.shuffleOptions} defaultChecked={question?.shuffleOptions ?? true} />
            </div>
            <div>
              <p className="text-sm font-medium text-slate-700">{LL.options}</p>
              <p className="mb-2 text-xs text-slate-500">{LL.optionsHint}</p>
              <ol className="space-y-2">
                {options.map((o, i) => (
                  <li key={o.key} className="flex items-start gap-2">
                    <label className="flex shrink-0 items-center gap-1 pt-2 text-xs text-slate-600" title={LL.correct}>
                      <input
                        type={multiple ? "checkbox" : "radio"}
                        name={multiple ? "optionCorrect" : "optionCorrectRadio"}
                        value={i}
                        checked={o.correct}
                        onChange={(e) =>
                          setOptions((list) =>
                            list.map((x, j) =>
                              j === i ? { ...x, correct: e.target.checked } : multiple ? x : { ...x, correct: false },
                            ),
                          )
                        }
                        className="size-4"
                        data-testid={`option-correct-${i}`}
                      />
                      {LL.correct}
                    </label>
                    {/* Radios cannot share a name with checkboxes; the server reads optionCorrect. */}
                    {!multiple && o.correct ? <input type="hidden" name="optionCorrect" value={i} /> : null}
                    <span className="w-6 shrink-0 pt-2 text-right text-sm font-medium text-slate-500">
                      {String.fromCharCode(65 + i)}.
                    </span>
                    <Textarea
                      name="optionText"
                      rows={Math.min(6, Math.max(1, o.text.split("\n").length))}
                      value={o.text}
                      onChange={(e) =>
                        setOptions((list) => list.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))
                      }
                      aria-label={t(LL.option, { n: i + 1 })}
                      spellCheck={false}
                      data-testid={`option-text-${i}`}
                    />
                    {examId ? (
                    <ImageUploadButton
                      examId={examId}
                      labels={labels.image}
                      compact
                      disabled={locked}
                      onInsert={(md) =>
                        setOptions((list) =>
                          list.map((x, j) => (j === i ? { ...x, text: x.text ? `${x.text}\n${md}` : md } : x)),
                        )
                      }
                    />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setOptions((list) => list.filter((_, j) => j !== i))}
                      disabled={options.length <= 2}
                      className="mt-1 rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                      title={LL.removeOption}
                      aria-label={`${LL.removeOption} ${i + 1}`}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ol>
              {err("options") ? <p className="mt-1 text-xs text-red-700" id="options-error">{err("options")}</p> : null}
              {options.length < MAX_OPTIONS ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="mt-2 !py-1 !text-sm"
                  onClick={() =>
                    setOptions((list) => [...list, { key: Math.max(-1, ...list.map((x) => x.key)) + 1, text: "", correct: false }])
                  }
                  data-testid="add-option"
                >
                  <Plus className="size-4" aria-hidden />
                  {LL.addOption}
                </Button>
              ) : null}
            </div>
          </div>
        ) : type === "true_false" ? (
          <fieldset className="space-y-2" data-testid="tf-editor">
            <legend className="text-sm font-medium text-slate-700">{LL.trueFalseKey}</legend>
            <p className="text-xs text-slate-500">{LL.trueFalseHint}</p>
            <div className="flex gap-3">
              {(["true", "false"] as const).map((v) => (
                <label key={v} className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm">
                  <input
                    type="radio"
                    name="trueFalseAnswer"
                    value={v}
                    defaultChecked={question?.trueFalseAnswer === (v === "true")}
                    className="size-4"
                    data-testid={`tf-key-${v}`}
                  />
                  {v === "true" ? LL.trueLabel : LL.falseLabel}
                </label>
              ))}
            </div>
            {err("trueFalseAnswer") ? <p className="text-xs text-red-700">{err("trueFalseAnswer")}</p> : null}
          </fieldset>
        ) : type === "short_answer" ? (
          <div className="space-y-4" data-testid="short-editor">
            <Field label={LL.shortAnswers} htmlFor="shortAnswers" error={err("shortAnswers")} hint={LL.shortAnswersHint}>
              <Textarea
                id="shortAnswers"
                name="shortAnswers"
                rows={4}
                defaultValue={(question?.shortAnswers ?? []).join("\n")}
                invalid={!!err("shortAnswers")}
                data-testid="short-answers"
              />
            </Field>
            <div className="grid gap-3 md:grid-cols-2">
              <Checkbox name="ignoreCase" label={LL.ignoreCase} defaultChecked={question?.ignoreCase ?? true} />
              <Checkbox name="ignoreWhitespace" label={LL.ignoreAllSpaces} defaultChecked={question?.ignoreWhitespace ?? false} />
            </div>
            <Field label={LL.tolerance} htmlFor="tolerance" error={err("tolerance")} hint={LL.toleranceHint}>
              <Input
                id="tolerance"
                name="tolerance"
                inputMode="decimal"
                defaultValue={question?.tolerance ?? ""}
                className="w-40"
                invalid={!!err("tolerance")}
              />
            </Field>
          </div>
        ) : type === "essay" ? (
          <div className="space-y-4" data-testid="essay-editor">
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{LL.essayNote}</p>
            <Field label={LL.essayMaxLength} htmlFor="essayMaxLength" error={err("essayMaxLength")}>
              <Input
                id="essayMaxLength"
                name="essayMaxLength"
                type="number"
                min={ESSAY_MIN_LENGTH}
                max={ESSAY_MAX_LENGTH}
                step={100}
                defaultValue={question?.essayMaxLength ?? ESSAY_DEFAULT_LENGTH}
                className="w-40"
                invalid={!!err("essayMaxLength")}
              />
            </Field>
            <Field label={LL.essayGuide} htmlFor="essayGuide" error={err("essayGuide")} hint={LL.essayGuideHint}>
              <Textarea id="essayGuide" name="essayGuide" rows={5} defaultValue={question?.essayGuide ?? ""} />
            </Field>
          </div>
        ) : (
        <Field label={sourceLabel} htmlFor="source" error={err("source")} hint={sourceHint}>
          <Textarea
            id="source"
            name="source"
            rows={Math.min(24, Math.max(8, source.split("\n").length + 1))}
            spellCheck={false}
            value={source}
            onChange={(e) => setSource(e.target.value)}
            className="font-mono"
            invalid={!!err("source")}
            data-testid="logic-source"
          />
        </Field>
        )}

        {type === "parsons" ? (
          <Checkbox name="parsonsIndent" label={LL.parsonsIndent} defaultChecked={question?.parsonsIndent ?? false} />
        ) : null}

        {type === "fill_blank" ? (
          <div className="grid gap-3 md:grid-cols-2">
            <Checkbox name="ignoreWhitespace" label={LL.ignoreWhitespace} defaultChecked={question?.ignoreWhitespace ?? true} />
            <Checkbox name="ignoreCase" label={LL.ignoreCase} defaultChecked={question?.ignoreCase ?? false} />
          </div>
        ) : null}

        {type === "predict_output" ? (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={LL.expectedOutput} htmlFor="expectedOutput" error={err("expectedOutput")}>
                <Textarea
                  id="expectedOutput"
                  name="expectedOutput"
                  rows={6}
                  spellCheck={false}
                  defaultValue={question?.expectedOutputs[0] ?? ""}
                  className="font-mono"
                  invalid={!!err("expectedOutput")}
                />
              </Field>
              <Field label={LL.altOutput} htmlFor="altOutput">
                <Textarea
                  id="altOutput"
                  name="altOutput"
                  rows={6}
                  spellCheck={false}
                  defaultValue={question?.expectedOutputs[1] ?? ""}
                  className="font-mono"
                />
              </Field>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={labels.comparisonMode} htmlFor="comparisonMode" hint={LL.comparisonHint}>
                <Select id="comparisonMode" name="comparisonMode" defaultValue={question?.comparisonMode ?? "trim_trailing"}>
                  <option value="trim_trailing">{labels.comparisonModes.trim_trailing}</option>
                  <option value="exact">{labels.comparisonModes.exact}</option>
                  <option value="ignore_whitespace">{labels.comparisonModes.ignore_whitespace}</option>
                </Select>
              </Field>
              <div className="pt-7">
                <Checkbox name="ignoreCase" label={LL.ignoreCase} defaultChecked={question?.ignoreCase ?? false} />
              </div>
            </div>
          </>
        ) : null}

        {type === "find_bug" ? (
          <>
            <Field label={LL.bugLines} htmlFor="bugLines" error={err("bugLines")} hint={LL.bugLinesHint}>
              <Input
                id="bugLines"
                name="bugLines"
                value={bugText}
                onChange={(e) => setBugText(e.target.value)}
                invalid={!!err("bugLines")}
                data-testid="bug-lines"
              />
            </Field>
            <Checkbox name="revealBugCount" label={LL.revealBugCount} defaultChecked={question?.revealBugCount ?? false} />
            {source.trim() ? (
              <div>
                <p className="mb-1 text-sm font-medium text-slate-700">{LL.previewLines}</p>
                <NumberedCode
                  lines={codeLines(source)}
                  style={{ fontSize: 13 }}
                  selected={bugLines}
                  editable={!locked}
                  onToggle={(n) => {
                    const next = bugLines.includes(n) ? bugLines.filter((x) => x !== n) : [...bugLines, n];
                    setBugText(next.sort((a, b) => a - b).join(", "));
                  }}
                />
              </div>
            ) : null}
          </>
        ) : null}

        <Button type="submit" disabled={pending}>
          <Save className="size-4" aria-hidden />
          {question ? labels.save : labels.create}
        </Button>
      </fieldset>
    </form>
  );
}
