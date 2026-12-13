"use client";

import { useEffect, useRef } from "react";
import { Clock } from "lucide-react";
import { extendSessionTime } from "@/lib/actions/proctoring";
import { t, type Dictionary, type Locale } from "@/lib/i18n/dictionaries";
import { formatDateTime } from "@/lib/format";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";

const PRESETS = [5, 10, 15, 30];

/**
 * Extra minutes for one student. While the session runs the minutes are added
 * to the time left; once time is up (or the student handed in) the session
 * reopens and the minutes count from now.
 */
export function ExtendTimeForm({
  examId,
  sessionId,
  situation,
  locale,
  L,
  errors,
}: {
  examId: string;
  sessionId: string;
  situation: "running" | "time_up" | "submitted" | "waiting";
  locale: Locale;
  L: Dictionary["monitor"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(extendSessionTime);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) formRef.current?.reset();
  }, [state.ok, state.nonce]);

  const reopen = situation !== "running";
  const note =
    situation === "running"
      ? L.extendRunning
      : situation === "time_up"
        ? L.extendReopenTimeUp
        : situation === "submitted"
          ? L.extendReopenSubmitted
          : null;
  const minutesError = fieldError(state, errors, "minutes");

  return (
    <form ref={formRef} onSubmit={onSubmit} className="space-y-3" data-testid="extend-time-form">
      <input type="hidden" name="examId" value={examId} />
      <input type="hidden" name="sessionId" value={sessionId} />
      {note ? <p className={`text-sm ${reopen ? "text-amber-800" : "text-slate-600"}`}>{note}</p> : null}
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-32">
          <Field label={L.extendMinutes} htmlFor="extend-minutes" error={minutesError}>
            <Input
              id="extend-minutes"
              name="minutes"
              type="number"
              inputMode="numeric"
              min={1}
              max={600}
              step={1}
              required
              defaultValue={10}
              invalid={!!minutesError}
            />
          </Field>
        </div>
        <div className="flex gap-1 pb-0.5">
          {PRESETS.map((m) => (
            <button
              key={m}
              type="button"
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
              onClick={() => {
                const input = formRef.current?.elements.namedItem("minutes");
                if (input instanceof HTMLInputElement) input.value = String(m);
              }}
            >
              +{m}
            </button>
          ))}
        </div>
        <div className="min-w-56 flex-1">
          <Field label={L.extendReason} htmlFor="extend-reason" error={fieldError(state, errors, "reason")}>
            <Input id="extend-reason" name="reason" maxLength={500} placeholder={L.extendReasonPlaceholder} />
          </Field>
        </div>
        <Button type="submit" variant={reopen ? "danger" : "primary"} disabled={pending} data-testid="extend-submit">
          <Clock className="size-4" aria-hidden />
          {situation === "time_up" || situation === "submitted" ? L.reopenSubmit : L.extendSubmit}
        </Button>
      </div>
      {state.ok && state.info ? (
        <Alert tone="success">
          <span data-testid="extend-result">
            {t(Number(state.info.reopened) ? L.extendReopened : L.extendDone, {
              minutes: Number(state.info.minutes ?? 0),
              time: formatDateTime(
                String((Number(state.info.reopened) ? state.info.waitsUntil : state.info.closesAt) ?? ""),
                locale,
              ),
            })}
          </span>
        </Alert>
      ) : (
        <FormAlerts state={state} errors={errors} />
      )}
    </form>
  );
}
