-- =============================================================================
-- Migration 7 (Phase 3): students start and resume an examination
--
-- Run this AFTER migration 6 (20261211000100_course_exam_management.sql).
-- It only adds functions and grants; it does not change or delete any data,
-- and it is safe to run more than once.
--
--   1. public.start_examination_session(examination_id): the only way a
--      session is created. The database checks enrolment, publication and the
--      time window with its own clock, sets the deadline (existing trigger),
--      and records session_start / session_resume in exam_activity_logs.
--      Calling it again returns the existing session (resume after a
--      disconnection); a student never gets a second session.
--   2. public.examination_server_time(): the database clock, so the browser
--      can correct its countdown for a wrong local clock.
--   3. Grants, including service_role.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Start or resume
-- -----------------------------------------------------------------------------
-- Errors are raised with a fixed message prefix (SESSION_...) that the app
-- maps to a translated message.
create or replace function public.start_examination_session(p_examination_id uuid)
returns table (
  session_id   uuid,
  status       public.session_status,
  started_at   timestamptz,
  deadline_at  timestamptz,
  resumed      boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid     uuid := auth.uid();
  v_exam    public.examinations;
  v_session public.examination_sessions;
  v_resumed boolean := false;
begin
  if v_uid is null or private.current_app_role() is distinct from 'student' then
    raise exception 'SESSION_NOT_STUDENT' using errcode = '42501';
  end if;

  select * into v_exam from public.examinations x where x.id = p_examination_id;
  -- Same answer for "does not exist" and "not yours", so ids cannot be probed.
  if not found or not private.student_can_view_exam(p_examination_id) then
    raise exception 'SESSION_EXAM_NOT_FOUND' using errcode = '42501';
  end if;

  select * into v_session
  from public.examination_sessions s
  where s.examination_id = p_examination_id and s.student_id = v_uid;

  if found then
    v_resumed := true;
  else
    if v_exam.status <> 'published' then
      raise exception 'SESSION_EXAM_CLOSED' using errcode = 'P0001';
    end if;
    if now() < v_exam.start_at then
      raise exception 'SESSION_NOT_STARTED' using errcode = 'P0001';
    end if;
    if now() >= v_exam.end_at then
      raise exception 'SESSION_EXAM_ENDED' using errcode = 'P0001';
    end if;
    -- Safe Exam Browser is verified on the server in Phase 6. Until then an
    -- examination that requires SEB cannot be started at all, rather than
    -- being started without the check.
    if v_exam.require_seb then
      raise exception 'SESSION_SEB_REQUIRED' using errcode = 'P0001';
    end if;

    -- started_at and deadline_at come from the init_exam_session trigger
    -- (database clock, examination duration and end time).
    insert into public.examination_sessions (examination_id, student_id, deadline_at)
    values (p_examination_id, v_uid, now())
    on conflict (examination_id, student_id) do nothing
    returning * into v_session;

    if not found then
      -- Another request (double click, second tab) created it first.
      select * into v_session
      from public.examination_sessions s
      where s.examination_id = p_examination_id and s.student_id = v_uid;
      v_resumed := true;
    end if;
  end if;

  -- Only a running session gets a log entry; reopening a finished session
  -- just shows its state.
  if v_session.status = 'in_progress'
     and now() < least(v_session.deadline_at, v_exam.end_at) then
    insert into public.exam_activity_logs
      (examination_id, session_id, student_id, event_type, severity, details)
    values
      (p_examination_id, v_session.id, v_uid,
       case when v_resumed then 'session_resume' else 'session_start' end
         ::public.activity_event_type,
       'info', '{}'::jsonb);

    update public.examination_sessions s
       set last_heartbeat_at = now()
     where s.id = v_session.id;
  end if;

  return query
    select v_session.id, v_session.status, v_session.started_at,
           v_session.deadline_at, v_resumed;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Database clock
-- -----------------------------------------------------------------------------
create or replace function public.examination_server_time()
returns timestamptz
language sql
stable
security invoker
set search_path = ''
as $$
  select now();
$$;

-- -----------------------------------------------------------------------------
-- 3. Grants
-- -----------------------------------------------------------------------------
revoke all on function public.start_examination_session(uuid) from public, anon;
revoke all on function public.examination_server_time() from public, anon;
grant execute on function public.start_examination_session(uuid) to authenticated, service_role;
grant execute on function public.examination_server_time() to authenticated, service_role;

-- Server code runs as service_role. Re-state its privileges (same as
-- migration 5) so this file is safe to run on any project.
grant usage on schema public to service_role;
grant usage on schema private to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
