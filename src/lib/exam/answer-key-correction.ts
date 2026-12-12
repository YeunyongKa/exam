/**
 * Correcting the answer key of a question after students have started (pure
 * helpers, no I/O, unit-tested). What students saw (options, blanks, code
 * lines) cannot change; only the key does. The database checks the same rules
 * again (private.answer_key_problem) and then grades every stored answer.
 */
import { BLANK_ALTERNATIVE, codeLines, parsonsKey, type LogicType } from "./logic";

export const MAX_CORRECTED_OUTPUTS = 5;

export type CorrectionInput = {
  /** multiple_choice: ids of the correct options */
  correct?: string[];
  /** fill_blank: accepted answers of each blank, separated by ||| */
  blanks?: string[];
  /** predict_output: accepted outputs */
  outputs?: string[];
  /** find_bug: line numbers (1-based) */
  lines?: number[];
  /** parsons: the correct code */
  source?: string;
  ignoreCase?: boolean;
  ignoreWhitespace?: boolean;
};

export type CorrectionResult =
  | { ok: true; key: Record<string, unknown> }
  | { ok: false; field: string; error: string };

const fail = (field: string, error: string): CorrectionResult => ({ ok: false, field, error });

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function normalizeNewlines(s: string): string {
  return s.replace(/\r\n?/g, "\n");
}

const sorted = (a: string[]) => [...a].sort();

/** The code with {{blanks}} again, so the normal edit form shows the corrected answers. */
export function fillBlankSource(parts: string[], blanks: string[][]): string {
  return parts.map((p, i) => (i < blanks.length ? `${p}{{${blanks[i].join(` ${BLANK_ALTERNATIVE} `)}}}` : p)).join("");
}

/** Accepted answers of one blank as the teacher typed them ("a ||| b"). */
export function splitAlternatives(text: string): string[] {
  return text
    .split(BLANK_ALTERNATIVE)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/**
 * The corrected answer key, or the form field that is wrong. Fields of the old
 * key that the correction does not touch are kept.
 */
export function correctedAnswerKey(
  type: LogicType,
  content: unknown,
  oldKey: unknown,
  input: CorrectionInput,
): CorrectionResult {
  const c = obj(content);
  const old = obj(oldKey);

  switch (type) {
    case "multiple_choice": {
      const ids = (Array.isArray(c.options) ? c.options : [])
        .map((o) => obj(o).id)
        .filter((id): id is string => typeof id === "string");
      const picked = new Set(input.correct ?? []);
      if ([...picked].some((id) => !ids.includes(id))) return fail("correct", "invalid_value");
      const correct = ids.filter((id) => picked.has(id));
      if (correct.length === 0) return fail("correct", "choice_no_correct");
      return { ok: true, key: { ...old, correct } };
    }

    case "fill_blank": {
      const parts = Array.isArray(c.parts) ? c.parts.map((p) => (typeof p === "string" ? p : "")) : [];
      const count = Math.max(0, parts.length - 1);
      const given = input.blanks ?? [];
      if (given.length !== count) return fail("blanks", "invalid_value");
      const blanks: string[][] = [];
      for (let i = 0; i < count; i++) {
        const raw = normalizeNewlines(given[i] ?? "");
        if (raw.includes("\n")) return fail(`blank${i}`, "logic_blank_multiline");
        const alts = [...new Set(splitAlternatives(raw))];
        if (alts.length === 0) return fail(`blank${i}`, "logic_blank_empty");
        blanks.push(alts);
      }
      return {
        ok: true,
        key: {
          ...old,
          blanks,
          ignore_case: Boolean(input.ignoreCase),
          ignore_whitespace: Boolean(input.ignoreWhitespace),
          source: fillBlankSource(parts, blanks),
        },
      };
    }

    case "predict_output": {
      const outputs = (input.outputs ?? []).map(normalizeNewlines).filter((o) => o.trim() !== "");
      if (outputs.length === 0) return fail("outputs", "required");
      if (outputs.length > MAX_CORRECTED_OUTPUTS) return fail("outputs", "invalid_value");
      return { ok: true, key: { ...old, outputs: [...new Set(outputs)], ignore_case: Boolean(input.ignoreCase) } };
    }

    case "find_bug": {
      const n = Array.isArray(c.lines) ? c.lines.length : 0;
      const lines = [...new Set(input.lines ?? [])].sort((a, b) => a - b);
      if (lines.length === 0) return fail("lines", "logic_no_bug_lines");
      if (lines.some((l) => !Number.isInteger(l) || l < 1 || l > n) || lines.length >= n) {
        return fail("lines", "logic_bug_line_range");
      }
      return { ok: true, key: { ...old, lines } };
    }

    case "parsons": {
      const source = normalizeNewlines(input.source ?? "");
      const indent = c.indent === true;
      const shownNow = Array.isArray(c.lines) ? c.lines.map((l) => (typeof l === "string" ? l : "")) : [];
      const { shown, key } = parsonsKey(source, indent);
      if (codeLines(source).length === 0) return fail("source", "required");
      const a = sorted(shown);
      const b = sorted(shownNow);
      if (a.length !== b.length || a.some((x, i) => x !== b[i])) return fail("source", "correct_parsons_lines");
      return { ok: true, key: { ...old, order: key, source } };
    }
  }
}

/** Form values for the correction form, from the stored key. */
export function correctionDefaults(type: LogicType, content: unknown, key: unknown) {
  const c = obj(content);
  const k = obj(key);
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);
  switch (type) {
    case "multiple_choice":
      return { correct: strings(k.correct) };
    case "fill_blank": {
      const count = Math.max(0, (Array.isArray(c.parts) ? c.parts.length : 0) - 1);
      const blanks = Array.isArray(k.blanks) ? k.blanks : [];
      return {
        blanks: Array.from({ length: count }, (_, i) => strings(blanks[i]).join(` ${BLANK_ALTERNATIVE} `)),
        ignoreCase: k.ignore_case === true,
        ignoreWhitespace: k.ignore_whitespace !== false,
      };
    }
    case "predict_output":
      return { outputs: strings(k.outputs), ignoreCase: k.ignore_case === true };
    case "find_bug":
      return { lines: Array.isArray(k.lines) ? k.lines.filter((n): n is number => typeof n === "number") : [] };
    case "parsons":
      return { source: typeof k.source === "string" ? k.source : "" };
  }
}
