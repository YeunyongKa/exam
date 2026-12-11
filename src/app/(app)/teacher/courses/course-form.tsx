"use client";

import { Save } from "lucide-react";
import { createCourse, updateCourse } from "@/lib/actions/courses";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Checkbox, FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";

export type CourseValues = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  academicYear: number;
  semester: number;
  isActive: boolean;
};

export function CourseForm({
  course,
  defaultYear,
  labels,
  errors,
}: {
  course?: CourseValues;
  defaultYear: number;
  labels: Dictionary["courses"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(course ? updateCourse : createCourse);
  const err = (k: string) => fieldError(state, errors, k);

  return (
    <form onSubmit={onSubmit} className="grid gap-4 md:grid-cols-4" noValidate>
      {course ? <input type="hidden" name="courseId" value={course.id} /> : null}
      <div className="md:col-span-4 empty:hidden">
        <FormAlerts state={state} errors={errors} success={labels.saved} />
      </div>
      <Field label={labels.code} htmlFor="code" error={err("code")}>
        <Input id="code" name="code" defaultValue={course?.code} required maxLength={32} invalid={!!err("code")} />
      </Field>
      <div className="md:col-span-3">
        <Field label={labels.name} htmlFor="name" error={err("name")}>
          <Input id="name" name="name" defaultValue={course?.name} required maxLength={200} invalid={!!err("name")} />
        </Field>
      </div>
      <Field label={labels.academicYear} htmlFor="academicYear" error={err("academicYear")} hint={labels.academicYearHint}>
        <Input
          id="academicYear"
          name="academicYear"
          type="number"
          min={2000}
          max={3000}
          defaultValue={course?.academicYear ?? defaultYear}
          invalid={!!err("academicYear")}
        />
      </Field>
      <Field label={labels.semester} htmlFor="semester" error={err("semester")}>
        <Select id="semester" name="semester" defaultValue={String(course?.semester ?? 1)}>
          <option value="1">1</option>
          <option value="2">2</option>
          <option value="3">3 ({labels.semesterSummer})</option>
        </Select>
      </Field>
      <div className="md:col-span-4">
        <Field label={labels.description} htmlFor="description" error={err("description")}>
          <Textarea id="description" name="description" rows={3} maxLength={5000} defaultValue={course?.description ?? ""} />
        </Field>
      </div>
      {course ? (
        <div className="md:col-span-4">
          <Checkbox name="isActive" label={labels.active} hint={labels.activeHint} defaultChecked={course.isActive} />
        </div>
      ) : null}
      <div className="md:col-span-4">
        <Button type="submit" disabled={pending}>
          <Save className="size-4" aria-hidden />
          {course ? labels.save : labels.create}
        </Button>
      </div>
    </form>
  );
}
