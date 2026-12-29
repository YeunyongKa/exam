/**
 * Finds program code written as plain lines in a question (typical of
 * questions imported from Moodle) and puts it in a Markdown code block, so it
 * is shown in a fixed-width font with its indentation. Markdown itself drops
 * the spaces at the start of an ordinary line, which flattens Python code.
 *
 * It is careful not to turn ordinary text into code: a block needs at least
 * two lines that clearly look like code, a line with Thai outside quotes or
 * comments is never code, and text already in a code block is left alone.
 */

type Kind = "blank" | "strong" | "weak" | "indent" | "text";

const THAI = /[\u0E00-\u0E7F]/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The line without string literals and without a trailing comment. */
function codePart(t: string): string {
  const noStrings = t
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");
  return noStrings.replace(/\s(#|\/\/).*$/, "").replace(/^(#(?!include|define)|\/\/).*$/, "");
}

const STRONG: RegExp[] = [
  // Block openers: for/while/if ... ending in ":" (Python) or "{" (C, Java, JavaScript).
  /^(for|while|if|elif|else if|switch|def|class|try|except|catch|with|do|function|async def)\b.*[:{]$/,
  /^(else|try|finally|do)\s*[:{]?$/,
  /^}\s*(else|catch|finally|while)\b.*$/,
  // Statements that start with a keyword or a well-known call.
  /^(return|break|continue|pass|raise|throw|import|from \S+ import|#include|#define|using namespace|package)\b/,
  /^(print|printf|println|puts|input|scanf|cout|cin|echo|console\.log|System\.out\.print\w*|len|range)\s*(\(|<<|>>)/,
  /^(public|private|protected|static|final|const|let|var|int|long|short|float|double|char|bool|boolean|void|String|auto|unsigned)\s+[\w<>[\]*&]+/,
  // Assignment: total = 0, x += 1, a[i] = b, self.n = 3 (not ==).
  /^[A-Za-z_$][\w$.]*(\[[^\]]*\])*\s*(\+|-|\*|\/|%|\/\/|\*\*|&|\||\^|<<|>>)?=(?!=)\s*\S/,
  // A call on its own: foo(3), obj.run();
  /^[A-Za-z_$][\w$.]*\s*\(.*\)\s*;?$/,
  // C-like statement ends or braces.
  /;$/,
  /^[{}]+;?$/,
];

function classify(line: string): Kind {
  const t = line.replace(/\u00a0/g, " ").trim();
  if (t === "") return "blank";
  const code = codePart(t).trim();
  // A comment line (# ..., // ...) belongs to code around it, whatever its language.
  if (code === "") return /^(#|\/\/|\/\*|\*)/.test(t) ? "weak" : "text";
  if (THAI.test(code)) return "text";
  // A sentence ("What is printed?") is not code.
  if (/[?]$/.test(code) && !/[=(){}[\]]/.test(code)) return "text";
  if (STRONG.some((r) => r.test(code))) return "strong";
  if (/^[\s\u00a0]/.test(line)) return "indent";
  return "text";
}

/** Where Thai text starts outside quotes and comments, or -1. */
function thaiStart(line: string): number {
  let quote = "";
  for (let k = 0; k < line.length; k++) {
    const ch = line[k];
    if (quote) {
      if (ch === "\\") k++;
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "#" || (ch === "/" && line[k + 1] === "/")) return -1;
    else if (THAI.test(ch)) return k;
  }
  return -1;
}

/**
 * Splits a code line glued to the text after it, e.g. "print(x * y)ข้อมูลที่ผู้ใช้พิมพ์"
 * (Moodle HTML where the code ended without a line break). Only right after
 * other code lines, and only when the part before the Thai text is clearly code.
 */
function splitGlued(lines: string[]): string[] {
  const out: string[] = [];
  let prev: Kind = "blank";
  let fence: string | null = null; // inside an existing code block: copy as is
  for (const line of lines) {
    const f = FENCE.exec(line);
    if (fence) {
      out.push(line);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && line.trim() === f[1]) fence = null;
      continue;
    }
    if (f) {
      out.push(line);
      fence = f[1];
      prev = "text";
      continue;
    }
    const kind = classify(line);
    if (kind === "text" && (prev === "strong" || prev === "indent" || prev === "weak")) {
      const k = thaiStart(line);
      const head = k > 0 ? line.slice(0, k).replace(/\s+$/, "") : "";
      if (head.trim() && classify(head) === "strong") {
        out.push(head, line.slice(k).replace(/^\s+/, ""));
        prev = "text";
        continue;
      }
    }
    out.push(line);
    if (kind !== "blank") prev = kind;
  }
  return out;
}

/** Removes the indentation every line of the block shares. */
function dedent(lines: string[]): string[] {
  const widths = lines.filter((l) => l.trim() !== "").map((l) => /^ */.exec(l)![0].length);
  const cut = widths.length ? Math.min(...widths) : 0;
  return lines.map((l) => l.slice(cut));
}

/**
 * Wraps runs of code lines in fenced code blocks. Text inside an existing
 * fenced code block is copied unchanged. Safe to run more than once.
 */
export function fenceCode(markdown: string): string {
  if (!markdown) return markdown;
  const lines = splitGlued(markdown.replace(/\r\n?/g, "\n").split("\n"));
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const fence = FENCE.exec(lines[i]);
    if (fence) {
      // An existing code block: copy it to its closing fence.
      const mark = fence[1][0];
      const size = fence[1].length;
      out.push(lines[i++]);
      while (i < lines.length) {
        const line = lines[i++];
        out.push(line);
        const close = FENCE.exec(line);
        if (close && close[1][0] === mark && close[1].length >= size && line.trim() === close[1]) break;
      }
      continue;
    }

    const kind = classify(lines[i]);
    if (kind === "strong" || kind === "weak") {
      // Grow the run: code lines, indented lines, and single blank lines inside it.
      let j = i;
      let strong = 0;
      let end = i; // last code line of the run
      while (j < lines.length && !FENCE.test(lines[j])) {
        const k = classify(lines[j]);
        if (k === "strong") strong++;
        if (k === "strong" || k === "weak" || k === "indent") {
          end = j;
          j++;
          continue;
        }
        if (k === "blank" && j + 1 < lines.length && j === end + 1) {
          const next = classify(lines[j + 1]);
          if (next === "strong" || next === "indent" || next === "weak") {
            j++;
            continue;
          }
        }
        break;
      }
      if (strong >= 2) {
        const block = dedent(lines.slice(i, end + 1).map((l) => l.replace(/\u00a0/g, " ").replace(/\s+$/, "")));
        const ticks = block.some((l) => l.includes("```")) ? "~~~" : "```";
        // The line before keeps no hard break; the block starts on its own line.
        if (out.length && out[out.length - 1].trim() !== "") out[out.length - 1] = out[out.length - 1].replace(/\s+$/, "");
        out.push(ticks, ...block, ticks);
        i = end + 1;
        continue;
      }
    }
    out.push(lines[i++]);
  }
  return out.join("\n");
}
