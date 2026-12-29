-- =============================================================================
-- Delete the accounts of many students of a course at once
--
-- Run this AFTER 20261225000200_delete_archived_exam.sql. Safe to re-run. It
-- only adds functions; running this file does not delete or change any data.
--
-- Deleting an account removes the sign-in and, through foreign keys, every
-- enrolment, exam session, answer, submission and score of that student. So
-- the rules are checked here, not only on the page:
--   * the caller teaches the course (or is an administrator) and typed the
--     course code (COURSE_CODE_MISMATCH),
--   * nobody chosen is taking an examination now (STUDENTS_IN_EXAM),
--   * an account that is used elsewhere is kept: enrolled in another course
--     (dropped counts too), exam work in another course, or not a student,
--   * an account with exam work in this course is kept unless the caller asks
--     for p_include_work.
-- Students whose account is kept only leave this course.
-- =============================================================================
create or replace function private.course_student_usage(p_course_id uuid)
returns table (enrollment_id uuid, student_id uuid, in_exam boolean, elsewhere boolean, has_work boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.student_id,
    exists (
      select 1 from public.examination_sessions s
      join public.examinations x on x.id = s.examination_id
      where s.student_id = e.student_id and x.course_id = p_course_id
        and s.status = 'in_progress'
        and now() < private.session_closes_at(s.deadline_at, x.end_at, s.extra_seconds)),
    p.role <> 'student'
      or exists (
        select 1 from public.course_enrollments o
        where o.student_id = e.student_id and o.course_id <> p_course_id)
      or exists (
        select 1 from public.examination_sessions s
        join public.examinations x on x.id = s.examination_id
        where s.student_id = e.student_id and x.course_id <> p_course_id),
    exists (
      select 1 from public.examination_sessions s
      join public.examinations x on x.id = s.examination_id
      where s.student_id = e.student_id and x.course_id = p_course_id)
  from public.course_enrollments e
  join public.profiles p on p.id = e.student_id
  where e.course_id = p_course_id;
$$;
revoke all on function private.course_student_usage(uuid) from public, anon, authenticated;

-- What deleting would do to each student of the course, for the confirmation.
create or replace function public.course_student_usage(p_course_id uuid)
returns table (enrollment_id uuid, in_exam boolean, elsewhere boolean, has_work boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce(private.is_course_teacher(p_course_id), false) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
    select u.enrollment_id, u.in_exam, u.elsewhere, u.has_work
    from private.course_student_usage(p_course_id) u;
end;
$$;

create or replace function public.delete_course_students(
  p_course_id uuid,
  p_enrollment_ids uuid[],
  p_confirm_code text,
  p_include_work boolean default false
)
returns table (deleted integer, kept integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_delete uuid[];
  v_keep uuid[];
begin
  if not coalesce(private.is_course_teacher(p_course_id), false) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select c.code into v_code from public.courses c where c.id = p_course_id;
  if btrim(coalesce(p_confirm_code, '')) <> btrim(v_code) then
    raise exception 'COURSE_CODE_MISMATCH' using errcode = 'check_violation';
  end if;

  -- Lock the students first: a new enrolment or exam session needs their
  -- profile row, so nothing can start between the check and the delete.
  perform 1 from public.profiles p
  where p.id in (
    select e.student_id from public.course_enrollments e
    where e.course_id = p_course_id and e.id = any (p_enrollment_ids))
  order by p.id
  for update;

  if exists (
    select 1 from private.course_student_usage(p_course_id) u
    where u.enrollment_id = any (p_enrollment_ids) and u.in_exam) then
    raise exception 'STUDENTS_IN_EXAM' using errcode = 'check_violation';
  end if;

  select
    coalesce(array_agg(u.student_id) filter (where d.ok), '{}'),
    coalesce(array_agg(u.enrollment_id) filter (where not d.ok), '{}')
  into v_delete, v_keep
  from private.course_student_usage(p_course_id) u
  cross join lateral (select not u.elsewhere and (coalesce(p_include_work, false) or not u.has_work) as ok) d
  where u.enrollment_id = any (p_enrollment_ids);

  delete from public.course_enrollments e where e.id = any (v_keep);
  -- Cascades to the profile and everything that belongs to the student.
  delete from auth.users a where a.id = any (v_delete);

  return query select cardinality(v_delete), cardinality(v_keep);
end;
$$;

revoke all on function public.course_student_usage(uuid) from public, anon;
grant execute on function public.course_student_usage(uuid) to authenticated, service_role;
revoke all on function public.delete_course_students(uuid, uuid[], text, boolean) from public, anon;
grant execute on function public.delete_course_students(uuid, uuid[], text, boolean) to authenticated, service_role;
