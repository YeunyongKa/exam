-- =============================================================================
-- Each student gets their own order of questions, or their own questions
-- (สุ่มข้อสอบรายคน)
--
-- Run this AFTER 20261213001100_question_bank.sql. It adds three columns,
-- two tables, a few functions and their access rules. It does not change or
-- delete existing data, examinations that use none of this keep working
-- exactly as before, and it is safe to run more than once.
--
-- * Difficulty (ง่าย / ปานกลาง / ยาก) on bank questions and on examination
--   questions (copied from the bank, or set on the question form).
-- * examinations.question_order: how each student's questions are ordered.
--     fixed     the teacher's order (as before)
--     by_level  easy first, then medium, then hard (questions without a level
--               last); shuffled within each level
--     shuffle   the whole set shuffled
-- * Mode A ("same questions, own order"): no groups, question_order not fixed.
-- * Mode B ("own questions"): public.examination_question_groups. A group is
--   a pool of questions of the examination (e.g. 10 easy questions of
--   chapter 1) and how many of them each student gets (e.g. 4). Questions
--   outside any group are given to everyone. Every question of a group must
--   have the same full score, so every student has the same total.
-- * When a student starts, public.examination_session_questions records the
--   questions they got and their order (trigger assign_session_questions). It
--   is never drawn again, so reconnecting or reopening shows the same set.
--   Only examinations that use mode A or B get these rows; for the others
--   every question of the examination belongs to every session, as before.
-- * Students read (examination_questions, public test cases, pictures) and
--   answer only the questions of their own set. Full credit given after an
--   answer key correction goes only to students who got the question.
-- * The order setting, groups and questions are locked once a student has
--   started (the existing content lock).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Columns and tables
-- -----------------------------------------------------------------------------
alter table public.question_bank_items
  add column if not exists difficulty text;
alter table public.examination_questions
  add column if not exists difficulty text;
