import "server-only";
import type { createClient } from "@/lib/supabase/server";
import type { CourseOption } from "./forms";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type BankCategory = {
  id: string;
  name: string;
  courseId: string | null;
  courseLabel: string | null;
  mine: boolean;
  ownerName: string | null;
  count: number;
};

/** Categories the user can use (own and shared with their courses), and courses to share with. */
export async function loadBankCategories(
  supabase: Supabase,
  userId: string,
): Promise<{ categories: BankCategory[]; courses: CourseOption[] }> {
  const [{ data: rows }, { data: courseRows }] = await Promise.all([
    supabase
      .from("question_bank_categories")
      .select("id, name, owner_id, course_id, owner:profiles (full_name), course:courses (code, name), question_bank_items (count)")
      .order("name"),
    supabase
      .from("courses")
      .select("id, code, name, academic_year, semester")
      .eq("is_active", true)
      .order("academic_year", { ascending: false })
      .order("semester", { ascending: false })
      .order("code"),
  ]);
  const categories = (rows ?? [])
    .map((c) => ({
      id: c.id,
      name: c.name,
      courseId: c.course_id,
      courseLabel: c.course ? `${c.course.code} ${c.course.name}` : null,
      mine: c.owner_id === userId,
      ownerName: c.owner?.full_name ?? null,
      count: c.question_bank_items[0]?.count ?? 0,
    }))
    // Own categories first, then shared ones; by name (Thai-aware).
    .sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name, "th"));
  const courses = (courseRows ?? []).map((c) => ({
    id: c.id,
    label: `${c.code} ${c.name} (${c.semester}/${c.academic_year})`,
  }));
  return { categories, courses };
}
