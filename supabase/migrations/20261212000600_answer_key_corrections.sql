-- =============================================================================
-- Migration 14: correct answer keys after students have started, and grade
-- every stored answer again
--
-- Run this AFTER migration 13 (20261212000500_finish_exam_early.sql). It adds
-- two columns, one table, functions and triggers; it does not change or
-- delete existing data, and it is safe to run more than once.
--
-- Once a student starts, the content of an examination stays locked
-- (EXAM_CONTENT_LOCKED): question text, code shown to students, options and
-- test case inputs can no longer change. A teacher who finds a wrong answer
-- key during or after the examination can still CORRECT THE KEY, through
-- these functions only (each one regrades every stored answer of the question
-- in the same transaction and writes one row of history):
--
--   * public.correct_answer_key(question, key, reason)
--       Code-logic and multiple-choice questions: a new answer key that must
--       fit what students saw (same options, same blanks, same lines...):
--       accept more answers in a blank, another correct option, other bug
--       lines, another expected output, another correct line order.
--   * public.set_question_full_credit(question, on/off, reason)
--       Any question type: everyone who started the examination gets full
--       marks for the question ("ให้คะแนนฟรีทั้งข้อ"), answered or not.
--       Turning it off grades every answer normally again.
--   * public.correct_test_case(test_case, expected_output, weight, delete, reason)
--       Programming questions: change the expected output or weight of a test
--       case, or remove a wrong test case (at least one must remain). Answers
--       are graded again from the program output stored at submission time,
--       so Judge0 is not needed. (Changing a test case INPUT, or adding a test
--       case, would need every program to run again and stays locked.)
--   * public.answer_key_correction_history(exam, question): who changed what,
--       when, why, and how many answers / points changed.
--
-- Scores a teacher entered by hand (manual_score) are kept: they still win
-- over the automatic score, as before.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Schema
-- -----------------------------------------------------------------------------
alter table public.examination_questions
  add column if not exists full_credit boolean not null default false;

-- A submission created only to give full credit to a student who did not
-- answer the question. It is deleted again when full credit is turned off.
-- Answering the question (saving a logic answer) turns it into a real answer.
alter table public.submissions
  add column if not exists is_full_credit_placeholder boolean not null default false;

create table if not exists public.answer_key_corrections (
  id             uuid primary key default gen_random_uuid(),
  examination_id uuid not null references public.examinations (id) on delete cascade,
  question_id    uuid references public.examination_questions (id) on delete cascade,
  -- No FK: the history must survive the deletion of the teacher.
  corrected_by   uuid,
  action         text not null check (action in
                   ('answer_key', 'full_credit_on', 'full_credit_off',
                    'test_case_update', 'test_case_delete')),
  reason         text check (char_length(reason) <= 1000),
  before_data    jsonb,
  after_data     jsonb,
  regraded_count integer not null default 0,
  changed_count  integer not null default 0,
  total_before   numeric(12, 2),
  total_after    numeric(12, 2),
  created_at     timestamptz not null default now()
);
create index if not exists answer_key_corrections_question_idx
  on public.answer_key_corrections (question_id, created_at desc);
create index if not exists answer_key_corrections_exam_idx
  on public.answer_key_corrections (examination_id, created_at desc);

alter table public.answer_key_corrections enable row level security;
-- Written only by the functions below; teachers of the course can read it.
revoke all on public.answer_key_corrections from anon, authenticated;
grant select on public.answer_key_corrections to authenticated;
drop policy if exists answer_key_corrections_teacher_read on public.answer_key_corrections;
create policy answer_key_corrections_teacher_read on public.answer_key_corrections
  for select to authenticated
  using ((select private.can_manage_exam(examination_id)));

-- -----------------------------------------------------------------------------
-- 2. Full credit is applied by a trigger, so every way a submission is graded
--    (saving a logic answer, Judge0 results, "grade again") respects it.
-- -----------------------------------------------------------------------------
create or replace function private.apply_full_credit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The student answered after all: no longer a placeholder.
  if tg_op = 'UPDATE' and new.is_full_credit_placeholder
     and (new.answer is distinct from old.answer
          or new.source_code is distinct from old.source_code
          or new.language_key is distinct from old.language_key) then
    new.is_full_credit_placeholder := false;
  end if;

  if new.status in ('graded', 'error')
     and exists (select 1 from public.examination_questions q
                 where q.id = new.question_id and q.full_credit) then
    new.status := 'graded';
    new.auto_score := new.max_score;
    new.graded_at := coalesce(new.graded_at, now());
  end if;
  return new;
