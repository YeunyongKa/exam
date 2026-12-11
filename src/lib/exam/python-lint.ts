/**
 * A small, conservative syntax checker for Python source, run in the browser
 * as the student types so obvious mistakes are underlined in the editor.
 * It only reports problems it is sure about (unbalanced brackets,
 * unterminated strings, a block statement without ':', mixed tabs/spaces).
 * Real errors from the Python interpreter come from Judge0 in Phase 4.
 * Pure function, unit-tested.
 */

export type LintIssue = {
  line: number; // 1-based
  column: number; // 1-based, inclusive
  endColumn: number; // 1-based, exclusive
  message: string;
  severity: "error" | "warning";
};

const OPEN: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
const CLOSE: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
const BLOCK_KEYWORDS = /^(if|elif|else|for|while|def|class|try|except|finally|with|async\s+def|async\s+for|async\s+with)\b/;

export function lintPython(source: string): LintIssue[] {
  const issues: LintIssue[] = [];
  const lines = source.split("\n");
  const stack: { ch: string; line: number; col: number }[] = [];
  // Open triple-quoted string spanning lines.
  let triple: { quote: string; line: number; col: number } | null = null;
  // Start of the current logical line (continues while brackets are open or a line ends with "\").
  let logicalStart: { line: number; text: string } | null = null;
  let continued = false;
  let indentStyle: "tab" | "space" | null = null;

  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li].replace(/\r$/, "");
    const lineNo = li + 1;
    let code = ""; // the line with strings blanked and comments removed
    let i = 0;

    const startsLogical = !triple && stack.length === 0 && !continued;
    if (startsLogical) {
      const indent = /^[ \t]*/.exec(raw)![0];
      if (raw.trim() !== "" && !raw.trim().startsWith("#")) {
        if (indent.includes("\t") && indent.includes(" ")) {
          issues.push({
            line: lineNo,
            column: 1,
            endColumn: indent.length + 1,
            message: "Indentation mixes tabs and spaces",
            severity: "warning",
          });
        } else if (indent.length > 0) {
          const style = indent.includes("\t") ? "tab" : "space";
          if (indentStyle && indentStyle !== style) {
            issues.push({
              line: lineNo,
              column: 1,
              endColumn: indent.length + 1,
              message: "Inconsistent use of tabs and spaces in indentation",
              severity: "warning",
            });
          }
          indentStyle ??= style;
        }
      }
    }

    while (i < raw.length) {
      if (triple) {
        const end = raw.indexOf(triple.quote, i);
        if (end === -1) {
          i = raw.length;
          break;
        }
        // An escaped quote does not close the string.
        if (end > 0 && raw[end - 1] === "\\") {
          i = end + 1;
          continue;
        }
        code += " ".repeat(end + 3 - i);
        i = end + 3;
        triple = null;
        continue;
      }
      const ch = raw[i];
      if (ch === "#") break;
      if (ch === '"' || ch === "'") {
        if (raw.startsWith(ch.repeat(3), i)) {
          triple = { quote: ch.repeat(3), line: lineNo, col: i + 1 };
          code += "   ";
          i += 3;
          continue;
        }
        // Single-line string.
        let j = i + 1;
        let closed = false;
        while (j < raw.length) {
          if (raw[j] === "\\") {
            j += 2;
            continue;
          }
          if (raw[j] === ch) {
            closed = true;
            break;
          }
          j++;
        }
        if (!closed) {
          // A trailing backslash continues the string on the next line.
          if (!raw.endsWith("\\")) {
            issues.push({
              line: lineNo,
              column: i + 1,
              endColumn: raw.length + 1,
              message: "Unterminated string literal",
              severity: "error",
            });
          }
          code += '""';
          i = raw.length;
          break;
        }
        code += '""' + " ".repeat(Math.max(0, j - i - 1));
        i = j + 1;
        continue;
      }
      if (ch in OPEN) {
        stack.push({ ch, line: lineNo, col: i + 1 });
      } else if (ch in CLOSE) {
        const top = stack[stack.length - 1];
        if (!top || top.ch !== CLOSE[ch]) {
          issues.push({
            line: lineNo,
            column: i + 1,
            endColumn: i + 2,
            message: top ? `'${ch}' does not match '${top.ch}' on line ${top.line}` : `Unmatched '${ch}'`,
            severity: "error",
          });
          // Recover: drop the mismatched opener if this closer matches the one below it.
          if (top && stack.length > 1 && stack[stack.length - 2].ch === CLOSE[ch]) stack.pop();
          if (top && stack[stack.length - 1]?.ch === CLOSE[ch]) stack.pop();
        } else {
          stack.pop();
        }
      }
      code += ch;
      i++;
    }

    // Block statement without a colon (checked once the logical line is complete).
    if (startsLogical) logicalStart = { line: lineNo, text: "" };
    if (logicalStart) logicalStart.text += code + " ";
    continued = !triple && /\\\s*$/.test(raw) && !raw.trim().startsWith("#");
    if (logicalStart && !triple && stack.length === 0 && !continued) {
      const text = logicalStart.text.trim();
      if (BLOCK_KEYWORDS.test(text) && !hasTopLevelColon(text)) {
        const original = lines[logicalStart.line - 1];
        const start = original.length - original.trimStart().length;
        const endLine = lineNo === logicalStart.line ? original : raw;
        issues.push({
          line: lineNo,
          column: lineNo === logicalStart.line ? start + 1 : 1,
          endColumn: endLine.replace(/\s+$/, "").length + 1,
          message: "Expected ':' at the end of this statement",
          severity: "error",
        });
      }
      logicalStart = null;
    }
  }

  if (triple) {
    issues.push({
      line: triple.line,
      column: triple.col,
      endColumn: triple.col + 3,
      message: "Unterminated triple-quoted string",
      severity: "error",
    });
  }
  for (const open of stack) {
    issues.push({
      line: open.line,
      column: open.col,
      endColumn: open.col + 1,
      message: `'${open.ch}' was never closed`,
      severity: "error",
    });
  }
  return issues;
}

/** True when the (string-free) statement has a ':' outside brackets. */
function hasTopLevelColon(text: string): boolean {
  let depth = 0;
  for (const ch of text) {
    if (ch in OPEN) depth++;
    else if (ch in CLOSE) depth = Math.max(0, depth - 1);
    else if (ch === ":" && depth === 0) return true;
  }
  return false;
}