alter table public.examinations
  add column if not exists question_order text not null default 'fixed';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'question_bank_items_difficulty_check') then
    alter table public.question_bank_items add constraint question_bank_items_difficulty_check
      check (difficulty is null or difficulty in ('easy', 'medium', 'hard'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'examination_questions_difficulty_check') then
    alter table public.examination_questions add constraint examination_questions_difficulty_check
      check (difficulty is null or difficulty in ('easy', 'medium', 'hard'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'examinations_question_order_check') then
    alter table public.examinations add constraint examinations_question_order_check
      check (question_order in ('fixed', 'by_level', 'shuffle'));
  end if;
end;
$$;

create index if not exists question_bank_items_difficulty_idx
  on public.question_bank_items (category_id, difficulty);

create table if not exists public.examination_question_groups (
  id             uuid primary key default gen_random_uuid(),
  examination_id uuid not null references public.examinations (id) on delete cascade,
  label          text not null default '' check (char_length(label) <= 300),
  -- How many questions of the group each student gets.
  draw_count     integer not null check (draw_count between 1 and 200),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists examination_question_groups_exam_idx
  on public.examination_question_groups (examination_id, created_at);

-- Removing a group removes the questions of its pool.
alter table public.examination_questions
  add column if not exists draw_group_id uuid
    references public.examination_question_groups (id) on delete cascade;
create index if not exists examination_questions_draw_group_idx
  on public.examination_questions (draw_group_id) where draw_group_id is not null;

create table if not exists public.examination_session_questions (
  session_id  uuid not null references public.examination_sessions (id) on delete cascade,
  question_id uuid not null references public.examination_questions (id) on delete cascade,
  -- 1, 2, 3 ... in the order this student sees them.
  position    integer not null check (position >= 1),
  primary key (session_id, question_id),
  unique (session_id, position)
);
create index if not exists examination_session_questions_question_idx
  on public.examination_session_questions (question_id);

drop trigger if exists set_updated_at on public.examination_question_groups;
create trigger set_updated_at before update on public.examination_question_groups
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. Helpers
-- -----------------------------------------------------------------------------
-- Does the examination give students their own order or their own questions?
create or replace function private.exam_is_randomized(p_exam_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select x.question_order <> 'fixed'
            or exists (select 1 from public.examination_question_groups g where g.examination_id = x.id)
       from public.examinations x where x.id = p_exam_id),
    false);
$$;

-- Is the question part of this session's set? Sessions without a recorded
-- set (examinations without mode A/B) have every question.
create or replace function private.session_has_question(p_session_id uuid, p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.examination_session_questions e where e.session_id = p_session_id)
      then exists (select 1 from public.examination_session_questions e
                   where e.session_id = p_session_id and e.question_id = p_question_id)
    else true
  end;
$$;

-- -----------------------------------------------------------------------------
-- 3. The student's set, drawn once when the session is created
-- -----------------------------------------------------------------------------
create or replace function private.assign_session_questions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order text;
begin
  if not private.exam_is_randomized(new.examination_id) then
    return null;
  end if;
  select x.question_order into v_order from public.examinations x where x.id = new.examination_id;

  insert into public.examination_session_questions (session_id, question_id, position)
  select new.id, p.id,
         row_number() over (order by
           case when v_order = 'by_level' then
             case p.difficulty when 'easy' then 1 when 'medium' then 2 when 'hard' then 3 else 4 end
           else 0 end,
           case when v_order = 'fixed' then p.position::double precision else p.r end,
           p.position)
  from (
    select q.id, q.position, q.difficulty, random() as r
    from public.examination_questions q
    where q.examination_id = new.examination_id
      and (q.draw_group_id is null
           or q.id in (
             select d.id
             from (
               select q2.id, g.draw_count,
                      row_number() over (partition by q2.draw_group_id order by random()) as n
               from public.examination_questions q2
               join public.examination_question_groups g on g.id = q2.draw_group_id
               where q2.examination_id = new.examination_id
             ) d
             where d.n <= d.draw_count))
  ) p
  on conflict do nothing;
  return null;
end;
$$;

-- Runs before full_credit_on_session_start (triggers fire in name order), so
-- full credit is given only for the questions the student got.
drop trigger if exists assign_session_questions on public.examination_sessions;
create trigger assign_session_questions
  after insert on public.examination_sessions
  for each row execute function private.assign_session_questions();

-- -----------------------------------------------------------------------------
-- 4. Locks: the order setting cannot change once a student has started;
--    groups follow the content lock of questions.
-- -----------------------------------------------------------------------------
create or replace function private.guard_question_order()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated'
     and new.question_order is distinct from old.question_order
     and private.exam_has_sessions(new.id) then
    raise exception 'EXAM_CONTENT_LOCKED' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_question_order on public.examinations;
create trigger guard_question_order
  before update on public.examinations
  for each row execute function private.guard_question_order();

drop trigger if exists guard_exam_content on public.examination_question_groups;
create trigger guard_exam_content before insert or update or delete on public.examination_question_groups
  for each row execute function private.guard_exam_content();

-- A question can only join a group of its own examination.
create or replace function private.check_question_group()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.draw_group_id is not null and not exists (
       select 1 from public.examination_question_groups g
       where g.id = new.draw_group_id and g.examination_id = new.examination_id) then
    raise exception 'GROUP_OTHER_EXAM' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists check_question_group on public.examination_questions;
create trigger check_question_group
  before insert or update of draw_group_id, examination_id on public.examination_questions
  for each row execute function private.check_question_group();

-- -----------------------------------------------------------------------------
-- 5. Access rules
-- -----------------------------------------------------------------------------
alter table public.examination_question_groups enable row level security;
alter table public.examination_session_questions enable row level security;
grant select, insert, update, delete on public.examination_question_groups to authenticated;
grant select on public.examination_session_questions to authenticated;
grant select, insert, update, delete on public.examination_question_groups to service_role;
grant select, insert, update, delete on public.examination_session_questions to service_role;

drop policy if exists examination_question_groups_teacher on public.examination_question_groups;
create policy examination_question_groups_teacher on public.examination_question_groups
  for all to authenticated
  using ((select private.can_manage_exam(examination_id)))
  with check ((select private.can_manage_exam(examination_id)));

drop policy if exists examination_session_questions_select on public.examination_session_questions;
create policy examination_session_questions_select on public.examination_session_questions
  for select to authenticated
  using ((select private.owns_session(session_id)) or (select private.can_manage_session(session_id)));

-- A student sees a question of an examination that gives each student their
-- own set only when it is in their own set.
create or replace function private.student_can_view_exam_question(p_exam_id uuid, p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.student_can_view_exam_content(p_exam_id)
     and (not private.exam_is_randomized(p_exam_id)
          or exists (
            select 1
            from public.examination_sessions s
            join public.examination_session_questions e on e.session_id = s.id
            where s.examination_id = p_exam_id
              and s.student_id = (select auth.uid())
              and e.question_id = p_question_id));
$$;

create or replace function private.student_can_view_question(p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select private.student_can_view_exam_question(q.examination_id, q.id)
       from public.examination_questions q where q.id = p_question_id),
    false);
$$;

drop policy if exists examination_questions_select on public.examination_questions;
create policy examination_questions_select on public.examination_questions
  for select to authenticated
  using (
    (select private.can_manage_exam(examination_id))
    or private.student_can_view_exam_question(examination_id, id)
  );

-- Answers only for questions of the student's own set (otherwise unchanged).
create or replace function private.can_write_answer(
  p_session_id uuid, p_question_id uuid, p_language_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.owns_session(p_session_id)
     and private.session_has_question(p_session_id, p_question_id)
     and exists (
       select 1
       from public.examination_sessions s
       join public.examinations x on x.id = s.examination_id
       join public.examination_questions q on q.examination_id = x.id
       join public.examination_languages l
         on l.examination_id = x.id and l.language_key = p_language_key
       where s.id = p_session_id
         and q.id = p_question_id
         and q.question_type = 'code'
         and s.status = 'in_progress'
         and x.status = 'published'
         and now() >= x.start_at
         and now() < private.session_closes_at(s.deadline_at, x.end_at, s.extra_seconds)
     );
$$;

create or replace function private.can_write_logic_answer(p_session_id uuid, p_question_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.owns_session(p_session_id)
     and private.session_has_question(p_session_id, p_question_id)
     and exists (
       select 1
       from public.examination_sessions s
       join public.examinations x on x.id = s.examination_id
       join public.examination_questions q on q.examination_id = x.id
       where s.id = p_session_id
         and q.id = p_question_id
         and q.question_type <> 'code'
         and s.status = 'in_progress'
         and x.status = 'published'
         and now() >= x.start_at
         and now() < private.session_closes_at(s.deadline_at, x.end_at, s.extra_seconds)
     );
$$;

-- Full credit only for students who got the question (otherwise unchanged).
create or replace function private.add_full_credit_placeholders(p_question_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into public.submissions
    (session_id, question_id, language_key, source_code, answer, is_final, status,
     max_score, auto_score, graded_at, is_full_credit_placeholder)
  select s.id, q.id, null, '', '{}'::jsonb, true, 'graded',
         q.max_score, q.max_score, now(), true
  from public.examination_questions q
  join public.examination_sessions s on s.examination_id = q.examination_id
  where q.id = p_question_id
    and q.full_credit
    and private.session_has_question(s.id, q.id)
    and not exists (
      select 1 from public.submissions sub
      where sub.session_id = s.id and sub.question_id = q.id and sub.is_final);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Pictures: a student sees those of their own questions only.
create or replace function private.can_read_question_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.question_image_exam(p_name) is not null
     and (
       private.can_manage_exam(private.question_image_exam(p_name))
       or exists (
         select 1
         from public.examination_sessions s
         join public.examination_questions q on q.examination_id = s.examination_id
         where s.student_id = (select auth.uid())
           and private.session_has_question(s.id, q.id)
           and (strpos(q.description, p_name) > 0 or strpos(q.content::text, p_name) > 0))
       or exists (
         select 1
         from public.examination_questions q
         where (strpos(q.description, p_name) > 0 or strpos(q.content::text, p_name) > 0)
           and private.can_manage_exam(q.examination_id))
       or exists (
         select 1
         from public.question_bank_items i
         where (strpos(i.description, p_name) > 0 or strpos(i.content::text, p_name) > 0)
           and private.can_use_bank_category(i.category_id))
     );
$$;

-- -----------------------------------------------------------------------------
-- 6. Publishing: every group needs at least as many questions as each student
--    gets, and the same full score for all of them (otherwise unchanged).
-- -----------------------------------------------------------------------------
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
      and q.question_type = 'code'
      and not exists (select 1 from public.test_cases t where t.question_id = q.id)
  ) then
    v_problems := v_problems || 'question_without_test_cases'::text;
  end if;

  if exists (
    select 1 from public.examination_questions q
    where q.examination_id = p_exam_id
      and q.question_type <> 'code'
      and not exists (select 1 from public.question_answer_keys k where k.question_id = q.id)
  ) then
    v_problems := v_problems || 'question_without_answer_key'::text;
  end if;

  if exists (
       select 1 from public.examination_questions q
       where q.examination_id = p_exam_id and q.question_type = 'code')
     and not exists (
       select 1
       from public.examination_languages l
       join public.programming_languages pl on pl.key = l.language_key
       where l.examination_id = p_exam_id and pl.is_enabled)
  then
    v_problems := v_problems || 'no_languages'::text;
  end if;

  if exists (
    select 1 from public.examination_question_groups g
    where g.examination_id = p_exam_id
      and (select count(*) from public.examination_questions q where q.draw_group_id = g.id) < g.draw_count
  ) then
    v_problems := v_problems || 'group_too_small'::text;
  end if;

  if exists (
    select 1 from public.examination_questions q
    where q.examination_id = p_exam_id and q.draw_group_id is not null
    group by q.draw_group_id
    having count(distinct q.max_score) > 1
  ) then
    v_problems := v_problems || 'group_mixed_scores'::text;
  end if;

  if v_exam.end_at <= now() then
    v_problems := v_problems || 'end_in_past'::text;
  end if;

  return v_problems;
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Question bank: copies keep the difficulty; draws and groups can filter
--    by difficulty.
-- -----------------------------------------------------------------------------
create or replace function public.copy_bank_items_to_exam(
  p_examination_id uuid,
  p_item_ids       uuid[])
returns integer
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_pos   integer;
  v_item  public.question_bank_items;
  v_new   uuid;
  v_count integer := 0;
begin
  if auth.uid() is null or not private.can_manage_exam(p_examination_id) then
    raise exception 'BANK_FORBIDDEN' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_item_ids), 0) > 500 then
    raise exception 'BANK_TOO_MANY' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('exam-positions:' || p_examination_id::text, 0));
  select coalesce(max(position), 0) into v_pos
  from public.examination_questions where examination_id = p_examination_id;

  for v_item in
    select i.*
    from unnest(p_item_ids) with ordinality as w(id, n)
    join public.question_bank_items i on i.id = w.id
    order by w.n
  loop
    v_new := gen_random_uuid();
    v_pos := v_pos + 1;
    insert into public.examination_questions (
      id, examination_id, position, title, description, starter_code, max_score,
      time_limit_ms, memory_limit_kb, scoring_mode, comparison_mode, question_type,
      content, bank_item_id, difficulty)
    values (
      v_new, p_examination_id, v_pos, v_item.title, v_item.description, v_item.starter_code,
      v_item.max_score, v_item.time_limit_ms, v_item.memory_limit_kb, v_item.scoring_mode,
      v_item.comparison_mode, v_item.question_type, v_item.content, v_item.id, v_item.difficulty);

    if v_item.answer_key is not null and v_item.question_type <> 'code' then
      insert into public.question_answer_keys (question_id, answer_key)
      values (v_new, v_item.answer_key);
    end if;

    if v_item.question_type = 'code' then
      insert into public.test_cases (question_id, position, input, expected_output, is_hidden, weight, note)
      select v_new, t.n,
             coalesce(t.tc ->> 'input', ''),
             coalesce(t.tc ->> 'expected_output', ''),
             coalesce((t.tc ->> 'is_hidden')::boolean, true),
             coalesce(nullif((t.tc ->> 'weight')::numeric, 0), 1),
             nullif(t.tc ->> 'note', '')
      from jsonb_array_elements(v_item.test_cases) with ordinality as t(tc, n);
    end if;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- Bank questions matching a filter that are not in the examination yet.
create or replace function private.bank_matches(
  p_examination_id uuid,
  p_category_ids   uuid[],
  p_types          public.question_type[],
  p_tag            text,
  p_difficulty     text)
returns setof uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select i.id
  from public.question_bank_items i
  where i.category_id = any (coalesce(p_category_ids, '{}'))
    and (p_types is null or cardinality(p_types) = 0 or i.question_type = any (p_types))
    and (nullif(btrim(coalesce(p_tag, '')), '') is null or btrim(p_tag) = any (i.tags))
    and (nullif(p_difficulty, '') is null
         or (p_difficulty = 'none' and i.difficulty is null)
         or i.difficulty = p_difficulty)
    and not exists (
      select 1 from public.examination_questions q
      where q.examination_id = p_examination_id and q.bank_item_id = i.id);
$$;

drop function if exists public.draw_bank_items_to_exam(uuid, uuid[], integer, public.question_type[], text);
create or replace function public.draw_bank_items_to_exam(
  p_examination_id uuid,
  p_category_ids   uuid[],
  p_count          integer,
  p_types          public.question_type[] default null,
  p_tag            text default null,
  p_difficulty     text default null)
returns integer
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  if auth.uid() is null or not private.can_manage_exam(p_examination_id) then
    raise exception 'BANK_FORBIDDEN' using errcode = '42501';
  end if;
  if p_count is null or p_count < 1 or p_count > 200 then
    raise exception 'BANK_COUNT_RANGE' using errcode = '22023';
  end if;

  select array_agg(id) into v_ids
  from (
    select m.id
    from private.bank_matches(p_examination_id, p_category_ids, p_types, p_tag, p_difficulty) as m(id)
    order by random()
    limit p_count
  ) picked;

  if v_ids is null then
    return 0;
  end if;
  return public.copy_bank_items_to_exam(p_examination_id, v_ids);
end;
$$;

-- Mode B: copies every matching bank question (at most 200) into the
-- examination as one group, of which each student gets p_draw_count.
-- Returns the new group's id. BANK_POOL_TOO_SMALL when fewer questions match.
create or replace function public.add_bank_group_to_exam(
  p_examination_id uuid,
  p_category_ids   uuid[],
  p_draw_count     integer,
  p_types          public.question_type[] default null,
  p_tag            text default null,
  p_difficulty     text default null,
  p_label          text default '')
returns uuid
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_ids   uuid[];
  v_group uuid := gen_random_uuid();
begin
  if auth.uid() is null or not private.can_manage_exam(p_examination_id) then
    raise exception 'BANK_FORBIDDEN' using errcode = '42501';
  end if;
  if p_draw_count is null or p_draw_count < 1 or p_draw_count > 200 then
    raise exception 'BANK_COUNT_RANGE' using errcode = '22023';
  end if;

  select array_agg(id) into v_ids
  from (
    select m.id
    from private.bank_matches(p_examination_id, p_category_ids, p_types, p_tag, p_difficulty) as m(id)
    join public.question_bank_items i on i.id = m.id
    order by i.created_at, i.id
    limit 200
  ) pool;

  if coalesce(cardinality(v_ids), 0) < p_draw_count then
    raise exception 'BANK_POOL_TOO_SMALL' using errcode = '22023',
      detail = coalesce(cardinality(v_ids), 0)::text;
  end if;

  insert into public.examination_question_groups (id, examination_id, label, draw_count)
  values (v_group, p_examination_id, left(btrim(coalesce(p_label, '')), 300), p_draw_count);

  perform public.copy_bank_items_to_exam(p_examination_id, v_ids);

  update public.examination_questions q
     set draw_group_id = v_group
   where q.examination_id = p_examination_id
     and q.draw_group_id is null
     and q.bank_item_id = any (v_ids);

  return v_group;
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. Duplicating an examination copies the order setting, groups and
--    difficulty too (otherwise unchanged).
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
    require_seb, question_order, created_by)
  values (
    v_new_id, coalesce(p_course_id, v_src.course_id),
    left(coalesce(nullif(btrim(p_title), ''), v_src.title), 200),
    v_src.description, v_src.instructions, 'draft', v_src.start_at, v_src.end_at,
    v_src.duration_minutes, false, false,
    v_src.require_fullscreen, v_src.max_tab_switch_warnings, v_src.max_fullscreen_exits,
    v_src.allow_copy_paste, v_src.allow_right_click, v_src.allow_leave_page, v_src.show_warnings,
    v_src.require_seb, v_src.question_order, auth.uid());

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
-- 9. Grants
-- -----------------------------------------------------------------------------
revoke all on function private.exam_is_randomized(uuid) from public, anon;
revoke all on function private.session_has_question(uuid, uuid) from public, anon;
revoke all on function private.student_can_view_exam_question(uuid, uuid) from public, anon;
revoke all on function private.student_can_view_question(uuid) from public, anon;
revoke all on function private.can_write_answer(uuid, uuid, text) from public, anon;
revoke all on function private.can_write_logic_answer(uuid, uuid) from public, anon;
revoke all on function private.can_read_question_image(text) from public, anon;
revoke all on function private.bank_matches(uuid, uuid[], public.question_type[], text, text) from public, anon;
revoke all on function private.assign_session_questions() from public, anon, authenticated;
revoke all on function private.add_full_credit_placeholders(uuid) from public, anon, authenticated;
grant execute on function private.exam_is_randomized(uuid) to authenticated, service_role;
grant execute on function private.session_has_question(uuid, uuid) to authenticated, service_role;
grant execute on function private.student_can_view_exam_question(uuid, uuid) to authenticated, service_role;
grant execute on function private.student_can_view_question(uuid) to authenticated, service_role;
grant execute on function private.can_write_answer(uuid, uuid, text) to authenticated, service_role;
grant execute on function private.can_write_logic_answer(uuid, uuid) to authenticated, service_role;
grant execute on function private.can_read_question_image(text) to authenticated, service_role;
grant execute on function private.bank_matches(uuid, uuid[], public.question_type[], text, text) to authenticated, service_role;
-- Trigger functions that run as the caller.
grant execute on function private.guard_question_order() to authenticated, service_role;
grant execute on function private.guard_exam_content() to authenticated, service_role;

revoke all on function public.copy_bank_items_to_exam(uuid, uuid[]) from public, anon;
revoke all on function public.draw_bank_items_to_exam(uuid, uuid[], integer, public.question_type[], text, text) from public, anon;
revoke all on function public.add_bank_group_to_exam(uuid, uuid[], integer, public.question_type[], text, text, text) from public, anon;
revoke all on function public.duplicate_examination(uuid, text, uuid) from public, anon;
grant execute on function public.copy_bank_items_to_exam(uuid, uuid[]) to authenticated, service_role;
grant execute on function public.draw_bank_items_to_exam(uuid, uuid[], integer, public.question_type[], text, text) to authenticated, service_role;
grant execute on function public.add_bank_group_to_exam(uuid, uuid[], integer, public.question_type[], text, text, text) to authenticated, service_role;
grant execute on function public.duplicate_examination(uuid, text, uuid) to authenticated, service_role;

-- Server code runs as service_role. Re-state its privileges (same as
-- migration 5) so this file is safe to run on any project.
grant usage on schema public to service_role;
grant usage on schema private to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema private to service_role;
