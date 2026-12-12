-- =============================================================================
-- Migration 13: a student may hand in (finish) the examination before time is up
--
-- Run this AFTER migration 12 (20261212000400_student_roster_import.sql). It
-- only adds one enum value and one function; it does not change or delete any
-- data, and it is safe to run more than once.
--
--   * activity_event_type 'session_submit': logged when a student finishes.
--   * public.finish_examination_session(session_id): the student's "Hand in
--     examination" button. Only for the student's own running session, before
--     the deadline. It sets status = 'submitted' and submitted_at = now()
--     (database clock). Every write rule already requires
--     status = 'in_progress' (private.can_write_answer,
--     private.can_write_logic_answer, submit_answer, save_logic_answer,
--     examination_can_run), so from that moment the database refuses any
--     further save, run or submit for the session, and it cannot be reopened.
--
-- Grading does not change: multiple-choice and code-logic answers are graded
-- when they are saved, and programming questions are graded from their last
-- "Submit Answer", exactly as when the time runs out.
-- =============================================================================

alter type public.activity_event_type add value if not exists 'session_submit';

-- Errors use a fixed prefix (FINISH_...) that the app maps to a message.
create or replace function public.finish_examination_session(p_session_id uuid)
returns table (status public.session_status, submitted_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid     uuid := auth.uid();
  v_session public.examination_sessions;
  v_exam    public.examinations;
begin
  if v_uid is null or private.current_app_role() is distinct from 'student' then
    raise exception 'FINISH_FORBIDDEN' using errcode = '42501';
  end if;

  -- Waits for a running Submit Answer of this session (it locks the same row),
  -- so a submission that started before the hand-in still counts.
  select * into v_session
  from public.examination_sessions s
  where s.id = p_session_id and s.student_id = v_uid
  for update;
  -- Same answer for "does not exist" and "not yours".
  if not found then
    raise exception 'FINISH_NOT_FOUND' using errcode = '42501';
  end if;

  -- Pressed twice (double click, second tab): the first one counts.
  if v_session.status = 'submitted' then
    return query select v_session.status, v_session.submitted_at;
    return;
  end if;

  select * into v_exam from public.examinations x where x.id = v_session.examination_id;
  if v_session.status <> 'in_progress'
     or v_exam.status <> 'published'
     or now() >= least(v_session.deadline_at, v_exam.end_at) then
    raise exception 'FINISH_CLOSED' using errcode = 'P0001';
  end if;

  update public.examination_sessions s
     set status = 'submitted',
         submitted_at = now()
   where s.id = v_session.id
  returning * into v_session;

  insert into public.exam_activity_logs
    (examination_id, session_id, student_id, event_type, severity, details)
  values
    (v_session.examination_id, v_session.id, v_uid,
     'session_submit'::public.activity_event_type, 'info',
     jsonb_build_object(
       'seconds_left',
       floor(extract(epoch from least(v_session.deadline_at, v_exam.end_at) - now()))::integer));

  return query select v_session.status, v_session.submitted_at;
end;
$$;

revoke all on function public.finish_examination_session(uuid) from public, anon;
grant execute on function public.finish_examination_session(uuid) to authenticated, service_role;
