-- =============================================================================
-- Migration 9: code-logic questions graded without running code
--
-- Run this AFTER migration 8 (20261211000300_judge0_grading.sql). It adds
-- columns, one table, functions and policies; it does not change or delete
-- existing data, and existing programming questions keep working unchanged.
--
-- Four new question types, graded by the database itself (no Judge0, no AI):
--   parsons         put shuffled lines of code in the right order
--   fill_blank      fill blanks in code (several accepted answers per blank)
--   predict_output  read code and type what it prints
--   find_bug        click the line(s) that contain a bug
--
-- Where things live
--   * examination_questions.question_type / content: what the student sees
--     (shuffled lines, code split around the blanks...). Students can read it.
--   * public.question_answer_keys: the answer key. Only teachers of the course
--     (and the backend) can read it, like hidden test cases.
--   * public.save_logic_answer(...): the student's answer is saved AND graded
--     in one step, so the latest answer before the deadline always counts.
--     There is one submission per (session, question), updated in place.
--   * The student sees the score of these questions only after their session
--     is over (and only if the teacher releases scores), so answers cannot be
--     found by trying again and again while the examination runs.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Schema
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                 where n.nspname = 'public' and t.typname = 'question_type') then
    create type public.question_type as enum
      ('code', 'parsons', 'fill_blank', 'predict_output', 'find_bug');
  end if;
end;
$$;

alter table public.examination_questions
  add column if not exists question_type public.question_type not null default 'code',
  -- Student-visible material of a logic question (never the answer).
  add column if not exists content jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'examination_questions_content_object') then
    alter table public.examination_questions
      add constraint examination_questions_content_object
      check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 200000);
  end if;
end;
$$;

-- Answer keys of logic questions: teachers and the backend only.
create table if not exists public.question_answer_keys (
  id          uuid primary key default gen_random_uuid(),
  question_id uuid not null unique references public.examination_questions (id) on delete cascade,
  answer_key  jsonb not null
    check (jsonb_typeof(answer_key) = 'object' and octet_length(answer_key::text) <= 200000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Answers of logic questions are JSON instead of source code, and have no
-- programming language.
alter table public.student_answers
  alter column language_key drop not null,
  add column if not exists answer jsonb
    check (answer is null or (jsonb_typeof(answer) = 'object' and octet_length(answer::text) <= 100000));

alter table public.submissions
  alter column language_key drop not null,
  add column if not exists answer jsonb
    check (answer is null or (jsonb_typeof(answer) = 'object' and octet_length(answer::text) <= 100000)),
  -- Per-item result of a logic question (which blank / line was right).
  add column if not exists logic_feedback jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'student_answers_language_or_answer') then
    alter table public.student_answers
      add constraint student_answers_language_or_answer
      check (language_key is not null or answer is not null);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'submissions_language_or_answer') then
    alter table public.submissions
      add constraint submissions_language_or_answer
      check (language_key is not null or answer is not null);
  end if;
end;
$$;

drop trigger if exists set_updated_at on public.question_answer_keys;
create trigger set_updated_at before update on public.question_answer_keys
  for each row execute function private.set_updated_at();

drop trigger if exists audit_row_change on public.question_answer_keys;
create trigger audit_row_change after insert or update or delete on public.question_answer_keys
  for each row execute function private.audit_row_change();

-- Submissions: a student re-saving a logic answer updates the same row many
-- times; that is not worth an audit entry. Everything else (manual scores,
-- reviews, regrading) is still audited.
drop trigger if exists audit_row_change on public.submissions;
drop trigger if exists audit_row_change_delete on public.submissions;
create trigger audit_row_change_delete
  after delete on public.submissions
  for each row execute function private.audit_row_change();
create trigger audit_row_change
  after update on public.submissions
  for each row
  when (old.answer is null or new.answer is null or old.answer is not distinct from new.answer
        or old.manual_score is distinct from new.manual_score
        or old.review_status is distinct from new.review_status
        or old.review_note is distinct from new.review_note)
  execute function private.audit_row_change();

