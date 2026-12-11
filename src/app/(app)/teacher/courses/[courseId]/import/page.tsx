import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { isUuid } from "@/lib/actions/helpers";
import { Card, CardHeader } from "@/components/ui/card";
import { StudentImport } from "@/components/student-import";

export default async function ImportStudentsPage({ params }: PageProps<"/teacher/courses/[courseId]/import">) {
  await requireRole("teacher", "admin");
  const { courseId } = await params;
  if (!isUuid(courseId)) notFound();
  const { dict } = await getDictionary();
  const supabase = await createClient();
  const { data: course } = await supabase
    .from("courses")
    .select("id, code, name, academic_year, semester")
    .eq("id", courseId)
    .maybeSingle();
  if (!course) notFound();

  return (
    <div className="space-y-6">
      <Link
        href={`/teacher/courses/${courseId}?tab=students`}
        className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden />
        {course.code} {course.name}
      </Link>
      <Card>
        <CardHeader title={`${dict.importStudents.title} · ${course.code} (${course.semester}/${course.academic_year})`} />
        <div className="p-5">
          <StudentImport
            courseId={course.id}
            courseLabel={`${course.code}-${course.semester}-${course.academic_year}`}
            labels={dict.importStudents}
            errors={dict.errors}
          />
        </div>
      </Card>
    </div>
  );
}
