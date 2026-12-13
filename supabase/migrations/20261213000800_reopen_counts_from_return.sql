-- =============================================================================
-- Reopened sessions: the extra minutes start when the student comes back
--
-- Run this AFTER 20261213000600_safe_exam_browser.sql. It adds columns and
-- changes two functions; it does not change or delete existing data, and it
-- is safe to run more than once.
--
-- Before: reopening a session whose time was up (or that was handed in)
-- started the clock at the moment the teacher pressed the button, so a
-- student who came back 3 minutes later got 3 minutes less.
-- Now: the session waits (closed) for the student for up to 30 minutes. The
-- minutes start when the student opens the examination again
-- (public.claim_reopened_time, called by the app when the student presses
-- "continue", loads the examination page, or an open page checks the time).
-- Extra time for a session that is still running is unchanged: it is added
-- to the time left at once.
-- =============================================================================

alter table public.examination_sessions
  add column if not exists pending_extra_minutes integer not null default 0,
  add column if not exists pending_resume_by timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'examination_sessions_pending_extra_minutes_check'
      and conrelid = 'public.examination_sessions'::regclass
  ) then
    alter table public.examination_sessions
      add constraint examination_sessions_pending_extra_minutes_check
      check (pending_extra_minutes between 0 and 600);
  end if;
end;
$$;

alter table public.session_time_extensions
  add column if not exists waits_for_student boolean not null default false,
  add column if not exists resume_by timestamptz;
alter table public.session_time_extensions
  alter column new_closes_at drop not null;

-- Timing columns change only through the functions below or the service role.
create or replace function private.protect_exam_session_timing()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Identity and timing never change after creation.
  new.examination_id := old.examination_id;
  new.student_id := old.student_id;
  new.started_at := old.started_at;
  if current_user not in ('service_role', 'postgres', 'supabase_admin') then
    new.deadline_at := old.deadline_at;
    new.extra_seconds := old.extra_seconds;
    new.pending_extra_minutes := old.pending_extra_minutes;
    new.pending_resume_by := old.pending_resume_by;
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Teacher grants time (new result column: waits_until)
-- -----------------------------------------------------------------------------
drop function if exists public.extend_examination_session(uuid, integer, text);

