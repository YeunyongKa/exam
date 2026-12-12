"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { writeAudit } from "@/lib/audit";
import { defaultPassword } from "@/lib/import/students";
import { passwordSchema } from "@/lib/validation/auth";
import { formText, isUuid, staffGuard, type FormState } from "./helpers";

/**
 * A teacher sets a new password for a student of one of their courses (e.g.
 * the student cannot sign in). mode=default rebuilds <student ID>@<First
 * name> from the English name stored at import; mode=custom uses the typed
 * password. The new password is returned once, in info.password, so the
 * teacher can tell the student; it is never stored in plain text.
 */
export async function resetStudentPassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };

  const courseId = formData.get("courseId");
  const studentId = formData.get("studentId");
  if (!isUuid(courseId) || !isUuid(studentId)) return { error: "forbidden" };
  const mode = formText(formData, "mode") === "custom" ? "custom" : "default";
  const mustChange = formData.get("mustChangePassword") === "on";

  // RLS: the enrolment row is visible only to teachers of the course and to
  // administrators, so this is the permission check. Enrolment also
  // guarantees (by trigger) that the account is a student account.
  const supabase = await createClient();
  const { data: enrollment } = await supabase
    .from("course_enrollments")
    .select("id")
    .eq("course_id", courseId)
    .eq("student_id", studentId)
    .maybeSingle();
  if (!enrollment) return { error: "forbidden" };

  const admin = createAdminClient();
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id, role, student_id, full_name_en")
    .eq("id", studentId)
    .maybeSingle();
  if (profileError) {
    console.error("[reset-password] profile lookup failed", profileError.message);
    return { error: "server" };
  }
  // Defence in depth: never let a teacher change a staff account's password.
  if (!profile || profile.role !== "student" || !profile.student_id) return { error: "forbidden" };

  let password: string;
  if (mode === "default") {
    const p = defaultPassword(profile.student_id, profile.full_name_en);
    if (!p) return { fields: { mode: "no_english_name" } };
    password = p;
  } else {
    const parsed = passwordSchema.safeParse(formText(formData, "password"));
    if (!parsed.success) return { fields: { password: parsed.error.issues[0].message } };
    password = parsed.data;
  }

  const { error } = await admin.auth.admin.updateUserById(profile.id, { password });
  if (error) {
    console.error("[reset-password] auth update failed", error.message);
    return { error: "server" };
  }
  const { error: flagError } = await admin
    .from("profiles")
    .update({ must_change_password: mustChange })
    .eq("id", profile.id);
  if (flagError) console.error("[reset-password] flag update failed", flagError.message);

  await writeAudit({
    actorId: g.user.id,
    action: "course.reset_student_password",
    tableName: "profiles",
    recordId: profile.id,
    details: { course_id: courseId, student_id: profile.student_id, mode, must_change_password: mustChange },
  });

  revalidatePath(`/teacher/courses/${courseId}`);
  return { ok: true, nonce: Date.now(), info: { password, studentId: profile.student_id } };
}
