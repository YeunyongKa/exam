import Link from "next/link";
import { BookOpen, GraduationCap, LayoutDashboard, LogOut, UserCog, Users } from "lucide-react";
import { requireUser } from "@/lib/auth/dal";
import { ROLE_HOME } from "@/lib/auth/roles";
import { getDictionary } from "@/lib/i18n/server";
import { signOut } from "@/lib/actions/auth";
import { Badge, ROLE_TONE } from "@/components/ui/badge";
import { LocaleToggle } from "@/components/locale-toggle";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const { dict, locale } = await getDictionary();

  const nav = [
    { href: ROLE_HOME[user.role], label: dict.nav.dashboard, icon: LayoutDashboard },
    ...(user.role === "admin"
      ? [
          { href: "/teacher", label: dict.nav.courses, icon: BookOpen },
          { href: "/admin/users", label: dict.nav.users, icon: Users },
        ]
      : []),
    { href: "/account", label: dict.nav.account, icon: UserCog },
  ];

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/" className="flex items-center gap-2 font-semibold text-brand-800">
            <GraduationCap className="size-6" aria-hidden />
            <span className="hidden sm:inline">{dict.appShort}</span>
          </Link>
          <nav aria-label="Main" className="flex flex-1 flex-wrap items-center gap-1">
            {nav.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100"
              >
                <Icon className="size-4" aria-hidden />
                {label}
              </Link>
            ))}
          </nav>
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
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-slate-700 hover:bg-slate-100"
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