end;
$$;

drop trigger if exists apply_full_credit on public.submissions;
create trigger apply_full_credit
  before insert or update on public.submissions
  for each row execute function private.apply_full_credit();

-- Placeholders for every session of the examination that has no final
-- submission of the question yet.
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
    and not exists (
      select 1 from public.submissions sub
      where sub.session_id = s.id and sub.question_id = q.id and sub.is_final);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- A student who starts after full credit was given gets it too.
create or replace function private.full_credit_on_session_start()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_q uuid;
begin
  for v_q in
    select q.id from public.examination_questions q
    where q.examination_id = new.examination_id and q.full_credit
  loop
    perform private.add_full_credit_placeholders(v_q);
  end loop;
  return null;
end;
$$;

drop trigger if exists full_credit_on_session_start on public.examination_sessions;
create trigger full_credit_on_session_start
  after insert on public.examination_sessions
  for each row execute function private.full_credit_on_session_start();

-- -----------------------------------------------------------------------------
-- 3. Grading: multiple choice with one answer accepts any option of the key
--    (a corrected key may list two right options). Otherwise unchanged.
-- -----------------------------------------------------------------------------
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
  -- multiple_choice
  v_chosen   text[];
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

  elsif p_type = 'multiple_choice' then
    v_chosen := array(select distinct x from unnest(private.jsonb_text_array(p_answer -> 'selected')) x);
    v_key := private.jsonb_text_array(p_key -> 'correct');
    v_total := coalesce(array_length(v_key, 1), 0);
    for i in 1..v_total loop
      v_ok := v_key[i] = any (v_chosen);
      v_items := v_items || to_jsonb(v_ok);
      if v_ok then v_correct := v_correct + 1; end if;
    end loop;
    select count(*) into v_wrong from unnest(v_chosen) x where not (x = any (v_key));
    v_extra := jsonb_build_object('wrong_options', v_wrong);
    if coalesce((p_content ->> 'multiple')::boolean, false) then
      -- Several answers: (right picks − wrong picks) / right options, at least 0.
      v_fraction := case when v_total > 0
                         then greatest(0, (v_correct - v_wrong)::numeric / v_total) else 0 end;
    else
      -- One answer: exactly one option picked, and it is a correct one. The
      -- key normally holds one option; after a correction it may accept
      -- several ("b or c are both right"), and any one of them is enough.
      v_fraction := case when v_total > 0 and v_correct = 1 and v_wrong = 0 then 1 else 0 end;
      v_total := least(v_total, 1);
      v_correct := case when v_fraction = 1 then 1 else 0 end;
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
-- 4. Helpers (pure)
-- -----------------------------------------------------------------------------

-- Same rule as outputsMatch() in src/lib/judge0/verdict.ts.
create or replace function private.outputs_match(
  p_actual text, p_expected text, p_mode public.output_comparison)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_mode
    when 'exact' then
      regexp_replace(coalesce(p_actual, ''), E'\r\n?', E'\n', 'g')
        = regexp_replace(coalesce(p_expected, ''), E'\r\n?', E'\n', 'g')
    when 'ignore_whitespace' then
      coalesce((select array_agg(x order by o)
                from regexp_split_to_table(coalesce(p_actual, ''), '\s+') with ordinality as t(x, o)
                where x <> ''), '{}')
        = coalesce((select array_agg(x order by o)
                    from regexp_split_to_table(coalesce(p_expected, ''), '\s+') with ordinality as t(x, o)
                    where x <> ''), '{}')
    else
      private.logic_output_lines(p_actual, 'trim_trailing', false)
        = private.logic_output_lines(p_expected, 'trim_trailing', false)
  end;
$$;

