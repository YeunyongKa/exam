import { z } from "zod";

export const PASSWORD_MIN = 8;

export const loginSchema = z.object({
  identifier: z.string().trim().min(2, "required").max(254),
  password: z.string().min(1, "required").max(128),
  next: z.string().max(512).optional(),
});

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, "password_too_short")
  .max(72, "password_too_long")
  .regex(/[A-Za-z]/, "password_needs_letter")
  .regex(/[0-9]/, "password_needs_digit");

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "required").max(128),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "password_mismatch",
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ["newPassword"],
    message: "password_same_as_old",
  });

export const profileSchema = z.object({
  fullName: z.string().trim().min(1, "required").max(200),
  preferredLocale: z.enum(["th", "en"]),
});
