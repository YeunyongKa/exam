import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { buildTree } from "@/lib/bank/tree";
import type { CourseOption } from "./forms";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type BankCategory = {
  id: string;
  /** Full folder path, e.g. "MIS / บทที่ 2" (what lists and pickers show). */
  name: string;
  /** The folder's own name. */
  leaf: string;
  parentId: string | null;
  /** 0 for a top folder. */
  depth: number;
  courseId: string | null;
  courseLabel: string | null;
  mine: boolean;
  ownerName: string | null;
  count: number;
};

/**
 * Categories (folders) the user can use, own and shared with their courses, in
 * tree order (each folder followed by its sub-folders), and courses to share with.
 */
export async function loadBankCategories(
  supabase: Supabase,
  userId: string,
): Promise<{ categories: BankCategory[]; courses: CourseOption[] }> {
  const [{ data: rows }, { data: courseRows }] = await Promise.all([
    supabase
      .from("question_bank_categories")
      .select("id, name, parent_id, owner_id, course_id, owner:profiles (full_name), course:courses (code, name), question_bank_items (count)")
      .order("name"),
    supabase
      .from("courses")
      .select("id, code, name, academic_year, semester")
      .eq("is_active", true)
      .order("academic_year", { ascending: false })
      .order("semester", { ascending: false })
      .order("code"),
  ]);
  const flat = (rows ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    parentId: c.parent_id,
    courseId: c.course_id,
    courseLabel: c.course ? `${c.course.code} ${c.course.name}` : null,
    mine: c.owner_id === userId,
    ownerName: c.owner?.full_name ?? null,
    count: c.question_bank_items[0]?.count ?? 0,
  }));
  // Own top folders first, then shared ones; by name (Thai-aware).
  const categories: BankCategory[] = buildTree(flat).map((c) => ({ ...c, name: c.path }));
  const courses = (courseRows ?? []).map((c) => ({
    id: c.id,
    label: `${c.code} ${c.name} (${c.semester}/${c.academic_year})`,
  }));
  return { categories, courses };
}
