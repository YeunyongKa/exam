-- =============================================================================
-- Migration 6 (Phase 2): course and examination management
--
-- Run this AFTER migrations 1-5. It only adds or replaces policies, functions
-- and triggers; it does not change or delete any data.
--
--   1. Courses: only assigned teachers (and admins) can read a course. The
--      "creator can read" clause from Phase 1 is removed, so a teacher whom an
--      administrator removes from a course loses access to it.
--   2. Examinations: allowed status changes, and checks that an examination is
--      complete before it can be published.
--   3. Questions, test cases and allowed languages are locked once any student
--      has started the examination (grading must stay consistent).
--   4. RPCs: reorder questions, duplicate an examination.
--   5. Grants, including service_role (server code).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Courses
-- -----------------------------------------------------------------------------
-- The app now creates a course with a client-generated id and without
-- RETURNING, so the creator clause is no longer needed.
drop policy if exists courses_select on public.courses;
create policy courses_select on public.courses
  for select to authenticated
  using (
    (select private.is_course_teacher(id))
    or (select private.is_enrolled(id))
  );

-- -----------------------------------------------------------------------------
-- 2. Examination lifecycle
-- -----------------------------------------------------------------------------

-- Does any student have a session (started the examination)? Used by the
-- content lock below and by the app to show the lock.
create or replace function private.exam_has_sessions(p_exam_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.examination_sessions s where s.examination_id = p_exam_id
  );
$$;

