"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { correctAnswerKey, correctTestCase, setFullCredit } from "@/lib/actions/answer-key";
import type { FormState } from "@/lib/actions/helpers";
import type { LogicContent } from "@/lib/exam/logic";
import { MAX_CORRECTED_OUTPUTS } from "@/lib/exam/answer-key-correction";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Checkbox, FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";
import { NumberedCode } from "@/components/exam/logic-pane";

type L = Dictionary["corrections"];

function Done({ state, L }: { state: FormState; L: L }) {
  if (!state.ok || !state.info) return null;
  return (
    <Alert tone="success">
      <span data-testid="correction-result">
        {t(L.done, {
          regraded: Number(state.info.regraded ?? 0),
          changed: Number(state.info.changed ?? 0),
          before: Number(state.info.before ?? 0),
          after: Number(state.info.after ?? 0),
        })}
      </span>
    </Alert>
  );
}

function Reason({ L, id }: { L: L; id: string }) {
  return (
    <Field label={L.reason} htmlFor={id}>
      <Input id={id} name="reason" maxLength={1000} placeholder={L.reasonPlaceholder} />
    </Field>
  );
}

export type KeyDefaults = {
  trueFalse?: boolean | null;
  answers?: string;
  tolerance?: number | null;
  correct?: string[];
  blanks?: string[];
  ignoreCase?: boolean;
  ignoreWhitespace?: boolean;
  outputs?: string[];
  lines?: number[];
  source?: string;
};

/** New answer key for a code-logic / multiple-choice question. */
export function LogicKeyCorrectionForm({
  examId,
  questionId,
  content,
  defaults,
  L,
  errors,
}: {
  examId: string;
  questionId: string;
  content: LogicContent;
  defaults: KeyDefaults;
  L: L;
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(correctAnswerKey);
  const err = (k: string) => fieldError(state, errors, k);
  const [lines, setLines] = useState<number[]>(defaults.lines ?? []);
  const outputs = [...(defaults.outputs ?? [])];
  while (outputs.length < Math.min(MAX_CORRECTED_OUTPUTS, (defaults.outputs?.length ?? 0) + 1)) outputs.push("");

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate data-testid="key-correction-form">
      <input type="hidden" name="examId" value={examId} />
      <input type="hidden" name="questionId" value={questionId} />
      <FormAlerts state={state} errors={errors} />
      <Done state={state} L={L} />

      {content.type === "multiple_choice" ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-slate-700">{L.correctOptions}</legend>
          {content.options.map((o, i) => (
            <label key={o.id} className="flex items-start gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm">
              <input
                type="checkbox"
                name="correct"
                value={o.id}
                defaultChecked={defaults.correct?.includes(o.id)}
                className="mt-0.5 size-4 rounded border-slate-300"
                data-testid={`correct-${o.id}`}
              />
              <span className="font-mono text-xs text-slate-500">{String.fromCharCode(65 + i)}.</span>
              <span className="whitespace-pre-wrap">{o.text}</span>
            </label>
          ))}
          {!content.multiple ? <p className="text-xs text-slate-500">{L.correctOptionsHint}</p> : null}
          {err("correct") ? <p className="text-xs text-red-700">{err("correct")}</p> : null}
        </fieldset>
      ) : null}

      {content.type === "true_false" ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-slate-700">{L.trueFalse}</legend>
          <div className="flex gap-4">
            {(["true", "false"] as const).map((v) => (
              <label key={v} className="flex items-center gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm">
                <input
                  type="radio"
                  name="trueFalse"
                  value={v}
                  defaultChecked={defaults.trueFalse === (v === "true")}
                  className="size-4"
                  data-testid={`correct-tf-${v}`}
                />
                {v === "true" ? L.trueLabel : L.falseLabel}
              </label>
            ))}
          </div>
          {err("trueFalse") ? <p className="text-xs text-red-700">{err("trueFalse")}</p> : null}
        </fieldset>
      ) : null}

      {content.type === "short_answer" ? (
        <div className="space-y-3">
          <Field label={L.shortAnswers} htmlFor="corr-answers" error={err("answers")} hint={L.shortAnswersHint}>
            <Textarea id="corr-answers" name="answers" rows={4} defaultValue={defaults.answers ?? ""} data-testid="corr-answers" />
          </Field>
          <Field label={L.tolerance} htmlFor="corr-tolerance" error={err("tolerance")} hint={L.toleranceHint}>
            <Input
              id="corr-tolerance"
              name="tolerance"
              inputMode="decimal"
              defaultValue={defaults.tolerance ?? ""}
              className="w-40"
            />
          </Field>
          <Checkbox name="ignoreCase" label={L.ignoreCase} defaultChecked={defaults.ignoreCase} id="corr-case" />
          <Checkbox name="ignoreWhitespace" label={L.ignoreAllSpaces} defaultChecked={defaults.ignoreWhitespace} id="corr-ws" />
        </div>
      ) : null}

      {content.type === "fill_blank" ? (
        <div className="space-y-3">
          {content.parts.slice(1).map((_, i) => (
            <Field
              key={i}
              label={t(L.blank, { n: i + 1 })}
              htmlFor={`blank${i}`}
              error={err(`blank${i}`)}
              hint={i === 0 ? L.blankHint : undefined}
            >
              <Input id={`blank${i}`} name="blank" defaultValue={defaults.blanks?.[i] ?? ""} className="font-mono" />
            </Field>
          ))}
          <Checkbox name="ignoreWhitespace" label={L.ignoreWhitespace} defaultChecked={defaults.ignoreWhitespace} id="corr-ws" />
          <Checkbox name="ignoreCase" label={L.ignoreCase} defaultChecked={defaults.ignoreCase} id="corr-case" />
        </div>
      ) : null}

      {content.type === "predict_output" ? (
        <div className="space-y-3">
          <p className="text-sm font-medium text-slate-700">{L.outputs}</p>
          {outputs.map((o, i) => (
            <Field key={i} label={t(L.output, { n: i + 1 })} htmlFor={`output${i}`} error={i === 0 ? err("outputs") : undefined}>
              <Textarea id={`output${i}`} name="output" rows={4} defaultValue={o} className="font-mono" />
            </Field>
          ))}
          <Checkbox name="ignoreCase" label={L.ignoreCase} defaultChecked={defaults.ignoreCase} id="corr-case" />
        </div>
      ) : null}

      {content.type === "find_bug" ? (
        <div className="space-y-2">
          <p className="text-sm font-medium text-slate-700">{L.bugLines}</p>
          <NumberedCode
            lines={content.lines}
            selected={lines}
            onToggle={(n) => setLines((cur) => (cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n].sort((a, b) => a - b)))}
          />
          {lines.map((n) => (
            <input key={n} type="hidden" name="line" value={n} />
          ))}
          {err("lines") ? <p className="text-xs text-red-700">{err("lines")}</p> : null}
        </div>
      ) : null}

      {content.type === "parsons" ? (
        <Field label={L.parsonsSource} htmlFor="corr-source" error={err("source")}>
          <Textarea
            id="corr-source"
            name="source"
            rows={Math.min(24, Math.max(6, content.lines.length + 2))}
            defaultValue={defaults.source || content.lines.join("\n")}
            className="font-mono"
            spellCheck={false}
          />
        </Field>
      ) : null}

      <Reason L={L} id="corr-reason" />
      <Button type="submit" disabled={pending} data-testid="key-correction-save">
        <RefreshCw className={`size-4 ${pending ? "animate-spin" : ""}`} aria-hidden />
        {L.save}
      </Button>
    </form>
  );
}

