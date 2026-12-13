"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Library, LayoutDashboard, UserCog, Users } from "lucide-react";

const ICONS = { dashboard: LayoutDashboard, courses: BookOpen, bank: Library, users: Users, account: UserCog } as const;

export type NavKey = keyof typeof ICONS;

/** Each menu gets its own colour; the page you are on is filled solid. */
const COLORS: Record<NavKey, { idle: string; active: string }> = {
  dashboard: {
    idle: "bg-blue-50 text-blue-800 ring-blue-200 hover:bg-blue-100",
    active: "bg-blue-600 text-white ring-blue-600 shadow-sm",
  },
  courses: {
    idle: "bg-violet-50 text-violet-800 ring-violet-200 hover:bg-violet-100",
    active: "bg-violet-600 text-white ring-violet-600 shadow-sm",
  },
  bank: {
    idle: "bg-emerald-50 text-emerald-800 ring-emerald-200 hover:bg-emerald-100",
    active: "bg-emerald-600 text-white ring-emerald-600 shadow-sm",
  },
  users: {
    idle: "bg-teal-50 text-teal-800 ring-teal-200 hover:bg-teal-100",
    active: "bg-teal-600 text-white ring-teal-600 shadow-sm",
  },
  account: {
    idle: "bg-orange-50 text-orange-800 ring-orange-200 hover:bg-orange-100",
    active: "bg-orange-500 text-white ring-orange-500 shadow-sm",
  },
};

export function MainNav({ items, label }: { items: { key: NavKey; href: string; label: string }[]; label: string }) {
  const pathname = usePathname();
  // The longest matching href wins, so /admin/users lights "Users", not the /admin dashboard.
  const current = items
    .filter((i) => pathname === i.href || pathname.startsWith(`${i.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.key;

  return (
    <nav aria-label={label} className="flex flex-1 flex-wrap items-center gap-2">
      {items.map(({ key, href, label }) => {
        const Icon = ICONS[key];
        const active = key === current;
        return (
          <Link
            key={key}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ring-1 ring-inset transition-colors ${
              active ? COLORS[key].active : COLORS[key].idle
            }`}
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
