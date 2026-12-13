"use client";

import { startTransition, useActionState } from "react";
import { Dices, FolderInput, Save, Tags } from "lucide-react";
import { addBankGroupToExam, saveQuestionOrder, setBankDifficulty, updateGroupCount } from "@/lib/actions/randomize";
import { moveBankItems } from "@/lib/actions/bank";
import type { FormState } from "@/lib/actions/helpers";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { DIFFICULTIES, QUESTION_ORDERS, type QuestionOrder } from "@/lib/exam/randomize";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Alert } from "@/components/ui/alert";
import { FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";

type Labels = Dictionary["randomize"];

/** Mode A: how each student's questions are ordered. */
export function QuestionOrderForm({
  examId,
  value,
  locked,
  labels,
  errors,
}: {
  examId: string;
  value: QuestionOrder;
  locked: boolean;
  labels: Labels;
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(saveQuestionOrder);
  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      <input type="hidden" name="examId" value={examId} />
      <FormAlerts state={state} errors={errors} success={labels.saved} />
      <fieldset disabled={locked} className="space-y-2">
        <legend className="mb-1 text-sm font-medium text-slate-700">{labels.order}</legend>
        {QUESTION_ORDERS.map((o) => (
          <label key={o} className="flex items-start gap-2 text-sm text-slate-800">
            <input type="radio" name="questionOrder" value={o} defaultChecked={value === o} className="mt-0.5 size-4" />
            {labels.orders[o]}
          </label>
        ))}
        <p className="text-xs text-slate-500">{labels.orderHint}</p>
        <Button type="submit" variant="secondary" disabled={pending} className="!py-1.5" data-testid="save-question-order">
          <Save className="size-4" aria-hidden />
          {labels.saveOrder}
        </Button>
      </fieldset>
    </form>
  );
}

/** Mode B: how many questions of one group each student gets. */
export function GroupCountForm({
  examId,
  groupId,
  count,
  locked,
  labels,
  errors,
}: {
  examId: string;
  groupId: string;
  count: number;
  locked: boolean;
  labels: Labels;
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(updateGroupCount);
  const err = fieldError(state, errors, "count");
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-2" noValidate>
      <input type="hidden" name="examId" value={examId} />
      <input type="hidden" name="groupId" value={groupId} />
      <label className="text-sm text-slate-700" htmlFor={`count-${groupId}`}>
        {labels.drawCount}
      </label>
      <Input
        id={`count-${groupId}`}
        name="count"
        type="number"
        min={1}
        max={200}
        defaultValue={count}
        disabled={locked}
        className="!w-20"
        invalid={!!err}
      />
      <Button type="submit" variant="ghost" disabled={locked || pending} className="!px-2.5 !py-1 !text-xs">
        <Save className="size-4" aria-hidden />
        {labels.saveCount}
      </Button>
      {err || state.error ? (
        <span role="alert" className="text-xs font-medium text-red-700">
          {err ?? errors[state.error!] ?? errors.server}
        </span>
      ) : null}
    </form>
  );
}

/** Mode B: copy every matching bank question into the examination as one random group. */
export function AddGroupForm({
  examId,
  categories,
  types,
  disabled,
  labels,
  bankLabels,
  errors,
}: {
  examId: string;
  categories: { id: string; name: string; available: number }[];
  types: { value: string; label: string }[];
  disabled: boolean;
  labels: Labels;
  bankLabels: Dictionary["bank"];
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(addBankGroupToExam);
  const err = (k: string) => fieldError(state, errors, k);
  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      <input type="hidden" name="examId" value={examId} />
      {state.ok ? <Alert tone="success">{labels.groupAdded}</Alert> : null}
      {state.error === "bank_pool_too_small" ? (
        <Alert>{t(labels.poolTooSmall, { n: Number(state.info?.available ?? 0) })}</Alert>
      ) : (
        <FormAlerts state={state} errors={errors} />
      )}
      <fieldset disabled={disabled} className="space-y-3">
        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">{bankLabels.drawFrom}</p>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-slate-200 p-2">
            {categories.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" name="categoryId" value={c.id} className="size-4 rounded border-slate-300" />
                <span className="flex-1">{c.name}</span>
                <span className="text-xs text-slate-500">{t(bankLabels.available, { n: c.available })}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label={labels.difficulty} htmlFor="group-level">
            <Select id="group-level" name="difficulty" defaultValue="easy">
              <option value="">{labels.anyLevel}</option>
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {labels.levels[d]}
                </option>
              ))}
              <option value="none">{labels.noLevel}</option>
            </Select>
          </Field>
          <Field label={labels.groupCount} htmlFor="group-count" error={err("count")}>
            <Input id="group-count" name="count" type="number" min={1} max={200} defaultValue={4} invalid={!!err("count")} />
          </Field>
          <Field label={labels.groupLabel} htmlFor="group-label">
            <Input id="group-label" name="label" maxLength={300} placeholder={labels.groupLabelPlaceholder} />
          </Field>
          <Field label={bankLabels.drawType} htmlFor="group-type">
            <Select id="group-type" name="type" defaultValue="">
              <option value="">{bankLabels.filterType}</option>
              {types.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={bankLabels.drawTag} htmlFor="group-tag">
            <Input id="group-tag" name="tag" maxLength={50} />
          </Field>
        </div>
        <Button type="submit" disabled={pending} data-testid="bank-add-group">
          <Dices className="size-4" aria-hidden />
          {labels.addGroupButton}
        </Button>
      </fieldset>
    </form>
  );
}

