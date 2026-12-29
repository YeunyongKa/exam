/**
 * Course score export (pure functions, unit-tested). Data loading lives in
 * load-scores.ts (server only); the download in the route handler
 * /api/teacher/courses/[courseId]/scores.
 *
 * Two outputs:
 *  - the reg.up.ac.th coursework-score import file: CSV, header
 *    "student_code,score", CRLF line ends, no BOM (ASCII only), one row per
 *    student, score with at most 2 decimals (e.g. 12.13);
 *  - an Excel summary for the teacher: ID, name, each exam, total.
 *
 * Students come in the order of the reg roster, which is ascending student ID.
 */
import { NO_SECTION, examCoversSection, parseSectionParam } from "@/lib/sections";


export type ExportExam = {
  id: string;
  title: string;
  maxScore: number;
  /** Sections that take this exam; null / absent = every section. */
  sections?: string[] | null;
};

export type ExportStudent = {
  studentId: string;
  fullName: string;
  section?: string | null;
  /** Score per exam id; an exam the student never started is absent. */
  scores: Record<string, number>;
};

export type ScoreOptions = {
  /** Scale the total so that full marks equal this number (e.g. 20). null = raw total. */
  scaleTo: number | null;
  /** Leave out students who started none of the chosen exams. */
  omitAbsent: boolean;
};

export type ScoreRow = {
  no: number;
  studentId: string;
  fullName: string;
  section: string | null;
  /** Per exam, in the order of `exams`; null = did not take it. */
  scores: (number | null)[];
  /** Per exam: false = not for this student's section, so it is not counted at all. */
  applies: boolean[];
  /** Full marks of the exams that apply to this student. */
  maxTotal: number;
  /** Sum of the exam scores (missing exams count as 0). */
  total: number;
  /** total scaled to options.scaleTo, or equal to total. */
  score: number;
  tookAny: boolean;
};

export type ScoreTable = {
  exams: ExportExam[];
  /** Full marks per student: the largest one when sections take different exams. */
  maxTotal: number;
  /** Students have different full marks (see ScoreRow.maxTotal). */
  maxVaries: boolean;
  scaleTo: number | null;
  rows: ScoreRow[];
};

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** 12.13, 13, 9.5: no trailing zeros, no thousands separator. */
export function formatScore(n: number): string {
  return String(round2(n));
}

export function compareStudentIds(a: string, b: string): number {
  // Same length (all UP IDs): plain comparison equals numeric order.
  if (a.length !== b.length && /^\d+$/.test(a) && /^\d+$/.test(b)) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function buildScoreTable(
  exams: ExportExam[],
  students: ExportStudent[],
  options: ScoreOptions,
): ScoreTable {
  const scaleTo = options.scaleTo !== null && options.scaleTo > 0 ? options.scaleTo : null;
  const sorted = [...students].sort((a, b) => compareStudentIds(a.studentId, b.studentId));
  const rows: ScoreRow[] = [];
  for (const s of sorted) {
    const section = s.section ?? null;
    const scores = exams.map((e) => (e.id in s.scores ? round2(s.scores[e.id]) : null));
    // An exam the student took always counts, also after a change of section.
    const applies = exams.map((e, i) => scores[i] !== null || examCoversSection(e.sections, section));
    const max = round2(exams.reduce((sum, e, i) => sum + (applies[i] ? e.maxScore : 0), 0));
    const tookAny = scores.some((x) => x !== null);
    if (options.omitAbsent && !tookAny) continue;
    const total = round2(scores.reduce<number>((sum, x) => sum + (x ?? 0), 0));
    const score = scaleTo === null ? total : max > 0 ? round2((total * scaleTo) / max) : 0;
    rows.push({
      no: rows.length + 1,
      studentId: s.studentId,
      fullName: s.fullName,
      section,
      scores,
      applies,
      maxTotal: max,
      total,
      score,
      tookAny,
    });
  }
  const maxes = new Set(rows.map((r) => r.maxTotal));
  const maxTotal = rows.length ? Math.max(...maxes) : round2(exams.reduce((sum, e) => sum + e.maxScore, 0));
  return { exams, maxTotal, maxVaries: maxes.size > 1, scaleTo, rows };
}

/** The reg.up.ac.th import file, exactly like its sample: student_code,score with CRLF. */
export function toRegCsv(table: ScoreTable): string {
  const lines = ["student_code,score", ...table.rows.map((r) => `${r.studentId},${formatScore(r.score)}`)];
  return lines.join("\r\n") + "\r\n";
}

export type SummaryLabels = {
  no: string;
  studentId: string;
  name: string;
  total: string;
  /** "{score}" is replaced with the scale, e.g. "Coursework score (out of {max})". */
  scaled: string;
  outOf: string;
  absent: string;
  section: string;
  maxOwn: string;
};

/** Rows for the Excel summary sheet (header first). */
export function summaryRows(table: ScoreTable, L: SummaryLabels): (string | number | null)[][] {
  const outOf = (max: number) => L.outOf.replace("{max}", formatScore(max));
  const withSection = table.rows.some((r) => r.section !== null);
  const header: (string | number | null)[] = [
    L.no,
    L.studentId,
    L.name,
    ...(withSection ? [L.section] : []),
    ...table.exams.map((e) => `${e.title} ${outOf(e.maxScore)}`),
    // Sections with different exams: each student's own full marks get a column.
    ...(table.maxVaries ? [L.total, L.maxOwn] : [`${L.total} ${outOf(table.maxTotal)}`]),
  ];
  if (table.scaleTo !== null) header.push(L.scaled.replace("{max}", formatScore(table.scaleTo)));
  const body = table.rows.map((r) => {
    const row: (string | number | null)[] = [
      r.no,
      r.studentId,
      r.fullName,
      ...(withSection ? [r.section] : []),
      ...r.scores.map((x, i) => x ?? (r.applies[i] ? L.absent : "–")),
      r.total,
      ...(table.maxVaries ? [r.maxTotal] : []),
    ];
    if (table.scaleTo !== null) row.push(r.score);
    return row;
  });
  return [header, ...body];
}

/** "2221321_2569-2" or "2221321_2569-2_SEC_1" style base name, safe for any file system. */
export function exportBaseName(
  course: { code: string; academic_year: number; semester: number },
  section: string | null = null,
): string {
  return `${course.code}_${course.academic_year}-${course.semester}${section === null ? "" : `_SEC_${section === NO_SECTION ? "none" : section}`}`.replace(/[^\w.-]+/g, "_");
}

/** Reads the export options from the query string (?exam=…&exam=…&scale=20&absent=omit&section=1). */
export function parseScoreQuery(sp: URLSearchParams | Record<string, string | string[] | undefined>): {
  examIds: string[] | null;
  section: string | null;
  options: ScoreOptions;
} {
  const all = (k: string): string[] => {
    if (sp instanceof URLSearchParams) return sp.getAll(k);
    const v = sp[k];
    return v === undefined ? [] : Array.isArray(v) ? v : [v];
  };
  const exams = all("exam").filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  const scaleRaw = all("scale")[0]?.trim() ?? "";
  const scale = scaleRaw === "" ? NaN : Number(scaleRaw);
  return {
    // No exam chosen yet (first visit): the caller picks the default set.
    examIds: all("chosen")[0] === "1" ? exams : null,
    section: parseSectionParam(all("section")[0]),
    options: {
      scaleTo: Number.isFinite(scale) && scale > 0 && scale <= 1000 ? round2(scale) : null,
      omitAbsent: all("absent")[0] === "omit",
    },
  };
}
