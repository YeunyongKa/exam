"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/types/database";
import { parseGift, GIFT_MAX_TEXT } from "@/lib/bank/gift";
import { parseTags, MAX_CATEGORY_NAME } from "@/lib/bank/tags";
import { MAX_FOLDER_DEPTH, splitPath, subtreeIds } from "@/lib/bank/tree";
import { buildLogicQuestion, isLogicType, type LogicType } from "@/lib/exam/logic";
import { parseLogicQuestionForm } from "@/lib/exam/logic-form";
import { isDifficulty, parseDifficulty } from "@/lib/exam/randomize";
import { dbErrorState, formText, isUuid, staffGuard, type FormState } from "./helpers";

type Supabase = Awaited<ReturnType<typeof createClient>>;

type OwnFolder = { id: string; name: string; parent_id: string | null; course_id: string | null };

async function ownFolders(supabase: Supabase, userId: string) {
  return supabase.from("question_bank_categories").select("id, name, parent_id, course_id").eq("owner_id", userId);
}

/**
 * The caller's own folder at this path ("MIS/บทที่ 2"), below `parentId` (or
 * at the top), creating the missing folders on the way. A new folder is shared
 * like the folder above it; a new top folder with `courseId`.
 */
async function ensureFolderPath(
  supabase: Supabase,
  userId: string,
  rawPath: string,
  { parentId = null, courseId = null }: { parentId?: string | null; courseId?: string | null } = {},
): Promise<{ id: string; created: boolean } | { error: FormState }> {
  const parts = splitPath(rawPath, MAX_CATEGORY_NAME);
  if (parts.length === 0) return { error: { error: "bank_no_category" } };
  const { data, error } = await ownFolders(supabase, userId);
  if (error) return { error: dbErrorState(error, "bank.categories") };
  const mine: OwnFolder[] = data ?? [];
  let parent: OwnFolder | null = null;
  if (parentId) {
    parent = mine.find((c) => c.id === parentId) ?? null;
    if (!parent) return { error: { error: "forbidden" } };
  }
  let created = false;
  for (const part of parts) {
    const found = mine.find(
      (c) => c.parent_id === (parent?.id ?? null) && c.name.toLowerCase() === part.toLowerCase(),
    );
    if (found) {
      parent = found;
      created = false;
      continue;
    }
    const row: OwnFolder = {
      id: crypto.randomUUID(),
      name: part,
      parent_id: parent?.id ?? null,
      course_id: parent ? parent.course_id : courseId,
    };
    const { error: e } = await supabase.from("question_bank_categories").insert({ ...row, owner_id: userId });
    if (e) return { error: dbErrorState(e, "bank.category_create") };
    mine.push(row);
    parent = row;
    created = true;
  }
  return { id: parent!.id, created };
}

/** The caller's own folder at this path (any case), created when missing. */
async function ownCategory(supabase: Supabase, userId: string, rawPath: string) {
  const r = await ensureFolderPath(supabase, userId, rawPath);
  return "error" in r ? r : { id: r.id };
}

/** A category picked from the list, or a new one typed next to it. */
async function pickedCategory(supabase: Supabase, userId: string, formData: FormData) {
  const picked = formData.get("categoryId");
  const typed = formText(formData, "newCategory");
  if (typed.trim()) return ownCategory(supabase, userId, typed);
  if (isUuid(picked)) return { id: picked };
  return { error: { error: "bank_no_category" } as FormState };
}

const courseOrNull = (v: FormDataEntryValue | null) => (isUuid(v) ? v : null);

/** Levels from `id` down to its deepest sub-folder (1 = no sub-folders). */
function subtreeHeight(rows: { id: string; parent_id: string | null }[], id: string): number {
  const kids = rows.filter((r) => r.parent_id === id);
  return 1 + Math.max(0, ...kids.map((k) => subtreeHeight(rows, k.id)));
}

function depthOf(rows: { id: string; parent_id: string | null }[], id: string | null): number {
  let d = 0;
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (let cur = id; cur && d <= MAX_FOLDER_DEPTH; cur = byId.get(cur)?.parent_id ?? null) d++;
  return d;
}

const asTree = (rows: OwnFolder[]) => rows.map((r) => ({ id: r.id, parentId: r.parent_id }));

