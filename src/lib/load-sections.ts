import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { sortSectionCounts, type SectionCount } from "@/lib/sections";

type Db = SupabaseClient<Database>;

/** Sections of a course with their number of students (RLS: the course's teachers and admins). */
export async function loadSectionCounts(db: Db, courseId: string): Promise<SectionCount[]> {
  const { data, error } = await db.rpc("course_section_counts", { p_course_id: courseId });
  if (error) console.error("[sections]", error.message);
  return sortSectionCounts((data ?? []) as SectionCount[]);
}

/** Section of every student of a course by profile id (dropped students too: they may have exam work). */
export async function loadStudentSections(db: Db, courseId: string): Promise<Map<string, string | null>> {
  const { data, error } = await db.from("course_enrollments").select("student_id, section").eq("course_id", courseId);
  if (error) console.error("[sections]", error.message);
  return new Map((data ?? []).map((e) => [e.student_id, e.section]));
}
