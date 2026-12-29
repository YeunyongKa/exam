"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fieldErrors } from "@/lib/validation/users";
import {
  MAX_IDS_PER_ADD,
  assignTeacherSchema,
  courseSchema,
  parseStudentIdList,
} from "@/lib/validation/courses";
import { normalizeSection } from "@/lib/sections";
import { dbErrorState, formText, isUuid, staffGuard, type FormState } from "./helpers";

function courseValues(formData: FormData) {
  return {
    code: formText(formData, "code"),
    name: formText(formData, "name"),
    description: formText(formData, "description"),
    academicYear: formText(formData, "academicYear"),
    semester: formText(formData, "semester"),
    isActive: formData.get("isActive"),
  };
}

// -----------------------------------------------------------------------------
// Courses
// -----------------------------------------------------------------------------
export async function createCourse(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const parsed = courseSchema.safeParse({ ...courseValues(formData), isActive: "on" });
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const v = parsed.data;

  // The id is generated here and the row is inserted without RETURNING: a
  // teacher can only read the course once the database has made them its
  // owner (AFTER INSERT trigger).
  const id = crypto.randomUUID();
  const supabase = await createClient();
  const { error } = await supabase.from("courses").insert({
    id,
    code: v.code,
    name: v.name,
    description: v.description,
    academic_year: v.academicYear,
    semester: v.semester,
    created_by: g.user.id,
  });
  if (error) {
    if (error.code === "23505") return { fields: { code: "duplicate_course" } };
    return dbErrorState(error, "courses.create");
  }
  revalidatePath("/teacher");
  redirect(`/teacher/courses/${id}${g.user.role === "admin" ? "?tab=teachers" : ""}`);
}

export async function updateCourse(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const courseId = formData.get("courseId");
  if (!isUuid(courseId)) return { error: "forbidden" };
  const parsed = courseSchema.safeParse(courseValues(formData));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const v = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("courses")
    .update({
      code: v.code,
      name: v.name,
      description: v.description,
      academic_year: v.academicYear,
      semester: v.semester,
      is_active: v.isActive,
    })
    .eq("id", courseId)
    .select("id");
  if (error) {
    if (error.code === "23505") return { fields: { code: "duplicate_course" } };
    return dbErrorState(error, "courses.update");
  }
  if (!data?.length) return { error: "forbidden" };
  revalidatePath(`/teacher/courses/${courseId}`);
  revalidatePath("/teacher");
  return { ok: true, nonce: Date.now() };
}

export async function deleteCourse(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  if (g.user.role !== "admin") return { error: "forbidden" };
  const courseId = formData.get("courseId");
  if (!isUuid(courseId)) return { error: "forbidden" };

  const supabase = await createClient();
  const { data, error } = await supabase.from("courses").delete().eq("id", courseId).select("id, code");
  if (error) {
    if (error.code === "23503") return { error: "course_has_exams" };
    return dbErrorState(error, "courses.delete");
  }
  if (!data?.length) return { error: "forbidden" };
  revalidatePath("/teacher");
  redirect("/teacher");
}

// -----------------------------------------------------------------------------
// Teachers of a course (administrators only; RLS enforces it as well)
// -----------------------------------------------------------------------------
export async function assignTeacher(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  if (g.user.role !== "admin") return { error: "forbidden" };
  const parsed = assignTeacherSchema.safeParse({
    courseId: formData.get("courseId"),
    teacherId: formData.get("teacherId"),
    role: formData.get("role"),
  });
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const v = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase
    .from("course_teachers")
    .upsert(
      { course_id: v.courseId, teacher_id: v.teacherId, role: v.role, assigned_by: g.user.id },
      { onConflict: "course_id,teacher_id" },
    );
  if (error) return dbErrorState(error, "courses.assignTeacher");
  revalidatePath(`/teacher/courses/${v.courseId}`);
  return { ok: true, nonce: Date.now() };
}

export async function removeTeacher(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  if (g.user.role !== "admin") return { error: "forbidden" };
  const courseId = formData.get("courseId");
  const teacherId = formData.get("teacherId");
  if (!isUuid(courseId) || !isUuid(teacherId)) return { error: "forbidden" };

  const supabase = await createClient();
  const { error } = await supabase
    .from("course_teachers")
    .delete()
    .eq("course_id", courseId)
    .eq("teacher_id", teacherId);
  if (error) return dbErrorState(error, "courses.removeTeacher");
  revalidatePath(`/teacher/courses/${courseId}`);
  return { ok: true, nonce: Date.now() };
}

// -----------------------------------------------------------------------------
// Enrolments (course teachers; RLS checks the course)
// -----------------------------------------------------------------------------
/** Enrols existing student accounts by student ID (pasted list). */
export async function enrollStudentsById(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const courseId = formData.get("courseId");
  if (!isUuid(courseId)) return { error: "forbidden" };

  const { ids, invalid } = parseStudentIdList(formText(formData, "studentIds"));
  if (ids.length === 0 && invalid.length === 0) return { fields: { studentIds: "required" } };
  if (ids.length > MAX_IDS_PER_ADD) return { fields: { studentIds: "too_many_ids" } };
  const section = normalizeSection(formText(formData, "section"));
  if (section === null) return { fields: { section: "invalid_section" } };

  const supabase = await createClient();
  const found: { id: string; student_id: string }[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, student_id")
      .eq("role", "student")
      .in("student_id", ids.slice(i, i + 200));
    if (error) return dbErrorState(error, "enroll.lookup");
    for (const p of data ?? []) if (p.student_id) found.push({ id: p.id, student_id: p.student_id });
  }
  const foundIds = new Set(found.map((p) => p.student_id));
  const unknown = ids.filter((id) => !foundIds.has(id));

  if (found.length > 0) {
    const { error } = await supabase.from("course_enrollments").upsert(
      found.map((p) => ({
        course_id: courseId,
        student_id: p.id,
        status: "active" as const,
        enrolled_by: g.user.id,
        // Left empty: students already in the course keep their section.
        ...(section ? { section } : {}),
      })),
      { onConflict: "course_id,student_id" },
    );
    if (error) return dbErrorState(error, "enroll.upsert");
  }

  revalidatePath(`/teacher/courses/${courseId}`);
  return {
    ok: true,
    nonce: Date.now(),
    info: { enrolled: found.length, unknown: [...unknown, ...invalid] },
  };
}

