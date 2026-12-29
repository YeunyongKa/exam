import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Flag, ShieldCheck } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { isUuid } from "@/lib/actions/helpers";
import { APP_TIME_ZONE } from "@/lib/datetime";
import { sessionIsRunning, sessionWaitsForStudent } from "@/lib/exam/workspace";
import { activityFlags, formatAway } from "@/lib/exam/proctoring";
import { SectionFilter } from "@/components/section-filter";
import { loadSectionCounts, loadStudentSections } from "@/lib/load-sections";
import { inSection, parseSectionParam } from "@/lib/sections";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AutoRefresh } from "./auto-refresh";

export const metadata = { title: "Exam behaviour" };

/**
 * Behaviour log of every student of one examination: how often each one left
 * the page or fullscreen, copy/paste and right-click attempts, time away, and
 * whether the counters went over the examination's limits. Live during the
 * examination (auto-refresh), and kept afterwards.
 */
export default async function MonitorPage({
  params,
  searchParams,
}: PageProps<"/teacher/exams/[examId]/monitor">) {
  await requireRole("teacher", "admin");
  const { examId } = await params;
  if (!isUuid(examId)) notFound();
  const sp = await searchParams;
  const onlyFlagged = sp.flagged === "1";
  const section = parseSectionParam(sp.section);
  const pageHref = (flagged: boolean, s: string | null) => {
    const qs = new URLSearchParams();
    if (flagged) qs.set("flagged", "1");
    if (s !== null) qs.set("section", s);
    return `/teacher/exams/${examId}/monitor${qs.size ? `?${qs}` : ""}`;
  };
  const { dict, locale } = await getDictionary();
  const L = dict.monitor;
  const supabase = await createClient();

  const { data: exam } = await supabase
    .from("examinations")
    .select(
      `id, course_id, title, status, start_at, end_at, require_fullscreen, max_tab_switch_warnings, max_fullscreen_exits,
       allow_copy_paste, allow_right_click, allow_leave_page, show_warnings`,
    )
    .eq("id", examId)
    .maybeSingle();
  if (!exam) notFound();
  const rules = {
    requireFullscreen: exam.require_fullscreen,
    maxTabSwitchWarnings: exam.max_tab_switch_warnings,
    maxFullscreenExits: exam.max_fullscreen_exits,
    allowCopyPaste: exam.allow_copy_paste,
    allowRightClick: exam.allow_right_click,
    allowLeavePage: exam.allow_leave_page,
  };

  const [{ data: sessions }, { data: summary, error: summaryError }, { data: extensions }, sectionCounts, sectionOf] = await Promise.all([
    supabase
      .from("examination_sessions")
      .select("id, student_id, status, deadline_at, extra_seconds, pending_extra_minutes, pending_resume_by, submitted_at, review_status, student:profiles (full_name, student_id)")
      .eq("examination_id", examId),
    supabase.rpc("examination_activity_summary", { p_examination_id: examId }),
    supabase.from("session_time_extensions").select("session_id, minutes").eq("examination_id", examId),
    loadSectionCounts(supabase, exam.course_id),
    loadStudentSections(supabase, exam.course_id),
  ]);
  const extraMinutes = new Map<string, number>();
  for (const x of extensions ?? []) extraMinutes.set(x.session_id, (extraMinutes.get(x.session_id) ?? 0) + x.minutes);
  if (summaryError) console.error("[monitor]", summaryError.message);
  const bySession = new Map((summary ?? []).map((r) => [r.session_id, r]));

  const now = new Date().getTime();
  const timeFmt = new Intl.DateTimeFormat(locale === "th" ? "th-TH" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: APP_TIME_ZONE,
  });
  const ws = dict.examWorkspace;
  const sessionLabel: Record<string, string> = {
    in_progress: ws.sessionInProgress,
    submitted: ws.sessionSubmitted,
    auto_submitted: ws.sessionAutoSubmitted,
    terminated: ws.sessionTerminated,
  };

  const rows = (sessions ?? [])
    .filter((s) => inSection(sectionOf.get(s.student_id), section))
    .map((s) => {
      const a = bySession.get(s.id);
      const counts = {
        leaves: a?.leaves ?? 0,
        fullscreenExits: a?.fullscreen_exits ?? 0,
        clipboard: a?.clipboard ?? 0,
        contextMenu: a?.context_menu ?? 0,
      };
      const flags = activityFlags(counts, rules);
      const needsReview = s.review_status === "required" || s.review_status === "in_review" || (flags.review && s.review_status !== "reviewed");
      return { s, a, counts, flags, needsReview, running: sessionIsRunning(s, exam, now) };
    })
    .filter((r) => !onlyFlagged || r.needsReview)
    .sort(
      (x, y) =>
        Number(y.needsReview) - Number(x.needsReview) ||
        (x.s.student?.student_id ?? "").localeCompare(y.s.student?.student_id ?? ""),
    );
  const flaggedCount = rows.filter((r) => r.needsReview).length;
  const examRunning =
    (exam.status === "published" && now >= new Date(exam.start_at).getTime() && now < new Date(exam.end_at).getTime()) ||
    rows.some((r) => r.running);

  const over = (n: number, max: number, applies: boolean) =>
    applies && n > max ? "rounded bg-red-600 px-1.5 font-semibold text-white" : n > 0 ? "font-medium text-red-700" : "text-slate-500";

  return (
    <div className="space-y-6">
      <Link href={`/teacher/exams/${examId}`} className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {exam.title}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{L.title}</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">{L.hint}</p>
          <p className="mt-2 flex flex-wrap gap-2 text-xs" data-testid="monitor-rules">
            <span className="text-slate-500">{L.rules}:</span>
            <Badge tone={exam.require_fullscreen ? "blue" : "slate"}>
              {exam.require_fullscreen ? t(L.ruleFullscreen, { max: exam.max_fullscreen_exits }) : L.ruleNoFullscreen}
            </Badge>
            <Badge tone={exam.allow_leave_page ? "slate" : "blue"}>
              {exam.allow_leave_page ? L.ruleLeaveAllowed : t(L.ruleLeave, { max: exam.max_tab_switch_warnings })}
            </Badge>
            <Badge tone={exam.allow_copy_paste ? "slate" : "blue"}>
              {exam.allow_copy_paste ? L.ruleCopyAllowed : L.ruleCopy}
            </Badge>
          </p>
        </div>
        <AutoRefresh defaultOn={examRunning} renderedAt={timeFmt.format(new Date(now))} labels={L} />
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        <Link
          href={pageHref(!onlyFlagged, section)}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 ${
            onlyFlagged ? "border-red-300 bg-red-50 text-red-800" : "border-slate-300 text-slate-700 hover:bg-slate-100"
          }`}
          data-testid="filter-flagged"
        >
          <Flag className="size-3.5" aria-hidden />
          {L.filterFlagged}
          {!onlyFlagged && flaggedCount > 0 ? <span className="font-semibold">({flaggedCount})</span> : null}
        </Link>
        <SectionFilter
          sections={sectionCounts}
          current={section}
          href={(s) => pageHref(onlyFlagged, s)}
          labels={dict.sections}
        />
      </div>

      <Card className="overflow-x-auto">
        {rows.length === 0 ? (
          <p className="p-5 text-sm text-slate-600">{L.noSessions}</p>
        ) : (
          <table className="min-w-full text-sm" data-testid="monitor-table">
            <thead className="bg-slate-50 text-left text-xs text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">{L.student}</th>
                <th className="px-4 py-2 font-medium">{L.status}</th>
                <th className="px-4 py-2 text-center font-medium">
                  {L.leaves}
                  {!exam.allow_leave_page ? <span className="block font-normal text-slate-400">≤ {exam.max_tab_switch_warnings}</span> : null}
                </th>
                <th className="px-4 py-2 text-center font-medium">
                  {L.fullscreenExits}
                  {exam.require_fullscreen ? <span className="block font-normal text-slate-400">≤ {exam.max_fullscreen_exits}</span> : null}
                </th>
                <th className="px-4 py-2 text-center font-medium">{L.clipboard}</th>
                <th className="px-4 py-2 text-center font-medium">{L.contextMenu}</th>
                <th className="px-4 py-2 text-right font-medium">{L.away}</th>
                <th className="px-4 py-2 font-medium">{L.lastSeen}</th>
                <th className="px-4 py-2 font-medium">{L.review}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ s, a, counts, needsReview, running }) => (
                <tr key={s.id} className={needsReview ? "bg-red-50/40" : undefined} data-testid="monitor-row">
                  <td className="px-4 py-2">
                    <span className="font-mono">{s.student?.student_id ?? "–"}</span>
                    <span className="block text-xs text-slate-600">{s.student?.full_name ?? "–"}</span>
                    {sectionOf.get(s.student_id) ? (
                      <span className="block text-xs text-slate-500">
                        {t(dict.sections.one, { section: sectionOf.get(s.student_id)! })}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2 text-slate-600">
                    {s.status === "in_progress" && !running
                      ? sessionWaitsForStudent(s, now)
                        ? L.extendWaitingShort
                        : ws.timeUp
                      : (sessionLabel[s.status] ?? s.status)}
                    {extraMinutes.has(s.id) ? (
                      <span className="ml-1.5" data-testid="extra-time-badge">
                        <Badge tone="amber">{t(L.extendBadge, { minutes: extraMinutes.get(s.id) ?? 0 })}</Badge>
                      </span>
                    ) : null}
                  </td>
                  <td className={`px-4 py-2 text-center tabular-nums ${over(counts.leaves, exam.max_tab_switch_warnings, !exam.allow_leave_page)}`} data-testid="cell-leaves">
                    {counts.leaves}
                  </td>
                  <td className={`px-4 py-2 text-center tabular-nums ${over(counts.fullscreenExits, exam.max_fullscreen_exits, exam.require_fullscreen)}`} data-testid="cell-fullscreen">
                    {counts.fullscreenExits}
                  </td>
                  <td className={`px-4 py-2 text-center tabular-nums ${counts.clipboard > 0 && !exam.allow_copy_paste ? "font-medium text-red-700" : "text-slate-500"}`}>
                    {counts.clipboard}
                  </td>
                  <td className={`px-4 py-2 text-center tabular-nums ${counts.contextMenu > 0 && !exam.allow_right_click ? "font-medium text-red-700" : "text-slate-500"}`}>
                    {counts.contextMenu}
                  </td>
                  <td className="px-4 py-2 text-right font-mono text-xs tabular-nums">{formatAway(Number(a?.away_ms ?? 0))}</td>
                  <td className="px-4 py-2 text-xs text-slate-500">
                    {a?.last_event_at ? timeFmt.format(new Date(a.last_event_at)) : "–"}
                  </td>
                  <td className="px-4 py-2" data-testid="cell-review">
                    {needsReview ? (
                      <Badge tone="red">
                        <Flag className="mr-1 size-3" aria-hidden />
                        {L.flagged}
                      </Badge>
                    ) : s.review_status === "reviewed" ? (
                      <Badge tone="green">
                        <ShieldCheck className="mr-1 size-3" aria-hidden />
                        {L.reviewed}
                      </Badge>
                    ) : (
                      <span className="text-xs text-slate-400">{L.ok}</span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <Link
                      href={`/teacher/exams/${examId}/monitor/${s.id}`}
                      className="text-sm text-brand-700 hover:underline"
                      data-testid="timeline-link"
                    >
                      {L.timeline}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