create function public.extend_examination_session(
  p_session_id uuid,
  p_minutes    integer,
  p_reason     text default null
)
returns table (
  status        public.session_status,
  closes_at     timestamptz,
  extra_seconds integer,
  reopened      boolean,
  waits_until   timestamptz,
  pending_minutes integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  c_wait      constant interval := interval '30 minutes';
  v_uid       uuid := auth.uid();
  v_session   public.examination_sessions;
  v_exam      public.examinations;
  v_reason    text := nullif(btrim(coalesce(p_reason, '')), '');
  v_old_close timestamptz;
  v_new_close timestamptz;
  v_extra     integer;
  v_pending   integer;
  v_waiting   boolean;
  v_reopened  boolean;
  v_prev      public.session_status;
begin
  if v_uid is null or not private.is_staff() then
    raise exception 'EXTEND_FORBIDDEN' using errcode = '42501';
  end if;
  if p_minutes is null or p_minutes < 1 or p_minutes > 600 then
    raise exception 'EXTEND_INVALID_MINUTES' using errcode = '22023';
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    raise exception 'EXTEND_INVALID_REASON' using errcode = '22023';
  end if;

  select * into v_session
  from public.examination_sessions s
  where s.id = p_session_id
  for update;
  if not found or not private.can_manage_exam(v_session.examination_id) then
    raise exception 'EXTEND_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_exam from public.examinations x where x.id = v_session.examination_id;
  if v_exam.status <> 'published' then
    raise exception 'EXTEND_EXAM_NOT_PUBLISHED' using errcode = 'P0001';
  end if;
  if v_session.status = 'terminated' then
    raise exception 'EXTEND_TERMINATED' using errcode = 'P0001';
  end if;

  v_prev := v_session.status;
  v_old_close := private.session_closes_at(v_session.deadline_at, v_exam.end_at, v_session.extra_seconds);
  -- Already reopened and still waiting for the student: add to those minutes.
  v_waiting := v_session.status = 'in_progress'
               and v_session.pending_extra_minutes > 0
               and v_session.pending_resume_by > now();
  v_reopened := v_waiting or v_session.status <> 'in_progress' or now() >= v_old_close;

  if v_reopened then
    -- Closed until the student comes back; the minutes start then.
    v_pending := least(600, case when v_waiting then v_session.pending_extra_minutes else 0 end + p_minutes);
    update public.examination_sessions s
       set status = 'in_progress',
           submitted_at = null,
           deadline_at = least(s.deadline_at, now()),
           pending_extra_minutes = v_pending,
           pending_resume_by = now() + c_wait
     where s.id = v_session.id
    returning * into v_session;
    v_new_close := null;
    v_extra := v_session.extra_seconds;
  else
    -- Still running: add to the time left at once.
    v_new_close := v_old_close + make_interval(mins => p_minutes);
    v_extra := greatest(
      v_session.extra_seconds,
      ceil(extract(epoch from (v_new_close - v_exam.end_at)))::integer);
    update public.examination_sessions s
       set deadline_at = v_new_close,
           extra_seconds = v_extra
     where s.id = v_session.id
    returning * into v_session;
    v_pending := 0;
  end if;

  insert into public.session_time_extensions
    (session_id, examination_id, student_id, granted_by, minutes, reason,
     previous_status, previous_closes_at, new_closes_at, reopened, waits_for_student, resume_by)
  values
    (v_session.id, v_session.examination_id, v_session.student_id, v_uid, p_minutes, v_reason,
     v_prev,
     v_old_close, v_new_close, v_reopened, v_reopened, v_session.pending_resume_by);

  insert into public.audit_logs (actor_id, action, table_name, record_id, new_data)
  values (
    v_uid, 'exam.session_time_extended', 'examination_sessions', v_session.id::text,
    jsonb_build_object(
      'examination_id', v_session.examination_id,
      'student_id', v_session.student_id,
      'minutes', p_minutes,
      'reason', v_reason,
      'reopened', v_reopened,
      'previous_closes_at', v_old_close,
      'closes_at', v_new_close,
      'pending_minutes', v_pending,
      'waits_until', case when v_reopened then v_session.pending_resume_by end,
      'extra_seconds', v_extra));

  return query select 'in_progress'::public.session_status, v_new_close, v_extra, v_reopened,
                      case when v_reopened then v_session.pending_resume_by end, v_pending;
end;
$$;

-- -----------------------------------------------------------------------------
-- Student comes back: the waiting minutes start now
-- -----------------------------------------------------------------------------
-- Returns true when minutes were started by this call. Only the student's own
-- session; anything else (not waiting, waited too long, not yours) does
-- nothing and returns false.
create or replace function public.claim_reopened_time(p_session_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.examination_sessions;
  v_exam    public.examinations;
  v_close   timestamptz;
begin
  if v_uid is null or private.current_app_role() is distinct from 'student' then
    return false;
  end if;

  select * into v_session
  from public.examination_sessions s
  where s.id = p_session_id and s.student_id = v_uid
  for update;
  if not found or v_session.pending_extra_minutes = 0 then
    return false;
  end if;

  select * into v_exam from public.examinations x where x.id = v_session.examination_id;
  if v_session.status <> 'in_progress' or v_exam.status <> 'published'
     or v_session.pending_resume_by is null or now() > v_session.pending_resume_by then
    -- Too late (or closed meanwhile): the offer lapses.
    update public.examination_sessions s
       set pending_extra_minutes = 0, pending_resume_by = null
     where s.id = v_session.id;
    return false;
  end if;

  v_close := now() + make_interval(mins => v_session.pending_extra_minutes);
  update public.examination_sessions s
     set deadline_at = v_close,
         extra_seconds = greatest(s.extra_seconds,
                                  ceil(extract(epoch from (v_close - v_exam.end_at)))::integer),
         pending_extra_minutes = 0,
         pending_resume_by = null,
         last_heartbeat_at = now()
   where s.id = v_session.id;

  update public.session_time_extensions e
     set new_closes_at = v_close
   where e.session_id = v_session.id and e.waits_for_student and e.new_closes_at is null;

  insert into public.exam_activity_logs
    (examination_id, session_id, student_id, event_type, severity, details)
  values
    (v_session.examination_id, v_session.id, v_uid, 'session_resume', 'info',
     jsonb_build_object('extra_minutes', v_session.pending_extra_minutes));

  return true;
end;
$$;

-- -----------------------------------------------------------------------------
-- Timing for the open page: also says whether the session waits for the student
-- -----------------------------------------------------------------------------
drop function if exists public.examination_session_timing(uuid);

create function public.examination_session_timing(p_session_id uuid)
returns table (
  status          public.session_status,
  closes_at       timestamptz,
  running         boolean,
  server_now      timestamptz,
  pending_minutes integer,
  resume_by       timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.status,
         private.session_closes_at(s.deadline_at, x.end_at, s.extra_seconds),
         s.status = 'in_progress' and x.status = 'published'
           and now() < private.session_closes_at(s.deadline_at, x.end_at, s.extra_seconds),
         now(),
         case when s.pending_resume_by > now() then s.pending_extra_minutes else 0 end,
         case when s.pending_resume_by > now() then s.pending_resume_by end
  from public.examination_sessions s
  join public.examinations x on x.id = s.examination_id
  where s.id = p_session_id
    and (private.owns_session(p_session_id) or private.can_manage_session(p_session_id));
$$;

-- -----------------------------------------------------------------------------
-- Grants
-- -----------------------------------------------------------------------------
revoke all on function public.extend_examination_session(uuid, integer, text) from public, anon;
grant execute on function public.extend_examination_session(uuid, integer, text) to authenticated, service_role;
revoke all on function public.claim_reopened_time(uuid) from public, anon;
grant execute on function public.claim_reopened_time(uuid) to authenticated, service_role;
revoke all on function public.examination_session_timing(uuid) from public, anon;
grant execute on function public.examination_session_timing(uuid) to authenticated, service_role;
