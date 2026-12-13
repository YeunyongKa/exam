import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { isUuid } from "@/lib/actions/helpers";
import { loadWorkspaceExam } from "@/lib/exam/load-workspace";
import { sessionClosesAt } from "@/lib/exam/workspace";
import { loadSubmissionSummary } from "@/lib/exam/submissions";
import { ExamWorkspace, type SavedAnswer } from "@/components/exam/exam-workspace";
import { parseCounts, type ProctorRules } from "@/lib/exam/proctoring";
import { grantSeb, hasSebGrant, verifySebRequest } from "@/lib/seb/server";
import { SebGate, SebKeepAlive } from "@/components/exam/seb";

export const metadata: Metadata = { title: "Examination" };
// Submit Answer grades on Judge0 inside the Server Action request.
export const maxDuration = 60;

export default async function TakeExamPage({ params }: PageProps<"/student/take/[examId]">) {
  const user = await requireRole("student");
  const { examId } = await params;
  if (!isUuid(examId)) notFound();

  const supabase = await createClient();
  // The session is created only by start_examination_session (the Start
  // button). Without one, go back to the examination page.
  const loadSession = () =>
    supabase
      .from("examination_sessions")
      .select("id, status, deadline_at, extra_seconds, submitted_at, pending_extra_minutes")
      .eq("examination_id", examId)
      .eq("student_id", user.id)
      .maybeSingle();
  let { data: session } = await loadSession();
  if (!session) redirect(`/student/exams/${examId}`);
  if (session.pending_extra_minutes > 0) {
    // Reopened by the teacher: opening the examination starts the extra minutes.
    const { data: claimed } = await supabase.rpc("claim_reopened_time", { p_session_id: session.id });
    if (claimed) ({ data: session } = await loadSession());
    if (!session) redirect(`/student/exams/${examId}`);
  }

  const loaded = await loadWorkspaceExam(examId, session.id);
  if (!loaded || loaded.questions.length === 0) notFound();
  const { exam, languages, questions, serverNow } = loaded;

  const { data: answerRows } = await supabase
    .from("student_answers")
    .select("question_id, language_key, source_code, answer, revision, saved_at")
    .eq("session_id", session.id);
  const answers: Record<string, SavedAnswer> = {};
  for (const a of answerRows ?? []) {
    answers[a.question_id] = {
      languageKey: a.language_key,
      sourceCode: a.source_code,
      answer: a.answer,
      revision: a.revision,
      savedAt: a.saved_at,
    };
  }

  const [submissions, { data: rulesRow }, { data: countsRaw }] = await Promise.all([
    loadSubmissionSummary(supabase, session.id),
    supabase
      .from("examinations")
      .select(
        "require_fullscreen, max_tab_switch_warnings, max_fullscreen_exits, allow_copy_paste, allow_right_click, allow_leave_page, show_warnings, require_seb",
      )
      .eq("id", examId)
      .single(),
    supabase.rpc("get_session_activity_counts", { p_session_id: session.id }),
  ]);
  const rules: ProctorRules | null = rulesRow
    ? {
        requireFullscreen: rulesRow.require_fullscreen,
        maxTabSwitchWarnings: rulesRow.max_tab_switch_warnings,
        maxFullscreenExits: rulesRow.max_fullscreen_exits,
        allowCopyPaste: rulesRow.allow_copy_paste,
        allowRightClick: rulesRow.allow_right_click,
        allowLeavePage: rulesRow.allow_leave_page,
        showWarnings: rulesRow.show_warnings,
      }
    : null;

  const closesAt = sessionClosesAt(session.deadline_at, exam.endAt, session.extra_seconds);
  const running =
    session.status === "in_progress" &&
    exam.status === "published" &&
    new Date(closesAt).getTime() > new Date(serverNow).getTime();

  const { dict, locale } = await getDictionary();

  // Safe Exam Browser: a running examination is shown only when this request
  // comes from SEB with the examination's configuration, or SEB was verified
  // moments ago (e.g. by the Start button just before this page).
  const requireSeb = running && rulesRow?.require_seb === true;
  if (requireSeb) {
    const verified = await verifySebRequest(examId);
    if (verified) await grantSeb(examId, user.id);
    else if (!(await hasSebGrant(examId, user.id))) {
      return <SebGate examId={examId} backHref={`/student/exams/${examId}`} labels={dict.seb} />;
    }
  }

  return (
    <>
    {requireSeb ? <SebKeepAlive examId={examId} lostLabel={dict.seb.lost} /> : null}
    <ExamWorkspace
      mode={running ? "exam" : "readonly"}
      student={{ name: user.fullName, code: user.studentId }}
      exam={{ title: exam.title, courseCode: exam.courseCode, courseName: exam.courseName }}
      session={{ id: session.id, status: session.status, closesAt, submittedAt: session.submitted_at }}
      serverNow={serverNow}
      languages={languages}
      questions={questions}
      answers={answers}
      exitHref={`/student/exams/${examId}`}
      locale={locale}
      labels={dict.examWorkspace}
      judgeLabels={dict.judge}
      logicLabels={dict.logic}
      errors={dict.errors}
      submissions={submissions}
      proctor={rules ? { rules, counts: parseCounts(countsRaw) } : undefined}
      proctorLabels={dict.proctor}
    />
    </>
  );
}
