import { describe, expect, it } from "vitest";
import { fenceCode } from "@/lib/markdown/code-blocks";

describe("fenceCode: code in questions is shown as code", () => {
  it("Moodle import with hard breaks: Python code becomes a block with its indentation", () => {
    const stored =
      "โค้ดต่อไปนี้แสดงผลลัพธ์ตามข้อใด  \ntotal = 0  \nfor i in range(1, 11):  \n    if i == 6:  \n        break  \n    total += i  \nprint(total)";
    expect(fenceCode(stored)).toBe(
      "โค้ดต่อไปนี้แสดงผลลัพธ์ตามข้อใด\n```\ntotal = 0\nfor i in range(1, 11):\n    if i == 6:\n        break\n    total += i\nprint(total)\n```",
    );
  });

  it("code already flattened still becomes a code block", () => {
    const s = "โค้ดต่อไปนี้แสดงผลลัพธ์ตามข้อใด\ntotal = 0\nfor i in range(1, 11):\nif i == 6:\nbreak\ntotal += i\nprint(total)";
    expect(fenceCode(s)).toContain("```\ntotal = 0\nfor i in range(1, 11):\nif i == 6:\nbreak\ntotal += i\nprint(total)\n```");
  });

  it("text after the code stays text", () => {
    const s = "กำหนดโค้ด  \nx = 3  \ny = x * 2  \nprint(y)  \nผลลัพธ์คือข้อใด";
    expect(fenceCode(s)).toBe("กำหนดโค้ด\n```\nx = 3\ny = x * 2\nprint(y)\n```\nผลลัพธ์คือข้อใด");
  });

  it("Thai inside strings and comments, blank lines inside code, C and Java", () => {
    const py = "ข้อใดถูก\ndef greet(name):\n    # ทักทาย\n    print(\"สวัสดี\", name)\n\ngreet(\"แมว\")";
    expect(fenceCode(py)).toBe("ข้อใดถูก\n```\ndef greet(name):\n    # ทักทาย\n    print(\"สวัสดี\", name)\n\ngreet(\"แมว\")\n```");
    const c = "What is printed?\n#include <stdio.h>\nint main() {\n  int a = 5;\n  printf(\"%d\", a);\n}";
    expect(fenceCode(c)).toBe("What is printed?\n```\n#include <stdio.h>\nint main() {\n  int a = 5;\n  printf(\"%d\", a);\n}\n```");
  });

  it("a 4-space indented Markdown block is wrapped without the extra indent", () => {
    expect(fenceCode("โค้ด\n\n    a = 1\n    if a:\n        print(a)")).toBe("โค้ด\n\n```\na = 1\nif a:\n    print(a)\n```");
  });

  it("never turns ordinary text into code", () => {
    const texts = [
      "ข้อใดคือภาษาโปรแกรม",
      "กำหนดให้ x = 5 และ y = 2 ผลบวกคือเท่าใด",
      "x = 5",
      "Let x = 5 and y = 3.\nWhat is x + y?",
      "**ตัวหนา** และ `code`\n- ข้อหนึ่ง\n- ข้อสอง",
      "# หัวข้อ\nเนื้อหา",
      "For each item, count it.\nIf it is red, skip it.",
      "1. print\n2. input",
    ];
    for (const t of texts) expect(fenceCode(t)).toBe(t);
  });

  it("leaves existing code blocks alone and is safe to run twice", () => {
    const s = "โค้ด\n```python\nfor i in range(3):\n    print(i)\n```\nจบ";
    expect(fenceCode(s)).toBe(s);
    const once = fenceCode("ข้อ\na = 1\nb = 2");
    expect(fenceCode(once)).toBe(once);
  });
});

describe("fenceCode: code glued to the text after it", () => {
  it("splits print(...) from the Thai text that follows the code", () => {
    const stored =
      "ผู้ใช้พิมพ์ 5 และ 3.5 ตามลำดับ ผลลัพธ์ของโปรแกรมคือข้อใด  \nx = float(input())  \ny = float(input())  \nprint(x * y)ข้อมูลที่ผู้ใช้พิมพ์ (input):  \n5  \n3.5";
    expect(fenceCode(stored)).toBe(
      "ผู้ใช้พิมพ์ 5 และ 3.5 ตามลำดับ ผลลัพธ์ของโปรแกรมคือข้อใด\n```\nx = float(input())\ny = float(input())\nprint(x * y)\n```\nข้อมูลที่ผู้ใช้พิมพ์ (input):  \n5  \n3.5",
    );
  });

  it("keeps Thai inside strings, and leaves text that does not follow code", () => {
    const s = "โค้ด\na = 1\nprint(\"ผลรวม\", a)";
    expect(fenceCode(s)).toBe("โค้ด\n```\na = 1\nprint(\"ผลรวม\", a)\n```");
    expect(fenceCode("len(s)คือความยาวของสตริง")).toBe("len(s)คือความยาวของสตริง");
    const inFence = "```\na = 1\nprint(a)ข้อความ\n```";
    expect(fenceCode(inFence)).toBe(inFence);
  });
});
