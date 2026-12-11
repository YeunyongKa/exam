/**
 * Integration tests for roles, RLS and grants against a LOCAL Supabase stack
 * (`npx supabase start`, then `npm run test:db`). Every client signs in
 * through real Supabase Auth and talks to PostgREST, exactly like the app.
 *
 * Each run creates its own users and course with a random suffix, so the
 * tests do not depend on (or disturb) the dev seed data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anon, createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@rls-test.local`;

describe.skipIf(!hasDb())("database security (RLS + grants)", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let admin: Db, teacher: Db, teacher2: Db, student: Db, student2: Db, outsider: Db;
  let courseId: string;
  let examId: string;
  let questionId: string;
  let publicCaseId: string;
  let hiddenCaseId: string;
  let sessionId: string;
  let session2Id: string;

  beforeAll(async () => {
    ids.admin = await createUser(svc, { email: mail("admin"), role: "admin", staffId: `A${run}` });
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `T${run}` });
    ids.teacher2 = await createUser(svc, { email: mail("teacher2"), role: "teacher", staffId: `U${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `S1${run}` });
    ids.student2 = await createUser(svc, { email: mail("student2"), role: "student", studentId: `S2${run}` });
    ids.outsider = await createUser(svc, { email: mail("outsider"), role: "student", studentId: `S3${run}` });

    [admin, teacher, teacher2, student, student2, outsider] = await Promise.all(
      ["admin", "teacher", "teacher2", "student", "student2", "outsider"].map((n) => signedIn(mail(n))),
    );
  });

  afterAll(async () => {
    // Clean up everything this run created.
    if (examId) await svc.from("examinations").delete().eq("id", examId);
    if (courseId) await svc.from("courses").delete().eq("id", courseId);
    await svc.from("courses").delete().like("code", `X${run}%`);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  // ---------------------------------------------------------------- profiles
  describe("profiles and roles", () => {
    it("creates profiles with the role and IDs from app_metadata", async () => {
      const { data } = await svc
        .from("profiles")
        .select("id, role, student_id, staff_id")
        .in("id", [ids.admin, ids.teacher, ids.student]);
      const byId = Object.fromEntries((data ?? []).map((p) => [p.id, p]));
      expect(byId[ids.admin].role).toBe("admin");
      expect(byId[ids.teacher].role).toBe("teacher");
      expect(byId[ids.teacher].staff_id).toBe(`T${run}`);
      expect(byId[ids.student].role).toBe("student");
      expect(byId[ids.student].student_id).toBe(`S1${run}`);
    });

    it("anonymous users read nothing", async () => {
      const a = anon();
      for (const table of ["profiles", "courses", "examinations", "test_cases", "audit_logs"] as const) {
        const { data, error } = await a.from(table).select("*").limit(1);
        // anon has no privileges at all: PostgREST reports permission denied
        expect(error?.code ?? "no-error").toBe("42501");
        expect(data).toBeNull();
      }
    });

    it("a student sees only their own profile", async () => {
      const { data } = await student.from("profiles").select("id");
      expect(data?.map((p) => p.id)).toEqual([ids.student]);
    });

    it("a student cannot change their own role, ID or active flag", async () => {
      for (const patch of [{ role: "admin" as const }, { student_id: "HACK" }, { is_active: false }]) {
        const { error } = await student.from("profiles").update(patch).eq("id", ids.student);
        expect(error?.code).toBe("42501");
      }
      const { data } = await svc.from("profiles").select("role").eq("id", ids.student).single();
      expect(data?.role).toBe("student");
    });

    it("a student can change their display name and language", async () => {
      const { error } = await student
        .from("profiles")
        .update({ full_name: "Renamed", preferred_locale: "en" })
        .eq("id", ids.student);
      expect(error).toBeNull();
      const { data } = await svc.from("profiles").select("full_name, preferred_locale").eq("id", ids.student).single();
      expect(data).toEqual({ full_name: "Renamed", preferred_locale: "en" });
    });

    it("editing user_metadata cannot grant a role", async () => {
      await student.auth.updateUser({ data: { role: "admin", full_name: "x" } });
      const { data } = await svc.from("profiles").select("role").eq("id", ids.student).single();
      expect(data?.role).toBe("student");
    });

    it("teachers can read student profiles but not admin profiles", async () => {
      const { data } = await teacher.from("profiles").select("id, role").in("id", [ids.student, ids.admin]);
      expect(data?.map((p) => p.id)).toEqual([ids.student]);
    });

    it("admins read every profile", async () => {
      const { data } = await admin
        .from("profiles")
        .select("id")
        .in("id", Object.values(ids));
      expect(data).toHaveLength(Object.values(ids).length);
    });
  });

  // -------------------------------------------------------- admin_update_user
  describe("admin_update_user RPC", () => {
    it("is refused for non-admins", async () => {
      const { error } = await teacher.rpc("admin_update_user", {
        p_user_id: ids.teacher,
        p_role: "admin",
        p_is_active: true,
        p_full_name: "x",
      });
      expect(error?.message).toMatch(/Only administrators/);
    });

    it("lets an admin change a role and keeps app_metadata in step", async () => {
      const { error } = await admin.rpc("admin_update_user", {
        p_user_id: ids.outsider,
        p_role: "teacher",
        p_is_active: true,
        p_full_name: "Promoted",
        p_staff_id: `P${run}`,
      });
      expect(error).toBeNull();
      const { data } = await svc.from("profiles").select("role, student_id, staff_id").eq("id", ids.outsider).single();
      expect(data).toEqual({ role: "teacher", student_id: null, staff_id: `P${run}` });
      const { data: u } = await svc.auth.admin.getUserById(ids.outsider);
      expect(u.user?.app_metadata.role).toBe("teacher");

      // and back to student
      const { error: e2 } = await admin.rpc("admin_update_user", {
        p_user_id: ids.outsider,
        p_role: "student",
        p_is_active: true,
        p_full_name: "Outsider",
        p_student_id: `S3${run}`,
      });
      expect(e2).toBeNull();
      const { data: back } = await svc.from("profiles").select("role, student_id, staff_id").eq("id", ids.outsider).single();
      expect(back).toEqual({ role: "student", student_id: `S3${run}`, staff_id: null });
    });

    it("requires a student ID when making someone a student", async () => {
      const { error } = await admin.rpc("admin_update_user", {
        p_user_id: ids.teacher2,
        p_role: "student",
        p_is_active: true,
        p_full_name: "x",
      });
      expect(error?.message).toMatch(/student ID is required/);
    });

    it("blocks an admin from demoting or suspending themselves", async () => {
      const { error } = await admin.rpc("admin_update_user", {
        p_user_id: ids.admin,
        p_role: "teacher",
        p_is_active: true,
        p_full_name: "x",
      });
      expect(error?.message).toMatch(/own administrator/);
    });

    it("records role changes in the audit log with the acting admin", async () => {
      const { data } = await admin
        .from("audit_logs")
        .select("actor_id, action, table_name")
        .eq("table_name", "profiles")
        .eq("record_id", ids.outsider)
        .eq("action", "update");
      expect(data?.some((r) => r.actor_id === ids.admin)).toBe(true);
    });

    it("hides audit logs from non-admins", async () => {
      const { data } = await teacher.from("audit_logs").select("id").limit(5);
      expect(data).toEqual([]);
    });
  });

  // ------------------------------------------------------------------ courses
  describe("courses and enrolments", () => {
    it("a teacher creates a course and becomes its owner", async () => {
      // The app creates courses with a client-generated id and no RETURNING:
      // the owner row is added by an AFTER trigger, after RETURNING is checked.
      courseId = crypto.randomUUID();
      const { error } = await teacher
        .from("courses")
        .insert({ id: courseId, code: `X${run}`, name: "RLS Test", academic_year: 2569, semester: 1, created_by: ids.teacher });
      expect(error).toBeNull();
      const { data } = await teacher.from("courses").select("id").eq("id", courseId);
      expect(data).toHaveLength(1);
      const { data: ct } = await svc.from("course_teachers").select("teacher_id, role").eq("course_id", courseId);
      expect(ct).toEqual([{ teacher_id: ids.teacher, role: "owner" }]);
    });

    it("a student cannot create a course", async () => {
      const { error } = await student
        .from("courses")
        .insert({ code: `X${run}S`, name: "x", academic_year: 2569, semester: 1, created_by: ids.student });
      expect(error?.code).toBe("42501");
    });

    it("a teacher cannot create a course on behalf of someone else", async () => {
      const { error } = await teacher
        .from("courses")
        .insert({ code: `X${run}F`, name: "x", academic_year: 2569, semester: 1, created_by: ids.teacher2 });
      expect(error?.code).toBe("42501");
    });

    it("only course teachers enrol students, and only students can be enrolled", async () => {
      const { error: other } = await teacher2
        .from("course_enrollments")
        .insert({ course_id: courseId, student_id: ids.student });
      expect(other?.code).toBe("42501");

      const { error: ok } = await teacher
        .from("course_enrollments")
        .insert([
          { course_id: courseId, student_id: ids.student, enrolled_by: ids.teacher },
          { course_id: courseId, student_id: ids.student2, enrolled_by: ids.teacher },
        ]);
      expect(ok).toBeNull();

      const { error: notStudent } = await teacher
        .from("course_enrollments")
        .insert({ course_id: courseId, student_id: ids.teacher2 });
      expect(notStudent?.message).toMatch(/not a student/);
    });

    it("students see only courses they are enrolled in", async () => {
      const { data: mine } = await student.from("courses").select("id").eq("id", courseId);
      expect(mine).toHaveLength(1);
      const { data: theirs } = await outsider.from("courses").select("id").eq("id", courseId);
      expect(theirs).toEqual([]);
    });

    it("students see only their own enrolment rows", async () => {
      const { data } = await student.from("course_enrollments").select("student_id").eq("course_id", courseId);
      expect(data).toEqual([{ student_id: ids.student }]);
    });

    it("other teachers cannot see or edit the course", async () => {
      const { data } = await teacher2.from("courses").select("id").eq("id", courseId);
      expect(data).toEqual([]);
      const { data: upd } = await teacher2.from("courses").update({ name: "pwned" }).eq("id", courseId).select();
      expect(upd).toEqual([]);
    });

    it("only admins assign teachers to courses", async () => {
      const { error: t } = await teacher
        .from("course_teachers")
        .insert({ course_id: courseId, teacher_id: ids.teacher2 });
      expect(t?.code).toBe("42501");
      const { error: a } = await admin
        .from("course_teachers")
        .insert({ course_id: courseId, teacher_id: ids.teacher2, role: "assistant", assigned_by: ids.admin });
      expect(a).toBeNull();
      const { data } = await teacher2.from("courses").select("id").eq("id", courseId);
      expect(data).toHaveLength(1);
      await admin.from("course_teachers").delete().eq("course_id", courseId).eq("teacher_id", ids.teacher2);
    });
  });

  // ------------------------------------------------------ exams and test cases
  describe("examinations, questions and hidden test cases", () => {
    beforeAll(async () => {
      const { data: exam, error } = await teacher
        .from("examinations")
        .insert({
          course_id: courseId,
          title: "Midterm",
          start_at: minutesFromNow(60),
          end_at: minutesFromNow(180),
          created_by: ids.teacher,
        })
        .select("id")
        .single();
      if (error) throw error;
      examId = exam.id;

      await teacher.from("examination_languages").insert({ examination_id: examId, language_key: "python3" });
      await teacher
        .from("examination_seb_settings")
        .insert({ examination_id: examId, browser_exam_keys: ["secret-bek"] });

      const { data: q, error: qe } = await teacher
        .from("examination_questions")
        .insert({ examination_id: examId, position: 1, title: "Sum", description: "Add two numbers", max_score: 10 })
        .select("id")
        .single();
      if (qe) throw qe;
      questionId = q.id;

      const { data: cases, error: ce } = await teacher
        .from("test_cases")
        .insert([
          { question_id: questionId, position: 1, input: "1 2", expected_output: "3", is_hidden: false },
          { question_id: questionId, position: 2, input: "40 2", expected_output: "42", is_hidden: true },
        ])
        .select("id, is_hidden");
      if (ce) throw ce;
      publicCaseId = cases.find((c) => !c.is_hidden)!.id;
      hiddenCaseId = cases.find((c) => c.is_hidden)!.id;
    });

    it("students cannot see a draft examination", async () => {
      const { data } = await student.from("examinations").select("id").eq("id", examId);
      expect(data).toEqual([]);
    });

    it("students see a published examination of their course, outsiders do not", async () => {
      await teacher.from("examinations").update({ status: "published" }).eq("id", examId);
      const { data } = await student.from("examinations").select("id, published_at").eq("id", examId);
      expect(data).toHaveLength(1);
      expect(data![0].published_at).not.toBeNull();
      const { data: none } = await outsider.from("examinations").select("id").eq("id", examId);
      expect(none).toEqual([]);
    });

    it("questions stay hidden until the start time", async () => {
      const { data } = await student.from("examination_questions").select("id").eq("examination_id", examId);
      expect(data).toEqual([]);
    });

    it("after the start, students see questions and ONLY public test cases", async () => {
      await svc.from("examinations").update({ start_at: minutesFromNow(-5) }).eq("id", examId);
      const { data: qs } = await student.from("examination_questions").select("id").eq("examination_id", examId);
      expect(qs?.map((q) => q.id)).toEqual([questionId]);

      const { data: cases } = await student.from("test_cases").select("id, expected_output").eq("question_id", questionId);
      expect(cases?.map((c) => c.id)).toEqual([publicCaseId]);

      const { data: hidden } = await student.from("test_cases").select("*").eq("id", hiddenCaseId);
      expect(hidden).toEqual([]);
    });

    it("teachers of the course see hidden test cases; other teachers do not", async () => {
      const { data } = await teacher.from("test_cases").select("id").eq("question_id", questionId);
      expect(data).toHaveLength(2);
      const { data: other } = await teacher2.from("test_cases").select("id").eq("question_id", questionId);
      expect(other).toEqual([]);
    });

    it("students can never modify questions or test cases", async () => {
      const { data: q } = await student.from("examination_questions").update({ max_score: 100 }).eq("id", questionId).select();
      expect(q ?? []).toEqual([]);
      const { error } = await student
        .from("test_cases")
        .insert({ question_id: questionId, position: 3, expected_output: "x", is_hidden: false });
      expect(error?.code).toBe("42501");
    });

    it("SEB keys are never readable by students", async () => {
      const { data } = await student.from("examination_seb_settings").select("*").eq("examination_id", examId);
      expect(data).toEqual([]);
      const { data: t } = await teacher.from("examination_seb_settings").select("browser_exam_keys").eq("examination_id", examId);
      expect(t).toEqual([{ browser_exam_keys: ["secret-bek"] }]);
    });

    it("published examinations cannot be deleted", async () => {
      await teacher.from("examinations").delete().eq("id", examId);
      const { data } = await svc.from("examinations").select("id").eq("id", examId);
      expect(data).toHaveLength(1);
    });
  });

  // ----------------------------------------- sessions, answers, submissions
  describe("sessions, auto-save answers and scores", () => {
    beforeAll(async () => {
      // Sessions are created by the backend (service role) in later phases.
      const { data, error } = await svc
        .from("examination_sessions")
        .insert([
          { examination_id: examId, student_id: ids.student, deadline_at: "2000-01-01T00:00:00Z" },
          { examination_id: examId, student_id: ids.student2, deadline_at: "2000-01-01T00:00:00Z" },
        ])
        .select("id, student_id, deadline_at");
      if (error) throw error;
      sessionId = data.find((s) => s.student_id === ids.student)!.id;
      session2Id = data.find((s) => s.student_id === ids.student2)!.id;
    });

    it("computes the deadline on the server, ignoring the value sent", async () => {
      const { data } = await svc.from("examination_sessions").select("deadline_at").eq("id", sessionId).single();
      expect(new Date(data!.deadline_at).getTime()).toBeGreaterThan(Date.now());
    });

    it("students cannot start or edit sessions themselves", async () => {
      const { error } = await outsider
        .from("examination_sessions")
        .insert({ examination_id: examId, student_id: ids.outsider, deadline_at: minutesFromNow(999) });
      expect(error?.code).toBe("42501");
      const { error: e2 } = await student
        .from("examination_sessions")
        .update({ deadline_at: minutesFromNow(9999) })
        .eq("id", sessionId);
      expect(e2?.code).toBe("42501");
    });

    it("a student auto-saves code into their own session", async () => {
      const { error } = await student
        .from("student_answers")
        .upsert(
          { session_id: sessionId, question_id: questionId, language_key: "python3", source_code: "print(1)" },
          { onConflict: "session_id,question_id" },
        );
      expect(error).toBeNull();
      const { error: e2 } = await student
        .from("student_answers")
        .upsert(
          { session_id: sessionId, question_id: questionId, language_key: "python3", source_code: "print(2)" },
          { onConflict: "session_id,question_id" },
        );
      expect(e2).toBeNull();
      const { data } = await student.from("student_answers").select("source_code, revision").eq("session_id", sessionId);
      expect(data).toEqual([{ source_code: "print(2)", revision: 2 }]);
    });

    it("a student cannot write into, or read, another student's session", async () => {
      const { error } = await student
        .from("student_answers")
        .insert({ session_id: session2Id, question_id: questionId, language_key: "python3", source_code: "x" });
      expect(error?.code).toBe("42501");

      await student2
        .from("student_answers")
        .insert({ session_id: session2Id, question_id: questionId, language_key: "python3", source_code: "secret" });
      const { data } = await student.from("student_answers").select("source_code").eq("session_id", session2Id);
      expect(data).toEqual([]);
      const { data: s } = await student.from("examination_sessions").select("id").eq("id", session2Id);
      expect(s).toEqual([]);
    });

    it("rejects languages the examination does not allow", async () => {
      await svc.from("programming_languages").update({ is_enabled: true }).eq("key", "c");
      const { error } = await student
        .from("student_answers")
        .update({ language_key: "c" })
        .eq("session_id", sessionId);
      expect(error?.code).toBe("42501");
      await svc.from("programming_languages").update({ is_enabled: false }).eq("key", "c");
    });

    it("refuses saves after the student's session is submitted", async () => {
      await svc.from("examination_sessions").update({ status: "submitted", submitted_at: new Date().toISOString() }).eq("id", session2Id);
      const { data, error } = await student2
        .from("student_answers")
        .update({ source_code: "late edit" })
        .eq("session_id", session2Id)
        .select();
      expect(error?.code ?? (data?.length === 0 ? "no-rows" : "updated")).not.toBe("updated");
      const { data: saved } = await svc.from("student_answers").select("source_code").eq("session_id", session2Id).single();
      expect(saved?.source_code).toBe("secret");
    });

    it("refuses saves after the examination end time", async () => {
      await svc.from("examinations").update({ end_at: minutesFromNow(-1), start_at: minutesFromNow(-60) }).eq("id", examId);
      const { error } = await student
        .from("student_answers")
        .update({ source_code: "too late" })
        .eq("session_id", sessionId);
      expect(error?.code).toBe("42501");
    });

    it("students cannot create submissions or set scores; teachers can only review", async () => {
      const { error: ins } = await student.from("submissions").insert({
        session_id: sessionId,
        question_id: questionId,
        language_key: "python3",
        source_code: "x",
        max_score: 10,
        auto_score: 10,
      });
      expect(ins?.code).toBe("42501");

      const { data: sub } = await svc
        .from("submissions")
        .insert({
          session_id: sessionId,
          question_id: questionId,
          language_key: "python3",
          source_code: "print(2)",
          max_score: 10,
          auto_score: 5,
          status: "graded",
          passed_count: 1,
          failed_count: 1,
          total_count: 2,
        })
        .select("id")
        .single();
      const { error: gradeError } = await svc.from("grading_results").insert([
        { submission_id: sub!.id, test_case_id: publicCaseId, test_case_was_hidden: false, verdict: "accepted", points_awarded: 5, stdout: "3" },
        { submission_id: sub!.id, test_case_id: hiddenCaseId, test_case_was_hidden: true, verdict: "wrong_answer", points_awarded: 0, stdout: "41" },
      ]);
      expect(gradeError).toBeNull();

      // duplicate final submission is rejected by the unique index
      const { error: dup } = await svc.from("submissions").insert({
        session_id: sessionId,
        question_id: questionId,
        language_key: "python3",
        source_code: "again",
        max_score: 10,
      });
      expect(dup?.code).toBe("23505");

      const { error: score } = await student.from("submissions").update({ auto_score: 10 }).eq("id", sub!.id);
      expect(score?.code).toBe("42501");
      const { error: teacherAuto } = await teacher.from("submissions").update({ auto_score: 10 }).eq("id", sub!.id);
      expect(teacherAuto?.code).toBe("42501");

      const { error: review } = await teacher
        .from("submissions")
        .update({ manual_score: 7, review_status: "reviewed", review_note: "partial credit" })
        .eq("id", sub!.id);
      expect(review).toBeNull();
      const { data: after } = await svc
        .from("submissions")
        .select("auto_score, manual_score, final_score, reviewed_by")
        .eq("id", sub!.id)
        .single();
      expect(after).toEqual({ auto_score: 5, manual_score: 7, final_score: 7, reviewed_by: ids.teacher });

      const { error: tooHigh } = await teacher.from("submissions").update({ manual_score: 11 }).eq("id", sub!.id);
      expect(tooHigh?.code).toBe("23514");
    });

    it("students see scores only after release, and never hidden-case results", async () => {
      const { data: before } = await student.from("submissions").select("id").eq("session_id", sessionId);
      expect(before).toEqual([]);

      await teacher.from("examinations").update({ show_scores_to_students: true }).eq("id", examId);
      const { data: after } = await student.from("submissions").select("final_score").eq("session_id", sessionId);
      expect(after).toEqual([{ final_score: 7 }]);

      const { data: results } = await student.from("grading_results").select("test_case_id, test_case_was_hidden");
      expect(results).toEqual([{ test_case_id: publicCaseId, test_case_was_hidden: false }]);

      const { data: others } = await student2.from("submissions").select("id").eq("session_id", sessionId);
      expect(others).toEqual([]);
    });

    it("activity logs are visible to course teachers only and written by the backend", async () => {
      const { error } = await student.from("exam_activity_logs").insert({
        examination_id: examId,
        session_id: sessionId,
        student_id: ids.student,
        event_type: "tab_hidden",
      });
      expect(error?.code).toBe("42501");

      await svc.from("exam_activity_logs").insert({
        examination_id: examId,
        session_id: sessionId,
        student_id: ids.student,
        event_type: "fullscreen_exit",
        severity: "warning",
      });
      const { data: t } = await teacher.from("exam_activity_logs").select("event_type").eq("examination_id", examId);
      expect(t).toEqual([{ event_type: "fullscreen_exit" }]);
      const { data: s } = await student.from("exam_activity_logs").select("id").eq("examination_id", examId);
      expect(s).toEqual([]);
      const { data: t2 } = await teacher2.from("exam_activity_logs").select("id").eq("examination_id", examId);
      expect(t2).toEqual([]);
    });
  });

  // ----------------------------------------------------- deactivation & RPCs
  describe("deactivation and backend-only functions", () => {
    it("a suspended user loses all access immediately, even with a valid JWT", async () => {
      const before = await student2.from("profiles").select("id");
      expect(before.data).toHaveLength(1);
      await admin.rpc("admin_update_user", {
        p_user_id: ids.student2,
        p_role: "student",
        p_is_active: false,
        p_full_name: "Suspended",
        p_student_id: `S2${run}`,
      });
      const { data: courses } = await student2.from("courses").select("id");
      expect(courses).toEqual([]);
      const { data: exams } = await student2.from("examinations").select("id");
      expect(exams).toEqual([]);
    });

    it("rate limiter and audit writer are not callable by signed-in users", async () => {
      const { error } = await student.rpc("check_rate_limit", { p_key: "x", p_limit: 1, p_window_seconds: 1 });
      expect(error?.code).toBe("42501");
      const { error: e2 } = await student.rpc("write_audit_log", { p_actor_id: ids.admin, p_action: "forged" });
      expect(e2?.code).toBe("42501");
    });

    it("rate limiter allows N calls per window for the backend", async () => {
      const key = `test:${run}`;
      const results: boolean[] = [];
      for (let i = 0; i < 4; i++) {
        const { data } = await svc.rpc("check_rate_limit", { p_key: key, p_limit: 3, p_window_seconds: 60 });
        results.push(data as boolean);
      }
      expect(results).toEqual([true, true, true, false]);
    });

    it("the private schema is not reachable through the API", async () => {
      const { error } = await admin.schema("private" as "public").rpc("is_admin" as never);
      expect(error).not.toBeNull();
    });
  });
});
