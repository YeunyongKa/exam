import Link from "next/link";
import { BookOpen, Plus } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";

export default async function TeacherDashboard({ searchParams }: PageProps<"/teacher">) {
  const user = await requireRole("teacher", "admin");
  const { dict } = await getDictionary();
  const showInactive = (await searchParams).all === "1";
  const supabase = await createClient();

  // RLS limits this to courses the teacher is assigned to (all, for admins).
  let query = supabase
    .from("courses")
    .select(
      "id, code, name, academic_year, semester, is_active, course_enrollments(count), examinations(count)",
    )
    .order("academic_year", { ascending: false })
    .order("semester", { ascending: false })
    .order("code");
  if (!showInactive) query = query.eq("is_active", true);
  const { data: courses } = await query;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">
          {dict.dashboard.welcome}, {user.fullName}
        </h1>
        <Link href="/teacher/courses/new" className={buttonClass("primary")}>
          <Plus className="size-4" aria-hidden />
          {dict.courses.new}
        </Link>
      </div>
      <Card>
        <CardHeader
          title={user.role === "admin" ? dict.courses.title : dict.dashboard.myCourses}
          action={
            <Link
              href={showInactive ? "/teacher" : "/teacher?all=1"}
              className="text-sm text-brand-700 hover:underline"
            >
              {showInactive ? dict.courses.active : dict.courses.showInactive}
            </Link>
          }
        />
        {courses && courses.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-slate-600">
                <tr>
                  <th className="px-5 py-2 font-medium">{dict.dashboard.courses}</th>
                  <th className="px-5 py-2 font-medium">{dict.dashboard.semester}</th>
                  <th className="px-5 py-2 text-right font-medium">{dict.dashboard.enrolled}</th>
                  <th className="px-5 py-2 text-right font-medium">{dict.dashboard.exams}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {courses.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3">
                      <Link href={`/teacher/courses/${c.id}`} className="flex items-center gap-2 hover:underline">
                        <BookOpen className="size-4 text-brand-700" aria-hidden />
                        <span className="font-medium">{c.code}</span> {c.name}
                        {!c.is_active ? <Badge>{dict.courses.inactive}</Badge> : null}
                      </Link>
                    </td>
                    <td className="px-5 py-3">
                      {c.semester}/{c.academic_year}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums">
                      {c.course_enrollments[0]?.count ?? 0}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums">
                      {c.examinations[0]?.count ?? 0}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 py-6 text-sm text-slate-500">{dict.dashboard.noCourses}</p>
        )}
      </Card>
    </div>
  );
}
