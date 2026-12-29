import { describe, expect, it } from "vitest";
import { cleanCategory, decodeGiftBytes, htmlToText, parseGift } from "@/lib/bank/gift";
import { buildLogicQuestion } from "@/lib/exam/logic";

const one = (text: string) => {
  const r = parseGift(text);
  expect(r.questions).toHaveLength(1);
  return r.questions[0];
};

describe("GIFT: question types", () => {
  it("multiple choice with one answer", () => {
    const q = one("::Capital::What is the capital of Thailand? {=Bangkok ~Chiang Mai ~Phayao}");
    expect(q).toMatchObject({ status: "ok", type: "multiple_choice", title: "Capital" });
    expect(q.description).toBe("What is the capital of Thailand?");
    expect(q.authoring).toMatchObject({ options: ["Bangkok", "Chiang Mai", "Phayao"], correctOptions: [0], multipleAnswers: false });
    expect(q.warnings).toEqual([]);
  });

  it("multiple answers with weights", () => {
    const q = one("Which are prime? {~%50%2 ~%50%3 ~%-100%4 ~%-100%6}");
    expect(q).toMatchObject({ status: "ok", type: "multiple_choice" });
    expect(q.authoring).toMatchObject({ correctOptions: [0, 1], multipleAnswers: true });
    expect(q.warnings).toEqual([]);
  });

  it("uneven weights are imported with a note", () => {
    const q = one("Pick {~%70%a ~%30%b ~%-100%c}");
    expect(q.status).toBe("ok");
    expect(q.warnings).toContain("weights_simplified");
  });

  it("partial credit on a one-answer question is dropped with a note", () => {
    const q = one("Q {=a ~%50%b ~c}");
    expect(q.authoring).toMatchObject({ correctOptions: [0], multipleAnswers: false });
    expect(q.warnings).toContain("partial_credit_dropped");
  });

  it("true/false in every spelling", () => {
    expect(one("Sky is blue {T}").authoring).toMatchObject({ type: "true_false", trueFalseAnswer: true });
    expect(one("Sky is green {FALSE}").authoring).toMatchObject({ trueFalseAnswer: false });
    expect(one("x {TRUE#wrong#right}").warnings).toContain("feedback_dropped");
  });

  it("short answer with several accepted answers", () => {
    const q = one("Who wrote it? {=Sunthorn Phu =สุนทรภู่ =%50%Phu}");
    expect(q).toMatchObject({ status: "ok", type: "short_answer" });
    expect(q.authoring?.shortAnswers).toEqual(["Sunthorn Phu", "สุนทรภู่"]);
    expect(q.warnings).toContain("partial_credit_dropped");
  });

  it("numeric: tolerance, range, several answers", () => {
    expect(one("Pi? {#3.14:0.01}").authoring).toMatchObject({ shortAnswers: ["3.14"], tolerance: 0.01 });
    expect(one("1 to 5 {#1..5}").authoring).toMatchObject({ shortAnswers: ["3"], tolerance: 2 });
    expect(one("Exact {#42}").authoring).toMatchObject({ shortAnswers: ["42"], tolerance: 0 });
    const q = one("Two {#=2:0 =%50%3:0}");
    expect(q.authoring).toMatchObject({ shortAnswers: ["2"], tolerance: 0 });
    expect(q.warnings).toContain("partial_credit_dropped");
    expect(one("Bad {#abc}")).toMatchObject({ status: "skipped", reason: "bad_numeric" });
  });

  it("essay, with the general feedback as grading notes", () => {
    const q = one("Explain recursion. {####Look for base case}");
    expect(q).toMatchObject({ status: "ok", type: "essay" });
    expect(q.authoring?.essayGuide).toBe("Look for base case");
    expect(q.warnings).toEqual([]);
    expect(one("Write about Phayao {}").type).toBe("essay");
  });

  it("missing word: the answer box sits inside the text", () => {
    const q = one("Bangkok is the {=capital ~port} of Thailand.");
    expect(q.description).toContain("\\_\\_");
    expect(q.description).toMatch(/^Bangkok is the .* of Thailand\.$/);
    expect(q.title).toBe("Bangkok is the ________ of Thailand.");
  });

  it("matching and descriptions are skipped, with a reason", () => {
    expect(one("Match {=cat -> meow =dog -> woof =cow -> moo}")).toMatchObject({ status: "skipped", reason: "matching" });
    expect(one("Read the passage below carefully.")).toMatchObject({ status: "skipped", reason: "description_only" });
    expect(one("Broken { =a ~b")).toMatchObject({ status: "skipped", reason: "unclosed_brace" });
    expect(one("No right {~a ~b}")).toMatchObject({ status: "skipped", reason: "no_correct" });
    expect(one("Two right {=a =b ~c}")).toMatchObject({ status: "skipped", reason: "several_correct_single" });
  });

  it("anything the question form would refuse is skipped too", () => {
    expect(one("Same {=a ~a}")).toMatchObject({ status: "skipped", reason: "invalid:choice_duplicate_options" });
  });

  it("every imported question builds", () => {
    const r = parseGift(`A {=x ~y}\n\nB {T}\n\nC {=z}\n\nD {#1:0.5}\n\nE {}`);
    for (const q of r.questions) {
      expect(q.status).toBe("ok");
      expect(buildLogicQuestion(q.authoring!).ok).toBe(true);
    }
  });
});

