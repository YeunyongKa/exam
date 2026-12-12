import { describe, expect, it } from "vitest";
import { readSheet } from "read-excel-file/node";
import {
  cellText,
  decodeText,
  defaultPassword,
  englishFirstName,
  findHeader,
  generatePassword,
  mapHeaderRow,
  parseCsv,
  parseRegFilename,
  parseStudentRows,
  stripTitle,
} from "@/lib/import/students";
import { passwordSchema } from "@/lib/validation/auth";
import { buildXlsx, columnName, safeSheetName } from "@/lib/xlsx/write";

describe("header detection", () => {
  it("maps Thai and English headers", () => {
    expect(mapHeaderRow(["ลำดับ", "รหัสนักศึกษา", "ชื่อ-นามสกุล", "อีเมล"])).toEqual({
      studentId: 1,
      fullName: 2,
      email: 3,
    });
    expect(mapHeaderRow(["Student ID", "First Name", "Last Name", "Password"])).toEqual({
      studentId: 0,
      firstName: 1,
      lastName: 2,
      password: 3,
    });
  });

  it("treats a lone first-name column as the full name", () => {
    expect(mapHeaderRow(["รหัส", "ชื่อ"])).toEqual({ studentId: 0, fullName: 1 });
  });

  it("skips title rows above the header", () => {
    const rows = [["รายชื่อนักศึกษา วิชา CS101"], [], ["ที่", "รหัสนักศึกษา", "คำนำหน้า", "ชื่อ", "นามสกุล"]];
    expect(findHeader(rows)?.index).toBe(2);
  });
});

describe("parseStudentRows", () => {
  it("builds names, normalises IDs and validates rows", () => {
    const result = parseStudentRows([
      ["รหัสนักศึกษา", "คำนำหน้า", "ชื่อ", "นามสกุล", "อีเมล", "รหัสผ่าน"],
      [65012345, "นาย", "สมชาย", "ใจดี", "", ""],
      ["65-0001a ", "นางสาว", "สมหญิง", "รักเรียน", "SOM@Example.com", "abc12345"],
      ["", "", "", "", "", ""],
      ["bad id!", "", "X", "", "not-an-email", "short1"],
      ["65012345", "", "ซ้ำ", "", "", ""],
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [a, b, c, d] = result.rows;
    expect(a).toMatchObject({ row: 2, studentId: "65012345", fullName: "นายสมชาย ใจดี", email: null, errors: [] });
    expect(b).toMatchObject({ studentId: "65-0001A", fullName: "นางสาวสมหญิง รักเรียน", email: "som@example.com", password: "abc12345", errors: [] });
    expect(c.row).toBe(5);
    expect(c.errors).toEqual(["invalid_id", "invalid_email", "password_too_short"]);
    expect(d.errors).toEqual(["duplicate_in_file"]);
    expect(result.rows).toHaveLength(4);
  });

  it("reports missing header, empty files and too many rows", () => {
    expect(parseStudentRows([["a", "b"], [1, 2]])).toEqual({ ok: false, error: "no_header" });
    expect(parseStudentRows([["student_id", "name"]])).toEqual({ ok: false, error: "no_rows" });
    const many = [["id", "name"], ...Array.from({ length: 1001 }, (_, i) => [`S${100000 + i}`, "x"])];
    expect(parseStudentRows(many)).toEqual({ ok: false, error: "too_many_rows" });
  });

  it("keeps all digits of numeric IDs", () => {
    expect(cellText(6512345678)).toBe("6512345678");
    expect(cellText("  a   b ")).toBe("a b");
  });
});

describe("CSV", () => {
  it("parses quoted fields, CRLF and semicolons", () => {
    expect(parseCsv('id,name\r\n1,"Doe, John"\r\n2,"say ""hi"""')).toEqual([
      ["id", "name"],
      ["1", "Doe, John"],
      ["2", 'say "hi"'],
    ]);
    expect(parseCsv("id;name\n1;A\n")).toEqual([["id", "name"], ["1", "A"]]);
  });

  it("decodes UTF-8 with BOM and Thai Windows-874", () => {
    const utf8 = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("ชื่อ")]);
    expect(decodeText(utf8)).toBe("ชื่อ");
    // "ชื่อ" in TIS-620 / Windows-874
    expect(decodeText(new Uint8Array([0xaa, 0xd7, 0xe8, 0xcd]))).toBe("ชื่อ");
  });
});

describe("generatePassword", () => {
  it("always satisfies the password policy and varies", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const p = generatePassword();
      expect(passwordSchema.safeParse(p).success).toBe(true);
      expect(p).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
      seen.add(p);
    }
    expect(seen.size).toBeGreaterThan(295);
  });
});

