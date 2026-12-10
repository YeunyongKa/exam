-- =============================================================================
-- Migration 2/4: helper functions and triggers
--
-- Authorization helpers are SECURITY DEFINER so that RLS policies can call
-- them without recursing into the RLS of the tables they read. Every one of
-- them pins search_path to '' and uses fully-qualified names.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Generic triggers
-- -----------------------------------------------------------------------------
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'courses', 'course_enrollments', 'programming_languages',
    'system_settings', 'examinations', 'examination_seb_settings',
    'examination_questions', 'test_cases', 'examination_sessions',
    'student_answers', 'submissions'
  ]
  loop
    execute format(
      'create trigger set_updated_at before update on public.%I
         for each row execute function private.set_updated_at()', t);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Identity helpers used by RLS policies
-- -----------------------------------------------------------------------------

-- Role of the signed-in user, or NULL when signed out or deactivated.
create or replace function private.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select p.role
  from public.profiles p
  where p.id = (select auth.uid())
    and p.is_active;
$$;

create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_app_role() = 'admin', false);
$$;

-- Teacher or administrator.
create or replace function private.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_app_role() in ('teacher', 'admin'), false);
$$;

-- Administrators manage every course; teachers only courses assigned to them.
create or replace function private.is_course_teacher(p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case private.current_app_role()
    when 'admin' then true
    when 'teacher' then exists (
      select 1 from public.course_teachers ct
      where ct.course_id = p_course_id
        and ct.teacher_id = (select auth.uid())
    )
    else false
  end;
$$;

create or replace function private.is_enrolled(p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.current_app_role() = 'student', false)
     and exists (
       select 1 from public.course_enrollments e
       where e.course_id = p_course_id
         and e.student_id = (select auth.uid())
         and e.status = 'active'
     );
$$;

create or replace function private.can_manage_exam(p_exam_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select private.is_course_teacher(x.course_id)
       from public.examinations x where x.id = p_exam_id),
    false);
$$;

-- A student may see an examination once it is published and they are enrolled.
create or replace function private.student_can_view_exam(p_exam_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select x.status in ('published', 'closed') and private.is_enrolled(x.course_id)
       from public.examinations x where x.id = p_exam_id),
    false);
$$;

-- Question text is hidden from students until the examination starts.
create or replace function private.student_can_view_exam_content(p_exam_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select private.student_can_view_exam(x.id) and now() >= x.start_at
       from public.examinations x where x.id = p_exam_id),
    false);
$$;

create or replace function private.can_manage_question(p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select private.can_manage_exam(q.examination_id)
       from public.examination_questions q where q.id = p_question_id),
    false);
$$;

create or replace function private.student_can_view_question(p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select private.student_can_view_exam_content(q.examination_id)
       from public.examination_questions q where q.id = p_question_id),
    false);
$$;

create or replace function private.owns_session(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.examination_sessions s
    where s.id = p_session_id
      and s.student_id = (select auth.uid())
  ) and coalesce(private.current_app_role() = 'student', false);
$$;

create or replace function private.can_manage_session(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select private.can_manage_exam(s.examination_id)
       from public.examination_sessions s where s.id = p_session_id),
    false);
$$;

-- The student may write an answer only while their own session is running,
-- before the server-side deadline and the examination end time, for a
-- question of that examination, in a language the examination allows.
create or replace function private.can_write_answer(
  p_session_id uuid, p_question_id uuid, p_language_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.owns_session(p_session_id)
     and exists (
       select 1
       from public.examination_sessions s
       join public.examinations x on x.id = s.examination_id
       join public.examination_questions q on q.examination_id = x.id
       join public.examination_languages l
         on l.examination_id = x.id and l.language_key = p_language_key
       where s.id = p_session_id
         and q.id = p_question_id
         and s.status = 'in_progress'
         and x.status = 'published'
         and now() >= x.start_at
         and now() < least(s.deadline_at, x.end_at)
     );
$$;

-- Students see their own submission results only after the teacher releases them.
create or replace function private.student_can_view_submission(p_submission_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select private.owns_session(sub.session_id) and x.show_scores_to_students
       from public.submissions sub
       join public.examination_sessions s on s.id = sub.session_id
       join public.examinations x on x.id = s.examination_id
      where sub.id = p_submission_id),
    false);
