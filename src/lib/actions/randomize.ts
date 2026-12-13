"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isLogicType, type LogicType } from "@/lib/exam/logic";
import { parseTags } from "@/lib/bank/tags";
import { isDifficulty, isQuestionOrder } from "@/lib/exam/randomize";
import { dbErrorState, formText, isUuid, staffGuard, type FormState } from "./helpers";

const examPath = (examId: string) => revalidatePath(`/teacher/exams/${examId}`, "layout");

/** How each student's questions are ordered (fixed / by level / shuffled). */
export async function saveQuestionOrder(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const order = formText(formData, "questionOrder");
  if (!isUuid(examId) || !isQuestionOrder(order)) return { error: "forbidden" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("examinations")
    .update({ question_order: order })
    .eq("id", examId)
    .select("id");
  if (error) return dbErrorState(error, "randomize.order");
  if (!data?.length) return { error: "forbidden" };
  examPath(examId);
  return { ok: true, nonce: Date.now() };
}

/** Mode B: every matching bank question becomes one group; each student gets N of them. */
export async function addBankGroupToExam(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  if (!isUuid(examId)) return { error: "forbidden" };
  const categories = [...new Set(formData.getAll("categoryId").map(String).filter(isUuid))];
  if (categories.length === 0) return { error: "bank_no_category" };
  const count = Number(formText(formData, "count"));
  if (!Number.isInteger(count) || count < 1 || count > 200) return { fields: { count: "bank_count_range" } };
  const type = formText(formData, "type");
  const types = isLogicType(type) || type === "code" ? [type as LogicType | "code"] : undefined;
  const tag = parseTags(formText(formData, "tag"))[0];
  const level = formText(formData, "difficulty");
  const difficulty = isDifficulty(level) || level === "none" ? level : undefined;
  const label = formText(formData, "label").trim().slice(0, 300);

  const supabase = await createClient();
  const { error } = await supabase.rpc("add_bank_group_to_exam", {
    p_examination_id: examId,
    p_category_ids: categories,
    p_draw_count: count,
    p_label: label,
    ...(types ? { p_types: types } : {}),
    ...(tag ? { p_tag: tag } : {}),
    ...(difficulty ? { p_difficulty: difficulty } : {}),
  });
  if (error) {
    const state = dbErrorState(error, "randomize.add_group");
    if (state.error === "bank_pool_too_small") return { ...state, info: { available: Number(error.details ?? 0) } };
    return state;
  }
  examPath(examId);
  return { ok: true, nonce: Date.now() };
}

/** How many questions of a group each student gets. */
export async function updateGroupCount(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const groupId = formData.get("groupId");
  if (!isUuid(examId) || !isUuid(groupId)) return { error: "forbidden" };
  const count = Number(formText(formData, "count"));
  if (!Number.isInteger(count) || count < 1 || count > 200) return { fields: { count: "bank_count_range" } };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("examination_question_groups")
    .update({ draw_count: count })
    .eq("id", groupId)
    .eq("examination_id", examId)
    .select("id");
  if (error) return dbErrorState(error, "randomize.group_count");
  if (!data?.length) return { error: "forbidden" };
  examPath(examId);
  return { ok: true, nonce: Date.now() };
}

/** Removes a group and the questions of its pool. */
export async function deleteGroup(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  const groupId = formData.get("groupId");
  if (!isUuid(examId) || !isUuid(groupId)) return { error: "forbidden" };
  const supabase = await createClient();
  // Questions first, so the content lock is checked on each of them.
  const { error: qe } = await supabase
    .from("examination_questions")
    .delete()
    .eq("examination_id", examId)
    .eq("draw_group_id", groupId);
  if (qe) return dbErrorState(qe, "randomize.group_questions");
  const { data, error } = await supabase
    .from("examination_question_groups")
    .delete()
    .eq("id", groupId)
    .eq("examination_id", examId)
    .select("id");
  if (error) return dbErrorState(error, "randomize.group_delete");
  if (!data?.length) return { error: "forbidden" };
  examPath(examId);
  return { ok: true, nonce: Date.now() };
}

/** Sets (or clears) the difficulty of the selected bank questions. */
export async function setBankDifficulty(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const ids = [...new Set(formData.getAll("itemId").map(String).filter(isUuid))];
  if (ids.length === 0) return { error: "bank_nothing_selected" };
  if (ids.length > 500) return { error: "bank_too_many" };
  const level = formText(formData, "difficulty");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("question_bank_items")
    .update({ difficulty: isDifficulty(level) ? level : null })
    .in("id", ids)
    .select("id");
  if (error) return dbErrorState(error, "randomize.bank_difficulty");
  revalidatePath("/teacher/bank", "layout");
  return { ok: true, nonce: Date.now(), info: { updated: data?.length ?? 0 } };
}
