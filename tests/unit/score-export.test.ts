import { describe, expect, it } from "vitest";
import {
  buildScoreTable,
  exportBaseName,
  formatScore,
  parseScoreQuery,
  summaryRows,
  toRegCsv,
  type ExportExam,
  type ExportStudent,
} from "@/lib/export/scores";

const EXAMS: ExportExam[] = [
  { id: "e1", title: "Quiz 1", maxScore: 10 },
  { id: "e2", title: "Midterm", maxScore: 40 },
];
// Made-up students, given out of order on purpose.
const STUDENTS: ExportStudent[] = [
  { studentId: "69020502", fullName: "นายข", scores: { e1: 7.5, e2: 30.333 } },
  { studentId: "66020835", fullName: "นางสาวก", scores: { e2: 20 } },
  { studentId: "69020490", fullName: "นายค", scores: {} },
];

describe("score table", () => {
  it("sorts like the reg roster (ascending student ID) and sums with missing exams as 0", () => {
    const t = buildScoreTable(EXAMS, STUDENTS, { scaleTo: null, omitAbsent: false });
    expect(t.maxTotal).toBe(50);
    expect(t.rows.map((r) => [r.no, r.studentId, r.scores, r.total, r.score])).toEqual([
      [1, "66020835", [null, 20], 20, 20],
      [2, "69020490", [null, null], 0, 0],
      [3, "69020502", [7.5, 30.33], 37.83, 37.83],
    ]);
  });

  it("scales the total and can leave out students who took nothing", () => {
    const t = buildScoreTable(EXAMS, STUDENTS, { scaleTo: 20, omitAbsent: true });
    expect(t.rows.map((r) => [r.no, r.studentId, r.score])).toEqual([
      [1, "66020835", 8],
      [2, "69020502", 15.13],
    ]);
  });
});

describe("reg.up.ac.th file", () => {
  it("matches reg's sample: student_code,score header, CRLF, no BOM, plain decimals", () => {
    const csv = toRegCsv(buildScoreTable(EXAMS, STUDENTS, { scaleTo: 20, omitAbsent: false }));
    expect(csv).toBe("student_code,score\r\n66020835,8\r\n69020490,0\r\n69020502,15.13\r\n");
    expect(csv.charCodeAt(0)).not.toBe(0xfeff);
  });

  it("formats scores without trailing zeros", () => {
    expect([formatScore(12.13), formatScore(13), formatScore(9.5), formatScore(1 / 3)]).toEqual(["12.13", "13", "9.5", "0.33"]);
  });
});

describe("excel summary", () => {
  it("has a header with full marks and marks absences", () => {
    const rows = summaryRows(buildScoreTable(EXAMS, STUDENTS, { scaleTo: 20, omitAbsent: false }), {
      no: "ลำดับ",
      studentId: "รหัส",
      name: "ชื่อ",
      total: "รวม",
      scaled: "คะแนนเก็บ (เต็ม {max})",
      outOf: "(เต็ม {max})",
      absent: "ขาด", section: "Section", maxOwn: "Full marks",
    });
    expect(rows[0]).toEqual(["ลำดับ", "รหัส", "ชื่อ", "Quiz 1 (เต็ม 10)", "Midterm (เต็ม 40)", "รวม (เต็ม 50)", "คะแนนเก็บ (เต็ม 20)"]);
    expect(rows[1]).toEqual([1, "66020835", "นางสาวก", "ขาด", 20, 20, 8]);
  });
});

describe("query", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  it("uses the default exams on first visit", () => {
    expect(parseScoreQuery(new URLSearchParams(""))).toEqual({ examIds: null, section: null, options: { scaleTo: null, omitAbsent: false } });
  });
  it("reads chosen exams, scale and absent option; ignores junk", () => {
    const q = parseScoreQuery({ chosen: "1", exam: [id, "x'; drop"], scale: "20", absent: "omit" });
    expect(q).toEqual({ examIds: [id], section: null, options: { scaleTo: 20, omitAbsent: true } });
    expect(parseScoreQuery(new URLSearchParams("scale=-3")).options.scaleTo).toBeNull();
    expect(parseScoreQuery(new URLSearchParams("chosen=1")).examIds).toEqual([]);
  });
  it("makes a safe file name", () => {
    expect(exportBaseName({ code: "221 321/A", academic_year: 2569, semester: 2 })).toBe("221_321_A_2569-2");
  });
});

describe("sections", () => {
  // Sections 1 and 2 take their own copy of the midterm; the quiz is for everyone.
  const exams: ExportExam[] = [
    { id: "quiz", title: "Quiz", maxScore: 10, sections: null },
    { id: "mid1", title: "Midterm 1", maxScore: 30, sections: ["1"] },
    { id: "mid2", title: "Midterm 2", maxScore: 40, sections: ["2"] },
  ];
  const student = (studentId: string, section: string | null, scores: Record<string, number>): ExportStudent => ({
    studentId,
    fullName: studentId,
    section,
    scores,
  });

  it("does not count another section's exam against a student", () => {
    const t = buildScoreTable(
      exams,
      [student("001", "1", { quiz: 10, mid1: 30 }), student("002", "2", { quiz: 5, mid2: 20 }), student("003", "2", {})],
      { scaleTo: 20, omitAbsent: false },
    );
    expect(t.maxVaries).toBe(true);
    expect(t.rows.map((r) => [r.maxTotal, r.total, r.score])).toEqual([
      [40, 40, 20],
      [50, 25, 10],
      [50, 0, 0],
    ]);
    expect(t.rows[2].applies).toEqual([true, false, true]);
  });

  it("counts an exam taken before the student changed section", () => {
    const t = buildScoreTable(exams, [student("001", "2", { mid1: 15 })], { scaleTo: null, omitAbsent: false });
    expect(t.rows[0]).toMatchObject({ total: 15, maxTotal: 80, applies: [true, true, true] });
  });

  it("adds section and own full marks to the Excel summary", () => {
    const t = buildScoreTable(exams, [student("001", "1", { quiz: 1 }), student("002", "2", {})], {
      scaleTo: null,
      omitAbsent: false,
    });
    const rows = summaryRows(t, {
      no: "No", studentId: "ID", name: "Name", total: "Total", scaled: "", outOf: "/{max}", absent: "absent",
      section: "Section", maxOwn: "Full marks",
    });
    expect(rows[0]).toEqual(["No", "ID", "Name", "Section", "Quiz /10", "Midterm 1 /30", "Midterm 2 /40", "Total", "Full marks"]);
    expect(rows[1]).toEqual([1, "001", "001", "1", 1, "absent", "–", 1, 40]);
  });

  it("names the file after the section and reads it from the query", () => {
    const course = { code: "2221321", academic_year: 2569, semester: 2 };
    expect(exportBaseName(course, "1")).toBe("2221321_2569-2_SEC_1");
    expect(exportBaseName(course, "-")).toBe("2221321_2569-2_SEC_none");
    expect(parseScoreQuery(new URLSearchParams("section=01")).section).toBe("1");
  });
});
