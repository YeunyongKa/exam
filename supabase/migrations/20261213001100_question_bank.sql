-- =============================================================================
-- Question bank (คลังข้อสอบ)
--
-- Run this AFTER 20261213001000_general_questions.sql. It adds two tables,
-- one column, four functions and their access rules. It does not change or
-- delete existing data, existing examinations keep working unchanged, and it
-- is safe to run more than once.
--
-- * public.question_bank_categories: a teacher's own categories ("บทที่ 1",
--   "บทที่ 1/ข้อสอบกลางภาค"...). A category with a course_id is shared with
--   every teacher of that course; only its owner may rename, share or delete
--   it. Teachers who can use a category may add, edit and remove its
--   questions.
-- * public.question_bank_items: one question, in the same shape as an
--   examination question (type, content, answer key, test cases as JSON).
--   Students never read the bank.
-- * A question is COPIED into an examination (public.copy_bank_items_to_exam,
--   public.draw_bank_items_to_exam): editing or deleting it in the bank later
--   never changes an examination, and an examination that students have
--   started cannot receive new questions (the existing content lock).
--   examination_questions.bank_item_id remembers where a copy came from (no
--   foreign key, so deleting a bank question never touches an examination).
-- * public.save_questions_to_bank copies examination questions into a
--   category, so questions written earlier can be reused.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tables
-- -----------------------------------------------------------------------------
create table if not exists public.question_bank_categories (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  -- Shared with the teachers of this course (NULL: only the owner).
  course_id  uuid references public.courses (id) on delete set null,
  name       text not null check (char_length(btrim(name)) between 1 and 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists question_bank_categories_owner_name_key
  on public.question_bank_categories (owner_id, lower(name));
create index if not exists question_bank_categories_course_idx
  on public.question_bank_categories (course_id) where course_id is not null;

create table if not exists public.question_bank_items (
  id              uuid primary key default gen_random_uuid(),
  category_id     uuid not null references public.question_bank_categories (id) on delete cascade,
  created_by      uuid references public.profiles (id) on delete set null,
  question_type   public.question_type not null,
  title           text not null check (char_length(title) between 1 and 200),
  description     text not null default '' check (char_length(description) <= 50000),
  content         jsonb not null default '{}'::jsonb
    check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 200000),
  answer_key      jsonb
    check (answer_key is null or (jsonb_typeof(answer_key) = 'object' and octet_length(answer_key::text) <= 200000)),
  -- Programming questions: [{"input","expected_output","is_hidden","weight","note"}, ...]
  test_cases      jsonb not null default '[]'::jsonb
    check (jsonb_typeof(test_cases) = 'array' and octet_length(test_cases::text) <= 2000000),
  starter_code    jsonb not null default '{}'::jsonb check (jsonb_typeof(starter_code) = 'object'),
  max_score       numeric(8, 2) not null default 1 check (max_score >= 0),
  time_limit_ms   integer not null default 2000 check (time_limit_ms between 100 and 20000),
  memory_limit_kb integer not null default 131072 check (memory_limit_kb between 2048 and 1048576),
  scoring_mode    public.scoring_mode not null default 'partial',
  comparison_mode public.output_comparison not null default 'trim_trailing',
  tags            text[] not null default '{}' check (cardinality(tags) <= 20),
  -- Where it came from: typed in the bank, a Moodle GIFT file, an examination.
  source          text not null default 'manual' check (source in ('manual', 'gift', 'exam')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists question_bank_items_category_idx on public.question_bank_items (category_id, created_at);
create index if not exists question_bank_items_tags_idx on public.question_bank_items using gin (tags);

alter table public.examination_questions
  add column if not exists bank_item_id uuid;
create index if not exists examination_questions_bank_item_idx
  on public.examination_questions (examination_id, bank_item_id) where bank_item_id is not null;

drop trigger if exists set_updated_at on public.question_bank_categories;
create trigger set_updated_at before update on public.question_bank_categories
  for each row execute function private.set_updated_at();
drop trigger if exists set_updated_at on public.question_bank_items;
create trigger set_updated_at before update on public.question_bank_items
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. Access rules
-- -----------------------------------------------------------------------------
-- The owner, or a teacher of the course the category is shared with.
create or replace function private.can_use_bank_category(p_category_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select private.is_staff()
            and (c.owner_id = (select auth.uid())
                 or (c.course_id is not null and private.is_course_teacher(c.course_id)))
       from public.question_bank_categories c where c.id = p_category_id),
    false);
$$;

alter table public.question_bank_categories enable row level security;
alter table public.question_bank_items enable row level security;
grant select, insert, update, delete on public.question_bank_categories to authenticated;
grant select, insert, update, delete on public.question_bank_items to authenticated;
grant select, insert, update, delete on public.question_bank_categories to service_role;
grant select, insert, update, delete on public.question_bank_items to service_role;

drop policy if exists question_bank_categories_select on public.question_bank_categories;
create policy question_bank_categories_select on public.question_bank_categories
  for select to authenticated
  using ((select private.can_use_bank_category(id)));

-- Only the owner creates, renames, shares and deletes a category; it can be
-- shared only with a course the owner teaches.
drop policy if exists question_bank_categories_insert on public.question_bank_categories;
create policy question_bank_categories_insert on public.question_bank_categories
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and (select private.is_staff())
    and (course_id is null or (select private.is_course_teacher(course_id))));

drop policy if exists question_bank_categories_update on public.question_bank_categories;
create policy question_bank_categories_update on public.question_bank_categories
  for update to authenticated
  using (owner_id = (select auth.uid()) and (select private.is_staff()))
  with check (
    owner_id = (select auth.uid())
    and (course_id is null or (select private.is_course_teacher(course_id))));

drop policy if exists question_bank_categories_delete on public.question_bank_categories;
create policy question_bank_categories_delete on public.question_bank_categories
  for delete to authenticated
  using (owner_id = (select auth.uid()) and (select private.is_staff()));

drop policy if exists question_bank_items_all on public.question_bank_items;
create policy question_bank_items_all on public.question_bank_items
  for all to authenticated
  using ((select private.can_use_bank_category(category_id)))
  with check ((select private.can_use_bank_category(category_id)));

-- -----------------------------------------------------------------------------
-- 3. Copy bank questions into an examination
-- -----------------------------------------------------------------------------
-- Copies the given questions (in the given order) to the end of the
-- examination and returns how many were copied. Questions the caller cannot
-- read are skipped. Runs with the caller's rights, so the examination's own
-- rules apply: only its teachers, and never after students have started
-- (EXAM_CONTENT_LOCKED). Errors use a fixed prefix (BANK_...).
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

  -- Two copies into the same examination at the same time must not pick
  -- the same positions.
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
      content, bank_item_id)
    values (
      v_new, p_examination_id, v_pos, v_item.title, v_item.description, v_item.starter_code,
      v_item.max_score, v_item.time_limit_ms, v_item.memory_limit_kb, v_item.scoring_mode,
      v_item.comparison_mode, v_item.question_type, v_item.content, v_item.id);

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

