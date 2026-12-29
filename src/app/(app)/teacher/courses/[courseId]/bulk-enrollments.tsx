"use client";

import { createContext, useContext, useState, useTransition, type ReactNode } from "react";
import { RotateCcw, Trash2, UserMinus, Users, UserX } from "lucide-react";
import { bulkUpdateEnrollments, deleteCourseStudents } from "@/lib/actions/courses";
import type { FormState } from "@/lib/actions/helpers";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import type { Messages } from "@/components/forms";

type Row = {
  id: string;
  active: boolean;
  inExam: boolean;
  /** The account is also used in another course, so it is never deleted here. */
  elsewhere: boolean;
  /** Has exam sessions in this course. */
  hasWork: boolean;
};
type Op = "drop" | "reactivate" | "remove" | "delete" | "section";
type Asked = Exclude<Op, "reactivate">;
type Selection = {
  courseId: string;
  rows: Row[];
  /** Ticked rows that are in the list on screen; ticks hidden by a search do not count. */
  selected: Row[];
  setPicked: (ids: string[]) => void;
  toggle: (id: string) => void;
};

const Context = createContext<Selection | null>(null);
function useSelection(): Selection {
  const value = useContext(Context);
  if (!value) throw new Error("BulkSelection is missing");
  return value;
}

/** Holds which students of the list are ticked, for the bar and the row checkboxes inside it. */
export function BulkSelection({ courseId, rows, children }: { courseId: string; rows: Row[]; children: ReactNode }) {
  const [picked, setPickedSet] = useState<ReadonlySet<string>>(new Set());
  return (
    <Context.Provider
      value={{
        courseId,
        rows,
        selected: rows.filter((r) => picked.has(r.id)),
        setPicked: (ids) => setPickedSet(new Set(ids)),
        toggle: (id) =>
          setPickedSet((prev) => {
            const next = new Set(prev);
            if (!next.delete(id)) next.add(id);
            return next;
          }),
      }}
    >
      {children}
    </Context.Provider>
  );
}

export function BulkRowCheckbox({ id, label }: { id: string; label: string }) {
  const { selected, toggle } = useSelection();
  return (
    <input
      type="checkbox"
      className="size-4 rounded border-slate-300"
      aria-label={label}
      checked={selected.some((r) => r.id === id)}
      onChange={() => toggle(id)}
    />
  );
}

