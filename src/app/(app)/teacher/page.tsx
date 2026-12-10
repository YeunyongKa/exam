import { BookOpen, Info } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export default async function TeacherDashboard() {
  const user = await requireRole("teacher", "admin");
  const { dict } = await getDictionary();
  const supabase = await createClient();

  // RLS limits this to courses the teacher is assigned to (all, for admins).
  const { data: courses } = await supabase
    .from("courses")
    .select(
      "id, code, name, academic_year, semester, is_active, course_enrollments(count), examinations(count)",
    )
    .order("academic_year", { ascending: false })
    .order("semester", { ascending: false })
    .order("code");

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">
        {dict.dashboard.welcome}, {user.fullName}
      </h1>
      <p className="flex items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
        <Info className="size-4" aria-hidden />
        {dict.dashboard.comingNext}
      </p>
      <Card>
        <CardHeader title={dict.dashboard.myCourses} />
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
                  <tr key={c.id}>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <BookOpen className="size-4 text-brand-700" aria-hidden />
                        <span className="font-medium">{c.code}</span> {c.name}
                        {!c.is_active ? <Badge>{dict.users.inactive}</Badge> : null}
                      </div>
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
