import { z } from "zod";

const checkbox = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());

export const courseSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, "course_code_invalid")
    .max(32, "course_code_invalid")
    .regex(/^[A-Z0-9][A-Z0-9 ._-]*$/, "course_code_invalid"),
  name: z.string().trim().min(1, "required").max(200),
  description: z
    .string()
    .trim()
    .max(5000, "too_long")
    .transform((v) => v || null),
  academicYear: z.coerce.number().int("invalid_year").min(2000, "invalid_year").max(3000, "invalid_year"),
  semester: z.coerce.number().int().min(1, "invalid_semester").max(3, "invalid_semester"),
  isActive: checkbox,
});

export const COURSE_TEACHER_ROLES = ["owner", "instructor", "assistant"] as const;

export const assignTeacherSchema = z.object({
  courseId: z.uuid(),
  teacherId: z.uuid("required"),
  role: z.enum(COURSE_TEACHER_ROLES),
});

/** Student IDs pasted into a text box: separated by spaces, commas, semicolons or new lines. */
export function parseStudentIdList(text: string): { ids: string[]; invalid: string[] } {
  const ids = new Set<string>();
  const invalid: string[] = [];
  for (const token of text.split(/[\s,;]+/)) {
    const id = token.trim().toUpperCase();
    if (!id) continue;
    if (/^[A-Z0-9_-]{3,32}$/.test(id)) ids.add(id);
    else invalid.push(token.trim());
  }
  return { ids: [...ids], invalid };
}

export const MAX_IDS_PER_ADD = 500;

export type CourseInput = z.infer<typeof courseSchema>;
