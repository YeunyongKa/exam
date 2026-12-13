import type { Metadata } from "next";
import { LogOut } from "lucide-react";
import { getDictionary } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "Safe Exam Browser" };

/**
 * The quit URL of every examination's .seb file: when Safe Exam Browser opens
 * this page it closes itself (after asking the student to confirm). In any
 * other browser it is just this message.
 */
export default async function SebQuitPage() {
  const { dict } = await getDictionary();
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="max-w-md rounded-lg border border-slate-200 bg-white p-6 text-center shadow-sm">
        <LogOut className="mx-auto mb-3 size-8 text-brand-700" aria-hidden />
        <h1 className="text-lg font-semibold">{dict.seb.quitTitle}</h1>
        <p className="mt-2 text-sm text-slate-600">{dict.seb.quitBody}</p>
      </div>
    </main>
  );
}
