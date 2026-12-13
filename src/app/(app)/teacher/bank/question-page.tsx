import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Trash2 } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { isUuid } from "@/lib/actions/helpers";
import { deleteBankItem, saveBankQuestion } from "@/lib/actions/bank";
import { authoringFromStored, GENERAL_TYPES, isLogicType, PROGRAMMING_TYPES, type LogicType } from "@/lib/exam/logic";
import { Card, CardHeader } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { Markdown } from "@/components/markdown";
import { ActionButton } from "@/components/forms";
import { LogicQuestionForm } from "@/app/(app)/teacher/exams/[examId]/questions/logic-question-form";
import { BankDetailsForm } from "./forms";
import { loadBankCategories } from "./data";
import { parseDifficulty } from "@/lib/exam/randomize";

/** Shared by /teacher/bank/new and /teacher/bank/[itemId]. */
export async function BankQuestionPage({
  itemId,
  newType = "multiple_choice",
  newCategory,
}: {
  itemId?: string;
  newType?: LogicType;
  newCategory?: string;
}) {
  const user = await requireRole("teacher", "admin");
  if (itemId !== undefined && !isUuid(itemId)) notFound();
  const { dict } = await getDictionary();
  const L = dict.bank;
  const supabase = await createClient();

  const [{ categories }, { data: item }, { data: langs }] = await Promise.all([
    loadBankCategories(supabase, user.id),
    itemId
      ? supabase.from("question_bank_items").select("*").eq("id", itemId).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from("programming_languages").select("name, sort_order").eq("is_enabled", true).order("sort_order"),
  ]);
  if (itemId && !item) notFound();
  const categoryId = item?.category_id ?? (categories.find((c) => c.id === newCategory) ?? categories.find((c) => c.mine))?.id;
  if (!categoryId) notFound();
  const category = categories.find((c) => c.id === categoryId);

  const type = item ? item.question_type : newType;
  const logicType = isLogicType(type) ? type : null;
  const stored = logicType && item ? authoringFromStored(logicType, item.content, item.answer_key) : null;
  const confirm = { prompt: dict.common.confirm, yes: dict.common.yes, cancel: dict.common.cancel };
  const typeLink = (qt: LogicType) => (
    <Link
      key={qt}
      href={`/teacher/bank/new?c=${categoryId}&type=${qt}`}
      role="tab"
      aria-selected={qt === type}
      className={`rounded-md border px-3 py-1.5 text-sm ${
        qt === type ? "border-brand-700 bg-brand-700 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
      }`}
    >
      {dict.logic.types[qt]}
    </Link>
  );

  return (
    <div className="space-y-6">
      <Link href={`/teacher/bank?c=${categoryId}`} className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {L.backToBank}
        {category ? `: ${category.name}` : ""}
      </Link>

      <Card>
        <CardHeader
          title={item ? `${L.editQuestion}: ${item.title}` : L.newQuestion}
          action={
            item ? (
              <ActionButton
                action={deleteBankItem}
                fields={{ bankItemId: item.id, redirect: "bank" }}
                label={L.deleteQuestion}
                icon={<Trash2 className="size-4" aria-hidden />}
                variant="ghost"
                size="sm"
                confirm={confirm}
                errors={dict.errors}
              />
            ) : null
          }
        />
        <div className="space-y-4 p-5">
          {item ? (
            <p className="text-sm text-slate-600">
              {dict.logic.typeLabel}: <span className="font-medium text-slate-900">{dict.logic.types[type]}</span> ·{" "}
              {L.source[item.source as keyof typeof L.source] ?? item.source}
            </p>
          ) : (
            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">{dict.logic.typeLabel}</p>
              <div className="flex flex-wrap gap-2" role="tablist">
                {GENERAL_TYPES.map(typeLink)}
              </div>
              <div className="flex flex-wrap gap-2" role="tablist">
                {PROGRAMMING_TYPES.filter((x): x is Exclude<typeof x, "code"> => x !== "code").map(typeLink)}
              </div>
            </div>
          )}
          {logicType ? (
            <LogicQuestionForm
              key={logicType}
              examId={null}
              type={logicType}
              action={saveBankQuestion}
              hidden={item ? { bankItemId: item.id } : { categoryId }}
              defaultMaxScore={1}
              question={
                item && stored
                  ? {
                      id: item.id,
                      title: item.title,
                      description: item.description,
                      maxScore: Number(item.max_score),
                      scoringMode: item.scoring_mode,
                      comparisonMode: item.comparison_mode,
                      ...stored,
                    }
                  : undefined
              }
              languageNames={(langs ?? []).map((l) => l.name)}
              locked={false}
              labels={dict.questions}
              logicLabels={dict.logic}
              errors={dict.errors}
              difficulty={item ? undefined : { value: null, labels: dict.randomize }}
            />
          ) : item ? (
            <div className="space-y-3">
              <Alert tone="info">{L.codeReadOnly}</Alert>
              <p className="font-medium">{item.title}</p>
              <Markdown>{item.description}</Markdown>
              <p className="text-sm text-slate-600">
                {t(dict.questions.points, { n: Number(item.max_score) })} ·{" "}
                {t(dict.questions.testCases, {
                  n: Array.isArray(item.test_cases) ? item.test_cases.length : 0,
                  hidden: Array.isArray(item.test_cases)
                    ? item.test_cases.filter((c) => (c as { is_hidden?: boolean })?.is_hidden !== false).length
                    : 0,
                })}
              </p>
            </div>
          ) : null}
        </div>
      </Card>

      {item ? (
        <Card>
          <CardHeader title={L.details} />
          <div className="p-5">
            <BankDetailsForm
              itemId={item.id}
              categoryId={item.category_id}
              tags={item.tags}
              difficulty={parseDifficulty(item.difficulty)}
              levelLabels={dict.randomize}
              categories={categories.map((c) => ({ id: c.id, name: c.name }))}
              labels={L}
              errors={dict.errors}
            />
          </div>
        </Card>
      ) : null}
    </div>
  );
}
