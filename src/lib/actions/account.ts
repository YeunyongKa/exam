"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ROLE_HOME } from "@/lib/auth/roles";
import { createClient as createSupabaseJs } from "@supabase/supabase-js";
import { authorize } from "@/lib/auth/dal";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPublicEnv } from "@/lib/env";
import { rateLimit, LIMITS } from "@/lib/rate-limit";
import { writeAudit } from "@/lib/audit";
import { LOCALE_COOKIE } from "@/lib/i18n/server";
import { changePasswordSchema, profileSchema } from "@/lib/validation/auth";
import { fieldErrors } from "@/lib/validation/users";

export type AccountFormState = {
  ok?: boolean;
  error?: string;
  fields?: Record<string, string>;
  nonce?: number;
};

export async function updateProfile(
  _prev: AccountFormState,
  formData: FormData,
): Promise<AccountFormState> {
  const user = await authorize();
  if (!user) return { error: "session" };

  const parsed = profileSchema.safeParse({
    fullName: formData.get("fullName"),
    preferredLocale: formData.get("preferredLocale"),
  });
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };

  // RLS + column grants: a user can only change these two columns of their own row.
  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ full_name: parsed.data.fullName, preferred_locale: parsed.data.preferredLocale })
    .eq("id", user.id);
  if (error) return { error: "server" };

  (await cookies()).set(LOCALE_COOKIE, parsed.data.preferredLocale, {
    path: "/",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
  });
  revalidatePath("/", "layout");
  return { ok: true, nonce: Date.now() };
}

export async function changePassword(
  _prev: AccountFormState,
  formData: FormData,
): Promise<AccountFormState> {
  const user = await authorize();
  if (!user) return { error: "session" };

  const parsed = changePasswordSchema.safeParse({
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };

  const allowed = await rateLimit(
    `password:${user.id}`,
    LIMITS.passwordChange.limit,
    LIMITS.passwordChange.windowSeconds,
  );
  if (!allowed) return { error: "rate_limited" };

  const supabase = await createClient();
  const { data: authUser } = await supabase.auth.getUser();
  const email = authUser.user?.email;
  if (!email) return { error: "session" };

  // Re-verify the current password with a throw-away client, so the
  // signed-in session cookies are not touched by this check.
  const env = getPublicEnv();
  const verifier = createSupabaseJs(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: verifyError } = await verifier.auth.signInWithPassword({
    email,
    password: parsed.data.currentPassword,
  });
  if (verifyError) return { fields: { currentPassword: "wrong_current_password" } };
  await verifier.auth.signOut({ scope: "local" });

  const { error } = await supabase.auth.updateUser({ password: parsed.data.newPassword });
  if (error) {
    console.error("[account] password update failed", error.message);
    return { error: "server" };
  }

  // The initial / reset password is gone: let the user into the app again.
  // Only the service role can write this column.
  if (user.mustChangePassword) {
    const { error: flagError } = await createAdminClient()
      .from("profiles")
      .update({ must_change_password: false })
      .eq("id", user.id);
    if (flagError) console.error("[account] could not clear must_change_password", flagError.message);
  }

  await writeAudit({ actorId: user.id, action: "auth.password_changed" });
  // A forced change is done: continue to the user's own home page.
  if (user.mustChangePassword) redirect(ROLE_HOME[user.role]);
  return { ok: true, nonce: Date.now() };
}
