/**
 * Extra time for one student (extend_examination_session) and the closing
 * rule every check now shares (private.session_closes_at).
 * Runs against a LOCAL Supabase stack, like rls.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@extend-test.local`;
const MIN = 60_000;

describe.skipIf(!hasDb())("extra time for one student", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let teacher: Db, otherTeacher: Db, student: Db, student2: Db;
  const courseId = crypto.randomUUID();
  const examId = crypto.randomUUID();
  const questionId = crypto.randomUUID();
  let sessionId = "";
  let session2 = "";

  const timing = async (db: Db, id: string) => {
    const { data, error } = await db.rpc("examination_session_timing", { p_session_id: id });
    if (error) throw error;
    return data![0];
  };
  const save = async (db: Db, id: string, code: string) => {
    const { data, error } = await db
      .from("student_answers")
      .upsert(
        { session_id: id, question_id: questionId, language_key: "python3", source_code: code },
        { onConflict: "session_id,question_id" },
      )
      .select("source_code");
    return !error && (data ?? []).length === 1;
  };

  beforeAll(async () => {
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `ET${run}` });
    ids.other = await createUser(svc, { email: mail("other"), role: "teacher", staffId: `EO${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `ES${run}` });
    ids.student2 = await createUser(svc, { email: mail("student2"), role: "student", studentId: `ER${run}` });
    [teacher, otherTeacher, student, student2] = await Promise.all(
      ["teacher", "other", "student", "student2"].map((n) => signedIn(mail(n))),
    );
    const { error } = await teacher.from("courses").insert({
      id: courseId,
      code: `E${run}`,
      name: "Extend",
      academic_year: 2569,
      semester: 2,
      created_by: ids.teacher,
    });
    if (error) throw error;
    await teacher.from("course_enrollments").insert([
      { course_id: courseId, student_id: ids.student, enrolled_by: ids.teacher },
      { course_id: courseId, student_id: ids.student2, enrolled_by: ids.teacher },
    ]);
    const { error: e1 } = await teacher.from("examinations").insert({
      id: examId,
      course_id: courseId,
      title: "Extend",
      start_at: minutesFromNow(60),
      end_at: minutesFromNow(120),
      duration_minutes: 30,
      created_by: ids.teacher,
    });
    if (e1) throw e1;
    await teacher.from("examination_languages").insert({ examination_id: examId, language_key: "python3" });
    await teacher.from("examination_questions").insert({
      id: questionId,
      examination_id: examId,
      position: 1,
      title: "Echo",
      max_score: 10,
    });
    await teacher.from("test_cases").insert({ question_id: questionId, position: 1, input: "", expected_output: "1" });
    await teacher
      .from("examinations")
      .update({ start_at: minutesFromNow(-5), end_at: minutesFromNow(120) })
      .eq("id", examId);
    const { error: e2 } = await teacher.from("examinations").update({ status: "published" }).eq("id", examId);
    if (e2) throw e2;

    const a = await student.rpc("start_examination_session", { p_examination_id: examId });
    const b = await student2.rpc("start_examination_session", { p_examination_id: examId });
    sessionId = a.data![0].session_id;
    session2 = b.data![0].session_id;
  });

  afterAll(async () => {
    await svc.from("examinations").delete().eq("id", examId);
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  it("only the examination's teachers can give time", async () => {
    const s = await student.rpc("extend_examination_session", { p_session_id: sessionId, p_minutes: 10 });
    expect(s.error?.message).toMatch(/EXTEND_FORBIDDEN/);
    const o = await otherTeacher.rpc("extend_examination_session", { p_session_id: sessionId, p_minutes: 10 });
    expect(o.error?.message).toMatch(/EXTEND_FORBIDDEN/);
    const missing = await teacher.rpc("extend_examination_session", { p_session_id: crypto.randomUUID(), p_minutes: 10 });
    expect(missing.error?.message).toMatch(/EXTEND_FORBIDDEN/);
  });

  it("refuses minutes outside 1 to 600", async () => {
    for (const m of [0, -5, 601]) {
      const { error } = await teacher.rpc("extend_examination_session", { p_session_id: sessionId, p_minutes: m });
      expect(error?.message).toMatch(/EXTEND_INVALID_MINUTES/);
    }
  });

  it("adds minutes to the time left of a running session, with history and audit", async () => {
    const before = await timing(student, sessionId);
    const { data, error } = await teacher.rpc("extend_examination_session", {
      p_session_id: sessionId,
      p_minutes: 10,
      p_reason: "Wi-Fi dropped",
    });
    expect(error).toBeNull();
    expect(data![0].reopened).toBe(false);
    expect(new Date(data![0].closes_at).getTime() - new Date(before.closes_at).getTime()).toBe(10 * MIN);
    const after = await timing(student, sessionId);
    expect(after.closes_at).toBe(data![0].closes_at);

    const { data: hist } = await teacher.from("session_time_extensions").select("*").eq("session_id", sessionId);
    expect(hist).toHaveLength(1);
    expect(hist![0]).toMatchObject({ minutes: 10, reason: "Wi-Fi dropped", granted_by: ids.teacher, reopened: false });

    const { data: audit } = await svc
      .from("audit_logs")
      .select("actor_id, new_data")
      .eq("action", "exam.session_time_extended")
      .eq("record_id", sessionId);
    expect(audit).toHaveLength(1);
    expect(audit![0].actor_id).toBe(ids.teacher);
    expect((audit![0].new_data as Record<string, unknown>).minutes).toBe(10);
  });

  it("students cannot read the history or change their own timing", async () => {
    const { data } = await student.from("session_time_extensions").select("id").eq("session_id", sessionId);
    expect(data ?? []).toHaveLength(0);
    const upd = await student.from("examination_sessions").update({ extra_seconds: 99999 }).eq("id", sessionId).select();
    expect(upd.error !== null || (upd.data ?? []).length === 0).toBe(true);
    const tUpd = await teacher.from("examination_sessions").update({ extra_seconds: 99999 }).eq("id", sessionId).select();
    expect(tUpd.error).not.toBeNull();
    const { data: row } = await svc.from("examination_sessions").select("extra_seconds").eq("id", sessionId).single();
    expect(row!.extra_seconds).toBe(0);
  });

  it("reopens a session after the examination ended, for that student only", async () => {
    // The examination ended a minute ago: both students are closed.
    await svc.from("examinations").update({ end_at: minutesFromNow(-1) }).eq("id", examId);
    expect((await timing(student, sessionId)).running).toBe(false);
    expect(await save(student, sessionId, "print(1)")).toBe(false);

    const { data, error } = await teacher.rpc("extend_examination_session", { p_session_id: sessionId, p_minutes: 10 });
    expect(error).toBeNull();
    expect(data![0].reopened).toBe(true);
    expect(data![0].closes_at).toBeNull();
    expect(data![0].pending_minutes).toBe(10);
    expect(Math.abs(new Date(data![0].waits_until).getTime() - (Date.now() + 30 * MIN))).toBeLessThan(MIN);

    // Still closed while the teacher waits for the student; a second grant adds up.
    const waiting = await timing(student, sessionId);
    expect(waiting.running).toBe(false);
    expect(waiting.pending_minutes).toBe(10);
    expect(await save(student, sessionId, "print(1)")).toBe(false);
    const more = await teacher.rpc("extend_examination_session", { p_session_id: sessionId, p_minutes: 5 });
    expect(more.data![0].pending_minutes).toBe(15);

    // Somebody else cannot start the student's minutes.
    expect((await student2.rpc("claim_reopened_time", { p_session_id: sessionId })).data).toBe(false);
    expect((await teacher.rpc("claim_reopened_time", { p_session_id: sessionId })).data).toBe(false);

    // The student comes back: the 15 minutes start now.
    const claim = await student.rpc("claim_reopened_time", { p_session_id: sessionId });
    expect(claim.data).toBe(true);
    const t = await timing(student, sessionId);
    expect(t.running).toBe(true);
    expect(t.pending_minutes).toBe(0);
    expect(Math.abs(new Date(t.closes_at).getTime() - (Date.now() + 15 * MIN))).toBeLessThan(MIN);
    expect((await student.rpc("claim_reopened_time", { p_session_id: sessionId })).data).toBe(false);
    const { data: hist } = await teacher
      .from("session_time_extensions")
      .select("new_closes_at, waits_for_student")
      .eq("session_id", sessionId)
      .eq("waits_for_student", true);
    expect(hist).toHaveLength(2);
    expect(hist!.every((h) => h.new_closes_at === null || new Date(h.new_closes_at).getTime() > Date.now())).toBe(true);
    expect(await save(student, sessionId, "print(1)")).toBe(true);
    const canRun = await student.rpc("examination_can_run", {
      p_session_id: sessionId,
      p_question_id: questionId,
      p_language_key: "python3",
    });
    expect(canRun.data).toBe(true);
    const log = await student.rpc("log_exam_activity", {
      p_session_id: sessionId,
      p_events: [{ type: "tab_hidden" }],
    });
    expect(log.error).toBeNull();
    const resume = await student.rpc("start_examination_session", { p_examination_id: examId });
    expect(resume.data![0].status).toBe("in_progress");

    // The other student is still closed.
    expect((await timing(student2, session2)).running).toBe(false);
    expect(await save(student2, session2, "print(9)")).toBe(false);
  });

  it("reopens a session the student handed in", async () => {
    const fin = await student.rpc("finish_examination_session", { p_session_id: sessionId });
    expect(fin.data![0].status).toBe("submitted");
    expect(await save(student, sessionId, "print(2)")).toBe(false);

    const { data, error } = await teacher.rpc("extend_examination_session", { p_session_id: sessionId, p_minutes: 5 });
    expect(error).toBeNull();
    expect(data![0].reopened).toBe(true);
    const { data: row } = await svc.from("examination_sessions").select("status, submitted_at").eq("id", sessionId).single();
    expect(row).toEqual({ status: "in_progress", submitted_at: null });
    expect(await save(student, sessionId, "print(2)")).toBe(false);
    expect((await student.rpc("claim_reopened_time", { p_session_id: sessionId })).data).toBe(true);
    expect(await save(student, sessionId, "print(2)")).toBe(true);
  });

  it("the offer lapses when the student does not come back in time", async () => {
    // Run the session out, reopen, then let the waiting time pass.
    await svc.from("examination_sessions").update({ deadline_at: minutesFromNow(-1) }).eq("id", sessionId);
    const r = await teacher.rpc("extend_examination_session", { p_session_id: sessionId, p_minutes: 5 });
    expect(r.data![0].reopened).toBe(true);
    await svc.from("examination_sessions").update({ pending_resume_by: minutesFromNow(-1) }).eq("id", sessionId);
    expect((await timing(student, sessionId)).pending_minutes).toBe(0);
    expect((await student.rpc("claim_reopened_time", { p_session_id: sessionId })).data).toBe(false);
    expect((await timing(student, sessionId)).running).toBe(false);
    // The teacher can reopen again.
    await teacher.rpc("extend_examination_session", { p_session_id: sessionId, p_minutes: 5 });
    expect((await student.rpc("claim_reopened_time", { p_session_id: sessionId })).data).toBe(true);
    expect((await timing(student, sessionId)).running).toBe(true);
  });

  it("moving the examination end earlier still closes extended sessions earlier", async () => {
    const moved = await svc
      .from("examinations")
      .update({ start_at: minutesFromNow(-120), end_at: minutesFromNow(-60) })
      .eq("id", examId);
    expect(moved.error).toBeNull();
    expect((await timing(student, sessionId)).running).toBe(false);
    expect(await save(student, sessionId, "print(3)")).toBe(false);
  });

  it("refuses terminated sessions and examinations that are not published", async () => {
    await svc.from("examination_sessions").update({ status: "terminated" }).eq("id", session2);
    const term = await teacher.rpc("extend_examination_session", { p_session_id: session2, p_minutes: 5 });
    expect(term.error?.message).toMatch(/EXTEND_TERMINATED/);

    await svc.from("examinations").update({ status: "closed" }).eq("id", examId);
    const closed = await teacher.rpc("extend_examination_session", { p_session_id: sessionId, p_minutes: 5 });
    expect(closed.error?.message).toMatch(/EXTEND_EXAM_NOT_PUBLISHED/);
  });
});
