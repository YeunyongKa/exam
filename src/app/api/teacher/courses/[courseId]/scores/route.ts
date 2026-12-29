import type { NextRequest } from "next/server";
import { authorize } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { isUuid } from "@/lib/actions/helpers";
import { loadCourseScores } from "@/lib/export/load-scores";
import { buildScoreTable, exportBaseName, parseScoreQuery, summaryRows, toRegCsv } from "@/lib/export/scores";
import { buildXlsx, XLSX_MIME } from "@/lib/xlsx/write";

/**
 * Score export of a course:
 *   ?format=reg  CSV for the reg.up.ac.th coursework-score import (student_code,score)
 *   ?format=xlsx Excel summary with names and each exam
 * Same options as the "Scores" tab (exam, scale, absent, section). Row Level Security
 * limits the data to teachers of the course and administrators.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/teacher/courses/[courseId]/scores">) {
  const user = await authorize("teacher", "admin");
  if (!user) return new Response("Forbidden", { status: 403 });
  const { courseId } = await ctx.params;
  if (!isUuid(courseId)) return new Response("Not found", { status: 404 });

  const sp = request.nextUrl.searchParams;
  const { examIds, section, options } = parseScoreQuery(sp);
  const data = await loadCourseScores(await createClient(), courseId, examIds, section);
  if (!data) return new Response("Not found", { status: 404 });
  const table = buildScoreTable(data.exams, data.students, options);
  const base = exportBaseName(data.course, section);
  const headers = { "Cache-Control": "no-store" };

  if (sp.get("format") === "xlsx") {
    const { dict } = await getDictionary();
    const L = dict.scoreExport;
    const rows = summaryRows(table, {
      no: L.colNo,
      studentId: L.colStudentId,
      name: L.colName,
      total: L.colTotal,
      scaled: L.colScaled,
      outOf: L.outOf,
      absent: L.absentCell,
      section: dict.sections.title,
      maxOwn: L.colMaxOwn,
    });
    const widths = [
      6,
      14,
      32,
      ...(table.rows.some((r) => r.section !== null) ? [10] : []),
      ...table.exams.map(() => 18),
      14,
      ...(table.maxVaries ? [14] : []),
      ...(table.scaleTo !== null ? [20] : []),
    ];
    const bytes = buildXlsx([{ name: L.sheetName, rows, widths }]);
    return new Response(bytes as BodyInit, {
      headers: {
        ...headers,
        "Content-Type": XLSX_MIME,
        "Content-Disposition": `attachment; filename="scores_${base}.xlsx"`,
      },
    });
  }

  return new Response(toRegCsv(table), {
    headers: {
      ...headers,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="reg_score_${base}.csv"`,
    },
  });
}
