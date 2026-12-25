/**
 * Permanent delete of an archived examination (delete_archived_examination).
 * Runs against a LOCAL Supabase stack, like rls.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anon, createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@del-test.local`;

describe.skipIf(!hasDb())("deleting an archived examination", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let teacher: Db, other: Db, student: Db;
  const courseId = crypto.randomUUID();
  const examId = crypto.randomUUID();
  const keepId = crypto.randomUUID();
  const questionId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const TITLE = "ทดสอบ  Exam 1";

  const must = ({ error }: { error: { message: string } | null }) => {
    if (error) throw new Error(error.message);
  };
  const del = (db: Db, title = TITLE, id = examId) =>
    db.rpc("delete_archived_examination", { p_examination_id: id, p_confirm_title: title });
  const status = (s: "published" | "closed" | "archived") =>
    teacher.from("examinations").update({ status: s }).eq("id", examId);
  const examExists = async () =>
    ((await svc.from("examinations").select("id").eq("id", examId)).data ?? []).length === 1;

  beforeAll(async () => {
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `DT${run}` });
    ids.other = await createUser(svc, { email: mail("other"), role: "teacher", staffId: `DU${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `DS${run}` });
    [teacher, other, student] = await Promise.all(["teacher", "other", "student"].map((n) => signedIn(mail(n))));

    must(await teacher.from("courses").insert({
      id: courseId, code: `D${run}`, name: "Delete", academic_year: 2569, semester: 2, created_by: ids.teacher,
    }));
    must(await teacher.from("course_enrollments").insert({
      course_id: courseId, student_id: ids.student, enrolled_by: ids.teacher,
    }));
    for (const [id, title] of [[examId, TITLE], [keepId, "Keep"]]) {
      must(await teacher.from("examinations").insert({
        id, course_id: courseId, title, start_at: minutesFromNow(-5), end_at: minutesFromNow(60), created_by: ids.teacher,
      }));
    }
    must(await teacher.from("examination_languages").insert({ examination_id: examId, language_key: "python3" }));
    must(await teacher.from("examination_questions").insert({
      id: questionId, examination_id: examId, position: 1, title: "Q", max_score: 10, description: "x",
    }));
    must(await teacher.from("test_cases").insert({ question_id: questionId, position: 1, expected_output: "1" }));
    must(await status("published"));
    must(await svc.from("examination_sessions").insert({
      id: sessionId, examination_id: examId, student_id: ids.student, deadline_at: minutesFromNow(60),
    }));
    must(await svc.from("student_answers").insert({
      session_id: sessionId, question_id: questionId, language_key: "python3", source_code: "print(1)",
    }));
    must(await svc.from("submissions").insert({
      session_id: sessionId, question_id: questionId, language_key: "python3", source_code: "print(1)", max_score: 10,
    }));
  });

  afterAll(async () => {
    for (const id of [examId, keepId]) await svc.from("examinations").delete().eq("id", id);
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  it("refuses an examination that is published or closed", async () => {
    expect((await del(teacher)).error?.message).toMatch(/EXAM_NOT_ARCHIVED/);
    must(await status("closed"));
    expect((await del(teacher)).error?.message).toMatch(/EXAM_NOT_ARCHIVED/);
    must(await status("archived"));
  });

  it("refuses students, teachers of other courses and signed-out callers", async () => {
    expect((await del(student)).error?.code).toBe("42501");
    expect((await del(other)).error?.code).toBe("42501");
    expect((await del(anon())).error).not.toBeNull();
    expect(await examExists()).toBe(true);
  });

  it("refuses a wrong or empty title", async () => {
    expect((await del(teacher, "")).error?.message).toMatch(/EXAM_TITLE_MISMATCH/);
    expect((await del(teacher, "ทดสอบ Exam 2")).error?.message).toMatch(/EXAM_TITLE_MISMATCH/);
    expect(await examExists()).toBe(true);
  });

  it("still blocks a direct table delete", async () => {
    const { data } = await teacher.from("examinations").delete().eq("id", examId).select("id");
    expect(data).toEqual([]);
    expect(await examExists()).toBe(true);
  });

  it("deletes the examination with all student work, and nothing else", async () => {
    // Repeated spaces are shown as one on the page.
    const { data, error } = await del(teacher, " ทดสอบ Exam 1 ");
    expect(error).toBeNull();
    expect(data).toBe(courseId);
    expect(await examExists()).toBe(false);
    expect((await svc.from("examination_questions").select("id").eq("id", questionId)).data).toEqual([]);
    expect((await svc.from("examination_sessions").select("id").eq("id", sessionId)).data).toEqual([]);
    expect((await svc.from("student_answers").select("id").eq("session_id", sessionId)).data).toEqual([]);
    expect((await svc.from("submissions").select("id").eq("session_id", sessionId)).data).toEqual([]);
    expect((await svc.from("examinations").select("id").eq("id", keepId)).data).toHaveLength(1);
    expect((await svc.from("course_enrollments").select("student_id").eq("course_id", courseId)).data).toHaveLength(1);
  });

  it("records who deleted it in the audit log", async () => {
    const { data } = await svc.from("audit_logs").select("actor_id, action")
      .eq("table_name", "examinations").eq("record_id", examId).eq("action", "delete");
    expect(data).toEqual([{ actor_id: ids.teacher, action: "delete" }]);
  });
});
