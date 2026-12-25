"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { deleteArchivedExam } from "@/lib/actions/exams";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { sameExamTitle } from "@/lib/validation/exams";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { FormAlerts, useFormAction, type Messages } from "@/components/forms";

/** Permanent delete of an archived examination: the title must be typed. */
export function DeleteArchivedExamForm({
  examId,
  title,
  startedText,
  labels,
  errors,
}: {
  examId: string;
  title: string;
  /** How many students' work is deleted too. */
  startedText: string;
  labels: Dictionary["exams"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(deleteArchivedExam);
  const [typed, setTyped] = useState("");
  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate data-testid="delete-archived">
      <input type="hidden" name="examId" value={examId} />
      <Alert tone="warning">
        <p className="font-semibold">{labels.deleteForeverWarning}</p>
        <p className="font-normal" data-testid="delete-archived-count">
          {startedText}
        </p>
      </Alert>
      <FormAlerts state={state} errors={errors} />
      <p className="text-sm text-slate-600">
        {labels.deleteForeverType} <strong className="text-slate-900">{title}</strong>
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-64 flex-1">
          <Field label={labels.deleteForeverTitle} htmlFor="delete-title">
            <Input
              id="delete-title"
              name="confirmTitle"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
            />
          </Field>
        </div>
        <Button type="submit" variant="danger" disabled={pending || !sameExamTitle(typed, title)}>
          <Trash2 className="size-4" aria-hidden />
          {labels.deleteForever}
        </Button>
      </div>
    </form>
  );
}
