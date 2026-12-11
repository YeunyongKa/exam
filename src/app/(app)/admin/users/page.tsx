import Link from "next/link";
import { FileSpreadsheet, Search } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { userListQuerySchema } from "@/lib/validation/users";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, ROLE_TONE } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/field";
import { buttonClass } from "@/components/ui/button";
import { CreateUserForm } from "./create-user-form";
import { EditUserForm } from "./edit-user-form";

const PAGE_SIZE = 25;

/** Keeps only characters that are safe inside a PostgREST or() filter. */
function sanitizeSearch(q: string): string {
  return q.replace(/[^\p{L}\p{N}\s@._-]/gu, "").trim().slice(0, 100);
}

export default async function UsersPage({ searchParams }: PageProps<"/admin/users">) {
  const me = await requireRole("admin");
  const { dict } = await getDictionary();
  const query = userListQuerySchema.parse(await searchParams);
  const q = query.q ? sanitizeSearch(query.q) : "";

  const supabase = await createClient();
  let list = supabase
    .from("profiles")
    .select("id, role, full_name, email, student_id, staff_id, is_active, created_at", {
      count: "exact",
    })
    .order("role")
    .order("student_id", { nullsFirst: true })
    .order("full_name")
    .range((query.page - 1) * PAGE_SIZE, query.page * PAGE_SIZE - 1);
  if (query.role) list = list.eq("role", query.role);
  if (q) {
    const p = `*${q}*`;
    list = list.or(
      `full_name.ilike.${p},email.ilike.${p},student_id.ilike.${p.toUpperCase()},staff_id.ilike.${p.toUpperCase()}`,
    );
  }
  const { data: users, count, error } = await list;
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const pageHref = (page: number) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (query.role) sp.set("role", query.role);
    sp.set("page", String(page));
    return `/admin/users?${sp}`;
  };

  const labels = {
    ...dict.users,
    roles: dict.roles,
    hint: dict.account.passwordHint,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{dict.users.title}</h1>
        <Link href="/admin/users/import" className={buttonClass("secondary")}>
          <FileSpreadsheet className="size-4" aria-hidden />
          {dict.importStudents.titleAdmin}
        </Link>
      </div>

      <Card>
        <CardHeader title={dict.users.create} />
        <div className="p-5">
          <CreateUserForm labels={labels} errors={dict.errors} />
        </div>
      </Card>

      <Card>
        <CardHeader
          title={`${dict.users.title} (${dict.users.total} ${total})`}
        />
        <form className="flex flex-wrap items-end gap-3 border-b border-slate-200 px-5 py-3" role="search">
          <div className="min-w-56 flex-1">
            <label htmlFor="q" className="sr-only">
              {dict.users.search}
            </label>
            <Input id="q" name="q" defaultValue={q} placeholder={dict.users.search} />
          </div>
          <div>
            <label htmlFor="role-filter" className="sr-only">
              {dict.users.role}
            </label>
            <Select id="role-filter" name="role" defaultValue={query.role ?? ""}>
              <option value="">{dict.users.allRoles}</option>
              <option value="student">{dict.roles.student}</option>
              <option value="teacher">{dict.roles.teacher}</option>
              <option value="admin">{dict.roles.admin}</option>
            </Select>
          </div>
          <button type="submit" className={buttonClass("secondary")}>
            <Search className="size-4" aria-hidden />
            {dict.users.filter}
          </button>
        </form>

        {error ? (
          <p className="px-5 py-6 text-sm text-red-700">{dict.errors.server}</p>
        ) : users && users.length > 0 ? (
          <ul className="divide-y divide-slate-100">
            {users.map((u) => (
              <li key={u.id} className="px-5 py-3">
                <details className="group">
                  <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="min-w-48 flex-1 font-medium">{u.full_name || "–"}</span>
                    <span className="w-32 font-mono text-sm text-slate-700">
                      {u.student_id ?? u.staff_id ?? ""}
                    </span>
                    <span className="min-w-56 text-sm text-slate-600">{u.email}</span>
                    <Badge tone={ROLE_TONE[u.role]}>{dict.roles[u.role]}</Badge>
                    <Badge tone={u.is_active ? "green" : "red"}>
                      {u.is_active ? dict.users.active : dict.users.inactive}
                    </Badge>
                    <span className="text-sm text-brand-700 group-open:hidden">{dict.users.edit}</span>
                  </summary>
                  <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-4">
                    <EditUserForm
                      user={{
                        id: u.id,
                        role: u.role,
                        fullName: u.full_name,
                        studentId: u.student_id ?? "",
                        staffId: u.staff_id ?? "",
                        isActive: u.is_active,
                      }}
                      isSelf={u.id === me.id}
                      labels={labels}
                      errors={dict.errors}
                    />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-6 text-sm text-slate-500">{dict.users.none}</p>
        )}

        {pages > 1 ? (
          <nav className="flex items-center justify-between border-t border-slate-200 px-5 py-3 text-sm" aria-label="Pagination">
            {query.page > 1 ? (
              <Link className="text-brand-700 hover:underline" href={pageHref(query.page - 1)}>
                {dict.users.prev}
              </Link>
            ) : (
              <span />
            )}
            <span className="text-slate-600">
              {dict.users.page} {query.page} / {pages}
            </span>
            {query.page < pages ? (
              <Link className="text-brand-700 hover:underline" href={pageHref(query.page + 1)}>
                {dict.users.next}
              </Link>
            ) : (
              <span />
            )}
          </nav>
        ) : null}
      </Card>
    </div>
  );
}
