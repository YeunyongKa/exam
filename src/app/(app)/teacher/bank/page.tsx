import Link from "next/link";
import { FileUp, Folder, FolderOpen, Pencil, Plus, Search, Trash2, Users } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { t } from "@/lib/i18n/dictionaries";
import { isUuid } from "@/lib/actions/helpers";
import { deleteBankItem, deleteCategory } from "@/lib/actions/bank";
import { GENERAL_TYPES, isLogicType, PROGRAMMING_TYPES } from "@/lib/exam/logic";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { ActionButton } from "@/components/forms";
import { CategoryForm } from "./forms";
import { loadBankCategories } from "./data";
import { DIFFICULTIES, isDifficulty } from "@/lib/exam/randomize";
import { DifficultyBadge } from "@/components/difficulty";
import { BankLevelForm } from "@/components/randomize-forms";

export default async function BankPage({ searchParams }: PageProps<"/teacher/bank">) {
  const user = await requireRole("teacher", "admin");
  const { dict } = await getDictionary();
  const L = dict.bank;
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  const categoryId = isUuid(one(sp.c)) ? one(sp.c) : "";
  const type = one(sp.type);
  const tag = one(sp.tag).trim().slice(0, 50);
  const q = one(sp.q).trim().slice(0, 100);
  const level = one(sp.level);

  const supabase = await createClient();
  const { categories, courses } = await loadBankCategories(supabase, user.id);
  const current = categories.find((c) => c.id === categoryId) ?? null;

  let query = supabase
    .from("question_bank_items")
    .select("id, title, description, question_type, max_score, tags, source, category_id, difficulty")
    .order("created_at", { ascending: true })
    .limit(300);
  if (current) query = query.eq("category_id", current.id);
  if (type === "code" || isLogicType(type)) query = query.eq("question_type", type);
  if (tag) query = query.contains("tags", [tag]);
  if (isDifficulty(level)) query = query.eq("difficulty", level);
  else if (level === "none") query = query.is("difficulty", null);
  if (q) {
    const like = `%${q.replace(/[%_\\,()]/g, " ")}%`;
    query = query.or(`title.ilike.${like},description.ilike.${like}`);
  }
  const { data: items } = categories.length > 0 ? await query : { data: [] };
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const filtered = Boolean(type || tag || q || level);
  const confirm = { prompt: dict.common.confirm, yes: dict.common.yes, cancel: dict.common.cancel };
  const link = (c: string) => `/teacher/bank?c=${c}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{L.title}</h1>
          <p className="max-w-3xl text-sm text-slate-600">{L.intro}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/teacher/bank/import" className={buttonClass("primary")} data-testid="gift-import-link">
            <FileUp className="size-4" aria-hidden />
            {L.importGift}
          </Link>
          {categories.length > 0 ? (
            <Link
              href={`/teacher/bank/new${current ? `?c=${current.id}` : ""}`}
              className={buttonClass("secondary")}
            >
              <Plus className="size-4" aria-hidden />
              {L.newQuestion}
            </Link>
          ) : null}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
        <div className="space-y-6">
          <Card>
            <CardHeader title={L.categories} />
            <nav className="p-2">
              <Link
                href="/teacher/bank"
                className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-sm ${
                  !current ? "bg-brand-700 text-white" : "text-slate-700 hover:bg-slate-50"
                }`}
              >
                <FolderOpen className="size-4" aria-hidden />
                <span className="flex-1">{L.allCategories}</span>
              </Link>
              {categories.map((c) => (
                <Link
                  key={c.id}
                  href={link(c.id)}
                  className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-sm ${
                    current?.id === c.id ? "bg-brand-700 text-white" : "text-slate-700 hover:bg-slate-50"
                  }`}
                  data-testid="bank-category"
                >
                  {c.courseId ? <Users className="size-4 shrink-0" aria-hidden /> : <Folder className="size-4 shrink-0" aria-hidden />}
                  <span className="min-w-0 flex-1 break-words">{c.name}</span>
                  <span className="text-xs tabular-nums opacity-80">{c.count}</span>
                </Link>
              ))}
              {categories.length === 0 ? <p className="px-3 py-2 text-sm text-slate-500">{L.noCategories}</p> : null}
            </nav>
          </Card>
          <Card>
            <CardHeader title={L.newCategory} />
            <div className="p-4">
              <CategoryForm courses={courses} labels={L} errors={dict.errors} />
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          {current ? (
            <Card>
              <CardHeader
                title={current.name}
                action={
                  <span className="flex flex-wrap items-center gap-2">
                    {current.courseLabel ? <Badge tone="blue">{t(L.shared, { course: current.courseLabel })}</Badge> : null}
                    {!current.mine && current.ownerName ? <Badge>{t(L.sharedBy, { name: current.ownerName })}</Badge> : null}
                  </span>
                }
              />
              {current.mine ? (
                <details className="p-4">
                  <summary className="cursor-pointer text-sm font-medium text-brand-700">{L.categorySettings}</summary>
                  <div className="mt-3 space-y-4">
                    <CategoryForm
                      key={current.id}
                      category={{ id: current.id, name: current.name, courseId: current.courseId }}
                      courses={courses}
                      labels={L}
                      errors={dict.errors}
                    />
                    <ActionButton
                      action={deleteCategory}
                      fields={{ categoryId: current.id }}
                      label={L.deleteCategory}
                      icon={<Trash2 className="size-4" aria-hidden />}
                      variant="danger"
                      size="sm"
                      confirm={confirm}
                      errors={dict.errors}
                    />
                  </div>
                </details>
              ) : null}
            </Card>
          ) : null}

          <Card>
            <CardHeader title={`${L.questions} (${items?.length ?? 0})`} />
            <form className="flex flex-wrap items-end gap-2 border-b border-slate-100 px-5 py-3" role="search">
              {current ? <input type="hidden" name="c" value={current.id} /> : null}
              <div className="min-w-48 flex-1">
                <Input name="q" defaultValue={q} placeholder={L.search} aria-label={L.search} />
              </div>
              <Select name="type" defaultValue={type} aria-label={L.drawType} className="!w-auto">
                <option value="">{L.filterType}</option>
                {[...GENERAL_TYPES, ...PROGRAMMING_TYPES].map((x) => (
                  <option key={x} value={x}>
                    {dict.logic.typeShort[x]}
                  </option>
                ))}
              </Select>
              <Select name="level" defaultValue={level} aria-label={dict.randomize.difficulty} className="!w-auto">
                <option value="">{dict.randomize.filterLevel}</option>
                {DIFFICULTIES.map((d) => (
                  <option key={d} value={d}>
                    {dict.randomize.levels[d]}
                  </option>
                ))}
                <option value="none">{dict.randomize.noLevel}</option>
              </Select>
              <div className="w-36">
                <Input name="tag" defaultValue={tag} placeholder={L.filterTag} aria-label={L.filterTag} />
              </div>
              <button type="submit" className={buttonClass("secondary", "!py-2")}>
                <Search className="size-4" aria-hidden />
                {L.filter}
              </button>
              {filtered ? (
                <Link href={current ? link(current.id) : "/teacher/bank"} className="px-2 py-2 text-sm text-brand-700 hover:underline">
                  {L.clear}
                </Link>
              ) : null}
            </form>
            {categories.length > 0 ? <BankLevelForm
                formId="bank-level"
                labels={dict.randomize}
                errors={dict.errors}
                categories={categories.map((c) => ({ id: c.id, name: c.name }))}
                moveLabels={{ moveTo: L.moveTo, moveButton: L.moveButton, moved: L.moved }}
              /> : null}
            {items && items.length > 0 ? (
              <ol className="divide-y divide-slate-100">
                {items.map((it, i) => (
                  <li key={it.id} className="flex flex-wrap items-start gap-3 px-5 py-3" data-testid="bank-item">
                    <input
                      type="checkbox"
                      name="itemId"
                      value={it.id}
                      form="bank-level"
                      className="mt-1 size-4 rounded border-slate-300"
                      aria-label={it.title}
                    />
                    <span className="w-6 pt-0.5 text-right font-semibold tabular-nums text-slate-500">{i + 1}.</span>
                    <div className="min-w-0 flex-1">
                      <Link href={`/teacher/bank/${it.id}`} className="font-medium hover:underline">
                        {it.title}
                      </Link>
                      {it.description && it.description !== it.title ? (
                        <p className="line-clamp-2 text-sm text-slate-600">{it.description.replace(/\\_/g, "_")}</p>
                      ) : null}
                      <p className="mt-0.5 text-xs text-slate-500">
                        {isDifficulty(it.difficulty) ? (
                          <DifficultyBadge level={it.difficulty} labels={dict.randomize} className="mr-1.5" />
                        ) : null}
                        <span className="text-violet-700">{dict.logic.typeShort[it.question_type]}</span> ·{" "}
                        {t(dict.questions.points, { n: Number(it.max_score) })}
                        {!current ? ` · ${categoryName.get(it.category_id) ?? ""}` : ""}
                        {" · "}
                        {L.source[it.source as keyof typeof L.source] ?? it.source}
                        {it.tags.map((x) => (
                          <Link
                            key={x}
                            href={`/teacher/bank?${current ? `c=${current.id}&` : ""}tag=${encodeURIComponent(x)}`}
                            className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-800 hover:bg-emerald-100"
                          >
                            #{x}
                          </Link>
                        ))}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Link
                        href={`/teacher/bank/${it.id}`}
                        className={buttonClass("ghost", "!px-2 !py-1")}
                        aria-label={L.editQuestion}
                        title={L.editQuestion}
                      >
                        <Pencil className="size-4" aria-hidden />
                      </Link>
                      <ActionButton
                        action={deleteBankItem}
                        fields={{ bankItemId: it.id }}
                        label=""
                        icon={<Trash2 className="size-4" aria-hidden />}
                        title={L.deleteQuestion}
                        variant="ghost"
                        size="sm"
                        confirm={confirm}
                        errors={dict.errors}
                      />
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="px-5 py-6 text-sm text-slate-500">
                {categories.length === 0 ? L.noCategories : filtered ? L.noMatch : L.none}
              </p>
            )}
          </Card>
          <p className="text-xs text-slate-500">{L.copyNote}</p>
        </div>
      </div>
    </div>
  );
}
