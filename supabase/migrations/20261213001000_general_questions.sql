-- =============================================================================
-- Exams for any subject (2/2): true/false, short answer, essay, images
--
-- Run this AFTER 20261213000900_general_question_types.sql (run that file on
-- its own first). It replaces three functions, adds three, and adds one
-- Storage bucket with its access rules. It does not change or delete
-- existing data, existing questions keep working unchanged, and it is safe to
-- run more than once.
--
-- New question types (all use the same save-and-grade path as multiple choice:
-- public.save_logic_answer, answer keys in public.question_answer_keys):
--
--   true_false   content {}                    key {"correct": true|false}
--                answer  {"value": true|false}
--   short_answer content {}                    key {"answers": ["...", ...],
--                answer  {"text": "..."}            "ignore_case": bool,
--                                                   "ignore_whitespace": bool,
--                                                   "tolerance": number|null}
--   essay        content {"max_length": n}     key {"guide": "..."} (teacher notes)
--                answer  {"text": "..."}
--
-- Essays get no automatic score (auto_score stays NULL) and are marked
-- review_status = 'required' until the teacher gives a score with
-- public.grade_submission_manually. final_score = coalesce(manual, auto), so
-- the teacher's score flows into results and the reg export as before.
-- Short-answer keys can be corrected after students start, like the other
-- auto-graded types (public.correct_answer_key).
--
-- Images in questions: Storage bucket "question-images" (private). Files are
-- named "<examination id>/<random uuid>.<png|jpg|jpeg|gif|webp>" and the
-- question text links them as /api/exam-image/<name>. Teachers of the
-- examination upload them; a file can be read by teachers who manage a
-- question that uses it, and by students who have started an examination
-- with a question that uses it (so nothing leaks before the exam starts).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Helpers
-- -----------------------------------------------------------------------------

