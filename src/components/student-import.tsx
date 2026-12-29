"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import { Download, FileCheck2, Upload } from "lucide-react";
import { importStudents, type ImportState } from "@/lib/actions/student-import";
import { parseRegFilename, TEMPLATE_EXAMPLE, TEMPLATE_HEADERS } from "@/lib/import/students";
import { buildXlsx, XLSX_MIME } from "@/lib/xlsx/write";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";

function download(bytes: Uint8Array, filename: string) {
  const blob = new Blob([bytes as BlobPart], { type: XLSX_MIME });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Options = { passwordMode: "pattern" | "random"; mustChange: boolean; updateNames: boolean };

const STATUS_TONE = {
  new: "blue",
  existing: "green",
  reactivate: "green",
  enrolled: "slate",
  exists: "slate",
  error: "red",
} as const;

export function StudentImport({
  courseId,
  courseLabel,
  labels,
  errors,
}: {
  courseId?: string;
  courseLabel?: string;
  labels: Dictionary["importStudents"];
  errors: Record<string, string>;
}) {
  const [state, dispatch, pending] = useActionState<ImportState, FormData>(importStudents, {});
  const [file, setFile] = useState<File | null>(null);
  const [pendingMode, setPendingMode] = useState<"preview" | "commit">("preview");
  const [passwordMode, setPasswordMode] = useState<"pattern" | "random">("pattern");
  const [mustChange, setMustChange] = useState(false);
  const [updateNames, setUpdateNames] = useState(false);
  const [section, setSection] = useState("");
  /** Section the preview on screen was made with. */
  const [checkedSection, setCheckedSection] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  // The file is kept in state and sent with each request, so "confirm" sends
  // the very same file again and the server re-checks everything.
  const send = (mode: "preview" | "commit", override: Partial<Options> = {}) => {
    const o: Options = { passwordMode, mustChange, updateNames, ...override };
    const fd = new FormData();
    if (file) fd.set("file", file);
    if (courseId) fd.set("courseId", courseId);
    fd.set("mode", mode);
    fd.set("passwordMode", o.passwordMode);
    if (o.mustChange) fd.set("mustChangePassword", "on");
    if (o.updateNames) fd.set("updateNames", "on");
    if (courseId) fd.set("section", section);
    setCheckedSection(section);
    setPendingMode(mode);
    startTransition(() => dispatch(fd));
  };

  const reset = () => {
    setFile(null);
    setSection("");
    if (inputRef.current) inputRef.current.value = "";
    const fd = new FormData();
    fd.set("mode", "reset");
    startTransition(() => dispatch(fd));
  };

  // The preview depends on the options: check the file again when they change.
  const hasPreview = state.mode === "preview" && (state.rows?.length ?? 0) > 0;
  const changeOption = (next: Partial<Options>) => {
    if (next.passwordMode) setPasswordMode(next.passwordMode);
    if (next.mustChange !== undefined) setMustChange(next.mustChange);
    if (next.updateNames !== undefined) setUpdateNames(next.updateNames);
    if (hasPreview && file && (next.passwordMode || next.updateNames !== undefined)) send("preview", next);
  };

  const rows = state.rows ?? [];
  const actionable = rows.filter(
    (r) => r.status === "new" || r.status === "existing" || r.status === "reactivate" || ((r.rename || r.section) && r.status !== "error"),
  ).length;
  const committed = state.mode === "commit";
  const credentials = state.credentials ?? [];

  const downloadTemplate = () =>
    download(
      buildXlsx([{ name: "students", rows: [[...TEMPLATE_HEADERS], [...TEMPLATE_EXAMPLE]], widths: [16, 32, 30, 16] }]),
      "student-import-template.xlsx",
    );

  const downloadCredentials = () =>
    download(
      buildXlsx([
        {
          name: labels.sheetName,
          rows: [
            [TEMPLATE_HEADERS[0], TEMPLATE_HEADERS[1], TEMPLATE_HEADERS[3], labels.passwordKind],
            ...credentials.map((c) => [c.studentId, c.fullName, c.password, labels.passwordSource[c.source]]),
          ],
          widths: [16, 32, 22, 22],
        },
      ]),
      `student-passwords${courseLabel ? `-${courseLabel.replace(/[^\w.-]+/g, "_")}` : ""}.xlsx`,
    );

  const errorText = (key: string) =>
    (labels.rowErrors as Record<string, string>)[key] ?? errors[key] ?? key;

  return (
    <div className="space-y-5">
      <div className="space-y-2 text-sm text-slate-700">
        <p>{labels.intro}</p>
        <p>{courseId ? labels.introCourse : labels.introAdmin}</p>
        <p className="text-slate-600">{labels.regNote}</p>
        {courseId ? <p className="text-slate-600">{labels.sectionNote}</p> : null}
        <Button variant="secondary" onClick={downloadTemplate}>
          <Download className="size-4" aria-hidden />
          {labels.template}
        </Button>
      </div>

      {!committed ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-72 flex-1">
            <Field label={labels.file} htmlFor="import-file">
              <input
                ref={inputRef}
                id="import-file"
                type="file"
                accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-slate-200"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] ?? null;
                  setFile(chosen);
                  // reg names its files …_SEC_1.csv; other files keep what was typed.
                  const reg = chosen ? parseRegFilename(chosen.name) : null;
                  const before = file ? parseRegFilename(file.name) : null;
                  if (reg) setSection(reg.section);
                  else if (before && before.section === section) setSection("");
                }}
              />
            </Field>
          </div>
          {courseId ? (
            <div className="w-40">
              <Field label={labels.section} htmlFor="import-section">
                <Input
                  id="import-section"
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  maxLength={16}
                  autoComplete="off"
                  placeholder={labels.sectionPlaceholder}
                />
              </Field>
            </div>
          ) : null}
          <Button variant="secondary" disabled={!file || pending} onClick={() => send("preview")}>
            <FileCheck2 className="size-4" aria-hidden />
            {pending && pendingMode === "preview" ? labels.previewing : labels.preview}
          </Button>
        </div>
      ) : null}

      {!committed ? (
        <fieldset className="space-y-3 rounded-md border border-slate-200 p-4 text-sm">
          <legend className="px-1 font-medium">{labels.options}</legend>
          <div className="space-y-1">
            <p className="font-medium text-slate-700">{labels.passwordModeLabel}</p>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name="passwordMode"
                value="pattern"
                checked={passwordMode === "pattern"}
                onChange={() => changeOption({ passwordMode: "pattern" })}
                className="mt-1"
              />
              <span>
                {labels.passwordPattern}
                <span className="block text-xs text-slate-500">{labels.passwordPatternHint}</span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name="passwordMode"
                value="random"
                checked={passwordMode === "random"}
                onChange={() => changeOption({ passwordMode: "random" })}
                className="mt-1"
              />
              <span>
                {labels.passwordRandom}
                <span className="block text-xs text-slate-500">{labels.passwordNote}</span>
              </span>
            </label>
          </div>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={mustChange}
              onChange={(e) => changeOption({ mustChange: e.target.checked })}
              className="mt-1"
            />
            <span>
              {labels.mustChange}
              <span className="block text-xs text-slate-500">{labels.mustChangeHint}</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={updateNames}
              onChange={(e) => changeOption({ updateNames: e.target.checked })}
              className="mt-1"
            />
            <span>
              {labels.updateNames}
              <span className="block text-xs text-slate-500">{labels.updateNamesHint}</span>
            </span>
          </label>
        </fieldset>
      ) : null}

      {state.fileInfo ? (
        state.fileInfo.matchesCourse === false ? (
          <Alert>
            {t(labels.fileMismatch, {
              code: state.fileInfo.courseCode,
              term: `${state.fileInfo.semester}/${state.fileInfo.academicYear}`,
              section: state.fileInfo.section,
            })}
          </Alert>
        ) : (
          <Alert tone="success">
            {t(labels.fileInfo, {
              code: state.fileInfo.courseCode,
              term: `${state.fileInfo.semester}/${state.fileInfo.academicYear}`,
              section: state.fileInfo.section,
            })}
          </Alert>
        )
      ) : null}

      {state.error ? <Alert>{errors[state.error] ?? errors.server}</Alert> : null}
      {pending && pendingMode === "commit" ? <Alert tone="success">{labels.importing}</Alert> : null}

      {rows.length > 0 ? (
        <section className="space-y-3">
          <h3 className="font-semibold">{committed ? labels.resultTitle : labels.previewTitle}</h3>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(labels.status) as (keyof typeof labels.status)[])
              .filter((k) => state.counts?.[k])
              .map((k) => (
                <Badge key={k} tone={STATUS_TONE[k]}>
                  {labels.status[k]}: {state.counts?.[k]}
                </Badge>
              ))}
            {state.counts?.renamed ? (
              <Badge tone="violet">
                {labels.renamed}: {state.counts.renamed}
              </Badge>
            ) : null}
            {state.counts?.sectioned ? (
              <Badge tone="violet">
                {labels.sectioned}: {state.counts.sectioned}
              </Badge>
            ) : null}
            {state.counts?.failed ? (
              <Badge tone="red">
                {labels.failed}: {state.counts.failed}
              </Badge>
            ) : null}
          </div>

          {committed && credentials.length > 0 ? (
            <div className="space-y-2 rounded-md border border-red-300 border-l-4 border-l-red-600 bg-red-50 p-4">
              <p className="font-semibold text-red-800">{labels.credentialsTitle}</p>
              <p className="text-sm font-medium text-red-800">{labels.credentialsHint}</p>
              <Button onClick={downloadCredentials}>
                <Download className="size-4" aria-hidden />
                {labels.downloadCredentials} ({credentials.length})
              </Button>
            </div>
          ) : null}

          <div className="max-h-[28rem] overflow-auto rounded-md border border-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-left text-slate-600">
                <tr>
                  <th className="px-3 py-2 font-medium">{labels.row}</th>
                  <th className="px-3 py-2 font-medium">{TEMPLATE_HEADERS[0]}</th>
                  <th className="px-3 py-2 font-medium">{TEMPLATE_HEADERS[1]}</th>
                  <th className="px-3 py-2 font-medium">{labels.result}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.row} className={r.status === "error" ? "bg-red-50/50" : undefined}>
                    <td className="px-3 py-1.5 tabular-nums text-slate-500">{r.row}</td>
                    <td className="px-3 py-1.5 font-mono">{r.studentId || "–"}</td>
                    <td className="px-3 py-1.5">
                      {r.fullName || "–"}
                      {r.nameEn && r.nameEn !== r.fullName ? (
                        <span className="block text-xs text-slate-500">{r.nameEn}</span>
                      ) : null}
                      {r.existingName ? (
                        <span className={`block text-xs ${r.rename ? "text-violet-700" : "text-slate-500"}`}>
                          {t(r.rename ? labels.renameFrom : labels.existingName, { name: r.existingName })}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-1.5">
                      <Badge tone={STATUS_TONE[r.status]}>{labels.status[r.status]}</Badge>
                      {r.status === "new" && r.passwordSource ? (
                        <span className="ml-2 text-xs text-slate-500">
                          {labels.passwordSource[r.passwordSource]}
                        </span>
                      ) : null}
                      {r.section ? (
                        <span className={`ml-2 text-xs ${r.sectionFrom ? "font-medium text-violet-700" : "text-slate-500"}`}>
                          {t(r.sectionFrom ? labels.sectionChange : labels.sectionSet, {
                            section: r.section,
                            from: r.sectionFrom ?? "",
                          })}
                        </span>
                      ) : null}
                      {r.errors.length > 0 ? (
                        <span className="ml-2 text-xs text-red-700">{r.errors.map(errorText).join(", ")}</span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {!committed ? (
            courseId && section.trim() !== checkedSection.trim() ? (
              <p className="text-sm font-medium text-red-700">{labels.sectionRecheck}</p>
            ) : actionable > 0 ? (
              <Button disabled={pending || !file} onClick={() => send("commit")}>
                <Upload className="size-4" aria-hidden />
                {pending && pendingMode === "commit" ? labels.importing : t(labels.confirm, { n: actionable })}
              </Button>
            ) : (
              <p className="text-sm text-slate-600">{labels.nothingToDo}</p>
            )
          ) : (
            <Button variant="secondary" onClick={reset}>
              {labels.importAnother}
            </Button>
          )}
        </section>
      ) : null}
    </div>
  );
}
