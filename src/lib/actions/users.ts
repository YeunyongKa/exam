"use server";

import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/auth/dal";
import { syntheticEmail } from "@/lib/auth/identifier";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getServerEnv } from "@/lib/env";
import { rateLimit, LIMITS } from "@/lib/rate-limit";
import { writeAudit } from "@/lib/audit";
import { createUserSchema, updateUserSchema, fieldErrors } from "@/lib/validation/users";

export type UserFormState = {
  ok?: boolean;
  error?: string;
  fields?: Record<string, string>;
  /** Changes on every successful submit so forms can reset. */
  nonce?: number;
};

const BAN_FOREVER = "876000h"; // ~100 years

async function guard(): Promise<{ adminId: string } | { error: string }> {
  const admin = await authorize("admin");
  if (!admin) return { error: "forbidden" };
  const ok = await rateLimit(
    `admin:${admin.id}`,
    LIMITS.adminWrites.limit,
    LIMITS.adminWrites.windowSeconds,
  );
  if (!ok) return { error: "rate_limited" };
  return { adminId: admin.id };
}

/** Returns a duplicate-key error code if another profile already uses an identifier. */
async function findDuplicate(
  ids: { studentId?: string; staffId?: string },
  exceptUserId?: string,
): Promise<string | null> {
  const db = createAdminClient();
  const checks = [
    ["student_id", ids.studentId, "duplicate_student_id"],
    ["staff_id", ids.staffId, "duplicate_staff_id"],
  ] as const;
  for (const [column, value, code] of checks) {
    if (!value) continue;
    let query = db.from("profiles").select("id").eq(column, value);
    if (exceptUserId) query = query.neq("id", exceptUserId);
    const { data, error } = await query.limit(1);
    if (error) throw new Error(error.message);
    if (data.length > 0) return code;
  }
  return null;
}

export async function createUser(_prev: UserFormState, formData: FormData): Promise<UserFormState> {
  const g = await guard();
  if ("error" in g) return { error: g.error };

  const parsed = createUserSchema.safeParse({
    role: formData.get("role"),
    fullName: formData.get("fullName"),
    email: formData.get("email") ?? "",
    studentId: formData.get("studentId") ?? "",
    staffId: formData.get("staffId") ?? "",
    password: formData.get("password"),
  });
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const input = parsed.data;
  const studentId = input.role === "student" ? input.studentId : undefined;
  const staffId = input.role === "student" ? undefined : input.staffId;

  try {
    const dup = await findDuplicate({ studentId, staffId });
    if (dup) return { fields: { [dup === "duplicate_student_id" ? "studentId" : "staffId"]: dup } };
  } catch (e) {
    console.error("[users] duplicate check failed", e);
    return { error: "server" };
  }

  const email =
    input.email ?? syntheticEmail(studentId!, getServerEnv().SYNTHETIC_EMAIL_DOMAIN);

  const { data, error } = await createAdminClient().auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true,
    app_metadata: {
      role: input.role,
      ...(studentId ? { student_id: studentId } : {}),
      ...(staffId ? { staff_id: staffId } : {}),
    },
    user_metadata: { full_name: input.fullName },
  });

  if (error || !data.user) {
    const msg = error?.message ?? "";
    if (/already (been )?registered|already exists|email_exists/i.test(msg) || error?.code === "email_exists") {
      return { fields: { email: "duplicate_email" } };
    }
    console.error("[users] createUser failed", msg);
    return { error: "server" };
  }

  await writeAudit({
    actorId: g.adminId,
    action: "admin.create_user",
    tableName: "profiles",
    recordId: data.user.id,
    details: { role: input.role, student_id: studentId ?? null, staff_id: staffId ?? null, email },
  });

  revalidatePath("/admin/users");
  revalidatePath("/admin");
  return { ok: true, nonce: Date.now() };
}

export async function updateUser(_prev: UserFormState, formData: FormData): Promise<UserFormState> {
  const g = await guard();
  if ("error" in g) return { error: g.error };

  const parsed = updateUserSchema.safeParse({
    userId: formData.get("userId"),
    role: formData.get("role"),
    fullName: formData.get("fullName"),
    studentId: formData.get("studentId") ?? "",
    staffId: formData.get("staffId") ?? "",
    isActive: formData.get("isActive") === "on",
    newPassword: formData.get("newPassword") ?? "",
  });
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const input = parsed.data;
  const studentId = input.role === "student" ? input.studentId : undefined;
  const staffId = input.role === "student" ? undefined : input.staffId;

  try {
    const dup = await findDuplicate({ studentId, staffId }, input.userId);
    if (dup) return { fields: { [dup === "duplicate_student_id" ? "studentId" : "staffId"]: dup } };
  } catch (e) {
    console.error("[users] duplicate check failed", e);
    return { error: "server" };
  }

  // Runs as the signed-in admin: the database re-checks admin rights,
  // blocks self-demotion and keeps at least one active administrator.
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_update_user", {
    p_user_id: input.userId,
    p_role: input.role,
    p_is_active: input.isActive,
    p_full_name: input.fullName,
    p_student_id: studentId,
    p_staff_id: staffId,
  });
  if (error) {
    if (/own administrator/i.test(error.message)) return { error: "self_demote" };
    if (/active administrator/i.test(error.message)) return { error: "last_admin" };
    if (/only administrators/i.test(error.message)) return { error: "forbidden" };
    console.error("[users] admin_update_user failed", error.message);
    return { error: "server" };
  }

  // Suspended accounts are also banned in Supabase Auth so they cannot sign in
  // or refresh a session. RLS already denies them access immediately.
  const auth = createAdminClient().auth.admin;
  const { error: banError } = await auth.updateUserById(input.userId, {
    ban_duration: input.isActive ? "none" : BAN_FOREVER,
    ...(input.newPassword ? { password: input.newPassword } : {}),
  });
  if (banError) {
    console.error("[users] auth update failed", banError.message);
    return { error: "server" };
  }

  if (input.newPassword) {
    await writeAudit({
      actorId: g.adminId,
      action: "admin.reset_password",
      tableName: "profiles",
      recordId: input.userId,
    });
  }

  revalidatePath("/admin/users");
  return { ok: true, nonce: Date.now() };
}
