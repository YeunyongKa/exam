/**
 * Code-logic questions that are graded without running code (pure helpers,
 * no I/O, unit-tested). The teacher's text is turned into two parts:
 *
 *   content    what students see (stored on examination_questions.content)
 *   answerKey  the answer (stored in question_answer_keys, teachers only)
 *
 * The database grades answers itself (private.grade_logic_answer); the JSON
 * shapes here must match what that function reads.
 */

export const LOGIC_TYPES = ["parsons", "fill_blank", "predict_output", "find_bug"] as const;
export type LogicType = (typeof LOGIC_TYPES)[number];
export type QuestionType = "code" | LogicType;

export function isLogicType(t: unknown): t is LogicType {
  return typeof t === "string" && (LOGIC_TYPES as readonly string[]).includes(t);
}

export const MAX_LOGIC_LINES = 80;
export const MAX_LOGIC_SOURCE = 20_000;
export const MAX_BLANKS = 30;
/** Separates accepted answers inside a blank: {{i < n ||| i <= n - 1}} */
export const BLANK_ALTERNATIVE = "|||";

// --- Student-visible content -------------------------------------------------
export type ParsonsContent = { language: string; lines: string[]; indent: boolean };
export type FillBlankContent = { language: string; parts: string[]; widths: number[] };
export type PredictOutputContent = { language: string; code: string };
export type FindBugContent = { language: string; lines: string[]; bug_count?: number };

export type LogicContent =
  | ({ type: "parsons" } & ParsonsContent)
  | ({ type: "fill_blank" } & FillBlankContent)
  | ({ type: "predict_output" } & PredictOutputContent)
  | ({ type: "find_bug" } & FindBugContent);

// --- Answers ---------------------------------------------------------------------
export type ParsonsAnswer = { order: number[]; indent: number[] };
export type FillBlankAnswer = { blanks: string[] };
export type PredictOutputAnswer = { output: string };
export type FindBugAnswer = { lines: number[] };
export type LogicAnswer = ParsonsAnswer | FillBlankAnswer | PredictOutputAnswer | FindBugAnswer;

// --- Teacher input -----------------------------------------------------------------
export type LogicAuthoring = {
  type: LogicType;
  language: string;
  /** The code (correct code for Parsons; code with {{blanks}} for fill-in). */
  source: string;
  parsonsIndent: boolean;
  ignoreCase: boolean;
  ignoreWhitespace: boolean;
  expectedOutputs: string[];
  bugLines: number[];
  revealBugCount: boolean;
};

export type BuildResult =
  | { ok: true; content: Record<string, unknown>; answerKey: Record<string, unknown> }
  | { ok: false; field: string; error: string };

const fail = (field: string, error: string): BuildResult => ({ ok: false, field, error });

function normalizeNewlines(s: string): string {
  return s.replace(/\r\n?/g, "\n");
}

/** Code lines without trailing blank lines (teachers often leave one). */
export function codeLines(source: string): string[] {
  const lines = normalizeNewlines(source).split("\n").map((l) => l.replace(/[ \t]+$/, ""));
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  while (lines.length > 0 && lines[0] === "") lines.shift();
  return lines;
}

