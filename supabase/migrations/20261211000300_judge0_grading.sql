-- =============================================================================
-- Migration 8 (Phase 4): Judge0 code execution and automatic grading
--
-- Run this AFTER migration 7 (20261211000200_student_exam_session.sql).
-- It only adds functions and grants; it does not change or delete any data,
-- and it is safe to run more than once.
--
-- Who does what
--   * The browser never talks to Judge0 and never sees hidden test cases.
--   * public.examination_can_run(...)   : may this student run code now?
--   * public.submit_answer(...)         : the student's "Submit Answer". The
--     database checks the session (own, running, before the deadline, allowed
--     language), saves the code as the latest answer and creates a 'pending'
--     submission. The newest submission of a question is the final one.
--   * public.record_submission_grading(...) (service_role only): the server
--     stores the Judge0 results of every test case; the score is computed HERE
--     from the question's scoring mode and test case weights, so it cannot be
--     chosen by application code or by a student.
--   * public.examination_submission_summary(...): what a student may see about
--     their own submissions (status, public test case verdicts, and the score
--     only when the teacher releases scores).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. May the caller run code for this question now?
-- -----------------------------------------------------------------------------
create or replace function public.examination_can_run(
  p_session_id uuid, p_question_id uuid, p_language_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.can_write_answer(p_session_id, p_question_id, p_language_key);
$$;

-- -----------------------------------------------------------------------------
-- 2. Submit an answer
-- -----------------------------------------------------------------------------
-- Errors use a fixed prefix (SUBMIT_...) that the app maps to a message.
create or replace function public.submit_answer(
  p_session_id   uuid,
  p_question_id  uuid,
  p_language_key text,
  p_source_code  text)
returns table (submission_id uuid, submitted_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_max numeric(8, 2);
  v_sub public.submissions;
begin
  if v_uid is null or private.current_app_role() is distinct from 'student' then
    raise exception 'SUBMIT_FORBIDDEN' using errcode = '42501';
  end if;
  if p_source_code is null or char_length(p_source_code) > 100000 then
    raise exception 'SUBMIT_INVALID' using errcode = '22023';
  end if;

  -- One submit at a time per session (double clicks, two tabs).
  perform 1 from public.examination_sessions s where s.id = p_session_id for update;

  -- Own session, running, before the deadline, question of this examination,
  -- language allowed. Same answer for every failure.
  if not private.can_write_answer(p_session_id, p_question_id, p_language_key) then
    raise exception 'SUBMIT_CLOSED' using errcode = '42501';
  end if;

  -- A submission of this question that is still being graded blocks a new one
  -- for up to two minutes (after that it is considered stuck).
  if exists (
    select 1 from public.submissions sub
    where sub.session_id = p_session_id
      and sub.question_id = p_question_id
      and sub.status in ('pending', 'grading')
      and sub.submitted_at > now() - interval '2 minutes'
  ) then
    raise exception 'SUBMIT_IN_PROGRESS' using errcode = 'P0001';
  end if;

  select q.max_score into v_max from public.examination_questions q where q.id = p_question_id;

  -- The submitted code is also the latest saved answer.
  insert into public.student_answers (session_id, question_id, language_key, source_code)
  values (p_session_id, p_question_id, p_language_key, p_source_code)
  on conflict (session_id, question_id) do update
    set language_key = excluded.language_key,
        source_code  = excluded.source_code;

  -- The newest submission is the final one.
  update public.submissions sub
     set is_final = false
   where sub.session_id = p_session_id
     and sub.question_id = p_question_id
     and sub.is_final;

  insert into public.submissions
    (session_id, question_id, language_key, source_code, is_final, status, max_score)
  values
    (p_session_id, p_question_id, p_language_key, p_source_code, true, 'pending', v_max)
  returning * into v_sub;

  return query select v_sub.id, v_sub.submitted_at;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Store grading results (service role only)
-- -----------------------------------------------------------------------------
-- p_results: [{"test_case_id": uuid, "verdict": grading_verdict,
--              "stdout": text, "stderr": text, "compile_output": text,
--              "time_ms": int, "memory_kb": int,
--              "judge0_token": text, "judge0_status_id": int}, ...]
-- Exactly the current test cases of the question must be present. The score:
--   partial        : max_score × (weight of passed cases / total weight)
--   all_or_nothing : max_score if every case is accepted, else 0
-- A submission with p_error = true is marked 'error' (Judge0 unreachable...)
-- and keeps no score; it can be graded again.
create or replace function public.record_submission_grading(
  p_submission_id uuid,
  p_results       jsonb,
  p_error         boolean default false)
returns public.submissions
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sub     public.submissions;
  v_q       public.examination_questions;
  v_total   numeric := 0;
  v_passed  numeric := 0;
  v_npass   integer := 0;
  v_ncases  integer := 0;
  v_score   numeric;
  v_missing integer;
begin
  select * into v_sub from public.submissions where id = p_submission_id for update;
  if not found then
    raise exception 'GRADE_NOT_FOUND' using errcode = 'P0002';
  end if;

  delete from public.grading_results where submission_id = p_submission_id;

  if p_error then
    update public.submissions
       set status = 'error', auto_score = null, passed_count = 0, failed_count = 0,
           total_count = 0, graded_at = now()
     where id = p_submission_id
    returning * into v_sub;
    return v_sub;
  end if;

  if p_results is null or jsonb_typeof(p_results) <> 'array' then
    raise exception 'GRADE_INVALID' using errcode = '22023';
  end if;

  select * into v_q from public.examination_questions where id = v_sub.question_id;

  -- Every current test case exactly once.
  select count(*) into v_missing
  from public.test_cases tc
  where tc.question_id = v_q.id
    and (select count(*) from jsonb_array_elements(p_results) r
          where (r ->> 'test_case_id')::uuid = tc.id) <> 1;
  if v_missing > 0
     or jsonb_array_length(p_results) <>
        (select count(*) from public.test_cases tc where tc.question_id = v_q.id) then
    raise exception 'GRADE_TEST_CASES_MISMATCH' using errcode = '22023';
  end if;

  insert into public.grading_results
    (submission_id, test_case_id, test_case_was_hidden, verdict, points_awarded,
     stdout, stderr, compile_output, time_ms, memory_kb, judge0_token, judge0_status_id)
  select p_submission_id, tc.id, tc.is_hidden,
         (r ->> 'verdict')::public.grading_verdict,
         0,
         left(r ->> 'stdout', 65536),
         left(r ->> 'stderr', 65536),
         left(r ->> 'compile_output', 65536),
         greatest(0, (r ->> 'time_ms')::integer),
         greatest(0, (r ->> 'memory_kb')::integer),
         left(r ->> 'judge0_token', 100),
         (r ->> 'judge0_status_id')::integer
  from jsonb_array_elements(p_results) r
  join public.test_cases tc on tc.id = (r ->> 'test_case_id')::uuid;

  select coalesce(sum(tc.weight), 0),
         coalesce(sum(tc.weight) filter (where g.verdict = 'accepted'), 0),
         count(*) filter (where g.verdict = 'accepted'),
         count(*)
    into v_total, v_passed, v_npass, v_ncases
  from public.grading_results g
  join public.test_cases tc on tc.id = g.test_case_id
  where g.submission_id = p_submission_id;

  if v_ncases = 0 or v_total = 0 then
    v_score := 0;
  elsif v_q.scoring_mode = 'all_or_nothing' then
    v_score := case when v_npass = v_ncases then v_sub.max_score else 0 end;
  else
    v_score := round(v_sub.max_score * v_passed / v_total, 2);
  end if;
  v_score := least(v_score, v_sub.max_score);

  -- Points of each case (informational): its share of the score.
  if v_total > 0 and v_q.scoring_mode = 'partial' then
    update public.grading_results g
       set points_awarded = round(v_sub.max_score * tc.weight / v_total, 2)
      from public.test_cases tc
     where g.submission_id = p_submission_id
       and tc.id = g.test_case_id
       and g.verdict = 'accepted';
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
   where id = p_submission_id
  returning * into v_sub;
  return v_sub;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. What a student sees about their own submissions
-- -----------------------------------------------------------------------------
-- Scores and pass counts (which include hidden test cases) are returned only
-- when the teacher has released scores (show_scores_to_students) or to staff
-- who manage the examination. Hidden test cases are never listed.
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
begin
  if not (private.owns_session(p_session_id) or v_staff) then
    return;
  end if;

  select v_staff or x.show_scores_to_students into v_visible
  from public.examination_sessions s
  join public.examinations x on x.id = s.examination_id
  where s.id = p_session_id;

  return query
    select sub.question_id, sub.id, sub.language_key, sub.status,
           sub.submitted_at, sub.graded_at,
           v_visible,
           case when v_visible then sub.final_score end,
           sub.max_score,
           case when v_visible then sub.passed_count end,
           case when v_visible then sub.total_count end,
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
    where sub.session_id = p_session_id and sub.is_final;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Grants
-- -----------------------------------------------------------------------------
revoke all on function public.examination_can_run(uuid, uuid, text) from public, anon;
revoke all on function public.submit_answer(uuid, uuid, text, text) from public, anon;
revoke all on function public.record_submission_grading(uuid, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.examination_submission_summary(uuid) from public, anon;

grant execute on function public.examination_can_run(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.submit_answer(uuid, uuid, text, text) to authenticated, service_role;
grant execute on function public.record_submission_grading(uuid, jsonb, boolean) to service_role;
grant execute on function public.examination_submission_summary(uuid) to authenticated, service_role;

-- Server code runs as service_role. Re-state its privileges (same as
-- migration 5) so this file is safe to run on any project.
grant usage on schema public to service_role;
grant usage on schema private to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema private to service_role;
