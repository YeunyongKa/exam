/**
 * Phase 4 database rules: submitting an answer, storing grading results with
 * the score computed in the database, and what a student may see. When a
 * Judge0 instance is configured (JUDGE0_URL), the real grading pipeline is
 * also exercised end to end. Runs against a LOCAL Supabase stack.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@p4-test.local`;

describe.skipIf(!hasDb())("Judge0 grading (database)", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let teacher: Db, student: Db, student2: Db;
  const courseId = crypto.randomUUID();
  const examId = crypto.randomUUID();
  const q1 = crypto.randomUUID(); // partial, weights 1 (public) + 3 (hidden)
  const q2 = crypto.randomUUID(); // all or nothing
  const tc: Record<string, string> = {
    q1public: crypto.randomUUID(),
    q1hidden: crypto.randomUUID(),
    q2a: crypto.randomUUID(),
    q2b: crypto.randomUUID(),
  };
  let session = "";
  let session2 = "";

  const ok = (id: string, verdict = "accepted") => ({
    test_case_id: id,
    verdict,
    stdout: "x",
    stderr: "",
    compile_output: "",
    time_ms: 12,
    memory_kb: 7000,
    judge0_token: "t",
    judge0_status_id: 3,
  });

  beforeAll(async () => {
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `GT${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `GS${run}` });
    ids.student2 = await createUser(svc, { email: mail("student2"), role: "student", studentId: `GR${run}` });
    [teacher, student, student2] = await Promise.all(["teacher", "student", "student2"].map((n) => signedIn(mail(n))));

    const { error } = await teacher.from("courses").insert({
      id: courseId, code: `G${run}`, name: "Phase 4", academic_year: 2569, semester: 2, created_by: ids.teacher,
    });
    if (error) throw error;
    await teacher.from("course_enrollments").insert([
      { course_id: courseId, student_id: ids.student, enrolled_by: ids.teacher },
      { course_id: courseId, student_id: ids.student2, enrolled_by: ids.teacher },
    ]);
    const { error: e1 } = await teacher.from("examinations").insert({
      id: examId, course_id: courseId, title: "P4", start_at: minutesFromNow(60), end_at: minutesFromNow(120), created_by: ids.teacher,
    });
    if (e1) throw e1;
    await teacher.from("examination_languages").insert({ examination_id: examId, language_key: "python3" });
    await teacher.from("examination_questions").insert([
      { id: q1, examination_id: examId, position: 1, title: "Sum", max_score: 10, scoring_mode: "partial" },
      { id: q2, examination_id: examId, position: 2, title: "Double", max_score: 5, scoring_mode: "all_or_nothing" },
    ]);
    const { error: e2 } = await teacher.from("test_cases").insert([
      { id: tc.q1public, question_id: q1, position: 1, input: "1 2", expected_output: "3", is_hidden: false, weight: 1 },
      { id: tc.q1hidden, question_id: q1, position: 2, input: "40 2", expected_output: "42", is_hidden: true, weight: 3 },
      { id: tc.q2a, question_id: q2, position: 1, input: "2", expected_output: "4", is_hidden: false, weight: 1 },
      { id: tc.q2b, question_id: q2, position: 2, input: "5", expected_output: "10", is_hidden: true, weight: 1 },
    ]);
    if (e2) throw e2;
    await teacher.from("examinations").update({ start_at: minutesFromNow(-5), end_at: minutesFromNow(120) }).eq("id", examId);
    const { error: e3 } = await teacher.from("examinations").update({ status: "published" }).eq("id", examId);
    if (e3) throw e3;

    const s1 = await student.rpc("start_examination_session", { p_examination_id: examId });
    const s2 = await student2.rpc("start_examination_session", { p_examination_id: examId });
    session = s1.data![0].session_id;
    session2 = s2.data![0].session_id;
  });

  afterAll(async () => {
    await svc.from("examinations").delete().eq("id", examId);
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  const submit = (db: Db, sessionId: string, questionId: string, code = "print(1)", lang = "python3") =>
    db.rpc("submit_answer", { p_session_id: sessionId, p_question_id: questionId, p_language_key: lang, p_source_code: code });

  describe("running and submitting", () => {
    it("examination_can_run: own running session and allowed language only", async () => {
      const own = await student.rpc("examination_can_run", { p_session_id: session, p_question_id: q1, p_language_key: "python3" });
      const other = await student.rpc("examination_can_run", { p_session_id: session2, p_question_id: q1, p_language_key: "python3" });
      const lang = await student.rpc("examination_can_run", { p_session_id: session, p_question_id: q1, p_language_key: "java" });
      expect(own.data).toBe(true);
      expect(other.data).toBe(false);
      expect(lang.data).toBe(false);
    });

    it("teachers cannot submit as a student", async () => {
      const { error } = await submit(teacher, session, q1);
      expect(error?.message).toMatch(/SUBMIT_FORBIDDEN/);
    });

    it("a student cannot submit into another student's session", async () => {
      const { error } = await submit(student2, session, q1);
      expect(error?.message).toMatch(/SUBMIT_CLOSED/);
    });

    it("rejects languages the examination does not allow", async () => {
      const { error } = await submit(student, session, q1, "x", "java");
      expect(error?.message).toMatch(/SUBMIT_CLOSED/);
    });

    it("students cannot insert submissions or grading results directly", async () => {
      const a = await student.from("submissions").insert({
        session_id: session, question_id: q1, language_key: "python3", source_code: "x", max_score: 10,
      });
      expect(a.error).not.toBeNull();
      const b = await student.rpc("record_submission_grading", { p_submission_id: crypto.randomUUID(), p_results: [] });
      expect(b.error?.message).toMatch(/permission denied/);
    });

    it("creates a pending submission and saves the code as the latest answer", async () => {
      const { data, error } = await submit(student, session, q1, "a, b = map(int, input().split())\nprint(a + b)\n");
      expect(error).toBeNull();
      const id = data![0].submission_id;
      const { data: sub } = await svc.from("submissions").select("status, is_final, max_score").eq("id", id).single();
      expect(sub).toMatchObject({ status: "pending", is_final: true, max_score: 10 });
      const { data: ans } = await student.from("student_answers").select("source_code").eq("session_id", session).eq("question_id", q1).single();
      expect(ans?.source_code).toContain("print(a + b)");
    });

    it("blocks a second submission while the first is still being graded", async () => {
      const { error } = await submit(student, session, q1);
      expect(error?.message).toMatch(/SUBMIT_IN_PROGRESS/);
    });
  });

  describe("recording results (service role)", () => {
    let first = "";

    it("partial scoring uses the test case weights", async () => {
      const { data: sub } = await svc.from("submissions").select("id").eq("session_id", session).eq("question_id", q1).eq("is_final", true).single();
      first = sub!.id;
      const { data, error } = await svc.rpc("record_submission_grading", {
        p_submission_id: first,
        p_results: [ok(tc.q1public), ok(tc.q1hidden, "wrong_answer")],
      });
      expect(error).toBeNull();
      // 1 of 4 weight passed → 10 × 1/4
      expect(data).toMatchObject({ status: "graded", passed_count: 1, failed_count: 1, total_count: 2 });
      expect(Number(data!.auto_score)).toBe(2.5);
    });

    it("rejects results that do not cover exactly the question's test cases", async () => {
      const missing = await svc.rpc("record_submission_grading", { p_submission_id: first, p_results: [ok(tc.q1public)] });
      expect(missing.error?.message).toMatch(/GRADE_TEST_CASES_MISMATCH/);
      const foreign = await svc.rpc("record_submission_grading", {
        p_submission_id: first,
        p_results: [ok(tc.q1public), ok(tc.q2a)],
      });
      expect(foreign.error?.message).toMatch(/GRADE_TEST_CASES_MISMATCH/);
    });

    it("students cannot change the automatic score", async () => {
      await student.from("submissions").update({ auto_score: 10 }).eq("id", first);
      const { data } = await svc.from("submissions").select("auto_score").eq("id", first).single();
      expect(Number(data!.auto_score)).toBe(2.5);
    });

    it("a new submission becomes the final one", async () => {
      const { data, error } = await submit(student, session, q1, "print(42)");
      expect(error).toBeNull();
      const second = data![0].submission_id;
      const { data: rows } = await svc.from("submissions").select("id, is_final").eq("session_id", session).eq("question_id", q1);
      expect(rows).toHaveLength(2);
      expect(rows!.find((r) => r.is_final)?.id).toBe(second);
      const { data: g } = await svc.rpc("record_submission_grading", {
        p_submission_id: second,
        p_results: [ok(tc.q1public), ok(tc.q1hidden)],
      });
      expect(Number(g!.auto_score)).toBe(10);
    });

    it("all-or-nothing gives the full score only when every case passes", async () => {
      const { data } = await submit(student, session, q2);
      const id = data![0].submission_id;
      const half = await svc.rpc("record_submission_grading", {
        p_submission_id: id,
        p_results: [ok(tc.q2a), ok(tc.q2b, "time_limit_exceeded")],
      });
      expect(Number(half.data!.auto_score)).toBe(0);
      const all = await svc.rpc("record_submission_grading", { p_submission_id: id, p_results: [ok(tc.q2a), ok(tc.q2b)] });
      expect(Number(all.data!.auto_score)).toBe(5);
      const { count } = await svc.from("grading_results").select("id", { count: "exact", head: true }).eq("submission_id", id);
      expect(count).toBe(2); // regrading replaces the previous results
    });

    it("a Judge0 failure marks the submission 'error' without a score, and it can be graded again", async () => {
      const { data } = await submit(student2, session2, q1);
      const id = data![0].submission_id;
      const err = await svc.rpc("record_submission_grading", { p_submission_id: id, p_results: [], p_error: true });
      expect(err.data).toMatchObject({ status: "error", auto_score: null });
      // Not "in progress" any more: the student may submit again.
      const again = await submit(student2, session2, q1);
      expect(again.error).toBeNull();
    });
  });

  describe("what the student sees", () => {
    it("summary: status and public verdicts, but no score until released", async () => {
      const { data, error } = await student.rpc("examination_submission_summary", { p_session_id: session });
      expect(error).toBeNull();
      const s1 = data!.find((r) => r.question_id === q1)!;
      expect(s1.status).toBe("graded");
      expect(s1.scores_visible).toBe(false);
      expect(s1.score).toBeNull();
      expect(s1.passed_count).toBeNull();
      const pub = s1.public_results as { position: number }[];
      expect(pub).toHaveLength(1); // the hidden case is not listed
      expect(pub[0].position).toBe(1);
      // Raw tables stay closed while scores are not released.
      const { data: raw } = await student.from("submissions").select("id").eq("session_id", session);
      expect(raw).toHaveLength(0);
    });

    it("another student's session returns nothing", async () => {
      const { data } = await student2.rpc("examination_submission_summary", { p_session_id: session });
      expect(data).toHaveLength(0);
    });

    it("released scores become visible, hidden results never", async () => {
      await teacher.from("examinations").update({ show_scores_to_students: true }).eq("id", examId);
      const { data } = await student.rpc("examination_submission_summary", { p_session_id: session });
      const s1 = data!.find((r) => r.question_id === q1)!;
      expect(s1.scores_visible).toBe(true);
      expect(Number(s1.score)).toBe(10);
      expect(s1.passed_count).toBe(2);
      const { data: results } = await student.from("grading_results").select("test_case_was_hidden");
      expect(results!.length).toBeGreaterThan(0);
      expect(results!.every((r) => r.test_case_was_hidden === false)).toBe(true);
      await teacher.from("examinations").update({ show_scores_to_students: false }).eq("id", examId);
    });

    it("teachers see every result of their examination", async () => {
      const { data } = await teacher.rpc("examination_submission_summary", { p_session_id: session });
      expect(data!.every((r) => r.scores_visible)).toBe(true);
      const { data: hidden } = await teacher.from("grading_results").select("id").eq("test_case_was_hidden", true);
      expect(hidden!.length).toBeGreaterThan(0);
    });
  });

  describe("after the deadline", () => {
    it("cannot run or submit any more", async () => {
      await svc.from("examination_sessions").update({ deadline_at: minutesFromNow(-1) }).eq("id", session2);
      const { error } = await submit(student2, session2, q2);
      expect(error?.message).toMatch(/SUBMIT_CLOSED/);
      const { data } = await student2.rpc("examination_can_run", { p_session_id: session2, p_question_id: q1, p_language_key: "python3" });
      expect(data).toBe(false);
    });
  });

  describe.skipIf(!process.env.JUDGE0_URL)("with a real Judge0", () => {
    const cases: [string, string, string][] = [
      ["accepted", "a, b = map(int, input().split())\nprint(a + b)\n", "graded:10"],
      ["wrong answer on the hidden case", "a, b = map(int, input().split())\nprint(3)\n", "graded:2.5"],
      ["syntax error", "print(\n", "graded:0"],
    ];

    it.each(cases)("%s", async (_name, code, expected) => {
      const { gradeSubmission } = await import("@/lib/judge0/grading");
      // A fresh session per case keeps "in progress" checks out of the way.
      await svc.from("examination_sessions").update({ deadline_at: minutesFromNow(30) }).eq("id", session2);
      await svc.from("submissions").update({ status: "graded" }).eq("session_id", session2).in("status", ["pending", "grading"]);
      const { data, error } = await submit(student2, session2, q1, code);
      expect(error).toBeNull();
      const outcome = await gradeSubmission(data![0].submission_id);
      const [status, score] = expected.split(":");
      expect(outcome.status).toBe(status);
      if (outcome.ok) expect(outcome.score).toBe(Number(score));
    }, 60_000);

    it("verdicts: syntax error, runtime error, time limit, memory limit", async () => {
      const { runAgainst } = await import("@/lib/judge0/grading");
      const q = { id: q1, timeLimitMs: 1000, memoryLimitKb: 131072, comparison: "trim_trailing" as const, scoringMode: "partial" as const, maxScore: 10 };
      const code = (src: string) => ({ languageKey: "python3", languageId: 71, sourceCode: src });
      const [syn] = await runAgainst(code("print(\n"), q, { customInput: "" });
      const [rte] = await runAgainst(code("print(1 // 0)\n"), q, { customInput: "" });
      const [tle] = await runAgainst(code("while True:\n    pass\n"), q, { customInput: "" });
      const [out] = await runAgainst(code("print(input()[::-1])\n"), q, { customInput: "abc\n" });
      const [mle] = await runAgainst(code("x = [0] * (50 * 1000 * 1000)\nprint(len(x))\n"), { ...q, memoryLimitKb: 32768 }, { customInput: "" });
      expect(syn.verdict).toBe("compilation_error");
      expect(rte.verdict).toBe("runtime_error");
      expect(rte.stderr).toMatch(/ZeroDivisionError/);
      expect(tle.verdict).toBe("time_limit_exceeded");
      expect(mle.verdict).toBe("memory_limit_exceeded");
      expect(out.verdict).toBe("accepted");
      expect(out.stdout).toBe("cba\n");
    }, 90_000);
  });
});