describe("xlsx writer", () => {
  it("names columns", () => {
    expect([0, 25, 26, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]);
    expect(safeSheetName("a/b:c*?[x]")).toBe("a b c   x");
  });

  it("writes a file that the importer reads back, with Thai text and leading zeros", async () => {
    const bytes = buildXlsx([
      {
        name: "students",
        rows: [
          ["รหัสนักศึกษา", "ชื่อ-นามสกุล", "คะแนน"],
          ["0650001", "นายทดสอบ <&> \"quoted\"", 12.5],
        ],
        widths: [14, 30, 8],
      },
    ]);
    const rows = await readSheet(Buffer.from(bytes));
    expect(rows).toEqual([
      ["รหัสนักศึกษา", "ชื่อ-นามสกุล", "คะแนน"],
      ["0650001", 'นายทดสอบ <&> "quoted"', 12.5],
    ]);
    const parsed = parseStudentRows(rows as unknown[][]);
    expect(parsed.ok && parsed.rows[0].studentId).toBe("0650001");
  });
});

// Same layout as a reg.up.ac.th export (UTF-8 with BOM, LF); made-up people.
const REG_CSV =
  "\uFEFFSTUDENT_CODE,NAME_TH,NAME_EN,COURSE_CODE,COURSE_NAME_TH,COURSE_NAME_EN\n" +
  "68011111,นายสมชาย ใจดี,Mr. SOMCHAI  JAIDEE,210701065,หลักสูตรวิทยาศาสตรบัณฑิต สาขาวิชาเทคโนโลยีสารสนเทศ,Bachelor of Science Program in Information Technology\n" +
  "68022222,นางสาวสมหญิง รักเรียน,Miss SOMYING  RAK-RIAN,210701065,หลักสูตรวิทยาศาสตรบัณฑิต สาขาวิชาเทคโนโลยีสารสนเทศ,Bachelor of Science Program in Information Technology\n" +
  "68033333,นางมาลี ดีงาม,,210701065,x,y\n";

describe("reg.up.ac.th export", () => {
  it("reads the Thai name as the name and keeps the English name", () => {
    const rows = parseCsv(decodeText(new TextEncoder().encode(REG_CSV)));
    const result = parseStudentRows(rows);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows.map((r) => [r.studentId, r.fullName, r.nameEn, r.errors])).toEqual([
      ["68011111", "นายสมชาย ใจดี", "SOMCHAI JAIDEE", []],
      ["68022222", "นางสาวสมหญิง รักเรียน", "SOMYING RAK-RIAN", []],
      ["68033333", "นางมาลี ดีงาม", "", []],
    ]);
  });

  it("does not take COURSE_CODE (the degree programme) as the student ID", () => {
    expect(mapHeaderRow(["STUDENT_CODE", "NAME_TH", "NAME_EN", "COURSE_CODE"])).toEqual({
      studentId: 0,
      fullName: 1,
      nameEn: 2,
    });
  });

  it("uses the English name as the name when there is no Thai name", () => {
    const result = parseStudentRows([["STUDENT_CODE", "NAME_EN"], ["68011111", "Mr. SOMCHAI  JAIDEE"]]);
    expect(result.ok && result.rows[0].fullName).toBe("SOMCHAI JAIDEE");
  });
});

describe("default password", () => {
  it("strips English titles", () => {
    expect(stripTitle("Mr. PEERAPHON  SRIKAN")).toBe("PEERAPHON SRIKAN");
    expect(stripTitle("Miss CHATPATHOMPON  SONNUWAT")).toBe("CHATPATHOMPON SONNUWAT");
    expect(stripTitle("Mrs.MALEE DEENGAM")).toBe("MALEE DEENGAM");
    expect(stripTitle("MISSANA KHAM")).toBe("MISSANA KHAM");
    expect(stripTitle("Miss")).toBe("Miss");
  });

  it("is <student ID>@<First name> with only the first letter capitalised", () => {
    expect(englishFirstName("Mr. PEERAPHON  SRIKAN")).toBe("Peeraphon");
    expect(defaultPassword("68020602", "PEERAPHON SRIKAN")).toBe("68020602@Peeraphon");
    expect(defaultPassword("68020602", "Mr. PEERAPHON  SRIKAN")).toBe("68020602@Peeraphon");
    expect(passwordSchema.safeParse(defaultPassword("68022222", "SOMYING RAK-RIAN")).success).toBe(true);
  });

  it("returns null without a usable English name", () => {
    expect(defaultPassword("68033333", "")).toBeNull();
    expect(defaultPassword("68033333", "สมชาย")).toBeNull();
  });
});

describe("parseRegFilename", () => {
  it("reads year, term, course and section", () => {
    expect(parseRegFilename("2569_2_2221321_SEC_1.csv")).toEqual({
      academicYear: 2569,
      semester: 2,
      courseCode: "2221321",
      section: "1",
    });
    expect(parseRegFilename("C:\\Downloads\\2569_1_2221321_SEC_12 (1).csv")?.section).toBe("12");
    expect(parseRegFilename("students.csv")).toBeNull();
    expect(parseRegFilename("2569_4_2221321_SEC_1.csv")).toBeNull();
  });
});
