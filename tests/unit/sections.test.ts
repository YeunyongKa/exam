import { describe, expect, it } from "vitest";
import { examCoversSection, inSection, normalizeSection, parseSectionParam, sortSectionCounts } from "@/lib/sections";
import { parseRegFilename, parseStudentRows } from "@/lib/import/students";
import { examColumns, examFormValues, examSchema } from "@/lib/validation/exams";
import { userListQuerySchema } from "@/lib/validation/users";

describe("sections", () => {
  it("normalises like the database", () => {
    expect(["01", " 1 ", "a", "0", "", "  "].map(normalizeSection)).toEqual(["1", "1", "A", "0", "", ""]);
    expect(normalizeSection("หมู่ 1")).toBeNull();
    expect(normalizeSection("-")).toBeNull();
  });

  it("filters by section, by no section, or not at all", () => {
    expect([null, "1", "2"].map((s) => inSection(s, "1"))).toEqual([false, true, false]);
    expect([null, "1"].map((s) => inSection(s, "-"))).toEqual([true, false]);
    expect(inSection(null, null)).toBe(true);
    expect([parseSectionParam("-"), parseSectionParam("02"), parseSectionParam("x y"), parseSectionParam(undefined)]).toEqual(["-", "2", null, null]);
  });

  it("knows which examinations a section takes", () => {
    expect(examCoversSection(null, null)).toBe(true);
    expect(examCoversSection(["1"], "1")).toBe(true);
    expect(examCoversSection(["1"], "2")).toBe(false);
    expect(examCoversSection(["1"], null)).toBe(false);
  });

  it("sorts 2 before 10 and unknown last", () => {
    expect(sortSectionCounts([{ section: null }, { section: "10" }, { section: "A" }, { section: "2" }]).map((s) => s.section)).toEqual(["2", "10", "A", null]);
  });
});

describe("section in roster files", () => {
  it("reads the reg file name", () => {
    expect(parseRegFilename("2569_2_2221321_SEC_01.csv")?.section).toBe("1");
  });

  it("reads a section column and rejects a bad value", () => {
    const r = parseStudentRows([["รหัสนักศึกษา", "ชื่อ-นามสกุล", "หมู่เรียน"], ["65000001", "ก", 2], ["65000002", "ข", ""], ["65000003", "ค", "หมู่สอง"]]);
    if (!r.ok) throw new Error(r.error);
    expect(r.rows.map((x) => [x.section, x.errors])).toEqual([["2", []], [null, []], [null, ["invalid_section"]]]);
  });
});

describe("sections of an examination form", () => {
  const values = (extra: [string, string][]) => {
    const fd = new FormData();
    for (const [k, v] of [["title", "Quiz"], ["startAt", "2026-12-20T09:00"], ["endAt", "2026-12-20T12:00"], ...extra]) fd.append(k, v);
    return examSchema.safeParse(examFormValues(fd));
  };
  const columns = (extra: [string, string][]) => examColumns(values(extra).data!);

  it("maps all / some / not asked", () => {
    expect(columns([["audience", "some"], ["sections", "1"], ["sections", "02"]])).toMatchObject({ sections: ["1", "2"] });
    expect(columns([["audience", "all"], ["sections", "1"]])).toMatchObject({ sections: null });
    expect("sections" in columns([])).toBe(false);
  });

  it("needs a section when only some may take it", () => {
    expect(values([["audience", "some"]]).error?.issues[0].message).toBe("choose_section");
  });
});

it("user list: course filter accepts only known shapes", () => {
  const id = "0f0e0d0c-0b0a-4009-8807-060504030201";
  const read = (course: string) => userListQuerySchema.parse({ course }).course;
  expect([read("none"), read(id), read(`${id}:1`), read(`${id}:-`)]).toEqual(["none", id, `${id}:1`, `${id}:-`]);
  expect([read("x"), read(`${id}:a b`), read("")]).toEqual([undefined, undefined, undefined]);
});
