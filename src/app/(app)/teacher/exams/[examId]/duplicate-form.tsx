"use client";

import { Copy } from "lucide-react";
import { duplicateExam } from "@/lib/actions/exams";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { FormAlerts, useFormAction, type Messages } from "@/components/forms";

export function DuplicateExamForm({
  examId,
  defaultTitle,
  labels,
  errors,
}: {
  examId: string;
  defaultTitle: string;
  labels: Dictionary["exams"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(duplicateExam);
  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      <input type="hidden" name="examId" value={examId} />
      <FormAlerts state={state} errors={errors} />
      <p className="text-sm text-slate-600">{labels.duplicateHint}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <Field label={labels.duplicateTitle} htmlFor="dup-title">
            <Input id="dup-title" name="title" defaultValue={defaultTitle} maxLength={200} />
          </Field>
        </div>
        <Button type="submit" variant="secondary" disabled={pending}>
          <Copy className="size-4" aria-hidden />
          {labels.duplicate}
        </Button>
      </div>
    </form>
  );
}
