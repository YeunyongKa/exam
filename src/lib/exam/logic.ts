/**
 * Questions answered in the browser without running code (pure helpers, no
 * I/O, unit-tested): the general types for any subject (multiple choice,
 * true/false, short answer, essay) and the code-reading types (Parsons,
 * fill-in code, predict output, find the bug). The teacher's input is turned
 * into two parts:
 *
 *   content    what students see (stored on examination_questions.content)
 *   answerKey  the answer (stored in question_answer_keys, teachers only)
 *
 * The database grades answers itself (private.grade_logic_answer); the JSON
 * shapes here must match what that function reads. Essays are the exception:
 * the teacher gives their score.
 */

export const LOGIC_TYPES = [
  "multiple_choice",
  "true_false",
  "short_answer",
  "essay",
  "parsons",
  "fill_blank",
  "predict_output",
  "find_bug",
] as const;
export type LogicType = (typeof LOGIC_TYPES)[number];
export type QuestionType = "code" | LogicType;

/** Question types for any subject. */
export const GENERAL_TYPES = ["multiple_choice", "true_false", "short_answer", "essay"] as const satisfies readonly LogicType[];
/** Question types about program code (programming courses). */
export const PROGRAMMING_TYPES = ["code", "parsons", "fill_blank", "predict_output", "find_bug"] as const satisfies readonly QuestionType[];

export function isLogicType(t: unknown): t is LogicType {
  return typeof t === "string" && (LOGIC_TYPES as readonly string[]).includes(t);
}

export function isProgrammingType(t: unknown): boolean {
  return typeof t === "string" && (PROGRAMMING_TYPES as readonly string[]).includes(t);
}

/** Types the teacher grades by hand (no automatic score). */
export function isManualType(t: unknown): t is "essay" {
  return t === "essay";
}

export const MAX_LOGIC_LINES = 80;
export const MAX_LOGIC_SOURCE = 20_000;
export const MAX_BLANKS = 30;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 10;
export const MAX_OPTION_LENGTH = 2000;
/** Separates accepted answers inside a blank: {{i < n ||| i <= n - 1}} */
export const BLANK_ALTERNATIVE = "|||";
export const MAX_SHORT_ANSWERS = 20;
export const MAX_SHORT_ANSWER_LENGTH = 500;
/** What a student can type in a short-answer box. */
export const SHORT_ANSWER_INPUT_LENGTH = 1000;
export const ESSAY_DEFAULT_LENGTH = 5000;
export const ESSAY_MIN_LENGTH = 100;
export const ESSAY_MAX_LENGTH = 20_000;

// --- Student-visible content -------------------------------------------------
export type ParsonsContent = { language: string; lines: string[]; indent: boolean };
export type FillBlankContent = { language: string; parts: string[]; widths: number[] };
export type PredictOutputContent = { language: string; code: string };
export type FindBugContent = { language: string; lines: string[]; bug_count?: number };
export type ChoiceOption = { id: string; text: string };
export type MultipleChoiceContent = { language: string; options: ChoiceOption[]; multiple: boolean; shuffle: boolean };
export type TrueFalseContent = { language: string };
export type ShortAnswerContent = { language: string };
export type EssayContent = { language: string; max_length: number };

export type LogicContent =
  | ({ type: "parsons" } & ParsonsContent)
  | ({ type: "fill_blank" } & FillBlankContent)
  | ({ type: "predict_output" } & PredictOutputContent)
  | ({ type: "find_bug" } & FindBugContent)
  | ({ type: "multiple_choice" } & MultipleChoiceContent)
  | ({ type: "true_false" } & TrueFalseContent)
  | ({ type: "short_answer" } & ShortAnswerContent)
  | ({ type: "essay" } & EssayContent);

