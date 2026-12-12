/**
 * Code-logic questions (Parsons, fill-in, predict output, find the bug):
 * the answer key stays hidden from students, answers are saved and graded by
 * the database, and scores stay hidden while the session runs.
 * Runs against a LOCAL Supabase stack.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";
import { buildLogicQuestion, type LogicAuthoring } from "@/lib/exam/logic";
import type { Json } from "@/types/database";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@logic-test.local`;

const base: LogicAuthoring = {
  type: "parsons",
  language: "Python 3",
  source: "",
  parsonsIndent: false,
  ignoreCase: false,
  ignoreWhitespace: true,
  expectedOutputs: [],
  bugLines: [],
  revealBugCount: false,
};

function build(a: Partial<LogicAuthoring>) {
  const r = buildLogicQuestion({ ...base, ...a });
  if (!r.ok) throw new Error(`${r.field}: ${r.error}`);
  return { content: r.content as NonNullable<Json>, key: r.answerKey as NonNullable<Json>, lines: (r.content.lines ?? []) as string[] };
}

describe.skipIf(!hasDb())("code-logic questions (database)", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let teacher: Db, student: Db, student2: Db, outsider: Db;
  const courseId = crypto.randomUUID();
  const examId = crypto.randomUUID();
  const q = {
    parsons: crypto.randomUUID(),
    fill: crypto.randomUUID(),
    predict: crypto.randomUUID(),
    bug: crypto.randomUUID(),
    single: crypto.randomUUID(),
    many: crypto.randomUUID(),
  };
  const parsons = build({ type: "parsons", source: "total = 0\nfor i in range(3):\n    total += i\nprint(total)" });
  const parsonsLines = parsons.lines;
  const correctOrder = ["total = 0", "for i in range(3):", "    total += i", "print(total)"].map((l) =>
    parsonsLines.indexOf(l),
  );
  let session = "";
  let session2 = "";

  beforeAll(async () => {
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `LT${run}` });
    ids.other = await createUser(svc, { email: mail("other"), role: "teacher", staffId: `LO${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `LS${run}` });
    ids.student2 = await createUser(svc, { email: mail("student2"), role: "student", studentId: `LR${run}` });
    [teacher, outsider, student, student2] = await Promise.all(
      ["teacher", "other", "student", "student2"].map((n) => signedIn(mail(n))),
    );

    const { error } = await teacher.from("courses").insert({
      id: courseId, code: `L${run}`, name: "Logic", academic_year: 2569, semester: 2, created_by: ids.teacher,
    });
    if (error) throw error;
    await teacher.from("course_enrollments").insert([
      { course_id: courseId, student_id: ids.student, enrolled_by: ids.teacher },
      { course_id: courseId, student_id: ids.student2, enrolled_by: ids.teacher },
    ]);
    const { error: e1 } = await teacher.from("examinations").insert({
      id: examId, course_id: courseId, title: "Logic", start_at: minutesFromNow(60), end_at: minutesFromNow(120), created_by: ids.teacher,
    });
    if (e1) throw e1;

    const fill = build({ type: "fill_blank", source: "for (int i = 0; {{i < n ||| i <= n - 1}}; i++)\n  if ({{a[i] % 2 == 0}}) c++;" });
    const predict = build({ type: "predict_output", source: "for i in range(3):\n    print(i * 2)", expectedOutputs: ["0\n2\n4"] });
    const bug = build({ type: "find_bug", source: "a = 1\nb = 2\nif a = b:\n    print('x')\nprint(a+c)", bugLines: [3, 5] });

    const single = build({ type: "multiple_choice", options: ["O(1)", "O(n)", "O(n^2)"], correctOptions: [1], shuffleOptions: true });
    const many = build({ type: "multiple_choice", options: ["int", "float", "loop", "str"], correctOptions: [0, 1, 3], multipleAnswers: true });

    const { error: e2 } = await teacher.from("examination_questions").insert([
      { id: q.parsons, examination_id: examId, position: 1, title: "Order", max_score: 10, question_type: "parsons", content: parsons.content, scoring_mode: "partial" },
      { id: q.fill, examination_id: examId, position: 2, title: "Fill", max_score: 10, question_type: "fill_blank", content: fill.content, scoring_mode: "partial" },
      { id: q.predict, examination_id: examId, position: 3, title: "Predict", max_score: 6, question_type: "predict_output", content: predict.content, scoring_mode: "all_or_nothing" },
      { id: q.bug, examination_id: examId, position: 4, title: "Bug", max_score: 10, question_type: "find_bug", content: bug.content, scoring_mode: "partial" },
      { id: q.single, examination_id: examId, position: 5, title: "Single", max_score: 2, question_type: "multiple_choice", content: single.content, scoring_mode: "partial" },
      { id: q.many, examination_id: examId, position: 6, title: "Many", max_score: 3, question_type: "multiple_choice", content: many.content, scoring_mode: "partial" },
    ]);
    if (e2) throw e2;

    // Not publishable without answer keys (and no languages are needed).
    const before = await teacher.rpc("examination_publish_problems", { p_examination_id: examId });
    expect(before.data).toContain("question_without_answer_key");
    expect(before.data).not.toContain("no_languages");
    expect(before.data).not.toContain("question_without_test_cases");

    const { error: e3 } = await teacher.from("question_answer_keys").insert([
      { question_id: q.parsons, answer_key: parsons.key },
      { question_id: q.fill, answer_key: fill.key },
      { question_id: q.predict, answer_key: predict.key },
      { question_id: q.bug, answer_key: bug.key },
      { question_id: q.single, answer_key: single.key },
      { question_id: q.many, answer_key: many.key },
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

  describe("answer keys", () => {
    it("students can read the question content but never the answer key", async () => {
      const { data: qs } = await student.from("examination_questions").select("id, question_type, content").eq("examination_id", examId);
      expect(qs).toHaveLength(6);
      const { data: keys } = await student.from("question_answer_keys").select("*");
      expect(keys).toEqual([]);
      const text = JSON.stringify(qs);
      expect(text).not.toContain("a[i] % 2 == 0");
    });

    it("only teachers of the course can read keys", async () => {
      const own = await teacher.from("question_answer_keys").select("question_id").in("question_id", Object.values(q));
      const other = await outsider.from("question_answer_keys").select("question_id").in("question_id", Object.values(q));
      expect(own.data).toHaveLength(6);
      expect(other.data).toEqual([]);
    });

    it("students cannot write answer keys", async () => {
      const { error } = await student.from("question_answer_keys").update({ answer_key: {} }).eq("question_id", q.fill);
      const { data } = await svc.from("question_answer_keys").select("answer_key").eq("question_id", q.fill).single();
      expect(JSON.stringify(data?.answer_key)).toContain("a[i] % 2 == 0");
      expect(error === null || error.code === "42501").toBe(true);
    });

    it("keys are locked once a student has started", async () => {
      const { error } = await teacher.from("question_answer_keys").update({ answer_key: {} }).eq("question_id", q.fill);
      expect(error?.message).toMatch(/EXAM_CONTENT_LOCKED/);
    });
  });

  describe("saving and grading", () => {
    it("teachers and other students cannot save into a session", async () => {
      const a = await save(teacher, session, q.fill, { blanks: ["i<n", "x"] });
      const b = await save(student2, session, q.fill, { blanks: ["i<n", "x"] });
      expect(a.error?.message).toMatch(/SAVE_FORBIDDEN/);
      expect(b.error?.message).toMatch(/SAVE_CLOSED/);
    });

    it("code answers and Judge0 submissions are refused for logic questions", async () => {
      const { error } = await student.rpc("submit_answer", {
        p_session_id: session, p_question_id: q.fill, p_language_key: "python3", p_source_code: "x",
      });
      expect(error?.message).toMatch(/SUBMIT_CLOSED/);
    });

    it("parsons: untouched order scores 0, correct order full marks", async () => {
      const untouched = await save(student, session, q.parsons, { order: [0, 1, 2, 3], indent: [0, 0, 0, 0] });
      expect(untouched.error).toBeNull();
      expect(Number((await finalOf(session, q.parsons)).auto_score)).toBe(0);

      const r = await save(student, session, q.parsons, { order: correctOrder, indent: [0, 0, 0, 0] });
      expect(r.error).toBeNull();
      expect(r.data![0].revision).toBe(2);
      const sub = await finalOf(session, q.parsons);
      expect(Number(sub.auto_score)).toBe(10);
      expect(sub.status).toBe("graded");
      // Updated in place: still one submission.
      const { count } = await svc.from("submissions").select("id", { count: "exact", head: true }).eq("session_id", session).eq("question_id", q.parsons);
      expect(count).toBe(1);
    });

    it("parsons: an answer that does not use every line scores 0", async () => {
      await save(student2, session2, q.parsons, { order: [0, 0, 1, 2], indent: [] });
      expect(Number((await finalOf(session2, q.parsons)).auto_score)).toBe(0);
    });

    it("fill_blank: alternatives and whitespace, partial credit", async () => {
      await save(student, session, q.fill, { blanks: ["i<=n-1", "a[i]%2==1"] });
      const sub = await finalOf(session, q.fill);
      expect(Number(sub.auto_score)).toBe(5);
      expect(sub.passed_count).toBe(1);
      expect(sub.total_count).toBe(2);
      expect(sub.logic_feedback).toEqual({ items: [true, false] });
    });

    it("predict_output: CRLF and trailing spaces do not matter; all or nothing", async () => {
      await save(student, session, q.predict, { output: "0\r\n2  \r\n4\r\n" });
      expect(Number((await finalOf(session, q.predict)).auto_score)).toBe(6);
      await save(student2, session2, q.predict, { output: "0\n2\n5" });
      expect(Number((await finalOf(session2, q.predict)).auto_score)).toBe(0);
    });

    it("find_bug: wrong selections cancel correct ones", async () => {
      await save(student, session, q.bug, { lines: [3, 5] });
      expect(Number((await finalOf(session, q.bug)).auto_score)).toBe(10);
      await save(student2, session2, q.bug, { lines: [3, 4] });
      expect(Number((await finalOf(session2, q.bug)).auto_score)).toBe(0);
      await save(student2, session2, q.bug, { lines: [3] });
      expect(Number((await finalOf(session2, q.bug)).auto_score)).toBe(5);
    });

    it("multiple choice, one answer: only the correct option scores", async () => {
      await save(student, session, q.single, { selected: ["b"] });
      expect(Number((await finalOf(session, q.single)).auto_score)).toBe(2);
      await save(student2, session2, q.single, { selected: ["a", "b"] });
      expect(Number((await finalOf(session2, q.single)).auto_score)).toBe(0);
    });

    it("multiple choice, several answers: wrong picks cancel right ones", async () => {
      await save(student, session, q.many, { selected: ["a", "b", "d"] });
      expect(Number((await finalOf(session, q.many)).auto_score)).toBe(3);
      await save(student2, session2, q.many, { selected: ["a", "b"] });
      expect(Number((await finalOf(session2, q.many)).auto_score)).toBe(2);
      await save(student2, session2, q.many, { selected: ["a", "b", "c", "d"] });
      expect(Number((await finalOf(session2, q.many)).auto_score)).toBe(2);
      await save(student2, session2, q.many, { selected: ["c"] });
      expect(Number((await finalOf(session2, q.many)).auto_score)).toBe(0);
    });

    it("rejects answers that are not objects", async () => {
      const { error } = await student.rpc("save_logic_answer", {
        p_session_id: session, p_question_id: q.fill, p_answer: [1, 2] as unknown as Json,
      });
      expect(error?.message).toMatch(/SAVE_INVALID/);
    });

    it("students cannot write the answer column directly", async () => {
      const { error } = await student
        .from("student_answers")
        .update({ answer: { blanks: ["x"] } })
        .eq("session_id", session)
        .eq("question_id", q.fill);
      expect(error).not.toBeNull();
    });
  });

  describe("what students see", () => {
    it("logic scores are hidden while the session runs, even with scores released", async () => {
      const { data } = await student.rpc("examination_submission_summary", { p_session_id: session });
      const fill = data!.find((r) => r.question_id === q.fill)!;
      expect(fill.scores_visible).toBe(false);
      expect(fill.score).toBeNull();
      expect(fill.passed_count).toBeNull();
    });

    it("teachers always see the scores", async () => {
      const { data } = await teacher.rpc("examination_submission_summary", { p_session_id: session });
      const fill = data!.find((r) => r.question_id === q.fill)!;
      expect(fill.scores_visible).toBe(true);
      expect(Number(fill.score)).toBe(5);
    });

    it("scores appear once the session is over", async () => {
      await svc.from("examination_sessions").update({ status: "submitted", submitted_at: new Date().toISOString() }).eq("id", session);
      const { data } = await student.rpc("examination_submission_summary", { p_session_id: session });
      const fill = data!.find((r) => r.question_id === q.fill)!;
      expect(fill.scores_visible).toBe(true);
      expect(Number(fill.score)).toBe(5);
      // ...and nothing can be saved any more.
      const late = await save(student, session, q.fill, { blanks: ["i<n", "a[i]%2==0"] });
      expect(late.error?.message).toMatch(/SAVE_CLOSED/);
    });
  });

  describe("teachers", () => {
    it("preview_logic_answer grades with the key for course teachers only", async () => {
      const own = await teacher.rpc("preview_logic_answer", { p_question_id: q.fill, p_answer: { blanks: ["i < n", "a[i] % 2 == 0"] } });
      expect(own.error).toBeNull();
      expect((own.data as Record<string, unknown>).score).toBe(10);
      const other = await outsider.rpc("preview_logic_answer", { p_question_id: q.fill, p_answer: { blanks: [] } });
      expect(other.error).not.toBeNull();
      const stud = await student.rpc("preview_logic_answer", { p_question_id: q.fill, p_answer: { blanks: [] } });
      expect(stud.error).not.toBeNull();
    });

    it("regrade_logic_submission is service-role only and recomputes the score", async () => {
      const sub = await finalOf(session, q.fill);
      const denied = await teacher.rpc("regrade_logic_submission", { p_submission_id: sub.id });
      expect(denied.error).not.toBeNull();
      const { data, error } = await svc.rpc("regrade_logic_submission", { p_submission_id: sub.id });
      expect(error).toBeNull();
      expect(Number(data!.auto_score)).toBe(5);
    });

    it("duplicating an examination copies types, content and answer keys", async () => {
      const { data: newId, error } = await teacher.rpc("duplicate_examination", { p_examination_id: examId, p_title: "Copy" });
      expect(error).toBeNull();
      const { data: qs } = await teacher
        .from("examination_questions")
        .select("question_type, question_answer_keys (answer_key)")
        .eq("examination_id", newId!)
        .order("position");
      expect(qs!.map((x) => x.question_type)).toEqual([
        "parsons", "fill_blank", "predict_output", "find_bug", "multiple_choice", "multiple_choice",
      ]);
      expect(qs!.every((x) => x.question_answer_keys !== null)).toBe(true);
      await svc.from("examinations").delete().eq("id", newId!);
    });
  });
});