export async function setEnrollmentStatus(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const enrollmentId = formData.get("enrollmentId");
  const status = formData.get("status");
  if (!isUuid(enrollmentId) || (status !== "active" && status !== "dropped")) return { error: "forbidden" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("course_enrollments")
    .update({ status })
    .eq("id", enrollmentId)
    .select("course_id");
  if (error) return dbErrorState(error, "enroll.status");
  if (!data?.length) return { error: "forbidden" };
  revalidatePath(`/teacher/courses/${data[0].course_id}`);
  return { ok: true, nonce: Date.now() };
}

export async function removeEnrollment(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const enrollmentId = formData.get("enrollmentId");
  if (!isUuid(enrollmentId)) return { error: "forbidden" };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("course_enrollments")
    .delete()
    .eq("id", enrollmentId)
    .select("course_id");
  if (error) return dbErrorState(error, "enroll.remove");
  if (!data?.length) return { error: "forbidden" };
  revalidatePath(`/teacher/courses/${data[0].course_id}`);
  return { ok: true, nonce: Date.now() };
}

/** Most enrolments one bulk action accepts, and how many go in one request (keeps URLs and statements short). */
const MAX_BULK_ENROLLMENTS = 2000;
const BULK_CHUNK = 100;

/**
 * Drops, re-enrols, removes or sets the section of many students of one course at once. Only the
 * enrolment changes: accounts, exam sessions and scores are never touched.
 * RLS limits the rows to courses the caller teaches; the course filter keeps
 * a request to the one course the teacher is looking at.
 */
export async function bulkUpdateEnrollments(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const courseId = formData.get("courseId");
  const op = formData.get("op");
  if (!isUuid(courseId) || (op !== "drop" && op !== "reactivate" && op !== "remove" && op !== "section")) {
    return { error: "forbidden" };
  }
  const section = normalizeSection(formText(formData, "section"));
  if (section === null) return { error: "invalid_section" };
  const ids = [...new Set(formData.getAll("enrollmentId").filter(isUuid))];
  if (ids.length === 0) return { error: "no_students_selected" };
  if (ids.length > MAX_BULK_ENROLLMENTS) return { error: "too_many_students" };

  const supabase = await createClient();
  let changed = 0;
  let failed: FormState | null = null;
  for (let i = 0; i < ids.length && !failed; i += BULK_CHUNK) {
    const chunk = ids.slice(i, i + BULK_CHUNK);
    const table = supabase.from("course_enrollments");
    const status = op === "drop" ? ("dropped" as const) : ("active" as const);
    const { data, error } = await (op === "remove"
      ? table.delete().eq("course_id", courseId).in("id", chunk).select("id")
      : op === "section"
        ? table.update({ section: section || null }).eq("course_id", courseId).in("id", chunk).select("id")
        : table.update({ status }).eq("course_id", courseId).neq("status", status).in("id", chunk).select("id"));
    if (error) failed = dbErrorState(error, `enroll.bulk.${op}`);
    else changed += data?.length ?? 0;
  }

  // Also after a failure: earlier chunks may already have gone through.
  if (changed > 0) revalidatePath(`/teacher/courses/${courseId}`);
  if (failed) return failed;
  return { ok: true, nonce: Date.now(), info: { changed, op } };
}

/**
 * Deletes the accounts of many students of a course, with their exam work.
 * The database function decides per student: accounts used in another course,
 * and (unless includeWork) accounts with exam work here, are kept and only
 * leave this course. It also checks the typed course code.
 */
export async function deleteCourseStudents(_prev: FormState, formData: FormData): Promise<FormState> {
  const g = await staffGuard();
  if ("error" in g) return { error: g.error };
  const courseId = formData.get("courseId");
  if (!isUuid(courseId)) return { error: "forbidden" };
  const ids = [...new Set(formData.getAll("enrollmentId").filter(isUuid))];
  if (ids.length === 0) return { error: "no_students_selected" };
  if (ids.length > MAX_BULK_ENROLLMENTS) return { error: "too_many_students" };

  const supabase = await createClient();
  let deleted = 0;
  let kept = 0;
  let failed: FormState | null = null;
  for (let i = 0; i < ids.length && !failed; i += BULK_CHUNK) {
    const { data, error } = await supabase
      .rpc("delete_course_students", {
        p_course_id: courseId,
        p_enrollment_ids: ids.slice(i, i + BULK_CHUNK),
        p_confirm_code: formText(formData, "confirmCode"),
        p_include_work: formData.get("includeWork") === "on",
      })
      .single();
    if (error) failed = dbErrorState(error, "enroll.deleteAccounts");
    else {
      deleted += data.deleted;
      kept += data.kept;
    }
  }

  if (deleted + kept > 0) revalidatePath(`/teacher/courses/${courseId}`);
  if (failed) return failed;
  return { ok: true, nonce: Date.now(), info: { op: "delete", changed: deleted, kept } };
}