describe("GIFT: file structure", () => {
  const file = `// question: 1  name: q1
$CATEGORY: $course$/top/Default for 269101/บทที่ 1

// a comment
::ข้อ 1::เมืองหลวงของไทยคือ? {
  =กรุงเทพฯ#ถูกต้อง
  ~เชียงใหม่
  // comment inside the answers
  ~พะเยา
}

::ข้อ 2::พะเยามีกว๊านพะเยา {T}

$CATEGORY: $course$/top/บทที่ 2
::ข้อ 3::1 + 1 \\= ? {#2}
`;

  it("splits questions on blank lines, keeps answers that span lines", () => {
    const r = parseGift(file);
    expect(r.questions.map((q) => q.title)).toEqual(["ข้อ 1", "ข้อ 2", "ข้อ 3"]);
    expect(r.questions[0].authoring?.options).toEqual(["กรุงเทพฯ", "เชียงใหม่", "พะเยา"]);
    expect(r.questions[0].warnings).toContain("feedback_dropped");
  });

  it("categories", () => {
    const r = parseGift(file);
    expect(r.categories).toEqual(["บทที่ 1", "บทที่ 2"]);
    expect(r.questions.map((q) => q.category)).toEqual(["บทที่ 1", "บทที่ 1", "บทที่ 2"]);
    expect(cleanCategory("$course$/top/Default for 269101")).toBe("Default for 269101");
    expect(cleanCategory("$course$/top/ค่าเริ่มต้นสำหรับ 269101/บทที่ 3")).toBe("บทที่ 3");
    expect(r.questions[2].description).toBe("1 + 1 = ?");
    expect(cleanCategory("$system$/top")).toBeNull();
    expect(cleanCategory("$course$/top/ A / B ")).toBe("A/B");
  });

  it("escapes", () => {
    const q = one("::a\\:b::Is 1 \\= 1 \\{yes\\} \\# \\~ \\\\? {=yes \\= ok ~no}");
    expect(q.title).toBe("a:b");
    expect(q.description).toBe("Is 1 = 1 {yes} # ~ \\?");
    expect(q.authoring?.options).toEqual(["yes = ok", "no"]);
  });

  it("html text becomes plain text", () => {
    const q = one("[html]<p>What is <b>2</b>&nbsp;&amp; 3?<br>Pick one</p>{=<p>5</p> ~<p>6</p>}");
    expect(q.description).toBe("What is 2 & 3?  \nPick one");
    expect(q.authoring?.options).toEqual(["5", "6"]);
    expect(htmlToText("&#3585;&#x0e02;")).toBe("กข");
    expect(one('[html]<p>See <img src="@@PLUGINFILE@@/a.png"></p>{T}').warnings).toContain("images_dropped");
  });

  it("windows line endings and a BOM", () => {
    const r = parseGift("﻿Q1 {T}\r\n\r\nQ2 {F}\r\n");
    expect(r.questions.map((q) => q.authoring?.trueFalseAnswer)).toEqual([true, false]);
  });

  it("decodes UTF-8 and old Thai (Windows-874) files", () => {
    const utf8 = new TextEncoder().encode("ข้อ {T}");
    expect(decodeGiftBytes(utf8)).toBe("ข้อ {T}");
    // "ก" is 0xA1 in Windows-874 / TIS-620.
    expect(decodeGiftBytes(new Uint8Array([0xa1, 0x20, 0x7b, 0x54, 0x7d]))).toBe("ก {T}");
  });
});

