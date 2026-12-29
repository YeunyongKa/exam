import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ClipboardList, Download, FileSpreadsheet, Plus, Search } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { formatDateTime } from "@/lib/format";
import { isUuid } from "@/lib/actions/helpers";
import { loadCourseScores } from "@/lib/export/load-scores";
import { buildScoreTable, formatScore, parseScoreQuery } from "@/lib/export/scores";
import {
  deleteCourse,
  removeEnrollment,
  removeTeacher,
  setEnrollmentStatus,
} from "@/lib/actions/courses";
import { loadSectionCounts } from "@/lib/load-sections";
import { inSection, parseSectionParam, sortSectionCounts } from "@/lib/sections";
import { SectionFilter } from "@/components/section-filter";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Field, Input } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/button";
import { ActionButton } from "@/components/forms";
import { EXAM_STATUS_TONE } from "@/components/exam-status";
import { CourseForm } from "../course-form";
import { BulkBar, BulkRowCheckbox, BulkSelection } from "./bulk-enrollments";
import { AssignTeacherForm, EnrollByIdForm, ResetPasswordForm } from "./forms";

const TABS = ["exams", "students", "scores", "teachers", "settings"] as const;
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
      {tab === "students" ? <StudentsTab courseId={courseId} courseCode={course.code} q={typeof sp.q === "string" ? sp.q : ""} section={parseSectionParam(sp.section)} /> : null}
      {tab === "scores" ? <ScoresTab courseId={courseId} /> : null}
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
      .select("id, title, status, start_at, end_at, sections, examination_questions(count)")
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
                  {x.sections ? (
                    <Badge tone="violet">{t(dict.sections.only, { list: x.sections.join(", ") })}</Badge>
                  ) : null}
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

  async function StudentsTab({
    courseId,
    courseCode,
    q,
    section,
  }: {
    courseId: string;
    courseCode: string;
    q: string;
    section: string | null;
  }) {
    const [{ data: rows }, { data: running }, { data: usageRows }] = await Promise.all([
      supabase
        .from("course_enrollments")
        .select(
          "id, status, section, created_at, student:profiles!course_enrollments_student_id_fkey (id, student_id, full_name, full_name_en, is_active, must_change_password)",
        )
        .eq("course_id", courseId),
      // Who is in an examination of this course right now, to warn before dropping them.
      supabase
        .from("examination_sessions")
        .select("student_id, examinations!inner (course_id)")
        .eq("examinations.course_id", courseId)
        .eq("status", "in_progress")
        .gt("deadline_at", new Date().toISOString()),
      // Null until migration 20261229000100 has run; then accounts cannot be deleted here.
      supabase.rpc("course_student_usage", { p_course_id: courseId }),
    ]);
    const usage = new Map((usageRows ?? []).map((u) => [u.enrollment_id, u]));
    const inExam = new Set((running ?? []).map((s) => s.student_id));
    const needle = q.trim().toLowerCase();
    const all = (rows ?? []).sort((a, b) =>
      (a.student?.student_id ?? "").localeCompare(b.student?.student_id ?? ""),
    );
    const members = all.filter((r) => inSection(r.section, section));
    const list = needle
      ? members.filter(
          (r) =>
            r.student?.student_id?.toLowerCase().includes(needle) ||
            r.student?.full_name.toLowerCase().includes(needle) ||
            r.student?.full_name_en.toLowerCase().includes(needle),
        )
      : members;
    const active = members.filter((r) => r.status === "active").length;
    const bySection = new Map<string | null, { section: string | null; active: number; total: number }>();
    for (const r of all) {
      const s = bySection.get(r.section) ?? { section: r.section, active: 0, total: 0 };
      s.total++;
      if (r.status === "active") s.active++;
      bySection.set(r.section, s);
    }
    const sectionHref = (s: string | null) => {
      const qs = new URLSearchParams({ tab: "students" });
      if (q) qs.set("q", q);
      if (s !== null) qs.set("section", s);
      return `/teacher/courses/${courseId}?${qs}`;
    };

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
          <CardHeader title={`${dict.students.title} · ${t(dict.students.total, { n: members.length, active })}`} />
          <div className="border-b border-slate-200 px-5 py-3 empty:hidden">
            <SectionFilter
              sections={sortSectionCounts([...bySection.values()])}
              current={section}
              href={sectionHref}
              labels={dict.sections}
            />
          </div>
          <form className="flex gap-2 border-b border-slate-200 px-5 py-3" role="search">
            <input type="hidden" name="tab" value="students" />
            {section !== null ? <input type="hidden" name="section" value={section} /> : null}
            <label htmlFor="q" className="sr-only">
              {dict.students.search}
            </label>
            <Input id="q" name="q" defaultValue={q} placeholder={dict.students.search} className="max-w-xs" />
            <button type="submit" className={buttonClass("secondary")}>
              <Search className="size-4" aria-hidden />
              <span className="sr-only">{dict.students.search}</span>
            </button>
          </form>
          <BulkSelection
            courseId={courseId}
            rows={list.map((r) => ({
              id: r.id,
              active: r.status === "active",
              inExam: r.student ? inExam.has(r.student.id) : false,
              elsewhere: usage.get(r.id)?.elsewhere ?? true,
              hasWork: usage.get(r.id)?.has_work ?? true,
            }))}
          >
            <BulkBar
              labels={dict.students.bulk}
              errors={dict.errors}
              cancel={dict.common.cancel}
              filtered={needle !== "" || section !== null}
              courseCode={courseCode}
              canDelete={usageRows !== null}
            />
            {list.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-slate-600">
                    <tr>
                      <th className="py-2 pl-5" />
                      <th className="px-5 py-2 font-medium">{dict.students.studentId}</th>
                      <th className="px-5 py-2 font-medium">{dict.students.name}</th>
                      <th className="px-5 py-2 font-medium">{dict.sections.title}</th>
                      <th className="px-5 py-2 font-medium">{dict.students.status}</th>
                      <th className="px-5 py-2 font-medium">{dict.students.enrolledAt}</th>
                      <th className="px-5 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {list.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 pl-5">
                          <BulkRowCheckbox
                            id={r.id}
                            label={t(dict.students.bulk.selectOne, { id: r.student?.student_id ?? "" })}
                          />
                        </td>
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
                        <td className="px-5 py-2" data-testid="student-section">
                          {r.section ?? "–"}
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
          </BulkSelection>
        </Card>
      </div>
    );
  }

  async function ScoresTab({ courseId }: { courseId: string }) {
    const L = dict.scoreExport;
    const query = parseScoreQuery(sp);
    const [data, sectionCounts] = await Promise.all([
      loadCourseScores(supabase, courseId, query.examIds, query.section),
      loadSectionCounts(supabase, courseId),
    ]);
    if (!data) notFound();
    const table = buildScoreTable(data.exams, data.students, query.options);
    const chosen = new Set(data.exams.map((e) => e.id));
    const qs = new URLSearchParams();
    qs.set("chosen", "1");
    if (query.section !== null) qs.set("section", query.section);
    for (const e of data.exams) qs.append("exam", e.id);
    if (query.options.scaleTo !== null) qs.set("scale", String(query.options.scaleTo));
    if (query.options.omitAbsent) qs.set("absent", "omit");
    const download = (format: "reg" | "xlsx") => `/api/teacher/courses/${courseId}/scores?format=${format}&${qs}`;
    // Another section keeps the options, but starts from its own examinations.
    const sectionHref = (s: string | null) => {
      const p = new URLSearchParams({ tab: "scores" });
      if (s !== null) p.set("section", s);
      if (query.options.scaleTo !== null) p.set("scale", String(query.options.scaleTo));
      if (query.options.omitAbsent) p.set("absent", "omit");
      return `/teacher/courses/${courseId}?${p}`;
    };
    const realSections = sectionCounts.filter((s) => s.section !== null).length;
    const showSection = table.rows.some((r) => r.section !== null);
    const ready = data.exams.length > 0 && table.rows.length > 0;

    return (
      <div className="space-y-6">
        <SectionFilter sections={sectionCounts} current={query.section} href={sectionHref} labels={dict.sections} />
        <Card>
          <CardHeader title={L.title} />
          <form key={query.section ?? ""} className="space-y-4 p-5" data-testid="score-export-form">
            <p className="text-sm text-slate-700">{L.intro}</p>
            <input type="hidden" name="tab" value="scores" />
            <input type="hidden" name="chosen" value="1" />
            {query.section !== null ? <input type="hidden" name="section" value={query.section} /> : null}
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-sm font-medium">{L.exams}</legend>
              {data.allExams.length === 0 ? <p className="text-sm text-slate-500">{L.noExams}</p> : null}
              {data.allExams.map((e) => (
                <label key={e.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="exam" value={e.id} defaultChecked={chosen.has(e.id)} className="size-4" />
                  <span>
                    {e.title} <span className="text-slate-500">{t(L.outOf, { max: formatScore(e.maxScore) })}</span>
                  </span>
                  {e.status === "draft" ? <Badge tone="slate">{L.draft}</Badge> : null}
                  {e.sections ? (
                    <Badge tone="violet">{t(dict.sections.only, { list: e.sections.join(", ") })}</Badge>
                  ) : null}
                </label>
              ))}
            </fieldset>
            <div className="max-w-xs">
              <Field label={L.scaleTo} htmlFor="scale" hint={L.scaleHint}>
                <Input
                  id="scale"
                  name="scale"
                  type="number"
                  min="0.01"
                  max="1000"
                  step="0.01"
                  inputMode="decimal"
                  defaultValue={query.options.scaleTo ?? ""}
                />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="absent" value="omit" defaultChecked={query.options.omitAbsent} className="size-4" />
              {L.omitAbsent}
            </label>
            <button type="submit" className={buttonClass("secondary")}>
              {L.apply}
            </button>
          </form>
        </Card>

        <Card>
          <CardHeader
            title={
              data.exams.length === 0
                ? L.noneChosen
                : t(L.summary, { n: table.rows.length, max: formatScore(table.maxTotal) })
            }
            action={
              ready ? (
                <div className="flex flex-wrap gap-2">
                  <a href={download("reg")} className={buttonClass("primary", "!py-1.5")} data-testid="download-reg">
                    <Download className="size-4" aria-hidden />
                    {L.downloadReg}
                  </a>
                  <a href={download("xlsx")} className={buttonClass("secondary", "!py-1.5")} data-testid="download-xlsx">
                    <FileSpreadsheet className="size-4" aria-hidden />
                    {L.downloadXlsx}
                  </a>
                </div>
              ) : null
            }
          />
          {ready && query.section === null && realSections > 1 ? (
            <p className="border-b border-slate-200 bg-sky-50 px-5 py-2 text-sm text-sky-900">{L.allSectionsNote}</p>
          ) : null}
          {data.ungraded > 0 ? (
            <p className="border-b border-red-200 bg-red-50 px-5 py-2 text-sm text-red-700" role="alert">
              {t(L.ungraded, { n: data.ungraded })}
            </p>
          ) : null}
          {data.waitingForTeacher > 0 ? (
            <p className="border-b border-red-200 bg-red-50 px-5 py-2 text-sm text-red-700" role="alert" data-testid="essays-waiting">
              {t(L.essaysWaiting, { n: data.waitingForTeacher })}
            </p>
          ) : null}
          {data.exams.length > 0 && table.rows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="score-table">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-4 py-2 font-medium">{L.colNo}</th>
                    <th className="px-4 py-2 font-medium">{L.colStudentId}</th>
                    <th className="px-4 py-2 font-medium">{L.colName}</th>
                    {showSection ? <th className="px-4 py-2 font-medium">{dict.sections.title}</th> : null}
                    {table.exams.map((e) => (
                      <th key={e.id} className="px-4 py-2 text-right font-medium">
                        {e.title}
                        <span className="block font-normal text-slate-400">/{formatScore(e.maxScore)}</span>
                      </th>
                    ))}
                    <th className="px-4 py-2 text-right font-medium">
                      {L.colTotal}
                      {table.maxVaries ? null : (
                        <span className="block font-normal text-slate-400">/{formatScore(table.maxTotal)}</span>
                      )}
                    </th>
                    {table.scaleTo !== null ? (
                      <th className="px-4 py-2 text-right font-medium">
                        {L.colReg}
                        <span className="block font-normal text-slate-400">/{formatScore(table.scaleTo)}</span>
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {table.rows.map((r) => (
                    <tr key={r.studentId} data-testid="score-row">
                      <td className="px-4 py-2 text-slate-500">{r.no}</td>
                      <td className="px-4 py-2 font-mono">{r.studentId}</td>
                      <td className="px-4 py-2">{r.fullName}</td>
                      {showSection ? <td className="px-4 py-2">{r.section ?? "–"}</td> : null}
                      {r.scores.map((x, i) => (
                        <td key={table.exams[i].id} className={`px-4 py-2 text-right ${x !== null ? "" : r.applies[i] ? "text-red-700" : "text-slate-300"}`}>
                          {x !== null ? formatScore(x) : r.applies[i] ? L.absentCell : "–"}
                        </td>
                      ))}
                      <td className="px-4 py-2 text-right font-medium">
                        {formatScore(r.total)}
                        {table.maxVaries ? (
                          <span className="font-normal text-slate-400">/{formatScore(r.maxTotal)}</span>
                        ) : null}
                      </td>
                      {table.scaleTo !== null ? (
                        <td className="px-4 py-2 text-right font-semibold">{formatScore(r.score)}</td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="px-5 py-3 text-xs text-slate-500">
                {L.absentNote}
                {data.exams.some((e) => e.sections) ? ` ${L.otherSectionNote}` : ""}
              </p>
            </div>
          ) : data.exams.length > 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">{L.noStudents}</p>
          ) : null}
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