-- Lists what is missing before an examination can be published.
-- Returns an empty array when it is ready.
create or replace function private.exam_publish_problems(p_exam_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_exam public.examinations;
  v_problems text[] := '{}';
begin
  select * into v_exam from public.examinations where id = p_exam_id;
  if not found then
    return array['not_found'];
  end if;

  if not exists (select 1 from public.examination_questions where examination_id = p_exam_id) then
    v_problems := v_problems || 'no_questions'::text;
  end if;

  if exists (
    select 1 from public.examination_questions q
    where q.examination_id = p_exam_id
      and not exists (select 1 from public.test_cases t where t.question_id = q.id)
  ) then
    v_problems := v_problems || 'question_without_test_cases'::text;
  end if;

  if not exists (
    select 1
    from public.examination_languages l
    join public.programming_languages pl on pl.key = l.language_key
    where l.examination_id = p_exam_id and pl.is_enabled
  ) then
    v_problems := v_problems || 'no_languages'::text;
  end if;

  if v_exam.end_at <= now() then
    v_problems := v_problems || 'end_in_past'::text;
  end if;

  return v_problems;
end;
$$;

create or replace function private.check_examination_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- New examinations always start as drafts; publishing goes through the
  -- checks in check_examination_update.
  if new.status <> 'draft' then
    raise exception 'EXAM_MUST_START_AS_DRAFT' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists check_examination_insert on public.examinations;
create trigger check_examination_insert
  before insert on public.examinations
  for each row execute function private.check_examination_insert();

create or replace function private.check_examination_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_problems text[];
begin
  if new.course_id is distinct from old.course_id then
    raise exception 'EXAM_COURSE_IMMUTABLE' using errcode = 'check_violation';
  end if;

  if new.status is distinct from old.status then
    -- draft -> published -> closed -> archived, with these ways back:
    -- published -> draft (only before anyone starts), closed -> published
    -- (re-open), archived -> closed.
    if not (
      (old.status, new.status) in (
        ('draft'::public.exam_status, 'published'::public.exam_status),
        ('draft', 'archived'),
        ('published', 'draft'),
        ('published', 'closed'),
        ('closed', 'published'),
        ('closed', 'archived'),
        ('archived', 'closed')
      )
    ) then
      raise exception 'EXAM_INVALID_TRANSITION' using errcode = 'check_violation',
        detail = format('%s -> %s', old.status, new.status);
    end if;

    if new.status = 'draft' and private.exam_has_sessions(new.id) then
      raise exception 'EXAM_HAS_SESSIONS' using errcode = 'check_violation';
    end if;
  end if;

  if new.status = 'published' and old.status <> 'published' then
    -- exam_publish_problems reads the stored row, which still has the old
    -- end_at inside this trigger, so the end time is checked here instead.
    v_problems := array_remove(private.exam_publish_problems(new.id), 'end_in_past');
    if new.end_at <= now() then
      v_problems := v_problems || 'end_in_past'::text;
    end if;
    if cardinality(v_problems) > 0 then
      raise exception 'EXAM_NOT_PUBLISHABLE' using errcode = 'check_violation',
        detail = array_to_string(v_problems, ',');
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists check_examination_update on public.examinations;
create trigger check_examination_update
  before update on public.examinations
  for each row execute function private.check_examination_update();

-- -----------------------------------------------------------------------------
-- 3. Content lock: once a student has started, the questions, test cases and
-- allowed languages of the examination can no longer change.
--
-- Only applied to signed-in users (the `authenticated` role, i.e. teachers
-- and administrators in the browser). Backend maintenance with the service
-- role and cascading deletes run by the database owner are not blocked.
-- The function is SECURITY INVOKER on purpose, so current_user is the caller.
-- -----------------------------------------------------------------------------
create or replace function private.guard_exam_content()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_exam_id uuid;
  v_row record;
begin
  if current_user <> 'authenticated' then
    return coalesce(new, old);
  end if;

  if tg_op = 'DELETE' then v_row := old; else v_row := new; end if;

  if tg_table_name = 'test_cases' then
    select q.examination_id into v_exam_id
    from public.examination_questions q where q.id = v_row.question_id;
  else
    v_exam_id := v_row.examination_id;
  end if;

  if v_exam_id is not null and private.exam_has_sessions(v_exam_id) then
    raise exception 'EXAM_CONTENT_LOCKED' using errcode = 'check_violation';
  end if;

  -- A question or test case cannot be moved to another examination/question.
  -- (Nested IFs: PL/pgSQL does not short-circuit, and NEW of each table has
  -- different columns.)
  if tg_op = 'UPDATE' then
    if tg_table_name = 'test_cases' then
      if new.question_id is distinct from old.question_id then
        raise exception 'EXAM_CONTENT_LOCKED' using errcode = 'check_violation';
      end if;
    elsif tg_table_name = 'examination_questions' then
      if new.examination_id is distinct from old.examination_id then
        raise exception 'EXAM_CONTENT_LOCKED' using errcode = 'check_violation';
      end if;
    end if;
  end if;

  return coalesce(new, old);
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['examination_questions', 'test_cases', 'examination_languages']
  loop
    execute format('drop trigger if exists guard_exam_content on public.%I', t);
    execute format(
      'create trigger guard_exam_content before insert or update or delete on public.%I
         for each row execute function private.guard_exam_content()', t);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. RPCs (SECURITY INVOKER: they run with the caller's rights, so RLS and the
-- triggers above apply exactly as for direct table access)
-- -----------------------------------------------------------------------------

-- Sets question order in one statement (positions are a deferred unique key).
create or replace function public.reorder_exam_questions(
  p_examination_id uuid,
  p_question_ids uuid[]
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not private.can_manage_exam(p_examination_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  if cardinality(p_question_ids) <> (
       select count(*) from public.examination_questions where examination_id = p_examination_id)
     or cardinality(p_question_ids) <> (select count(distinct x) from unnest(p_question_ids) x)
     or exists (
       select 1 from unnest(p_question_ids) x
       where not exists (
         select 1 from public.examination_questions q
         where q.id = x and q.examination_id = p_examination_id))
  then
    raise exception 'The list must contain every question of the examination exactly once'
      using errcode = '22023';
  end if;

  update public.examination_questions q
     set position = t.ord
    from unnest(p_question_ids) with ordinality as t(id, ord)
   where q.id = t.id
     and q.examination_id = p_examination_id
     and q.position is distinct from t.ord;
end;
$$;

-- Copies an examination (settings, allowed languages, questions and test
-- cases) as a new draft in the same or another course the caller teaches.
-- Sessions, answers and submissions are never copied.
create or replace function public.duplicate_examination(
  p_examination_id uuid,
  p_title text,
  p_course_id uuid default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_src public.examinations;
  v_new_id uuid := gen_random_uuid();
  v_q record;
  v_new_q uuid;
begin
  select * into v_src from public.examinations where id = p_examination_id;
  if not found or not private.can_manage_exam(p_examination_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_course_id is not null and not private.is_course_teacher(p_course_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  insert into public.examinations (
    id, course_id, title, description, instructions, status, start_at, end_at,
    duration_minutes, show_scores_to_students, show_feedback_to_students,
    require_fullscreen, max_tab_switch_warnings, max_fullscreen_exits,
    allow_copy_paste, allow_right_click, allow_leave_page, show_warnings,
    require_seb, created_by)
  values (
    v_new_id, coalesce(p_course_id, v_src.course_id),
    left(coalesce(nullif(btrim(p_title), ''), v_src.title), 200),
    v_src.description, v_src.instructions, 'draft', v_src.start_at, v_src.end_at,
    v_src.duration_minutes, false, false,
    v_src.require_fullscreen, v_src.max_tab_switch_warnings, v_src.max_fullscreen_exits,
    v_src.allow_copy_paste, v_src.allow_right_click, v_src.allow_leave_page, v_src.show_warnings,
    v_src.require_seb, auth.uid());

  insert into public.examination_languages (examination_id, language_key)
  select v_new_id, language_key
  from public.examination_languages where examination_id = p_examination_id;

  for v_q in
    select * from public.examination_questions
    where examination_id = p_examination_id order by position
  loop
    v_new_q := gen_random_uuid();
    insert into public.examination_questions (
      id, examination_id, position, title, description, starter_code, max_score,
      time_limit_ms, memory_limit_kb, scoring_mode, comparison_mode)
    values (
      v_new_q, v_new_id, v_q.position, v_q.title, v_q.description, v_q.starter_code,
      v_q.max_score, v_q.time_limit_ms, v_q.memory_limit_kb, v_q.scoring_mode,
      v_q.comparison_mode);

    insert into public.test_cases (question_id, position, input, expected_output, is_hidden, weight, note)
    select v_new_q, position, input, expected_output, is_hidden, weight, note
    from public.test_cases where question_id = v_q.id;
  end loop;

  return v_new_id;
end;
$$;

-- Readiness of an examination for the teacher's UI (empty array = ready).
create or replace function public.examination_publish_problems(p_examination_id uuid)
returns text[]
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not private.can_manage_exam(p_examination_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return private.exam_publish_problems(p_examination_id);
end;
$$;

-- Whether any student has started the examination (content is locked).
create or replace function public.examination_is_locked(p_examination_id uuid)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not private.can_manage_exam(p_examination_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return private.exam_has_sessions(p_examination_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Grants
-- -----------------------------------------------------------------------------
revoke all on function private.exam_has_sessions(uuid) from public, anon;
revoke all on function private.exam_publish_problems(uuid) from public, anon;
revoke all on function private.check_examination_insert() from public, anon, authenticated;
revoke all on function private.check_examination_update() from public, anon, authenticated;
-- guard_exam_content runs as the caller, and so do the helpers it calls.
grant execute on function private.guard_exam_content() to authenticated, service_role;
grant execute on function private.exam_has_sessions(uuid) to authenticated, service_role;
grant execute on function private.exam_publish_problems(uuid) to authenticated, service_role;

revoke all on function public.reorder_exam_questions(uuid, uuid[]) from public, anon;
revoke all on function public.duplicate_examination(uuid, text, uuid) from public, anon;
revoke all on function public.examination_publish_problems(uuid) from public, anon;
revoke all on function public.examination_is_locked(uuid) from public, anon;
grant execute on function public.reorder_exam_questions(uuid, uuid[]) to authenticated, service_role;
grant execute on function public.duplicate_examination(uuid, text, uuid) to authenticated, service_role;
grant execute on function public.examination_publish_problems(uuid) to authenticated, service_role;
grant execute on function public.examination_is_locked(uuid) to authenticated, service_role;

-- Server code runs as service_role. Re-state its table privileges (same as
-- migration 5) so this file is safe to run on any project.
grant usage on schema public to service_role;
grant usage on schema private to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
