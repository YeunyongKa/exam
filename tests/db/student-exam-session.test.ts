/**
 * Phase 3 database rules: starting / resuming an examination session, the
 * server clock, saving answers, and what a student can read while taking an
 * examination. Runs against a LOCAL Supabase stack, like rls.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@p3-test.local`;

describe.skipIf(!hasDb())("student examination sessions", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let teacher: Db, student: Db, student2: Db, outsider: Db;
  const courseId = crypto.randomUUID();
  const openExam = crypto.randomUUID();
  const futureExam = crypto.randomUUID();
  const sebExam = crypto.randomUUID();
  const draftExam = crypto.randomUUID();
  const qOpen = crypto.randomUUID();
  const qFuture = crypto.randomUUID();
  const qSeb = crypto.randomUUID();
  const qDraft = crypto.randomUUID();
  let sessionId = "";

  async function makeExam(
    id: string,
    questionId: string,
    opts: { startMin: number; endMin: number; duration?: number; seb?: boolean; publish?: boolean },
  ) {
    // Created in the future (allowed), then moved to the wanted window.
    const { error } = await teacher.from("examinations").insert({
      id,
      course_id: courseId,
      title: `P3 ${id.slice(0, 4)}`,
      start_at: minutesFromNow(60),
      end_at: minutesFromNow(120),
      duration_minutes: opts.duration ?? null,
      require_seb: opts.seb ?? false,
      created_by: ids.teacher,
    });
    if (error) throw error;
    await teacher.from("examination_languages").insert({ examination_id: id, language_key: "python3" });
    await teacher.from("examination_questions").insert({
      id: questionId,
      examination_id: id,
      position: 1,
      title: "Sum",
      max_score: 10,
      starter_code: { python3: "a, b = map(int, input().split())\n" },
    });
    await teacher.from("test_cases").insert([
      { question_id: questionId, position: 1, input: "1 2", expected_output: "3", is_hidden: false },
      { question_id: questionId, position: 2, input: "40 2", expected_output: "42", is_hidden: true },
    ]);
    const { error: e2 } = await teacher
      .from("examinations")
      .update({ start_at: minutesFromNow(opts.startMin), end_at: minutesFromNow(opts.endMin) })
      .eq("id", id);
    if (e2) throw e2;
    if (opts.publish !== false) {
      const { error: e3 } = await teacher.from("examinations").update({ status: "published" }).eq("id", id);
      if (e3) throw e3;
    }
  }

  beforeAll(async () => {
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `QT${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `QS${run}` });
    ids.student2 = await createUser(svc, { email: mail("student2"), role: "student", studentId: `QR${run}` });
    ids.outsider = await createUser(svc, { email: mail("outsider"), role: "student", studentId: `QO${run}` });
    [teacher, student, student2, outsider] = await Promise.all(
      ["teacher", "student", "student2", "outsider"].map((n) => signedIn(mail(n))),
    );
    const { error } = await teacher.from("courses").insert({
      id: courseId,
      code: `Q${run}`,
      name: "Phase 3",
      academic_year: 2569,
      semester: 2,
      created_by: ids.teacher,
    });
    if (error) throw error;
    await teacher.from("course_enrollments").insert([
      { course_id: courseId, student_id: ids.student, enrolled_by: ids.teacher },
      { course_id: courseId, student_id: ids.student2, enrolled_by: ids.teacher },
    ]);
    await makeExam(openExam, qOpen, { startMin: -5, endMin: 120, duration: 30 });
    await makeExam(futureExam, qFuture, { startMin: 60, endMin: 120 });
    await makeExam(sebExam, qSeb, { startMin: -5, endMin: 120, seb: true });
    await makeExam(draftExam, qDraft, { startMin: -5, endMin: 120, publish: false });
  });

  afterAll(async () => {
    for (const id of [openExam, futureExam, sebExam, draftExam]) {
      await svc.from("examinations").delete().eq("id", id);
    }
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  describe("starting", () => {
    it("only students can start a session", async () => {
      const { error } = await teacher.rpc("start_examination_session", { p_examination_id: openExam });
      expect(error?.message).toMatch(/SESSION_NOT_STUDENT/);
    });

    it("a student who is not enrolled gets the same answer as for a missing exam", async () => {
      const a = await outsider.rpc("start_examination_session", { p_examination_id: openExam });
      const b = await outsider.rpc("start_examination_session", { p_examination_id: crypto.randomUUID() });
      expect(a.error?.message).toMatch(/SESSION_EXAM_NOT_FOUND/);
      expect(b.error?.message).toMatch(/SESSION_EXAM_NOT_FOUND/);
    });

    it("draft examinations cannot be started", async () => {
      const { error } = await student.rpc("start_examination_session", { p_examination_id: draftExam });
      expect(error?.message).toMatch(/SESSION_EXAM_NOT_FOUND/);
    });

    it("cannot start before the start time", async () => {
      const { error } = await student.rpc("start_examination_session", { p_examination_id: futureExam });
      expect(error?.message).toMatch(/SESSION_NOT_STARTED/);
    });

    it("an examination that requires Safe Exam Browser cannot be started without an SEB grant", async () => {
      const { error } = await student.rpc("start_examination_session", { p_examination_id: sebExam });
      expect(error?.message).toMatch(/SESSION_SEB_REQUIRED/);
    });

    it("students can neither read nor write SEB grants", async () => {
      const { error: w } = await student.from("examination_seb_grants").insert({
        examination_id: sebExam,
        student_id: ids.student,
        verified_until: minutesFromNow(60),
      });
      expect(w).not.toBeNull();
      const { data } = await student.from("examination_seb_grants").select("*");
      expect(data ?? []).toHaveLength(0);
    });

    it("with an SEB grant (written by the server) the student starts, and saves need a current grant", async () => {
      const grant = (min: number) =>
        svc.from("examination_seb_grants").upsert(
          { examination_id: sebExam, student_id: ids.student2, verified_until: minutesFromNow(min) },
          { onConflict: "examination_id,student_id" },
        );
      expect((await grant(5)).error).toBeNull();
      const { data, error } = await student2.rpc("start_examination_session", { p_examination_id: sebExam });
      expect(error).toBeNull();
      const sid = data![0].session_id;
      const { data: row } = await svc.from("examination_sessions").select("seb_verified").eq("id", sid).single();
      expect(row?.seb_verified).toBe(true);

      const save = () =>
        student2
          .from("student_answers")
          .upsert(
            { session_id: sid, question_id: qSeb, language_key: "python3", source_code: "print(1)" },
            { onConflict: "session_id,question_id" },
          )
          .select("revision");
      expect((await save()).error).toBeNull();

      // Grant expired: SEB was not seen recently, so the save is refused.
      expect((await grant(-1)).error).toBeNull();
      const refused = await save();
      expect(refused.error?.message).toMatch(/SEB_REQUIRED/);
      const sub = await student2.rpc("submit_answer", {
        p_session_id: sid,
        p_question_id: qSeb,
        p_language_key: "python3",
        p_source_code: "print(1)",
      });
      expect(sub.error?.message).toMatch(/SEB_REQUIRED/);
    });

    it("students cannot create sessions directly", async () => {
      const { error } = await student.from("examination_sessions").insert({
        examination_id: openExam,
        student_id: ids.student,
        deadline_at: minutesFromNow(600),
      });
      expect(error).not.toBeNull();
    });

    it("starts with a deadline from the database clock and the duration", async () => {
      const { data, error } = await student.rpc("start_examination_session", { p_examination_id: openExam });
      expect(error).toBeNull();
      expect(data).toHaveLength(1);
      const row = data![0];
      expect(row.resumed).toBe(false);
      expect(row.status).toBe("in_progress");
      sessionId = row.session_id;
      const minutes = (new Date(row.deadline_at).getTime() - new Date(row.started_at).getTime()) / 60_000;
      expect(minutes).toBeCloseTo(30, 1);
    });

    it("starting again resumes the same session and never extends the deadline", async () => {
      const first = await svc.from("examination_sessions").select("deadline_at").eq("id", sessionId).single();
      const { data } = await student.rpc("start_examination_session", { p_examination_id: openExam });
      expect(data![0].session_id).toBe(sessionId);
      expect(data![0].resumed).toBe(true);
      expect(data![0].deadline_at).toBe(first.data!.deadline_at);
    });

    it("parallel starts (double click, two tabs) still create one session", async () => {
      const results = await Promise.all(
        [1, 2, 3].map(() => student2.rpc("start_examination_session", { p_examination_id: openExam })),
      );
      for (const r of results) expect(r.error).toBeNull();
      const sessionIds = new Set(results.map((r) => r.data![0].session_id));
      expect(sessionIds.size).toBe(1);
      const { count } = await svc
        .from("examination_sessions")
        .select("id", { count: "exact", head: true })
        .eq("examination_id", openExam)
        .eq("student_id", ids.student2);
      expect(count).toBe(1);
    });

    it("records start and resume in the activity log", async () => {
      const { data } = await svc
        .from("exam_activity_logs")
        .select("event_type, severity")
        .eq("session_id", sessionId)
        .order("id");
      expect(data?.map((r) => r.event_type)).toEqual(["session_start", "session_resume"]);
      expect(data?.every((r) => r.severity === "info")).toBe(true);
    });

    it("the content of a started examination is locked for the teacher", async () => {
      const { error } = await teacher.from("examination_questions").update({ title: "Changed" }).eq("id", qOpen);
      expect(error?.message).toMatch(/EXAM_CONTENT_LOCKED/);
    });

    it("returns the database clock", async () => {
      const { data, error } = await student.rpc("examination_server_time");
      expect(error).toBeNull();
      expect(Math.abs(new Date(data as string).getTime() - Date.now())).toBeLessThan(60_000);
    });
  });

  describe("while taking the examination", () => {
    it("sees the question and only the public test cases", async () => {
      const { data: q } = await student.from("examination_questions").select("id, starter_code").eq("id", qOpen);
      expect(q).toHaveLength(1);
      const { data: tc } = await student.from("test_cases").select("input, expected_output, is_hidden").eq("question_id", qOpen);
      expect(tc).toEqual([{ input: "1 2", expected_output: "3", is_hidden: false }]);
    });

    it("cannot see the questions of an examination that has not started", async () => {
      const { data } = await student.from("examination_questions").select("id").eq("id", qFuture);
      expect(data).toEqual([]);
    });

    it("saves and re-saves an answer with an increasing revision", async () => {
      const row = { session_id: sessionId, question_id: qOpen, language_key: "python3", source_code: "print(1)" };
      const first = await student
        .from("student_answers")
        .upsert(row, { onConflict: "session_id,question_id" })
        .select("revision")
        .single();
      expect(first.error).toBeNull();
      expect(first.data?.revision).toBe(1);
      const second = await student
        .from("student_answers")
        .upsert({ ...row, source_code: "print(2)" }, { onConflict: "session_id,question_id" })
        .select("revision, source_code")
        .single();
      expect(second.data).toEqual({ revision: 2, source_code: "print(2)" });
    });

    it("rejects a language the examination does not allow", async () => {
      const { error } = await student
        .from("student_answers")
        .upsert(
          { session_id: sessionId, question_id: qOpen, language_key: "c", source_code: "int main(){}" },
          { onConflict: "session_id,question_id" },
        );
      expect(error).not.toBeNull();
    });

    it("another student can neither read nor write this session's answers", async () => {
      const { data } = await student2.from("student_answers").select("id").eq("session_id", sessionId);
      expect(data).toEqual([]);
      const { error } = await student2.from("student_answers").insert({
        session_id: sessionId,
        question_id: qOpen,
        language_key: "python3",
        source_code: "hack",
      });
      expect(error).not.toBeNull();
      const { data: still } = await svc.from("student_answers").select("source_code").eq("session_id", sessionId);
      expect(still).toEqual([{ source_code: "print(2)" }]);
    });

    it("the course teacher can read the saved answer", async () => {
      const { data } = await teacher.from("student_answers").select("source_code").eq("session_id", sessionId);
      expect(data).toEqual([{ source_code: "print(2)" }]);
    });

    it("cannot save after the deadline, even though the session still reads as in progress", async () => {
      await svc.from("examination_sessions").update({ deadline_at: minutesFromNow(-1) }).eq("id", sessionId);
      const { error } = await student
        .from("student_answers")
        .upsert(
          { session_id: sessionId, question_id: qOpen, language_key: "python3", source_code: "late" },
          { onConflict: "session_id,question_id" },
        );
      expect(error).not.toBeNull();
      const { data } = await student.from("student_answers").select("source_code").eq("session_id", sessionId);
      expect(data).toEqual([{ source_code: "print(2)" }]);
    });

    it("after the deadline, starting again returns the session without logging a resume", async () => {
      const { data } = await student.rpc("start_examination_session", { p_examination_id: openExam });
      expect(data![0].session_id).toBe(sessionId);
      const { count } = await svc
        .from("exam_activity_logs")
        .select("id", { count: "exact", head: true })
        .eq("session_id", sessionId);
      expect(count).toBe(2);
    });

    it("a closed examination cannot be started by someone who has no session", async () => {
      await svc.from("course_enrollments").insert({ course_id: courseId, student_id: ids.outsider });
      await teacher.from("examinations").update({ status: "closed" }).eq("id", openExam);
      const { error } = await outsider.rpc("start_examination_session", { p_examination_id: openExam });
      expect(error?.message).toMatch(/SESSION_EXAM_CLOSED/);
    });
  });
});