$$;

create or replace function private.can_manage_submission(p_submission_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select private.can_manage_session(sub.session_id)
       from public.submissions sub where sub.id = p_submission_id),
    false);
$$;

-- -----------------------------------------------------------------------------
-- Profiles: created from auth.users. The role comes ONLY from app_metadata,
-- which users cannot change themselves; user_metadata is user-editable and is
-- used for the display name only.
-- -----------------------------------------------------------------------------
create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.app_role;
begin
  v_role := case new.raw_app_meta_data ->> 'role'
    when 'admin' then 'admin'::public.app_role
    when 'teacher' then 'teacher'::public.app_role
    else 'student'::public.app_role
  end;

  insert into public.profiles (id, role, student_id, staff_id, full_name, email)
  values (
    new.id,
    v_role,
    nullif(new.raw_app_meta_data ->> 'student_id', ''),
    nullif(new.raw_app_meta_data ->> 'staff_id', ''),
    coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(coalesce(new.email, ''), '@', 1)),
    new.email
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_auth_user();

create or replace function private.handle_auth_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function private.handle_auth_user_email_change();

-- Supabase Auth's admin API inserts the auth.users row first and writes
-- app_metadata in a second statement, so the role / IDs are also synced when
-- app_metadata changes. Only keys whose value actually changed are applied,
-- so stale keys can never overwrite newer profile values. app_metadata can
-- only be written with the service role, never by the user.
create or replace function private.handle_auth_user_app_metadata_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := coalesce(old.raw_app_meta_data, '{}'::jsonb);
  v_new jsonb := coalesce(new.raw_app_meta_data, '{}'::jsonb);
begin
  update public.profiles p
     set role = case
           when (v_new ->> 'role') is distinct from (v_old ->> 'role')
                and (v_new ->> 'role') in ('student', 'teacher', 'admin')
             then (v_new ->> 'role')::public.app_role
           else p.role
         end,
         student_id = case
           when (v_new ->> 'student_id') is distinct from (v_old ->> 'student_id')
             then nullif(v_new ->> 'student_id', '')
           else p.student_id
         end,
         staff_id = case
           when (v_new ->> 'staff_id') is distinct from (v_old ->> 'staff_id')
             then nullif(v_new ->> 'staff_id', '')
           else p.staff_id
         end
   where p.id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_app_metadata_changed
  after update of raw_app_meta_data on auth.users
  for each row
  when (old.raw_app_meta_data is distinct from new.raw_app_meta_data)
  execute function private.handle_auth_user_app_metadata_change();

-- Normalise login identifiers so look-ups are exact and case-insensitive.
create or replace function private.normalize_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.student_id := nullif(upper(btrim(new.student_id)), '');
  new.staff_id := nullif(upper(btrim(new.staff_id)), '');
  new.full_name := btrim(new.full_name);
  new.email := nullif(lower(btrim(new.email)), '');
  return new;
end;
$$;

create trigger normalize_profile
  before insert or update on public.profiles
  for each row execute function private.normalize_profile();

-- -----------------------------------------------------------------------------
-- Course membership integrity
-- -----------------------------------------------------------------------------
create or replace function private.check_course_teacher_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = new.teacher_id and role in ('teacher', 'admin')
  ) then
    raise exception 'User % is not a teacher', new.teacher_id
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger check_course_teacher_role
  before insert or update on public.course_teachers
  for each row execute function private.check_course_teacher_role();

create or replace function private.check_enrollment_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles where id = new.student_id and role = 'student'
  ) then
    raise exception 'User % is not a student', new.student_id
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger check_enrollment_role
  before insert or update of student_id on public.course_enrollments
  for each row execute function private.check_enrollment_role();

-- A teacher who creates a course becomes its owner automatically.
create or replace function private.add_course_creator_as_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.created_by is not null and exists (
    select 1 from public.profiles where id = new.created_by and role = 'teacher'
  ) then
    insert into public.course_teachers (course_id, teacher_id, role, assigned_by)
    values (new.id, new.created_by, 'owner', new.created_by)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger add_course_creator_as_owner
  after insert on public.courses
  for each row execute function private.add_course_creator_as_owner();

