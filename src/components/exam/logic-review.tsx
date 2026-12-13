import { coerceAnswer, parseContent, type LogicType } from "@/lib/exam/logic";
import { t, type Dictionary } from "@/lib/i18n/dictionaries";
import { NumberedCode } from "./logic-pane";
import { OptionText } from "./option-text";

function items(feedback: unknown): boolean[] {
  const f = feedback && typeof feedback === "object" ? (feedback as Record<string, unknown>) : {};
  return Array.isArray(f.items) ? f.items.map((x) => x === true) : [];
}

const ok = "bg-emerald-100 text-emerald-900";
const bad = "bg-red-100 text-red-900";

/** Teacher view of one answer next to the answer key. */
export function LogicReview({
  type,
  content: rawContent,
  answerKey,
  answer: rawAnswer,
  feedback,
  L,
}: {
  type: LogicType;
  content: unknown;
  answerKey: unknown;
  answer: unknown;
  feedback: unknown;
  L: Dictionary["logic"];
}) {
  const content = parseContent(type, rawContent);
  const answer = coerceAnswer(content, rawAnswer);
  const key = (answerKey && typeof answerKey === "object" ? answerKey : {}) as Record<string, unknown>;
  const marks = items(feedback);
  const f = feedback && typeof feedback === "object" ? (feedback as Record<string, unknown>) : {};

  switch (content.type) {
    case "multiple_choice": {
      const a = answer as { selected: string[] };
      const correct = Array.isArray(key.correct) ? (key.correct as string[]) : [];
      return (
        <div className="space-y-2">
          <ul className="space-y-1">
            {content.options.map((o, i) => {
              const picked = a.selected.includes(o.id);
              const right = correct.includes(o.id);
              const tone = picked && right ? ok : picked ? bad : right ? "bg-amber-50 text-amber-900" : "bg-white";
              return (
                <li key={o.id} className={`flex items-start gap-2 rounded border border-slate-200 px-2 py-1 text-sm ${tone}`}>
                  <span className="w-12 shrink-0 font-medium">
                    {picked ? "●" : "○"} {String.fromCharCode(65 + i)}.
                  </span>
                  <OptionText text={o.text} className="text-xs" />
                  {right ? <span className="shrink-0 text-xs font-medium text-emerald-700">✓ {L.answerKey}</span> : null}
                </li>
              );
            })}
          </ul>
          {typeof f.wrong_options === "number" && f.wrong_options > 0 ? (
            <p className="text-sm text-slate-700">{t(L.wrongOptions, { n: f.wrong_options })}</p>
          ) : null}
        </div>
      );
    }
    case "true_false": {
      const a = answer as { value: boolean | null };
      const right = typeof key.correct === "boolean" ? key.correct : null;
      const show = (v: boolean | null) => (v === null ? "∅" : v ? L.trueLabel : L.falseLabel);
      return (
        <p className="text-sm">
          {L.studentAnswer}:{" "}
          <span className={`rounded px-1.5 py-0.5 font-medium ${a.value !== null && a.value === right ? ok : bad}`} data-testid="tf-review">
            {show(a.value)}
          </span>{" "}
          · {L.answerKey}: <span className="font-medium">{show(right)}</span>
        </p>
      );
    }
    case "short_answer": {
      const a = answer as { text: string };
      const accepted = Array.isArray(key.answers) ? (key.answers as unknown[]).filter((x) => typeof x === "string") : [];
      return (
        <div className="space-y-2 text-sm">
          <p>
            {L.studentAnswer}:{" "}
            <span className={`rounded px-1.5 py-0.5 font-medium ${marks[0] ? ok : bad}`} data-testid="short-review">
              {a.text || "∅"}
            </span>
          </p>
          <p className="text-slate-600">
            {L.acceptedAnswers}: {accepted.join("  |  ")}
            {typeof key.tolerance === "number" ? ` (± ${key.tolerance})` : ""}
          </p>
        </div>
      );
    }
    case "essay": {
      const a = answer as { text: string };
      const guide = typeof key.guide === "string" ? key.guide : "";
      return (
        <div className="space-y-3">
          <div
            className="max-h-[32rem] overflow-auto rounded border border-slate-200 bg-white p-3 text-sm leading-relaxed whitespace-pre-wrap"
            data-testid="essay-review"
          >
            {a.text || <span className="text-slate-400 italic">{L.notAnswered}</span>}
          </div>
          {guide ? (
            <details className="rounded border border-slate-200 bg-slate-50 p-3 text-sm">
              <summary className="cursor-pointer font-medium">{L.essayGuide}</summary>
              <p className="mt-2 whitespace-pre-wrap text-slate-700">{guide}</p>
            </details>
          ) : null}
        </div>
      );
    }
    case "parsons": {
      const a = answer as { order: number[]; indent: number[] };
      const order = Array.isArray(key.order) ? (key.order as string[]) : [];
      const show = (token: string) => {
        if (!content.indent) return token;
        const m = /^(\d+):([\s\S]*)$/.exec(token);
        return m ? `${"    ".repeat(Number(m[1]))}${m[2]}` : token;
      };
      return (
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <p className="mb-1 text-sm font-medium">{L.studentAnswer}</p>
            <ol className="space-y-1 font-mono text-xs">
              {a.order.map((li, pos) => (
                <li key={pos} className={`rounded px-2 py-1 whitespace-pre ${marks[pos] ? ok : bad}`}>
                  {content.indent ? "    ".repeat(a.indent[pos] ?? 0) : ""}
                  {content.lines[li]}
                </li>
              ))}
            </ol>
          </div>
          <div>
            <p className="mb-1 text-sm font-medium">{L.answerKey}</p>
            <ol className="space-y-1 font-mono text-xs">
              {order.map((tok, i) => (
                <li key={i} className="rounded bg-slate-100 px-2 py-1 whitespace-pre">
                  {show(tok)}
                </li>
              ))}
            </ol>
          </div>
        </div>
      );
    }
    case "fill_blank": {
      const a = answer as { blanks: string[] };
      const blanks = Array.isArray(key.blanks) ? (key.blanks as string[][]) : [];
      return (
        <div className="space-y-3">
          <pre className="overflow-x-auto rounded border border-slate-200 bg-white p-3 font-mono text-xs leading-6 whitespace-pre">
            {content.parts.map((part, i) => (
              <span key={i}>
                {part}
                {i < content.parts.length - 1 ? (
                  <span className={`rounded px-1 ${marks[i] ? ok : bad}`}>{a.blanks[i] || "∅"}</span>
                ) : null}
              </span>
            ))}
          </pre>
          <table className="text-sm">
            <tbody>
              {blanks.map((alts, i) => (
                <tr key={i}>
                  <td className="pr-3 text-slate-500">{t(L.blank, { n: i + 1 })}</td>
                  <td className="pr-3 font-mono">{a.blanks[i] || "∅"}</td>
                  <td className="font-mono text-slate-600">
                    {L.expected}: {Array.isArray(alts) ? alts.join("  |  ") : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "predict_output": {
      const a = answer as { output: string };
      const outputs = Array.isArray(key.outputs) ? (key.outputs as string[]) : [];
      return (
        <div className="space-y-3">
          <NumberedCode lines={content.code.split("\n")} style={{ fontSize: 12 }} />
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <p className="mb-1 text-sm font-medium">{L.studentAnswer}</p>
              <pre className="max-h-64 overflow-auto rounded border border-slate-200 bg-white p-2 font-mono text-xs whitespace-pre">
                {a.output || "∅"}
              </pre>
            </div>
            <div>
              <p className="mb-1 text-sm font-medium">{L.answerKey}</p>
              {outputs.map((o, i) => (
                <pre key={i} className="mb-2 max-h-64 overflow-auto rounded bg-slate-100 p-2 font-mono text-xs whitespace-pre">
                  {o}
                </pre>
              ))}
            </div>
          </div>
        </div>
      );
    }
    case "find_bug": {
      const a = answer as { lines: number[] };
      const bugs = Array.isArray(key.lines) ? (key.lines as number[]) : [];
      const lineMarks: Record<number, "correct" | "wrong" | "missed"> = {};
      for (const b of bugs) lineMarks[b] = a.lines.includes(b) ? "correct" : "missed";
      for (const l of a.lines) if (!bugs.includes(l)) lineMarks[l] = "wrong";
      return (
        <div className="space-y-2">
          <NumberedCode lines={content.lines} style={{ fontSize: 12 }} marks={lineMarks} />
          <p className="text-sm text-slate-700">
            {L.studentAnswer}: {a.lines.join(", ") || "∅"} · {L.answerKey}: {bugs.join(", ")}
            {typeof f.wrong_lines === "number" && f.wrong_lines > 0 ? ` · ${t(L.wrongLines, { n: f.wrong_lines })}` : ""}
          </p>
        </div>
      );
    }
  }
}