describe("bank tags", async () => {
  const { parseTags } = await import("@/lib/bank/tags");
  it("splits, trims and drops repeats", () => {
    expect(parseTags(" กลางภาค, ง่าย,ง่าย ,, ")).toEqual(["กลางภาค", "ง่าย"]);
    expect(parseTags(Array.from({ length: 30 }, (_, i) => `t${i}`).join(","))).toHaveLength(20);
  });
});

describe("GIFT: difficulty from the category", async () => {
  const { splitDifficulty } = await import("@/lib/bank/gift");
  it("takes ง่าย / ปานกลาง / ยาก off the end of the category", () => {
    const r = parseGift(`$CATEGORY: $course$/MIS/บทที่ 2/ง่าย

A {T}

$CATEGORY: $course$/MIS/บทที่ 2/ปานกลาง

B {T}

$CATEGORY: $course$/top/Default for MIS/บทที่ 2/ยาก

C {T}

$CATEGORY: $course$/MIS/บทที่ 3

D {T}`);
    expect(r.questions.map((q) => [q.category, q.difficulty])).toEqual([
      ["MIS/บทที่ 2", "easy"],
      ["MIS/บทที่ 2", "medium"],
      ["บทที่ 2", "hard"],
      ["MIS/บทที่ 3", null],
    ]);
    expect(r.categories).toEqual(["MIS/บทที่ 2", "บทที่ 2", "MIS/บทที่ 3"]);
  });

  it("English and close variants; only the last part counts", () => {
    expect(splitDifficulty("Ch1/Easy")).toEqual({ category: "Ch1", difficulty: "easy" });
    expect(splitDifficulty("Ch1/medium")).toEqual({ category: "Ch1", difficulty: "medium" });
    expect(splitDifficulty("Ch1/very hard")).toEqual({ category: "Ch1", difficulty: "hard" });
    expect(splitDifficulty("Ch1/ยากมาก")).toEqual({ category: "Ch1", difficulty: "hard" });
    expect(splitDifficulty("Ch1/ระดับง่าย")).toEqual({ category: "Ch1", difficulty: "easy" });
    expect(splitDifficulty("ง่าย")).toEqual({ category: null, difficulty: "easy" });
    expect(splitDifficulty("ง่าย/บทที่ 1")).toEqual({ category: "ง่าย/บทที่ 1", difficulty: null });
    expect(splitDifficulty("Ch1/ความยากจน")).toEqual({ category: "Ch1/ความยากจน", difficulty: null });
  });
});

describe("GIFT: program code in the question", () => {
  it("Moodle HTML code becomes a code block with its indentation", () => {
    const q = one(
      "::PY::[html]<p>โค้ดต่อไปนี้แสดงผลลัพธ์ตามข้อใด</p><p>total \\= 0<br>for i in range(1, 11)\\:<br>&nbsp;&nbsp;&nbsp;&nbsp;if i \\=\\= 6\\:<br>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;break<br>&nbsp;&nbsp;&nbsp;&nbsp;total +\\= i<br>print(total)</p>{=15 ~55 ~21}",
    );
    expect(q.description).toBe(
      "โค้ดต่อไปนี้แสดงผลลัพธ์ตามข้อใด\n```\ntotal = 0\nfor i in range(1, 11):\n    if i == 6:\n        break\n    total += i\nprint(total)\n```",
    );
  });

  it("an ordinary question is not changed", () => {
    expect(one("::T::กำหนดให้ x \\= 5 ผลคูณ x กับ 2 คือ? {=10 ~7}").description).toBe("กำหนดให้ x = 5 ผลคูณ x กับ 2 คือ?");
  });
});

describe("GIFT: <pre> code followed by text", () => {
  it("the text after </pre> starts on its own line, outside the code block", () => {
    const q = one(
      "::IN::[html]<p>ผู้ใช้พิมพ์ 5 และ 3.5 ผลลัพธ์คือข้อใด</p><pre>x \\= float(input())\ny \\= float(input())\nprint(x * y)</pre>ข้อมูลที่ผู้ใช้พิมพ์ (input)\\:<br>5<br>3.5{=17.5 ~8.5}",
    );
    expect(q.description).toBe(
      "ผู้ใช้พิมพ์ 5 และ 3.5 ผลลัพธ์คือข้อใด\n\n```\nx = float(input())\ny = float(input())\nprint(x * y)\n```\nข้อมูลที่ผู้ใช้พิมพ์ (input):  \n5  \n3.5",
    );
  });
});
