"use client";

import { useState } from "react";
import { KeyRound, UserPlus } from "lucide-react";
import { assignTeacher, enrollStudentsById } from "@/lib/actions/courses";
import { resetStudentPassword } from "@/lib/actions/student-password";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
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
            <span className="mt-1 block font-medium text-red-700">
              {labels.unknown} <span className="font-mono">{unknown.join(", ")}</span>
            </span>
          ) : null}
        </Alert>
      ) : null}
      <Field label={labels.addById} htmlFor="studentIds" error={err} hint={labels.addByIdHint}>
        <Textarea id="studentIds" name="studentIds" rows={3} className="font-mono" invalid={!!err} />
      </Field>
      <div className="max-w-xs">
        <Field
          label={labels.sectionOptional}
          htmlFor="enroll-section"
          error={fieldError(state, errors, "section")}
          hint={labels.sectionOptionalHint}
        >
          <Input
            id="enroll-section"
            name="section"
            maxLength={16}
            autoComplete="off"
            invalid={!!fieldError(state, errors, "section")}
          />
        </Field>
      </div>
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

/**
 * Per-student "reset password" in the course's student list. Collapsed to a
 * small button; opens a short form. The new password is shown once.
 */
export function ResetPasswordForm({
  courseId,
  studentId,
  studentCode,
  hasEnglishName,
  labels,
  errors,
}: {
  courseId: string;
  /** Profile id. */
  studentId: string;
  /** Student ID shown to people, e.g. 68020602. */
  studentCode: string;
  hasEnglishName: boolean;
  labels: Dictionary["resetPassword"];
  errors: Messages;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"default" | "custom">(hasEnglishName ? "default" : "custom");
  const { state, onSubmit, pending } = useFormAction(resetStudentPassword);
  const prefix = `reset-${studentId}`;

  if (!open) {
    return (
      <Button variant="ghost" className="!px-2.5 !py-1 !text-xs" onClick={() => setOpen(true)}>
        <KeyRound className="size-4" aria-hidden />
        {labels.open}
      </Button>
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      className="w-72 space-y-3 rounded-md border border-slate-200 bg-white p-3 text-left shadow-sm"
      noValidate
    >
      <input type="hidden" name="courseId" value={courseId} />
      <input type="hidden" name="studentId" value={studentId} />
      <p className="text-sm font-medium">{t(labels.title, { id: studentCode })}</p>
      {state.ok ? (
        <Alert tone="success">
          {labels.done}{" "}
          <span className="font-mono font-semibold select-all">{String(state.info?.password ?? "")}</span>
        </Alert>
      ) : (
        <FormAlerts state={state} errors={errors} />
      )}
      <fieldset className="space-y-1 text-sm">
        <legend className="sr-only">{labels.title}</legend>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name="mode"
            value="default"
            checked={mode === "default"}
            disabled={!hasEnglishName}
            onChange={() => setMode("default")}
            className="mt-1"
          />
          <span>
            {labels.modeDefault}
            <span className="block text-xs text-slate-500">
              {hasEnglishName ? t(labels.modeDefaultHint, { id: studentCode }) : labels.noEnglishName}
            </span>
          </span>
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="mode"
            value="custom"
            checked={mode === "custom"}
            onChange={() => setMode("custom")}
          />
          {labels.modeCustom}
        </label>
      </fieldset>
      {fieldError(state, errors, "mode") ? (
        <p className="text-xs text-red-700">{fieldError(state, errors, "mode")}</p>
      ) : null}
      {mode === "custom" ? (
        <Field
          label={labels.password}
          htmlFor={`${prefix}-password`}
          error={fieldError(state, errors, "password")}
          hint={labels.passwordHint}
        >
          <Input
            id={`${prefix}-password`}
            name="password"
            type="text"
            autoComplete="off"
            invalid={!!fieldError(state, errors, "password")}
          />
        </Field>
      ) : null}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="mustChangePassword" defaultChecked className="mt-1" />
        <span>{labels.mustChange}</span>
      </label>
      <div className="flex gap-2">
        <Button type="submit" className="!px-2.5 !py-1 !text-xs" disabled={pending}>
          {pending ? labels.saving : labels.submit}
        </Button>
        <Button variant="ghost" className="!px-2.5 !py-1 !text-xs" onClick={() => setOpen(false)}>
          {labels.close}
        </Button>
      </div>
    </form>
  );
}
