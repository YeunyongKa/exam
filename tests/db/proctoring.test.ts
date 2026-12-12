/**
 * Behaviour log (public.log_exam_activity and the summary functions).
 * Runs against a LOCAL Supabase stack, like rls.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@proctor-test.local`;

describe.skipIf(!hasDb())("exam behaviour log", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let teacher: Db, student: Db, student2: Db;
  const courseId = crypto.randomUUID();
  const examId = crypto.randomUUID();
  const questionId = crypto.randomUUID();
  let sessionId = "";
  let session2 = "";

  beforeAll(async () => {
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `PT${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `PS${run}` });
    ids.student2 = await createUser(svc, { email: mail("student2"), role: "student", studentId: `PR${run}` });
    [teacher, student, student2] = await Promise.all(
      ["teacher", "student", "student2"].map((n) => signedIn(mail(n))),
    );
    const { error } = await teacher.from("courses").insert({
      id: courseId,
      code: `P${run}`,
      name: "Proctor",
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
      title: "Proctoring",
      start_at: minutesFromNow(60),
      end_at: minutesFromNow(120),
      duration_minutes: 30,
      max_tab_switch_warnings: 1,
      max_fullscreen_exits: 0,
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
    await student
      .from("student_answers")
      .insert({ session_id: sessionId, question_id: questionId, language_key: "python3", source_code: "print(1)" });
  });

  afterAll(async () => {
    await svc.from("examinations").delete().eq("id", examId);
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  const at = () => new Date().toISOString();

  it("students cannot write or delete log rows directly", async () => {
    const ins = await student.from("exam_activity_logs").insert({
      examination_id: examId,
      session_id: sessionId,
      student_id: ids.student,
      event_type: "copy",
    });
    expect(ins.error).not.toBeNull();
    const del = await student.from("exam_activity_logs").delete().eq("session_id", sessionId).select();
    expect(del.error !== null || (del.data ?? []).length === 0).toBe(true);
    const { count } = await svc
      .from("exam_activity_logs")
      .select("id", { count: "exact", head: true })
      .eq("session_id", sessionId);
    expect(count).toBeGreaterThan(0); // session_start is still there
  });

  it("another student cannot write to my session", async () => {
    const { error } = await student2.rpc("log_exam_activity", {
      p_session_id: sessionId,
      p_events: [{ type: "tab_hidden", at: at() }],
    });
    expect(error?.message).toMatch(/ACTIVITY_NOT_FOUND/);
  });

  it("teachers cannot write events", async () => {
    const { error } = await teacher.rpc("log_exam_activity", {
      p_session_id: sessionId,
      p_events: [{ type: "tab_hidden", at: at() }],
    });
    expect(error?.message).toMatch(/ACTIVITY_FORBIDDEN/);
  });

  it("stores events with server severity and drops forged ones", async () => {
    const { data, error } = await student.rpc("log_exam_activity", {
      p_session_id: sessionId,
      p_events: [
        { type: "tab_hidden", at: at(), question_id: questionId, details: { evil: "x" } },
        { type: "tab_visible", at: at(), details: { away_ms: 4000 } },
        { type: "session_submit", at: at() },
        { type: "paste", at: "yesterday", details: { blocked: true, chars: 12 } },
      ],
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ accepted: 3, leaves: 1, clipboard: 1, away_ms: 4000 });
    const { data: rows } = await svc
      .from("exam_activity_logs")
      .select("event_type, severity, details, question_id, client_event_at")
      .eq("session_id", sessionId)
      .order("id");
    const hidden = rows!.find((r) => r.event_type === "tab_hidden")!;
    expect(hidden.severity).toBe("warning");
    expect(hidden.details).toEqual({});
    expect(hidden.question_id).toBe(questionId);
    const paste = rows!.find((r) => r.event_type === "paste")!;
    expect(paste.client_event_at).toBeNull();
    expect(rows!.map((r) => r.event_type)).not.toContain("session_submit");
  });

  it("going over the limit flags the session for review", async () => {
    const { data } = await student.rpc("log_exam_activity", {
      p_session_id: sessionId,
      p_events: [
        { type: "window_blur", at: at() },
        { type: "fullscreen_exit", at: at(), details: { with_tab_switch: true } },
      ],
    });
    // 2 leaves > limit 1; the fullscreen exit came with a tab switch and is not counted.
    expect(data).toMatchObject({ leaves: 2, fullscreen_exits: 0 });
    const { data: s } = await svc.from("examination_sessions").select("review_status").eq("id", sessionId).single();
    expect(s!.review_status).toBe("required");
    const { data: last } = await svc
      .from("exam_activity_logs")
      .select("severity")
      .eq("session_id", sessionId)
      .eq("event_type", "window_blur")
      .single();
    expect(last!.severity).toBe("review_required");
  });

  it("counters: the student of the session and its teacher only", async () => {
    const own = await student.rpc("get_session_activity_counts", { p_session_id: sessionId });
    expect(own.data).toMatchObject({ leaves: 2 });
    const other = await student2.rpc("get_session_activity_counts", { p_session_id: sessionId });
    expect(other.error?.message).toMatch(/ACTIVITY_NOT_FOUND/);
    const t = await teacher.rpc("get_session_activity_counts", { p_session_id: sessionId });
    expect(t.data).toMatchObject({ leaves: 2 });
  });

  it("monitor summary is for teachers only", async () => {
    const { data, error } = await teacher.rpc("examination_activity_summary", { p_examination_id: examId });
    expect(error).toBeNull();
    const mine = data!.find((r) => r.session_id === sessionId)!;
    expect(mine).toMatchObject({ leaves: 2, clipboard: 1, review_events: 1 });
    expect(data!.find((r) => r.session_id === session2)).toMatchObject({ leaves: 0, total: 1 });
    const s = await student.rpc("examination_activity_summary", { p_examination_id: examId });
    expect(s.error?.message).toMatch(/ACTIVITY_NOT_FOUND/);
  });

  it("refuses batches that are too large", async () => {
    const { error } = await student.rpc("log_exam_activity", {
      p_session_id: sessionId,
      p_events: Array.from({ length: 51 }, () => ({ type: "copy", at: at() })),
    });
    expect(error?.message).toMatch(/ACTIVITY_TOO_MANY/);
  });

  it("nothing is accepted after the session is handed in", async () => {
    await student.rpc("finish_examination_session", { p_session_id: sessionId });
    const { error } = await student.rpc("log_exam_activity", {
      p_session_id: sessionId,
      p_events: [{ type: "tab_hidden", at: at() }],
    });
    expect(error?.message).toMatch(/ACTIVITY_CLOSED/);
  });
});
