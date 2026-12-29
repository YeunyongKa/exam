-- =============================================================================
-- Class sections (หมู่เรียน) within a course
--
-- Run this AFTER 20261229000100_delete_course_students.sql and BEFORE
-- deploying the app version that uses it. Safe to re-run. It only adds two
-- empty columns and functions; it does not change or delete existing data, and
-- the previous app version keeps working after it has run.
--
--   * course_enrollments.section: the student's section, e.g. "1" (from the
--     reg file name 2569_2_2221321_SEC_1.csv). NULL = not known yet. A student
--     is in at most one section of a course.
--   * examinations.sections: NULL = open to every section (all existing
--     examinations); otherwise only students of these sections can see and
--     take it. Enforced here, so it also holds for direct API calls.
--   * A student who has already started keeps access when the sections of the
--     examination, or the student's section, change afterwards. Nobody is
--     thrown out of a running examination by a settings change.
-- =============================================================================

-- "01" and "1", "a" and "A" are the same section. '' becomes NULL.
create or replace function private.normalize_section(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(regexp_replace(upper(btrim(p)), '^0+(?=.)', ''), '');
$$;

alter table public.course_enrollments
  add column if not exists section text
    check (section ~ '^[A-Z0-9][A-Z0-9._-]{0,15}$');
alter table public.examinations
  add column if not exists sections text[]
    check (cardinality(sections) between 1 and 100 and array_position(sections, null) is null);

comment on column public.course_enrollments.section is
  'Class section within the course, e.g. 1. NULL = unknown.';
comment on column public.examinations.sections is
  'Sections that may take the examination. NULL = every section.';

create or replace function private.normalize_enrollment_section()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.section := private.normalize_section(new.section);
  return new;
end;
$$;

drop trigger if exists normalize_section on public.course_enrollments;
create trigger normalize_section
  before insert or update of section on public.course_enrollments
  for each row execute function private.normalize_enrollment_section();

create or replace function private.normalize_exam_sections()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.sections is not null then
    new.sections := array(
      select distinct private.normalize_section(s) from unnest(new.sections) s
      where private.normalize_section(s) is not null order by 1);
  end if;
  return new;
end;
$$;

drop trigger if exists normalize_sections on public.examinations;
create trigger normalize_sections
  before insert or update of sections on public.examinations
  for each row execute function private.normalize_exam_sections();

-- -----------------------------------------------------------------------------
-- Who may see an examination
-- -----------------------------------------------------------------------------
create or replace function private.in_exam_sections(p_exam_id uuid, p_course_id uuid, p_sections text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_sections is null
    or exists (
      select 1 from public.course_enrollments e
      where e.course_id = p_course_id
        and e.student_id = (select auth.uid())
        and e.section = any (p_sections))
    or exists (
      select 1 from public.examination_sessions s
      where s.examination_id = p_exam_id
        and s.student_id = (select auth.uid()));
$$;

-- Every student check (questions, start, answers, images) goes through this one.
create or replace function private.student_can_view_exam(p_exam_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select x.status in ('published', 'closed')
        and private.is_enrolled(x.course_id)
        and private.in_exam_sections(x.id, x.course_id, x.sections)
       from public.examinations x where x.id = p_exam_id),
    false);
$$;

drop policy if exists examinations_select on public.examinations;
create policy examinations_select on public.examinations
  for select to authenticated
  using (
    (select private.is_course_teacher(course_id))
    or (status in ('published', 'closed')
        and (select private.is_enrolled(course_id))
        and (select private.in_exam_sections(id, course_id, sections)))
  );

-- -----------------------------------------------------------------------------
-- Sections of a course with the number of students, for lists and filters.
-- SECURITY INVOKER: teachers get their own courses, administrators all.
-- -----------------------------------------------------------------------------
create or replace function public.course_section_counts(p_course_id uuid default null)
returns table (course_id uuid, section text, active integer, total integer)
language sql
stable
security invoker
set search_path = ''
as $$
  select e.course_id, e.section,
    (count(*) filter (where e.status = 'active'))::integer,
    count(*)::integer
  from public.course_enrollments e
  where p_course_id is null or e.course_id = p_course_id
  group by e.course_id, e.section;
$$;

-- -----------------------------------------------------------------------------
-- Duplicating an examination copies its sections too (otherwise unchanged).
-- -----------------------------------------------------------------------------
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
  v_g record;
  v_groups jsonb := '{}'::jsonb;
  v_new_g uuid;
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
    require_seb, question_order, sections, created_by)
  values (
    v_new_id, coalesce(p_course_id, v_src.course_id),
    left(coalesce(nullif(btrim(p_title), ''), v_src.title), 200),
    v_src.description, v_src.instructions, 'draft', v_src.start_at, v_src.end_at,
    v_src.duration_minutes, false, false,
    v_src.require_fullscreen, v_src.max_tab_switch_warnings, v_src.max_fullscreen_exits,
    v_src.allow_copy_paste, v_src.allow_right_click, v_src.allow_leave_page, v_src.show_warnings,
    v_src.require_seb, v_src.question_order,
    -- Section numbers mean something else in another course.
    case when coalesce(p_course_id, v_src.course_id) = v_src.course_id then v_src.sections end,
    auth.uid());

  insert into public.examination_languages (examination_id, language_key)
  select v_new_id, language_key
  from public.examination_languages where examination_id = p_examination_id;

  for v_g in
    select * from public.examination_question_groups
    where examination_id = p_examination_id order by created_at, id
  loop
    v_new_g := gen_random_uuid();
    insert into public.examination_question_groups (id, examination_id, label, draw_count)
    values (v_new_g, v_new_id, v_g.label, v_g.draw_count);
    v_groups := v_groups || jsonb_build_object(v_g.id::text, v_new_g);
  end loop;

  for v_q in
    select * from public.examination_questions
    where examination_id = p_examination_id order by position
  loop
    v_new_q := gen_random_uuid();
    insert into public.examination_questions (
      id, examination_id, position, title, description, starter_code, max_score,
      time_limit_ms, memory_limit_kb, scoring_mode, comparison_mode, question_type, content,
      bank_item_id, difficulty, draw_group_id)
    values (
      v_new_q, v_new_id, v_q.position, v_q.title, v_q.description, v_q.starter_code,
      v_q.max_score, v_q.time_limit_ms, v_q.memory_limit_kb, v_q.scoring_mode,
      v_q.comparison_mode, v_q.question_type, v_q.content,
      v_q.bank_item_id, v_q.difficulty,
      case when v_q.draw_group_id is null then null
           else (v_groups ->> v_q.draw_group_id::text)::uuid end);

    insert into public.test_cases (question_id, position, input, expected_output, is_hidden, weight, note)
    select v_new_q, position, input, expected_output, is_hidden, weight, note
    from public.test_cases where question_id = v_q.id;

    insert into public.question_answer_keys (question_id, answer_key)
    select v_new_q, answer_key
    from public.question_answer_keys where question_id = v_q.id;
  end loop;

  return v_new_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
revoke all on function private.normalize_section(text) from public, anon;
revoke all on function private.normalize_enrollment_section() from public, anon;
revoke all on function private.normalize_exam_sections() from public, anon;
revoke all on function private.in_exam_sections(uuid, uuid, text[]) from public, anon;
-- The triggers run as the caller.
grant execute on function private.normalize_section(text) to authenticated, service_role;
grant execute on function private.normalize_enrollment_section() to authenticated, service_role;
grant execute on function private.normalize_exam_sections() to authenticated, service_role;
grant execute on function private.in_exam_sections(uuid, uuid, text[]) to authenticated, service_role;

revoke all on function public.course_section_counts(uuid) from public, anon;
grant execute on function public.course_section_counts(uuid) to authenticated, service_role;
