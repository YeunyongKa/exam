"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveLoginEmail } from "@/lib/auth/login";
import { postLoginPath, isAppRole, safeNextPath } from "@/lib/auth/roles";
import { parseLoginIdentifier } from "@/lib/auth/identifier";
import { loginSchema } from "@/lib/validation/auth";
import { rateLimit, LIMITS } from "@/lib/rate-limit";
import { getRequestInfo } from "@/lib/request";
import { writeAudit } from "@/lib/audit";
import { LOCALE_COOKIE } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/auth/dal";

export type LoginState = { error?: string; identifier?: string };

export async function signIn(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    identifier: formData.get("identifier"),
    password: formData.get("password"),
    next: formData.get("next") || undefined,
  });
  const identifier = String(formData.get("identifier") ?? "").slice(0, 254);
  if (!parsed.success) return { error: "invalid_credentials", identifier };

  const { ip } = await getRequestInfo();
  const idKey = parseLoginIdentifier(parsed.data.identifier);
  const idValue = idKey ? (idKey.kind === "email" ? idKey.email : idKey.id) : "invalid";

  const [ipOk, idOk] = await Promise.all([
    rateLimit(`login:ip:${ip}`, LIMITS.loginPerIp.limit, LIMITS.loginPerIp.windowSeconds),
    rateLimit(
      `login:id:${idValue}`,
      LIMITS.loginPerIdentifier.limit,
      LIMITS.loginPerIdentifier.windowSeconds,
    ),
  ]);
  if (!ipOk || !idOk) {
    await writeAudit({ actorId: null, action: "auth.sign_in_rate_limited", details: { identifier: idValue } });
    return { error: "rate_limited", identifier };
  }

  let email: string | null;
  try {
    email = await resolveLoginEmail(parsed.data.identifier);
  } catch (e) {
    console.error("[login] lookup failed", e);
    return { error: "server", identifier };
  }

  const supabase = await createClient();
  const { data, error } = email
    ? await supabase.auth.signInWithPassword({ email, password: parsed.data.password })
    : { data: null, error: new Error("unknown identifier") };

  if (error || !data?.user) {
    await writeAudit({ actorId: null, action: "auth.sign_in_failed", details: { identifier: idValue } });
    return { error: "invalid_credentials", identifier };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_active, preferred_locale")
    .eq("id", data.user.id)
    .maybeSingle();

  if (!profile || !profile.is_active || !isAppRole(profile.role)) {
    await supabase.auth.signOut();
    await writeAudit({ actorId: data.user.id, action: "auth.sign_in_blocked_inactive" });
    return { error: "inactive", identifier };
  }

  await writeAudit({ actorId: data.user.id, action: "auth.sign_in", details: { role: profile.role } });

  (await cookies()).set(LOCALE_COOKIE, profile.preferred_locale === "en" ? "en" : "th", {
    path: "/",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
  });

  redirect(postLoginPath(profile.role, parsed.data.next));
}

export async function signOut() {
  const user = await getCurrentUser();
  const supabase = await createClient();
  await supabase.auth.signOut();
  if (user) await writeAudit({ actorId: user.id, action: "auth.sign_out" });
  redirect("/login");
}

export async function setLocale(formData: FormData) {
  const locale = formData.get("locale") === "en" ? "en" : "th";
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: "/",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
  });
  const user = await getCurrentUser();
  if (user) {
    const supabase = await createClient();
    await supabase.from("profiles").update({ preferred_locale: locale }).eq("id", user.id);
  }
  redirect(await backPath(formData));
}

/** Return to the page the toggle was clicked on (same-origin paths only). */
async function backPath(formData: FormData): Promise<string> {
  const explicit = formData.get("back");
  if (explicit === "/login") return "/login";
  const referer = (await headers()).get("referer");
  if (referer) {
    try {
      const url = new URL(referer);
      return safeNextPath(url.pathname + url.search) ?? "/";
    } catch {
      // ignore malformed referer
    }
  }
  return "/";
}
