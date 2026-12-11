import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { getDictionary } from "@/lib/i18n/server";
import { Card, CardHeader } from "@/components/ui/card";
import { StudentImport } from "@/components/student-import";

export default async function AdminImportStudentsPage() {
  await requireRole("admin");
  const { dict } = await getDictionary();
  return (
    <div className="space-y-6">
      <Link href="/admin/users" className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {dict.users.title}
      </Link>
      <Card>
        <CardHeader title={dict.importStudents.titleAdmin} />
        <div className="p-5">
          <StudentImport labels={dict.importStudents} errors={dict.errors} />
        </div>
      </Card>
    </div>
  );
}
