import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

export type Db = SupabaseClient<Database>;

export const DEV_PASSWORD = "DevPass1234";

const url = () => process.env.NEXT_PUBLIC_SUPABASE_URL!;
const publishable = () =>
  (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)!;

export function hasDb(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      (process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY) &&
      /127\.0\.0\.1|localhost/.test(process.env.NEXT_PUBLIC_SUPABASE_URL),
  );
}

export function service(): Db {
  return createClient<Database>(
    url(),
    (process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY)!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

export function anon(): Db {
  return createClient<Database>(url(), publishable(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** A client signed in as the given dev user, through real Supabase Auth. */
export async function signedIn(email: string, password = DEV_PASSWORD): Promise<Db & { userId: string }> {
  const client = anon();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) throw new Error(`sign in ${email}: ${error?.message}`);
  return Object.assign(client, { userId: data.user.id });
}

export async function createUser(
  db: Db,
  u: { email: string; role: "student" | "teacher" | "admin"; studentId?: string; staffId?: string; name?: string },
): Promise<string> {
  const { data, error } = await db.auth.admin.createUser({
    email: u.email,
    password: DEV_PASSWORD,
    email_confirm: true,
    app_metadata: {
      role: u.role,
      ...(u.studentId ? { student_id: u.studentId } : {}),
      ...(u.staffId ? { staff_id: u.staffId } : {}),
    },
    user_metadata: { full_name: u.name ?? u.email },
  });
  if (error || !data.user) throw new Error(`create ${u.email}: ${error?.message}`);
  return data.user.id;
}

export function minutesFromNow(m: number): string {
  return new Date(Date.now() + m * 60_000).toISOString();
}
