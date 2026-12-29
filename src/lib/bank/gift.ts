/**
 * Moodle GIFT import (pure, no I/O, unit-tested).
 *
 * Reads a GIFT text file (what Moodle's "Export questions → GIFT format"
 * writes) and turns each question into the same teacher input the question
 * form uses (LogicAuthoring), checked with buildLogicQuestion, so an imported
 * question is exactly as valid as one typed in by hand.
 *
 * Supported: multiple choice (one answer, or several with % weights),
 * true/false, short answer (several accepted answers), numeric (value:
 * tolerance, min..max), essay, "missing word" (answer in the middle of the
 * text), ::titles::, $CATEGORY: lines, // comments, [html]/[markdown]/
 * [plain]/[moodle] text formats, escapes (\~ \= \# \{ \} \: \\ \n), Thai and
 * any other UTF-8 text.
 *
 * Not supported, reported per question: matching (->), description-only
 * items, partial credit on single-answer and short-answer questions (only
 * 100 % answers are kept), embedded Moodle files (@@PLUGINFILE@@).
 */
import { fenceCode } from "@/lib/markdown/code-blocks";
import { buildLogicQuestion, ESSAY_DEFAULT_LENGTH, type LogicAuthoring } from "@/lib/exam/logic";
import type { Difficulty } from "@/lib/exam/randomize";

export const GIFT_MAX_TEXT = 3_000_000;
export const GIFT_MAX_QUESTIONS = 1000;

export type GiftType = "multiple_choice" | "true_false" | "short_answer" | "essay";

/** Problems with one question. Codes are translated in the UI (dict.bank.gift). */
export type GiftIssue =
  | "matching"
  | "description_only"
  | "unclosed_brace"
  | "no_answers"
  | "no_correct"
  | "several_correct_single"
  | "bad_numeric"
  | "partial_credit_dropped"
  | "weights_simplified"
  | "feedback_dropped"
  | "wildcard"
  | "images_dropped"
  | "html_converted"
  | "title_trimmed"
  | `invalid:${string}`;

export type GiftQuestion = {
  /** 1-based position in the file, counting every item. */
  index: number;
  /** First line of the item in the file (1-based). */
  line: number;
  category: string | null;
  /** From the last part of $CATEGORY ("…/ง่าย"), when it names a level. */
  difficulty: Difficulty | null;
  title: string;
  description: string;
  status: "ok" | "skipped";
  type: GiftType | null;
  /** For status "ok": input for buildLogicQuestion (without max score). */
  authoring: LogicAuthoring | null;
  /** Why it was skipped. */
  reason: GiftIssue | null;
  /** Imported, but something was changed or left out. */
  warnings: GiftIssue[];
  /** The start of the original text, for the preview. */
  excerpt: string;
};

export type GiftResult = {
  questions: GiftQuestion[];
  categories: string[];
  tooMany: boolean;
};

// --- Escapes -------------------------------------------------------------------
// Escaped special characters become private-use characters while parsing, and
// are turned back at the end.
const ESC: Record<string, string> = {
  "\\": "",
  "~": "",
  "=": "",
  "#": "",
  "{": "",
  "}": "",
  ":": "",
  "%": "",
  "-": "",
  ">": "",
};
const UNESC: Record<string, string> = Object.fromEntries(Object.entries(ESC).map(([k, v]) => [v, k]));

function protect(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && i + 1 < s.length) {
      const n = s[i + 1];
      if (n in ESC) {
        out += ESC[n];
        i++;
        continue;
      }
      if (n === "n") {
        out += "\n";
        i++;
        continue;
      }
    }
    out += c;
  }
  return out;
}

function restore(s: string): string {
  return s.replace(/[-]/g, (c) => UNESC[c] ?? c);
}

