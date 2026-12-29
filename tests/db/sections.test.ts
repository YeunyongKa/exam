/**
 * Class sections against a LOCAL Supabase stack: an examination for some
 * sections is invisible to, and cannot be started by, the other sections,
 * whatever the app shows.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@sections-test.local`;

describe.skipIf(!hasDb())("class sections", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  const clients: Record<string, Db> = {};
  const courseId = crypto.randomUUID();
  const examId = crypto.randomUUID();
  const questionId = crypto.randomUUID();

  const ok = <T,>({ data, error }: { data: T; error: { message: string } | null }) => {
    if (error) throw new Error(error.message);
    return data;
  };
  const setSections = async (sections: string[] | null) =>
    ok(await clients.teacher.from("examinations").update({ sections }).eq("id", examId).select("sections").single());
  const sees = async (who: string) => (await clients[who].from("examinations").select("id").eq("id", examId)).data?.length === 1;
  const start = (who: string) => clients[who].rpc("start_examination_session", { p_examination_id: examId });

  beforeAll(async () => {
    for (const t of ["teacher", "other"]) ids[t] = await createUser(svc, { email: mail(t), role: "teacher", staffId: `${t[0]}${run}` });
    for (const [i, s] of ["sec1", "sec2", "nosec"].entries()) {
      ids[s] = await createUser(svc, { email: mail(s), role: "student", studentId: `S${run}${i}` });
    }
    for (const k of Object.keys(ids)) clients[k] = await signedIn(mail(k));
    ok(await svc.from("courses").insert({ id: courseId, code: `SEC${run}`, name: "Sections", academic_year: 2569, semester: 2, created_by: ids.teacher }));
    ok(await svc.from("course_teachers").upsert({ course_id: courseId, teacher_id: ids.teacher, role: "owner" }, { onConflict: "course_id,teacher_id" }));
    ok(await svc.from("course_enrollments").insert([
      { course_id: courseId, student_id: ids.sec1, section: "01" },
      { course_id: courseId, student_id: ids.sec2, section: " 2 " },
      { course_id: courseId, student_id: ids.nosec, section: "" },
    ]));
    ok(await svc.from("examinations").insert({ id: examId, course_id: courseId, title: "Sections", start_at: minutesFromNow(-5), end_at: minutesFromNow(60), created_by: ids.teacher }));
    ok(await svc.from("examination_questions").insert({
      id: questionId, examination_id: examId, position: 1, title: "Q", description: "secret", max_score: 1, question_type: "essay",
      content: { max_length: 2000 },
    }));
    ok(await svc.from("question_answer_keys").insert({ question_id: questionId, answer_key: { guide: "" } }));
    ok(await clients.teacher.from("examinations").update({ status: "published" }).eq("id", examId));
  });

  beforeEach(async () => {
    await svc.from("examination_sessions").delete().eq("examination_id", examId);
  });

  afterAll(async () => {
    await svc.from("examinations").delete().eq("course_id", courseId);
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  it("stores 01 and ' 2 ' as 1 and 2, and '' as no section", async () => {
    const rows = ok(await clients.teacher.rpc("course_section_counts", { p_course_id: courseId }))!;
    expect(rows.map((r) => [r.section, r.active, r.total]).sort()).toEqual([["1", 1, 1], ["2", 1, 1], [null, 1, 1]].sort());
    expect((await svc.from("course_enrollments").update({ section: "หมู่ 1" }).eq("student_id", ids.sec1)).error?.code).toBe("23514");
  });

  it("shows section counts only to teachers of the course", async () => {
    expect(ok(await clients.other.rpc("course_section_counts", { p_course_id: courseId }))).toEqual([]);
    expect((await clients.sec1.from("course_enrollments").update({ section: "2" }).eq("student_id", ids.sec1).select("id")).data).toEqual([]);
  });

  it("is open to every section by default", async () => {
    expect(await setSections(null)).toEqual({ sections: null });
    for (const s of ["sec1", "sec2", "nosec"]) expect(await sees(s)).toBe(true);
  });

  it("hides the examination and its questions from other sections and stops them starting", async () => {
    expect(await setSections(["01"])).toEqual({ sections: ["1"] });
    expect([await sees("sec1"), await sees("sec2"), await sees("nosec")]).toEqual([true, false, false]);
    for (const s of ["sec2", "nosec"]) {
      expect((await clients[s].from("examination_questions").select("id").eq("examination_id", examId)).data).toEqual([]);
      expect((await start(s)).error?.message).toContain("SESSION_EXAM_NOT_FOUND");
    }
    expect((await start("sec1")).error).toBeNull();
    expect((await clients.sec1.from("examination_questions").select("id").eq("examination_id", examId)).data).toHaveLength(1);
  });

  it("lets a student who has started continue after the sections change", async () => {
    await setSections(null);
    expect((await start("sec2")).error).toBeNull();
    await setSections(["1"]);
    expect(await sees("sec2")).toBe(true);
    expect((await start("sec2")).error).toBeNull();
    const saved = await clients.sec2.rpc("save_logic_answer", {
      p_session_id: ok(await svc.from("examination_sessions").select("id").eq("student_id", ids.sec2).single())!.id,
      p_question_id: questionId,
      p_answer: { text: "still here" },
    } as never);
    expect(saved.error).toBeNull();
  });

  it("refuses an empty list of sections", async () => {
    expect((await clients.teacher.from("examinations").update({ sections: [] }).eq("id", examId)).error?.code).toBe("23514");
    expect((await clients.teacher.from("examinations").update({ sections: [" "] }).eq("id", examId)).error?.code).toBe("23514");
  });

  it("copies the sections with the examination", async () => {
    await setSections(["2", "1"]);
    const copy = ok(await clients.teacher.rpc("duplicate_examination", { p_examination_id: examId, p_title: "Copy" }))!;
    expect(ok(await clients.teacher.from("examinations").select("sections, status").eq("id", copy).single())).toEqual({ sections: ["1", "2"], status: "draft" });
  });
});