-- "3.14", "-2", "1,000", "6.02e23" as a number; NULL when it is not one.
create or replace function private.parse_number(p text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := regexp_replace(coalesce(p, ''), '[\s,]', '', 'g');
begin
  if char_length(v) = 0 or char_length(v) > 40
     or v !~ '^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]{1,2})?$' then
    return null;
  end if;
  return v::numeric;
exception when others then
  return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Grading: true/false, short answer, essay (other types unchanged)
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
  -- short_answer
  v_text     text;
  v_num      numeric;
  v_tol      numeric;
  i          integer;
begin
  -- Essay: the teacher gives the score (manual_score). No automatic score, so
  -- the final score stays empty until the teacher has graded the answer.
  if p_type = 'essay' then
    return jsonb_build_object('score', null, 'correct', 0, 'total', 0,
                              'feedback', jsonb_build_object('manual', true));
  end if;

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

  elsif p_type = 'true_false' then
    -- key {"correct": true|false}, answer {"value": true|false}
    v_total := 1;
    v_ok := coalesce(jsonb_typeof(p_key -> 'correct') = 'boolean'
                     and jsonb_typeof(p_answer -> 'value') = 'boolean'
                     and (p_answer -> 'value') = (p_key -> 'correct'), false);
    v_items := jsonb_build_array(v_ok);
    if v_ok then
      v_correct := 1;
      v_fraction := 1;
    end if;

  elsif p_type = 'short_answer' then
    -- key {"answers": [...], "ignore_case": bool, "ignore_whitespace": bool,
    --      "tolerance": number|null}, answer {"text": "..."}
    -- Right when the answer equals any accepted answer (after the same
    -- normalisation as fill-in blanks), or, with a tolerance, when both are
    -- numbers that differ by at most the tolerance.
    v_ws := coalesce((p_key ->> 'ignore_whitespace')::boolean, false);
    v_case := coalesce((p_key ->> 'ignore_case')::boolean, true);
    v_text := left(coalesce(p_answer ->> 'text', ''), 1000);
    v_tol := case when jsonb_typeof(p_key -> 'tolerance') = 'number'
                  then abs((p_key ->> 'tolerance')::numeric) end;
    v_num := private.parse_number(v_text);
    v_total := 1;
    v_ok := btrim(v_text) <> '' and exists (
      select 1 from jsonb_array_elements_text(
        case when jsonb_typeof(p_key -> 'answers') = 'array' then p_key -> 'answers' else '[]'::jsonb end) a
      where private.logic_norm_blank(a, v_ws, v_case) = private.logic_norm_blank(v_text, v_ws, v_case)
         or (v_tol is not null and v_num is not null and private.parse_number(a) is not null
             and abs(private.parse_number(a) - v_num) <= v_tol));
    v_items := jsonb_build_array(v_ok);
    if v_ok then
      v_correct := 1;
      v_fraction := 1;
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
-- 3. Answer-key corrections: rules for the new keys
-- -----------------------------------------------------------------------------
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

  elsif p_type = 'true_false' then
    if jsonb_typeof(p_key -> 'correct') is distinct from 'boolean' then
      return 'correct';
    end if;

  elsif p_type = 'short_answer' then
    if jsonb_typeof(p_key -> 'answers') is distinct from 'array'
       or jsonb_array_length(p_key -> 'answers') = 0
       or jsonb_array_length(p_key -> 'answers') > 20
       or exists (select 1 from jsonb_array_elements(p_key -> 'answers') a
                  where jsonb_typeof(a) <> 'string' or btrim(a #>> '{}') = ''
                     or position(E'\n' in a #>> '{}') > 0 or char_length(a #>> '{}') > 500) then
      return 'answers';
    end if;
    if jsonb_typeof(p_key -> 'tolerance') is not null
       and jsonb_typeof(p_key -> 'tolerance') <> 'null'
       and (jsonb_typeof(p_key -> 'tolerance') <> 'number' or (p_key ->> 'tolerance')::numeric < 0) then
      return 'tolerance';
    end if;

  else
    -- Essays have no answer key to correct (the teacher grades them).
    return 'type';
  end if;

  return null;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Saving an answer: essays wait for the teacher
-- -----------------------------------------------------------------------------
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
  if v_q.question_type = 'essay' and char_length(coalesce(p_answer ->> 'text', '')) > 20000 then
    raise exception 'SAVE_INVALID' using errcode = '22023';
  end if;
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
       auto_score, passed_count, failed_count, total_count, graded_at, logic_feedback, review_status)
    values
      (p_session_id, p_question_id, null, '', p_answer, true, 'graded', v_q.max_score,
       (v_grade ->> 'score')::numeric, (v_grade ->> 'correct')::integer,
       (v_grade ->> 'total')::integer - (v_grade ->> 'correct')::integer,
       (v_grade ->> 'total')::integer, now(), v_grade -> 'feedback',
       case when v_q.question_type = 'essay' then 'required' else 'not_required' end::public.review_status);
  else
    update public.submissions sub
       set answer = p_answer, language_key = null, source_code = '', status = 'graded',
           max_score = v_q.max_score,
           auto_score = (v_grade ->> 'score')::numeric,
           passed_count = (v_grade ->> 'correct')::integer,
           failed_count = (v_grade ->> 'total')::integer - (v_grade ->> 'correct')::integer,
           total_count = (v_grade ->> 'total')::integer,
           submitted_at = now(), graded_at = now(),
           logic_feedback = v_grade -> 'feedback',
           -- An essay waits for the teacher; a graded essay whose text
           -- changed is marked for another look (the teacher's score stays).
           review_status = case
             when v_q.question_type = 'essay'
                  and (sub.manual_score is null or sub.answer is distinct from p_answer)
               then 'required'::public.review_status
             else sub.review_status end
     where sub.id = v_sub_id;
  end if;

  return query select v_ans.revision, v_ans.saved_at;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Teachers: give (or clear) the score of one answer by hand
-- -----------------------------------------------------------------------------
-- Works for every question type; for essays it is the only score. NULL
-- clears the teacher's score (the automatic score counts again; an essay
-- waits for grading again). Errors use a fixed prefix (GRADE_...).
create or replace function public.grade_submission_manually(
  p_submission_id uuid,
  p_score         numeric,
  p_note          text default null)
returns public.submissions
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sub  public.submissions;
  v_type public.question_type;
begin
  if auth.uid() is null then
    raise exception 'GRADE_FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_sub from public.submissions where id = p_submission_id for update;
  if not found or not private.can_manage_session(v_sub.session_id) then
    raise exception 'GRADE_FORBIDDEN' using errcode = '42501';
  end if;
  if p_score is not null and (p_score < 0 or p_score > v_sub.max_score or round(p_score, 2) <> p_score) then
    raise exception 'GRADE_SCORE_RANGE' using errcode = '22023';
  end if;
  select q.question_type into v_type from public.examination_questions q where q.id = v_sub.question_id;

  update public.submissions
     set manual_score  = p_score,
         review_note   = nullif(left(btrim(coalesce(p_note, '')), 5000), ''),
         review_status = case
                           when p_score is not null then 'reviewed'
                           when v_type = 'essay' then 'required'
                           else 'not_required'
                         end::public.review_status
   -- reviewed_by / reviewed_at are stamped by private.stamp_submission_review.
   where id = p_submission_id
  returning * into v_sub;
  return v_sub;
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Images in questions (Supabase Storage)
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('question-images', 'question-images', false, 5242880,
        array['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Examination of an image file name, NULL if the name is not one we make.
create or replace function private.question_image_exam(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|gif|webp)$'
      then split_part(p_name, '/', 1)::uuid
  end;
$$;

create or replace function private.can_read_question_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.question_image_exam(p_name) is not null
     and (
       -- Teachers of the examination it was uploaded for.
       private.can_manage_exam(private.question_image_exam(p_name))
       -- Students who started an examination with a question that uses it.
       or exists (
         select 1
         from public.examination_sessions s
         join public.examination_questions q on q.examination_id = s.examination_id
         where s.student_id = (select auth.uid())
           and (strpos(q.description, p_name) > 0 or strpos(q.content::text, p_name) > 0))
       -- Teachers of another examination that uses it (a duplicated exam).
       or exists (
         select 1
         from public.examination_questions q
         where (strpos(q.description, p_name) > 0 or strpos(q.content::text, p_name) > 0)
           and private.can_manage_exam(q.examination_id))
     );
$$;

drop policy if exists question_images_read on storage.objects;
create policy question_images_read on storage.objects
  for select to authenticated
  using (bucket_id = 'question-images' and private.can_read_question_image(name));

drop policy if exists question_images_upload on storage.objects;
create policy question_images_upload on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'question-images'
    and private.question_image_exam(name) is not null
    and private.can_manage_exam(private.question_image_exam(name))
  );

-- -----------------------------------------------------------------------------
-- 7. Publishing: programming languages are needed only when the examination
--    has a programming question (other subjects choose no language).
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

  if v_exam.end_at <= now() then
    v_problems := v_problems || 'end_in_past'::text;
  end if;

  return v_problems;
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. Grants
-- -----------------------------------------------------------------------------
revoke all on function private.parse_number(text) from public, anon;
revoke all on function private.grade_logic_answer(public.question_type, jsonb, jsonb, jsonb,
  public.output_comparison, public.scoring_mode, numeric) from public, anon, authenticated;
revoke all on function private.answer_key_problem(public.question_type, jsonb, jsonb) from public, anon, authenticated;
revoke all on function private.question_image_exam(text) from public, anon;
revoke all on function private.can_read_question_image(text) from public, anon;
revoke all on function public.save_logic_answer(uuid, uuid, jsonb) from public, anon;
revoke all on function public.grade_submission_manually(uuid, numeric, text) from public, anon;

grant execute on function private.parse_number(text) to authenticated, service_role;
-- Storage policies run as the signed-in user.
grant execute on function private.question_image_exam(text) to authenticated, service_role;
grant execute on function private.can_read_question_image(text) to authenticated, service_role;
grant execute on function public.save_logic_answer(uuid, uuid, jsonb) to authenticated, service_role;
grant execute on function public.grade_submission_manually(uuid, numeric, text) to authenticated, service_role;

-- Server code runs as service_role. Re-state its privileges (same as
-- migration 5) so this file is safe to run on any project.
grant usage on schema public to service_role;
grant usage on schema private to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema private to service_role;
