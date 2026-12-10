import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseLoginIdentifier } from "./identifier";

/**
 * Maps what the user typed to the email Supabase Auth signs in with.
 * Runs with the service role because the caller is not signed in yet; it
 * returns only an email, and callers must show one generic error whether or
 * not the account exists (no user enumeration).
 */
export async function resolveLoginEmail(raw: string): Promise<string | null> {
  const parsed = parseLoginIdentifier(raw);
  if (!parsed) return null;
  if (parsed.kind === "email") return parsed.email;

  const admin = createAdminClient();
  for (const column of ["student_id", "staff_id"] as const) {
    const { data, error } = await admin
      .from("profiles")
      .select("email")
      .eq(column, parsed.id)
      .maybeSingle();
    if (error) throw new Error(`Identifier lookup failed: ${error.message}`);
    if (data?.email) return data.email;
  }
  return null;
}
