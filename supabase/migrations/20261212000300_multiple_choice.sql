-- =============================================================================
-- Migration 11: multiple-choice question type (2/2)
--
-- Run this AFTER 20261212000200_multiple_choice_type.sql. It only replaces
-- the grading function (adding multiple choice); no data is changed and it is
-- safe to re-run.
--
-- Multiple choice (ปรนัย):
--   content    {"options": [{"id": "a", "text": "..."}, ...],
--               "multiple": bool, "shuffle": bool}       (students see this)
--   answer key {"correct": ["b"]}                        (teachers only)
--   answer     {"selected": ["b"]}
-- One answer      : full marks only for exactly the correct option.
-- Several answers : partial = (right picks − wrong picks) / right options,
--                   at least 0; all_or_nothing = exactly the right set.
-- "shuffle" only changes the order each student sees (answers are option ids).
-- =============================================================================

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
      -- One answer: exactly the correct option.
      v_fraction := case when v_total > 0 and v_correct = v_total and v_wrong = 0 then 1 else 0 end;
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

revoke all on function private.grade_logic_answer(public.question_type, jsonb, jsonb, jsonb,
  public.output_comparison, public.scoring_mode, numeric) from public, anon, authenticated;
grant execute on function private.grade_logic_answer(public.question_type, jsonb, jsonb, jsonb,
  public.output_comparison, public.scoring_mode, numeric) to service_role;
