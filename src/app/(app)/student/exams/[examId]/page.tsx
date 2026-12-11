import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Info } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { formatDateTime } from "@/lib/format";
import { examPhase } from "@/lib/datetime";
import { isUuid } from "@/lib/actions/helpers";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export default async function StudentExamPage({ params }: PageProps<"/student/exams/[examId]">) {
  await requireRole("student");
  const { examId } = await params;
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

  const phase = examPhase(exam);
  const questions = [...exam.examination_questions].sort((a, b) => a.position - b.position);
  const s = dict.studentExam;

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

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title={s.instructions} />
          <div className="space-y-3 p-5 text-sm">
            {exam.description ? <p className="whitespace-pre-wrap text-slate-700">{exam.description}</p> : null}
            <p className="whitespace-pre-wrap">{exam.instructions || s.noInstructions}</p>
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
            <div>
              <dt className="text-slate-500">{s.languages}</dt>
              <dd className="font-medium">
                {exam.examination_languages.map((l) => l.language?.name).filter(Boolean).join(", ") || "–"}
              </dd>
            </div>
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
          <p className="px-5 py-6 text-sm text-slate-500">{s.questionsHidden}</p>
        )}
      </Card>

      <p className="flex items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
        <Info className="size-4" aria-hidden />
        {s.takeExamSoon}
      </p>
    </div>
  );
}