/** "ให้คะแนนฟรีทั้งข้อ" on / off (any question type). */
export function FullCreditForm({
  examId,
  questionId,
  active,
  L,
  errors,
}: {
  examId: string;
  questionId: string;
  active: boolean;
  L: L;
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(setFullCredit);
  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate data-testid="full-credit-form">
      <input type="hidden" name="examId" value={examId} />
      <input type="hidden" name="questionId" value={questionId} />
      <input type="hidden" name="fullCredit" value={active ? "off" : "on"} />
      <FormAlerts state={state} errors={errors} />
      <Done state={state} L={L} />
      <p className="text-sm text-slate-600">{L.fullCreditHint}</p>
      <Reason L={L} id="fc-reason" />
      <Button type="submit" variant={active ? "secondary" : "primary"} disabled={pending} data-testid="full-credit-toggle">
        {active ? L.fullCreditOff : L.fullCreditOn}
      </Button>
    </form>
  );
}

/** Programming question: correct one test case (expected output / weight) or remove it. */
export function TestCaseCorrectionForm({
  examId,
  questionId,
  testCase,
  L,
  labels,
  errors,
}: {
  examId: string;
  questionId: string;
  testCase: { id: string; position: number; expectedOutput: string; weight: number };
  L: L;
  labels: Dictionary["testCases"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(correctTestCase);
  const err = (k: string) => fieldError(state, errors, k);
  const [remove, setRemove] = useState(false);
  const id = (k: string) => `tcc-${testCase.id}-${k}`;
  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-md border border-amber-200 bg-amber-50/50 p-3" noValidate data-testid="test-case-correction-form">
      <input type="hidden" name="examId" value={examId} />
      <input type="hidden" name="questionId" value={questionId} />
      <input type="hidden" name="testCaseId" value={testCase.id} />
      <input type="hidden" name="delete" value={remove ? "1" : "0"} />
      <p className="text-sm font-medium text-amber-900">{L.testCaseTitle}</p>
      <FormAlerts state={state} errors={errors} />
      <Done state={state} L={L} />
      <fieldset disabled={remove} className="space-y-3">
        <Field label={labels.expectedOutput} htmlFor={id("expected")} error={err("expectedOutput")}>
          <Textarea id={id("expected")} name="expectedOutput" rows={4} defaultValue={testCase.expectedOutput} className="font-mono" />
        </Field>
        <Field label={labels.weight} htmlFor={id("weight")} error={err("weight")}>
          <Input id={id("weight")} name="weight" type="number" min="0.01" step="0.01" defaultValue={testCase.weight} className="w-32" />
        </Field>
      </fieldset>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} className="size-4 rounded border-slate-300" />
        {L.deleteTestCase}
      </label>
      <Reason L={L} id={id("reason")} />
      <Button type="submit" variant={remove ? "danger" : "primary"} disabled={pending}>
        <RefreshCw className={`size-4 ${pending ? "animate-spin" : ""}`} aria-hidden />
        {remove ? L.deleteTestCase : L.saveTestCase}
      </Button>
    </form>
  );
}
