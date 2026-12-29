import { z } from "zod";
import { APP_ROLES } from "@/lib/auth/roles";
import { passwordSchema } from "./auth";

const idField = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_-]{3,32}$/, "invalid_id");

const optionalId = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_-]{2,32}$/, "invalid_id")
  .optional()
  .or(z.literal("").transform(() => undefined));

const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email("invalid_email"))
  .optional()
  .or(z.literal("").transform(() => undefined));

/** Admin creates an account. Students need a student ID; staff need an email. */
export const createUserSchema = z
  .object({
    role: z.enum(APP_ROLES),
    fullName: z.string().trim().min(1, "required").max(200),
    email: optionalEmail,
    studentId: idField.optional().or(z.literal("").transform(() => undefined)),
    staffId: optionalId,
    password: passwordSchema,
  })
  .superRefine((v, ctx) => {
    if (v.role === "student" && !v.studentId) {
      ctx.addIssue({ code: "custom", path: ["studentId"], message: "student_id_required" });
    }
    if (v.role !== "student" && !v.email) {
      ctx.addIssue({ code: "custom", path: ["email"], message: "email_required_for_staff" });
    }
  });

export const updateUserSchema = z
  .object({
    userId: z.uuid(),
    role: z.enum(APP_ROLES),
    fullName: z.string().trim().min(1, "required").max(200),
    studentId: idField.optional().or(z.literal("").transform(() => undefined)),
    staffId: optionalId,
    isActive: z.boolean(),
    newPassword: passwordSchema.optional().or(z.literal("").transform(() => undefined)),
  })
  .superRefine((v, ctx) => {
    if (v.role === "student" && !v.studentId) {
      ctx.addIssue({ code: "custom", path: ["studentId"], message: "student_id_required" });
    }
  });

export const userListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  role: z.enum(APP_ROLES).optional().catch(undefined),
  /** "none" = in no course; a course id; or "<course id>:<section>" ("-" = without a section). */
  course: z
    .string()
    .regex(/^(none|[0-9a-f-]{36}(:(-|[A-Z0-9][A-Z0-9._-]{0,15}))?)$/)
    .optional()
    .catch(undefined),
  page: z.coerce.number().int().min(1).max(10000).optional().catch(1).default(1),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

/** Flattens Zod issues into { field: messageKey } for forms. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_form";
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
