import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRole } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { getDictionary } from "@/lib/i18n/server";
import { APP_TIME_ZONE, tomorrowDateInput } from "@/lib/datetime";
import { isUuid } from "@/lib/actions/helpers";
import { Card, CardHeader } from "@/components/ui/card";
import { loadSectionCounts } from "@/lib/load-sections";
import { ExamForm } from "../exam-form";

export default async function NewExamPage({ searchParams }: PageProps<"/teacher/exams/new">) {
  await requireRole("teacher", "admin");
  const courseId = (await searchParams).course;
  if (!isUuid(courseId)) notFound();
  const { dict } = await getDictionary();
  const supabase = await createClient();
  const [{ data: course }, { data: languages }, courseSections] = await Promise.all([
    supabase.from("courses").select("id, code, name").eq("id", courseId).maybeSingle(),
    supabase.from("programming_languages").select("key, name").eq("is_enabled", true).order("sort_order"),
    loadSectionCounts(supabase, courseId),
  ]);
  if (!course) notFound();

  // Default: tomorrow 09:00–12:00 in the university's time zone.
  const tomorrow = tomorrowDateInput();

  return (
    <div className="space-y-6">
      <Link href={`/teacher/courses/${course.id}`} className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {course.code} {course.name}
      </Link>
      <Card>
        <CardHeader title={`${dict.exams.new} · ${course.code}`} />
        <div className="p-5">
          <ExamForm
            courseId={course.id}
            defaults={{ startAt: `${tomorrow}T09:00`, endAt: `${tomorrow}T12:00` }}
            languages={languages ?? []}
            courseSections={courseSections}
            timeZone={APP_TIME_ZONE}
            labels={dict.exams}
            errors={dict.errors}
          />
        </div>
      </Card>
    </div>
  );
}