-- -----------------------------------------------------------------------------
-- Examination integrity
-- -----------------------------------------------------------------------------
create or replace function private.set_exam_published_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end;
$$;

create trigger set_exam_published_at
  before insert or update of status on public.examinations
  for each row execute function private.set_exam_published_at();

-- Server-authoritative session timing: started_at and deadline_at are always
-- computed from the database clock and the examination settings.
create or replace function private.init_exam_session()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exam public.examinations;
begin
  select * into v_exam from public.examinations where id = new.examination_id;

  if not exists (
    select 1 from public.profiles where id = new.student_id and role = 'student'
  ) then
    raise exception 'Only students can have examination sessions'
      using errcode = 'check_violation';
  end if;

  new.started_at := now();
  new.deadline_at := case
    when v_exam.duration_minutes is null then v_exam.end_at
    else least(v_exam.end_at, now() + make_interval(mins => v_exam.duration_minutes))
  end;
  return new;
end;
$$;

create trigger init_exam_session
  before insert on public.examination_sessions
  for each row execute function private.init_exam_session();

create or replace function private.protect_exam_session_timing()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Identity and timing never change after creation.
  new.examination_id := old.examination_id;
  new.student_id := old.student_id;
  new.started_at := old.started_at;
  if current_user not in ('service_role', 'postgres', 'supabase_admin') then
    new.deadline_at := old.deadline_at;
  end if;
  return new;
end;
$$;

create trigger protect_exam_session_timing
  before update on public.examination_sessions
  for each row execute function private.protect_exam_session_timing();

-- Answers: server timestamp and monotonic revision; the session and question
-- of an existing answer can never be changed.
create or replace function private.stamp_student_answer()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.session_id := old.session_id;
    new.question_id := old.question_id;
    new.revision := old.revision + 1;
  else
    new.revision := 1;
  end if;
  new.saved_at := now();
  return new;
end;
$$;

create trigger stamp_student_answer
  before insert or update on public.student_answers
  for each row execute function private.stamp_student_answer();

-- Manual review: record who reviewed and when.
create or replace function private.stamp_submission_review()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.manual_score is distinct from old.manual_score
     or new.review_status is distinct from old.review_status
     or new.review_note is distinct from old.review_note then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;

create trigger stamp_submission_review
  before update on public.submissions
  for each row execute function private.stamp_submission_review();

