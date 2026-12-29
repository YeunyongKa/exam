"use server";

import { revalidatePath } from "next/cache";
import { authorize } from "@/lib/auth/dal";
import { syntheticEmail } from "@/lib/auth/identifier";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getServerEnv } from "@/lib/env";
import { rateLimit, LIMITS } from "@/lib/rate-limit";
import { writeAudit } from "@/lib/audit";
import { readUploadedSheet } from "@/lib/import/read-sheet";
import {
  defaultPassword,
  generatePassword,
  parseRegFilename,
  parseStudentRows,
  type ParsedStudentRow,
  type PasswordMode,
} from "@/lib/import/students";
import { normalizeSection } from "@/lib/sections";
import { formText, isUuid } from "./helpers";

/**
 * What will happen (preview) or happened (commit) to one row of the file.
 *  new        - a student account is created (and enrolled)
 *  existing   - the account exists: it is enrolled; its password is NOT changed, and its
 *               name only when the teacher ticks "update names" (rename = true)
 *  enrolled   - already actively enrolled: only the section may change
 *  reactivate - enrolment was dropped: it is made active again
 *  exists     - (import without a course) the account exists: nothing to do
 *  error      - see errors; the row is skipped
 */
export type ImportRowStatus = "new" | "existing" | "enrolled" | "reactivate" | "exists" | "error";

export type ImportPreviewRow = {
  row: number;
  studentId: string;
  fullName: string;
  nameEn: string;
  /** Name already in the system, when it differs from the file. */
  existingName?: string;
  /** The existing account's name is (to be) replaced by the file's name. */
  rename?: boolean;
  /** Section the student is (to be) put in; absent = not changed. */
  section?: string;
  /** Section already in the system, when it changes. */
  sectionFrom?: string;
  email: string | null;
  hasPassword: boolean;
  /** New accounts: where the initial password comes from. */
  passwordSource?: PasswordSource;
  status: ImportRowStatus;
  errors: string[];
};

/** file = Password column; pattern = <student ID>@<First name>; random = generated. */
export type PasswordSource = "file" | "pattern" | "random";

export type ImportCredential = {
  studentId: string;
  fullName: string;
  password: string;
  source: Exclude<PasswordSource, "file">;
};

export type ImportOptions = {
  passwordMode: PasswordMode;
  /** New accounts must choose their own password at first sign-in. */
  mustChangePassword: boolean;
  /** Existing accounts get the name from the file. */
  updateNames: boolean;
  /** Section for rows without a section column (from the reg file name, editable). */
  section: string | null;
};

/** What the file name says, for reg.up.ac.th exports (2569_2_2221321_SEC_1.csv). */
export type ImportFileInfo = {
  academicYear: number;
  semester: number;
  courseCode: string;
  section: string;
  /** False when the file looks like it belongs to another course / term. */
  matchesCourse: boolean | null;
};

export type ImportState = {
  error?: string;
  mode?: "preview" | "commit";
  rows?: ImportPreviewRow[];
  counts?: Partial<Record<ImportRowStatus | "failed" | "renamed" | "sectioned", number>>;
  /** Passwords set by the system (pattern or random), shown once and never stored. */
  credentials?: ImportCredential[];
  fileInfo?: ImportFileInfo;
  nonce?: number;
};

type Context = {
  userId: string;
  role: "teacher" | "admin";
  courseId: string | null;
  course: { code: string; academic_year: number; semester: number } | null;
};

function readOptions(formData: FormData): ImportOptions {
  return {
    passwordMode: formData.get("passwordMode") === "pattern" ? "pattern" : "random",
    mustChangePassword: formData.get("mustChangePassword") === "on",
    updateNames: formData.get("updateNames") === "on",
    section: normalizeSection(formText(formData, "section")) || null,
  };
}

function passwordFor(r: ParsedStudentRow, mode: PasswordMode): { password: string | null; source: PasswordSource } {
  if (r.password) return { password: r.password, source: "file" };
  if (mode === "pattern") {
    const p = defaultPassword(r.studentId, r.nameEn);
    // No usable English name: falls back to a random password for that row.
    if (p) return { password: p, source: "pattern" };
  }
  return { password: null, source: "random" };
}

