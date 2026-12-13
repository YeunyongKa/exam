"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Eye, FileUp } from "lucide-react";
import { importGift } from "@/lib/actions/bank";
import { decodeGiftBytes, parseGift, type GiftIssue, type GiftQuestion, type GiftResult } from "@/lib/bank/gift";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Alert } from "@/components/ui/alert";
import { DifficultyBadge, DifficultySelect } from "@/components/difficulty";
import { FormAlerts, fieldError, useFormAction, type Messages } from "@/components/forms";
import { CategoryPicker, type CategoryOption } from "../forms";

const MAX_FILE_BYTES = 3 * 1024 * 1024;

function issueText(issue: GiftIssue, L: Dictionary["bank"]["gift"]["issues"], errors: Messages): string {
  if (issue.startsWith("invalid:")) {
    const code = issue.slice("invalid:".length);
    return t(L.invalid, { error: errors[code] ?? code });
  }
  return (L as Record<string, string>)[issue] ?? issue;
}

function answerSummary(q: GiftQuestion, yes: string, no: string): string {
  const a = q.authoring;
  if (!a) return "";
  switch (a.type) {
    case "multiple_choice":
      return (a.options ?? []).map((o, i) => `${a.correctOptions?.includes(i) ? "✓" : "✗"} ${o}`).join("   ");
    case "true_false":
      return a.trueFalseAnswer ? yes : no;
    case "short_answer":
      return (a.shortAnswers ?? []).join(" | ") + (a.tolerance ? ` (± ${a.tolerance})` : "");
    default:
      return "";
  }
}

