"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import { Download, FileCheck2, Upload } from "lucide-react";
import { importStudents, type ImportState } from "@/lib/actions/student-import";
import { TEMPLATE_EXAMPLE, TEMPLATE_HEADERS } from "@/lib/import/students";
import { buildXlsx, XLSX_MIME } from "@/lib/xlsx/write";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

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
  const inputRef = useRef<HTMLInputElement>(null);

  // The file is kept in state and sent with each request, so "confirm" sends
  // the very same file again and the server re-checks everything.
  const send = (mode: "preview" | "commit") => {
    const fd = new FormData();
    if (file) fd.set("file", file);
    if (courseId) fd.set("courseId", courseId);
    fd.set("mode", mode);
    setPendingMode(mode);
    startTransition(() => dispatch(fd));
  };

  const reset = () => {
    setFile(null);
    if (inputRef.current) inputRef.current.value = "";
    const fd = new FormData();
    fd.set("mode", "reset");
    startTransition(() => dispatch(fd));
  };

  const rows = state.rows ?? [];
  const actionable = rows.filter((r) => r.status === "new" || r.status === "existing" || r.status === "reactivate").length;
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
            [TEMPLATE_HEADERS[0], TEMPLATE_HEADERS[1], TEMPLATE_HEADERS[3]],
            ...credentials.map((c) => [c.studentId, c.fullName, c.password]),
          ],
          widths: [16, 32, 16],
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
        <p className="text-slate-600">{labels.passwordNote}</p>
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
                  setFile(e.target.files?.[0] ?? null);
                }}
              />
            </Field>
          </div>
          <Button variant="secondary" disabled={!file || pending} onClick={() => send("preview")}>
            <FileCheck2 className="size-4" aria-hidden />
            {pending && pendingMode === "preview" ? labels.previewing : labels.preview}
          </Button>
        </div>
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
            {state.counts?.failed ? (
              <Badge tone="red">
                {labels.failed}: {state.counts.failed}
              </Badge>
            ) : null}
          </div>

          {committed && credentials.length > 0 ? (
            <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-4">
              <p className="font-medium text-amber-900">{labels.credentialsTitle}</p>
              <p className="text-sm text-amber-900">{labels.credentialsHint}</p>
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
                      {r.existingName ? (
                        <span className="block text-xs text-slate-500">
                          {t(labels.existingName, { name: r.existingName })}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-1.5">
                      <Badge tone={STATUS_TONE[r.status]}>{labels.status[r.status]}</Badge>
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
            actionable > 0 ? (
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
