"use client";

import { useState } from "react";
import Link from "next/link";
import { Dices, FolderPlus, Plus, Save } from "lucide-react";
import {
  copyBankItemsToExam,
  createCategory,
  drawBankItemsToExam,
  saveBankDetails,
  saveExamQuestionsToBank,
  updateCategory,
} from "@/lib/actions/bank";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";
import { Alert } from "@/components/ui/alert";
import { DifficultyBadge, DifficultySelect } from "@/components/difficulty";
import { DIFFICULTIES, type Difficulty } from "@/lib/exam/randomize";

export type CourseOption = { id: string; label: string };
export type CategoryOption = { id: string; name: string; count?: number };
type BankLabels = Dictionary["bank"];
type LevelLabels = Dictionary["randomize"];

/**
 * A new top category, a new sub-category inside `parent`, or the settings of
 * one (its own name, the category it sits in, sharing).
 */
export function CategoryForm({
  category,
  parent,
  parents = [],
  courses,
  labels,
  errors,
}: {
  category?: { id: string; leaf: string; parentId: string | null; courseId: string | null };
  /** Create a sub-category in this category. */
  parent?: { id: string; name: string };
  /** Where the edited category can go (itself and its sub-categories left out). */
  parents?: CategoryOption[];
  courses: CourseOption[];
  labels: BankLabels;
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(category ? updateCategory : createCategory);
  const err = (k: string) => fieldError(state, errors, k);
  const prefix = category ? "edit" : parent ? "sub" : "new";
  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate data-testid={`category-form-${prefix}`}>
      {category ? <input type="hidden" name="categoryId" value={category.id} /> : null}
      {parent ? <input type="hidden" name="parentId" value={parent.id} /> : null}
      <FormAlerts state={state} errors={errors} success={labels.categorySaved} />
      <Field
        label={parent ? labels.subfolderName : labels.categoryName}
        htmlFor={`${prefix}-name`}
        error={err("name")}
        hint={category ? labels.folderNameHint : parent ? labels.subfolderHint : labels.categoryNameHint}
      >
        <Input id={`${prefix}-name`} name="name" defaultValue={category?.leaf} maxLength={300} required invalid={!!err("name")} />
      </Field>
      {category ? (
        <Field label={labels.parentFolder} htmlFor={`${prefix}-parent`} error={err("parentId")}>
          <Select id={`${prefix}-parent`} name="parentId" defaultValue={category.parentId ?? ""}>
            <option value="">{labels.topLevel}</option>
            {parents.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {parent ? null : (
        <Field label={labels.shareWith} htmlFor={`${prefix}-course`} hint={category ? labels.shareTreeHint : undefined}>
          <Select id={`${prefix}-course`} name="courseId" defaultValue={category?.courseId ?? ""}>
            <option value="">{labels.notShared}</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Button type="submit" disabled={pending} className="!py-1.5">
        {category ? <Save className="size-4" aria-hidden /> : <FolderPlus className="size-4" aria-hidden />}
        {category ? labels.save : parent ? labels.createSubfolder : labels.createCategory}
      </Button>
    </form>
  );
}

/** Category and tags of one bank question. */
export function BankDetailsForm({
  itemId,
  categoryId,
  tags,
  difficulty,
  categories,
  labels,
  levelLabels,
  errors,
}: {
  itemId: string;
  categoryId: string;
  tags: string[];
  difficulty: Difficulty | null;
  categories: CategoryOption[];
  labels: BankLabels;
  levelLabels: LevelLabels;
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(saveBankDetails);
  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      <input type="hidden" name="bankItemId" value={itemId} />
      <FormAlerts state={state} errors={errors} success={labels.detailsSaved} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label={labels.category} htmlFor="categoryId">
          <Select id="categoryId" name="categoryId" defaultValue={categoryId}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={labels.tags} htmlFor="tags" hint={labels.tagsHint}>
          <Input id="tags" name="tags" defaultValue={tags.join(", ")} maxLength={1000} />
        </Field>
        <DifficultySelect id="bank-difficulty" value={difficulty} labels={levelLabels} />
      </div>
      <Button type="submit" disabled={pending} className="!py-1.5">
        <Save className="size-4" aria-hidden />
        {labels.save}
      </Button>
    </form>
  );
}

/** Category list + "or a new category named ...". */
function CategoryPicker({
  categories,
  labels,
  defaultNew = "",
  idPrefix,
}: {
  categories: CategoryOption[];
  labels: BankLabels;
  defaultNew?: string;
  idPrefix: string;
}) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Field label={labels.category} htmlFor={`${idPrefix}-category`}>
        <Select id={`${idPrefix}-category`} name="categoryId" defaultValue="">
          <option value="">{labels.chooseCategory}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={labels.orNewCategory} htmlFor={`${idPrefix}-new`}>
        <Input id={`${idPrefix}-new`} name="newCategory" defaultValue={defaultNew} maxLength={300} />
      </Field>
    </div>
  );
}

export type PickItem = {
  id: string;
  title: string;
  type: string;
  typeLabel: string;
  maxScore: number;
  tags: string[];
  inExam: boolean;
  difficulty?: Difficulty | null;
};

/** Tick bank questions and copy them into the examination. */
export function PickFromBankForm({
  examId,
  items,
  disabled,
  labels,
  pointsLabel,
  levelLabels,
  errors,
}: {
  examId: string;
  items: PickItem[];
  disabled: boolean;
  labels: BankLabels;
  pointsLabel: string;
  levelLabels: LevelLabels;
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(copyBankItemsToExam);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const free = items.filter((i) => !i.inExam);
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <form
      onSubmit={(e) => {
        onSubmit(e);
        setPicked(new Set());
      }}
      className="space-y-3"
    >
      <input type="hidden" name="examId" value={examId} />
      {state.ok ? <Alert tone="success">{t(labels.added, { n: Number(state.info?.added ?? 0) })}</Alert> : null}
      <FormAlerts state={state} errors={errors} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            className="size-4 rounded border-slate-300"
            checked={free.length > 0 && free.every((i) => picked.has(i.id))}
            onChange={(e) => setPicked(e.target.checked ? new Set(free.map((i) => i.id)) : new Set())}
            disabled={disabled || free.length === 0}
          />
          {labels.selectAll}
        </label>
        <Button type="submit" disabled={disabled || pending || picked.size === 0} data-testid="bank-add-selected">
          <Plus className="size-4" aria-hidden />
          {t(labels.addSelected, { n: picked.size })}
        </Button>
      </div>
      <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
        {items.map((i) => (
          <li key={i.id} className={`flex items-start gap-3 px-3 py-2 ${i.inExam ? "bg-slate-50" : ""}`}>
            <input
              type="checkbox"
              name="itemId"
              value={i.id}
              className="mt-1 size-4 rounded border-slate-300"
              checked={picked.has(i.id)}
              onChange={() => toggle(i.id)}
              disabled={disabled || i.inExam}
              aria-label={i.title}
            />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-slate-900">{i.title}</p>
              <p className="text-xs text-slate-500">
                {i.difficulty ? <DifficultyBadge level={i.difficulty} labels={levelLabels} className="mr-1.5" /> : null}
                <span className="text-violet-700">{i.typeLabel}</span> · {t(pointsLabel, { n: i.maxScore })}
                {i.tags.length ? ` · ${i.tags.map((x) => `#${x}`).join(" ")}` : ""}
                {i.inExam ? <span className="ml-2 font-medium text-emerald-700">{labels.alreadyInExam}</span> : null}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </form>
  );
}

/** Draw N questions at random from some categories. */
export function DrawFromBankForm({
  examId,
  categories,
  types,
  disabled,
  labels,
  levelLabels,
  errors,
}: {
  examId: string;
  categories: (CategoryOption & { available: number })[];
  types: { value: string; label: string }[];
  disabled: boolean;
  labels: BankLabels;
  levelLabels: LevelLabels;
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(drawBankItemsToExam);
  const err = (k: string) => fieldError(state, errors, k);
  const added = Number(state.info?.added ?? 0);
  const wanted = Number(state.info?.wanted ?? 0);
  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      <input type="hidden" name="examId" value={examId} />
      {state.ok ? (
        <Alert tone={added < wanted ? "warning" : "success"}>
          {added < wanted ? t(labels.drawnShort, { n: added, want: wanted }) : t(labels.drawn, { n: added })}
        </Alert>
      ) : null}
      <FormAlerts state={state} errors={errors} />
      <fieldset disabled={disabled} className="space-y-3">
        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">{labels.drawFrom}</p>
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-slate-200 p-2">
            {categories.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" name="categoryId" value={c.id} className="size-4 rounded border-slate-300" />
                <span className="flex-1">{c.name}</span>
                <span className="text-xs text-slate-500">{t(labels.available, { n: c.available })}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-4">
          <Field label={labels.drawCount} htmlFor="draw-count" error={err("count")}>
            <Input id="draw-count" name="count" type="number" min={1} max={200} defaultValue={10} invalid={!!err("count")} />
          </Field>
          <Field label={labels.drawType} htmlFor="draw-type">
            <Select id="draw-type" name="type" defaultValue="">
              <option value="">{labels.filterType}</option>
              {types.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={labels.drawTag} htmlFor="draw-tag">
            <Input id="draw-tag" name="tag" maxLength={50} />
          </Field>
          <LevelFilter id="draw-level" labels={levelLabels} />
        </div>
        <Button type="submit" disabled={pending} data-testid="bank-draw">
          <Dices className="size-4" aria-hidden />
          {labels.draw}
        </Button>
      </fieldset>
    </form>
  );
}

/** Tick examination questions and copy them into a bank category. */
export function SaveToBankForm({
  examId,
  questions,
  categories,
  defaultNew,
  labels,
  errors,
}: {
  examId: string;
  questions: { id: string; title: string; position: number }[];
  categories: CategoryOption[];
  defaultNew: string;
  labels: BankLabels;
  errors: Messages;
}) {
  const { state, onSubmit, pending } = useFormAction(saveExamQuestionsToBank);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(questions.map((q) => q.id)));
  return (
    <form onSubmit={onSubmit} className="space-y-3" noValidate>
      <input type="hidden" name="examId" value={examId} />
      {state.ok ? (
        <Alert tone="success">
          {t(labels.savedToBank, { n: Number(state.info?.saved ?? 0) })}{" "}
          <Link href={`/teacher/bank?c=${state.info?.category ?? ""}`} className="font-medium underline">
            {labels.gift.openBank}
          </Link>
        </Alert>
      ) : null}
      <FormAlerts state={state} errors={errors} />
      <p className="text-sm text-slate-600">{labels.saveToBankHint}</p>
      <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-slate-200 p-2">
        {questions.map((q) => (
          <label key={q.id} className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              name="questionId"
              value={q.id}
              className="size-4 rounded border-slate-300"
              checked={picked.has(q.id)}
              onChange={() =>
                setPicked((s) => {
                  const n = new Set(s);
                  if (n.has(q.id)) n.delete(q.id);
                  else n.add(q.id);
                  return n;
                })
              }
            />
            {q.position}. {q.title}
          </label>
        ))}
      </div>
      <CategoryPicker categories={categories} labels={labels} defaultNew={defaultNew} idPrefix="save-bank" />
      <Button type="submit" variant="secondary" disabled={pending || picked.size === 0} data-testid="save-to-bank">
        <Save className="size-4" aria-hidden />
        {t(labels.saveSelected, { n: picked.size })}
      </Button>
    </form>
  );
}

/** Difficulty filter of a draw: any, one level, or questions without a level. */
export function LevelFilter({ id, labels }: { id: string; labels: LevelLabels }) {
  return (
    <Field label={labels.difficulty} htmlFor={id}>
      <Select id={id} name="difficulty" defaultValue="">
        <option value="">{labels.anyLevel}</option>
        {DIFFICULTIES.map((d) => (
          <option key={d} value={d}>
            {labels.levels[d]}
          </option>
        ))}
        <option value="none">{labels.noLevel}</option>
      </Select>
    </Field>
  );
}

export { CategoryPicker };
