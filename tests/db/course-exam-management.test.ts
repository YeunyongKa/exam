/**
 * Phase 2 database rules: course access, examination lifecycle, publish
 * checks, content lock after students start, reorder and duplicate RPCs.
 * Runs against a LOCAL Supabase stack, like rls.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@p2-test.local`;

describe.skipIf(!hasDb())("course and examination management", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let admin: Db, teacher: Db, teacher2: Db, student: Db;
  const courseId = crypto.randomUUID();
  const examId = crypto.randomUUID();
  const examIds: string[] = [examId];

  beforeAll(async () => {
    ids.admin = await createUser(svc, { email: mail("admin"), role: "admin", staffId: `PA${run}` });
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `PT${run}` });
    ids.teacher2 = await createUser(svc, { email: mail("teacher2"), role: "teacher", staffId: `PU${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `PS${run}` });
    [admin, teacher, teacher2, student] = await Promise.all(
      ["admin", "teacher", "teacher2", "student"].map((n) => signedIn(mail(n))),
    );
  });

  afterAll(async () => {
    for (const id of examIds) await svc.from("examinations").delete().eq("id", id);
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  describe("courses", () => {
    it("a teacher creates a course without RETURNING and can then read it", async () => {
      const { error } = await teacher.from("courses").insert({
        id: courseId,
        code: `P${run}`,
        name: "Phase 2",
        academic_year: 2569,
        semester: 2,
        created_by: ids.teacher,
      });
      expect(error).toBeNull();
      const { data } = await teacher.from("courses").select("id").eq("id", courseId);
      expect(data).toHaveLength(1);
    });

    it("a teacher removed from a course by an admin can no longer read it", async () => {
      await admin.from("course_teachers").insert({ course_id: courseId, teacher_id: ids.teacher2, role: "instructor" });
      expect((await teacher2.from("courses").select("id").eq("id", courseId)).data).toHaveLength(1);
      await admin.from("course_teachers").delete().eq("course_id", courseId).eq("teacher_id", ids.teacher2);
      expect((await teacher2.from("courses").select("id").eq("id", courseId)).data).toEqual([]);
    });

    it("a teacher can re-activate a dropped enrolment with an upsert", async () => {
      const row = { course_id: courseId, student_id: ids.student, enrolled_by: ids.teacher };
      expect((await teacher.from("course_enrollments").insert(row)).error).toBeNull();
      await teacher.from("course_enrollments").update({ status: "dropped" }).eq("course_id", courseId);
      const { error } = await teacher
        .from("course_enrollments")
        .upsert({ ...row, status: "active" }, { onConflict: "course_id,student_id" });
      expect(error).toBeNull();
      const { data } = await svc.from("course_enrollments").select("status").eq("course_id", courseId);
      expect(data).toEqual([{ status: "active" }]);
    });
  });

  describe("examination lifecycle", () => {
    let q1: string;
    let q2: string;

    it("new examinations must start as drafts", async () => {
      const { error } = await teacher.from("examinations").insert({
        course_id: courseId,
        title: "Bad",
        status: "published",
        start_at: minutesFromNow(60),
        end_at: minutesFromNow(120),
        created_by: ids.teacher,
      });
      expect(error?.message).toMatch(/EXAM_MUST_START_AS_DRAFT/);

      const { error: ok } = await teacher.from("examinations").insert({
        id: examId,
        course_id: courseId,
        title: "Quiz 1",
        start_at: minutesFromNow(60),
        end_at: minutesFromNow(120),
        created_by: ids.teacher,
      });
      expect(ok).toBeNull();
    });

    it("cannot be published while incomplete, and reports what is missing", async () => {
      const { data: problems } = await teacher.rpc("examination_publish_problems", { p_examination_id: examId });
      // Languages are asked for only once there is a programming question.
      expect(problems).toEqual(["no_questions"]);
      const { error } = await teacher.from("examinations").update({ status: "published" }).eq("id", examId);
      expect(error?.message).toMatch(/EXAM_NOT_PUBLISHABLE/);
      expect(error?.details).toBe("no_questions");
    });

    it("other teachers cannot read the readiness of someone else's exam", async () => {
      const { error } = await teacher2.rpc("examination_publish_problems", { p_examination_id: examId });
      expect(error?.code).toBe("42501");
    });

    it("requires a test case for every question", async () => {
      q1 = crypto.randomUUID();
      q2 = crypto.randomUUID();
      await teacher.from("examination_languages").insert({ examination_id: examId, language_key: "python3" });
      const { error } = await teacher.from("examination_questions").insert([
        { id: q1, examination_id: examId, position: 1, title: "A", max_score: 5 },
        { id: q2, examination_id: examId, position: 2, title: "B", max_score: 5 },
      ]);
      expect(error).toBeNull();
      await teacher.from("test_cases").insert({ question_id: q1, position: 1, expected_output: "1" });
      const { data } = await teacher.rpc("examination_publish_problems", { p_examination_id: examId });
      expect(data).toEqual(["question_without_test_cases"]);
      await teacher.from("test_cases").insert({ question_id: q2, position: 1, expected_output: "2", is_hidden: false });
      const { data: ready } = await teacher.rpc("examination_publish_problems", { p_examination_id: examId });
      expect(ready).toEqual([]);
    });

    it("reorders questions in one call and rejects incomplete lists", async () => {
      const { error } = await teacher.rpc("reorder_exam_questions", { p_examination_id: examId, p_question_ids: [q2, q1] });
      expect(error).toBeNull();
      const { data } = await teacher
        .from("examination_questions")
        .select("id")
        .eq("examination_id", examId)
        .order("position");
      expect(data?.map((r) => r.id)).toEqual([q2, q1]);

      const { error: bad } = await teacher.rpc("reorder_exam_questions", { p_examination_id: examId, p_question_ids: [q1] });
      expect(bad?.code).toBe("22023");
      const { error: other } = await teacher2.rpc("reorder_exam_questions", { p_examination_id: examId, p_question_ids: [q1, q2] });
      expect(other?.code).toBe("42501");
    });

    it("cannot publish when the end time has passed", async () => {
      await teacher.from("examinations").update({ start_at: minutesFromNow(-120), end_at: minutesFromNow(-60) }).eq("id", examId);
      const { error } = await teacher.from("examinations").update({ status: "published" }).eq("id", examId);
      expect(error?.details).toBe("end_in_past");
      await teacher.from("examinations").update({ start_at: minutesFromNow(60), end_at: minutesFromNow(120) }).eq("id", examId);
    });

    it("publishes a complete examination", async () => {
      const { error } = await teacher.from("examinations").update({ status: "published" }).eq("id", examId);
      expect(error).toBeNull();
    });

    it("rejects invalid status changes", async () => {
      const { error } = await teacher.from("examinations").update({ status: "archived" }).eq("id", examId);
      expect(error?.message).toMatch(/EXAM_INVALID_TRANSITION/);
    });

    it("cannot move an examination to another course", async () => {
      const other = crypto.randomUUID();
      await admin.from("courses").insert({ id: other, code: `Q${run}`, name: "x", academic_year: 2569, semester: 1, created_by: ids.admin });
      const { error } = await admin.from("examinations").update({ course_id: other }).eq("id", examId);
      expect(error?.message).toMatch(/EXAM_COURSE_IMMUTABLE/);
      await svc.from("courses").delete().eq("id", other);
    });

    it("duplicates an examination as a draft with its questions and test cases", async () => {
      const { data: copyId, error } = await teacher.rpc("duplicate_examination", {
        p_examination_id: examId,
        p_title: "Quiz 1 (copy)",
      });
      expect(error).toBeNull();
      examIds.push(copyId!);
      const { data: copy } = await teacher.from("examinations").select("status, title, course_id").eq("id", copyId!).single();
      expect(copy).toEqual({ status: "draft", title: "Quiz 1 (copy)", course_id: courseId });
      const { data: qs } = await teacher
        .from("examination_questions")
        .select("title, test_cases(expected_output, is_hidden)")
        .eq("examination_id", copyId!)
        .order("position");
      expect(qs?.map((q) => q.title)).toEqual(["B", "A"]);
      expect(qs?.[0].test_cases).toEqual([{ expected_output: "2", is_hidden: false }]);
      const { data: langs } = await teacher.from("examination_languages").select("language_key").eq("examination_id", copyId!);
      expect(langs).toEqual([{ language_key: "python3" }]);

      const { error: denied } = await teacher2.rpc("duplicate_examination", { p_examination_id: examId, p_title: "x" });
      expect(denied?.code).toBe("42501");
    });

    it("locks questions, test cases and languages once a student has started", async () => {
      expect((await teacher.rpc("examination_is_locked", { p_examination_id: examId })).data).toBe(false);
      await svc.from("examinations").update({ start_at: minutesFromNow(-5) }).eq("id", examId);
      const { error: se } = await svc
        .from("examination_sessions")
        .insert({ examination_id: examId, student_id: ids.student, deadline_at: minutesFromNow(60) });
      expect(se).toBeNull();
      expect((await teacher.rpc("examination_is_locked", { p_examination_id: examId })).data).toBe(true);

      const { error: e1 } = await teacher.from("examination_questions").update({ max_score: 50 }).eq("id", q1);
      expect(e1?.message).toMatch(/EXAM_CONTENT_LOCKED/);
      const { error: e2 } = await teacher.from("test_cases").insert({ question_id: q1, position: 9, expected_output: "x" });
      expect(e2?.message).toMatch(/EXAM_CONTENT_LOCKED/);
      const { error: e3 } = await teacher.from("examination_languages").delete().eq("examination_id", examId);
      expect(e3?.message).toMatch(/EXAM_CONTENT_LOCKED/);
      const { error: e4 } = await teacher.from("examinations").update({ status: "draft" }).eq("id", examId);
      expect(e4?.message).toMatch(/EXAM_HAS_SESSIONS/);
    });

    it("still allows closing and re-opening a started examination", async () => {
      expect((await teacher.from("examinations").update({ status: "closed" }).eq("id", examId)).error).toBeNull();
      expect((await teacher.from("examinations").update({ status: "published" }).eq("id", examId)).error).toBeNull();
    });

    it("students cannot call the management RPCs", async () => {
      const { error } = await student.rpc("examination_publish_problems", { p_examination_id: examId });
      expect(error?.code).toBe("42501");
      const { error: e2 } = await student.rpc("duplicate_examination", { p_examination_id: examId, p_title: "x" });
      expect(e2?.code).toBe("42501");
    });
  });
});
