import Link from "next/link";
import { BookOpen, ClipboardList, GraduationCap, ShieldCheck, Users } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { formatDateTime } from "@/lib/format";
import { Card, CardHeader, StatCard } from "@/components/ui/card";
import { judge0Setup } from "@/lib/judge0/self-test";
import { Judge0Status } from "./judge0-status";

export default async function AdminDashboard() {
  const user = await requireRole("admin");
  const { dict, locale } = await getDictionary();
  const supabase = await createClient();

  const count = (role: "student" | "teacher" | "admin") =>
    supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", role);

  const [students, teachers, admins, courses, exams, audit] = await Promise.all([
    count("student"),
    count("teacher"),
    count("admin"),
    supabase.from("courses").select("id", { count: "exact", head: true }),
    supabase.from("examinations").select("id", { count: "exact", head: true }),
    supabase
      .from("audit_logs")
      .select("id, action, table_name, record_id, actor_id, created_at")
      .order("created_at", { ascending: false })
      .limit(15),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">
          {dict.dashboard.welcome}, {user.fullName}
        </h1>
        <Link
          href="/admin/users"
          className="inline-flex items-center gap-2 rounded-md bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800"
        >
          <Users className="size-4" aria-hidden />
          {dict.nav.users}
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label={dict.dashboard.students} value={students.count ?? 0} icon={<GraduationCap className="size-5" />} />
        <StatCard label={dict.dashboard.teachers} value={teachers.count ?? 0} icon={<Users className="size-5" />} />
        <StatCard label={dict.dashboard.admins} value={admins.count ?? 0} icon={<ShieldCheck className="size-5" />} />
        <StatCard label={dict.dashboard.courses} value={courses.count ?? 0} icon={<BookOpen className="size-5" />} />
        <StatCard label={dict.dashboard.exams} value={exams.count ?? 0} icon={<ClipboardList className="size-5" />} />
      </div>
      <Judge0Status setup={judge0Setup()} L={dict.judge0Admin} errors={dict.errors} />
      <Card>
        <CardHeader title={dict.dashboard.recentAudit} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100">
              {(audit.data ?? []).map((row) => (
                <tr key={row.id}>
                  <td className="whitespace-nowrap px-5 py-2 text-slate-500">
                    {formatDateTime(row.created_at, locale)}
                  </td>
                  <td className="px-5 py-2 font-mono text-xs">{row.action}</td>
                  <td className="px-5 py-2 text-slate-600">{row.table_name ?? ""}</td>
                  <td className="px-5 py-2 font-mono text-xs text-slate-500">
                    {row.actor_id?.slice(0, 8) ?? "system"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
