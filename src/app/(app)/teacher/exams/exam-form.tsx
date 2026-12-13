"use client";

import { Save } from "lucide-react";
import { createExam, updateExam } from "@/lib/actions/exams";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Checkbox, FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";

export type ExamValues = {
  id: string;
  title: string;
  description: string | null;
  instructions: string | null;
  /** datetime-local values in the app time zone */
  startAt: string;
  endAt: string;
  durationMinutes: number | null;
  languages: string[];
  showScoresToStudents: boolean;
  showFeedbackToStudents: boolean;
  requireFullscreen: boolean;
  maxTabSwitchWarnings: number;
  maxFullscreenExits: number;
  allowCopyPaste: boolean;
  allowRightClick: boolean;
  allowLeavePage: boolean;
  showWarnings: boolean;
  requireSeb: boolean;
};

export function ExamForm({
  exam,
  courseId,
  defaults,
  languages,
  locked,
  timeZone,
  labels,
  errors,
}: {
  exam?: ExamValues;
  courseId?: string;
  defaults: { startAt: string; endAt: string };
  languages: { key: string; name: string }[];
  locked?: boolean;
  timeZone: string;
  labels: Dictionary["exams"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(exam ? updateExam : createExam);
  const err = (k: string) => fieldError(state, errors, k);
  // Only programming questions need languages; other subjects choose none.
  const chosen = new Set(exam?.languages ?? []);

  return (
    <form onSubmit={onSubmit} className="space-y-6" noValidate>
      {exam ? <input type="hidden" name="examId" value={exam.id} /> : null}
      {courseId ? <input type="hidden" name="courseId" value={courseId} /> : null}
      <FormAlerts state={state} errors={errors} success={labels.saved} />

      <fieldset className="grid gap-4 md:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-slate-900">{labels.sectionGeneral}</legend>
        <div className="md:col-span-2">
          <Field label={labels.examTitle} htmlFor="title" error={err("title")}>
            <Input id="title" name="title" defaultValue={exam?.title} maxLength={200} required invalid={!!err("title")} />
          </Field>
        </div>
        <div className="md:col-span-2">
          <Field label={labels.description} htmlFor="description" error={err("description")}>
            <Textarea id="description" name="description" rows={2} defaultValue={exam?.description ?? ""} />
          </Field>
        </div>
        <div className="md:col-span-2">
          <Field
            label={labels.instructions}
            htmlFor="instructions"
            error={err("instructions")}
            hint={labels.instructionsHint}
          >
            <Textarea id="instructions" name="instructions" rows={4} defaultValue={exam?.instructions ?? ""} />
          </Field>
        </div>
        <div className="md:col-span-2">
          <p className="text-sm font-medium text-slate-700">{labels.languages}</p>
          <p className="mb-1 text-xs text-slate-500">{labels.languagesHint}</p>
          <div className="flex flex-wrap gap-4">
            {languages.map((l) => (
              <label key={l.key} className="inline-flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="languages"
                  value={l.key}
                  defaultChecked={chosen.has(l.key)}
                  disabled={locked}
                  className="size-4 rounded border-slate-300"
                />
                {l.name}
              </label>
            ))}
          </div>
          {/* disabled checkboxes are not submitted; keep the current set */}
          {locked ? [...chosen].map((k) => <input key={k} type="hidden" name="languages" value={k} />) : null}
        </div>
      </fieldset>

      <fieldset className="grid gap-4 md:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold text-slate-900">
          {labels.sectionTime}{" "}
          <span className="font-normal text-slate-500">· {t(labels.timeZoneHint, { tz: timeZone })}</span>
        </legend>
        <Field label={labels.startAt} htmlFor="startAt" error={err("startAt")}>
          <Input
            id="startAt"
            name="startAt"
            type="datetime-local"
            defaultValue={exam?.startAt ?? defaults.startAt}
            required
            invalid={!!err("startAt")}
          />
        </Field>
        <Field label={labels.endAt} htmlFor="endAt" error={err("endAt")}>
          <Input
            id="endAt"
            name="endAt"
            type="datetime-local"
            defaultValue={exam?.endAt ?? defaults.endAt}
            required
            invalid={!!err("endAt")}
          />
        </Field>
        <Field label={labels.duration} htmlFor="durationMinutes" error={err("durationMinutes")} hint={labels.durationHint}>
          <Input
            id="durationMinutes"
            name="durationMinutes"
            type="number"
            min={1}
            max={1440}
            defaultValue={exam?.durationMinutes ?? ""}
            invalid={!!err("durationMinutes")}
          />
        </Field>
      </fieldset>

      <fieldset className="grid gap-3 md:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-slate-900">{labels.sectionResults}</legend>
        <Checkbox name="showScoresToStudents" label={labels.showScores} defaultChecked={exam?.showScoresToStudents ?? false} />
        <Checkbox
          name="showFeedbackToStudents"
          label={labels.showFeedback}
          defaultChecked={exam?.showFeedbackToStudents ?? false}
        />
      </fieldset>

      <fieldset className="grid gap-3 md:grid-cols-2">
        <legend className="mb-1 text-sm font-semibold text-slate-900">{labels.sectionMonitoring}</legend>
        <p className="text-xs text-slate-500 md:col-span-2">{labels.monitoringHint}</p>
        <Checkbox name="requireFullscreen" label={labels.requireFullscreen} defaultChecked={exam?.requireFullscreen ?? true} />
        <Checkbox name="showWarnings" label={labels.showWarnings} defaultChecked={exam?.showWarnings ?? true} />
        <Checkbox name="allowCopyPaste" label={labels.allowCopyPaste} defaultChecked={exam?.allowCopyPaste ?? false} />
        <Checkbox name="allowRightClick" label={labels.allowRightClick} defaultChecked={exam?.allowRightClick ?? false} />
        <Checkbox name="allowLeavePage" label={labels.allowLeavePage} defaultChecked={exam?.allowLeavePage ?? false} />
        <Checkbox name="requireSeb" label={labels.requireSeb} defaultChecked={exam?.requireSeb ?? false} />
        <Field label={labels.maxTabSwitch} htmlFor="maxTabSwitchWarnings" error={err("maxTabSwitchWarnings")}>
          <Input
            id="maxTabSwitchWarnings"
            name="maxTabSwitchWarnings"
            type="number"
            min={0}
            max={100}
            defaultValue={exam?.maxTabSwitchWarnings ?? 3}
          />
        </Field>
        <Field label={labels.maxFullscreenExits} htmlFor="maxFullscreenExits" error={err("maxFullscreenExits")}>
          <Input
            id="maxFullscreenExits"
            name="maxFullscreenExits"
            type="number"
            min={0}
            max={100}
            defaultValue={exam?.maxFullscreenExits ?? 3}
          />
        </Field>
      </fieldset>

      <Button type="submit" disabled={pending}>
        <Save className="size-4" aria-hidden />
        {exam ? labels.save : labels.create}
      </Button>
    </form>
  );
}
