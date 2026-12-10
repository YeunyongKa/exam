"use client";

import { useActionState, useState } from "react";
import { UserPlus } from "lucide-react";
import { createUser, type UserFormState } from "@/lib/actions/users";
import type { AppRole } from "@/lib/auth/roles";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import type { UserFormLabels } from "./labels";

export function CreateUserForm({
  labels,
  errors,
}: {
  labels: UserFormLabels;
  errors: Record<string, string>;
}) {
  const [state, action, pending] = useActionState<UserFormState, FormData>(createUser, {});
  const [role, setRole] = useState<AppRole>("student");
  const err = (k: string) => (state.fields?.[k] ? (errors[state.fields[k]] ?? errors.server) : undefined);

  return (
    // key resets the inputs after each successful create
    <form key={state.nonce ?? 0} action={action} className="grid gap-4 md:grid-cols-3" noValidate>
      <div className="md:col-span-3 empty:hidden">
        {state.error ? <Alert>{errors[state.error] ?? errors.server}</Alert> : null}
        {state.ok ? <Alert tone="success">{labels.created}</Alert> : null}
      </div>
      <Field label={labels.role} htmlFor="new-role">
        <Select
          id="new-role"
          name="role"
          value={role}
          onChange={(e) => setRole(e.target.value as AppRole)}
        >
          <option value="student">{labels.roles.student}</option>
          <option value="teacher">{labels.roles.teacher}</option>
          <option value="admin">{labels.roles.admin}</option>
        </Select>
      </Field>
      <Field label={labels.name} htmlFor="new-fullName" error={err("fullName")}>
        <Input id="new-fullName" name="fullName" required invalid={!!err("fullName")} />
      </Field>
      {role === "student" ? (
        <Field label={labels.studentId} htmlFor="new-studentId" error={err("studentId")}>
          <Input
            id="new-studentId"
            name="studentId"
            required
            autoCapitalize="characters"
            invalid={!!err("studentId")}
          />
        </Field>
      ) : (
        <Field label={labels.staffId} htmlFor="new-staffId" error={err("staffId")}>
          <Input id="new-staffId" name="staffId" invalid={!!err("staffId")} />
        </Field>
      )}
      <Field
        label={labels.email}
        htmlFor="new-email"
        error={err("email")}
        hint={role === "student" ? labels.emailOptionalForStudent : undefined}
      >
        <Input id="new-email" name="email" type="email" autoComplete="off" invalid={!!err("email")} />
      </Field>
      <Field label={labels.password} htmlFor="new-password" error={err("password")} hint={labels.hint}>
        <Input
          id="new-password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          invalid={!!err("password")}
        />
      </Field>
      <div className="flex items-end">
        <Button type="submit" disabled={pending}>
          <UserPlus className="size-4" aria-hidden />
          {labels.create}
        </Button>
      </div>
    </form>
  );
}
