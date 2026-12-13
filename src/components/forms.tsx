"use client";

import { startTransition, useActionState, useState, type FormEvent, type ReactNode } from "react";
import type { FormState } from "@/lib/actions/helpers";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export type Messages = Record<string, string>;
type Action = (prev: FormState, formData: FormData) => Promise<FormState>;

/**
 * useActionState wired through onSubmit instead of the form `action` prop.
 * React resets uncontrolled fields after a form action completes, which
 * would wipe a long question or test case when validation fails; submitting
 * this way keeps what the teacher typed.
 */
export function useFormAction(action: Action) {
  const [state, dispatch, pending] = useActionState<FormState, FormData>(action, {});
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    startTransition(() => dispatch(formData));
  };
  return { state, onSubmit, pending };
}

/** Field error text for a key, from a FormState. */
export function fieldError(state: FormState, errors: Messages, key: string): string | undefined {
  const code = state.fields?.[key];
  return code ? (errors[code] ?? errors.server) : undefined;
}

export function FormAlerts({
  state,
  errors,
  success,
  details,
}: {
  state: FormState;
  errors: Messages;
  success?: string;
  /** Messages for state.details (e.g. why an exam cannot be published). */
  details?: Messages;
}) {
  if (state.error) {
    return (
      <Alert>
        {errors[state.error] ?? errors.server}
        {state.details?.length ? (
          <ul className="mt-1 list-disc pl-5">
            {state.details.map((d) => (
              <li key={d}>{details?.[d] ?? d}</li>
            ))}
          </ul>
        ) : null}
      </Alert>
    );
  }
  if (state.fields && Object.keys(state.fields).length > 0) {
    return <Alert>{errors.check_form ?? errors.invalid_value}</Alert>;
  }
  if (state.ok && success) return <Alert tone="success">{success}</Alert>;
  return null;
}

/**
 * A small form with hidden fields and one submit button (delete, publish,
 * move...). With `confirm`, the first click asks "Sure?" and the second one
 * submits, so destructive actions are never one accidental click.
 */
export function ActionButton({
  action,
  fields,
  label,
  icon,
  variant = "secondary",
  confirm,
  errors,
  details,
  className = "",
  size = "md",
  title,
}: {
  action: Action;
  fields: Record<string, string>;
  label: ReactNode;
  icon?: ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  confirm?: { prompt: string; yes: string; cancel: string };
  errors: Messages;
  details?: Messages;
  className?: string;
  size?: "sm" | "md";
  title?: string;
}) {
  const [state, dispatch, pending] = useActionState<FormState, FormData>(action, {});
  const [asking, setAsking] = useState(false);
  const pad = size === "sm" ? "!px-2.5 !py-1 !text-xs" : "";

  const submit = () => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    setAsking(false);
    startTransition(() => dispatch(fd));
  };

  return (
    <div className={`inline-flex flex-col items-start gap-1 ${className}`}>
      {asking && confirm ? (
        <span className="inline-flex items-center gap-1">
          <span className="text-xs font-semibold text-red-700">{confirm.prompt}</span>
          <Button variant="danger" className={pad || "!px-2.5 !py-1 !text-xs"} onClick={submit} disabled={pending}>
            {confirm.yes}
          </Button>
          <Button variant="ghost" className="!px-2.5 !py-1 !text-xs" onClick={() => setAsking(false)}>
            {confirm.cancel}
          </Button>
        </span>
      ) : (
        <Button
          variant={variant}
          className={pad}
          disabled={pending}
          title={title}
          aria-label={title}
          onClick={() => (confirm ? setAsking(true) : submit())}
        >
          {icon}
          {label}
        </Button>
      )}
      {state.error ? (
        <span role="alert" className="max-w-md rounded bg-red-50 px-2 py-1 text-xs font-medium text-red-800 ring-1 ring-inset ring-red-300">
          {errors[state.error] ?? errors.server}
          {state.details?.length ? ` ${state.details.map((d) => details?.[d] ?? d).join(", ")}` : ""}
        </span>
      ) : null}
    </div>
  );
}

export function Checkbox({
  name,
  label,
  defaultChecked,
  hint,
  id,
}: {
  name: string;
  label: string;
  defaultChecked?: boolean;
  hint?: string;
  id?: string;
}) {
  const inputId = id ?? `cb-${name}`;
  return (
    <div className="flex items-start gap-2">
      <input
        id={inputId}
        name={name}
        type="checkbox"
        defaultChecked={defaultChecked}
        className="mt-0.5 size-4 rounded border-slate-300"
      />
      <label htmlFor={inputId} className="text-sm text-slate-700">
        {label}
        {hint ? <span className="block text-xs text-slate-500">{hint}</span> : null}
      </label>
    </div>
  );
}
