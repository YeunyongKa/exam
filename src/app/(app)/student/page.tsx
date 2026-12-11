import Link from "next/link";
import { BookOpen, CalendarClock } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { formatDateTime } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export default async function StudentDashboard() {
  const user = await requireRole("student");
  const { dict, locale } = await getDictionary();
  const supabase = await createClient();

  // RLS returns only this student's active enrolments and published exams.
  const [{ data: enrollments }, { data: exams }] = await Promise.all([
    supabase
      .from("course_enrollments")
      .select("course:courses (id, code, name, academic_year, semester)")
      .eq("student_id", user.id)
      .eq("status", "active"),
    supabase
      .from("examinations")
      .select("id, title, status, start_at, end_at, course:courses (code, name)")
      .order("start_at", { ascending: true })
      .limit(50),
  ]);

  const courses = (enrollments ?? []).flatMap((e) => (e.course ? [e.course] : []));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">
        {dict.dashboard.welcome}, {user.fullName}
      </h1>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={dict.dashboard.upcomingExams} />
          {exams && exams.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {exams.map((exam) => (
                <li key={exam.id} className="flex items-start gap-3 px-5 py-3">
                  <CalendarClock className="mt-0.5 size-5 text-brand-700" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <Link href={`/student/exams/${exam.id}`} className="font-medium text-brand-800 hover:underline">
                      {exam.title}
                    </Link>
                    <p className="text-sm text-slate-600">
                      {exam.course?.code} {exam.course?.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {dict.dashboard.examStart} {formatDateTime(exam.start_at, locale)} ·{" "}
                      {dict.dashboard.examEnd} {formatDateTime(exam.end_at, locale)}
                    </p>
                  </div>
                  <Badge tone={exam.status === "published" ? "green" : "slate"}>
                    {dict.dashboard.status[exam.status]}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-6 text-sm text-slate-500">{dict.dashboard.noExams}</p>
          )}
        </Card>
        <Card>
          <CardHeader title={dict.dashboard.myCourses} />
          {courses.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {courses.map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-5 py-3">
                  <BookOpen className="size-5 text-brand-700" aria-hidden />
                  <div>
                    <p className="font-medium">
                      {c.code} {c.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {dict.dashboard.semester} {c.semester}/{c.academic_year}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-6 text-sm text-slate-500">{dict.dashboard.noCourses}</p>
          )}
        </Card>
      </div>
    </div>
  );
}