/** Longest common subsequence length (same rule as private.logic_lcs). */
export function lcs(a: string[], b: string[]): number {
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 0; j < b.length; j++) {
      cur[j + 1] = a[i] === b[j] ? prev[j] + 1 : Math.max(prev[j + 1], cur[j]);
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Indentation level of each line, from its leading spaces/tabs (tab = 4). */
export function indentLevels(lines: string[]): number[] {
  const widths = lines.map((l) => {
    const lead = /^[ \t]*/.exec(l)?.[0] ?? "";
    return [...lead].reduce((w, c) => w + (c === "\t" ? 4 : 1), 0);
  });
  const unit = Math.min(...widths.filter((w) => w > 0), Infinity);
  return widths.map((w) => (w === 0 || unit === Infinity ? 0 : Math.min(10, Math.round(w / unit))));
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Parsons: every non-empty line of the correct code is one block. The blocks
 * are shuffled once here; out of several shuffles the one that is furthest
 * from the answer is kept, so an untouched answer is clearly wrong.
 */
export function buildParsons(a: LogicAuthoring, random: () => number = Math.random): BuildResult {
  const raw = codeLines(a.source).filter((l) => l.trim() !== "");
  if (raw.length < 2) return fail("source", "logic_need_two_lines");
  if (raw.length > MAX_LOGIC_LINES) return fail("source", "logic_too_many_lines");
  const levels = indentLevels(raw);
  const shown = a.parsonsIndent ? raw.map((l) => l.trim()) : raw;
  const token = (i: number, level: number) => (a.parsonsIndent ? `${level}:${shown[i]}` : shown[i]);
  const key = raw.map((_, i) => token(i, levels[i]));
  if (new Set(key).size < 2) return fail("source", "logic_need_two_lines");

  const indices = raw.map((_, i) => i);
  let best: number[] | null = null;
  let bestScore = Infinity;
  for (let attempt = 0; attempt < 60; attempt++) {
    const order = shuffled(indices, random);
    const tokens = order.map((i) => token(i, a.parsonsIndent ? 0 : levels[i]));
    if (tokens.every((t, k) => t === key[k])) continue;
    const score = lcs(tokens, key);
    if (score < bestScore) {
      best = order;
      bestScore = score;
    }
  }
  // Only possible when shuffling cannot change anything visible.
  if (!best) best = [...indices].reverse();

  return {
    ok: true,
    content: { language: a.language, lines: best.map((i) => shown[i]), indent: a.parsonsIndent },
    answerKey: { order: key, source: normalizeNewlines(a.source) },
  };
}

/** Splits "x = {{a ||| b}} + 1" into the code around the blanks and the accepted answers. */
export function parseBlanks(source: string): { parts: string[]; blanks: string[][] } | { error: string } {
  const text = normalizeNewlines(source);
  const parts: string[] = [];
  const blanks: string[][] = [];
  const re = /\{\{([\s\S]*?)\}\}/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    parts.push(text.slice(last, m.index));
    const answers = m[1]
      .split(BLANK_ALTERNATIVE)
      .map((s) => s.trim())
      .filter((s) => s !== "");
    if (answers.length === 0) return { error: "logic_blank_empty" };
    if (answers.some((s) => s.includes("\n"))) return { error: "logic_blank_multiline" };
    blanks.push(answers);
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  if (blanks.length === 0) return { error: "logic_no_blanks" };
  if (blanks.length > MAX_BLANKS) return { error: "logic_too_many_blanks" };
  return { parts, blanks };
}

export function buildFillBlank(a: LogicAuthoring): BuildResult {
  const parsed = parseBlanks(a.source);
  if ("error" in parsed) return fail("source", parsed.error);
  return {
    ok: true,
    content: {
      language: a.language,
      parts: parsed.parts,
      // Input width in characters: roomy, so it does not give the answer away.
      widths: parsed.blanks.map((alts) => Math.min(40, Math.max(8, ...alts.map((s) => s.length + 3)))),
    },
    answerKey: {
      blanks: parsed.blanks,
      ignore_case: a.ignoreCase,
      ignore_whitespace: a.ignoreWhitespace,
      source: normalizeNewlines(a.source),
    },
  };
}

export function buildPredictOutput(a: LogicAuthoring): BuildResult {
  const code = codeLines(a.source).join("\n");
  if (code.trim() === "") return fail("source", "required");
  const outputs = a.expectedOutputs.map(normalizeNewlines).filter((o) => o.trim() !== "");
  if (outputs.length === 0) return fail("expectedOutput", "required");
  return {
    ok: true,
    content: { language: a.language, code },
    answerKey: { outputs, ignore_case: a.ignoreCase },
  };
}

export function buildFindBug(a: LogicAuthoring): BuildResult {
  const lines = codeLines(a.source);
  if (lines.length < 2) return fail("source", "logic_need_two_lines");
  if (lines.length > MAX_LOGIC_LINES) return fail("source", "logic_too_many_lines");
  const bugs = [...new Set(a.bugLines)].sort((x, y) => x - y);
  if (bugs.length === 0) return fail("bugLines", "logic_no_bug_lines");
  if (bugs.some((n) => !Number.isInteger(n) || n < 1 || n > lines.length)) {
    return fail("bugLines", "logic_bug_line_range");
  }
  if (bugs.length >= lines.length) return fail("bugLines", "logic_bug_line_range");
  return {
    ok: true,
    content: { language: a.language, lines, ...(a.revealBugCount ? { bug_count: bugs.length } : {}) },
    answerKey: { lines: bugs, source: normalizeNewlines(a.source) },
  };
}

export function buildLogicQuestion(a: LogicAuthoring, random?: () => number): BuildResult {
  if (normalizeNewlines(a.source).length > MAX_LOGIC_SOURCE) return fail("source", "too_long");
  switch (a.type) {
    case "parsons":
      return buildParsons(a, random);
    case "fill_blank":
      return buildFillBlank(a);
    case "predict_output":
      return buildPredictOutput(a);
    case "find_bug":
      return buildFindBug(a);
  }
}

/** "3, 7 9" → [3, 7, 9]; null if anything else is in the text. */
export function parseLineList(text: string): number[] | null {
  const items = text.split(/[\s,]+/).filter(Boolean);
  if (!items.every((s) => /^\d{1,4}$/.test(s))) return null;
  return items.map(Number);
}

/**
 * The teacher's original input, rebuilt from content and answer key, for the
 * edit form.
 */
export function authoringFromStored(
  type: LogicType,
  content: unknown,
  answerKey: unknown,
): Omit<LogicAuthoring, "type"> {
  const c = (content && typeof content === "object" ? content : {}) as Record<string, unknown>;
  const k = (answerKey && typeof answerKey === "object" ? answerKey : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const nums = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : []);
  return {
    language: str(c.language),
    source: type === "predict_output" ? str(c.code) : str(k.source),
    parsonsIndent: c.indent === true,
    ignoreCase: k.ignore_case === true,
    ignoreWhitespace: k.ignore_whitespace !== false,
    expectedOutputs: Array.isArray(k.outputs) ? k.outputs.filter((o): o is string => typeof o === "string") : [],
    bugLines: nums(k.lines),
    revealBugCount: typeof c.bug_count === "number",
  };
}

// --- Reading stored content safely in the browser ----------------------------------
function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.map((s) => (typeof s === "string" ? s : "")) : [];
}

export function parseContent(type: LogicType, content: unknown): LogicContent {
  const c = (content && typeof content === "object" ? content : {}) as Record<string, unknown>;
  const language = typeof c.language === "string" ? c.language : "";
  switch (type) {
    case "parsons":
      return { type, language, lines: strings(c.lines), indent: c.indent === true };
    case "fill_blank": {
      const parts = strings(c.parts);
      const widths = Array.isArray(c.widths) ? c.widths.map((w) => (typeof w === "number" ? w : 10)) : [];
      return { type, language, parts: parts.length > 0 ? parts : [""], widths };
    }
    case "predict_output":
      return { type, language, code: typeof c.code === "string" ? c.code : "" };
    case "find_bug":
      return {
        type,
        language,
        lines: strings(c.lines),
        ...(typeof c.bug_count === "number" ? { bug_count: c.bug_count } : {}),
      };
  }
}

/** The answer a student starts with. */
export function emptyAnswer(content: LogicContent): LogicAnswer {
  switch (content.type) {
    case "parsons":
      return { order: content.lines.map((_, i) => i), indent: content.lines.map(() => 0) };
    case "fill_blank":
      return { blanks: content.parts.slice(1).map(() => "") };
    case "predict_output":
      return { output: "" };
    case "find_bug":
      return { lines: [] };
  }
}

/** A saved answer if it still fits the question, otherwise the empty answer. */
export function coerceAnswer(content: LogicContent, saved: unknown): LogicAnswer {
  const empty = emptyAnswer(content);
  if (!saved || typeof saved !== "object") return empty;
  const s = saved as Record<string, unknown>;
  switch (content.type) {
    case "parsons": {
      const n = content.lines.length;
      const order = Array.isArray(s.order) ? s.order : [];
      const valid =
        order.length === n &&
        order.every((x) => Number.isInteger(x) && (x as number) >= 0 && (x as number) < n) &&
        new Set(order).size === n;
      if (!valid) return empty;
      const indent = Array.isArray(s.indent) ? s.indent : [];
      return {
        order: order as number[],
        indent: order.map((_, k) => (Number.isInteger(indent[k]) ? Math.max(0, Math.min(10, indent[k] as number)) : 0)),
      };
    }
    case "fill_blank": {
      const given = strings(s.blanks);
      return { blanks: (empty as FillBlankAnswer).blanks.map((_, i) => given[i] ?? "") };
    }
    case "predict_output":
      return { output: typeof s.output === "string" ? s.output : "" };
    case "find_bug": {
      const lines = Array.isArray(s.lines) ? s.lines : [];
      return {
        lines: lines.filter(
          (x): x is number => Number.isInteger(x) && (x as number) >= 1 && (x as number) <= content.lines.length,
        ),
      };
    }
  }
}

/** Whether the student has done anything yet (for the "answered" dot). */
export function isAnswered(content: LogicContent, answer: LogicAnswer): boolean {
  return JSON.stringify(answer) !== JSON.stringify(emptyAnswer(content));
}

/** Moves one Parsons block (and its indentation) from position `from` to `to`. */
export function moveBlock(answer: ParsonsAnswer, from: number, to: number): ParsonsAnswer {
  if (from === to || from < 0 || to < 0 || from >= answer.order.length || to >= answer.order.length) return answer;
  const order = [...answer.order];
  const indent = [...answer.indent];
  const [o] = order.splice(from, 1);
  const [d] = indent.splice(from, 1);
  order.splice(to, 0, o);
  indent.splice(to, 0, d);
  return { order, indent };
}

export function setIndent(answer: ParsonsAnswer, position: number, delta: number): ParsonsAnswer {
  const indent = [...answer.indent];
  indent[position] = Math.max(0, Math.min(10, (indent[position] ?? 0) + delta));
  return { order: answer.order, indent };
}

export function toggleLine(answer: FindBugAnswer, line: number): FindBugAnswer {
  const has = answer.lines.includes(line);
  return { lines: has ? answer.lines.filter((l) => l !== line) : [...answer.lines, line].sort((a, b) => a - b) };
}
