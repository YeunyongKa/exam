/**
 * Correcting answer keys after students have started: the key (or a test
 * case, or full credit) changes through the correction functions only, every
 * stored answer is graded again, and each change is kept in the history.
 * Runs against a LOCAL Supabase stack.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";
import { buildLogicQuestion, type LogicAuthoring } from "@/lib/exam/logic";
import type { Json } from "@/types/database";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@akc-test.local`;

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
  return { content: r.content as NonNullable<Json>, key: r.answerKey as NonNullable<Json> };
}

describe.skipIf(!hasDb())("answer key corrections (database)", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let teacher: Db, other: Db, student: Db, student2: Db, student3: Db;
  const courseId = crypto.randomUUID();
  const examId = crypto.randomUUID();
  const q = { choice: crypto.randomUUID(), fill: crypto.randomUUID(), bug: crypto.randomUUID(), code: crypto.randomUUID() };
  const tc = { a: crypto.randomUUID(), b: crypto.randomUUID() };
  let s1 = "";
  let s2 = "";
  let codeSub = "";

  beforeAll(async () => {
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `KT${run}`, name: "Teacher Key" });
    ids.other = await createUser(svc, { email: mail("other"), role: "teacher", staffId: `KO${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `KS${run}` });
    ids.student2 = await createUser(svc, { email: mail("student2"), role: "student", studentId: `KR${run}` });
    ids.student3 = await createUser(svc, { email: mail("student3"), role: "student", studentId: `KQ${run}` });
    [teacher, other, student, student2, student3] = await Promise.all(
      ["teacher", "other", "student", "student2", "student3"].map((n) => signedIn(mail(n))),
    );

    const { error } = await teacher.from("courses").insert({
      id: courseId, code: `K${run}`, name: "Keys", academic_year: 2569, semester: 2, created_by: ids.teacher,
    });
    if (error) throw error;
    await teacher.from("course_enrollments").insert(
      ["student", "student2", "student3"].map((n) => ({ course_id: courseId, student_id: ids[n], enrolled_by: ids.teacher })),
    );
    const { error: e1 } = await teacher.from("examinations").insert({
      id: examId, course_id: courseId, title: "Keys", start_at: minutesFromNow(60), end_at: minutesFromNow(120), created_by: ids.teacher,
    });
    if (e1) throw e1;
    await teacher.from("examination_languages").insert({ examination_id: examId, language_key: "python3" });

    const choice = build({ type: "multiple_choice", options: ["O(1)", "O(n)", "O(log n)"], correctOptions: [1] });
    const fill = build({ type: "fill_blank", source: "for i in {{range(n)}}:\n    s += i" });
    const bug = build({ type: "find_bug", source: "a = 1\nb = 2\nprint(a + c)", bugLines: [3], revealBugCount: true });
    const { error: e2 } = await teacher.from("examination_questions").insert([
      { id: q.choice, examination_id: examId, position: 1, title: "Choice", max_score: 2, question_type: "multiple_choice", content: choice.content, scoring_mode: "partial" },
      { id: q.fill, examination_id: examId, position: 2, title: "Fill", max_score: 4, question_type: "fill_blank", content: fill.content, scoring_mode: "partial" },
      { id: q.bug, examination_id: examId, position: 3, title: "Bug", max_score: 5, question_type: "find_bug", content: bug.content, scoring_mode: "partial" },
      { id: q.code, examination_id: examId, position: 4, title: "Code", max_score: 10, question_type: "code", scoring_mode: "partial", content: {} },
    ]);
    if (e2) throw e2;
    const { error: e3 } = await teacher.from("question_answer_keys").insert([
      { question_id: q.choice, answer_key: choice.key },
      { question_id: q.fill, answer_key: fill.key },
      { question_id: q.bug, answer_key: bug.key },
    ]);
    if (e3) throw e3;
    const { error: e4 } = await teacher.from("test_cases").insert([
      { id: tc.a, question_id: q.code, position: 1, input: "1", expected_output: "2\n", weight: 1, is_hidden: false },
      { id: tc.b, question_id: q.code, position: 2, input: "2", expected_output: "5\n", weight: 1, is_hidden: true },
    ]);
    if (e4) throw e4;

    await teacher.from("examinations").update({ start_at: minutesFromNow(-5), end_at: minutesFromNow(120) }).eq("id", examId);
    const { error: e5 } = await teacher.from("examinations").update({ status: "published" }).eq("id", examId);
    if (e5) throw e5;

    const a = await student.rpc("start_examination_session", { p_examination_id: examId });
    const b = await student2.rpc("start_examination_session", { p_examination_id: examId });
    if (a.error || b.error) throw a.error ?? b.error;
    s1 = a.data![0].session_id;
    s2 = b.data![0].session_id;

    // student: picks O(log n), types range(0, n); student2: picks O(n), finds no bug line.
    for (const [db, sid, qid, answer] of [
      [student, s1, q.choice, { selected: ["c"] }],
      [student, s1, q.fill, { blanks: ["range(0, n)"] }],
      [student, s1, q.bug, { lines: [2] }],
      [student2, s2, q.choice, { selected: ["b"] }],
    ] as const) {
      const { error: se } = await db.rpc("save_logic_answer", { p_session_id: sid, p_question_id: qid, p_answer: answer as unknown as Json });
      if (se) throw se;
    }

    // student's program for the code question: prints 2 and 4 (second case "wrong").
    const sub = await student.rpc("submit_answer", {
      p_session_id: s1, p_question_id: q.code, p_language_key: "python3", p_source_code: "print(int(input())*2)",
    });
    if (sub.error) throw sub.error;
    codeSub = sub.data![0].submission_id;
    const res = (id: string, verdict: string, stdout: string) => ({
      test_case_id: id, verdict, stdout, stderr: "", compile_output: "", time_ms: 10, memory_kb: 1000, judge0_token: "t", judge0_status_id: 3,
    });
    const { error: ge } = await svc.rpc("record_submission_grading", {
      p_submission_id: codeSub,
      p_results: [res(tc.a, "accepted", "2\n"), res(tc.b, "wrong_answer", "4\n")] as Json,
    });
    if (ge) throw ge;
  });

  afterAll(async () => {
    await svc.from("examinations").delete().eq("id", examId);
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  const finalOf = async (sessionId: string, questionId: string) => {
    const { data } = await svc
      .from("submissions")
      .select("*")
      .eq("session_id", sessionId)
      .eq("question_id", questionId)
      .eq("is_final", true)
      .maybeSingle();
    return data;
  };

  it("keeps the key locked for normal edits once students started", async () => {
    const { error } = await teacher.from("question_answer_keys").update({ answer_key: { correct: ["c"] } }).eq("question_id", q.choice);
    expect(error?.message).toContain("EXAM_CONTENT_LOCKED");
  });

  it("refuses students, other teachers, keys that do not fit, and no-op changes", async () => {
    const args = { p_question_id: q.choice, p_answer_key: { correct: ["b", "c"] } as Json, p_reason: "x" };
    expect((await student.rpc("correct_answer_key", args)).error?.message).toContain("CORRECT_FORBIDDEN");
    expect((await other.rpc("correct_answer_key", args)).error?.message).toContain("CORRECT_FORBIDDEN");
    const bad = await teacher.rpc("correct_answer_key", { ...args, p_answer_key: { correct: ["z"] } });
    expect(bad.error?.message).toContain("CORRECT_KEY_INVALID");
    const same = await teacher.rpc("correct_answer_key", { ...args, p_answer_key: { correct: ["b"] } });
    expect(same.error?.message).toContain("CORRECT_NO_CHANGE");
    const wrongType = await teacher.rpc("correct_answer_key", { ...args, p_question_id: q.code });
    expect(wrongType.error?.message).toContain("CORRECT_WRONG_TYPE");
  });

  it("multiple choice: a second correct option regrades everyone", async () => {
    expect(Number((await finalOf(s1, q.choice))!.auto_score)).toBe(0);
    expect(Number((await finalOf(s2, q.choice))!.auto_score)).toBe(2);
    const { data, error } = await teacher.rpc("correct_answer_key", {
      p_question_id: q.choice, p_answer_key: { correct: ["b", "c"] } as Json, p_reason: "O(log n) also right",
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ regraded: 2, changed: 1, total_before: 2, total_after: 4 });
    expect(Number((await finalOf(s1, q.choice))!.auto_score)).toBe(2);
    expect(Number((await finalOf(s2, q.choice))!.auto_score)).toBe(2);
    // Two options picked at once is still wrong for a one-answer question.
    const both = await student.rpc("save_logic_answer", { p_session_id: s1, p_question_id: q.choice, p_answer: { selected: ["b", "c"] } as Json });
    expect(both.error).toBeNull();
    expect(Number((await finalOf(s1, q.choice))!.auto_score)).toBe(0);
    await student.rpc("save_logic_answer", { p_session_id: s1, p_question_id: q.choice, p_answer: { selected: ["c"] } as Json });
    expect(Number((await finalOf(s1, q.choice))!.auto_score)).toBe(2);
  });

  it("fill in: another accepted answer", async () => {
    expect(Number((await finalOf(s1, q.fill))!.auto_score)).toBe(0);
    const { data: key } = await teacher.from("question_answer_keys").select("answer_key").eq("question_id", q.fill).single();
    const next = { ...(key!.answer_key as Record<string, Json>), blanks: [["range(n)", "range(0, n)"]] };
    const { data, error } = await teacher.rpc("correct_answer_key", { p_question_id: q.fill, p_answer_key: next as Json });
    expect(error).toBeNull();
    expect(data).toMatchObject({ regraded: 1, changed: 1 });
    expect(Number((await finalOf(s1, q.fill))!.auto_score)).toBe(4);
    // Wrong number of blanks for the code students saw.
    const bad = await teacher.rpc("correct_answer_key", { p_question_id: q.fill, p_answer_key: { blanks: [["a"], ["b"]] } as Json });
    expect(bad.error?.message).toContain("CORRECT_KEY_INVALID");
  });

  it("find the bug: other lines, and the revealed bug count follows", async () => {
    const { error } = await teacher.rpc("correct_answer_key", { p_question_id: q.bug, p_answer_key: { lines: [2, 3] } as Json });
    expect(error).toBeNull();
    expect(Number((await finalOf(s1, q.bug))!.auto_score)).toBe(2.5);
    const { data: question } = await teacher.from("examination_questions").select("content").eq("id", q.bug).single();
    expect((question!.content as { bug_count: number }).bug_count).toBe(2);
  });

  it("full credit: everyone who started gets full marks, answered or not, and it can be undone", async () => {
    expect(await finalOf(s2, q.bug)).toBeNull();
    const on = await teacher.rpc("set_question_full_credit", { p_question_id: q.bug, p_full_credit: true, p_reason: "unclear" });
    expect(on.error).toBeNull();
    expect(on.data).toMatchObject({ total_after: 10 });
    expect(Number((await finalOf(s1, q.bug))!.final_score)).toBe(5);
    const placeholder = await finalOf(s2, q.bug);
    expect(placeholder).toMatchObject({ is_full_credit_placeholder: true, status: "graded" });
    expect(Number(placeholder!.final_score)).toBe(5);

    // A student who starts later gets it too.
    const c = await student3.rpc("start_examination_session", { p_examination_id: examId });
    expect(c.error).toBeNull();
    const s3 = c.data![0].session_id;
    expect(Number((await finalOf(s3, q.bug))!.final_score)).toBe(5);
    // ...and answering turns the placeholder into a real answer (still full marks).
    await student3.rpc("save_logic_answer", { p_session_id: s3, p_question_id: q.bug, p_answer: { lines: [1] } as Json });
    const answered = await finalOf(s3, q.bug);
    expect(answered).toMatchObject({ is_full_credit_placeholder: false });
    expect(Number(answered!.final_score)).toBe(5);

    const again = await teacher.rpc("set_question_full_credit", { p_question_id: q.bug, p_full_credit: true });
    expect(again.error?.message).toContain("CORRECT_NO_CHANGE");

    const off = await teacher.rpc("set_question_full_credit", { p_question_id: q.bug, p_full_credit: false });
    expect(off.error).toBeNull();
    expect(await finalOf(s2, q.bug)).toBeNull();
    expect(Number((await finalOf(s1, q.bug))!.final_score)).toBe(2.5);
    expect(Number((await finalOf(s3, q.bug))!.final_score)).toBe(0);
  });

  it("full credit on a programming question; 'grade again' keeps it", async () => {
    const on = await teacher.rpc("set_question_full_credit", { p_question_id: q.code, p_full_credit: true });
    expect(on.error).toBeNull();
    const ph = await finalOf(s2, q.code);
    expect(ph).toMatchObject({ is_full_credit_placeholder: true });
    const { data: regraded, error } = await svc.rpc("regrade_logic_submission", { p_submission_id: ph!.id });
    expect(error).toBeNull();
    expect(Number(regraded!.final_score)).toBe(10);
    expect(Number((await finalOf(s1, q.code))!.final_score)).toBe(10);
    const off = await teacher.rpc("set_question_full_credit", { p_question_id: q.code, p_full_credit: false });
    expect(off.error).toBeNull();
    expect(Number((await finalOf(s1, q.code))!.final_score)).toBe(5);
  });

  it("test cases: corrected expected output is judged from the stored output, no re-run", async () => {
    const { data, error } = await teacher.rpc("correct_test_case", {
      p_test_case_id: tc.b, p_expected_output: "4\n", p_weight: 3, p_reason: "expected output was wrong",
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ changed: 1 });
    const sub = await finalOf(s1, q.code);
    expect(Number(sub!.auto_score)).toBe(10);
    expect(sub!.passed_count).toBe(2);
    const { data: g } = await svc.from("grading_results").select("verdict, points_awarded").eq("submission_id", codeSub).eq("test_case_id", tc.b).single();
    expect(g).toMatchObject({ verdict: "accepted" });
    expect(Number(g!.points_awarded)).toBe(7.5);

    // Remove a test case: the rest decides the score; the last one stays.
    const del = await teacher.rpc("correct_test_case", { p_test_case_id: tc.a, p_expected_output: "", p_weight: 1, p_delete: true });
    expect(del.error).toBeNull();
    expect((await finalOf(s1, q.code))!.total_count).toBe(1);
    const last = await teacher.rpc("correct_test_case", { p_test_case_id: tc.b, p_expected_output: "", p_weight: 1, p_delete: true });
    expect(last.error?.message).toContain("CORRECT_LAST_TEST_CASE");
    // Inputs remain locked.
    const input = await teacher.from("test_cases").update({ input: "9" }).eq("id", tc.b);
    expect(input.error?.message).toContain("EXAM_CONTENT_LOCKED");
  });

  it("keeps a history: who, what, why, how many changed", async () => {
    const { data, error } = await teacher.rpc("answer_key_correction_history", { p_examination_id: examId });
    expect(error).toBeNull();
    const actions = data!.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(["answer_key", "full_credit_on", "full_credit_off", "test_case_update", "test_case_delete"]));
    const first = data!.find((r) => r.question_id === q.choice)!;
    expect(first).toMatchObject({ reason: "O(log n) also right", corrected_by: ids.teacher, corrected_by_name: "Teacher Key", changed_count: 1 });
    expect(first.before_data).toEqual({ correct: ["b"] });
    expect(first.after_data).toEqual({ correct: ["b", "c"] });

    const mine = await teacher.rpc("answer_key_correction_history", { p_examination_id: examId, p_question_id: q.bug });
    expect(mine.data!.every((r) => r.question_id === q.bug)).toBe(true);
    // Not for students or other teachers; and nobody writes it directly.
    expect((await student.rpc("answer_key_correction_history", { p_examination_id: examId })).data ?? []).toHaveLength(0);
    expect((await other.from("answer_key_corrections").select("id").eq("examination_id", examId)).data ?? []).toHaveLength(0);
    const forged = await teacher.from("answer_key_corrections").insert({ examination_id: examId, action: "answer_key" });
    expect(forged.error).not.toBeNull();
  });
});
