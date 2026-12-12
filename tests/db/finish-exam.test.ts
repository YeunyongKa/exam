/**
 * Handing in an examination before time is up (finish_examination_session).
 * Runs against a LOCAL Supabase stack, like rls.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@finish-test.local`;

describe.skipIf(!hasDb())("finishing an examination early", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let teacher: Db, student: Db, student2: Db;
  const courseId = crypto.randomUUID();
  const examId = crypto.randomUUID();
  const questionId = crypto.randomUUID();
  let sessionId = "";
  let session2 = "";

  beforeAll(async () => {
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `FT${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `FS${run}` });
    ids.student2 = await createUser(svc, { email: mail("student2"), role: "student", studentId: `FR${run}` });
    [teacher, student, student2] = await Promise.all(
      ["teacher", "student", "student2"].map((n) => signedIn(mail(n))),
    );
    const { error } = await teacher.from("courses").insert({
      id: courseId,
      code: `F${run}`,
      name: "Finish",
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
      title: "Finish early",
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
    await student
      .from("student_answers")
      .insert({ session_id: sessionId, question_id: questionId, language_key: "python3", source_code: "print(1)" });
  });

  afterAll(async () => {
    await svc.from("examinations").delete().eq("id", examId);
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  it("another student cannot hand in my session", async () => {
    const { error } = await student2.rpc("finish_examination_session", { p_session_id: sessionId });
    expect(error?.message).toMatch(/FINISH_NOT_FOUND/);
  });

  it("teachers cannot hand in for a student", async () => {
    const { error } = await teacher.rpc("finish_examination_session", { p_session_id: sessionId });
    expect(error?.message).toMatch(/FINISH_FORBIDDEN/);
  });

  it("hands in before the deadline and records the time", async () => {
    const { data, error } = await student.rpc("finish_examination_session", { p_session_id: sessionId });
    expect(error).toBeNull();
    expect(data![0].status).toBe("submitted");
    const { data: row } = await svc
      .from("examination_sessions")
      .select("status, submitted_at, deadline_at")
      .eq("id", sessionId)
      .single();
    expect(row!.status).toBe("submitted");
    expect(new Date(row!.submitted_at!).getTime()).toBeLessThan(new Date(row!.deadline_at).getTime());
  });

  it("pressing it again returns the first hand-in", async () => {
    const first = await svc.from("examination_sessions").select("submitted_at").eq("id", sessionId).single();
    const { data, error } = await student.rpc("finish_examination_session", { p_session_id: sessionId });
    expect(error).toBeNull();
    expect(new Date(data![0].submitted_at).getTime()).toBe(new Date(first.data!.submitted_at!).getTime());
  });

  it("the database refuses every save, run and submit afterwards", async () => {
    const save = await student
      .from("student_answers")
      .update({ source_code: "print(2)" })
      .eq("session_id", sessionId)
      .select();
    expect(save.error !== null || (save.data ?? []).length === 0).toBe(true);
    const { data: kept } = await svc.from("student_answers").select("source_code").eq("session_id", sessionId).single();
    expect(kept!.source_code).toBe("print(1)");

    const submit = await student.rpc("submit_answer", {
      p_session_id: sessionId,
      p_question_id: questionId,
      p_language_key: "python3",
      p_source_code: "print(3)",
    });
    expect(submit.error?.message).toMatch(/SUBMIT_CLOSED/);

    const canRun = await student.rpc("examination_can_run", {
      p_session_id: sessionId,
      p_question_id: questionId,
      p_language_key: "python3",
    });
    expect(canRun.data).toBe(false);
  });

  it("starting again does not reopen the session", async () => {
    const { data } = await student.rpc("start_examination_session", { p_examination_id: examId });
    expect(data![0].session_id).toBe(sessionId);
    expect(data![0].status).toBe("submitted");
  });

  it("is logged as session_submit", async () => {
    const { data } = await svc
      .from("exam_activity_logs")
      .select("event_type")
      .eq("session_id", sessionId)
      .order("id");
    expect(data?.map((r) => r.event_type)).toContain("session_submit");
  });

  it("cannot hand in after time is up", async () => {
    await svc.from("examination_sessions").update({ deadline_at: minutesFromNow(-1) }).eq("id", session2);
    const { error } = await student2.rpc("finish_examination_session", { p_session_id: session2 });
    expect(error?.message).toMatch(/FINISH_CLOSED/);
  });
});
