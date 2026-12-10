"use client";

import { useActionState } from "react";
import { LogIn } from "lucide-react";
import { signIn, type LoginState } from "@/lib/actions/auth";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";

export function LoginForm({
  next,
  notice,
  labels,
  errors,
}: {
  next?: string;
  notice?: string;
  labels: Record<"identifier" | "identifierPlaceholder" | "password" | "submit" | "submitting", string>;
  errors: Record<string, string>;
}) {
  const [state, action, pending] = useActionState<LoginState, FormData>(signIn, {});
  const error = state.error ? (errors[state.error] ?? errors.server) : undefined;

  return (
    <form action={action} className="space-y-4" noValidate>
      {error ? <Alert>{error}</Alert> : notice ? <Alert>{notice}</Alert> : null}
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label={labels.identifier} htmlFor="identifier">
        <Input
          id="identifier"
          name="identifier"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          placeholder={labels.identifierPlaceholder}
          defaultValue={state.identifier}
          invalid={Boolean(error)}
        />
      </Field>
      <Field label={labels.password} htmlFor="password">
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          invalid={Boolean(error)}
        />
      </Field>
      <Button type="submit" className="w-full" disabled={pending}>
        <LogIn className="size-4" aria-hidden />
        {pending ? labels.submitting : labels.submit}
      </Button>
    </form>
  );
}
