"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, GripVertical } from "lucide-react";
import {
  countWords,
  moveBlock,
  SHORT_ANSWER_INPUT_LENGTH,
  optionOrder,
  setIndent,
  toggleOption,
  toggleLine,
  type FillBlankAnswer,
  type FindBugAnswer,
  type LogicAnswer,
  type LogicContent,
  type MultipleChoiceAnswer,
  type MultipleChoiceContent,
  type ParsonsAnswer,
  type PredictOutputAnswer,
  type TextAnswer,
  type TrueFalseAnswer,
} from "@/lib/exam/logic";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { OptionText } from "./option-text";

type Labels = Dictionary["logic"];

/** Answer area of a question answered in the browser (no editor, nothing runs). */
export function LogicAnswerArea({
  content,
  answer,
  onChange,
  editable,
  fontSize,
  labels: L,
  seed = "",
}: {
  /** Makes the shuffled option order the same for one student every time. */
  seed?: string;
  content: LogicContent;
  answer: LogicAnswer;
  onChange: (a: LogicAnswer) => void;
  editable: boolean;
  fontSize: number;
  labels: Labels;
}) {
  const style = { fontSize };
  switch (content.type) {
    case "multiple_choice":
      return (
        <MultipleChoice
          content={content}
          seed={seed}
          answer={answer as MultipleChoiceAnswer}
          onChange={onChange}
          editable={editable}
          style={style}
          L={L}
        />
      );
    case "true_false":
      return <TrueFalse answer={answer as TrueFalseAnswer} onChange={onChange} editable={editable} style={style} L={L} seed={seed} />;
    case "short_answer":
      return <ShortAnswer answer={answer as TextAnswer} onChange={onChange} editable={editable} style={style} L={L} />;
    case "essay":
      return (
        <Essay
          answer={answer as TextAnswer}
          maxLength={content.max_length}
          onChange={onChange}
          editable={editable}
          style={style}
          L={L}
        />
      );
    case "parsons":
      return (
        <Parsons
          lines={content.lines}
          indentMode={content.indent}
          answer={answer as ParsonsAnswer}
          onChange={onChange}
          editable={editable}
          style={style}
          L={L}
        />
      );
    case "fill_blank":
      return (
        <FillBlank
          parts={content.parts}
          widths={content.widths}
          answer={answer as FillBlankAnswer}
          onChange={onChange}
          editable={editable}
          style={style}
          L={L}
        />
      );
    case "predict_output":
      return (
        <PredictOutput
          code={content.code}
          answer={answer as PredictOutputAnswer}
          onChange={onChange}
          editable={editable}
          style={style}
          L={L}
        />
      );
    case "find_bug":
      return (
        <FindBug
          lines={content.lines}
          bugCount={content.bug_count}
          answer={answer as FindBugAnswer}
          onChange={onChange}
          editable={editable}
          style={style}
          L={L}
        />
      );
  }
}

type Common = { editable: boolean; style: React.CSSProperties; L: Labels; onChange: (a: LogicAnswer) => void };