// -----------------------------------------------------------------------------
// Categories (folders and sub-folders)
// -----------------------------------------------------------------------------
/** New folder: at the top, or inside `parentId`. "A/B" makes A and B inside it. */
export async function createCategory(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const raw = formText(formData, "name");
  if (splitPath(raw).length === 0) return { fields: { name: "required" } };
  const parent = formData.get("parentId");
  const parentId = isUuid(parent) ? parent : null;
  const supabase = await createClient();
  const r = await ensureFolderPath(supabase, g.user.id, raw, {
    parentId,
    courseId: courseOrNull(formData.get("courseId")),
  });
  if ("error" in r) return r.error;
  if (!r.created) return { fields: { name: "bank_folder_exists" } };
  revalidatePath("/teacher/bank", "layout");
  redirect(`/teacher/bank?c=${r.id}`);
}

/** Name, place (folder above) and sharing of a folder; sharing applies to its sub-folders too. */
export async function updateCategory(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const id = formData.get("categoryId");
  if (!isUuid(id)) return { error: "forbidden" };
  const raw = formText(formData, "name");
  if (raw.includes("/")) return { fields: { name: "bank_folder_slash" } };
  const name = splitPath(raw, MAX_CATEGORY_NAME)[0];
  if (!name) return { fields: { name: "required" } };
  const parent = formData.get("parentId");
  const parentId = isUuid(parent) ? parent : null;
  const courseId = courseOrNull(formData.get("courseId"));

  const supabase = await createClient();
  const { data: mine, error: e } = await ownFolders(supabase, g.user.id);
  if (e) return dbErrorState(e, "bank.categories");
  const rows = mine ?? [];
  const self = rows.find((r) => r.id === id);
  if (!self) return { error: "forbidden" };
  const subtree = subtreeIds(asTree(rows), id);
  if (parentId) {
    if (subtree.includes(parentId)) return { fields: { parentId: "bank_folder_cycle" } };
    if (!rows.some((r) => r.id === parentId)) return { error: "forbidden" };
    if (depthOf(rows, parentId) + subtreeHeight(rows, id) > MAX_FOLDER_DEPTH) {
      return { fields: { parentId: "bank_folder_depth" } };
    }
  }

  const { error } = await supabase
    .from("question_bank_categories")
    .update({ name, parent_id: parentId, course_id: courseId })
    .eq("id", id);
  if (error) return dbErrorState(error, "bank.category_update");
  const below = subtree.filter((x) => x !== id);
  if (below.length > 0) {
    const { error: e2 } = await supabase
      .from("question_bank_categories")
      .update({ course_id: courseId })
      .in("id", below);
    if (e2) return dbErrorState(e2, "bank.category_update");
  }
  revalidatePath("/teacher/bank", "layout");
  return { ok: true, nonce: Date.now() };
}

/** Deletes a folder with its sub-folders, only when none of them holds a question. */
export async function deleteCategory(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const id = formData.get("categoryId");
  if (!isUuid(id)) return { error: "forbidden" };
  const supabase = await createClient();
  const { data: mine, error: e } = await ownFolders(supabase, g.user.id);
  if (e) return dbErrorState(e, "bank.categories");
  const rows = mine ?? [];
  const self = rows.find((r) => r.id === id);
  if (!self) return { error: "forbidden" };
  const subtree = subtreeIds(asTree(rows), id);
  // Never delete questions by accident: every folder in it must be empty.
  const { count } = await supabase
    .from("question_bank_items")
    .select("id", { count: "exact", head: true })
    .in("category_id", subtree);
  if ((count ?? 0) > 0) return { error: "bank_category_not_empty" };
  // One statement, so the folders below go together with this one.
  const { data, error } = await supabase.from("question_bank_categories").delete().in("id", subtree).select("id");
  if (error) return dbErrorState(error, "bank.category_delete");
  if (!data?.length) return { error: "forbidden" };
  revalidatePath("/teacher/bank", "layout");
  redirect(self.parent_id ? `/teacher/bank?c=${self.parent_id}` : "/teacher/bank");
}

