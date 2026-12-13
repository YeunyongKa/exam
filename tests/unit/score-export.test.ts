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
      absent: "ขาด",
    });
    expect(rows[0]).toEqual(["ลำดับ", "รหัส", "ชื่อ", "Quiz 1 (เต็ม 10)", "Midterm (เต็ม 40)", "รวม (เต็ม 50)", "คะแนนเก็บ (เต็ม 20)"]);
    expect(rows[1]).toEqual([1, "66020835", "นางสาวก", "ขาด", 20, 20, 8]);
  });
});

describe("query", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  it("uses the default exams on first visit", () => {
    expect(parseScoreQuery(new URLSearchParams(""))).toEqual({ examIds: null, options: { scaleTo: null, omitAbsent: false } });
  });
  it("reads chosen exams, scale and absent option; ignores junk", () => {
    const q = parseScoreQuery({ chosen: "1", exam: [id, "x'; drop"], scale: "20", absent: "omit" });
    expect(q).toEqual({ examIds: [id], options: { scaleTo: 20, omitAbsent: true } });
    expect(parseScoreQuery(new URLSearchParams("scale=-3")).options.scaleTo).toBeNull();
    expect(parseScoreQuery(new URLSearchParams("chosen=1")).examIds).toEqual([]);
  });
  it("makes a safe file name", () => {
    expect(exportBaseName({ code: "221 321/A", academic_year: 2569, semester: 2 })).toBe("221_321_A_2569-2");
  });
});
