import { z } from "zod";

/**
 * Public configuration (safe to ship to the browser).
 * Supabase's newer "publishable" key and the legacy "anon" key both work.
 */
const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
});

export function getPublicEnv() {
  return publicSchema.parse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
}

/**
 * Server-only configuration. Never import this from a Client Component.
 * (lib/supabase/admin.ts guards it with `server-only`.)
 */
const serverSchema = z.object({
  SUPABASE_SECRET_KEY: z.string().min(20),
  /** Domain used to build sign-in emails for students who have no email. */
  SYNTHETIC_EMAIL_DOMAIN: z
    .string()
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i)
    .default("students.exam.local"),
});

export function getServerEnv() {
  return serverSchema.parse({
    SUPABASE_SECRET_KEY:
      process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY,
    SYNTHETIC_EMAIL_DOMAIN: process.env.SYNTHETIC_EMAIL_DOMAIN || undefined,
  });
}
