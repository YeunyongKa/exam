"use client";

import { useActionState } from "react";
import { KeyRound, Save } from "lucide-react";
import {
  changePassword,
  updateProfile,
  type AccountFormState,
} from "@/lib/actions/account";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";

type Errors = Record<string, string>;

function useFieldError(state: AccountFormState, errors: Errors) {
  return (k: string) => (state.fields?.[k] ? (errors[state.fields[k]] ?? errors.server) : undefined);
}

export function ProfileForm({
  fullName,
  locale,
  labels,
  errors,
}: {
  fullName: string;
  locale: "th" | "en";
  labels: { name: string; language: string; save: string; saved: string };
  errors: Errors;
}) {
  const [state, action, pending] = useActionState<AccountFormState, FormData>(updateProfile, {});
  const err = useFieldError(state, errors);
  return (
    <form action={action} className="space-y-4" noValidate>
      {state.error ? <Alert>{errors[state.error] ?? errors.server}</Alert> : null}
      {state.ok ? <Alert tone="success">{labels.saved}</Alert> : null}
      <Field label={labels.name} htmlFor="fullName" error={err("fullName")}>
        <Input id="fullName" name="fullName" defaultValue={fullName} invalid={!!err("fullName")} />
      </Field>
      <Field label={labels.language} htmlFor="preferredLocale">
        <Select id="preferredLocale" name="preferredLocale" defaultValue={locale}>
          <option value="th">ภาษาไทย</option>
          <option value="en">English</option>
        </Select>
      </Field>
      <Button type="submit" disabled={pending}>
        <Save className="size-4" aria-hidden />
        {labels.save}
      </Button>
    </form>
  );
}

export function PasswordForm({
  labels,
  errors,
}: {
  labels: Dictionary["account"];
  errors: Errors;
}) {
  const [state, action, pending] = useActionState<AccountFormState, FormData>(changePassword, {});
  const err = useFieldError(state, errors);
  return (
    <form key={state.nonce ?? 0} action={action} className="space-y-4" noValidate>
      {state.error ? <Alert>{errors[state.error] ?? errors.server}</Alert> : null}
      {state.ok ? <Alert tone="success">{labels.passwordChanged}</Alert> : null}
      <Field label={labels.currentPassword} htmlFor="currentPassword" error={err("currentPassword")}>
        <Input
          id="currentPassword"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          invalid={!!err("currentPassword")}
        />
      </Field>
      <Field
        label={labels.newPassword}
        htmlFor="newPassword"
        error={err("newPassword")}
        hint={labels.passwordHint}
      >
        <Input
          id="newPassword"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          invalid={!!err("newPassword")}
        />
      </Field>
      <Field label={labels.confirmPassword} htmlFor="confirmPassword" error={err("confirmPassword")}>
        <Input
          id="confirmPassword"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          invalid={!!err("confirmPassword")}
        />
      </Field>
      <Button type="submit" disabled={pending}>
        <KeyRound className="size-4" aria-hidden />
        {labels.changePassword}
      </Button>
    </form>
  );
}