-- -----------------------------------------------------------------------------
-- 2. Access rules
-- -----------------------------------------------------------------------------
alter table public.question_answer_keys enable row level security;
grant select, insert, update, delete on public.question_answer_keys to authenticated;

drop policy if exists question_answer_keys_teacher on public.question_answer_keys;
create policy question_answer_keys_teacher on public.question_answer_keys
  for all to authenticated
  using ((select private.can_manage_question(question_id)))
  with check ((select private.can_manage_question(question_id)));

-- Code answers (Monaco + Judge0) only for programming questions.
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
         and q.question_type = 'code'
         and s.status = 'in_progress'
         and x.status = 'published'
         and now() >= x.start_at
         and now() < least(s.deadline_at, x.end_at)
     );
$$;

-- Logic answers: own running session, question of that examination.
create or replace function private.can_write_logic_answer(p_session_id uuid, p_question_id uuid)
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
       where s.id = p_session_id
         and q.id = p_question_id
         and q.question_type <> 'code'
         and s.status = 'in_progress'
         and x.status = 'published'
         and now() >= x.start_at
         and now() < least(s.deadline_at, x.end_at)
     );
$$;

-- Content lock (migration 6) also covers answer keys.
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

  if tg_table_name in ('test_cases', 'question_answer_keys') then
    select q.examination_id into v_exam_id
    from public.examination_questions q where q.id = v_row.question_id;
  else
    v_exam_id := v_row.examination_id;
  end if;

  if v_exam_id is not null and private.exam_has_sessions(v_exam_id) then
    raise exception 'EXAM_CONTENT_LOCKED' using errcode = 'check_violation';
  end if;

  if tg_op = 'UPDATE' then
    if tg_table_name in ('test_cases', 'question_answer_keys') then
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

drop trigger if exists guard_exam_content on public.question_answer_keys;
create trigger guard_exam_content before insert or update or delete on public.question_answer_keys
  for each row execute function private.guard_exam_content();

-- -----------------------------------------------------------------------------
-- 3. Publishing checks: test cases and languages only matter for programming
-- questions; logic questions need an answer key.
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

  -- Languages are needed for programming questions (and are reported for an
  -- examination without any question yet, as before).
  if (exists (
         select 1 from public.examination_questions q
         where q.examination_id = p_exam_id and q.question_type = 'code')
       or not exists (
         select 1 from public.examination_questions q where q.examination_id = p_exam_id))
     and not exists (
       select 1
       from public.examination_languages l
       join public.programming_languages pl on pl.key = l.language_key
       where l.examination_id = p_exam_id and pl.is_enabled)
  then
    v_problems := v_problems || 'no_languages'::text;
  end if;

  if v_exam.end_at <= now() then
    v_problems := v_problems || 'end_in_past'::text;
  end if;

  return v_problems;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Grading (pure functions)
-- -----------------------------------------------------------------------------

