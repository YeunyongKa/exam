import Link from "next/link";
import { GraduationCap, LogOut } from "lucide-react";
import { requireUser } from "@/lib/auth/dal";
import { ROLE_HOME } from "@/lib/auth/roles";
import { getDictionary } from "@/lib/i18n/server";
import { signOut } from "@/lib/actions/auth";
import { Badge, ROLE_TONE } from "@/components/ui/badge";
import { LocaleToggle } from "@/components/locale-toggle";
import { MainNav, type NavKey } from "@/components/main-nav";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const { dict, locale } = await getDictionary();

  const nav: { key: NavKey; href: string; label: string }[] = [
    { key: "dashboard", href: ROLE_HOME[user.role], label: dict.nav.dashboard },
    ...(user.role === "admin"
      ? [
          { key: "courses" as const, href: "/teacher", label: dict.nav.courses },
          { key: "users" as const, href: "/admin/users", label: dict.nav.users },
        ]
      : []),
    ...(user.role === "teacher" || user.role === "admin"
      ? [{ key: "bank" as const, href: "/teacher/bank", label: dict.nav.bank }]
      : []),
    { key: "account", href: "/account", label: dict.nav.account },
  ];

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-t-4 border-b border-t-brand-700 border-b-slate-200 bg-white shadow-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/" className="flex items-center gap-2 rounded-md bg-brand-700 px-2.5 py-1.5 font-semibold text-white hover:bg-brand-800">
            <GraduationCap className="size-6" aria-hidden />
            <span className="hidden sm:inline">{dict.appShort}</span>
          </Link>
          <MainNav items={nav} label="Main" />
          <div className="flex items-center gap-3">
            <div className="text-right leading-tight">
              <p className="text-sm font-medium text-slate-900">{user.fullName}</p>
              <p className="text-xs text-slate-500">
                {user.studentId ?? user.staffId ?? user.email}
              </p>
            </div>
            <Badge tone={ROLE_TONE[user.role]}>{dict.roles[user.role]}</Badge>
            <LocaleToggle locale={locale} label={dict.nav.language} />
            <form action={signOut}>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-red-700 ring-1 ring-inset ring-red-200 hover:bg-red-50"
              >
                <LogOut className="size-4" aria-hidden />
                <span className="sr-only sm:not-sr-only">{dict.nav.signOut}</span>
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
