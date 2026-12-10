"use client";

import { useActionState, useState } from "react";
import { Save } from "lucide-react";
import { updateUser, type UserFormState } from "@/lib/actions/users";
import type { AppRole } from "@/lib/auth/roles";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import type { UserFormLabels } from "./labels";

export function EditUserForm({
  user,
  isSelf,
  labels,
  errors,
}: {
  user: {
    id: string;
    role: AppRole;
    fullName: string;
    studentId: string;
    staffId: string;
    isActive: boolean;
  };
  isSelf: boolean;
  labels: UserFormLabels;
  errors: Record<string, string>;
}) {
  const [state, action, pending] = useActionState<UserFormState, FormData>(updateUser, {});
  const [role, setRole] = useState<AppRole>(user.role);
  const err = (k: string) => (state.fields?.[k] ? (errors[state.fields[k]] ?? errors.server) : undefined);
  const id = (k: string) => `${k}-${user.id}`;

  return (
    <form action={action} className="grid gap-4 md:grid-cols-3" noValidate>
      <input type="hidden" name="userId" value={user.id} />
      <div className="md:col-span-3 empty:hidden">
        {state.error ? <Alert>{errors[state.error] ?? errors.server}</Alert> : null}
        {state.ok ? <Alert tone="success">{labels.updated}</Alert> : null}
      </div>
      <Field label={labels.role} htmlFor={id("role")}>
        <Select
          id={id("role")}
          name="role"
          value={role}
          disabled={isSelf}
          onChange={(e) => setRole(e.target.value as AppRole)}
        >
          <option value="student">{labels.roles.student}</option>
          <option value="teacher">{labels.roles.teacher}</option>
          <option value="admin">{labels.roles.admin}</option>
        </Select>
        {/* disabled selects are not submitted */}
        {isSelf ? <input type="hidden" name="role" value={role} /> : null}
      </Field>
      <Field label={labels.name} htmlFor={id("fullName")} error={err("fullName")}>
        <Input id={id("fullName")} name="fullName" defaultValue={user.fullName} invalid={!!err("fullName")} />
      </Field>
      {role === "student" ? (
        <Field label={labels.studentId} htmlFor={id("studentId")} error={err("studentId")}>
          <Input
            id={id("studentId")}
            name="studentId"
            defaultValue={user.studentId}
            invalid={!!err("studentId")}
          />
        </Field>
      ) : (
        <Field label={labels.staffId} htmlFor={id("staffId")} error={err("staffId")}>
          <Input id={id("staffId")} name="staffId" defaultValue={user.staffId} invalid={!!err("staffId")} />
        </Field>
      )}
      <Field label={labels.newPassword} htmlFor={id("newPassword")} error={err("newPassword")} hint={labels.hint}>
        <Input
          id={id("newPassword")}
          name="newPassword"
          type="password"
          autoComplete="new-password"
          invalid={!!err("newPassword")}
        />
      </Field>
      <div className="flex items-center gap-2 pt-6">
        <input
          id={id("isActive")}
          name="isActive"
          type="checkbox"
          defaultChecked={user.isActive}
          disabled={isSelf}
          className="size-4 rounded border-slate-300"
        />
        {isSelf ? <input type="hidden" name="isActive" value="on" /> : null}
        <label htmlFor={id("isActive")} className="text-sm text-slate-700">
          {labels.active}
        </label>
      </div>
      <div className="flex items-end">
        <Button type="submit" disabled={pending}>
          <Save className="size-4" aria-hidden />
          {labels.save}
        </Button>
      </div>
    </form>
  );
}
