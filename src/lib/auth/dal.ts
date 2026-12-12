import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ROLE_HOME, isAppRole, type AppRole } from "./roles";

export type CurrentUser = {
  id: string;
  role: AppRole;
  fullName: string;
  email: string | null;
  studentId: string | null;
  staffId: string | null;
  preferredLocale: "th" | "en";
  /** Initial or reset password still in use: must choose a new one first. */
  mustChangePassword: boolean;
};

/** Where users with mustChangePassword are sent. */
export const CHANGE_PASSWORD_PATH = "/account?required=password";

/**
 * Data Access Layer: the single place that decides who the caller is.
 * The JWT is verified by Supabase (getClaims), then the role and active flag
 * are read from public.profiles, which is the source of truth (a role change
 * or deactivation takes effect immediately, without waiting for the JWT to
 * expire). Memoised per request.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createClient();
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (claimsError || !userId) return null;

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, role, full_name, email, student_id, staff_id, preferred_locale, is_active, must_change_password")
    .eq("id", userId)
    .maybeSingle();

  if (error || !profile || !profile.is_active || !isAppRole(profile.role)) return null;

  return {
    id: profile.id,
    role: profile.role,
    fullName: profile.full_name,
    email: profile.email,
    studentId: profile.student_id,
    staffId: profile.staff_id,
    preferredLocale: profile.preferred_locale === "en" ? "en" : "th",
    mustChangePassword: profile.must_change_password === true,
  };
});

/** Redirects to /login when signed out (or deactivated). */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login?error=session");
  return user;
}

/**
 * Redirects users without one of the given roles to their own home page, and
 * users who must change their password to "My account" (only requireUser,
 * used by that page, lets them through).
 */
export async function requireRole(...roles: AppRole[]): Promise<CurrentUser> {
  const user = await requireUser();
  if (user.mustChangePassword) redirect(CHANGE_PASSWORD_PATH);
  if (!roles.includes(user.role)) redirect(ROLE_HOME[user.role]);
  return user;
}

/**
 * For Server Actions / Route Handlers: returns the user or null instead of
 * redirecting, so the caller can respond with an error. With roles given, a
 * user who must still change their password is refused too; authorize()
 * without roles (own profile, change password) still works for them.
 */
export async function authorize(...roles: AppRole[]): Promise<CurrentUser | null> {
  const user = await getCurrentUser();
  if (!user || (roles.length > 0 && !roles.includes(user.role))) return null;
  if (roles.length > 0 && user.mustChangePassword) return null;
  return user;
}