// --- Answers ---------------------------------------------------------------------
export type ParsonsAnswer = { order: number[]; indent: number[] };
export type FillBlankAnswer = { blanks: string[] };
export type PredictOutputAnswer = { output: string };
export type FindBugAnswer = { lines: number[] };
export type MultipleChoiceAnswer = { selected: string[] };
export type TrueFalseAnswer = { value: boolean | null };
/** Short answer and essay. */
export type TextAnswer = { text: string };
export type LogicAnswer =
  | ParsonsAnswer
  | FillBlankAnswer
  | PredictOutputAnswer
  | FindBugAnswer
  | MultipleChoiceAnswer
  | TrueFalseAnswer
  | TextAnswer;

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
  /** Multiple choice: option texts, indexes of the correct ones, settings. */
  options?: string[];
  correctOptions?: number[];
  multipleAnswers?: boolean;
  shuffleOptions?: boolean;
  /** True/false: the right answer. */
  trueFalseAnswer?: boolean | null;
  /** Short answer: accepted answers, and how far off a number may be. */
  shortAnswers?: string[];
  tolerance?: number | null;
  /** Essay: longest answer (characters) and notes for grading (teachers only). */
  essayMaxLength?: number;
  essayGuide?: string;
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
/**
 * Parsons blocks of the correct code: `shown` is what a block displays,
 * `key` the answer key (with indentation: "level:line").
 */
export function parsonsKey(source: string, indent: boolean): { shown: string[]; key: string[]; levels: number[] } {
  const raw = codeLines(source).filter((l) => l.trim() !== "");
  const levels = indentLevels(raw);
  const shown = indent ? raw.map((l) => l.trim()) : raw;
  const key = shown.map((l, i) => (indent ? `${levels[i]}:${l}` : l));
  return { shown, key, levels };
}

