-- =============================================================================
-- Migration: Safe Exam Browser (SEB) for examinations
--
-- Run this AFTER 20261213000500_session_time_extensions.sql. It adds one column, one
-- table, functions, triggers and grants; it does not change or delete any
-- data, and it is safe to run more than once.
--
-- Until now an examination with "Require Safe Exam Browser" could not be
-- started at all. From now on:
--
--   * The server (Next.js) checks every request of the student against the
--     examination's SEB Config Key (headers X-SafeExamBrowser-ConfigKeyHash /
--     X-SafeExamBrowser-RequestHash, or SEB's JavaScript API). When the check
--     passes it writes a short "SEB grant" for (examination, student) to
--     public.examination_seb_grants with the service role. Students can
--     neither read nor write that table.
--   * A trigger on examination_sessions refuses a student's new session of an
--     SEB examination without a current grant and marks it seb_verified;
--     start_examination_session no longer refuses every SEB examination.
--   * A trigger on student_answers and submissions refuses every write a
--     STUDENT makes to an SEB examination without a current grant, so answers
--     cannot be saved or submitted from a normal browser, even by calling the
--     database API directly. Teachers and the service role (grading,
--     regrading) are not affected.
--   * examination_seb_settings.quit_password: the password that closes SEB
--     during the examination (only teachers can read it; SEB receives only its
--     SHA-256 hash inside the .seb file).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Quit password
-- -----------------------------------------------------------------------------
alter table public.examination_seb_settings
  add column if not exists quit_password text
    check (quit_password is null or char_length(quit_password) between 4 and 100);

-- -----------------------------------------------------------------------------
-- 2. SEB grants (written by the server after it verified SEB)
-- -----------------------------------------------------------------------------
create table if not exists public.examination_seb_grants (
  examination_id   uuid not null references public.examinations (id) on delete cascade,
  student_id       uuid not null references public.profiles (id) on delete cascade,
  verified_until   timestamptz not null,
  last_verified_at timestamptz not null default now(),
  primary key (examination_id, student_id)
);
alter table public.examination_seb_grants enable row level security;
-- No policies: only the service role (which bypasses RLS) can use it.
revoke all on public.examination_seb_grants from public, anon, authenticated;
grant select, insert, update, delete on public.examination_seb_grants to service_role;

-- True when the examination does not require SEB, or the student holds a grant
-- that has not expired.
create or replace function private.seb_grant_ok(p_examination_id uuid, p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not coalesce((select x.require_seb from public.examinations x where x.id = p_examination_id), false)
      or exists (
        select 1 from public.examination_seb_grants g
        where g.examination_id = p_examination_id
          and g.student_id = p_student_id
          and g.verified_until > now()
      );
$$;

-- -----------------------------------------------------------------------------
-- 3. Writes by students need a grant
-- -----------------------------------------------------------------------------
create or replace function private.enforce_seb_grant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exam    uuid;
  v_student uuid;
begin
  -- Only requests made with a student's own token are checked. Grading and
  -- regrading (service role) and teachers are never blocked.
  if private.current_app_role() is distinct from 'student' then
    return new;
  end if;

  select s.examination_id, s.student_id into v_exam, v_student
  from public.examination_sessions s
  where s.id = new.session_id;

  if v_exam is not null and not private.seb_grant_ok(v_exam, v_student) then
    raise exception 'SEB_REQUIRED' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_seb_grant on public.student_answers;
create trigger enforce_seb_grant
  before insert or update on public.student_answers
  for each row execute function private.enforce_seb_grant();

drop trigger if exists enforce_seb_grant on public.submissions;
create trigger enforce_seb_grant
  before insert on public.submissions
  for each row execute function private.enforce_seb_grant();

-- A student's new session of an SEB examination needs a grant too. Kept in a
-- trigger (not in start_examination_session) so that other migrations that
-- redefine start_examination_session cannot drop the check by accident.
create or replace function private.enforce_seb_on_session_start()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((select x.require_seb from public.examinations x where x.id = new.examination_id), false) then
    if private.current_app_role() = 'student'
       and not private.seb_grant_ok(new.examination_id, new.student_id) then
      raise exception 'SESSION_SEB_REQUIRED' using errcode = 'P0001';
    end if;
    new.seb_verified := true;
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_seb_on_session_start on public.examination_sessions;
create trigger enforce_seb_on_session_start
  before insert on public.examination_sessions
  for each row execute function private.enforce_seb_on_session_start();

-- -----------------------------------------------------------------------------
-- 4. Start or resume: same as 20261213000500_session_time_extensions.sql
--    WITHOUT the line that refused every
--    SEB examination. The SEB check is now the trigger above.
--    NOTE for later migrations that redefine this function: do not put back
--    "if v_exam.require_seb then raise exception 'SESSION_SEB_REQUIRED'".
-- -----------------------------------------------------------------------------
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
    -- Safe Exam Browser: checked by the enforce_seb_on_session_start trigger.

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
     and now() < private.session_closes_at(v_session.deadline_at, v_exam.end_at, v_session.extra_seconds) then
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
-- 5. Grants
-- -----------------------------------------------------------------------------
revoke all on function private.seb_grant_ok(uuid, uuid) from public, anon;
revoke all on function private.enforce_seb_grant() from public, anon, authenticated;
revoke all on function private.enforce_seb_on_session_start() from public, anon, authenticated;
grant execute on function private.seb_grant_ok(uuid, uuid) to authenticated, service_role;
revoke all on function public.start_examination_session(uuid) from public, anon;
grant execute on function public.start_examination_session(uuid) to authenticated, service_role;