// -----------------------------------------------------------------------------
// Questions in the bank
// -----------------------------------------------------------------------------
/** New or edited bank question of any type answered without running code. */
export async function saveBankQuestion(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const itemId = formData.get("bankItemId");
  const categoryId = formData.get("categoryId");
  if (itemId ? !isUuid(itemId) : !isUuid(categoryId)) return { error: "forbidden" };
  const form = parseLogicQuestionForm(formData);
  if (!form.ok) return form.state;
  const { v, built } = form;
  const columns = {
    title: v.title,
    description: v.description,
    max_score: v.maxScore,
    scoring_mode: v.scoringMode,
    comparison_mode: v.comparisonMode,
    content: built.content as NonNullable<Json>,
    answer_key: built.answerKey as NonNullable<Json>,
  };

  const supabase = await createClient();
  if (typeof itemId === "string" && itemId) {
    const { data, error } = await supabase
      .from("question_bank_items")
      .update(columns)
      .eq("id", itemId)
      .eq("question_type", v.questionType)
      .select("id");
    if (error) return dbErrorState(error, "bank.update");
    if (!data?.length) return { error: "forbidden" };
    revalidatePath("/teacher/bank", "layout");
    return { ok: true, nonce: Date.now() };
  }
  const id = crypto.randomUUID();
  const { error } = await supabase.from("question_bank_items").insert({
    id,
    category_id: categoryId as string,
    created_by: g.user.id,
    question_type: v.questionType,
    tags: parseTags(formText(formData, "tags")),
    difficulty: parseDifficulty(formData.get("difficulty")),
    source: "manual",
    ...columns,
  });
  if (error) return dbErrorState(error, "bank.create");
  revalidatePath("/teacher/bank");
  redirect(`/teacher/bank/${id}`);
}