function Parsons({
  lines,
  indentMode,
  answer,
  onChange,
  editable,
  style,
  L,
}: Common & { lines: string[]; indentMode: boolean; answer: ParsonsAnswer }) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const btn =
    "rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900 disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">{indentMode ? L.instructions.parsonsIndent : L.instructions.parsons}</p>
      <ol className="space-y-1" data-testid="parsons-list">
        {answer.order.map((lineIndex, pos) => (
          <li
            key={lineIndex}
            draggable={editable}
            onDragStart={(e) => {
              setDragFrom(pos);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (dragFrom === null) return;
              e.preventDefault();
              setOver(pos);
            }}
            onDragLeave={() => setOver((o) => (o === pos ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              if (dragFrom !== null) onChange(moveBlock(answer, dragFrom, pos));
              setDragFrom(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDragFrom(null);
              setOver(null);
            }}
            className={`flex items-center gap-1 rounded-md border bg-white px-1 py-0.5 ${
              over === pos ? "border-brand-500 ring-2 ring-brand-200" : "border-slate-200"
            } ${dragFrom === pos ? "opacity-50" : ""}`}
            data-testid={`parsons-line-${pos}`}
          >
            {editable ? <GripVertical className="size-4 shrink-0 cursor-grab text-slate-400" aria-hidden /> : null}
            <span className="w-6 shrink-0 text-right font-mono text-xs text-slate-400 tabular-nums">{pos + 1}</span>
            <pre
              className="min-w-0 flex-1 overflow-x-auto py-1 font-mono whitespace-pre"
              style={{ ...style, paddingLeft: indentMode ? `${(answer.indent[pos] ?? 0) * 2}em` : undefined }}
            >
              {lines[lineIndex] || " "}
            </pre>
            {editable ? (
              <span className="flex shrink-0 items-center">
                {indentMode ? (
                  <>
                    <button
                      type="button"
                      className={btn}
                      onClick={() => onChange(setIndent(answer, pos, -1))}
                      disabled={(answer.indent[pos] ?? 0) === 0}
                      title={L.indentLess}
                      aria-label={`${L.indentLess} ${pos + 1}`}
                    >
                      <ChevronLeft className="size-4" aria-hidden />
                    </button>
                    <button
                      type="button"
                      className={btn}
                      onClick={() => onChange(setIndent(answer, pos, 1))}
                      disabled={(answer.indent[pos] ?? 0) >= 10}
                      title={L.indentMore}
                      aria-label={`${L.indentMore} ${pos + 1}`}
                    >
                      <ChevronRight className="size-4" aria-hidden />
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  className={btn}
                  onClick={() => onChange(moveBlock(answer, pos, pos - 1))}
                  disabled={pos === 0}
                  title={L.moveUp}
                  aria-label={`${L.moveUp} ${pos + 1}`}
                  data-testid={`parsons-up-${pos}`}
                >
                  <ArrowUp className="size-4" aria-hidden />
                </button>
                <button
                  type="button"
                  className={btn}
                  onClick={() => onChange(moveBlock(answer, pos, pos + 1))}
                  disabled={pos === answer.order.length - 1}
                  title={L.moveDown}
                  aria-label={`${L.moveDown} ${pos + 1}`}
                  data-testid={`parsons-down-${pos}`}
                >
                  <ArrowDown className="size-4" aria-hidden />
                </button>
              </span>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  );
}

function FillBlank({
  parts,
  widths,
  answer,
  onChange,
  editable,
  style,
  L,
}: Common & { parts: string[]; widths: number[]; answer: FillBlankAnswer }) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">{L.instructions.fill_blank}</p>
      <pre
        className="overflow-x-auto rounded-md border border-slate-200 bg-white p-3 font-mono leading-8 whitespace-pre"
        style={style}
        data-testid="fill-code"
      >
        {parts.map((part, i) => (
          <span key={i}>
            {part}
            {i < parts.length - 1 ? (
              <input
                type="text"
                value={answer.blanks[i] ?? ""}
                onChange={(e) => {
                  const blanks = [...answer.blanks];
                  blanks[i] = e.target.value;
                  onChange({ blanks });
                }}
                readOnly={!editable}
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="off"
                aria-label={t(L.blank, { n: i + 1 })}
                placeholder={String(i + 1)}
                maxLength={200}
                className="mx-0.5 rounded border border-brand-300 bg-brand-50 px-1 py-0 font-mono text-brand-900 placeholder:text-brand-300 focus:border-brand-600 focus:ring-1 focus:ring-brand-600 focus:outline-none"
                style={{ width: `${Math.max(widths[i] ?? 10, (answer.blanks[i] ?? "").length + 2)}ch`, fontSize: "inherit" }}
                data-testid={`blank-${i}`}
              />
            ) : null}
          </span>
        ))}
      </pre>
    </div>
  );
}

export function NumberedCode({
  lines,
  style,
  selected,
  onToggle,
  editable = false,
  marks,
}: {
  lines: string[];
  style?: React.CSSProperties;
  selected?: number[];
  onToggle?: (line: number) => void;
  editable?: boolean;
  /** Teacher review: line number → "correct" | "wrong" | "missed". */
  marks?: Record<number, "correct" | "wrong" | "missed">;
}) {
  return (
    <div className="overflow-x-auto rounded-md border border-slate-200 bg-white py-1 font-mono" style={style}>
      {lines.map((line, i) => {
        const n = i + 1;
        const isSel = selected?.includes(n) ?? false;
        const mark = marks?.[n];
        const tone =
          mark === "correct"
            ? "bg-emerald-100"
            : mark === "wrong"
              ? "bg-red-100"
              : mark === "missed"
                ? "bg-amber-100"
                : isSel
                  ? "bg-red-100 ring-1 ring-red-400 ring-inset"
                  : "";
        const body = (
          <>
            <span className="w-10 shrink-0 pr-3 text-right text-slate-400 tabular-nums select-none">{n}</span>
            <span className="whitespace-pre">{line || " "}</span>
          </>
        );
        return onToggle ? (
          <button
            key={n}
            type="button"
            onClick={() => onToggle(n)}
            disabled={!editable}
            aria-pressed={isSel}
            className={`flex w-full text-left hover:bg-slate-100 disabled:cursor-default disabled:hover:bg-transparent ${tone}`}
            data-testid={`code-line-${n}`}
          >
            {body}
          </button>
        ) : (
          <div key={n} className={`flex ${tone}`}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

function PredictOutput({
  code,
  answer,
  onChange,
  editable,
  style,
  L,
}: Common & { code: string; answer: PredictOutputAnswer }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">{L.instructions.predict_output}</p>
      <NumberedCode lines={code.split("\n")} style={style} />
      <label className="block">
        <span className="text-sm font-medium text-slate-700">{L.yourOutput}</span>
        <textarea
          value={answer.output}
          onChange={(e) => onChange({ output: e.target.value })}
          readOnly={!editable}
          rows={6}
          spellCheck={false}
          autoComplete="off"
          className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono"
          style={style}
          data-testid="output-answer"
        />
      </label>
    </div>
  );
}

function FindBug({
  lines,
  bugCount,
  answer,
  onChange,
  editable,
  style,
  L,
}: Common & { lines: string[]; bugCount?: number; answer: FindBugAnswer }) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">
        {L.instructions.find_bug}
        {typeof bugCount === "number" ? (
          <span className="ml-2 font-medium text-slate-800">({t(L.bugCount, { n: bugCount })})</span>
        ) : null}
      </p>
      <NumberedCode
        lines={lines}
        style={style}
        selected={answer.lines}
        editable={editable}
        onToggle={(n) => onChange(toggleLine(answer, n))}
      />
      <p className="text-sm text-slate-600" data-testid="selected-lines">
        {answer.lines.length > 0 ? t(L.selectedLines, { lines: answer.lines.join(", ") }) : L.noneSelected}
      </p>
    </div>
  );
}

function MultipleChoice({
  content,
  seed,
  answer,
  onChange,
  editable,
  style,
  L,
}: Common & { content: MultipleChoiceContent; seed: string; answer: MultipleChoiceAnswer }) {
  const options = optionOrder(content, seed);
  return (
    <fieldset className="space-y-2" data-testid="choice-list">
      <legend className="mb-2 text-sm text-slate-600">
        {content.multiple ? L.instructions.multiple_choiceMany : L.instructions.multiple_choice}
      </legend>
      {options.map((o, i) => {
        const checked = answer.selected.includes(o.id);
        return (
          <label
            key={o.id}
            className={`flex cursor-pointer items-start gap-3 rounded-md border bg-white px-3 py-2 ${
              checked ? "border-brand-600 ring-1 ring-brand-600" : "border-slate-200 hover:border-slate-300"
            } ${editable ? "" : "cursor-default"}`}
            data-testid={`choice-${o.id}`}
          >
            <input
              type={content.multiple ? "checkbox" : "radio"}
              name={`choice-${seed}`}
              checked={checked}
              disabled={!editable}
              onChange={() => onChange(toggleOption(answer, o.id, content.multiple))}
              className="mt-1 size-4"
            />
            <span className="w-5 shrink-0 font-medium text-slate-500">{String.fromCharCode(65 + i)}.</span>
            <OptionText text={o.text} style={style} />
          </label>
        );
      })}
    </fieldset>
  );
}

function TrueFalse({
  answer,
  onChange,
  editable,
  style,
  L,
  seed,
}: Common & { answer: TrueFalseAnswer; seed: string }) {
  return (
    <fieldset className="space-y-2" data-testid="true-false">
      <legend className="mb-2 text-sm text-slate-600">{L.instructions.true_false}</legend>
      <div className="flex flex-wrap gap-3">
        {([true, false] as const).map((v) => {
          const checked = answer.value === v;
          return (
            <label
              key={String(v)}
              className={`flex min-w-36 cursor-pointer items-center gap-3 rounded-md border bg-white px-4 py-3 ${
                checked ? "border-brand-600 ring-1 ring-brand-600" : "border-slate-200 hover:border-slate-300"
              } ${editable ? "" : "cursor-default"}`}
              data-testid={`tf-${v}`}
            >
              <input
                type="radio"
                name={`tf-${seed}`}
                checked={checked}
                disabled={!editable}
                onChange={() => onChange({ value: v })}
                className="size-4"
              />
              <span className="font-medium" style={style}>
                {v ? L.trueLabel : L.falseLabel}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function ShortAnswer({ answer, onChange, editable, style, L }: Common & { answer: TextAnswer }) {
  return (
    <label className="block space-y-2">
      <span className="text-sm text-slate-600">{L.instructions.short_answer}</span>
      <input
        type="text"
        value={answer.text}
        onChange={(e) => onChange({ text: e.target.value })}
        readOnly={!editable}
        maxLength={SHORT_ANSWER_INPUT_LENGTH}
        autoComplete="off"
        spellCheck={false}
        className="block w-full max-w-xl rounded-md border border-slate-300 bg-white px-3 py-2 focus:border-brand-600 focus:ring-1 focus:ring-brand-600 focus:outline-none"
        style={style}
        placeholder={L.shortAnswerPlaceholder}
        data-testid="short-answer"
      />
    </label>
  );
}

function Essay({
  answer,
  maxLength,
  onChange,
  editable,
  style,
  L,
}: Common & { answer: TextAnswer; maxLength: number }) {
  const used = answer.text.length;
  return (
    <div className="flex h-full min-h-[320px] flex-col gap-2">
      <p className="text-sm text-slate-600">{L.instructions.essay}</p>
      <textarea
        value={answer.text}
        onChange={(e) => onChange({ text: e.target.value.slice(0, maxLength) })}
        readOnly={!editable}
        maxLength={maxLength}
        rows={14}
        className="block min-h-[280px] w-full flex-1 resize-y rounded-md border border-slate-300 bg-white px-3 py-2 leading-relaxed focus:border-brand-600 focus:ring-1 focus:ring-brand-600 focus:outline-none"
        style={style}
        aria-label={L.essayAnswer}
        data-testid="essay-answer"
      />
      <p className={`text-right text-xs tabular-nums ${used >= maxLength ? "text-red-700" : "text-slate-500"}`} data-testid="essay-count">
        {t(L.essayCount, { used: used.toLocaleString(), max: maxLength.toLocaleString(), words: countWords(answer.text) })}
      </p>
    </div>
  );
}
