import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { Card, CardHeader } from "@/components/ui/card";
import { loadBankCategories } from "../data";
import { GiftImport } from "./gift-import";

export default async function GiftImportPage() {
  const user = await requireRole("teacher", "admin");
  const { dict } = await getDictionary();
  const supabase = await createClient();
  const { categories } = await loadBankCategories(supabase, user.id);
  return (
    <div className="space-y-6">
      <Link href="/teacher/bank" className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {dict.bank.backToBank}
      </Link>
      <Card>
        <CardHeader title={dict.bank.gift.title} />
        <div className="p-5">
          <GiftImport
            categories={categories.map((c) => ({ id: c.id, name: c.name }))}
            labels={dict.bank}
            typeLabels={dict.logic.typeShort}
            trueLabel={dict.logic.trueLabel}
            falseLabel={dict.logic.falseLabel}
            levelLabels={dict.randomize}
            errors={dict.errors}
          />
        </div>
      </Card>
    </div>
  );
}
