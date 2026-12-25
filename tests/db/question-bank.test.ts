/**
 * Question bank: who can see and change categories / questions, copying
 * questions into an examination (and the content lock), drawing at random,
 * saving examination questions back into the bank, and a Moodle GIFT import
 * whose questions are then answered and graded. Runs against a LOCAL
 * Supabase stack.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, hasDb, minutesFromNow, service, signedIn, type Db } from "./helpers";
import { buildLogicQuestion } from "@/lib/exam/logic";
import { parseGift } from "@/lib/bank/gift";
import type { Json } from "@/types/database";

const run = Math.random().toString(36).slice(2, 8).toUpperCase();
const mail = (name: string) => `${name}.${run.toLowerCase()}@bank-test.local`;

const GIFT = `$CATEGORY: $course$/top/Default for B${run}/บทที่ 1

::ข้อ 1::เมืองหลวงของไทยคือ? {=กรุงเทพฯ ~เชียงใหม่ ~พะเยา}

::ข้อ 2::กว๊านพะเยาอยู่ที่จังหวัดพะเยา {T}

::ข้อ 3::จำนวนเฉพาะ {~%50%2 ~%50%3 ~%-100%4}

::ข้อ 4::ค่า g (m/s²) {#9.81:0.05}

::ข้อ 5::จับคู่ {=แมว -> เหมียว =หมา -> โฮ่ง}
`;

describe.skipIf(!hasDb())("question bank (database)", () => {
  const svc = service();
  const ids: Record<string, string> = {};
  let owner: Db, coTeacher: Db, outsider: Db, student: Db;
  const courseId = crypto.randomUUID();
  const examId = crypto.randomUUID();
  const exam2 = crypto.randomUUID();
  const privateCat = crypto.randomUUID();
  const sharedCat = crypto.randomUUID();
  const imported: string[] = [];

  beforeAll(async () => {
    ids.owner = await createUser(svc, { email: mail("owner"), role: "teacher", staffId: `BO${run}` });
    ids.co = await createUser(svc, { email: mail("co"), role: "teacher", staffId: `BC${run}` });
    ids.out = await createUser(svc, { email: mail("out"), role: "teacher", staffId: `BX${run}` });
    ids.student = await createUser(svc, { email: mail("student"), role: "student", studentId: `BS${run}` });
    [owner, coTeacher, outsider, student] = await Promise.all(["owner", "co", "out", "student"].map((n) => signedIn(mail(n))));

    const { error } = await owner.from("courses").insert({
      id: courseId, code: `B${run}`, name: "Thai studies", academic_year: 2569, semester: 2, created_by: ids.owner,
    });
    if (error) throw error;
    await svc.from("course_teachers").insert({ course_id: courseId, teacher_id: ids.co });
    await owner.from("course_enrollments").insert({ course_id: courseId, student_id: ids.student, enrolled_by: ids.owner });
    for (const id of [examId, exam2]) {
      const { error: e } = await owner.from("examinations").insert({
        id, course_id: courseId, title: `Quiz ${id.slice(0, 4)}`, start_at: minutesFromNow(-5), end_at: minutesFromNow(120), created_by: ids.owner,
      });
      if (e) throw e;
    }
  });

  afterAll(async () => {
    await svc.from("question_bank_categories").delete().in("owner_id", Object.values(ids));
    await svc.from("examinations").delete().in("id", [examId, exam2]);
    await svc.from("courses").delete().eq("id", courseId);
    for (const id of Object.values(ids)) await svc.auth.admin.deleteUser(id);
  });

  it("teachers keep their own categories; sharing needs a course they teach", async () => {
    const a = await owner.from("question_bank_categories").insert([
      { id: privateCat, owner_id: ids.owner, name: "ส่วนตัว" },
      { id: sharedCat, owner_id: ids.owner, name: "แชร์ในรายวิชา", course_id: courseId },
    ]);
    expect(a.error).toBeNull();
    const b = await outsider.from("question_bank_categories").insert({ owner_id: ids.out, name: "x", course_id: courseId });
    expect(b.error).not.toBeNull();
    const c = await outsider.from("question_bank_categories").insert({ owner_id: ids.owner, name: "y" });
    expect(c.error).not.toBeNull();
    const d = await student.from("question_bank_categories").insert({ owner_id: ids.student, name: "z" });
    expect(d.error).not.toBeNull();
  });

  it("imports a GIFT file: supported questions are saved, matching is reported", async () => {
    const parsed = parseGift(GIFT);
    expect(parsed.questions.map((q) => q.status)).toEqual(["ok", "ok", "ok", "ok", "skipped"]);
    expect(parsed.questions[4].reason).toBe("matching");
    const rows = parsed.questions
      .filter((q) => q.status === "ok")
      .map((q) => {
        const built = buildLogicQuestion(q.authoring!);
        if (!built.ok) throw new Error(built.error);
        return {
          category_id: sharedCat,
          created_by: ids.owner,
          question_type: q.authoring!.type,
          title: q.title,
          description: q.description,
          content: built.content as NonNullable<Json>,
          answer_key: built.answerKey as NonNullable<Json>,
          max_score: 2,
          tags: ["กลางภาค"],
          source: "gift",
        };
      });
    const { data, error } = await owner.from("question_bank_items").insert(rows).select("id");
    expect(error).toBeNull();
    imported.push(...(data ?? []).map((r) => r.id));
    expect(imported).toHaveLength(4);
  });

  it("shared categories are visible to co-teachers, never to other teachers or students", async () => {
    const co = await coTeacher.from("question_bank_items").select("id, answer_key");
    expect(co.data?.length).toBe(4);
    const coCats = await coTeacher.from("question_bank_categories").select("id");
    expect(coCats.data?.map((c) => c.id)).toEqual([sharedCat]);
    // A co-teacher may edit questions but not rename or delete the category.
    const ren = await coTeacher.from("question_bank_categories").update({ name: "เปลี่ยน" }).eq("id", sharedCat).select("id");
    expect(ren.data).toEqual([]);
    const edit = await coTeacher.from("question_bank_items").update({ tags: ["ง่าย"] }).eq("id", imported[1]).select("id");
    expect(edit.data?.length).toBe(1);

    expect((await outsider.from("question_bank_items").select("id")).data).toEqual([]);
    expect((await student.from("question_bank_items").select("id")).data).toEqual([]);
    expect((await student.from("question_bank_categories").select("id")).data).toEqual([]);
  });

  it("copies questions into an examination, with answer keys, in the chosen order", async () => {
    const order = [imported[2], imported[0]];
    const r = await owner.rpc("copy_bank_items_to_exam", { p_examination_id: examId, p_item_ids: order });
    expect(r.error).toBeNull();
    expect(r.data).toBe(2);
    const { data: qs } = await owner
      .from("examination_questions")
      .select("id, position, title, bank_item_id, max_score, question_answer_keys (answer_key)")
      .eq("examination_id", examId)
      .order("position");
    expect(qs?.map((q) => q.bank_item_id)).toEqual(order);
    expect(qs?.every((q) => q.question_answer_keys !== null)).toBe(true);
    expect(Number(qs?.[0].max_score)).toBe(2);

    // Someone who is not a teacher of the examination cannot copy into it.
    const bad = await outsider.rpc("copy_bank_items_to_exam", { p_examination_id: examId, p_item_ids: order });
    expect(bad.error?.message).toContain("BANK_FORBIDDEN");
  });

  it("draws at random only questions that are not in the examination yet", async () => {
    const r = await owner.rpc("draw_bank_items_to_exam", { p_examination_id: examId, p_category_ids: [sharedCat], p_count: 10 });
    expect(r.error).toBeNull();
    expect(r.data).toBe(2);
    const again = await owner.rpc("draw_bank_items_to_exam", { p_examination_id: examId, p_category_ids: [sharedCat], p_count: 3 });
    expect(again.data).toBe(0);
    const byTag = await owner.rpc("draw_bank_items_to_exam", {
      p_examination_id: exam2, p_category_ids: [sharedCat], p_count: 5, p_tag: "ง่าย",
    });
    expect(byTag.data).toBe(1);
    const byType = await owner.rpc("draw_bank_items_to_exam", {
      p_examination_id: exam2, p_category_ids: [sharedCat], p_count: 5, p_types: ["short_answer"],
    });
    expect(byType.data).toBe(1);
    const range = await owner.rpc("draw_bank_items_to_exam", { p_examination_id: exam2, p_category_ids: [sharedCat], p_count: 0 });
    expect(range.error?.message).toContain("BANK_COUNT_RANGE");
  });

  it("copied questions are graded like hand-made ones, and the exam is then locked", async () => {
    const pub = await owner.from("examinations").update({ status: "published" }).eq("id", examId);
    expect(pub.error).toBeNull();
    const s = await student.rpc("start_examination_session", { p_examination_id: examId });
    expect(s.error).toBeNull();
    const session = s.data![0].session_id;

    const { data: qs } = await student
      .from("examination_questions")
      .select("id, question_type, content, bank_item_id")
      .eq("examination_id", examId);
    const mc = qs!.find((q) => q.bank_item_id === imported[0])!;
    const num = qs!.find((q) => q.bank_item_id === imported[3])!;
    const save = await student.rpc("save_logic_answer", { p_session_id: session, p_question_id: mc.id, p_answer: { selected: ["a"] } });
    expect(save.error).toBeNull();
    await student.rpc("save_logic_answer", { p_session_id: session, p_question_id: num.id, p_answer: { text: "9.8" } });
    const { data: subs } = await owner.from("submissions").select("question_id, auto_score").eq("session_id", session);
    expect(Number(subs!.find((x) => x.question_id === mc.id)!.auto_score)).toBe(2);
    expect(Number(subs!.find((x) => x.question_id === num.id)!.auto_score)).toBe(2);

    // Students have started: nothing can be added any more.
    const locked = await owner.rpc("copy_bank_items_to_exam", { p_examination_id: examId, p_item_ids: [imported[1]] });
    expect(locked.error?.message).toContain("EXAM_CONTENT_LOCKED");
  });

  it("editing or deleting a bank question never changes an examination", async () => {
    await owner.from("question_bank_items").update({ title: "แก้ในคลัง" }).eq("id", imported[0]);
    const del = await owner.from("question_bank_items").delete().eq("id", imported[2]).select("id");
    expect(del.data?.length).toBe(1);
    const { data: qs } = await owner.from("examination_questions").select("title, bank_item_id").eq("examination_id", examId);
    expect(qs).toHaveLength(4);
    expect(qs!.find((q) => q.bank_item_id === imported[0])!.title).toBe("ข้อ 1");
  });

  it("saves examination questions (with keys) back into the bank", async () => {
    const { data: qs } = await owner.from("examination_questions").select("id").eq("examination_id", exam2).order("position");
    const r = await owner.rpc("save_questions_to_bank", { p_question_ids: qs!.map((q) => q.id), p_category_id: privateCat });
    expect(r.error).toBeNull();
    expect(r.data).toBe(2);
    const { data: saved } = await owner.from("question_bank_items").select("source, answer_key").eq("category_id", privateCat);
    expect(saved?.every((s) => s.source === "exam" && s.answer_key !== null)).toBe(true);
    // Not into someone else's private category.
    const bad = await coTeacher.rpc("save_questions_to_bank", { p_question_ids: qs!.map((q) => q.id), p_category_id: privateCat });
    expect(bad.error?.message).toContain("BANK_FORBIDDEN");
  });

  it("folders: sub-folders of one owner, unique per level, no loops, deleted together", async () => {
    const course = crypto.randomUUID();
    const ch1 = crypto.randomUUID();
    const deep = crypto.randomUUID();
    const r = await owner.from("question_bank_categories").insert([
      { id: course, owner_id: ids.owner, name: `MIS${run}` },
      { id: ch1, owner_id: ids.owner, name: "บทที่ 1", parent_id: course },
      { id: deep, owner_id: ids.owner, name: "ง่าย", parent_id: ch1 },
    ]);
    expect(r.error).toBeNull();
    // The same name is fine in another folder, not twice in one folder (any case).
    expect((await owner.from("question_bank_categories").insert({ owner_id: ids.owner, name: "ง่าย", parent_id: course })).error).toBeNull();
    const dup = await owner.from("question_bank_categories").insert({ owner_id: ids.owner, name: "บทที่ 1", parent_id: course });
    expect(dup.error?.message).toContain("sibling_name_key");
    // A name never holds "/" any more.
    const slash = await owner.from("question_bank_categories").insert({ owner_id: ids.owner, name: "a/b" });
    expect(slash.error?.message).toContain("name_no_slash");
    // Not inside itself or its own sub-folder.
    const loop = await owner.from("question_bank_categories").update({ parent_id: deep }).eq("id", course);
    expect(loop.error?.message).toContain("BANK_FOLDER_CYCLE");
    // Not inside someone else's folder, even a shared one.
    const other = await coTeacher.from("question_bank_categories").insert({ owner_id: ids.co, name: "x", parent_id: sharedCat });
    expect(other.error).not.toBeNull();
    // At most 10 levels.
    let parent = deep;
    let depthError = "";
    for (let level = 4; level <= 11; level++) {
      const id = crypto.randomUUID();
      const e = await owner.from("question_bank_categories").insert({ id, owner_id: ids.owner, name: `L${level}`, parent_id: parent });
      if (e.error) {
        depthError = `${level}:${e.error.message}`;
        break;
      }
      parent = id;
    }
    expect(depthError).toBe("11:BANK_FOLDER_DEPTH");
    // A folder with sub-folders cannot go alone; with them in one statement it can.
    expect((await owner.from("question_bank_categories").delete().eq("id", ch1)).error).not.toBeNull();
    const { data: all } = await owner.from("question_bank_categories").select("id, parent_id").eq("owner_id", ids.owner);
    const { subtreeIds } = await import("@/lib/bank/tree");
    const tree = subtreeIds((all ?? []).map((c) => ({ id: c.id, parentId: c.parent_id })), course);
    expect(tree.length).toBe(11);
    const gone = await owner.from("question_bank_categories").delete().in("id", tree).select("id");
    expect(gone.error).toBeNull();
    expect(gone.data).toHaveLength(11);
  });
});