// --- Text formats ------------------------------------------------------------------
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function htmlToText(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    // Block elements end a line; a <pre> or list also starts on its own line.
    .replace(/<\s*\/\s*(p|div|li|h[1-6]|tr|pre|blockquote|ul|ol|table)\s*>/gi, "\n")
    .replace(/<\s*(pre|blockquote|ul|ol|table)\b[^>]*>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "• ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Plain text for the Markdown description: line breaks stay line breaks. */
function textToMarkdown(text: string): string {
  return text
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .join("  \n")
    .replace(/(  \n){2,}/g, "\n\n")
    .trim();
}

type Format = "moodle" | "html" | "markdown" | "plain";

function takeFormat(s: string): { format: Format; rest: string } {
  const m = /^\s*\[(moodle|html|markdown|plain)\]/i.exec(s);
  if (!m) return { format: "moodle", rest: s };
  return { format: m[1].toLowerCase() as Format, rest: s.slice(m[0].length) };
}

const HAS_TAGS = /<\s*\/?\s*(p|br|div|span|b|strong|i|em|u|img|ul|ol|li|table|sub|sup|h[1-6])\b[^>]*>/i;

// --- Splitting the file ----------------------------------------------------------
type Block = { line: number; text: string };

function blocks(text: string): Block[] {
  const lines = text.split("\n");
  const out: Block[] = [];
  let cur: string[] = [];
  let start = 0;
  // A blank line ends a question, unless it is inside the { answers }.
  let depth = 0;
  lines.forEach((raw, i) => {
    const isComment = /^\s*\/\//.test(raw);
    if (raw.trim() === "" && depth === 0) {
      if (cur.length > 0) out.push({ line: start + 1, text: cur.join("\n") });
      cur = [];
      return;
    }
    if (isComment) return;
    if (cur.length === 0) start = i;
    cur.push(raw);
    const p = protect(raw);
    for (const c of p) {
      if (c === "{") depth++;
      else if (c === "}") depth = Math.max(0, depth - 1);
    }
  });
  if (cur.length > 0) out.push({ line: start + 1, text: cur.join("\n") });
  return out;
}

/** "$course$/top/Default for CS101/บทที่ 1" → "Default for CS101/บทที่ 1" */
export function cleanCategory(raw: string): string | null {
  let c = raw.trim().replace(/^\$[a-z0-9]*\$\/?/i, "");
  c = c.replace(/^top(\/|$)/i, "");
  const parts = c
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
  // Moodle's automatic course category ("Default for 269101", "ค่าเริ่มต้นสำหรับ ...")
  // says nothing when there are sub-categories under it.
  if (parts.length > 1 && /^(default for|ค่าเริ่มต้นสำหรับ|ค่าเริ่มต้นของ)\s/i.test(parts[0])) parts.shift();
  c = parts.join("/");
  return c ? c.slice(0, 300) : null;
}

const LEVEL_WORDS: [RegExp, Difficulty][] = [
  [/^(ระดับ\s*)?(ง่าย(มาก)?|ค่อนข้างง่าย)$|^(very\s+)?easy$/i, "easy"],
  [/^(ระดับ\s*)?(ปานกลาง|กลาง)$|^(medium|moderate|normal|intermediate)$/i, "medium"],
  [/^(ระดับ\s*)?(ยาก(มาก)?|ค่อนข้างยาก)$|^(very\s+)?(hard|difficult)$/i, "hard"],
];

/** "MIS/บทที่ 2/ง่าย" → category "MIS/บทที่ 2", difficulty "easy". */
export function splitDifficulty(category: string | null): { category: string | null; difficulty: Difficulty | null } {
  if (!category) return { category, difficulty: null };
  const parts = category.split("/");
  const last = parts[parts.length - 1].trim();
  const hit = LEVEL_WORDS.find(([re]) => re.test(last));
  if (!hit) return { category, difficulty: null };
  parts.pop();
  return { category: parts.length ? parts.join("/") : null, difficulty: hit[1] };
}

// --- Answers ------------------------------------------------------------------------
type Answer = { mark: "=" | "~"; weight: number | null; text: string; feedback: boolean };

/** Splits "=a#fb ~%50%b ~c" (already protected) into answers. */
function splitAnswers(s: string): Answer[] {
  const out: Answer[] = [];
  const re = /([=~])([^=~]*)/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    let body = m[2];
    let weight: number | null = null;
    const w = /^\s*%(-?[0-9]+(?:\.[0-9]+)?)%/.exec(body);
    if (w) {
      weight = Number(w[1]);
      body = body.slice(w[0].length);
    }
    const hash = body.indexOf("#");
    const feedback = hash >= 0 && body.slice(hash + 1).trim() !== "";
    if (hash >= 0) body = body.slice(0, hash);
    out.push({ mark: m[1] as "=" | "~", weight, text: body.trim(), feedback });
  }
  return out;
}

/** "####general feedback" at the end of the answers. */
function splitGeneralFeedback(s: string): { answers: string; general: string } {
  const i = s.indexOf("####");
  return i < 0 ? { answers: s, general: "" } : { answers: s.slice(0, i), general: s.slice(i + 4) };
}

function niceNumber(n: number): string {
  return String(Number(n.toPrecision(12)));
}

/** One numeric answer: "3.14:0.01", "1..5" or "42". */
function numericValue(s: string): { value: number; tolerance: number } | null {
  const t = s.trim();
  const range = /^(-?[0-9.eE+-]+)\s*\.\.\s*(-?[0-9.eE+-]+)$/.exec(t);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    return { value: (lo + hi) / 2, tolerance: (hi - lo) / 2 };
  }
  const [v, tol] = t.split(":");
  const value = Number(v);
  const tolerance = tol === undefined ? 0 : Number(tol);
  if (v.trim() === "" || !Number.isFinite(value) || !Number.isFinite(tolerance)) return null;
  return { value, tolerance: Math.abs(tolerance) };
}

