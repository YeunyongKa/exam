"use client";

import { Plus, Save } from "lucide-react";
import { saveQuestion, saveTestCase } from "@/lib/actions/exams";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Checkbox, FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";
import { ImageUploadButton } from "@/components/exam/image-upload";
import { DifficultySelect } from "@/components/difficulty";
import type { Difficulty } from "@/lib/exam/randomize";

export type QuestionValues = {
  id: string;
  title: string;
  description: string;
  maxScore: number;
  timeLimitMs: number;
  memoryLimitMb: number;
  scoringMode: "partial" | "all_or_nothing";
  comparisonMode: "exact" | "trim_trailing" | "ignore_whitespace";
  starterCode: Record<string, string>;
};

export function QuestionForm({
  examId,
  question,
  languages,
  locked,
  labels,
  errors,
  difficulty,
}: {
  examId: string;
  question?: QuestionValues;
  languages: { key: string; name: string; template: string }[];
  locked: boolean;
  labels: Dictionary["questions"];
  errors: Messages;
  difficulty?: { value: Difficulty | null; labels: Dictionary["randomize"] };
}) {
  const { state, onSubmit, pending } = useFormAction(saveQuestion);
  const err = (k: string) => fieldError(state, errors, k);

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <input type="hidden" name="examId" value={examId} />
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
            rows={12}
            defaultValue={question?.description ?? ""}
            className="font-mono"
            invalid={!!err("description")}
          />
        </Field>
        <ImageUploadButton examId={examId} labels={labels.image} targetId="description" disabled={locked} />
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
              defaultValue={question?.maxScore ?? 10}
              invalid={!!err("maxScore")}
            />
          </Field>
          <Field label={labels.timeLimit} htmlFor="timeLimitMs" error={err("timeLimitMs")}>
            <Input
              id="timeLimitMs"
              name="timeLimitMs"
              type="number"
              min={100}
              max={20000}
              step={100}
              defaultValue={question?.timeLimitMs ?? 2000}
              invalid={!!err("timeLimitMs")}
            />
          </Field>
          <Field label={labels.memoryLimit} htmlFor="memoryLimitMb" error={err("memoryLimitMb")}>
            <Input
              id="memoryLimitMb"
              name="memoryLimitMb"
              type="number"
              min={2}
              max={1024}
              defaultValue={question?.memoryLimitMb ?? 128}
              invalid={!!err("memoryLimitMb")}
            />
          </Field>
          <Field label={labels.scoringMode} htmlFor="scoringMode">
            <Select id="scoringMode" name="scoringMode" defaultValue={question?.scoringMode ?? "partial"}>
              <option value="partial">{labels.scoringModes.partial}</option>
              <option value="all_or_nothing">{labels.scoringModes.all_or_nothing}</option>
            </Select>
          </Field>
          <div className="md:col-span-2">
            <Field label={labels.comparisonMode} htmlFor="comparisonMode">
              <Select id="comparisonMode" name="comparisonMode" defaultValue={question?.comparisonMode ?? "trim_trailing"}>
                <option value="trim_trailing">{labels.comparisonModes.trim_trailing}</option>
                <option value="exact">{labels.comparisonModes.exact}</option>
                <option value="ignore_whitespace">{labels.comparisonModes.ignore_whitespace}</option>
              </Select>
            </Field>
          </div>
        </div>
        {languages.map((l) => (
          <Field
            key={l.key}
            label={t(labels.starterCode, { lang: l.name })}
            htmlFor={`starter_${l.key}`}
            hint={labels.starterHint}
          >
            <Textarea
              id={`starter_${l.key}`}
              name={`starter_${l.key}`}
              rows={5}
              spellCheck={false}
              placeholder={l.template}
              defaultValue={question?.starterCode[l.key] ?? ""}
              className="font-mono"
            />
          </Field>
        ))}
        <Button type="submit" disabled={pending}>
          <Save className="size-4" aria-hidden />
          {question ? labels.save : labels.create}
        </Button>
      </fieldset>
    </form>
  );
}

export type TestCaseValues = {
  id: string;
  input: string;
  expectedOutput: string;
  isHidden: boolean;
  weight: number;
  note: string | null;
};

export function TestCaseForm({
  examId,
  questionId,
  testCase,
  locked,
  labels,
  errors,
}: {
  examId: string;
  questionId: string;
  testCase?: TestCaseValues;
  locked: boolean;
  labels: Dictionary["testCases"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(saveTestCase);
  const err = (k: string) => fieldError(state, errors, k);
  const id = (k: string) => `${k}-${testCase?.id ?? "new"}`;

  return (
    // A new-case form is remounted (cleared) after each successful save.
    <form key={testCase ? "edit" : (state.nonce ?? 0)} onSubmit={onSubmit} className="space-y-3" noValidate>
      <input type="hidden" name="examId" value={examId} />
      <input type="hidden" name="questionId" value={questionId} />
      {testCase ? <input type="hidden" name="testCaseId" value={testCase.id} /> : null}
      <FormAlerts state={state} errors={errors} success={testCase ? labels.saved : undefined} />
      <fieldset disabled={locked} className="space-y-3">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={labels.input} htmlFor={id("input")} error={err("input")}>
            <Textarea
              id={id("input")}
              name="input"
              rows={5}
              spellCheck={false}
              defaultValue={testCase?.input ?? ""}
              className="font-mono"
            />
          </Field>
          <Field label={labels.expectedOutput} htmlFor={id("expectedOutput")} error={err("expectedOutput")}>
            <Textarea
              id={id("expectedOutput")}
              name="expectedOutput"
              rows={5}
              spellCheck={false}
              defaultValue={testCase?.expectedOutput ?? ""}
              className="font-mono"
            />
          </Field>
        </div>
        <div className="grid items-end gap-3 md:grid-cols-4">
          <Checkbox
            id={id("isHidden")}
            name="isHidden"
            label={labels.hidden}
            defaultChecked={testCase?.isHidden ?? true}
          />
          <Field label={labels.weight} htmlFor={id("weight")} error={err("weight")}>
            <Input
              id={id("weight")}
              name="weight"
              type="number"
              step="0.01"
              min={0.01}
              defaultValue={testCase?.weight ?? 1}
              invalid={!!err("weight")}
            />
          </Field>
          <div className="md:col-span-2">
            <Field label={labels.note} htmlFor={id("note")} error={err("note")}>
              <Input id={id("note")} name="note" maxLength={2000} defaultValue={testCase?.note ?? ""} />
            </Field>
          </div>
        </div>
        <Button type="submit" disabled={pending} variant={testCase ? "secondary" : "primary"}>
          {testCase ? <Save className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
          {testCase ? labels.save : labels.add}
        </Button>
      </fieldset>
    </form>
  );
}
