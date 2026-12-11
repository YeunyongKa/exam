"use client";

import { UserPlus } from "lucide-react";
import { assignTeacher, enrollStudentsById } from "@/lib/actions/courses";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/field";
import { FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";

export function EnrollByIdForm({
  courseId,
  labels,
  errors,
}: {
  courseId: string;
  labels: Dictionary["students"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(enrollStudentsById);
  const err = fieldError(state, errors, "studentIds");
  const unknown = (state.info?.unknown as string[] | undefined) ?? [];
  return (
    <form key={state.nonce ?? 0} onSubmit={onSubmit} className="space-y-3" noValidate>
      <input type="hidden" name="courseId" value={courseId} />
      {state.error ? <FormAlerts state={state} errors={errors} /> : null}
      {state.ok ? (
        <Alert tone="success">
          {t(labels.added, { n: Number(state.info?.enrolled ?? 0) })}
          {unknown.length > 0 ? (
            <span className="mt-1 block text-amber-900">
              {labels.unknown} <span className="font-mono">{unknown.join(", ")}</span>
            </span>
          ) : null}
        </Alert>
      ) : null}
      <Field label={labels.addById} htmlFor="studentIds" error={err} hint={labels.addByIdHint}>
        <Textarea id="studentIds" name="studentIds" rows={3} className="font-mono" invalid={!!err} />
      </Field>
      <Button type="submit" disabled={pending}>
        <UserPlus className="size-4" aria-hidden />
        {labels.add}
      </Button>
    </form>
  );
}

export function AssignTeacherForm({
  courseId,
  candidates,
  labels,
  errors,
}: {
  courseId: string;
  candidates: { id: string; label: string }[];
  labels: Dictionary["teachersTab"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(assignTeacher);
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-3" noValidate>
      <input type="hidden" name="courseId" value={courseId} />
      <div className="w-full empty:hidden">
        <FormAlerts state={state} errors={errors} success={labels.added} />
      </div>
      <div className="min-w-64 flex-1">
        <Field label={labels.teacher} htmlFor="teacherId" error={fieldError(state, errors, "teacherId")}>
          <Select id="teacherId" name="teacherId" defaultValue="">
            <option value="" disabled>
              {labels.select}
            </option>
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label={labels.role} htmlFor="role">
        <Select id="role" name="role" defaultValue="instructor">
          <option value="owner">{labels.roles.owner}</option>
          <option value="instructor">{labels.roles.instructor}</option>
          <option value="assistant">{labels.roles.assistant}</option>
        </Select>
      </Field>
      <Button type="submit" disabled={pending}>
        <UserPlus className="size-4" aria-hidden />
        {labels.add}
      </Button>
    </form>
  );
}