-- Text of a JSON array as text[] (non-strings are skipped).
create or replace function private.jsonb_text_array(p jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(p) = 'array' then
    coalesce((select array_agg(e ->> 0 order by o)
              from jsonb_array_elements(p) with ordinality as t(e, o)
              where jsonb_typeof(e) = 'string'), '{}')
  else '{}'::text[] end;
$$;

-- Whole numbers of a JSON array as int[]; NULL if any element is not one.
create or replace function private.jsonb_int_array(p jsonb)
returns integer[]
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(p) is distinct from 'array' then null
    when exists (select 1 from jsonb_array_elements(p) e
                 where jsonb_typeof(e) <> 'number' or (e #>> '{}') !~ '^\d{1,6}$') then null
    else coalesce((select array_agg((e #>> '{}')::integer order by o)
                   from jsonb_array_elements(p) with ordinality as t(e, o)), '{}')
  end;
$$;

-- Longest common subsequence length (order of Parsons lines).
create or replace function private.logic_lcs(a text[], b text[])
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  n integer := coalesce(array_length(a, 1), 0);
  m integer := coalesce(array_length(b, 1), 0);
  prev integer[];
  cur integer[];
  i integer;
  j integer;
begin
  if n = 0 or m = 0 then
    return 0;
  end if;
  prev := array_fill(0, array[m + 1]);
  for i in 1..n loop
    cur := array_fill(0, array[m + 1]);
    for j in 1..m loop
      if a[i] = b[j] then
        cur[j + 1] := prev[j] + 1;
      else
        cur[j + 1] := greatest(prev[j + 1], cur[j]);
      end if;
    end loop;
    prev := cur;
  end loop;
  return prev[m + 1];
end;
$$;

-- A fill-in answer as compared: trimmed, whitespace removed (or runs made one
-- space), lower case if asked.
create or replace function private.logic_norm_blank(p text, p_ignore_ws boolean, p_ignore_case boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_ignore_case then lower(v) else v end
  from (select case when p_ignore_ws
                 then regexp_replace(coalesce(p, ''), '\s+', '', 'g')
                 else regexp_replace(btrim(coalesce(p, ''), E' \t\r\n'), '\s+', ' ', 'g')
               end as v) s;
$$;

-- Output as lines, using the same rules as program output comparison.
create or replace function private.logic_output_lines(
  p text, p_mode public.output_comparison, p_ignore_case boolean)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := regexp_replace(coalesce(p, ''), E'\r\n?', E'\n', 'g');
  lines text[];
begin
  if p_ignore_case then
    v := lower(v);
  end if;
  lines := string_to_array(v, E'\n');
  if p_mode = 'exact' then
    return lines;
  elsif p_mode = 'ignore_whitespace' then
    return coalesce((select array_agg(x order by o) from (
        select regexp_replace(btrim(l, E' \t\f\v'), '\s+', ' ', 'g') as x, o
        from unnest(lines) with ordinality as t(l, o)) s where x <> ''), '{}');
  end if;
  -- trim_trailing
  lines := coalesce((select array_agg(regexp_replace(l, E'[ \t\f\v]+$', '') order by o)
                     from unnest(lines) with ordinality as t(l, o)), '{}');
  while coalesce(array_length(lines, 1), 0) > 0 and lines[array_length(lines, 1)] = '' loop
    lines := lines[1:array_length(lines, 1) - 1];
  end loop;
  return lines;
end;
$$;

-- Grades one logic answer. Returns
--   {"score": n, "correct": n, "total": n, "feedback": {...}}
-- Partial scoring:
--   parsons        : progress from the shuffled order to the correct order
--                    (longest common subsequence), so an untouched answer is 0
--   fill_blank     : correct blanks / blanks
--   predict_output : matching lines / expected lines (best accepted output)
--   find_bug       : (bugs found − lines wrongly marked) / bugs, at least 0
-- all_or_nothing gives max_score only when everything is right.
create or replace function private.grade_logic_answer(
  p_type       public.question_type,
  p_content    jsonb,
  p_key        jsonb,
  p_answer     jsonb,
  p_comparison public.output_comparison,
  p_scoring    public.scoring_mode,
  p_max        numeric)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_correct  integer := 0;
  v_total    integer := 0;
  v_fraction numeric := 0;
  v_items    jsonb := '[]'::jsonb;
  v_extra    jsonb := '{}'::jsonb;
  -- parsons
  v_lines    text[];
  v_key      text[];
  v_order    integer[];
  v_indent   integer[];
  v_mine     text[];
  v_base     text[];
  v_n        integer;
  v_lcs      integer;
  v_lcs_base integer;
  -- fill_blank
  v_ws       boolean;
  v_case     boolean;
  v_given    text[];
  v_ok       boolean;
  -- predict_output
  v_out      text[];
  v_exp      text[];
  v_best     numeric := -1;
  v_best_ok  integer;
  v_best_tot integer;
  v_best_it  jsonb;
  v_alt      text;
  v_m        integer;
  -- find_bug
  v_bugs     integer[];
  v_picked   integer[];
  v_wrong    integer;
  i          integer;
begin
  if p_key is null or p_answer is null or jsonb_typeof(p_answer) <> 'object' then
    return jsonb_build_object('score', 0, 'correct', 0, 'total', 0, 'feedback', '{}'::jsonb);
  end if;

  if p_type = 'parsons' then
    v_lines := private.jsonb_text_array(p_content -> 'lines');
    v_key := private.jsonb_text_array(p_key -> 'order');
    v_n := coalesce(array_length(v_lines, 1), 0);
    v_total := coalesce(array_length(v_key, 1), 0);
    v_order := private.jsonb_int_array(p_answer -> 'order');
    v_indent := private.jsonb_int_array(p_answer -> 'indent');
    -- The answer must use every line exactly once.
    if v_n = 0 or v_n <> v_total or v_order is null
       or coalesce(array_length(v_order, 1), 0) <> v_n
       or (select count(distinct x) from unnest(v_order) x where x between 0 and v_n - 1) <> v_n then
      v_mine := null;
    else
      v_mine := array(
        select case when coalesce((p_content ->> 'indent')::boolean, false)
                 then coalesce(v_indent[o], 0)::text || ':' || v_lines[x + 1]
                 else v_lines[x + 1] end
        from unnest(v_order) with ordinality as t(x, o) order by o);
    end if;
    if v_mine is not null then
      for i in 1..v_n loop
        v_items := v_items || to_jsonb(v_mine[i] = v_key[i]);
      end loop;
      if v_mine = v_key then
        v_fraction := 1;
        v_correct := v_total;
      else
        v_lcs := private.logic_lcs(v_mine, v_key);
        v_base := array(
          select case when coalesce((p_content ->> 'indent')::boolean, false) then '0:' || l else l end
          from unnest(v_lines) with ordinality as t(l, o) order by o);
        v_lcs_base := private.logic_lcs(v_base, v_key);
        v_correct := v_lcs;
        v_fraction := case when v_total > v_lcs_base
                           then greatest(0, (v_lcs - v_lcs_base)::numeric / (v_total - v_lcs_base))
                           else 0 end;
        -- Never full marks for a wrong order.
        v_fraction := least(v_fraction, (v_total - 1)::numeric / v_total);
      end if;
    end if;

  elsif p_type = 'fill_blank' then
    v_ws := coalesce((p_key ->> 'ignore_whitespace')::boolean, true);
    v_case := coalesce((p_key ->> 'ignore_case')::boolean, false);
    v_total := case when jsonb_typeof(p_key -> 'blanks') = 'array' then jsonb_array_length(p_key -> 'blanks') else 0 end;
    v_given := private.jsonb_text_array(p_answer -> 'blanks');
    for i in 1..v_total loop
      v_ok := btrim(coalesce(v_given[i], '')) <> '' and exists (
        select 1 from jsonb_array_elements_text(
          case when jsonb_typeof(p_key -> 'blanks' -> (i - 1)) = 'array'
               then p_key -> 'blanks' -> (i - 1) else '[]'::jsonb end) a
        where private.logic_norm_blank(a, v_ws, v_case) = private.logic_norm_blank(v_given[i], v_ws, v_case));
      v_items := v_items || to_jsonb(v_ok);
      if v_ok then v_correct := v_correct + 1; end if;
    end loop;
    v_fraction := case when v_total > 0 then v_correct::numeric / v_total else 0 end;

  elsif p_type = 'predict_output' then
    v_case := coalesce((p_key ->> 'ignore_case')::boolean, false);
    v_out := private.logic_output_lines(p_answer ->> 'output', p_comparison, v_case);
    foreach v_alt in array private.jsonb_text_array(p_key -> 'outputs') loop
      v_exp := private.logic_output_lines(v_alt, p_comparison, v_case);
      v_m := greatest(coalesce(array_length(v_exp, 1), 0), coalesce(array_length(v_out, 1), 0));
      v_correct := 0;
      v_items := '[]'::jsonb;
      for i in 1..coalesce(array_length(v_exp, 1), 0) loop
        v_ok := i <= coalesce(array_length(v_out, 1), 0) and v_out[i] = v_exp[i];
        v_items := v_items || to_jsonb(v_ok);
        if v_ok then v_correct := v_correct + 1; end if;
      end loop;
      if v_out = v_exp then
        v_fraction := 1;
      elsif p_comparison = 'ignore_whitespace'
            and regexp_split_to_array(btrim(array_to_string(v_out, ' ')), '\s+')
              = regexp_split_to_array(btrim(array_to_string(v_exp, ' ')), '\s+') then
        v_fraction := 1;
      elsif v_m = 0 then
        v_fraction := 1;
      else
        v_fraction := least(v_correct::numeric / v_m, (v_m - 1)::numeric / v_m);
      end if;
      if v_fraction > v_best then
        v_best := v_fraction;
        v_best_ok := case when v_fraction = 1 then coalesce(array_length(v_exp, 1), 0) else v_correct end;
        v_best_tot := coalesce(array_length(v_exp, 1), 0);
        v_best_it := v_items;
      end if;
    end loop;
    if v_best < 0 then
      v_fraction := 0;
      v_correct := 0;
      v_total := 0;
      v_items := '[]'::jsonb;
    else
      v_fraction := v_best;
      v_correct := v_best_ok;
      v_total := v_best_tot;
      v_items := v_best_it;
      -- Nothing typed is never right, even for a program that prints nothing.
      if btrim(coalesce(p_answer ->> 'output', '')) = '' and v_total > 0 then
        v_fraction := 0;
      end if;
    end if;

  elsif p_type = 'find_bug' then
    v_bugs := coalesce(private.jsonb_int_array(p_key -> 'lines'), '{}');
    v_picked := coalesce(private.jsonb_int_array(p_answer -> 'lines'), '{}');
    select array_agg(distinct x) into v_picked from unnest(v_picked) x;
    v_picked := coalesce(v_picked, '{}');
    v_total := coalesce(array_length(v_bugs, 1), 0);
    for i in 1..v_total loop
      v_ok := v_bugs[i] = any (v_picked);
      v_items := v_items || to_jsonb(v_ok);
      if v_ok then v_correct := v_correct + 1; end if;
    end loop;
    select count(*) into v_wrong from unnest(v_picked) x where not (x = any (v_bugs));
    v_extra := jsonb_build_object('wrong_lines', v_wrong);
    v_fraction := case when v_total > 0
                       then greatest(0, (v_correct - v_wrong)::numeric / v_total) else 0 end;
  end if;

  if p_scoring = 'all_or_nothing' then
    v_fraction := case when v_fraction >= 1 then 1 else 0 end;
  end if;

  return jsonb_build_object(
    'score', least(p_max, round(p_max * v_fraction, 2)),
    'correct', v_correct,
    'total', v_total,
    'feedback', jsonb_build_object('items', v_items) || v_extra);
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Students: save (and grade) a logic answer
-- -----------------------------------------------------------------------------
-- Errors use a fixed prefix (SAVE_...) that the app maps to a message.
create or replace function public.save_logic_answer(
  p_session_id  uuid,
  p_question_id uuid,
  p_answer      jsonb)
returns table (revision integer, saved_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid    uuid := auth.uid();
  v_q      public.examination_questions;
  v_key    jsonb;
  v_grade  jsonb;
  v_ans    public.student_answers;
  v_sub_id uuid;
begin
  if v_uid is null or private.current_app_role() is distinct from 'student' then
    raise exception 'SAVE_FORBIDDEN' using errcode = '42501';
  end if;
  if p_answer is null or jsonb_typeof(p_answer) <> 'object' or octet_length(p_answer::text) > 100000 then
    raise exception 'SAVE_INVALID' using errcode = '22023';
  end if;

  -- One save at a time per session.
  perform 1 from public.examination_sessions s where s.id = p_session_id for update;

  if not private.can_write_logic_answer(p_session_id, p_question_id) then
    raise exception 'SAVE_CLOSED' using errcode = '42501';
  end if;

  select * into v_q from public.examination_questions q where q.id = p_question_id;
  select k.answer_key into v_key from public.question_answer_keys k where k.question_id = p_question_id;
  v_grade := private.grade_logic_answer(v_q.question_type, v_q.content, v_key, p_answer,
                                        v_q.comparison_mode, v_q.scoring_mode, v_q.max_score);

  insert into public.student_answers (session_id, question_id, language_key, source_code, answer)
  values (p_session_id, p_question_id, null, '', p_answer)
  on conflict (session_id, question_id) do update
    set language_key = null, source_code = '', answer = excluded.answer
  returning * into v_ans;

  select sub.id into v_sub_id
  from public.submissions sub
  where sub.session_id = p_session_id and sub.question_id = p_question_id and sub.is_final;

  if v_sub_id is null then
    insert into public.submissions
      (session_id, question_id, language_key, source_code, answer, is_final, status, max_score,
       auto_score, passed_count, failed_count, total_count, graded_at, logic_feedback)
    values
      (p_session_id, p_question_id, null, '', p_answer, true, 'graded', v_q.max_score,
       (v_grade ->> 'score')::numeric, (v_grade ->> 'correct')::integer,
       (v_grade ->> 'total')::integer - (v_grade ->> 'correct')::integer,
       (v_grade ->> 'total')::integer, now(), v_grade -> 'feedback');
  else
    update public.submissions sub
       set answer = p_answer, language_key = null, source_code = '', status = 'graded',
           max_score = v_q.max_score,
           auto_score = (v_grade ->> 'score')::numeric,
           passed_count = (v_grade ->> 'correct')::integer,
           failed_count = (v_grade ->> 'total')::integer - (v_grade ->> 'correct')::integer,
           total_count = (v_grade ->> 'total')::integer,
           submitted_at = now(), graded_at = now(),
           logic_feedback = v_grade -> 'feedback'
     where sub.id = v_sub_id;
  end if;

  return query select v_ans.revision, v_ans.saved_at;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Teachers: try an answer in preview, and grade stored answers again
-- -----------------------------------------------------------------------------
create or replace function public.preview_logic_answer(p_question_id uuid, p_answer jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q   public.examination_questions;
  v_key jsonb;
begin
  if not private.can_manage_question(p_question_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_answer is null or octet_length(p_answer::text) > 100000 then
    raise exception 'SAVE_INVALID' using errcode = '22023';
  end if;
  select * into v_q from public.examination_questions q where q.id = p_question_id;
  select k.answer_key into v_key from public.question_answer_keys k where k.question_id = p_question_id;
  return private.grade_logic_answer(v_q.question_type, v_q.content, v_key, p_answer,
                                    v_q.comparison_mode, v_q.scoring_mode, v_q.max_score);
end;
$$;

-- Service role only (the server calls it after checking the teacher).
create or replace function public.regrade_logic_submission(p_submission_id uuid)
returns public.submissions
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sub   public.submissions;
  v_q     public.examination_questions;
  v_key   jsonb;
  v_grade jsonb;
begin
  select * into v_sub from public.submissions where id = p_submission_id for update;
  if not found then
    raise exception 'GRADE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_q from public.examination_questions q where q.id = v_sub.question_id;
  if v_q.question_type = 'code' then
    raise exception 'GRADE_NOT_LOGIC' using errcode = '22023';
  end if;
  select k.answer_key into v_key from public.question_answer_keys k where k.question_id = v_q.id;
  v_grade := private.grade_logic_answer(v_q.question_type, v_q.content, v_key, v_sub.answer,
                                        v_q.comparison_mode, v_q.scoring_mode, v_sub.max_score);
  update public.submissions
     set status = 'graded',
         auto_score = (v_grade ->> 'score')::numeric,
         passed_count = (v_grade ->> 'correct')::integer,
         failed_count = (v_grade ->> 'total')::integer - (v_grade ->> 'correct')::integer,
         total_count = (v_grade ->> 'total')::integer,
         graded_at = now(),
         logic_feedback = v_grade -> 'feedback'
   where id = p_submission_id
  returning * into v_sub;
  return v_sub;
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. What a student may see: logic scores only after the session is over.
-- -----------------------------------------------------------------------------
create or replace function public.examination_submission_summary(p_session_id uuid)
returns table (
  question_id    uuid,
  submission_id  uuid,
  language_key   text,
  status         public.submission_status,
  submitted_at   timestamptz,
  graded_at      timestamptz,
  scores_visible boolean,
  score          numeric,
  max_score      numeric,
  passed_count   integer,
  total_count    integer,
  public_results jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_staff   boolean := private.can_manage_session(p_session_id);
  v_visible boolean;
  v_running boolean;
begin
  if not (private.owns_session(p_session_id) or v_staff) then
    return;
  end if;

  select v_staff or x.show_scores_to_students,
         s.status = 'in_progress' and x.status = 'published' and now() < least(s.deadline_at, x.end_at)
    into v_visible, v_running
  from public.examination_sessions s
  join public.examinations x on x.id = s.examination_id
  where s.id = p_session_id;

  return query
    select sub.question_id, sub.id, sub.language_key, sub.status,
           sub.submitted_at, sub.graded_at,
           vis.v,
           case when vis.v then sub.final_score end,
           sub.max_score,
           case when vis.v then sub.passed_count end,
           case when vis.v then sub.total_count end,
           coalesce((
             select jsonb_agg(jsonb_build_object(
                      'position', tc.position,
                      'verdict', g.verdict,
                      'time_ms', g.time_ms,
                      'memory_kb', g.memory_kb)
                    order by tc.position)
             from public.grading_results g
             join public.test_cases tc on tc.id = g.test_case_id
             where g.submission_id = sub.id and not g.test_case_was_hidden
           ), '[]'::jsonb)
    from public.submissions sub
    join public.examination_questions q on q.id = sub.question_id
    cross join lateral (
      select v_visible and (v_staff or q.question_type = 'code' or not v_running) as v
    ) vis
    where sub.session_id = p_session_id and sub.is_final;
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. Duplicating an examination copies type, content and answer key too.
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
      time_limit_ms, memory_limit_kb, scoring_mode, comparison_mode, question_type, content)
    values (
      v_new_q, v_new_id, v_q.position, v_q.title, v_q.description, v_q.starter_code,
      v_q.max_score, v_q.time_limit_ms, v_q.memory_limit_kb, v_q.scoring_mode,
      v_q.comparison_mode, v_q.question_type, v_q.content);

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
revoke all on function private.can_write_logic_answer(uuid, uuid) from public, anon;
revoke all on function private.jsonb_text_array(jsonb) from public, anon;
revoke all on function private.jsonb_int_array(jsonb) from public, anon;
revoke all on function private.logic_lcs(text[], text[]) from public, anon;
revoke all on function private.logic_norm_blank(text, boolean, boolean) from public, anon;
revoke all on function private.logic_output_lines(text, public.output_comparison, boolean) from public, anon;
revoke all on function private.grade_logic_answer(public.question_type, jsonb, jsonb, jsonb,
  public.output_comparison, public.scoring_mode, numeric) from public, anon, authenticated;

revoke all on function public.save_logic_answer(uuid, uuid, jsonb) from public, anon;
revoke all on function public.preview_logic_answer(uuid, jsonb) from public, anon;
revoke all on function public.regrade_logic_submission(uuid) from public, anon, authenticated;
revoke all on function public.examination_submission_summary(uuid) from public, anon;
revoke all on function public.duplicate_examination(uuid, text, uuid) from public, anon;

grant execute on function public.save_logic_answer(uuid, uuid, jsonb) to authenticated, service_role;
grant execute on function public.preview_logic_answer(uuid, jsonb) to authenticated, service_role;
grant execute on function public.regrade_logic_submission(uuid) to service_role;
grant execute on function public.examination_submission_summary(uuid) to authenticated, service_role;
grant execute on function public.duplicate_examination(uuid, text, uuid) to authenticated, service_role;
-- guard_exam_content runs as the caller.
grant execute on function private.guard_exam_content() to authenticated, service_role;

-- Server code runs as service_role. Re-state its privileges (same as
-- migration 5) so this file is safe to run on any project.
grant usage on schema public to service_role;
grant usage on schema private to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema private to service_role;