function fileInfo(file: FormDataEntryValue | null, course: Context["course"]): ImportFileInfo | undefined {
  if (!file || typeof file === "string") return undefined;
  const reg = parseRegFilename(file.name);
  if (!reg) return undefined;
  const matchesCourse = course
    ? reg.courseCode === course.code.toUpperCase().replace(/\s+/g, "") &&
      reg.academicYear === course.academic_year &&
      reg.semester === course.semester
    : null;
  return { ...reg, matchesCourse };
}

async function getContext(formData: FormData): Promise<Context | { error: string }> {
  const user = await authorize("teacher", "admin");
  if (!user || user.role === "student") return { error: "forbidden" };
  const raw = formData.get("courseId");
  const courseId = raw ? (isUuid(raw) ? raw : null) : null;
  if (raw && !courseId) return { error: "forbidden" };
  // Teachers create student accounts only by importing into a course they teach.
  if (!courseId && user.role !== "admin") return { error: "forbidden" };
  let course: Context["course"] = null;
  if (courseId) {
    // RLS: the course is visible only to its teachers and administrators.
    const supabase = await createClient();
    const { data } = await supabase
      .from("courses")
      .select("id, code, academic_year, semester")
      .eq("id", courseId)
      .maybeSingle();
    if (!data) return { error: "forbidden" };
    course = data;
  }
  return { userId: user.id, role: user.role, courseId, course };
}

/** Classifies parsed rows against the database. */
async function classify(rows: ParsedStudentRow[], courseId: string | null, options: ImportOptions) {
  const db = createAdminClient();
  const ids = rows.filter((r) => r.errors.length === 0).map((r) => r.studentId);
  const emails = rows.filter((r) => r.errors.length === 0 && r.email).map((r) => r.email!);

  const profiles = new Map<string, { id: string; role: string; full_name: string; full_name_en: string }>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db
      .from("profiles")
      .select("id, role, full_name, full_name_en, student_id")
      .in("student_id", ids.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const p of data ?? []) if (p.student_id) profiles.set(p.student_id, p);
  }

  const takenEmails = new Map<string, string | null>();
  for (let i = 0; i < emails.length; i += 200) {
    const { data, error } = await db
      .from("profiles")
      .select("email, student_id")
      .in("email", emails.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const p of data ?? []) if (p.email) takenEmails.set(p.email, p.student_id);
  }

  const enrollments = new Map<string, { id: string; status: string; section: string | null }>();
  if (courseId) {
    const profileIds = [...profiles.values()].map((p) => p.id);
    for (let i = 0; i < profileIds.length; i += 200) {
      const { data, error } = await db
        .from("course_enrollments")
        .select("id, student_id, status, section")
        .eq("course_id", courseId)
        .in("student_id", profileIds.slice(i, i + 200));
      if (error) throw new Error(error.message);
      for (const e of data ?? []) enrollments.set(e.student_id, e);
    }
  }

  const domain = getServerEnv().SYNTHETIC_EMAIL_DOMAIN;
  return rows.map((r) => {
    const out: ImportPreviewRow & { profileId?: string; fillNameEn?: boolean } = {
      row: r.row,
      studentId: r.studentId,
      fullName: r.fullName,
      nameEn: r.nameEn,
      email: r.email,
      hasPassword: Boolean(r.password),
      status: "error",
      errors: [...r.errors],
    };
    if (out.errors.length > 0) return out;
    const section = courseId ? (r.section ?? options.section) : null;

    const profile = profiles.get(r.studentId);
    if (profile) {
      if (profile.role !== "student") {
        out.errors.push("id_not_student");
        return out;
      }
      out.profileId = profile.id;
      const nameDiffers =
        profile.full_name !== r.fullName || (Boolean(r.nameEn) && Boolean(profile.full_name_en) && profile.full_name_en !== r.nameEn);
      if (profile.full_name && profile.full_name !== r.fullName) out.existingName = profile.full_name;
      if (options.updateNames && nameDiffers) out.rename = true;
      // An English name missing in the system is always filled in: it is only
      // used to rebuild the default password on a reset, never shown as the name.
      else if (r.nameEn && !profile.full_name_en) out.fillNameEn = true;
      const enrollment = enrollments.get(profile.id);
      out.status = !courseId
        ? "exists"
        : !enrollment
          ? "existing"
          : enrollment.status === "active"
            ? "enrolled"
            : "reactivate";
      if (section && enrollment?.section !== section) {
        out.section = section;
        if (enrollment?.section) out.sectionFrom = enrollment.section;
      }
      return out;
    }

    const loginEmail = r.email ?? syntheticEmail(r.studentId, domain);
    if (takenEmails.has(loginEmail)) {
      out.errors.push("duplicate_email");
      return out;
    }
    out.status = "new";
    if (section) out.section = section;
    out.passwordSource = passwordFor(r, options.passwordMode).source;
    return out;
  });
}

