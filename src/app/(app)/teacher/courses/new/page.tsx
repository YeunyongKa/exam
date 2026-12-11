import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { getDictionary } from "@/lib/i18n/server";
import { Card, CardHeader } from "@/components/ui/card";
import { CourseForm } from "../course-form";

/** Current Thai academic year (B.E.): a new year starts around June. */
function currentAcademicYear(): number {
  const now = new Date();
  const year = now.getFullYear() + 543;
  return now.getMonth() < 5 ? year - 1 : year;
}

export default async function NewCoursePage() {
  const user = await requireRole("teacher", "admin");
  const { dict } = await getDictionary();
  return (
    <div className="space-y-6">
      <Link href="/teacher" className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {dict.courses.back}
      </Link>
      <Card>
        <CardHeader title={dict.courses.new} />
        <div className="space-y-4 p-5">
          {user.role === "admin" ? <p className="text-sm text-slate-600">{dict.courses.adminCreateHint}</p> : null}
          <CourseForm defaultYear={currentAcademicYear()} labels={dict.courses} errors={dict.errors} />
        </div>
      </Card>
    </div>
  );
}
