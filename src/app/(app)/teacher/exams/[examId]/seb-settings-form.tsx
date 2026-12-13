"use client";

import { Download, Save } from "lucide-react";
import { saveSebSettings } from "@/lib/actions/seb";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";

/** Teacher: Safe Exam Browser setup of one examination (quit password, keys, .seb download). */
export function SebSettingsForm({
  examId,
  initial,
  labels,
  errors,
}: {
  examId: string;
  initial: { quitPassword: string; configKeys: string; browserExamKeys: string };
  labels: Dictionary["seb"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(saveSebSettings);
  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-700">{labels.teacherIntro}</p>
      <div>
        <p className="mb-1 text-sm font-semibold">{labels.stepsTitle}</p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
          <li>{labels.step1}</li>
          <li>{labels.step2}</li>
          <li>{labels.step3}</li>
          <li>{labels.step4}</li>
          <li>{labels.step5}</li>
        </ol>
      </div>

      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <input type="hidden" name="examId" value={examId} />
        <FormAlerts state={state} errors={errors} success={labels.saved} />
        <Field
          label={labels.quitPassword}
          htmlFor="seb-quit"
          hint={labels.quitPasswordHint}
          error={fieldError(state, errors, "quitPassword")}
        >
          <Input
            id="seb-quit"
            name="quitPassword"
            defaultValue={initial.quitPassword}
            maxLength={100}
            autoComplete="off"
            invalid={Boolean(state.fields?.quitPassword)}
          />
        </Field>
        <details className="rounded-md border border-slate-200 p-3">
          <summary className="cursor-pointer text-sm font-medium text-slate-700">{labels.advanced}</summary>
          <div className="mt-3 space-y-4">
            <Field
              label={labels.configKeys}
              htmlFor="seb-ck"
              hint={labels.configKeysHint}
              error={fieldError(state, errors, "configKeys")}
            >
              <Textarea id="seb-ck" name="configKeys" rows={2} defaultValue={initial.configKeys} className="font-mono text-xs" />
            </Field>
            <Field
              label={labels.browserExamKeys}
              htmlFor="seb-bek"
              hint={labels.browserExamKeysHint}
              error={fieldError(state, errors, "browserExamKeys")}
            >
              <Textarea id="seb-bek" name="browserExamKeys" rows={2} defaultValue={initial.browserExamKeys} className="font-mono text-xs" />
            </Field>
          </div>
        </details>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={pending}>
            <Save className="size-4" aria-hidden />
            {labels.save}
          </Button>
          <a href={`/api/seb/config/${examId}`} className={buttonClass("secondary")} data-testid="seb-download">
            <Download className="size-4" aria-hidden />
            {labels.download}
          </a>
        </div>
      </form>
    </div>
  );
}