type MoveLabels = { moveTo: string; moveButton: string; moved: string };

/** Either button of the bank toolbar: set the level, or move to a category. */
async function bankBulk(prev: FormState, formData: FormData): Promise<FormState> {
  const op = formData.get("op");
  const r = op === "move" ? await moveBankItems(prev, formData) : await setBankDifficulty(prev, formData);
  return { ...r, info: { ...r.info, op: String(op ?? "level") } };
}

/**
 * Bank list: set the difficulty of the ticked questions, or move them to
 * another category. The checkboxes in the list belong to this form through
 * their `form` attribute.
 */
export function BankLevelForm({
  formId,
  labels,
  errors,
  categories = [],
  moveLabels,
}: {
  formId: string;
  labels: Labels;
  errors: Messages;
  categories?: { id: string; name: string }[];
  moveLabels?: MoveLabels;
}) {
  const [state, dispatch, pending] = useActionState<FormState, FormData>(bankBulk, {});
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const fd = new FormData(e.currentTarget, submitter);
    startTransition(() => dispatch(fd));
  };
  const moved = state.info?.op === "move";
  return (
    <form id={formId} onSubmit={onSubmit} className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3" noValidate>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          className="size-4 rounded border-slate-300"
          aria-label={labels.selectAll}
          onChange={(e) => {
            const form = e.currentTarget.form;
            if (!form) return;
            for (const el of Array.from(form.elements)) {
              if (el instanceof HTMLInputElement && el.name === "itemId") el.checked = e.currentTarget.checked;
            }
          }}
        />
        {labels.selectAll}
      </label>
      <span className="text-sm text-slate-500">·</span>
      <label htmlFor={`${formId}-level`} className="text-sm text-slate-700">
        {labels.setLevel}
      </label>
      <Select id={`${formId}-level`} name="difficulty" defaultValue="easy" className="!w-auto">
        {DIFFICULTIES.map((d) => (
          <option key={d} value={d}>
            {labels.levels[d]}
          </option>
        ))}
        <option value="">{labels.noLevel}</option>
      </Select>
      <Button type="submit" name="op" value="level" variant="secondary" disabled={pending} className="!py-1.5" data-testid="bank-set-level">
        <Tags className="size-4" aria-hidden />
        {labels.setLevelButton}
      </Button>
      {moveLabels && categories.length > 1 ? (
        <>
          <span className="text-sm text-slate-500">·</span>
          <span className="flex items-center gap-2">
          <label htmlFor={`${formId}-category`} className="text-sm text-slate-700">
            {moveLabels.moveTo}
          </label>
          <Select id={`${formId}-category`} name="categoryId" defaultValue="" className="!w-auto max-w-64">
            <option value="" disabled>
              —
            </option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Button type="submit" name="op" value="move" variant="secondary" disabled={pending} className="!py-1.5" data-testid="bank-move">
            <FolderInput className="size-4" aria-hidden />
            {moveLabels.moveButton}
          </Button>
          </span>
        </>
      ) : null}
      {state.ok ? (
        <span role="status" className="text-sm font-medium text-emerald-700">
          {t(moved && moveLabels ? moveLabels.moved : labels.levelUpdated, { n: Number(state.info?.updated ?? 0) })}
        </span>
      ) : null}
      {state.error ? (
        <span role="alert" className="text-sm font-medium text-red-700">
          {errors[state.error] ?? errors.server}
        </span>
      ) : null}
    </form>
  );
}