-- Picks p_count questions at random from the given categories (optionally
-- only some types / with a tag) that are not in the examination yet, and
-- copies them. Returns how many were copied (fewer when the categories do
-- not have enough questions left).
create or replace function public.draw_bank_items_to_exam(
  p_examination_id uuid,
  p_category_ids   uuid[],
  p_count          integer,
  p_types          public.question_type[] default null,
  p_tag            text default null)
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
    select i.id
    from public.question_bank_items i
    where i.category_id = any (coalesce(p_category_ids, '{}'))
      and (p_types is null or cardinality(p_types) = 0 or i.question_type = any (p_types))
      and (nullif(btrim(coalesce(p_tag, '')), '') is null or btrim(p_tag) = any (i.tags))
      and not exists (
        select 1 from public.examination_questions q
        where q.examination_id = p_examination_id and q.bank_item_id = i.id)
    order by random()
    limit p_count
  ) picked;

  if v_ids is null then
    return 0;
  end if;
  return public.copy_bank_items_to_exam(p_examination_id, v_ids);
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Save examination questions into the bank
-- -----------------------------------------------------------------------------
create or replace function public.save_questions_to_bank(
  p_question_ids uuid[],
  p_category_id  uuid)
returns integer
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_q     public.examination_questions;
  v_count integer := 0;
begin
  if auth.uid() is null or not private.can_use_bank_category(p_category_id) then
    raise exception 'BANK_FORBIDDEN' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_question_ids), 0) > 500 then
    raise exception 'BANK_TOO_MANY' using errcode = '22023';
  end if;

  for v_q in
    select q.*
    from unnest(p_question_ids) with ordinality as w(id, n)
    join public.examination_questions q on q.id = w.id
    where private.can_manage_exam(q.examination_id)
    order by w.n
  loop
    insert into public.question_bank_items (
      category_id, created_by, question_type, title, description, content, answer_key,
      test_cases, starter_code, max_score, time_limit_ms, memory_limit_kb, scoring_mode,
      comparison_mode, source)
    values (
      p_category_id, auth.uid(), v_q.question_type, v_q.title, v_q.description, v_q.content,
      (select k.answer_key from public.question_answer_keys k where k.question_id = v_q.id),
      coalesce((select jsonb_agg(jsonb_build_object(
                  'input', t.input, 'expected_output', t.expected_output,
                  'is_hidden', t.is_hidden, 'weight', t.weight, 'note', t.note) order by t.position)
                from public.test_cases t where t.question_id = v_q.id), '[]'::jsonb),
      v_q.starter_code, v_q.max_score, v_q.time_limit_ms, v_q.memory_limit_kb, v_q.scoring_mode,
      v_q.comparison_mode, 'exam');
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Pictures in bank questions: teachers who can use the bank question may
--    see them (the rest of the rule is unchanged).
-- -----------------------------------------------------------------------------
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
-- 6. Grants
-- -----------------------------------------------------------------------------
revoke all on function private.can_use_bank_category(uuid) from public, anon;
grant execute on function private.can_use_bank_category(uuid) to authenticated, service_role;
revoke all on function private.can_read_question_image(text) from public, anon;
grant execute on function private.can_read_question_image(text) to authenticated, service_role;

revoke all on function public.copy_bank_items_to_exam(uuid, uuid[]) from public, anon;
revoke all on function public.draw_bank_items_to_exam(uuid, uuid[], integer, public.question_type[], text) from public, anon;
revoke all on function public.save_questions_to_bank(uuid[], uuid) from public, anon;
grant execute on function public.copy_bank_items_to_exam(uuid, uuid[]) to authenticated, service_role;
grant execute on function public.draw_bank_items_to_exam(uuid, uuid[], integer, public.question_type[], text) to authenticated, service_role;
grant execute on function public.save_questions_to_bank(uuid[], uuid) to authenticated, service_role;