function countRows(rows: { status: ImportRowStatus; rename?: boolean; section?: string }[]) {
  const counts: Partial<Record<ImportRowStatus | "renamed" | "sectioned", number>> = {};
  for (const r of rows) {
    counts[r.status] = (counts[r.status] ?? 0) + 1;
    if (r.rename && r.status !== "error") counts.renamed = (counts.renamed ?? 0) + 1;
    // Students already in the course whose section is filled in or changed.
    if (r.section && r.status === "enrolled") counts.sectioned = (counts.sectioned ?? 0) + 1;
  }
  return counts;
}

/**
 * Upload an Excel / CSV student list. mode=preview only reads and checks;
 * mode=commit re-reads the same file, re-checks everything and applies it.
 */
export async function importStudents(_prev: ImportState, formData: FormData): Promise<ImportState> {
  if (formData.get("mode") === "reset") return {};
  const ctx = await getContext(formData);
  if ("error" in ctx) return { error: ctx.error };
  const mode = formData.get("mode") === "commit" ? "commit" : "preview";
  const options = readOptions(formData);
  if (normalizeSection(formText(formData, "section")) === null) return { error: "invalid_section" };
  const info = fileInfo(formData.get("file"), ctx.course);

  const file = await readUploadedSheet(formData.get("file"));
  if (!file.ok) return { error: file.error };
  const parsed = parseStudentRows(file.rows);
  if (!parsed.ok) return { error: parsed.error };

  let rows: (ImportPreviewRow & { profileId?: string; fillNameEn?: boolean })[];
  try {
    rows = await classify(parsed.rows, ctx.courseId, options);
  } catch (e) {
    console.error("[import] classify failed", e instanceof Error ? e.message : e);
    return { error: "server" };
  }

  const strip = (list: typeof rows): ImportPreviewRow[] =>
    list.map((r) => {
      const { profileId, fillNameEn, ...rest } = r;
      void profileId;
      void fillNameEn;
      return rest;
    });

  if (mode === "preview") {
    return { mode, rows: strip(rows), counts: countRows(rows), fileInfo: info, nonce: Date.now() };
  }

  const allowed = await rateLimit(
    `import:${ctx.userId}`,
    LIMITS.studentImport.limit,
    LIMITS.studentImport.windowSeconds,
  );
  if (!allowed) return { error: "rate_limited" };

  // 1. Create the missing accounts (service role; RLS cannot create auth users).
  const admin = createAdminClient();
  const domain = getServerEnv().SYNTHETIC_EMAIL_DOMAIN;
  const parsedById = new Map(parsed.rows.map((r) => [r.studentId, r]));
  const credentials: ImportCredential[] = [];
  const toCreate = rows.filter((r) => r.status === "new");
  let failed = 0;

  const worker = async (queue: typeof toCreate) => {
    for (let r = queue.shift(); r; r = queue.shift()) {
      const source = parsedById.get(r.studentId)!;
      const chosen = passwordFor(source, options.passwordMode);
      const password = chosen.password ?? generatePassword();
      const { data, error } = await admin.auth.admin.createUser({
        email: r.email ?? syntheticEmail(r.studentId, domain),
        password,
        email_confirm: true,
        app_metadata: { role: "student", student_id: r.studentId },
        user_metadata: { full_name: r.fullName },
      });
      if (error || !data.user) {
        failed++;
        r.status = "error";
        r.errors.push(/already|exists/i.test(error?.message ?? "") ? "duplicate_email" : "create_failed");
        if (!/already|exists/i.test(error?.message ?? "")) {
          console.error("[import] createUser failed", r.studentId, error?.message);
        }
        continue;
      }
      r.profileId = data.user.id;
      r.passwordSource = chosen.source;
      if (chosen.source !== "file") {
        credentials.push({ studentId: r.studentId, fullName: r.fullName, password, source: chosen.source });
      }
      // The profile row is created by a trigger; these two columns are set
      // here (service role only).
      if (r.nameEn || options.mustChangePassword) {
        const { error: profileError } = await admin
          .from("profiles")
          .update({ full_name_en: r.nameEn, must_change_password: options.mustChangePassword })
          .eq("id", data.user.id);
        if (profileError) console.error("[import] profile update failed", r.studentId, profileError.message);
      }
    }
  };
  const queue = [...toCreate];
  await Promise.all(Array.from({ length: 4 }, () => worker(queue)));
  credentials.sort((a, b) => a.studentId.localeCompare(b.studentId));

  // 1b. Existing accounts: names from the file (only when asked), and missing
  // English names. Passwords of existing accounts are never changed here.
  const renamed: string[] = [];
  for (const r of rows) {
    if (!r.profileId || r.status === "new" || r.status === "error") continue;
    if (!r.rename && !r.fillNameEn) continue;
    const update = r.rename
      ? { full_name: r.fullName, ...(r.nameEn ? { full_name_en: r.nameEn } : {}) }
      : { full_name_en: r.nameEn };
    const { error } = await admin.from("profiles").update(update).eq("id", r.profileId).eq("role", "student");
    if (error) {
      console.error("[import] name update failed", r.studentId, error.message);
      r.rename = false;
      continue;
    }
    if (r.rename) renamed.push(r.studentId);
  }

  // 2. Enrol (as the signed-in teacher, so RLS checks the course again).
  if (ctx.courseId) {
    const toEnroll = rows.filter(
      (r) =>
        r.profileId &&
        (r.status === "new" ||
          r.status === "existing" ||
          r.status === "reactivate" ||
          (r.status === "enrolled" && r.section)),
    );
    const enrollment = (r: (typeof rows)[number]) => ({
      course_id: ctx.courseId!,
      student_id: r.profileId!,
      status: "active" as const,
      enrolled_by: ctx.userId,
    });
    // Rows with and without a section go in separate requests: in a mixed one
    // the missing sections would be written as NULL over what is stored.
    const withSection = toEnroll.filter((r) => r.section).map((r) => ({ ...enrollment(r), section: r.section! }));
    const withoutSection = toEnroll.filter((r) => !r.section).map(enrollment);
    const batches = [withSection, withoutSection].flatMap((list) =>
      Array.from({ length: Math.ceil(list.length / 500) }, (_, i) => list.slice(i * 500, (i + 1) * 500)),
    );
    const supabase = await createClient();
    for (const batch of batches) {
      const { error } = await supabase.from("course_enrollments").upsert(
        batch,
        { onConflict: "course_id,student_id" },
      );
      if (error) {
        console.error("[import] enrolment failed", error.message);
        return {
          error: "enroll_failed",
          mode,
          rows: strip(rows),
          counts: { ...countRows(rows), failed },
          credentials,
          fileInfo: info,
          nonce: Date.now(),
        };
      }
    }
  }

  const counts = { ...countRows(rows), failed };
  await writeAudit({
    actorId: ctx.userId,
    action: ctx.courseId ? "course.import_students" : "admin.import_students",
    tableName: ctx.courseId ? "courses" : "profiles",
    recordId: ctx.courseId ?? undefined,
    details: {
      ...counts,
      password_mode: options.passwordMode,
      must_change_password: options.mustChangePassword,
      renamed_student_ids: renamed,
      file_course: info ? `${info.academicYear}/${info.semester} ${info.courseCode} sec ${info.section}` : null,
      section: ctx.courseId ? options.section : null,
    },
  });

  if (ctx.courseId) revalidatePath(`/teacher/courses/${ctx.courseId}`);
  revalidatePath("/admin/users");
  return { mode, rows: strip(rows), counts, credentials, fileInfo: info, nonce: Date.now() };
}