export function buildParsons(a: LogicAuthoring, random: () => number = Math.random): BuildResult {
  const { shown, key, levels } = parsonsKey(a.source, a.parsonsIndent);
  if (shown.length < 2) return fail("source", "logic_need_two_lines");
  if (shown.length > MAX_LOGIC_LINES) return fail("source", "logic_too_many_lines");
  const raw = shown;
  const token = (i: number, level: number) => (a.parsonsIndent ? `${level}:${shown[i]}` : shown[i]);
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

/** Option ids: a, b, c... by position (the key is rebuilt on every save). */
export function optionId(index: number): string {
  return String.fromCharCode(97 + index);
}

/**
 * Multiple choice: options keep the teacher's order in the stored content;
 * with `shuffle` each student sees them in their own order (display only,
 * answers are option ids).
 */
export function buildMultipleChoice(a: LogicAuthoring): BuildResult {
  const texts = (a.options ?? []).map((o) => normalizeNewlines(o).replace(/\s+$/, ""));
  const kept: { text: string; correct: boolean }[] = [];
  texts.forEach((text, i) => {
    if (text.trim() !== "") kept.push({ text, correct: (a.correctOptions ?? []).includes(i) });
  });
  if (kept.length < MIN_OPTIONS) return fail("options", "choice_need_two_options");
  if (kept.length > MAX_OPTIONS) return fail("options", "choice_too_many_options");
  if (kept.some((o) => o.text.length > MAX_OPTION_LENGTH)) return fail("options", "too_long");
  if (new Set(kept.map((o) => o.text.trim())).size !== kept.length) return fail("options", "choice_duplicate_options");
  const correct = kept.flatMap((o, i) => (o.correct ? [optionId(i)] : []));
  if (correct.length === 0) return fail("options", "choice_no_correct");
  if (!a.multipleAnswers && correct.length > 1) return fail("options", "choice_single_needs_one");
  return {
    ok: true,
    content: {
      language: a.language,
      options: kept.map((o, i) => ({ id: optionId(i), text: o.text })),
      multiple: Boolean(a.multipleAnswers),
      shuffle: Boolean(a.shuffleOptions),
    },
    answerKey: { correct },
  };
}

/** A small deterministic generator, so a student always sees the same order. */
export function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Display order of the options for one student. */
export function optionOrder(content: MultipleChoiceContent, seed: string): ChoiceOption[] {
  return content.shuffle ? shuffled(content.options, seededRandom(seed)) : content.options;
}

/** "3.14", "-2", "1,000", "6.02e23" as a number (same rule as private.parse_number). */
export function parseNumber(text: string): number | null {
  const v = text.replace(/[\s,]/g, "");
  if (v.length === 0 || v.length > 40 || !/^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]{1,2})?$/.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function buildTrueFalse(a: LogicAuthoring): BuildResult {
  if (typeof a.trueFalseAnswer !== "boolean") return fail("trueFalseAnswer", "true_false_pick");
  return { ok: true, content: {}, answerKey: { correct: a.trueFalseAnswer } };
}

/** One accepted answer per line; blank lines and repeats are dropped. */
export function shortAnswerList(text: string): string[] {
  return [
    ...new Set(
      normalizeNewlines(text)
        .split("\n")
        .map((s) => s.trim().replace(/\s+/g, " "))
        .filter((s) => s !== ""),
    ),
  ];
}

export function buildShortAnswer(a: LogicAuthoring): BuildResult {
  const answers = [...new Set((a.shortAnswers ?? []).map((s) => s.trim().replace(/\s+/g, " ")).filter((s) => s !== ""))];
  if (answers.length === 0) return fail("shortAnswers", "short_no_answers");
  if (answers.length > MAX_SHORT_ANSWERS) return fail("shortAnswers", "short_too_many");
  if (answers.some((s) => s.length > MAX_SHORT_ANSWER_LENGTH)) return fail("shortAnswers", "too_long");
  const tolerance = a.tolerance ?? null;
  if (tolerance !== null) {
    if (!Number.isFinite(tolerance) || tolerance < 0) return fail("tolerance", "invalid_number");
    if (!answers.some((s) => parseNumber(s) !== null)) return fail("tolerance", "short_tolerance_needs_number");
  }
  return {
    ok: true,
    content: {},
    answerKey: {
      answers,
      ignore_case: a.ignoreCase,
      ignore_whitespace: a.ignoreWhitespace,
      tolerance,
    },
  };
}

export function buildEssay(a: LogicAuthoring): BuildResult {
  const max = a.essayMaxLength ?? ESSAY_DEFAULT_LENGTH;
  if (!Number.isInteger(max) || max < ESSAY_MIN_LENGTH || max > ESSAY_MAX_LENGTH) {
    return fail("essayMaxLength", "essay_length_range");
  }
  const guide = normalizeNewlines(a.essayGuide ?? "").trim();
  if (guide.length > MAX_LOGIC_SOURCE) return fail("essayGuide", "too_long");
  return { ok: true, content: { max_length: max }, answerKey: { guide } };
}

export function buildLogicQuestion(a: LogicAuthoring, random?: () => number): BuildResult {
  if (normalizeNewlines(a.source).length > MAX_LOGIC_SOURCE) return fail("source", "too_long");
  switch (a.type) {
    case "multiple_choice":
      return buildMultipleChoice(a);
    case "true_false":
      return buildTrueFalse(a);
    case "short_answer":
      return buildShortAnswer(a);
    case "essay":
      return buildEssay(a);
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
    ignoreWhitespace: type === "short_answer" ? k.ignore_whitespace === true : k.ignore_whitespace !== false,
    expectedOutputs: Array.isArray(k.outputs) ? k.outputs.filter((o): o is string => typeof o === "string") : [],
    bugLines: nums(k.lines),
    revealBugCount: typeof c.bug_count === "number",
    ...(type === "multiple_choice"
      ? (() => {
          const opts = Array.isArray(c.options) ? (c.options as { id?: unknown; text?: unknown }[]) : [];
          const correct = Array.isArray(k.correct) ? k.correct : [];
          return {
            options: opts.map((o) => str(o?.text)),
            correctOptions: opts.flatMap((o, i) => (correct.includes(o?.id) ? [i] : [])),
            multipleAnswers: c.multiple === true,
            shuffleOptions: c.shuffle === true,
          };
        })()
      : {}),
    ...(type === "true_false" ? { trueFalseAnswer: typeof k.correct === "boolean" ? k.correct : null } : {}),
    ...(type === "short_answer"
      ? {
          shortAnswers: Array.isArray(k.answers) ? k.answers.filter((s): s is string => typeof s === "string") : [],
          tolerance: typeof k.tolerance === "number" ? k.tolerance : null,
        }
      : {}),
    ...(type === "essay"
      ? {
          essayMaxLength: typeof c.max_length === "number" ? c.max_length : ESSAY_DEFAULT_LENGTH,
          essayGuide: str(k.guide),
        }
      : {}),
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
    case "multiple_choice": {
      const options = Array.isArray(c.options)
        ? (c.options as unknown[]).flatMap((o) => {
            const r = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
            return typeof r.id === "string" ? [{ id: r.id, text: typeof r.text === "string" ? r.text : "" }] : [];
          })
        : [];
      return { type, language, options, multiple: c.multiple === true, shuffle: c.shuffle === true };
    }
    case "true_false":
    case "short_answer":
      return { type, language };
    case "essay": {
      const max = typeof c.max_length === "number" && c.max_length > 0 ? Math.min(ESSAY_MAX_LENGTH, c.max_length) : ESSAY_DEFAULT_LENGTH;
      return { type, language, max_length: max };
    }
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
    case "multiple_choice":
      return { selected: [] };
    case "true_false":
      return { value: null };
    case "short_answer":
    case "essay":
      return { text: "" };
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
    case "multiple_choice": {
      const ids = new Set(content.options.map((o) => o.id));
      const sel = Array.isArray(s.selected) ? s.selected.filter((x): x is string => typeof x === "string" && ids.has(x)) : [];
      return { selected: content.multiple ? [...new Set(sel)].sort() : sel.slice(0, 1) };
    }
    case "true_false":
      return { value: typeof s.value === "boolean" ? s.value : null };
    case "short_answer":
      return { text: typeof s.text === "string" ? s.text.slice(0, SHORT_ANSWER_INPUT_LENGTH) : "" };
    case "essay":
      return { text: typeof s.text === "string" ? s.text.slice(0, content.max_length) : "" };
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
  if (content.type === "short_answer" || content.type === "essay") return (answer as TextAnswer).text.trim() !== "";
  return JSON.stringify(answer) !== JSON.stringify(emptyAnswer(content));
}

/** Words in an essay (Thai has no spaces between words, so characters are shown too). */
export function countWords(text: string): number {
  return text.trim() === "" ? 0 : text.trim().split(/\s+/).length;
}

/**
 * Images in question text: "![alt](/api/exam-image/<exam>/<file>)". Option
 * texts are shown as plain text, so images in them are found with this and
 * drawn separately.
 */
export const EXAM_IMAGE_PREFIX = "/api/exam-image/";
const IMAGE_MARK = /!\[([^\]\n]{0,200})\]\((\/api\/exam-image\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(?:png|jpe?g|gif|webp))\)/g;

export type TextPiece = { kind: "text"; text: string } | { kind: "image"; alt: string; src: string };

export function splitImages(text: string): TextPiece[] {
  const pieces: TextPiece[] = [];
  let last = 0;
  for (const m of text.matchAll(IMAGE_MARK)) {
    const at = m.index ?? 0;
    if (at > last) pieces.push({ kind: "text", text: text.slice(last, at) });
    pieces.push({ kind: "image", alt: m[1], src: m[2] });
    last = at + m[0].length;
  }
  if (last < text.length) pieces.push({ kind: "text", text: text.slice(last) });
  return pieces;
}

/** Markdown that shows an uploaded image. */
export function imageMarkdown(path: string, alt = "image"): string {
  return `![${alt.replace(/[\[\]\n]/g, " ").slice(0, 100)}](${EXAM_IMAGE_PREFIX}${path})`;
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

/** Picks or unpicks an option (one only, unless several answers are allowed). */
export function toggleOption(answer: MultipleChoiceAnswer, id: string, multiple: boolean): MultipleChoiceAnswer {
  if (!multiple) return { selected: [id] };
  const has = answer.selected.includes(id);
  return { selected: has ? answer.selected.filter((x) => x !== id) : [...answer.selected, id].sort() };
}
