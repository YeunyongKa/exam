import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Folder, FolderOpen, Users } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { isUuid } from "@/lib/actions/helpers";
import { GENERAL_TYPES, PROGRAMMING_TYPES } from "@/lib/exam/logic";
import { Card, CardHeader } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { buttonClass } from "@/components/ui/button";
import { loadBankCategories } from "@/app/(app)/teacher/bank/data";
import { DrawFromBankForm, PickFromBankForm } from "@/app/(app)/teacher/bank/forms";
import { AddGroupForm } from "@/components/randomize-forms";
import { parseDifficulty } from "@/lib/exam/randomize";

/** Add questions from the question bank to an examination (pick, or draw at random). */
export default async function ExamFromBankPage({ params, searchParams }: PageProps<"/teacher/exams/[examId]/bank">) {
  const user = await requireRole("teacher", "admin");
  const { examId } = await params;
  if (!isUuid(examId)) notFound();
  const c = (await searchParams).c;
  const { dict } = await getDictionary();
  const L = dict.bank;
  const supabase = await createClient();

  const [{ data: exam }, { data: locked }, { categories }] = await Promise.all([
    supabase.from("examinations").select("id, title, examination_questions (bank_item_id)").eq("id", examId).maybeSingle(),
    supabase.rpc("examination_is_locked", { p_examination_id: examId }),
    loadBankCategories(supabase, user.id),
  ]);
  if (!exam) notFound();
  const isLocked = locked === true;
  const inExam = new Set(exam.examination_questions.map((q) => q.bank_item_id).filter(Boolean));
  const current = categories.find((x) => x.id === c) ?? categories[0] ?? null;

  // Questions of all categories, only ids/categories, to count what is left to draw.
  const [{ data: all }, { data: items }] = await Promise.all([
    categories.length
      ? supabase.from("question_bank_items").select("id, category_id").limit(10000)
      : Promise.resolve({ data: [] as { id: string; category_id: string }[] }),
    current
      ? supabase
          .from("question_bank_items")
          .select("id, title, question_type, max_score, tags, difficulty")
          .eq("category_id", current.id)
          .order("created_at")
          .limit(500)
      : Promise.resolve({ data: [] }),
  ]);
  const available = new Map<string, number>();
  for (const it of all ?? []) {
    if (!inExam.has(it.id)) available.set(it.category_id, (available.get(it.category_id) ?? 0) + 1);
  }

  return (
    <div className="space-y-6">
      <Link href={`/teacher/exams/${examId}`} className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {exam.title}
      </Link>
      <h1 className="text-2xl font-semibold">{L.addFromBank}</h1>
      {isLocked ? <Alert>{L.locked}</Alert> : null}
      <p className="text-sm text-slate-600">{L.copyNote}</p>

      {categories.length === 0 ? (
        <Card>
          <div className="space-y-3 p-5">
            <p className="text-sm text-slate-600">{L.noCategories}</p>
            <Link href="/teacher/bank/import" className={buttonClass("primary")}>
              {L.importGift}
            </Link>
          </div>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader title={L.pickTitle} />
            <div className="grid gap-4 p-5 lg:grid-cols-[260px_1fr]">
              <nav className="space-y-0.5">
                {categories.map((x) => (
                  <Link
                    key={x.id}
                    href={`/teacher/exams/${examId}/bank?c=${x.id}`}
                    className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-sm ${
                      current?.id === x.id ? "bg-brand-700 text-white" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {x.courseId ? (
                      <Users className="size-4 shrink-0" aria-hidden />
                    ) : current?.id === x.id ? (
                      <FolderOpen className="size-4 shrink-0" aria-hidden />
                    ) : (
                      <Folder className="size-4 shrink-0" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 break-words">{x.name}</span>
                    <span className="text-xs tabular-nums opacity-80">{x.count}</span>
                  </Link>
                ))}
              </nav>
              <div className="space-y-2">
                <p className="text-sm text-slate-600">{L.pickHint}</p>
                <p className="text-sm text-slate-600">{dict.randomize.pickHintA}</p>
                {items && items.length > 0 ? (
                  <PickFromBankForm
                    key={current?.id}
                    examId={examId}
                    items={items.map((i) => ({
                      id: i.id,
                      title: i.title,
                      type: i.question_type,
                      typeLabel: dict.logic.typeShort[i.question_type],
                      maxScore: Number(i.max_score),
                      tags: i.tags,
                      inExam: inExam.has(i.id),
                      difficulty: parseDifficulty(i.difficulty),
                    }))}
                    disabled={isLocked}
                    labels={L}
                    pointsLabel={dict.questions.points}
                    levelLabels={dict.randomize}
                    errors={dict.errors}
                  />
                ) : (
                  <p className="text-sm text-slate-500">{L.none}</p>
                )}
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title={L.drawTitle} />
            <div className="space-y-3 p-5">
              <p className="text-sm text-slate-600">{L.drawHint}</p>
              <DrawFromBankForm
                examId={examId}
                categories={categories.map((x) => ({ id: x.id, name: x.name, available: available.get(x.id) ?? 0 }))}
                types={[...GENERAL_TYPES, ...PROGRAMMING_TYPES].map((x) => ({ value: x, label: dict.logic.typeShort[x] }))}
                disabled={isLocked}
                labels={L}
                levelLabels={dict.randomize}
                errors={dict.errors}
              />
            </div>
          </Card>

          <Card>
            <CardHeader title={dict.randomize.groupTitle} />
            <div className="space-y-3 p-5" id="group">
              <p className="text-sm text-slate-600">{dict.randomize.modeBHint}</p>
              <p className="text-sm text-slate-600">{dict.randomize.groupHint}</p>
              <AddGroupForm
                examId={examId}
                categories={categories.map((x) => ({ id: x.id, name: x.name, available: available.get(x.id) ?? 0 }))}
                types={[...GENERAL_TYPES, ...PROGRAMMING_TYPES].map((x) => ({ value: x, label: dict.logic.typeShort[x] }))}
                disabled={isLocked}
                labels={dict.randomize}
                bankLabels={L}
                errors={dict.errors}
              />
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
