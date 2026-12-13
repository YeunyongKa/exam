/**
 * Each student gets their own order (mode A) or their own questions drawn
 * from a group (mode B): difficulty on bank questions, groups added from the
 * bank, publishing checks, the set drawn once per session, students reading
 * and answering only their own questions, full credit only for those who got
 * the question, and the order setting locked after the start. Runs against a
 * LOCAL Supabase stack.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";
import { buildLogicQuestion } from "@/lib/exam/logic";
import type { Json } from "@/types/database";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@random-test.local`;

function tf(title: string, answer: boolean) {
  const built = buildLogicQuestion({
    type: "true_false",
    language: "",
    source: "",
    parsonsIndent: false,
    ignoreCase: true,
    ignoreWhitespace: true,
    expectedOutputs: [],
    bugLines: [],
    revealBugCount: false,
    trueFalseAnswer: answer,
  });
  if (!built.ok) throw new Error(built.error);
  return {
    question_type: "true_false" as const,
    title,
    description: title,
    content: built.content as NonNullable<Json>,
    answer_key: built.answerKey as NonNullable<Json>,
  };
}

describe.skipIf(!hasDb())("randomized questions per student (database)", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let teacher: Db;
  const students: Db[] = [];
  const courseId = crypto.randomUUID();
  const examA = crypto.randomUUID();
  const examB = crypto.randomUUID();
  const cat = crypto.randomUUID();
  const easy: string[] = [];
  const medium: string[] = [];
  const hard: string[] = [];

  beforeAll(async () => {
    ids.teacher = await createUser(svc, { email: mail("teacher"), role: "teacher", staffId: `RT${run}` });
    for (let i = 0; i < 3; i++) {
      ids[`s${i}`] = await createUser(svc, { email: mail(`s${i}`), role: "student", studentId: `RS${i}${run}` });
    }
    teacher = await signedIn(mail("teacher"));
    for (let i = 0; i < 3; i++) students.push(await signedIn(mail(`s${i}`)));

    const { error } = await teacher.from("courses").insert({
      id: courseId, code: `R${run}`, name: "Random", academic_year: 2569, semester: 2, created_by: ids.teacher,
    });
    if (error) throw error;
    for (let i = 0; i < 3; i++) {
      await teacher.from("course_enrollments").insert({ course_id: courseId, student_id: ids[`s${i}`], enrolled_by: ids.teacher });
    }
    for (const id of [examA, examB]) {
      const { error: e } = await teacher.from("examinations").insert({
        id, course_id: courseId, title: `Quiz ${id.slice(0, 4)}`, start_at: minutesFromNow(-5), end_at: minutesFromNow(120), created_by: ids.teacher,
      });
      if (e) throw e;
    }
    await teacher.from("question_bank_categories").insert({ id: cat, owner_id: ids.teacher, name: "บทที่ 1" });

    const rows = [
      ...Array.from({ length: 6 }, (_, i) => ({ ...tf(`ง่าย ${i + 1}`, true), difficulty: "easy", max_score: 1 })),
      ...Array.from({ length: 3 }, (_, i) => ({ ...tf(`ปานกลาง ${i + 1}`, false), difficulty: "medium", max_score: 2 })),
      ...Array.from({ length: 2 }, (_, i) => ({ ...tf(`ยาก ${i + 1}`, true), difficulty: "hard", max_score: 3 })),
    ].map((r) => ({ ...r, category_id: cat, created_by: ids.teacher }));
    const { data, error: e2 } = await teacher.from("question_bank_items").insert(rows).select("id, difficulty, title").order("title");
    if (e2) throw e2;
    for (const r of data ?? []) (r.difficulty === "easy" ? easy : r.difficulty === "medium" ? medium : hard).push(r.id);
  });

  afterAll(async () => {
    await svc.from("question_bank_categories").delete().eq("id", cat);
    await svc.from("examinations").delete().in("id", [examA, examB]);
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  it("only easy, medium or hard (or none) is accepted as a difficulty", async () => {
    const bad = await teacher.from("question_bank_items").update({ difficulty: "very hard" }).eq("id", easy[0]);
    expect(bad.error).not.toBeNull();
    const bad2 = await teacher.from("examinations").update({ question_order: "random" }).eq("id", examA);
    expect(bad2.error).not.toBeNull();
  });

  it("mode A: the same questions for everyone, easy first, each student's own order", async () => {
    // Hard first in the teacher's order, so "by level" must move them.
    const copy = await teacher.rpc("copy_bank_items_to_exam", {
      p_examination_id: examA, p_item_ids: [hard[0], ...medium.slice(0, 2), ...easy.slice(0, 4)],
    });
    expect(copy.data).toBe(7);
    const { data: qs } = await teacher.from("examination_questions").select("difficulty").eq("examination_id", examA);
    expect(qs?.filter((q) => q.difficulty === "easy")).toHaveLength(4);
    expect((await teacher.from("examinations").update({ question_order: "by_level" }).eq("id", examA)).error).toBeNull();
    expect((await teacher.from("examinations").update({ status: "published" }).eq("id", examA)).error).toBeNull();

    const orders: string[][] = [];
    for (const st of students) {
      const s = await st.rpc("start_examination_session", { p_examination_id: examA });
      expect(s.error).toBeNull();
      const { data: rows } = await st
        .from("examination_session_questions")
        .select("position, question:examination_questions (id, difficulty)")
        .eq("session_id", s.data![0].session_id)
        .order("position");
      expect(rows).toHaveLength(7);
      expect(rows!.map((r) => r.question!.difficulty)).toEqual(["easy", "easy", "easy", "easy", "medium", "medium", "hard"]);
      orders.push(rows!.map((r) => r.question!.id));
      // Every student sees all 7 questions.
      const visible = await st.from("examination_questions").select("id").eq("examination_id", examA);
      expect(visible.data).toHaveLength(7);
    }
    expect(new Set(orders.map((o) => [...o].sort().join())).size).toBe(1);

    // Reopening gives the same order.
    const again = await students[0].rpc("start_examination_session", { p_examination_id: examA });
    const { data: rows } = await students[0]
      .from("examination_session_questions")
      .select("question_id")
      .eq("session_id", again.data![0].session_id)
      .order("position");
    expect(rows!.map((r) => r.question_id)).toEqual(orders[0]);

    // Locked once students have started.
    const lock = await teacher.from("examinations").update({ question_order: "shuffle" }).eq("id", examA);
    expect(lock.error?.message).toContain("EXAM_CONTENT_LOCKED");
  });

  it("mode B: a group needs enough questions and one full score before publishing", async () => {
    const tooBig = await teacher.rpc("add_bank_group_to_exam", {
      p_examination_id: examB, p_category_ids: [cat], p_draw_count: 7, p_difficulty: "easy",
    });
    expect(tooBig.error?.message).toContain("BANK_POOL_TOO_SMALL");

    const g = await teacher.rpc("add_bank_group_to_exam", {
      p_examination_id: examB, p_category_ids: [cat], p_draw_count: 4, p_difficulty: "easy", p_label: "บทที่ 1 ง่าย",
    });
    expect(g.error).toBeNull();
    const groupId = g.data!;
    const { data: pool } = await teacher.from("examination_questions").select("id, draw_group_id").eq("examination_id", examB);
    expect(pool?.filter((q) => q.draw_group_id === groupId)).toHaveLength(6);
    // Everyone also gets the two hard questions.
    await teacher.rpc("copy_bank_items_to_exam", { p_examination_id: examB, p_item_ids: hard });

    await teacher.from("examination_question_groups").update({ draw_count: 7 }).eq("id", groupId);
    let { data: problems } = await teacher.rpc("examination_publish_problems", { p_examination_id: examB });
    expect(problems).toContain("group_too_small");
    await teacher.from("examination_question_groups").update({ draw_count: 4 }).eq("id", groupId);

    const one = pool!.find((q) => q.draw_group_id === groupId)!;
    await teacher.from("examination_questions").update({ max_score: 5 }).eq("id", one.id);
    ({ data: problems } = await teacher.rpc("examination_publish_problems", { p_examination_id: examB }));
    expect(problems).toContain("group_mixed_scores");
    const pub = await teacher.from("examinations").update({ status: "published" }).eq("id", examB);
    expect(pub.error?.message).toContain("EXAM_NOT_PUBLISHABLE");
    await teacher.from("examination_questions").update({ max_score: 1 }).eq("id", one.id);
    ({ data: problems } = await teacher.rpc("examination_publish_problems", { p_examination_id: examB }));
    expect(problems).toEqual([]);
    expect((await teacher.from("examinations").update({ status: "published" }).eq("id", examB)).error).toBeNull();
  });

  it("mode B: each student gets 4 of the 6 easy questions plus the fixed ones, and only those", async () => {
    const { data: all } = await teacher.from("examination_questions").select("id, draw_group_id").eq("examination_id", examB);
    const grouped = new Set(all!.filter((q) => q.draw_group_id).map((q) => q.id));
    const fixed = all!.filter((q) => !q.draw_group_id).map((q) => q.id);

    for (const st of students) {
      const s = await st.rpc("start_examination_session", { p_examination_id: examB });
      const session = s.data![0].session_id;
      const { data: mine } = await st.from("examination_session_questions").select("question_id").eq("session_id", session);
      const got = mine!.map((r) => r.question_id);
      expect(got).toHaveLength(6);
      expect(got.filter((id) => grouped.has(id))).toHaveLength(4);
      for (const id of fixed) expect(got).toContain(id);

      // Students read only their own questions (and no one else's set).
      const visible = await st.from("examination_questions").select("id").eq("examination_id", examB);
      expect(visible.data!.map((q) => q.id).sort()).toEqual([...got].sort());

      // ... and can answer only those.
      const notMine = [...grouped].find((id) => !got.includes(id))!;
      const bad = await st.rpc("save_logic_answer", { p_session_id: session, p_question_id: notMine, p_answer: { value: true } });
      expect(bad.error).not.toBeNull();
      const ok = await st.rpc("save_logic_answer", { p_session_id: session, p_question_id: got[0], p_answer: { value: true } });
      expect(ok.error).toBeNull();
    }
  });

  it("full credit after a correction goes only to students who got the question", async () => {
    const { data: all } = await teacher.from("examination_questions").select("id, draw_group_id").eq("examination_id", examB);
    const q = all!.find((x) => x.draw_group_id)!;
    const r = await teacher.rpc("set_question_full_credit", { p_question_id: q.id, p_full_credit: true, p_reason: "ข้อผิด" });
    expect(r.error).toBeNull();
    const { data: sessions } = await teacher.from("examination_sessions").select("id").eq("examination_id", examB);
    const { data: assigned } = await teacher
      .from("examination_session_questions")
      .select("session_id")
      .eq("question_id", q.id);
    const { data: finals } = await teacher
      .from("submissions")
      .select("session_id")
      .eq("question_id", q.id)
      .eq("is_final", true);
    expect(sessions).toHaveLength(3);
    expect(finals!.map((f) => f.session_id).sort()).toEqual(assigned!.map((a) => a.session_id).sort());
  });

  it("duplicating keeps the groups, difficulty and order setting", async () => {
    const { data: copyId, error } = await teacher.rpc("duplicate_examination", { p_examination_id: examB, p_title: "สำเนา" });
    expect(error).toBeNull();
    const { data: groups } = await teacher.from("examination_question_groups").select("id, draw_count, label").eq("examination_id", copyId!);
    expect(groups).toEqual([expect.objectContaining({ draw_count: 4, label: "บทที่ 1 ง่าย" })]);
    const { data: qs } = await teacher.from("examination_questions").select("draw_group_id, difficulty").eq("examination_id", copyId!);
    expect(qs!.filter((q) => q.draw_group_id === groups![0].id)).toHaveLength(6);
    expect(qs!.filter((q) => q.difficulty === "hard")).toHaveLength(2);
    await svc.from("examinations").delete().eq("id", copyId!);
  });
});