// --- One question -----------------------------------------------------------------------
const base = (): LogicAuthoring => ({
  type: "multiple_choice",
  language: "",
  source: "",
  parsonsIndent: false,
  ignoreCase: true,
  ignoreWhitespace: false,
  expectedOutputs: [],
  bugLines: [],
  revealBugCount: false,
});

function parseQuestion(
  text: string,
  index: number,
  line: number,
  category: string | null,
  difficulty: Difficulty | null,
): GiftQuestion {
  const excerpt = text.slice(0, 300);
  const warnings = new Set<GiftIssue>();
  const result = (
    status: "ok" | "skipped",
    fields: Partial<Pick<GiftQuestion, "title" | "description" | "type" | "authoring" | "reason">>,
  ): GiftQuestion => ({
    index,
    line,
    category,
    difficulty,
    title: fields.title ?? "",
    description: fields.description ?? "",
    status,
    type: fields.type ?? null,
    authoring: fields.authoring ?? null,
    reason: fields.reason ?? null,
    warnings: [...warnings],
    excerpt,
  });

  let s = protect(text);

  // ::title::
  let title = "";
  const t = /^\s*::([\s\S]*?)::/.exec(s);
  if (t) {
    title = restore(t[1]).trim();
    s = s.slice(t[0].length);
  }

  const { format, rest } = takeFormat(s);
  s = rest;
  const asText = (x: string) => {
    const r = restore(x);
    if (format === "html" || (format === "moodle" && HAS_TAGS.test(r))) {
      if (/<\s*img\b/i.test(r)) warnings.add("images_dropped");
      if (format === "moodle") warnings.add("html_converted");
      return htmlToText(r);
    }
    return r.trim();
  };

  const open = s.indexOf("{");
  if (open < 0) {
    const d = asText(s);
    return result("skipped", { title: title || d.slice(0, 80), description: d, reason: "description_only" });
  }
  const close = s.indexOf("}", open + 1);
  if (close < 0) {
    return result("skipped", { title: title || asText(s.slice(0, open)).slice(0, 80), reason: "unclosed_brace" });
  }

  const before = s.slice(0, open);
  const after = s.slice(close + 1);
  const inner = s.slice(open + 1, close);
  const blank = "\\_\\_\\_\\_\\_\\_\\_\\_";
  let plain = asText(before);
  // Program code in the question goes into a code block, keeping its indentation.
  let description = fenceCode(textToMarkdown(plain));
  if (after.trim() !== "") {
    const tail = asText(after);
    plain = `${plain} ________ ${tail}`;
    description = `${textToMarkdown(asText(before))} ${blank} ${textToMarkdown(tail)}`.trim();
  }
  if (/@@PLUGINFILE@@/.test(restore(text))) warnings.add("images_dropped");

  if (!title) title = plain.replace(/\s+/g, " ").trim().slice(0, 80) || `GIFT ${index}`;
  if (title.length > 200) {
    title = title.slice(0, 200);
    warnings.add("title_trimmed");
  }

  const { answers: answerPart, general } = splitGeneralFeedback(inner);
  const body = answerPart.trim();
  // Essays keep the general feedback as grading notes; elsewhere it is dropped.
  if (general.trim() !== "" && body !== "") warnings.add("feedback_dropped");
  const fields = { title, description };

  const finish = (type: GiftType, authoring: LogicAuthoring) => {
    const built = buildLogicQuestion(authoring);
    if (!built.ok) return result("skipped", { ...fields, type, reason: `invalid:${built.error}` });
    return result("ok", { ...fields, type, authoring });
  };

  // Essay: {}
  if (body === "") {
    return finish("essay", {
      ...base(),
      type: "essay",
      essayMaxLength: ESSAY_DEFAULT_LENGTH,
      // The general feedback is the closest thing to a grading guide.
      essayGuide: general.trim() ? asText(general) : "",
    });
  }

  // True/false: {T} {TRUE} {F#feedback} {FALSE#wrong#right}
  const tf = /^(T|TRUE|F|FALSE)\s*(#[\s\S]*)?$/i.exec(body);
  if (tf) {
    if (tf[2] && tf[2].replace(/#/g, "").trim() !== "") warnings.add("feedback_dropped");
    return finish("true_false", { ...base(), type: "true_false", trueFalseAnswer: tf[1].toUpperCase().startsWith("T") });
  }

  // Numeric: {#3.14:0.01} {#1..5} {#=3.14:0.01 =%50%3:0.5}
  if (body.startsWith("#")) {
    const n = body.slice(1).trim();
    const items = /^[=~]/.test(n)
      ? splitAnswers(n)
      : [{ mark: "=" as const, weight: null, text: n.split("#")[0], feedback: n.includes("#") }];
    const values: { value: number; tolerance: number }[] = [];
    for (const a of items) {
      if (a.feedback) warnings.add("feedback_dropped");
      if (a.mark === "~" || (a.weight !== null && a.weight < 100)) {
        if (a.mark === "=") warnings.add("partial_credit_dropped");
        continue;
      }
      const v = numericValue(a.text);
      if (!v) return result("skipped", { ...fields, type: "short_answer", reason: "bad_numeric" });
      values.push(v);
    }
    if (values.length === 0) return result("skipped", { ...fields, type: "short_answer", reason: "no_correct" });
    const tolerances = [...new Set(values.map((v) => v.tolerance))];
    if (tolerances.length > 1) warnings.add("weights_simplified");
    return finish("short_answer", {
      ...base(),
      type: "short_answer",
      shortAnswers: [...new Set(values.map((v) => niceNumber(v.value)))],
      // One tolerance per question here: the largest one given.
      tolerance: Math.max(...tolerances),
    });
  }

  const answers = splitAnswers(body);
  if (answers.length === 0) return result("skipped", { ...fields, reason: "no_answers" });

  // Matching: {=a -> 1 =b -> 2}
  if (answers.every((a) => a.mark === "=") && answers.some((a) => a.text.includes("->"))) {
    return result("skipped", { ...fields, reason: "matching" });
  }
  if (answers.some((a) => a.feedback)) warnings.add("feedback_dropped");

  const answerText = (a: Answer) => asText(a.text);

  // Short answer: only "=" answers.
  if (answers.every((a) => a.mark === "=")) {
    const full = answers.filter((a) => a.weight === null || a.weight >= 100);
    if (full.length < answers.length) warnings.add("partial_credit_dropped");
    if (full.length === 0) return result("skipped", { ...fields, type: "short_answer", reason: "no_correct" });
    const list = full.map(answerText);
    if (list.some((x) => x.includes("*"))) warnings.add("wildcard");
    return finish("short_answer", {
      ...base(),
      type: "short_answer",
      shortAnswers: list,
      tolerance: null,
      ignoreCase: true,
    });
  }

  // Multiple choice.
  const options = answers.map(answerText);
  const right = answers.flatMap((a, i) => (a.mark === "=" || (a.weight !== null && a.weight > 0) ? [i] : []));
  const exact = answers.filter((a) => a.mark === "=");
  if (exact.length > 0) {
    // One answer: "=" is the right one; "~%50%" partial answers count as wrong.
    if (exact.length > 1) return result("skipped", { ...fields, type: "multiple_choice", reason: "several_correct_single" });
    if (answers.some((a) => a.mark === "~" && a.weight !== null && a.weight > 0)) warnings.add("partial_credit_dropped");
    return finish("multiple_choice", {
      ...base(),
      type: "multiple_choice",
      options,
      correctOptions: answers.flatMap((a, i) => (a.mark === "=" ? [i] : [])),
      multipleAnswers: false,
      shuffleOptions: true,
    });
  }
  // Several answers: every "~%w%" with w > 0 is right.
  if (right.length === 0) return result("skipped", { ...fields, type: "multiple_choice", reason: "no_correct" });
  const positive = answers.filter((a) => a.weight !== null && a.weight > 0).map((a) => a.weight as number);
  const even = positive.every((w) => Math.abs(w - 100 / positive.length) < 1);
  if (!even) warnings.add("weights_simplified");
  return finish("multiple_choice", {
    ...base(),
    type: "multiple_choice",
    options,
    correctOptions: right,
    multipleAnswers: true,
    shuffleOptions: true,
  });
}

// --- The whole file -----------------------------------------------------------------------
export function parseGift(input: string): GiftResult {
  const text = input.replace(/^﻿/, "").replace(/\r\n?/g, "\n").slice(0, GIFT_MAX_TEXT);
  const questions: GiftQuestion[] = [];
  const categories: string[] = [];
  let category: string | null = null;
  let difficulty: Difficulty | null = null;
  let tooMany = false;

  for (const b of blocks(text)) {
    let body = b.text;
    let line = b.line;
    // "$CATEGORY: path" lines (usually a block of their own).
    for (;;) {
      const m = /^\s*\$CATEGORY:\s*(.*)(\n|$)/i.exec(body);
      if (!m) break;
      ({ category, difficulty } = splitDifficulty(cleanCategory(m[1])));
      if (category && !categories.includes(category)) categories.push(category);
      body = body.slice(m[0].length);
      line++;
    }
    if (body.trim() === "") continue;
    if (questions.length >= GIFT_MAX_QUESTIONS) {
      tooMany = true;
      break;
    }
    questions.push(parseQuestion(body, questions.length + 1, line, category, difficulty));
  }
  return { questions, categories, tooMany };
}

/** Text of an uploaded file: UTF-8 (with or without BOM); old Thai files in Windows-874. */
export function decodeGiftBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("windows-874").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}
