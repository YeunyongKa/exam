import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { perStudentMaxScore } from "@/lib/exam/randomize";
import { NO_SECTION, examCoversSection, inSection } from "@/lib/sections";
import { round2, type ExportExam, type ExportStudent } from "./scores";

export type CourseScores = {
  course: { id: string; code: string; name: string; academic_year: number; semester: number };
  /** Every examination of the course, oldest first (drafts included, flagged). */
  allExams: (ExportExam & { status: Database["public"]["Enums"]["exam_status"] })[];
  /** The examinations chosen for the export. */
  exams: ExportExam[];
  /** Active students of the course with their score per chosen exam. */
  students: ExportStudent[];
  /** Final submissions of the chosen exams that are still waiting for Judge0. */
  ungraded: number;
  /** Essay answers of the chosen exams that the teacher has not scored yet (count as 0). */
  waitingForTeacher: number;
};

/**
 * Loads the data of a course score export with the caller's own client, so
 * Row Level Security decides: only teachers of the course and administrators
 * get anything. Returns null when the course is not visible.
 *
 * The score of an exam is the sum of the final submissions' final_score
 * (manual score when the teacher gave one, otherwise the automatic score),
 * the same number as the "Total" column of the grading results page.
 */
export async function loadCourseScores(
  db: SupabaseClient<Database>,
  courseId: string,
  examIds: string[] | null,
  /** Only this section (NO_SECTION = students without one); null = everyone. */
  section: string | null = null,
): Promise<CourseScores | null> {
  const { data: course } = await db
    .from("courses")
    .select("id, code, name, academic_year, semester")
    .eq("id", courseId)
    .maybeSingle();
  if (!course) return null;

  const { data: examRows } = await db
    .from("examinations")
    .select("id, title, status, start_at, sections, examination_questions (max_score, draw_group_id), examination_question_groups (id, draw_count)")
    .eq("course_id", courseId)
    .order("start_at", { ascending: true });
  const allExams = (examRows ?? []).map((e) => ({
    id: e.id,
    title: e.title,
    status: e.status,
    sections: e.sections,
    // Per student: with random groups each student answers only draw_count of a group.
    maxScore: round2(perStudentMaxScore(e.examination_questions, e.examination_question_groups)),
  }));
  const wanted = examIds === null
      ? allExams
          .filter(
            (e) =>
              e.status !== "draft" &&
              (section === null || examCoversSection(e.sections, section === NO_SECTION ? null : section)),
          )
          .map((e) => e.id)
      : examIds;
  const exams = allExams.filter((e) => wanted.includes(e.id)).map(({ id, title, maxScore, sections }) => ({ id, title, maxScore, sections }));

  const [{ data: enrollments }, sessionsResult] = await Promise.all([
    db
      .from("course_enrollments")
      .select("student_id, section, student:profiles!course_enrollments_student_id_fkey (id, student_id, full_name)")
      .eq("course_id", courseId)
      .eq("status", "active"),
    exams.length
      ? db
          .from("examination_sessions")
          .select("examination_id, student_id, submissions (final_score, status, is_final)")
          .in(
            "examination_id",
            exams.map((e) => e.id),
          )
          .eq("submissions.is_final", true)
      : Promise.resolve({ data: [] as never[] }),
  ]);

  const members = (enrollments ?? []).filter((e) => inSection(e.section, section));
  const memberIds = new Set(members.map((e) => e.student_id));
  const byStudent = new Map<string, Record<string, number>>();
  let ungraded = 0;
  let waitingForTeacher = 0;
  for (const s of sessionsResult.data ?? []) {
    // The warnings below are about this section only.
    if (section !== null && !memberIds.has(s.student_id)) continue;
    const finals = s.submissions.filter((x) => x.is_final);
    ungraded += finals.filter((x) => x.status === "pending" || x.status === "grading").length;
    // Only essays end up graded without any score (no automatic score).
    waitingForTeacher += finals.filter((x) => x.status === "graded" && x.final_score === null).length;
    const score = finals.reduce((sum, x) => sum + Number(x.final_score ?? 0), 0);
    const m = byStudent.get(s.student_id) ?? {};
    m[s.examination_id] = round2(score);
    byStudent.set(s.student_id, m);
  }

  const students: ExportStudent[] = [];
  for (const e of members) {
    if (!e.student?.student_id) continue;
    students.push({
      studentId: e.student.student_id,
      fullName: e.student.full_name,
      section: e.section,
      scores: byStudent.get(e.student.id) ?? {},
    });
  }
  return { course, allExams, exams, students, ungraded, waitingForTeacher };
}
