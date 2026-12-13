import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ClipboardList, FileSpreadsheet, Plus, Search } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { formatDateTime } from "@/lib/format";
import { isUuid } from "@/lib/actions/helpers";
import {
  deleteCourse,
  removeEnrollment,
  removeTeacher,
  setEnrollmentStatus,
} from "@/lib/actions/courses";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/button";
import { ActionButton } from "@/components/forms";
import { EXAM_STATUS_TONE } from "@/components/exam-status";
import { CourseForm } from "../course-form";
import { AssignTeacherForm, EnrollByIdForm, ResetPasswordForm } from "./forms";

const TABS = ["exams", "students", "teachers", "settings"] as const;
type Tab = (typeof TABS)[number];

export default async function CoursePage({ params, searchParams }: PageProps<"/teacher/courses/[courseId]">) {
  const user = await requireRole("teacher", "admin");
  const { courseId } = await params;
  if (!isUuid(courseId)) notFound();
  const sp = await searchParams;
  const tab: Tab = TABS.includes(sp.tab as Tab) ? (sp.tab as Tab) : "exams";
  const { dict, locale } = await getDictionary();
  const supabase = await createClient();

  // RLS: only the course's teachers and administrators get a row.
  const { data: course } = await supabase
    .from("courses")
    .select("id, code, name, description, academic_year, semester, is_active")
    .eq("id", courseId)
    .maybeSingle();
  if (!course) notFound();

  const confirm = { prompt: dict.common.confirm, yes: dict.common.yes, cancel: dict.common.cancel };
  const tabHref = (k: Tab) => `/teacher/courses/${courseId}?tab=${k}`;

  return (
    <div className="space-y-6">
      <Link href="/teacher" className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {dict.courses.back}
      </Link>
      <div>
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
          <span>{course.code}</span>
          <span className="font-normal">{course.name}</span>
          {!course.is_active ? <Badge>{dict.courses.inactive}</Badge> : null}
        </h1>
        <p className="text-sm text-slate-600">
          {dict.courses.semester} {course.semester}/{course.academic_year}
        </p>
      </div>

      <nav aria-label="Course" className="flex flex-wrap gap-1 border-b border-slate-200">
        {TABS.map((k) => (
          <Link
            key={k}
            href={tabHref(k)}
            aria-current={tab === k ? "page" : undefined}
            className={`-mb-px rounded-t-md border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              tab === k
                ? "border-brand-800 bg-brand-700 text-white"
                : "border-transparent bg-brand-50 text-brand-800 hover:bg-brand-100"
            }`}
          >
            {dict.courses.tabs[k]}
          </Link>
        ))}
      </nav>

      {tab === "exams" ? <ExamsTab courseId={courseId} /> : null}
      {tab === "students" ? <StudentsTab courseId={courseId} q={typeof sp.q === "string" ? sp.q : ""} /> : null}
      {tab === "teachers" ? <TeachersTab courseId={courseId} isAdmin={user.role === "admin"} /> : null}
      {tab === "settings" ? (
        <div className="space-y-6">
          <Card>
            <CardHeader title={dict.courses.tabs.settings} />
            <div className="p-5">
              <CourseForm
                course={{
                  id: course.id,
                  code: course.code,
                  name: course.name,
                  description: course.description,
                  academicYear: course.academic_year,
                  semester: course.semester,
                  isActive: course.is_active,
                }}
                defaultYear={course.academic_year}
                labels={dict.courses}
                errors={dict.errors}
              />
            </div>
          </Card>
          {user.role === "admin" ? (
            <Card>
              <CardHeader title={dict.courses.delete} />
              <div className="space-y-3 p-5">
                <p className="text-sm text-slate-600">{dict.courses.deleteHint}</p>
                <ActionButton
                  action={deleteCourse}
                  fields={{ courseId }}
                  label={dict.courses.delete}
                  variant="danger"
                  confirm={confirm}
                  errors={dict.errors}
                />
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  // ---------------------------------------------------------------- tabs
  async function ExamsTab({ courseId }: { courseId: string }) {
    const { data: exams } = await supabase
      .from("examinations")
      .select("id, title, status, start_at, end_at, examination_questions(count)")
      .eq("course_id", courseId)
      .order("start_at", { ascending: false });
    return (
      <Card>
        <CardHeader
          title={dict.exams.title}
          action={
            <Link href={`/teacher/exams/new?course=${courseId}`} className={buttonClass("primary", "!py-1.5")}>
              <Plus className="size-4" aria-hidden />
              {dict.exams.new}
            </Link>
          }
        />
        {exams && exams.length > 0 ? (
          <ul className="divide-y divide-slate-100">
            {exams.map((x) => (
              <li key={x.id}>
                <Link href={`/teacher/exams/${x.id}`} className="flex flex-wrap items-center gap-3 px-5 py-3 hover:bg-slate-50">
                  <ClipboardList className="size-5 text-brand-700" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{x.title}</p>
                    <p className="text-xs text-slate-500">
                      {t(dict.exams.window, {
                        start: formatDateTime(x.start_at, locale),
                        end: formatDateTime(x.end_at, locale),
                      })}{" "}
                      · {t(dict.exams.questionCount, { n: x.examination_questions[0]?.count ?? 0 })}
                    </p>
                  </div>
                  <Badge tone={EXAM_STATUS_TONE[x.status]}>{dict.dashboard.status[x.status]}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-6 text-sm text-slate-500">{dict.exams.none}</p>
        )}
      </Card>
    );
  }

  async function StudentsTab({ courseId, q }: { courseId: string; q: string }) {
    const { data: rows } = await supabase
      .from("course_enrollments")
      .select(
        "id, status, created_at, student:profiles!course_enrollments_student_id_fkey (id, student_id, full_name, full_name_en, is_active, must_change_password)",
      )
      .eq("course_id", courseId);
    const needle = q.trim().toLowerCase();
    const all = (rows ?? []).sort((a, b) =>
      (a.student?.student_id ?? "").localeCompare(b.student?.student_id ?? ""),
    );
    const list = needle
      ? all.filter(
          (r) =>
            r.student?.student_id?.toLowerCase().includes(needle) ||
            r.student?.full_name.toLowerCase().includes(needle) ||
            r.student?.full_name_en.toLowerCase().includes(needle),
        )
      : all;
    const active = all.filter((r) => r.status === "active").length;

    return (
      <div className="space-y-6">
        <Card>
          <CardHeader
            title={dict.students.addById}
            action={
              <Link href={`/teacher/courses/${courseId}/import`} className={buttonClass("secondary", "!py-1.5")}>
                <FileSpreadsheet className="size-4" aria-hidden />
                {dict.students.import}
              </Link>
            }
          />
          <div className="p-5">
            <EnrollByIdForm courseId={courseId} labels={dict.students} errors={dict.errors} />
          </div>
        </Card>
        <Card>
          <CardHeader title={`${dict.students.title} · ${t(dict.students.total, { n: all.length, active })}`} />
          <form className="flex gap-2 border-b border-slate-200 px-5 py-3" role="search">
            <input type="hidden" name="tab" value="students" />
            <label htmlFor="q" className="sr-only">
              {dict.students.search}
            </label>
            <Input id="q" name="q" defaultValue={q} placeholder={dict.students.search} className="max-w-xs" />
            <button type="submit" className={buttonClass("secondary")}>
              <Search className="size-4" aria-hidden />
              <span className="sr-only">{dict.students.search}</span>
            </button>
          </form>
          {list.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-5 py-2 font-medium">{dict.students.studentId}</th>
                    <th className="px-5 py-2 font-medium">{dict.students.name}</th>
                    <th className="px-5 py-2 font-medium">{dict.students.status}</th>
                    <th className="px-5 py-2 font-medium">{dict.students.enrolledAt}</th>
                    <th className="px-5 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {list.map((r) => (
                    <tr key={r.id}>
                      <td className="px-5 py-2 font-mono">{r.student?.student_id}</td>
                      <td className="px-5 py-2">
                        {r.student?.full_name}
                        {r.student && !r.student.is_active ? (
                          <Badge tone="red">{dict.students.accountSuspended}</Badge>
                        ) : null}
                        {r.student?.must_change_password ? (
                          <span className="ml-1">
                            <Badge tone="slate">{dict.students.initialPassword}</Badge>
                          </span>
                        ) : null}
                      </td>
                      <td className="px-5 py-2">
                        <Badge tone={r.status === "active" ? "green" : "slate"}>
                          {r.status === "active" ? dict.students.active : dict.students.dropped}
                        </Badge>
                      </td>
                      <td className="px-5 py-2 text-slate-500">{formatDateTime(r.created_at, locale)}</td>
                      <td className="px-5 py-2">
                        <div className="flex flex-wrap items-start justify-end gap-2">
                          {r.student ? (
                            <ResetPasswordForm
                              courseId={courseId}
                              studentId={r.student.id}
                              studentCode={r.student.student_id ?? ""}
                              hasEnglishName={Boolean(r.student.full_name_en)}
                              labels={dict.resetPassword}
                              errors={dict.errors}
                            />
                          ) : null}
                          <ActionButton
                            action={setEnrollmentStatus}
                            fields={{ enrollmentId: r.id, status: r.status === "active" ? "dropped" : "active" }}
                            label={r.status === "active" ? dict.students.drop : dict.students.reactivate}
                            size="sm"
                            errors={dict.errors}
                          />
                          <ActionButton
                            action={removeEnrollment}
                            fields={{ enrollmentId: r.id }}
                            label={dict.students.remove}
                            size="sm"
                            variant="ghost"
                            confirm={confirm}
                            errors={dict.errors}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="px-5 py-6 text-sm text-slate-500">{dict.students.none}</p>
          )}
        </Card>
      </div>
    );
  }

  async function TeachersTab({ courseId, isAdmin }: { courseId: string; isAdmin: boolean }) {
    const [{ data: teachers }, { data: candidates }] = await Promise.all([
      supabase
        .from("course_teachers")
        .select("teacher_id, role, teacher:profiles!course_teachers_teacher_id_fkey (full_name, staff_id, email)")
        .eq("course_id", courseId),
      isAdmin
        ? supabase
            .from("profiles")
            .select("id, full_name, staff_id, email")
            .in("role", ["teacher", "admin"])
            .eq("is_active", true)
            .order("full_name")
        : Promise.resolve({ data: [] as { id: string; full_name: string; staff_id: string | null; email: string | null }[] }),
    ]);
    const order = { owner: 0, instructor: 1, assistant: 2 } as const;
    const list = (teachers ?? []).sort((a, b) => order[a.role] - order[b.role]);
    return (
      <div className="space-y-6">
        <Card>
          <CardHeader title={dict.courses.tabs.teachers} />
          {list.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {list.map((ct) => (
                <li key={ct.teacher_id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{ct.teacher?.full_name ?? "–"}</p>
                    <p className="text-xs text-slate-500">{ct.teacher?.staff_id ?? ct.teacher?.email}</p>
                  </div>
                  <Badge tone={ct.role === "owner" ? "violet" : "slate"}>{dict.teachersTab.roles[ct.role]}</Badge>
                  {isAdmin ? (
                    <ActionButton
                      action={removeTeacher}
                      fields={{ courseId, teacherId: ct.teacher_id }}
                      label={dict.teachersTab.remove}
                      size="sm"
                      variant="ghost"
                      confirm={confirm}
                      errors={dict.errors}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-6 text-sm text-slate-500">{dict.teachersTab.none}</p>
          )}
        </Card>
        {isAdmin ? (
          <Card>
            <CardHeader title={dict.teachersTab.add} />
            <div className="p-5">
              <AssignTeacherForm
                courseId={courseId}
                candidates={(candidates ?? []).map((c) => ({
                  id: c.id,
                  label: `${c.full_name}${c.staff_id ? ` (${c.staff_id})` : c.email ? ` (${c.email})` : ""}`,
                }))}
                labels={dict.teachersTab}
                errors={dict.errors}
              />
            </div>
          </Card>
        ) : (
          <p className="text-sm text-slate-500">{dict.teachersTab.adminOnly}</p>
        )}
      </div>
    );
  }
}
