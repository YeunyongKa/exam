/**
 * DEVELOPMENT ONLY: creates test accounts and a sample course.
 *
 *   npm run seed:dev
 *
 * Refuses to run against anything but a local Supabase URL unless
 * ALLOW_DEV_SEED=true is set (e.g. for a throw-away staging project).
 * Never run this against production: the passwords below are public.
 */
import { adminClient, upsertUser, type NewUser } from "./lib";

const DEV_PASSWORD = "DevPass1234";

export const DEV_USERS: NewUser[] = [
  { email: "admin@dev.exam.local", password: DEV_PASSWORD, fullName: "ผู้ดูแลระบบ ทดสอบ", role: "admin", staffId: "ADM001" },
  { email: "teacher1@dev.exam.local", password: DEV_PASSWORD, fullName: "อาจารย์ สมชาย ใจดี", role: "teacher", staffId: "T001" },
  { email: "teacher2@dev.exam.local", password: DEV_PASSWORD, fullName: "อาจารย์ สมหญิง รักสอน", role: "teacher", staffId: "T002" },
  ...Array.from({ length: 5 }, (_, i): NewUser => {
    const sid = `6500000${i + 1}`;
    return {
      email: `${sid}@students.exam.local`,
      password: DEV_PASSWORD,
      fullName: `นักศึกษา ทดสอบ ${i + 1}`,
      role: "student",
      studentId: sid,
    };
  }),
];

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url);
  if (!isLocal && process.env.ALLOW_DEV_SEED !== "true") {
    console.error(`Refusing to seed ${url}: not a local Supabase. Set ALLOW_DEV_SEED=true to override.`);
    process.exit(1);
  }

  const db = adminClient();
  const ids: Record<string, string> = {};
  for (const u of DEV_USERS) {
    ids[u.email] = await upsertUser(db, u);
    console.log(`  ${u.role.padEnd(7)} ${u.studentId ?? u.staffId ?? ""}\t${u.email}`);
  }

  // Sample course taught by teacher1, with students 1-4 enrolled (student 5 is not).
  const teacherId = ids["teacher1@dev.exam.local"];
  const { data: course, error: courseError } = await db
    .from("courses")
    .upsert(
      {
        code: "CS101",
        name: "Computer Programming",
        academic_year: 2569,
        semester: 2,
        description: "Sample course for development",
        created_by: teacherId,
      },
      { onConflict: "code,academic_year,semester" },
    )
    .select("id")
    .single();
  if (courseError) throw new Error(`course: ${courseError.message}`);

  const { error: ctError } = await db
    .from("course_teachers")
    .upsert({ course_id: course.id, teacher_id: teacherId, role: "owner" }, { onConflict: "course_id,teacher_id" });
  if (ctError) throw new Error(`course_teachers: ${ctError.message}`);

  const enrolled = DEV_USERS.filter((u) => u.role === "student").slice(0, 4);
  const { error: enrollError } = await db.from("course_enrollments").upsert(
    enrolled.map((u) => ({ course_id: course.id, student_id: ids[u.email], enrolled_by: teacherId })),
    { onConflict: "course_id,student_id" },
  );
  if (enrollError) throw new Error(`enrollments: ${enrollError.message}`);

  console.log(`\nCourse CS101 (2/2569) with ${enrolled.length} students enrolled.`);
  console.log(`All dev accounts use the password: ${DEV_PASSWORD}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
