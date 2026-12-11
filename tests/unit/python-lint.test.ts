import { describe, expect, it } from "vitest";
import { lintPython } from "@/lib/exam/python-lint";

const msgs = (src: string) => lintPython(src).map((i) => `${i.line}:${i.column} ${i.message}`);

describe("python lint", () => {
  it("accepts ordinary programs without false alarms", () => {
    const src = [
      "import sys",
      "a, b = map(int, input().split())",
      "def add(x, y):",
      "    return x + y  # (comment with ( bracket",
      "nums = [",
      "    1, 2,",
      "    3,",
      "]",
      "if a > b: print('a')",
      "else:",
      "    print(\"b: )\")",
      "d = {'k': (1, 2)}",
      's = """multi',
      "line ( text",
      '"""',
      "x = lambda v: v * 2",
      "total = sum(i for i in range(10)",
      "            if i % 2 == 0)",
      "for i in range(3):",
      "    pass",
      "class Foo:",
      "    value: int = 3",
      "while (a <",
      "       b):",
      "    a += 1",
      "y = 1 + \\",
      "    2",
      "elsewhere = 1",
      "print(f'{a!r:>10}')",
      "path = r'C:\\temp'",
    ].join("\n");
    expect(msgs(src)).toEqual([]);
  });

  it("reports unclosed and unmatched brackets", () => {
    expect(msgs("print((1 + 2)\nx = 3")).toEqual(["1:6 '(' was never closed"]);
    expect(msgs("x = [1, 2)")).toEqual(["1:10 ')' does not match '[' on line 1", "1:5 '[' was never closed"]);
    expect(msgs("x = 1)")).toEqual(["1:6 Unmatched ')'"]);
  });

  it("reports unterminated strings", () => {
    expect(msgs("print('hello)")).toEqual(["1:7 Unterminated string literal", "1:6 '(' was never closed"]);
    expect(msgs('s = """abc\nprint(s)')).toEqual(["1:5 Unterminated triple-quoted string"]);
  });

  it("reports a missing colon on block statements", () => {
    expect(msgs("if x > 1\n    print(x)")).toEqual(["1:1 Expected ':' at the end of this statement"]);
    expect(msgs("def f(a,\n      b)\n    return a")).toEqual(["2:1 Expected ':' at the end of this statement"]);
    expect(msgs("for i in range(3)\n    pass")).toEqual(["1:1 Expected ':' at the end of this statement"]);
    expect(msgs("    else\n")).toEqual(["1:5 Expected ':' at the end of this statement"]);
  });

  it("warns about mixed tabs and spaces", () => {
    const issues = lintPython("if x:\n\tprint(1)\nif y:\n    print(2)");
    expect(issues.map((i) => [i.line, i.severity])).toEqual([[4, "warning"]]);
    expect(lintPython("if x:\n \tprint(1)").map((i) => i.message)).toEqual(["Indentation mixes tabs and spaces"]);
  });
});
