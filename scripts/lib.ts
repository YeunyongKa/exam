import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/types/database";

export function adminClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY. Run with --env-file=.env.local",
    );
    process.exit(1);
  }
  return createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export type NewUser = {
  email: string;
  password: string;
  fullName: string;
  role: "student" | "teacher" | "admin";
  studentId?: string;
  staffId?: string;
};

/** Creates the user, or updates role/password if the email already exists. */
export async function upsertUser(db: SupabaseClient<Database>, u: NewUser): Promise<string> {
  const app_metadata = {
    role: u.role,
    ...(u.studentId ? { student_id: u.studentId } : {}),
    ...(u.staffId ? { staff_id: u.staffId } : {}),
  };
  const { data, error } = await db.auth.admin.createUser({
    email: u.email,
    password: u.password,
    email_confirm: true,
    app_metadata,
    user_metadata: { full_name: u.fullName },
  });
  if (!error && data.user) return data.user.id;

  if (!/already|exists/i.test(error?.message ?? "")) {
    throw new Error(`createUser ${u.email}: ${error?.message}`);
  }

  const { data: existing, error: findError } = await db
    .from("profiles")
    .select("id")
    .eq("email", u.email.toLowerCase())
    .single();
  if (findError) throw new Error(`find ${u.email}: ${findError.message}`);

  const { error: authError } = await db.auth.admin.updateUserById(existing.id, {
    password: u.password,
    app_metadata,
    user_metadata: { full_name: u.fullName },
    ban_duration: "none",
  });
  if (authError) throw new Error(`update ${u.email}: ${authError.message}`);

  const { error: profileError } = await db
    .from("profiles")
    .update({
      role: u.role,
      full_name: u.fullName,
      student_id: u.studentId ?? null,
      staff_id: u.staffId ?? null,
      is_active: true,
    })
    .eq("id", existing.id);
  if (profileError) throw new Error(`profile ${u.email}: ${profileError.message}`);
  return existing.id;
}
