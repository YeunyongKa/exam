/**
 * Question types for any subject: true/false, short answer (several accepted
 * answers, number tolerance, answer-key correction), essays graded by the
 * teacher (scores flow into final_score), and question pictures in Storage
 * (who may upload and who may see them). Runs against a LOCAL Supabase stack.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";
import { buildLogicQuestion, type LogicAuthoring } from "@/lib/exam/logic";
import { QUESTION_IMAGE_BUCKET } from "@/lib/exam/images";
import type { Json } from "@/types/database";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@general-test.local`;

const base: LogicAuthoring = {
  type: "true_false",
  language: "",
  source: "",
  parsonsIndent: false,
  ignoreCase: true,
  ignoreWhitespace: false,
  expectedOutputs: [],
  bugLines: [],
  revealBugCount: false,
};

function build(a: Partial<LogicAuthoring>) {
  const r = buildLogicQuestion({ ...base, ...a });
  if (!r.ok) throw new Error(`${r.field}: ${r.error}`);
  return { content: r.content as NonNullable<Json>, key: r.answerKey as NonNullable<Json> };
}

// 1×1 transparent PNG.
const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="),
  (c) => c.charCodeAt(0),
);

describe.skipIf(!hasDb())("general question types (database)", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let teacher: Db, outsider: Db, student: Db, student2: Db, absent: Db;
  const courseId = crypto.randomUUID();
  const examId = crypto.randomUUID();
  const q = {
    tf: crypto.randomUUID(),
    short: crypto.randomUUID(),
    num: crypto.randomUUID(),
    essay: crypto.randomUUID(),
  };
  const image = `${examId}/${crypto.randomUUID()}.png`;
  const unused = `${examId}/${crypto.randomUUID()}.png`;
  let session = "";
  let session2 = "";

  beforeAll(async () => {
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `GT${run}` });
    ids.other = await createUser(svc, { email: mail("other"), role: "teacher", staffId: `GO${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `GS${run}` });
    ids.student2 = await createUser(svc, { email: mail("student2"), role: "student", studentId: `GR${run}` });
    ids.absent = await createUser(svc, { email: mail("absent"), role: "student", studentId: `GA${run}` });
    [teacher, outsider, student, student2, absent] = await Promise.all(
      ["teacher", "other", "student", "student2", "absent"].map((n) => signedIn(mail(n))),
    );

    const { error } = await teacher.from("courses").insert({
      id: courseId, code: `G${run}`, name: "Biology", academic_year: 2569, semester: 2, created_by: ids.teacher,
    });
    if (error) throw error;
    await teacher.from("course_enrollments").insert(
      ["student", "student2", "absent"].map((n) => ({ course_id: courseId, student_id: ids[n], enrolled_by: ids.teacher })),
    );
    const { error: e1 } = await teacher.from("examinations").insert({
      id: examId, course_id: courseId, title: "Biology midterm", start_at: minutesFromNow(60), end_at: minutesFromNow(120), created_by: ids.teacher,
    });
    if (e1) throw e1;

    // Picture used by the true/false question; another one used nowhere.
    for (const name of [image, unused]) {
      const up = await teacher.storage.from(QUESTION_IMAGE_BUCKET).upload(name, PNG, { contentType: "image/png" });
      if (up.error) throw up.error;
    }

    const tf = build({ type: "true_false", trueFalseAnswer: false });
    const short = build({ type: "short_answer", shortAnswers: ["Mitochondria", "ไมโทคอนเดรีย"] });
    const num = build({ type: "short_answer", shortAnswers: ["9.81"], tolerance: 0.05 });
    const essay = build({ type: "essay", essayMaxLength: 2000, essayGuide: "Mentions ATP" });

    const { error: e2 } = await teacher.from("examination_questions").insert([
      { id: q.tf, examination_id: examId, position: 1, title: "Cells", description: `Look:\n\n![cell](/api/exam-image/${image})\n\nPlants have no cells.`, max_score: 1, question_type: "true_false", content: tf.content },
      { id: q.short, examination_id: examId, position: 2, title: "Organelle", description: "", max_score: 2, question_type: "short_answer", content: short.content },
      { id: q.num, examination_id: examId, position: 3, title: "g", description: "", max_score: 2, question_type: "short_answer", content: num.content },
      { id: q.essay, examination_id: examId, position: 4, title: "Explain", description: "", max_score: 10, question_type: "essay", content: essay.content },
    ]);
    if (e2) throw e2;

    // No programming question: no language needed, only the answer keys.
    const before = await teacher.rpc("examination_publish_problems", { p_examination_id: examId });
    expect(before.data).toEqual(["question_without_answer_key"]);

    const { error: e3 } = await teacher.from("question_answer_keys").insert([
      { question_id: q.tf, answer_key: tf.key },
      { question_id: q.short, answer_key: short.key },
      { question_id: q.num, answer_key: num.key },
      { question_id: q.essay, answer_key: essay.key },
    ]);
    if (e3) throw e3;

    await teacher.from("examinations").update({ start_at: minutesFromNow(-5), end_at: minutesFromNow(120) }).eq("id", examId);
    const { error: e4 } = await teacher.from("examinations").update({ status: "published", show_scores_to_students: true }).eq("id", examId);
    if (e4) throw e4;

    const s1 = await student.rpc("start_examination_session", { p_examination_id: examId });
    const s2 = await student2.rpc("start_examination_session", { p_examination_id: examId });
    if (s1.error || s2.error) throw s1.error ?? s2.error;
    session = s1.data![0].session_id;
    session2 = s2.data![0].session_id;
  });

  afterAll(async () => {
    await svc.storage.from(QUESTION_IMAGE_BUCKET).remove([image, unused]);
    await svc.from("examinations").delete().eq("id", examId);
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  const save = (db: Db, sessionId: string, questionId: string, answer: Record<string, unknown>) =>
    db.rpc("save_logic_answer", { p_session_id: sessionId, p_question_id: questionId, p_answer: answer as Json });

  const finalOf = async (sessionId: string, questionId: string) => {
    const { data } = await svc
      .from("submissions")
      .select("*")
      .eq("session_id", sessionId)
      .eq("question_id", questionId)
      .eq("is_final", true)
      .single();
    return data!;
  };

  describe("true / false", () => {
    it("grades the answer", async () => {
      expect((await save(student, session, q.tf, { value: false })).error).toBeNull();
      expect(Number((await finalOf(session, q.tf)).auto_score)).toBe(1);
      expect((await save(student2, session2, q.tf, { value: true })).error).toBeNull();
      expect(Number((await finalOf(session2, q.tf)).auto_score)).toBe(0);
    });

    it("no choice scores 0", async () => {
      await save(student2, session2, q.tf, { value: null });
      expect(Number((await finalOf(session2, q.tf)).auto_score)).toBe(0);
    });
  });

  describe("short answer", () => {
    it("accepts any accepted answer, ignoring case and extra spaces", async () => {
      await save(student, session, q.short, { text: "  mitochondria " });
      expect(Number((await finalOf(session, q.short)).auto_score)).toBe(2);
      await save(student2, session2, q.short, { text: "ไมโทคอนเดรีย" });
      expect(Number((await finalOf(session2, q.short)).auto_score)).toBe(2);
      await save(student2, session2, q.short, { text: "nucleus" });
      expect(Number((await finalOf(session2, q.short)).auto_score)).toBe(0);
    });

    it("accepts numbers within the tolerance", async () => {
      await save(student, session, q.num, { text: "9.8" });
      expect(Number((await finalOf(session, q.num)).auto_score)).toBe(2);
      await save(student2, session2, q.num, { text: "9.7" });
      expect(Number((await finalOf(session2, q.num)).auto_score)).toBe(0);
    });

    it("a corrected key regrades every stored answer", async () => {
      const { data, error } = await teacher.rpc("correct_answer_key", {
        p_question_id: q.short,
        p_answer_key: { answers: ["Mitochondria", "ไมโทคอนเดรีย", "nucleus"], ignore_case: true, ignore_whitespace: false, tolerance: null },
        p_reason: "nucleus also accepted",
      });
      expect(error).toBeNull();
      expect((data as { changed: number }).changed).toBe(1);
      expect(Number((await finalOf(session2, q.short)).auto_score)).toBe(2);
    });

    it("an invalid corrected key is refused", async () => {
      const { error } = await teacher.rpc("correct_answer_key", {
        p_question_id: q.short,
        p_answer_key: { answers: [] },
      });
      expect(error?.message).toMatch(/CORRECT_KEY_INVALID/);
    });
  });

  describe("essay", () => {
    it("has no automatic score and waits for the teacher", async () => {
      expect((await save(student, session, q.essay, { text: "Mitochondria make ATP." })).error).toBeNull();
      const sub = await finalOf(session, q.essay);
      expect(sub.auto_score).toBeNull();
      expect(sub.final_score).toBeNull();
      expect(sub.status).toBe("graded");
      expect(sub.review_status).toBe("required");
    });

    it("refuses answers that are too long", async () => {
      const { error } = await save(student, session, q.essay, { text: "x".repeat(20_001) });
      expect(error?.message).toMatch(/SAVE_INVALID/);
    });

    it("students and other teachers cannot give scores", async () => {
      const sub = await finalOf(session, q.essay);
      const a = await student.rpc("grade_submission_manually", { p_submission_id: sub.id, p_score: 10 });
      const b = await outsider.rpc("grade_submission_manually", { p_submission_id: sub.id, p_score: 10 });
      expect(a.error?.message).toMatch(/GRADE_FORBIDDEN/);
      expect(b.error?.message).toMatch(/GRADE_FORBIDDEN/);
      expect((await finalOf(session, q.essay)).manual_score).toBeNull();
    });

    it("the score must fit the question", async () => {
      const sub = await finalOf(session, q.essay);
      const over = await teacher.rpc("grade_submission_manually", { p_submission_id: sub.id, p_score: 10.5 });
      const decimals = await teacher.rpc("grade_submission_manually", { p_submission_id: sub.id, p_score: 1.234 });
      expect(over.error?.message).toMatch(/GRADE_SCORE_RANGE/);
      expect(decimals.error?.message).toMatch(/GRADE_SCORE_RANGE/);
    });

    it("the teacher's score becomes the final score, with who and when", async () => {
      const sub = await finalOf(session, q.essay);
      const { data, error } = await teacher.rpc("grade_submission_manually", {
        p_submission_id: sub.id, p_score: 7.5, p_note: "good, no example",
      });
      expect(error).toBeNull();
      expect(Number(data!.final_score)).toBe(7.5);
      const after = await finalOf(session, q.essay);
      expect(after.review_status).toBe("reviewed");
      expect(after.reviewed_by).toBe(ids.teacher);
      expect(after.review_note).toBe("good, no example");
      const { data: audit } = await svc.from("audit_logs").select("id").eq("record_id", sub.id).eq("table_name", "submissions");
      expect((audit ?? []).length).toBeGreaterThan(0);
    });

    it("students do not see the score while the exam runs", async () => {
      const { data } = await student.rpc("examination_submission_summary", { p_session_id: session });
      const row = (data ?? []).find((r) => r.question_id === q.essay);
      expect(row?.score).toBeNull();
    });

    it("a changed answer is marked for another look, the score stays", async () => {
      await save(student, session, q.essay, { text: "Mitochondria make ATP from glucose." });
      const sub = await finalOf(session, q.essay);
      expect(sub.review_status).toBe("required");
      expect(Number(sub.manual_score)).toBe(7.5);
    });

    it("clearing the score makes the essay wait again", async () => {
      const sub = await finalOf(session, q.essay);
      await teacher.rpc("grade_submission_manually", { p_submission_id: sub.id, p_score: null as unknown as number });
      const after = await finalOf(session, q.essay);
      expect(after.manual_score).toBeNull();
      expect(after.final_score).toBeNull();
      expect(after.review_status).toBe("required");
      // Who cleared it is kept (private.stamp_submission_review).
      expect(after.reviewed_by).toBe(ids.teacher);
    });

    it("the teacher can also override an automatic score", async () => {
      const sub = await finalOf(session2, q.tf);
      await teacher.rpc("grade_submission_manually", { p_submission_id: sub.id, p_score: 0.5 });
      expect(Number((await finalOf(session2, q.tf)).final_score)).toBe(0.5);
    });

    it("full credit gives every student full marks, essays too", async () => {
      const { error } = await teacher.rpc("set_question_full_credit", { p_question_id: q.essay, p_full_credit: true });
      expect(error).toBeNull();
      expect(Number((await finalOf(session, q.essay)).final_score)).toBe(10);
      expect(Number((await finalOf(session2, q.essay)).final_score)).toBe(10);
      await teacher.rpc("set_question_full_credit", { p_question_id: q.essay, p_full_credit: false });
      expect((await finalOf(session, q.essay)).final_score).toBeNull();
    });
  });

  describe("question pictures", () => {
    const read = (db: Db, name: string) => db.storage.from(QUESTION_IMAGE_BUCKET).download(name);

    it("teachers of the exam can see them", async () => {
      expect((await read(teacher, image)).error).toBeNull();
      expect((await read(teacher, unused)).error).toBeNull();
    });

    it("a student who started the exam sees the pictures its questions use, and no others", async () => {
      const ok = await read(student, image);
      expect(ok.error).toBeNull();
      expect(ok.data?.size).toBe(PNG.length);
      expect((await read(student, unused)).error).not.toBeNull();
    });

    it("students who have not started, and other teachers, cannot see them", async () => {
      expect((await read(absent, image)).error).not.toBeNull();
      expect((await read(outsider, image)).error).not.toBeNull();
    });

    it("only teachers of the exam can upload, with our file names", async () => {
      const name = () => `${examId}/${crypto.randomUUID()}.png`;
      const s = await student.storage.from(QUESTION_IMAGE_BUCKET).upload(name(), PNG, { contentType: "image/png" });
      const o = await outsider.storage.from(QUESTION_IMAGE_BUCKET).upload(name(), PNG, { contentType: "image/png" });
      const bad = await teacher.storage.from(QUESTION_IMAGE_BUCKET).upload(`${examId}/x.png`, PNG, { contentType: "image/png" });
      const svg = await teacher.storage
        .from(QUESTION_IMAGE_BUCKET)
        .upload(`${examId}/${crypto.randomUUID()}.png`, new TextEncoder().encode("<svg/>"), { contentType: "image/svg+xml" });
      expect(s.error).not.toBeNull();
      expect(o.error).not.toBeNull();
      expect(bad.error).not.toBeNull();
      expect(svg.error).not.toBeNull();
    });

    it("nobody can delete or replace a picture", async () => {
      const del = await teacher.storage.from(QUESTION_IMAGE_BUCKET).remove([image]);
      expect(del.data ?? []).toEqual([]);
      const up = await teacher.storage.from(QUESTION_IMAGE_BUCKET).upload(image, PNG, { contentType: "image/png", upsert: true });
      expect(up.error).not.toBeNull();
      expect((await read(student, image)).error).toBeNull();
    });
  });
});
