import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth/dal";
import { getDictionary } from "@/lib/i18n/server";
import { isUuid } from "@/lib/actions/helpers";
import { loadWorkspaceExam } from "@/lib/exam/load-workspace";
import { ExamWorkspace } from "@/components/exam/exam-workspace";

export const metadata: Metadata = { title: "Preview" };
// "Check all test cases" runs on Judge0 inside the Server Action request.
export const maxDuration = 60;

/** The student workspace as students will see it. Nothing is saved. */
export default async function PreviewExamPage({ params }: PageProps<"/teacher/preview/[examId]">) {
  const user = await requireRole("teacher", "admin");
  const { examId } = await params;
  if (!isUuid(examId)) notFound();

  // RLS: only teachers of the course (and admins) can read the examination.
  const loaded = await loadWorkspaceExam(examId);
  if (!loaded) notFound();
  const { dict, locale } = await getDictionary();
  const needsLanguage = loaded.questions.some((q) => q.type === "code");
  if (loaded.questions.length === 0 || (needsLanguage && loaded.languages.length === 0)) {
    return (
      <main className="mx-auto max-w-xl p-8 text-sm text-slate-700">
        <p>{dict.publishProblems[loaded.questions.length === 0 ? "no_questions" : "no_languages"]}</p>
      </main>
    );
  }

  return (
    <ExamWorkspace
      mode="preview"
      student={{ name: user.fullName, code: user.staffId }}
      exam={{ title: loaded.exam.title, courseCode: loaded.exam.courseCode, courseName: loaded.exam.courseName }}
      session={null}
      serverNow={loaded.serverNow}
      languages={loaded.languages}
      questions={loaded.questions}
      answers={{}}
      exitHref={`/teacher/exams/${examId}`}
      locale={locale}
      labels={dict.examWorkspace}
      judgeLabels={dict.judge}
      logicLabels={dict.logic}
      errors={dict.errors}
      proctorLabels={dict.proctor}
    />
  );
}
