import type { Monaco } from "@monaco-editor/react";
import type { editor as MonacoEditor, Position } from "monaco-editor";
import { lintPython } from "@/lib/exam/python-lint";

const PY_KEYWORDS = [
  "False", "None", "True", "and", "as", "assert", "async", "await", "break", "class", "continue",
  "def", "del", "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in",
  "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield",
];

const PY_BUILTINS = [
  "abs", "all", "any", "bin", "bool", "chr", "dict", "divmod", "enumerate", "filter", "float",
  "format", "hex", "input", "int", "isinstance", "len", "list", "map", "max", "min", "oct", "ord",
  "pow", "print", "range", "reversed", "round", "set", "sorted", "str", "sum", "tuple", "type", "zip",
];

const PY_SNIPPETS: { label: string; insert: string; detail: string }[] = [
  { label: "def", insert: "def ${1:name}(${2:params}):\n\t${0:pass}", detail: "function" },
  { label: "if", insert: "if ${1:condition}:\n\t${0:pass}", detail: "if statement" },
  { label: "ifelse", insert: "if ${1:condition}:\n\t${2:pass}\nelse:\n\t${0:pass}", detail: "if / else" },
  { label: "for", insert: "for ${1:i} in range(${2:n}):\n\t${0:pass}", detail: "for loop" },
  { label: "forin", insert: "for ${1:item} in ${2:items}:\n\t${0:pass}", detail: "for ... in" },
  { label: "while", insert: "while ${1:condition}:\n\t${0:pass}", detail: "while loop" },
  { label: "try", insert: "try:\n\t${1:pass}\nexcept ${2:Exception} as ${3:e}:\n\t${0:pass}", detail: "try / except" },
  { label: "main", insert: 'def main():\n\t${0:pass}\n\n\nif __name__ == "__main__":\n\tmain()', detail: "main function" },
  { label: "readints", insert: "${1:a}, ${2:b} = map(int, input().split())", detail: "read integers from one line" },
  { label: "readlist", insert: "${1:nums} = list(map(int, input().split()))", detail: "read a list of integers" },
];

let registered = false;

/** Python completions (keywords, built-ins, snippets). Registered once per page. */
export function registerLanguageHelpers(monaco: Monaco) {
  if (registered) return;
  registered = true;

  monaco.languages.registerCompletionItemProvider("python", {
    provideCompletionItems(model: MonacoEditor.ITextModel, position: Position) {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const Kind = monaco.languages.CompletionItemKind;
      const Rule = monaco.languages.CompletionItemInsertTextRule;
      return {
        suggestions: [
          ...PY_KEYWORDS.map((k) => ({ label: k, kind: Kind.Keyword, insertText: k, range })),
          ...PY_BUILTINS.map((b) => ({
            label: b,
            kind: Kind.Function,
            insertText: `${b}($0)`,
            insertTextRules: Rule.InsertAsSnippet,
            detail: "built-in",
            range,
          })),
          ...PY_SNIPPETS.map((s) => ({
            label: s.label,
            kind: Kind.Snippet,
            insertText: s.insert,
            insertTextRules: Rule.InsertAsSnippet,
            detail: s.detail,
            range,
          })),
        ],
      };
    },
  });
}

const OWNER = "exam-lint";

/** Underlines syntax problems in the editor (Python only for now). */
export function updateMarkers(monaco: Monaco, model: MonacoEditor.ITextModel | null, language: string) {
  if (!model || model.isDisposed()) return;
  if (language !== "python") {
    monaco.editor.setModelMarkers(model, OWNER, []);
    return;
  }
  const issues = lintPython(model.getValue());
  monaco.editor.setModelMarkers(
    model,
    OWNER,
    issues.map((i) => ({
      startLineNumber: i.line,
      endLineNumber: i.line,
      startColumn: i.column,
      endColumn: Math.max(i.endColumn, i.column + 1),
      message: i.message,
      severity: i.severity === "error" ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
    })),
  );
}
