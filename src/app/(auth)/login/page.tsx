import type { Metadata } from "next";
import { GraduationCap } from "lucide-react";
import { getDictionary } from "@/lib/i18n/server";
import { errorMessage } from "@/lib/i18n/dictionaries";
import { LocaleToggle } from "@/components/locale-toggle";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { dict, locale } = await getDictionary();
  const params = await searchParams;
  const next = typeof params.next === "string" ? params.next : undefined;
  const notice = typeof params.error === "string" ? errorMessage(dict, params.error) : undefined;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="absolute right-4 top-4">
        <LocaleToggle locale={locale} label={dict.nav.language} back="/login" />
      </div>
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 rounded-xl bg-brand-700 p-3 text-white">
            <GraduationCap className="size-7" aria-hidden />
          </div>
          <h1 className="text-xl font-semibold text-slate-900">{dict.appName}</h1>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold">{dict.login.title}</h2>
          <p className="mb-5 mt-1 text-sm text-slate-600">{dict.login.subtitle}</p>
          <LoginForm
            next={next}
            notice={notice}
            labels={{
              identifier: dict.login.identifier,
              identifierPlaceholder: dict.login.identifierPlaceholder,
              password: dict.login.password,
              submit: dict.login.submit,
              submitting: dict.login.submitting,
            }}
            errors={dict.errors}
          />
          <p className="mt-5 text-xs text-slate-500">{dict.login.forgot}</p>
        </div>
      </div>
    </main>
  );
}