-- -----------------------------------------------------------------------------
-- Audit trail
-- -----------------------------------------------------------------------------
create or replace function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_id text;
begin
  if tg_op in ('UPDATE', 'DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then v_new := to_jsonb(new); end if;

  -- Skip no-op updates (only updated_at changed).
  if tg_op = 'UPDATE'
     and (v_old - 'updated_at') = (v_new - 'updated_at') then
    return null;
  end if;

  v_id := coalesce(v_new ->> 'id', v_old ->> 'id',
                   concat_ws(':', coalesce(v_new, v_old) ->> 'course_id',
                                  coalesce(v_new, v_old) ->> 'teacher_id',
                                  coalesce(v_new, v_old) ->> 'examination_id',
                                  coalesce(v_new, v_old) ->> 'key'));

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (auth.uid(), lower(tg_op), tg_table_name, v_id, v_old, v_new);
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'courses', 'course_teachers', 'course_enrollments',
    'programming_languages', 'system_settings', 'examinations',
    'examination_seb_settings', 'examination_languages',
    'examination_questions', 'test_cases', 'examination_sessions'
  ]
  loop
    execute format(
      'create trigger audit_row_change after insert or update or delete on public.%I
         for each row execute function private.audit_row_change()', t);
  end loop;
end;
$$;

-- Submissions are audited on update/delete only (inserts are frequent and
-- already timestamped); this captures every score change.
create trigger audit_row_change
  after update or delete on public.submissions
  for each row execute function private.audit_row_change();

-- -----------------------------------------------------------------------------
-- RPCs exposed through the Data API
-- -----------------------------------------------------------------------------

-- Administrator updates another user's role / status / identifiers.
-- Runs with the caller's identity so the audit trail records the actor.
create or replace function public.admin_update_user(
  p_user_id   uuid,
  p_role      public.app_role,
  p_is_active boolean,
  p_full_name text,
  p_student_id text default null,
  p_staff_id   text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
  v_target public.profiles;
begin
  if not private.is_admin() then
    raise exception 'Only administrators can update users' using errcode = '42501';
  end if;

  select * into v_target from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;

  if p_user_id = auth.uid() and (p_role <> 'admin' or not p_is_active) then
    raise exception 'You cannot remove your own administrator access'
      using errcode = '42501';
  end if;

  if p_role = 'student' and nullif(btrim(coalesce(p_student_id, '')), '') is null then
    raise exception 'A student ID is required for students' using errcode = '23514';
  end if;

  -- Never leave the system without an active administrator.
  if v_target.role = 'admin' and v_target.is_active
     and (p_role <> 'admin' or not p_is_active)
     and (select count(*) from public.profiles where role = 'admin' and is_active) <= 1 then
    raise exception 'At least one active administrator is required' using errcode = '42501';
  end if;

  update public.profiles
     set role = p_role,
         is_active = p_is_active,
         full_name = coalesce(p_full_name, full_name),
         student_id = case when p_role = 'student' then p_student_id else null end,
         staff_id = case when p_role = 'student' then null else p_staff_id end
   where id = p_user_id
  returning * into v_profile;

  -- Keep app_metadata in step, so the role also travels in the JWT.
  update auth.users
     set raw_app_meta_data = (coalesce(raw_app_meta_data, '{}'::jsonb) - 'student_id' - 'staff_id')
                             || jsonb_strip_nulls(jsonb_build_object(
                                  'role', v_profile.role::text,
                                  'student_id', v_profile.student_id,
                                  'staff_id', v_profile.staff_id))
   where id = p_user_id;

  return v_profile;
end;
$$;

-- Server-side audit entries (sign-in, account creation...). Backend only.
create or replace function public.write_audit_log(
  p_actor_id uuid,
  p_action text,
  p_table_name text default null,
  p_record_id text default null,
  p_details jsonb default null,
  p_ip_address text default null,
  p_user_agent text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ip inet;
begin
  begin
    v_ip := nullif(p_ip_address, '')::inet;
  exception when others then
    v_ip := null;
  end;
  insert into public.audit_logs (actor_id, action, table_name, record_id, new_data, ip_address, user_agent)
  values (p_actor_id, p_action, p_table_name, p_record_id, p_details, v_ip, left(p_user_agent, 1000));
end;
$$;

-- Fixed-window rate limiter for serverless route handlers. Backend only.
-- Returns true when the call is allowed.
create or replace function public.check_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hits integer;
begin
  if p_limit < 1 or p_window_seconds < 1 then
    raise exception 'Invalid rate limit parameters';
  end if;

  insert into private.rate_limits as r (key, window_start, hits)
  values (left(p_key, 200), now(), 1)
  on conflict (key) do update
    set hits = case
          when r.window_start <= now() - make_interval(secs => p_window_seconds) then 1
          else r.hits + 1
        end,
        window_start = case
          when r.window_start <= now() - make_interval(secs => p_window_seconds) then now()
          else r.window_start
        end
  returning hits into v_hits;

  return v_hits <= p_limit;
end;
$$;

-- Remove stale rate-limit rows (call from a scheduled job if desired).
create or replace function private.purge_rate_limits(p_older_than interval default interval '1 day')
returns integer
language sql
security definer
set search_path = ''
as $$
  with d as (
    delete from private.rate_limits where window_start < now() - p_older_than returning 1
  )
  select count(*)::integer from d;
$$;

-- First administrator bootstrap. Run from the Supabase SQL editor (as the
-- postgres role) after creating the user under Authentication > Users:
--   select private.bootstrap_admin('you@university.ac.th');
create or replace function private.bootstrap_admin(p_email text)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
begin
  update public.profiles
     set role = 'admin', is_active = true, student_id = null
   where email = lower(btrim(p_email))
  returning * into v_profile;

  if not found then
    raise exception 'No user with email %', p_email;
  end if;

  update auth.users
     set raw_app_meta_data = (coalesce(raw_app_meta_data, '{}'::jsonb) - 'student_id')
                             || '{"role":"admin"}'::jsonb
   where id = v_profile.id;

  return v_profile;
end;
$$;