/** Category and tags of a bank question (any type). */
export async function saveBankDetails(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const itemId = formData.get("bankItemId");
  const categoryId = formData.get("categoryId");
  if (!isUuid(itemId) || !isUuid(categoryId)) return { error: "forbidden" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("question_bank_items")
    .update({
      category_id: categoryId,
      tags: parseTags(formText(formData, "tags")),
      difficulty: parseDifficulty(formData.get("difficulty")),
    })
    .eq("id", itemId)
    .select("id");
  if (error) return dbErrorState(error, "bank.details");
  if (!data?.length) return { error: "forbidden" };
  revalidatePath("/teacher/bank", "layout");
  return { ok: true, nonce: Date.now() };
}

/** Moves the ticked bank questions to another category. */
export async function moveBankItems(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const ids = [...new Set(formData.getAll("itemId").map(String).filter(isUuid))];
  if (ids.length === 0) return { error: "bank_nothing_selected" };
  if (ids.length > 500) return { error: "bank_too_many" };
  const categoryId = formData.get("categoryId");
  if (!isUuid(categoryId)) return { error: "bank_pick_target" };
  const supabase = await createClient();
  // RLS: the questions and the new category must both be ones the teacher can use.
  const { data, error } = await supabase
    .from("question_bank_items")
    .update({ category_id: categoryId })
    .in("id", ids)
    .select("id");
  if (error) return dbErrorState(error, "bank.move");
  revalidatePath("/teacher/bank", "layout");
  return { ok: true, nonce: Date.now(), info: { updated: data?.length ?? 0 } };
}

export async function deleteBankItem(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const itemId = formData.get("bankItemId");
  if (!isUuid(itemId)) return { error: "forbidden" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("question_bank_items").delete().eq("id", itemId).select("category_id");
  if (error) return dbErrorState(error, "bank.delete");
  if (!data?.length) return { error: "forbidden" };
  revalidatePath("/teacher/bank", "layout");
  if (formData.get("redirect") === "bank") redirect(`/teacher/bank?c=${data[0].category_id}`);
  return { ok: true, nonce: Date.now() };
}

// -----------------------------------------------------------------------------
// Moodle GIFT import
// -----------------------------------------------------------------------------
/**
 * Imports the chosen questions of a GIFT file. The file is parsed again here
 * (the preview in the browser is only for the teacher), and every question is
 * checked with the same rules as the question form.
 */
export async function importGift(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const text = formText(formData, "gift");
  if (text.length > GIFT_MAX_TEXT) return { error: "gift_too_big" };
  const selected = new Set(
    formText(formData, "selected")
      .split(",")
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0),
  );
  const maxScore = Number(formText(formData, "maxScore") || "1");
  if (!Number.isFinite(maxScore) || maxScore < 0 || maxScore > 999999 || Math.round(maxScore * 100) !== maxScore * 100) {
    return { fields: { maxScore: "invalid_number" } };
  }
  const tags = parseTags(formText(formData, "tags"));
  const difficulty = parseDifficulty(formData.get("difficulty"));
  const useFile = formText(formData, "where") !== "one";

  const parsed = parseGift(text);
  const chosen = parsed.questions.filter((q) => q.status === "ok" && q.authoring && selected.has(q.index));
  if (chosen.length === 0) return { error: selected.size ? "gift_empty" : "bank_nothing_selected" };

  const supabase = await createClient();
  // Where each question goes.
  const categoryIds = new Map<string, string>();
  let fallback: string | null = null;
  const fallbackCategory = async () => {
    if (fallback) return { id: fallback };
    const r = await pickedCategory(supabase, g.user.id, formData);
    if ("id" in r) fallback = r.id;
    return r;
  };

  const rows = [];
  for (const q of chosen) {
    let categoryId: string;
    if (useFile && q.category) {
      if (!categoryIds.has(q.category)) {
        const r = await ownCategory(supabase, g.user.id, q.category);
        if ("error" in r) return r.error;
        categoryIds.set(q.category, r.id);
      }
      categoryId = categoryIds.get(q.category)!;
    } else {
      const r = await fallbackCategory();
      if ("error" in r) return r.error;
      categoryId = r.id;
    }
    const built = buildLogicQuestion(q.authoring!);
    if (!built.ok) continue;
    rows.push({
      category_id: categoryId,
      created_by: g.user.id,
      question_type: q.authoring!.type,
      title: q.title,
      description: q.description.slice(0, 50000),
      content: built.content as NonNullable<Json>,
      answer_key: built.answerKey as NonNullable<Json>,
      max_score: maxScore,
      scoring_mode: "partial" as const,
      tags,
      // A level in the file's category wins; the picker is for the rest.
      difficulty: q.difficulty ?? difficulty,
      source: "gift",
    });
  }

  for (let i = 0; i < rows.length; i += 100) {
    const { error } = await supabase.from("question_bank_items").insert(rows.slice(i, i + 100));
    if (error) return { ...dbErrorState(error, "bank.import"), info: { imported: i } };
  }
  revalidatePath("/teacher/bank");
  const first = rows[0]?.category_id;
  return { ok: true, nonce: Date.now(), info: { imported: rows.length, category: first ?? "" } };
}

// -----------------------------------------------------------------------------
// Bank ↔ examination
// -----------------------------------------------------------------------------
function idList(formData: FormData, key: string): string[] {
  return [...new Set(formData.getAll(key).map(String).filter(isUuid))];
}

export async function copyBankItemsToExam(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  if (!isUuid(examId)) return { error: "forbidden" };
  const ids = idList(formData, "itemId");
  if (ids.length === 0) return { error: "bank_nothing_selected" };
  if (ids.length > 500) return { error: "bank_too_many" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("copy_bank_items_to_exam", { p_examination_id: examId, p_item_ids: ids });
  if (error) return dbErrorState(error, "bank.copy");
  revalidatePath(`/teacher/exams/${examId}`, "layout");
  return { ok: true, nonce: Date.now(), info: { added: data ?? 0 } };
}

export async function drawBankItemsToExam(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  if (!isUuid(examId)) return { error: "forbidden" };
  const categories = idList(formData, "categoryId");
  if (categories.length === 0) return { error: "bank_no_category" };
  const count = Number(formText(formData, "count"));
  if (!Number.isInteger(count) || count < 1 || count > 200) return { fields: { count: "bank_count_range" } };
  const type = formText(formData, "type");
  const types = isLogicType(type) || type === "code" ? [type as LogicType | "code"] : undefined;
  const tag = parseTags(formText(formData, "tag"))[0];
  const level = formText(formData, "difficulty");
  const difficulty = isDifficulty(level) || level === "none" ? level : undefined;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("draw_bank_items_to_exam", {
    p_examination_id: examId,
    p_category_ids: categories,
    p_count: count,
    ...(types ? { p_types: types } : {}),
    ...(tag ? { p_tag: tag } : {}),
    ...(difficulty ? { p_difficulty: difficulty } : {}),
  });
  if (error) return dbErrorState(error, "bank.draw");
  if (!data) return { error: "bank_none_drawn" };
  revalidatePath(`/teacher/exams/${examId}`, "layout");
  return { ok: true, nonce: Date.now(), info: { added: data, wanted: count } };
}

export async function saveExamQuestionsToBank(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const examId = formData.get("examId");
  if (!isUuid(examId)) return { error: "forbidden" };
  const ids = idList(formData, "questionId");
  if (ids.length === 0) return { error: "bank_nothing_selected" };
  const supabase = await createClient();
  const category = await pickedCategory(supabase, g.user.id, formData);
  if ("error" in category) return category.error;
  const { data, error } = await supabase.rpc("save_questions_to_bank", {
    p_question_ids: ids,
    p_category_id: category.id,
  });
  if (error) return dbErrorState(error, "bank.save_from_exam");
  revalidatePath("/teacher/bank");
  return { ok: true, nonce: Date.now(), info: { saved: data ?? 0, category: category.id } };
}