export function GiftImport({
  categories,
  labels: L,
  typeLabels,
  trueLabel,
  falseLabel,
  levelLabels,
  errors,
}: {
  levelLabels: Dictionary["randomize"];
  categories: CategoryOption[];
  labels: Dictionary["bank"];
  typeLabels: Record<string, string>;
  trueLabel: string;
  falseLabel: string;
  errors: Messages;
}) {
  const G = L.gift;
  const [text, setText] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [result, setResult] = useState<GiftResult | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [where, setWhere] = useState<"file" | "one">("file");
  const { state, onSubmit, pending } = useFormAction(importGift);
  const err = (k: string) => fieldError(state, errors, k);

  const preview = (source: string) => {
    const r = parseGift(source);
    setResult(r);
    setPicked(new Set(r.questions.filter((q) => q.status === "ok").map((q) => q.index)));
    setWhere(r.categories.length > 0 ? "file" : "one");
  };

  const counts = useMemo(() => {
    const qs = result?.questions ?? [];
    return {
      total: qs.length,
      ok: qs.filter((q) => q.status === "ok").length,
      skipped: qs.filter((q) => q.status === "skipped").length,
      warned: qs.filter((q) => q.status === "ok" && q.warnings.length > 0).length,
    };
  }, [result]);
  const needsFallback = where === "one" || (result?.questions ?? []).some((q) => q.status === "ok" && !q.category);

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-600">{G.intro}</p>

      <div className="grid gap-4 md:grid-cols-2">
        <Field label={G.file} htmlFor="gift-file" error={fileError ?? undefined}>
          <input
            id="gift-file"
            type="file"
            accept=".txt,.gift,text/plain"
            className="block w-full text-sm file:mr-3 file:rounded-md file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-brand-800 hover:file:bg-brand-100"
            data-testid="gift-file"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              setFileError(null);
              if (!f) return;
              if (f.size > MAX_FILE_BYTES) {
                setFileError(errors.gift_too_big);
                return;
              }
              const decoded = decodeGiftBytes(new Uint8Array(await f.arrayBuffer()));
              setText(decoded);
              preview(decoded);
            }}
          />
        </Field>
        <Field label={G.orPaste} htmlFor="gift-text">
          <Textarea
            id="gift-text"
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
            className="font-mono text-xs"
            data-testid="gift-text"
          />
        </Field>
      </div>
      <Button type="button" variant="secondary" onClick={() => preview(text)} disabled={!text.trim()} data-testid="gift-preview">
        <Eye className="size-4" aria-hidden />
        {G.preview}
      </Button>

      {state.ok ? (
        <Alert tone="success">
          {t(G.imported, { n: Number(state.info?.imported ?? 0) })}{" "}
          <Link href={`/teacher/bank?c=${state.info?.category ?? ""}`} className="font-medium underline">
            {G.openBank}
          </Link>
        </Alert>
      ) : null}

      {result ? (
        <form onSubmit={onSubmit} className="space-y-5" noValidate>
          <input type="hidden" name="gift" value={text} />
          <input type="hidden" name="selected" value={[...picked].join(",")} />
          <input type="hidden" name="where" value={where} />
          <FormAlerts state={state} errors={errors} />
          {result.tooMany ? <Alert>{G.tooMany}</Alert> : null}
          <Alert tone="info">{t(G.summary, counts)}</Alert>

          {result.questions.length > 0 ? (
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full text-sm" data-testid="gift-preview-table">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={L.selectAll}
                        className="size-4 rounded border-slate-300"
                        checked={counts.ok > 0 && picked.size === counts.ok}
                        onChange={(e) =>
                          setPicked(
                            e.target.checked
                              ? new Set(result.questions.filter((q) => q.status === "ok").map((q) => q.index))
                              : new Set(),
                          )
                        }
                      />
                    </th>
                    <th className="px-3 py-2 font-medium">{G.colNo}</th>
                    <th className="px-3 py-2 font-medium">{G.colType}</th>
                    <th className="px-3 py-2 font-medium">{G.colQuestion}</th>
                    <th className="px-3 py-2 font-medium">{G.colCategory}</th>
                    <th className="px-3 py-2 font-medium">{G.colNotes}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 align-top">
                  {result.questions.map((q) => {
                    const ok = q.status === "ok";
                    return (
                      <tr key={q.index} className={ok ? "" : "bg-red-50/60"} data-testid={`gift-row-${q.status}`}>
                        <td className="px-3 py-2">
                          {ok ? (
                            <input
                              type="checkbox"
                              aria-label={q.title}
                              className="size-4 rounded border-slate-300"
                              checked={picked.has(q.index)}
                              onChange={() =>
                                setPicked((s) => {
                                  const n = new Set(s);
                                  if (n.has(q.index)) n.delete(q.index);
                                  else n.add(q.index);
                                  return n;
                                })
                              }
                            />
                          ) : null}
                        </td>
                        <td className="px-3 py-2 tabular-nums text-slate-500">
                          {q.index}
                          <span className="block text-xs">{t(G.line, { n: q.line })}</span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          {ok && q.type ? (
                            <span className="text-violet-700">{typeLabels[q.type]}</span>
                          ) : (
                            <span className="font-medium text-red-700">{G.skipped}</span>
                          )}
                        </td>
                        <td className="max-w-xl px-3 py-2">
                          <p className="font-medium text-slate-900">{q.title}</p>
                          {q.description && q.description !== q.title ? (
                            <p className="line-clamp-3 whitespace-pre-line text-slate-600">
                              {q.description.replace(/\\_/g, "_").replace(/ {2}\n/g, "\n")}
                            </p>
                          ) : null}
                          {ok ? (
                            <p className="mt-1 text-xs text-slate-500">{answerSummary(q, trueLabel, falseLabel)}</p>
                          ) : (
                            <pre className="mt-1 max-h-20 overflow-hidden whitespace-pre-wrap text-xs text-slate-500">{q.excerpt}</pre>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {q.category ?? "—"}
                          {q.difficulty ? <DifficultyBadge level={q.difficulty} labels={levelLabels} className="ml-1.5" /> : null}
                        </td>
                        <td className="px-3 py-2">
                          <ul className="space-y-0.5 text-xs">
                            {q.reason ? (
                              <li className="font-medium text-red-700">{issueText(q.reason, G.issues, errors)}</li>
                            ) : null}
                            {q.warnings.map((w) => (
                              <li key={w} className="text-amber-800">
                                {issueText(w, G.issues, errors)}
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          {counts.ok > 0 ? (
            <div className="space-y-4 rounded-md border border-slate-200 p-4">
              <fieldset className="space-y-2">
                <legend className="mb-1 text-sm font-medium text-slate-700">{G.where}</legend>
                {result.categories.length > 0 ? (
                  <label className="flex items-start gap-2 text-sm text-slate-700">
                    <input type="radio" checked={where === "file"} onChange={() => setWhere("file")} className="mt-0.5" />
                    <span>
                      {G.useFileCategories}
                      <span className="block text-xs text-slate-500">{result.categories.join(" · ")}</span>
                    </span>
                  </label>
                ) : null}
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="radio" checked={where === "one"} onChange={() => setWhere("one")} />
                  {G.oneCategory}
                </label>
              </fieldset>
              {needsFallback ? (
                <div>
                  {where === "file" ? <p className="mb-1 text-xs text-slate-500">{G.fallbackCategory}</p> : null}
                  <CategoryPicker
                    key={where}
                    categories={categories}
                    labels={L}
                    defaultNew={categories.length === 0 || where === "file" ? G.defaultFallback : ""}
                    idPrefix="gift"
                  />
                </div>
              ) : null}
              <div className="grid gap-4 md:grid-cols-2">
                <Field label={G.maxScore} htmlFor="gift-score" error={err("maxScore")} hint={G.maxScoreHint}>
                  <Input id="gift-score" name="maxScore" type="number" step="0.01" min={0} defaultValue={1} invalid={!!err("maxScore")} />
                </Field>
                <Field label={G.tags} htmlFor="gift-tags" hint={L.tagsHint}>
                  <Input id="gift-tags" name="tags" maxLength={1000} />
                </Field>
                <div>
                  <DifficultySelect id="gift-level" value={null} labels={levelLabels} />
                  <p className="mt-1 text-xs text-slate-500">{levelLabels.giftLevelHint}</p>
                </div>
              </div>
              <Button type="submit" disabled={pending || picked.size === 0} data-testid="gift-import">
                <FileUp className="size-4" aria-hidden />
                {t(G.import, { n: picked.size })}
              </Button>
            </div>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