/** "Select all" and the actions on the ticked students. All but re-enrol ask first. */
export function BulkBar({
  labels,
  errors,
  cancel,
  filtered,
  courseCode,
  canDelete,
}: {
  labels: Dictionary["students"]["bulk"];
  errors: Messages;
  cancel: string;
  /** A search is on, so "all" means all found. */
  filtered: boolean;
  courseCode: string;
  canDelete: boolean;
}) {
  const { courseId, rows, selected, setPicked } = useSelection();
  const [asking, setAsking] = useState<Asked | null>(null);
  const [includeWork, setIncludeWork] = useState(false);
  const [typed, setTyped] = useState("");
  const [section, setSection] = useState("");
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();

  // Each action only counts the students it changes.
  const targets: Record<Op, Row[]> = {
    drop: selected.filter((r) => r.active),
    reactivate: selected.filter((r) => !r.active),
    remove: selected,
    delete: selected,
    section: selected,
  };
  const ask = asking && targets[asking].length > 0 ? asking : null;
  const n = ask ? targets[ask].length : 0;
  const inExam = ask ? targets[ask].filter((r) => (ask === "delete" || r.active) && r.inExam).length : 0;
  const elsewhere = selected.filter((r) => r.elsewhere).length;
  const withWork = selected.filter((r) => !r.elsewhere && r.hasWork).length;
  const deletable = selected.length - elsewhere - (includeWork ? 0 : withWork);

  const run = (op: Op) => {
    const fd = new FormData();
    fd.set("courseId", courseId);
    fd.set("op", op);
    if (op === "delete") {
      fd.set("confirmCode", typed);
      if (includeWork) fd.set("includeWork", "on");
    }
    if (op === "section") fd.set("section", section);
    for (const r of targets[op]) fd.append("enrollmentId", r.id);
    startTransition(async () => {
      const result = await (op === "delete" ? deleteCourseStudents : bulkUpdateEnrollments)({}, fd);
      startTransition(() => {
        setState(result);
        setAsking(null);
        if (result.ok) setPicked([]);
      });
    });
  };
  const open = (op: Asked) => {
    setState({});
    setIncludeWork(false);
    setTyped("");
    setSection("");
    setAsking(op);
  };

  const done: Record<Op, string> = {
    drop: labels.doneDrop,
    reactivate: labels.doneReactivate,
    remove: labels.doneRemove,
    delete: labels.doneDelete,
    section: labels.doneSection,
  };
  const kept = Number(state.info?.kept ?? 0);
  if (rows.length === 0 && !state.ok && !state.error) return null;

  return (
    <div className="space-y-3 border-b border-slate-200 px-5 py-3" data-testid="bulk-enrollments">
      {rows.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              className="size-4 rounded border-slate-300"
              checked={selected.length === rows.length}
              ref={(el) => {
                if (el) el.indeterminate = selected.length > 0 && selected.length < rows.length;
              }}
              disabled={pending}
              onChange={(e) => setPicked(e.currentTarget.checked ? rows.map((r) => r.id) : [])}
              data-testid="bulk-select-all"
            />
            {t(filtered ? labels.selectAllFound : labels.selectAll, { n: rows.length })}
          </label>
          {selected.length > 0 ? (
            <>
              <span className="mr-2 text-sm font-medium text-brand-800" role="status">
                {t(labels.selected, { n: selected.length })}
              </span>
              <Button
                variant="secondary"
                className="!py-1.5"
                disabled={pending || targets.drop.length === 0}
                onClick={() => open("drop")}
                data-testid="bulk-drop"
              >
                <UserMinus className="size-4" aria-hidden />
                {labels.drop}
              </Button>
              {targets.reactivate.length > 0 ? (
                <Button
                  variant="secondary"
                  className="!py-1.5"
                  disabled={pending}
                  onClick={() => run("reactivate")}
                  data-testid="bulk-reactivate"
                >
                  <RotateCcw className="size-4" aria-hidden />
                  {labels.reactivate}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                className="!py-1.5"
                disabled={pending}
                onClick={() => open("section")}
                data-testid="bulk-section"
              >
                <Users className="size-4" aria-hidden />
                {labels.section}
              </Button>
              <Button
                variant="ghost"
                className="!py-1.5 !text-red-700"
                disabled={pending}
                onClick={() => open("remove")}
                data-testid="bulk-remove"
              >
                <Trash2 className="size-4" aria-hidden />
                {labels.remove}
              </Button>
              {canDelete ? (
                <Button
                  variant="danger"
                  className="!py-1.5"
                  disabled={pending}
                  onClick={() => open("delete")}
                  data-testid="bulk-delete"
                >
                  <UserX className="size-4" aria-hidden />
                  {labels.delete}
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {ask === "section" ? (
        <form
          className="flex flex-wrap items-end gap-2"
          data-testid="bulk-section-form"
          onSubmit={(e) => {
            e.preventDefault();
            run("section");
          }}
        >
          <Field label={t(labels.sectionFor, { n })} htmlFor="bulk-section-value" hint={labels.sectionHint}>
            <Input
              id="bulk-section-value"
              value={section}
              onChange={(e) => setSection(e.currentTarget.value)}
              maxLength={16}
              autoComplete="off"
              className="max-w-xs"
            />
          </Field>
          <div className="flex gap-2 pb-5">
            <Button type="submit" className="!py-1.5" disabled={pending} data-testid="bulk-yes">
              {section.trim() ? labels.yesSection : labels.clearSection}
            </Button>
            <Button variant="secondary" className="!py-1.5" disabled={pending} onClick={() => setAsking(null)}>
              {cancel}
            </Button>
          </div>
        </form>
      ) : ask === "delete" ? (
        <div data-testid="bulk-confirm">
          <Alert tone="warning">
            <p className="font-semibold">{t(labels.confirmDelete, { n: deletable })}</p>
            <p className="font-normal">{labels.confirmDeleteHint}</p>
            <ul className="mt-1 list-disc pl-5 font-normal empty:hidden">
              {elsewhere > 0 ? <li>{t(labels.keptElsewhere, { n: elsewhere })}</li> : null}
              {withWork > 0 && !includeWork ? <li>{t(labels.keptWork, { n: withWork })}</li> : null}
            </ul>
            {inExam > 0 ? (
              <p className="mt-1 font-semibold">{t(labels.deleteInExam, { n: inExam })}</p>
            ) : (
              <form
                className="mt-3 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  run("delete");
                }}
              >
                {withWork > 0 ? (
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 rounded border-slate-300"
                      checked={includeWork}
                      onChange={(e) => setIncludeWork(e.currentTarget.checked)}
                      data-testid="bulk-include-work"
                    />
                    {t(labels.includeWork, { n: withWork })}
                  </label>
                ) : null}
                <Field label={t(labels.typeCode, { code: courseCode })} htmlFor="bulk-delete-code">
                  <Input
                    id="bulk-delete-code"
                    value={typed}
                    onChange={(e) => setTyped(e.currentTarget.value)}
                    autoComplete="off"
                    className="max-w-xs"
                  />
                </Field>
                <Button
                  type="submit"
                  variant="danger"
                  className="!py-1.5"
                  disabled={pending || deletable === 0 || typed.trim() !== courseCode.trim()}
                  data-testid="bulk-yes"
                >
                  {t(labels.yesDelete, { n: deletable })}
                </Button>
              </form>
            )}
            <Button variant="secondary" className="mt-2 !py-1.5" disabled={pending} onClick={() => setAsking(null)}>
              {cancel}
            </Button>
          </Alert>
        </div>
      ) : ask ? (
        <div data-testid="bulk-confirm">
          <Alert tone="warning">
            <p className="font-semibold">{t(ask === "drop" ? labels.confirmDrop : labels.confirmRemove, { n })}</p>
            <p className="font-normal">{ask === "drop" ? labels.confirmDropHint : labels.confirmRemoveHint}</p>
            {inExam > 0 ? <p className="mt-1 font-semibold">{t(labels.inExam, { n: inExam })}</p> : null}
            <div className="mt-2 flex flex-wrap gap-2">
              <Button variant="danger" className="!py-1.5" disabled={pending} onClick={() => run(ask)} data-testid="bulk-yes">
                {t(ask === "drop" ? labels.yesDrop : labels.yesRemove, { n })}
              </Button>
              <Button variant="secondary" className="!py-1.5" disabled={pending} onClick={() => setAsking(null)}>
                {cancel}
              </Button>
            </div>
          </Alert>
        </div>
      ) : null}
      {state.ok ? (
        <Alert tone="success">
          {t(done[state.info?.op as Op], { n: Number(state.info?.changed ?? 0) })}
          {kept > 0 ? ` ${t(labels.doneKept, { n: kept })}` : null}
        </Alert>
      ) : null}
      {state.error ? <Alert>{errors[state.error] ?? errors.server}</Alert> : null}
    </div>
  );
}
