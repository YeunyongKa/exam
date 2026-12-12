"use client";

import { useState } from "react";
import { Save } from "lucide-react";
import { saveLogicQuestion } from "@/lib/actions/exams";
import { codeLines, parseLineList, type LogicType } from "@/lib/exam/logic";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Checkbox, FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";
import { NumberedCode } from "@/components/exam/logic-pane";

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
};

/** Teacher form for the four code-logic question types. */
export function LogicQuestionForm({
  examId,
  type,
  question,
  languageNames,
  locked,
  labels,
  logicLabels: LL,
  errors,
}: {
  examId: string;
  type: LogicType;
  question?: LogicQuestionValues;
  languageNames: string[];
  locked: boolean;
  labels: Dictionary["questions"];
  logicLabels: Dictionary["logic"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(saveLogicQuestion);
  const err = (k: string) => fieldError(state, errors, k);
  const [source, setSource] = useState(question?.source ?? "");
  const [bugText, setBugText] = useState((question?.bugLines ?? []).join(", "));
  const bugLines = parseLineList(bugText) ?? [];
  const languages = question?.language && !languageNames.includes(question.language)
    ? [question.language, ...languageNames]
    : languageNames;

  const sourceLabel =
    type === "parsons" ? LL.sourceParsons : type === "fill_blank" ? LL.sourceFill : type === "predict_output" ? LL.sourcePredict : LL.sourceBug;
  const sourceHint = type === "parsons" ? LL.sourceParsonsHint : type === "fill_blank" ? LL.sourceFillHint : undefined;

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <input type="hidden" name="examId" value={examId} />
      <input type="hidden" name="questionType" value={type} />
      {question ? <input type="hidden" name="questionId" value={question.id} /> : null}
      <FormAlerts state={state} errors={errors} success={labels.saved} />
      <fieldset disabled={locked} className="space-y-4">
        <Field label={labels.questionTitle} htmlFor="title" error={err("title")}>
          <Input id="title" name="title" defaultValue={question?.title} maxLength={200} required invalid={!!err("title")} />
        </Field>
        <Field label={labels.description} htmlFor="description" error={err("description")} hint={labels.descriptionHint}>
          <Textarea
            id="description"
            name="description"
            rows={4}
            defaultValue={question?.description ?? ""}
            invalid={!!err("description")}
          />
        </Field>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label={labels.maxScore} htmlFor="maxScore" error={err("maxScore")}>
            <Input
              id="maxScore"
              name="maxScore"
              type="number"
              step="0.01"
              min={0}
              defaultValue={question?.maxScore ?? 10}
              invalid={!!err("maxScore")}
            />
          </Field>
          <div className="md:col-span-2">
            <Field label={labels.scoringMode} htmlFor="scoringMode" hint={LL.scoringHelp[type]}>
              <Select id="scoringMode" name="scoringMode" defaultValue={question?.scoringMode ?? "partial"}>
                <option value="partial">{LL.scoringModes.partial}</option>
                <option value="all_or_nothing">{LL.scoringModes.all_or_nothing}</option>
              </Select>
            </Field>
          </div>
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
        </div>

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
