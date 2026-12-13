import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, Download, FileCode2, ShieldAlert } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { formatDateTime } from "@/lib/format";
import { examPhase } from "@/lib/datetime";
import { isUuid } from "@/lib/actions/helpers";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Markdown } from "@/components/markdown";
import { sessionClosesAt, sessionIsRunning, sessionWaitsForStudent } from "@/lib/exam/workspace";
import { StartExamForm } from "./start-exam-form";
import { orderForSession } from "@/lib/exam/randomize";
import { requestOrigin, sebDownloadPath } from "@/lib/seb/server";
import { SebQuitButton } from "@/components/exam/seb";

export default async function StudentExamPage({ params, searchParams }: PageProps<"/student/exams/[examId]">) {
  const user = await requireRole("student");
  const { examId } = await params;
  const justSubmitted = (await searchParams).submitted === "1";
  if (!isUuid(examId)) notFound();
  const { dict, locale } = await getDictionary();
  const supabase = await createClient();

  // RLS: published/closed exams of the student's active courses only.
  // Questions are returned only once the start time has passed.
  const { data: exam } = await supabase
    .from("examinations")
    .select(
      `id, title, description, instructions, status, start_at, end_at, duration_minutes,
       require_fullscreen, allow_copy_paste, require_seb,
       course:courses (code, name),
       examination_languages (language:programming_languages (name)),
       examination_questions (id, position, title, max_score)`,
    )
    .eq("id", examId)
    .maybeSingle();
  if (!exam) notFound();

  const { data: session } = await supabase
    .from("examination_sessions")
    .select("id, status, started_at, deadline_at, extra_seconds, submitted_at, pending_extra_minutes, pending_resume_by")
    .eq("examination_id", examId)
    .eq("student_id", user.id)
    .maybeSingle();

  const phase = examPhase(exam);
  // Reopened by the teacher and waiting: "continue" starts the extra minutes.
  const waitingForStudent = !!session && sessionWaitsForStudent(session);
  const sessionRunning = session ? sessionIsRunning(session, exam) || waitingForStudent : false;
  const ws = dict.examWorkspace;
  const sessionLabel: Record<string, string> = {
    in_progress: ws.sessionInProgress,
    submitted: ws.sessionSubmitted,
    auto_submitted: ws.sessionAutoSubmitted,
    terminated: ws.sessionTerminated,
  };
  // The student's own order (and own questions) once they have started.
  const { data: sessionOrder } = session
    ? await supabase.from("examination_session_questions").select("question_id, position").eq("session_id", session.id)
    : { data: null };
  const questions = orderForSession(exam.examination_questions, sessionOrder);
  const s = dict.studentExam;

  // Safe Exam Browser: sebs:// (or seb://) makes SEB download this
  // examination's configuration and open it.
  let seb: { open: string; download: string } | null = null;
  if (exam.require_seb) {
    const origin = await requestOrigin();
    const path = sebDownloadPath(exam.id);
    if (origin) {
      const u = new URL(origin);
      seb = { open: `${u.protocol === "https:" ? "sebs" : "seb"}://${u.host}${path}`, download: path };
    } else {
      seb = { open: path, download: path };
    }
  }
  const finished = Boolean(session && !sessionRunning);

  return (
    <div className="space-y-6">
      <Link href="/student" className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {s.back}
      </Link>
      <div>
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
          {exam.title}
          <Badge tone={phase === "open" ? "green" : phase === "notStarted" ? "blue" : "slate"}>{s[phase]}</Badge>
        </h1>
        <p className="text-sm text-slate-600">
          {exam.course?.code} {exam.course?.name}
        </p>
      </div>

      {justSubmitted && session?.status === "submitted" ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-5 text-emerald-900"
          data-testid="finished-banner"
        >
          <CheckCircle2 className="mt-0.5 size-6 shrink-0" aria-hidden />
          <div>
            <p className="text-lg font-semibold">{s.finishedTitle}</p>
            <p className="text-sm">{s.finishedBody}</p>
            {session.submitted_at ? (
              <p className="mt-1 text-sm">
                {s.submittedAt}: {formatDateTime(session.submitted_at, locale)}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {seb ? (
        <div
          className="space-y-3 rounded-lg border-2 border-amber-300 bg-amber-50 p-5 text-amber-950"
          data-testid="seb-required"
        >
          <p className="flex items-center gap-2 text-base font-semibold">
            <ShieldAlert className="size-5 shrink-0" aria-hidden />
            {dict.seb.studentTitle}
          </p>
          <p className="text-sm">{dict.seb.studentBody}</p>
          <div className="flex flex-wrap items-center gap-2">
            {!finished ? (
              <>
                <a
                  href={seb.open}
                  className="inline-flex items-center gap-2 rounded-md bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800"
                  data-testid="seb-open"
                >
                  <ShieldAlert className="size-4" aria-hidden />
                  {dict.seb.openInSeb}
                </a>
                <a
                  href={seb.download}
                  className="inline-flex items-center gap-2 rounded-md border border-amber-400 bg-white px-4 py-2 text-sm font-medium hover:bg-amber-100"
                >
                  <Download className="size-4" aria-hidden />
                  {dict.seb.downloadFile}
                </a>
              </>
            ) : null}
            <SebQuitButton label={dict.seb.quit} inSebLabel={dict.seb.inSeb} prominent={finished} />
          </div>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title={s.instructions} />
          <div className="space-y-3 p-5 text-sm">
            {exam.description ? <p className="whitespace-pre-wrap text-slate-700">{exam.description}</p> : null}
            {exam.instructions ? <Markdown>{exam.instructions}</Markdown> : <p>{s.noInstructions}</p>}
          </div>
        </Card>
        <Card>
          <CardHeader title={s.details} />
          <dl className="space-y-2 p-5 text-sm">
            <div>
              <dt className="text-slate-500">{s.start}</dt>
              <dd className="font-medium">{formatDateTime(exam.start_at, locale)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">{s.end}</dt>
              <dd className="font-medium">{formatDateTime(exam.end_at, locale)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">{s.duration}</dt>
              <dd className="font-medium">
                {exam.duration_minutes ? t(s.durationValue, { n: exam.duration_minutes }) : s.untilEnd}
              </dd>
            </div>
            {exam.examination_languages.length > 0 ? (
              <div>
                <dt className="text-slate-500">{s.languages}</dt>
                <dd className="font-medium">
                  {exam.examination_languages.map((l) => l.language?.name).filter(Boolean).join(", ")}
                </dd>
              </div>
            ) : null}
          </dl>
          {exam.require_fullscreen || !exam.allow_copy_paste || exam.require_seb ? (
            <div className="border-t border-slate-200 p-5 text-sm">
              <p className="mb-1 font-medium">{s.rules}</p>
              <ul className="list-disc space-y-0.5 pl-5 text-slate-700">
                {exam.require_fullscreen ? <li>{s.fullscreen}</li> : null}
                {!exam.allow_copy_paste ? <li>{s.noCopyPaste}</li> : null}
                {exam.require_seb ? <li>{s.seb}</li> : null}
              </ul>
            </div>
          ) : null}
        </Card>
      </div>

      {session || phase === "open" ? (
        <Card>
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
            <div className="flex-1 space-y-1 text-sm">
              {session ? (
                <>
                  <p>
                    <span className="text-slate-500">{ws.status}: </span>
                    <span className="font-medium" data-testid="session-status">
                      {waitingForStudent ? s.reopenedStatus : sessionRunning ? ws.sessionInProgress : session.status === "in_progress" ? ws.timeUp : sessionLabel[session.status]}
                    </span>
                  </p>
                  <p>
                    <span className="text-slate-500">{s.startedAt}: </span>
                    {formatDateTime(session.started_at, locale)}
                  </p>
                  {waitingForStudent ? (
                    <p className="font-medium text-emerald-800" data-testid="reopened-waiting">
                      {t(s.reopenedWaiting, {
                        minutes: session.pending_extra_minutes,
                        time: formatDateTime(session.pending_resume_by, locale),
                      })}
                    </p>
                  ) : (
                    <p>
                      <span className="text-slate-500">{s.deadline}: </span>
                      {formatDateTime(sessionClosesAt(session.deadline_at, exam.end_at, session.extra_seconds), locale)}
                    </p>
                  )}
                  {session.status === "submitted" && session.submitted_at ? (
                    <p data-testid="submitted-at">
                      <span className="text-slate-500">{s.submittedAt}: </span>
                      {formatDateTime(session.submitted_at, locale)}
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="text-slate-700">{s.startNote}</p>
              )}
            </div>
            <div className="sm:w-64">
              {sessionRunning ? (
                <StartExamForm examId={exam.id} label={s.continueExam} pendingLabel={s.starting} errors={dict.errors} />
              ) : session ? (
                <Link
                  href={`/student/take/${exam.id}`}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50"
                >
                  <FileCode2 className="size-4" aria-hidden />
                  {s.viewAnswers}
                </Link>
              ) : (
                <StartExamForm examId={exam.id} label={s.startExam} pendingLabel={s.starting} errors={dict.errors} />
              )}
            </div>
          </div>
        </Card>
      ) : null}

      <Card>
        <CardHeader title={s.questions} />
        {questions.length > 0 ? (
          <ol className="divide-y divide-slate-100">
            {questions.map((q, i) => (
              <li key={q.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                <span className="w-6 text-right font-semibold text-slate-500">{i + 1}.</span>
                <span className="flex-1">{q.title}</span>
                <span className="text-slate-600">{t(dict.questions.points, { n: Number(q.max_score) })}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="px-5 py-6 text-sm text-slate-500">{phase === "notStarted" ? s.questionsHidden : dict.randomize.studentAfterStart}</p>
        )}
      </Card>

    </div>
  );
}