-- Why a corrected answer key does not fit what students saw (NULL = fits).
create or replace function private.answer_key_problem(
  p_type public.question_type, p_content jsonb, p_key jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key   text[];
  v_ids   text[];
  v_n     integer;
  v_lines text[];
  v_ints  integer[];
  v_blank jsonb;
begin
  if p_key is null or jsonb_typeof(p_key) <> 'object' or octet_length(p_key::text) > 200000 then
    return 'shape';
  end if;

  if p_type = 'multiple_choice' then
    if jsonb_typeof(p_key -> 'correct') is distinct from 'array' then return 'shape'; end if;
    v_key := private.jsonb_text_array(p_key -> 'correct');
    if coalesce(array_length(v_key, 1), 0) = 0
       or array_length(v_key, 1) <> jsonb_array_length(p_key -> 'correct') then
      return 'no_correct';
    end if;
    v_ids := coalesce((select array_agg(o ->> 'id') from jsonb_array_elements(
               case when jsonb_typeof(p_content -> 'options') = 'array'
                    then p_content -> 'options' else '[]'::jsonb end) o), '{}');
    if exists (select 1 from unnest(v_key) x where not (x = any (v_ids)))
       or (select count(distinct x) from unnest(v_key) x) <> array_length(v_key, 1) then
      return 'options';
    end if;

  elsif p_type = 'fill_blank' then
    if jsonb_typeof(p_key -> 'blanks') is distinct from 'array'
       or jsonb_typeof(p_content -> 'parts') is distinct from 'array'
       or jsonb_array_length(p_key -> 'blanks') <> jsonb_array_length(p_content -> 'parts') - 1 then
      return 'blanks';
    end if;
    for v_blank in select * from jsonb_array_elements(p_key -> 'blanks') loop
      if jsonb_typeof(v_blank) <> 'array' or jsonb_array_length(v_blank) = 0
         or exists (select 1 from jsonb_array_elements(v_blank) a
                    where jsonb_typeof(a) <> 'string' or btrim(a #>> '{}') = ''
                       or position(E'\n' in a #>> '{}') > 0) then
        return 'blanks';
      end if;
    end loop;

  elsif p_type = 'predict_output' then
    if jsonb_typeof(p_key -> 'outputs') is distinct from 'array'
       or jsonb_array_length(p_key -> 'outputs') = 0
       or jsonb_array_length(p_key -> 'outputs') > 10
       or exists (select 1 from jsonb_array_elements(p_key -> 'outputs') o where jsonb_typeof(o) <> 'string')
       or not exists (select 1 from jsonb_array_elements_text(p_key -> 'outputs') o where btrim(o) <> '') then
      return 'outputs';
    end if;

  elsif p_type = 'find_bug' then
    v_n := case when jsonb_typeof(p_content -> 'lines') = 'array'
                then jsonb_array_length(p_content -> 'lines') else 0 end;
    v_ints := private.jsonb_int_array(p_key -> 'lines');
    if v_ints is null or coalesce(array_length(v_ints, 1), 0) = 0
       or coalesce(array_length(v_ints, 1), 0) >= v_n
       or exists (select 1 from unnest(v_ints) x where x < 1 or x > v_n)
       or (select count(distinct x) from unnest(v_ints) x) <> array_length(v_ints, 1) then
      return 'lines';
    end if;

  elsif p_type = 'parsons' then
    -- The same lines (blocks) in another order; with indentation each line
    -- of the key is "level:line".
    v_lines := private.jsonb_text_array(p_content -> 'lines');
    v_key := private.jsonb_text_array(p_key -> 'order');
    if jsonb_typeof(p_key -> 'order') is distinct from 'array'
       or coalesce(array_length(v_key, 1), 0) <> jsonb_array_length(p_key -> 'order') then
      return 'order';
    end if;
    if coalesce((p_content ->> 'indent')::boolean, false) then
      if exists (select 1 from unnest(v_key) x where x !~ '^\d{1,2}:') then return 'order'; end if;
      v_key := array(select regexp_replace(x, '^\d{1,2}:', '') from unnest(v_key) x);
    end if;
    if array(select x from unnest(v_key) x order by x)
       is distinct from array(select x from unnest(v_lines) x order by x)
       or coalesce(array_length(v_key, 1), 0) < 2 then
      return 'order';
    end if;

  else
    return 'type';
  end if;

  return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Grading one stored submission again
-- -----------------------------------------------------------------------------

-- Code-logic / multiple choice: grade the stored answer with the current key.
create or replace function private.regrade_logic_row(p_submission_id uuid)
returns void
language plpgsql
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
  if not found then return; end if;
  if v_sub.is_full_credit_placeholder then
    update public.submissions set status = 'graded', graded_at = now() where id = p_submission_id;
    return;
  end if;
  select * into v_q from public.examination_questions q where q.id = v_sub.question_id;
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
   where id = p_submission_id;
end;
$$;

-- Programming question: the score again from the stored verdicts and the
-- CURRENT test cases (weights; removed test cases no longer count). Same rule
-- as record_submission_grading. Submissions still waiting for Judge0 are left
-- alone; one without any stored result is marked 'error' ("grade again").
create or replace function private.rescore_code_submission(p_submission_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sub    public.submissions;
  v_q      public.examination_questions;
  v_total  numeric := 0;
  v_passed numeric := 0;
  v_npass  integer := 0;
  v_ncases integer := 0;
  v_score  numeric;
begin
  select * into v_sub from public.submissions where id = p_submission_id for update;
  if not found then return; end if;
  if v_sub.is_full_credit_placeholder then
    update public.submissions set status = 'graded', graded_at = now() where id = p_submission_id;
    return;
  end if;
  if v_sub.status not in ('graded', 'error') then
    return;
  end if;
  select * into v_q from public.examination_questions where id = v_sub.question_id;

  select coalesce(sum(tc.weight), 0),
         coalesce(sum(tc.weight) filter (where g.verdict = 'accepted'), 0),
         count(*) filter (where g.verdict = 'accepted'),
         count(*)
    into v_total, v_passed, v_npass, v_ncases
  from public.grading_results g
  join public.test_cases tc on tc.id = g.test_case_id
  where g.submission_id = p_submission_id;

  if v_ncases = 0 then
    update public.submissions
       set status = 'error', auto_score = null, passed_count = 0, failed_count = 0,
           total_count = 0, graded_at = now()
     where id = p_submission_id;
    return;
  end if;

  if v_total = 0 then
    v_score := 0;
  elsif v_q.scoring_mode = 'all_or_nothing' then
    v_score := case when v_npass = v_ncases then v_sub.max_score else 0 end;
  else
    v_score := round(v_sub.max_score * v_passed / v_total, 2);
  end if;
  v_score := least(v_score, v_sub.max_score);

  update public.grading_results g set points_awarded = 0 where g.submission_id = p_submission_id;
  if v_total > 0 and v_q.scoring_mode = 'partial' then
    update public.grading_results g
       set points_awarded = round(v_sub.max_score * tc.weight / v_total, 2)
      from public.test_cases tc
     where g.submission_id = p_submission_id and tc.id = g.test_case_id and g.verdict = 'accepted';
  elsif v_score > 0 then
    update public.grading_results g
       set points_awarded = round(v_sub.max_score * tc.weight / v_total, 2)
      from public.test_cases tc
     where g.submission_id = p_submission_id and tc.id = g.test_case_id;
  end if;

  update public.submissions
     set status = 'graded',
         auto_score = v_score,
         passed_count = v_npass,
         failed_count = v_ncases - v_npass,
         total_count = v_ncases,
         graded_at = now()
   where id = p_submission_id;
end;
$$;

-- Every final submission of a question, graded again. Returns counts and the
-- sum of final scores before / after.
create or replace function private.regrade_question(p_question_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_q        public.examination_questions;
  v_before   numeric;
  v_after    numeric;
  v_regraded integer := 0;
  v_changed  integer := 0;
  v_n        integer;
  v_old      numeric;
  v_new      numeric;
  r          record;
begin
  select * into v_q from public.examination_questions where id = p_question_id;
  select coalesce(sum(final_score), 0) into v_before
  from public.submissions where question_id = p_question_id and is_final;

  if v_q.full_credit then
    v_changed := v_changed + private.add_full_credit_placeholders(p_question_id);
  else
    with gone as (
      delete from public.submissions
      where question_id = p_question_id and is_full_credit_placeholder
      returning is_final, final_score)
    select count(*) filter (where is_final and coalesce(final_score, 0) <> 0) into v_n from gone;
    v_changed := v_changed + v_n;
  end if;

  for r in
    select id, final_score from public.submissions
    where question_id = p_question_id and is_final and not is_full_credit_placeholder
    order by id
  loop
    v_old := r.final_score;
    if v_q.question_type = 'code' then
      perform private.rescore_code_submission(r.id);
    else
      perform private.regrade_logic_row(r.id);
    end if;
    select final_score into v_new from public.submissions where id = r.id;
    v_regraded := v_regraded + 1;
    if v_new is distinct from v_old then
      v_changed := v_changed + 1;
    end if;
  end loop;

  select coalesce(sum(final_score), 0) into v_after
  from public.submissions where question_id = p_question_id and is_final;

  return jsonb_build_object(
    'regraded', v_regraded,
    'changed', v_changed,
    'total_before', v_before,
    'total_after', v_after);
end;
$$;

-- Locks the question and every session of its examination, so no answer is
-- saved or submitted (they lock the session first) with the old key while the
-- correction runs. Returns the question.
create or replace function private.lock_question_for_correction(p_question_id uuid)
returns public.examination_questions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_q public.examination_questions;
begin
  if auth.uid() is null or not private.can_manage_question(p_question_id) then
    raise exception 'CORRECT_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_q from public.examination_questions where id = p_question_id for update;
  if not found then
    raise exception 'CORRECT_FORBIDDEN' using errcode = '42501';
  end if;
  perform 1 from public.examination_sessions s
  where s.examination_id = v_q.examination_id
  order by s.id
  for update;
  return v_q;
end;
$$;

create or replace function private.correction_reason(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(left(btrim(coalesce(p, '')), 1000), '');
$$;

-- -----------------------------------------------------------------------------
-- 6. Teachers: corrections (called through the teacher's own session, so
--    auth.uid() is recorded as the author)
-- -----------------------------------------------------------------------------
-- Errors use a fixed prefix (CORRECT_...) that the app maps to a message.

create or replace function public.correct_answer_key(
  p_question_id uuid,
  p_answer_key  jsonb,
  p_reason      text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_q       public.examination_questions;
  v_old     jsonb;
  v_problem text;
  v_result  jsonb;
  v_id      uuid;
begin
  v_q := private.lock_question_for_correction(p_question_id);
  if v_q.question_type = 'code' then
    raise exception 'CORRECT_WRONG_TYPE' using errcode = '22023';
  end if;

  v_problem := private.answer_key_problem(v_q.question_type, v_q.content, p_answer_key);
  if v_problem is not null then
    raise exception 'CORRECT_KEY_INVALID' using errcode = '22023', detail = v_problem;
  end if;

  select k.answer_key into v_old from public.question_answer_keys k where k.question_id = v_q.id;
  if v_old is not distinct from p_answer_key then
    raise exception 'CORRECT_NO_CHANGE' using errcode = '22023';
  end if;

  insert into public.question_answer_keys (question_id, answer_key)
  values (v_q.id, p_answer_key)
  on conflict (question_id) do update set answer_key = excluded.answer_key;

  -- Find the bug: if students were told how many bugs there are, keep the
  -- number right.
  if v_q.question_type = 'find_bug' and v_q.content ? 'bug_count' then
    update public.examination_questions
       set content = jsonb_set(content, '{bug_count}',
                               to_jsonb(jsonb_array_length(p_answer_key -> 'lines')))
     where id = v_q.id;
  end if;

  v_result := private.regrade_question(v_q.id);

  insert into public.answer_key_corrections
    (examination_id, question_id, corrected_by, action, reason, before_data, after_data,
     regraded_count, changed_count, total_before, total_after)
  values
    (v_q.examination_id, v_q.id, auth.uid(), 'answer_key', private.correction_reason(p_reason),
     v_old, p_answer_key,
     (v_result ->> 'regraded')::integer, (v_result ->> 'changed')::integer,
     (v_result ->> 'total_before')::numeric, (v_result ->> 'total_after')::numeric)
  returning id into v_id;

  return v_result || jsonb_build_object('correction_id', v_id);
end;
$$;

create or replace function public.set_question_full_credit(
  p_question_id uuid,
  p_full_credit boolean,
  p_reason      text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_q      public.examination_questions;
  v_result jsonb;
  v_id     uuid;
begin
  if p_full_credit is null then
    raise exception 'CORRECT_INVALID' using errcode = '22023';
  end if;
  v_q := private.lock_question_for_correction(p_question_id);
  if v_q.full_credit = p_full_credit then
    raise exception 'CORRECT_NO_CHANGE' using errcode = '22023';
  end if;

  update public.examination_questions set full_credit = p_full_credit where id = v_q.id;
  v_result := private.regrade_question(v_q.id);

  insert into public.answer_key_corrections
    (examination_id, question_id, corrected_by, action, reason, before_data, after_data,
     regraded_count, changed_count, total_before, total_after)
  values
    (v_q.examination_id, v_q.id, auth.uid(),
     case when p_full_credit then 'full_credit_on' else 'full_credit_off' end,
     private.correction_reason(p_reason),
     jsonb_build_object('full_credit', v_q.full_credit),
     jsonb_build_object('full_credit', p_full_credit),
     (v_result ->> 'regraded')::integer, (v_result ->> 'changed')::integer,
     (v_result ->> 'total_before')::numeric, (v_result ->> 'total_after')::numeric)
  returning id into v_id;

  return v_result || jsonb_build_object('correction_id', v_id);
end;
$$;

create or replace function public.correct_test_case(
  p_test_case_id    uuid,
  p_expected_output text,
  p_weight          numeric,
  p_delete          boolean default false,
  p_reason          text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_tc     public.test_cases;
  v_q      public.examination_questions;
  v_result jsonb;
  v_id     uuid;
  v_after  jsonb;
begin
  select * into v_tc from public.test_cases where id = p_test_case_id;
  if not found then
    raise exception 'CORRECT_FORBIDDEN' using errcode = '42501';
  end if;
  v_q := private.lock_question_for_correction(v_tc.question_id);
  -- Read again under the lock.
  select * into v_tc from public.test_cases where id = p_test_case_id for update;
  if v_q.question_type <> 'code' then
    raise exception 'CORRECT_WRONG_TYPE' using errcode = '22023';
  end if;

  if coalesce(p_delete, false) then
    if (select count(*) from public.test_cases where question_id = v_q.id) <= 1 then
      raise exception 'CORRECT_LAST_TEST_CASE' using errcode = '22023';
    end if;
    delete from public.test_cases where id = v_tc.id;
    v_after := null;
  else
    if p_expected_output is null or char_length(p_expected_output) > 1000000
       or p_weight is null or p_weight <= 0 or p_weight > 999999 then
      raise exception 'CORRECT_INVALID' using errcode = '22023';
    end if;
    if p_expected_output = v_tc.expected_output and p_weight = v_tc.weight then
      raise exception 'CORRECT_NO_CHANGE' using errcode = '22023';
    end if;
    update public.test_cases
       set expected_output = p_expected_output, weight = p_weight
     where id = v_tc.id;
    -- New verdicts from the output each program printed when it was graded
    -- (only for programs that ran normally: errors stay errors).
    if p_expected_output is distinct from v_tc.expected_output then
      update public.grading_results g
         set verdict = case when private.outputs_match(g.stdout, p_expected_output, v_q.comparison_mode)
                            then 'accepted'::public.grading_verdict
                            else 'wrong_answer'::public.grading_verdict end
       where g.test_case_id = v_tc.id
         and g.verdict in ('accepted', 'wrong_answer');
    end if;
    v_after := jsonb_build_object(
      'position', v_tc.position, 'expected_output', p_expected_output,
      'weight', p_weight, 'is_hidden', v_tc.is_hidden);
  end if;

  v_result := private.regrade_question(v_q.id);

  insert into public.answer_key_corrections
    (examination_id, question_id, corrected_by, action, reason, before_data, after_data,
     regraded_count, changed_count, total_before, total_after)
  values
    (v_q.examination_id, v_q.id, auth.uid(),
     case when coalesce(p_delete, false) then 'test_case_delete' else 'test_case_update' end,
     private.correction_reason(p_reason),
     jsonb_build_object(
       'position', v_tc.position, 'input', left(v_tc.input, 2000),
       'expected_output', v_tc.expected_output, 'weight', v_tc.weight, 'is_hidden', v_tc.is_hidden),
     v_after,
     (v_result ->> 'regraded')::integer, (v_result ->> 'changed')::integer,
     (v_result ->> 'total_before')::numeric, (v_result ->> 'total_after')::numeric)
  returning id into v_id;

  return v_result || jsonb_build_object('correction_id', v_id);
end;
$$;

-- History for the teacher, newest first, with the author's name.
create or replace function public.answer_key_correction_history(
  p_examination_id uuid,
  p_question_id    uuid default null)
returns table (
  id               uuid,
  question_id      uuid,
  question_title   text,
  action           text,
  reason           text,
  before_data      jsonb,
  after_data       jsonb,
  regraded_count   integer,
  changed_count    integer,
  total_before     numeric,
  total_after      numeric,
  created_at       timestamptz,
  corrected_by     uuid,
  corrected_by_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.question_id, q.title, c.action, c.reason, c.before_data, c.after_data,
         c.regraded_count, c.changed_count, c.total_before, c.total_after, c.created_at,
         c.corrected_by, coalesce(nullif(p.full_name, ''), p.email, '')
  from public.answer_key_corrections c
  left join public.examination_questions q on q.id = c.question_id
  left join public.profiles p on p.id = c.corrected_by
  where c.examination_id = p_examination_id
    and (p_question_id is null or c.question_id = p_question_id)
    and private.can_manage_exam(p_examination_id)
  order by c.created_at desc
  limit 200;
$$;

-- -----------------------------------------------------------------------------
-- 7. "Grade again" (service role) also handles full-credit placeholders, which
--    have no answer to grade (a placeholder of a programming question has no
--    code either).
-- -----------------------------------------------------------------------------
create or replace function public.regrade_logic_submission(p_submission_id uuid)
returns public.submissions
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sub public.submissions;
  v_q   public.examination_questions;
begin
  select * into v_sub from public.submissions where id = p_submission_id for update;
  if not found then
    raise exception 'GRADE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not v_sub.is_full_credit_placeholder then
    select * into v_q from public.examination_questions q where q.id = v_sub.question_id;
    if v_q.question_type = 'code' then
      raise exception 'GRADE_NOT_LOGIC' using errcode = '22023';
    end if;
  end if;
  perform private.regrade_logic_row(p_submission_id);
  select * into v_sub from public.submissions where id = p_submission_id;
  return v_sub;
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. Grants
-- -----------------------------------------------------------------------------
revoke all on function private.apply_full_credit() from public, anon, authenticated;
revoke all on function private.add_full_credit_placeholders(uuid) from public, anon, authenticated;
revoke all on function private.full_credit_on_session_start() from public, anon, authenticated;
revoke all on function private.outputs_match(text, text, public.output_comparison) from public, anon, authenticated;
revoke all on function private.answer_key_problem(public.question_type, jsonb, jsonb) from public, anon, authenticated;
revoke all on function private.regrade_logic_row(uuid) from public, anon, authenticated;
revoke all on function private.rescore_code_submission(uuid) from public, anon, authenticated;
revoke all on function private.regrade_question(uuid) from public, anon, authenticated;
revoke all on function private.lock_question_for_correction(uuid) from public, anon, authenticated;
revoke all on function private.correction_reason(text) from public, anon, authenticated;
revoke all on function private.grade_logic_answer(public.question_type, jsonb, jsonb, jsonb,
  public.output_comparison, public.scoring_mode, numeric) from public, anon, authenticated;

revoke all on function public.correct_answer_key(uuid, jsonb, text) from public, anon;
revoke all on function public.set_question_full_credit(uuid, boolean, text) from public, anon;
revoke all on function public.correct_test_case(uuid, text, numeric, boolean, text) from public, anon;
revoke all on function public.answer_key_correction_history(uuid, uuid) from public, anon;
revoke all on function public.regrade_logic_submission(uuid) from public, anon, authenticated;

grant execute on function public.correct_answer_key(uuid, jsonb, text) to authenticated, service_role;
grant execute on function public.set_question_full_credit(uuid, boolean, text) to authenticated, service_role;
grant execute on function public.correct_test_case(uuid, text, numeric, boolean, text) to authenticated, service_role;
grant execute on function public.answer_key_correction_history(uuid, uuid) to authenticated, service_role;
grant execute on function public.regrade_logic_submission(uuid) to service_role;

-- Server code runs as service_role. Re-state its privileges (same as
-- migration 5) so this file is safe to run on any project.
grant usage on schema public to service_role;
grant usage on schema private to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema private to service_role;
