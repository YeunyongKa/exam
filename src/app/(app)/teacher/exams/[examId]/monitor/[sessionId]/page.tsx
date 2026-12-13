import Link from "next/link";
import { orderForSession } from "@/lib/exam/randomize";
import { notFound } from "next/navigation";
import { ArrowLeft, Flag, ShieldCheck } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { isUuid } from "@/lib/actions/helpers";
import { setSessionReviewStatus } from "@/lib/actions/proctoring";
import { APP_TIME_ZONE } from "@/lib/datetime";
import { formatDateTime } from "@/lib/format";
import { sessionClosesAt, sessionIsRunning, sessionWaitsForStudent } from "@/lib/exam/workspace";
import { activityFlags, formatAway, parseCounts } from "@/lib/exam/proctoring";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ActionButton } from "@/components/forms";
import { AutoRefresh } from "../auto-refresh";
import { ExtendTimeForm } from "./extend-time-form";

export const metadata = { title: "Behaviour timeline" };

const MAX_ROWS = 2000;

/** Every recorded event of one student's session, oldest first. */
export default async function TimelinePage({ params }: PageProps<"/teacher/exams/[examId]/monitor/[sessionId]">) {
  await requireRole("teacher", "admin");
  const { examId, sessionId } = await params;
  if (!isUuid(examId) || !isUuid(sessionId)) notFound();
  const { dict, locale } = await getDictionary();
  const L = dict.monitor;
  const supabase = await createClient();

  // RLS: only teachers of the examination (and admins) can read these.
  const { data: session } = await supabase
    .from("examination_sessions")
    .select(
      `id, examination_id, status, started_at, deadline_at, extra_seconds, pending_extra_minutes, pending_resume_by, submitted_at, review_status, ip_address, user_agent,
       student:profiles (full_name, student_id),
       exam:examinations (title, status, end_at, require_fullscreen, max_tab_switch_warnings, max_fullscreen_exits,
                          allow_copy_paste, allow_right_click, allow_leave_page)`,
    )
    .eq("id", sessionId)
    .maybeSingle();
  if (!session || session.examination_id !== examId || !session.exam) notFound();
  const exam = session.exam;

  const [{ data: events }, { data: countsRaw }, { data: questions }, { data: extensions }, { data: own }] = await Promise.all([
    supabase
      .from("exam_activity_logs")
      .select("id, event_type, severity, details, question_id, client_event_at, occurred_at")
      .eq("session_id", sessionId)
      .order("occurred_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(MAX_ROWS),
    supabase.rpc("get_session_activity_counts", { p_session_id: sessionId }),
    supabase.from("examination_questions").select("id, position").eq("examination_id", examId),
    supabase
      .from("session_time_extensions")
      .select("id, minutes, reason, reopened, previous_closes_at, new_closes_at, created_at, teacher:profiles!session_time_extensions_granted_by_fkey (full_name)")
      .eq("session_id", sessionId)
      .order("created_at", { ascending: true }),
    supabase.from("examination_session_questions").select("question_id, position").eq("session_id", sessionId),
  ]);
  const counts = parseCounts(countsRaw);
  // Question numbers as this student saw them (their own order when drawn per student).
  const qNumber = new Map(orderForSession(questions ?? [], own).map((q, i) => [q.id, i + 1]));
  const flags = activityFlags(counts, {
    requireFullscreen: exam.require_fullscreen,
    maxTabSwitchWarnings: exam.max_tab_switch_warnings,
    maxFullscreenExits: exam.max_fullscreen_exits,
    allowCopyPaste: exam.allow_copy_paste,
    allowRightClick: exam.allow_right_click,
    allowLeavePage: exam.allow_leave_page,
  });

  const timeFmt = new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: APP_TIME_ZONE,
  });
  const running = sessionIsRunning(session, exam);
  const closesAt = sessionClosesAt(session.deadline_at, exam.end_at, session.extra_seconds);
  const extraMinutes = (extensions ?? []).reduce((sum, x) => sum + x.minutes, 0);
  const waiting = sessionWaitsForStudent(session);
  const extendSituation = running
    ? "running"
    : waiting
      ? "waiting"
      : session.status === "in_progress"
        ? "time_up"
        : "submitted";
  const student = session.student;

  const detailText = (e: NonNullable<typeof events>[number]) => {
    const d = (e.details && typeof e.details === "object" && !Array.isArray(e.details) ? e.details : {}) as Record<
      string,
      unknown
    >;
    const parts: string[] = [];
    if (typeof d.blocked === "boolean") parts.push(d.blocked ? L.blocked : L.allowed);
    if (typeof d.chars === "number" && d.chars > 0) parts.push(t(L.chars, { n: d.chars }));
    if (typeof d.away_ms === "number" && (e.event_type === "tab_visible" || e.event_type === "window_focus")) {
      parts.push(t(L.awayFor, { time: formatAway(d.away_ms) }));
    }
    if (d.with_tab_switch === true) parts.push(L.withTabSwitch);
    if (d.in_editor === true) parts.push(L.inEditor);
    if (typeof d.seconds_left === "number") parts.push(`${formatAway(d.seconds_left * 1000)}`);
    if (e.client_event_at) {
      const skew = Math.abs(new Date(e.client_event_at).getTime() - new Date(e.occurred_at).getTime());
      if (skew > 5000) parts.push(t(L.clientTime, { time: timeFmt.format(new Date(e.client_event_at)) }));
    }
    return parts.join(" · ");
  };

  const severityTone = { info: "slate", warning: "red", review_required: "danger" } as const;
  const needsReview = session.review_status === "required" || (flags.review && session.review_status !== "reviewed");

  return (
    <div className="space-y-6">
      <Link
        href={`/teacher/exams/${examId}/monitor`}
        className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {L.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{L.timelineTitle}</h1>
          <p className="mt-1 text-sm text-slate-700" data-testid="timeline-student">
            <span className="font-mono">{student?.student_id ?? "–"}</span> {student?.full_name ?? ""} · {exam.title}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {formatDateTime(session.started_at, locale)}
            {session.submitted_at ? ` → ${formatDateTime(session.submitted_at, locale)}` : ""}
            {session.ip_address ? ` · IP ${String(session.ip_address)}` : ""}
          </p>
          {session.user_agent ? <p className="mt-0.5 max-w-3xl truncate text-xs text-slate-400">{session.user_agent}</p> : null}
        </div>
        {running ? <AutoRefresh defaultOn renderedAt={timeFmt.format(new Date())} labels={L} /> : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6" data-testid="timeline-counts">
        {[
          { label: L.leaves, value: counts.leaves, bad: flags.leaves, max: exam.allow_leave_page ? null : exam.max_tab_switch_warnings },
          { label: L.fullscreenExits, value: counts.fullscreenExits, bad: flags.fullscreen, max: exam.require_fullscreen ? exam.max_fullscreen_exits : null },
          { label: L.clipboard, value: counts.clipboard, bad: false, max: null },
          { label: L.contextMenu, value: counts.contextMenu, bad: false, max: null },
          { label: L.away, value: formatAway(counts.awayMs), bad: false, max: null },
        ].map((c) => (
          <Card key={c.label} className={`p-3 ${c.bad ? "ring-2 ring-red-300" : ""}`}>
            <p className="text-xs text-slate-500">{c.label}</p>
            <p className={`mt-1 text-xl font-semibold tabular-nums ${c.bad ? "text-red-700" : "text-slate-900"}`}>
              {c.value}
              {c.max !== null ? <span className="ml-1 text-sm font-normal text-slate-400">/ {c.max}</span> : null}
            </p>
          </Card>
        ))}
        <Card className="p-3">
          <p className="text-xs text-slate-500">{L.reviewStatus}</p>
          <p className="mt-1">
            {needsReview ? (
              <Badge tone="red">
                <Flag className="mr-1 size-3" aria-hidden />
                {L.flagged}
              </Badge>
            ) : session.review_status === "reviewed" ? (
              <Badge tone="green">
                <ShieldCheck className="mr-1 size-3" aria-hidden />
                {L.reviewed}
              </Badge>
            ) : (
              <Badge>{L.reviewStatuses[session.review_status]}</Badge>
            )}
          </p>
          <div className="mt-2">
            {session.review_status === "reviewed" ? (
              <ActionButton
                action={setSessionReviewStatus}
                fields={{ examId, sessionId, status: "required" }}
                label={L.markRequired}
                size="sm"
                variant="ghost"
                errors={dict.errors}
              />
            ) : (
              <ActionButton
                action={setSessionReviewStatus}
                fields={{ examId, sessionId, status: "reviewed" }}
                label={L.markReviewed}
                size="sm"
                errors={dict.errors}
              />
            )}
          </div>
        </Card>
      </div>


      <Card className="space-y-4 p-5" data-testid="extend-time">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{L.extendTitle}</h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">{L.extendHint}</p>
          </div>
          <div className="text-right text-sm">
            <p className="text-slate-500">{L.extendClosesAt}</p>
            <p className="font-semibold tabular-nums" data-testid="extend-closes-at">
              {waiting ? L.extendWaitingShort : formatDateTime(closesAt, locale)}
            </p>
            {extraMinutes > 0 ? (
              <p className="mt-1">
                <Badge tone="amber">{t(L.extendTotal, { minutes: extraMinutes })}</Badge>
              </p>
            ) : null}
          </div>
        </div>
        {waiting ? (
          <p className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" data-testid="extend-waiting">
            {t(L.extendWaiting, {
              minutes: session.pending_extra_minutes,
              time: formatDateTime(session.pending_resume_by, locale),
            })}
          </p>
        ) : null}
        {session.status === "terminated" ? (
          <p className="text-sm text-red-700">{L.extendTerminated}</p>
        ) : exam.status !== "published" ? (
          <p className="text-sm text-slate-600">{L.extendExamNotPublished}</p>
        ) : (
          <ExtendTimeForm
            examId={examId}
            sessionId={sessionId}
            situation={extendSituation}
            locale={locale}
            L={L}
            errors={dict.errors}
          />
        )}
        {(extensions ?? []).length > 0 ? (
          <div>
            <h3 className="text-sm font-medium text-slate-700">{L.extendHistory}</h3>
            <ul className="mt-2 divide-y divide-slate-100 text-sm" data-testid="extend-history">
              {(extensions ?? []).map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                  <span className="font-mono text-xs text-slate-500">{formatDateTime(x.created_at, locale)}</span>
                  <Badge tone="amber">{t(L.extendBadge, { minutes: x.minutes })}</Badge>
                  {x.reopened ? <Badge tone="red">{L.extendReopenedTag}</Badge> : null}
                  <span className="text-slate-600">
                    {formatDateTime(x.previous_closes_at, locale)} →{" "}
                    {x.new_closes_at ? formatDateTime(x.new_closes_at, locale) : L.extendStartsOnReturn}
                  </span>
                  {x.teacher?.full_name ? (
                    <span className="text-slate-500">
                      {L.extendBy} {x.teacher.full_name}
                    </span>
                  ) : null}
                  {x.reason ? <span className="text-slate-700">“{x.reason}”</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Card>

      <Card className="overflow-x-auto">
        {(events ?? []).length === 0 ? (
          <p className="p-5 text-sm text-slate-600">{L.noEvents}</p>
        ) : (
          <table className="min-w-full text-sm" data-testid="timeline-table">
            <thead className="bg-slate-50 text-left text-xs text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">{L.time}</th>
                <th className="px-4 py-2 font-medium">{L.event}</th>
                <th className="px-4 py-2 text-center font-medium">{L.question}</th>
                <th className="px-4 py-2 font-medium">{L.detail}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(events ?? []).map((e) => (
                <tr
                  key={e.id}
                  className={e.severity === "review_required" ? "bg-red-50/60" : e.severity === "warning" ? "bg-red-50/40" : undefined}
                  data-testid="timeline-row"
                >
                  <td className="px-4 py-1.5 font-mono text-xs whitespace-nowrap tabular-nums">
                    {timeFmt.format(new Date(e.occurred_at))}
                  </td>
                  <td className="px-4 py-1.5">
                    <span className="mr-2">{L.events[e.event_type as keyof typeof L.events] ?? e.event_type}</span>
                    {e.severity !== "info" ? <Badge tone={severityTone[e.severity]}>{L.severity[e.severity]}</Badge> : null}
                  </td>
                  <td className="px-4 py-1.5 text-center text-slate-600">
                    {e.question_id && qNumber.has(e.question_id) ? qNumber.get(e.question_id) : ""}
                  </td>
                  <td className="px-4 py-1.5 text-xs text-slate-600">{detailText(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
