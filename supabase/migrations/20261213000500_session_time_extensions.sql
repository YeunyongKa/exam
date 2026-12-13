-- =============================================================================
-- Extra time for one student (teacher grants minutes to a single session)
--
-- Run this AFTER 20261212000700_exam_proctoring.sql. It adds one column, one
-- table and functions; it does not change or delete existing data, and it is
-- safe to run more than once.
--
-- Why: a student whose internet or computer failed during the examination
-- needs more time than the others. Until now every check closed a session at
-- least(deadline_at, end_at), so nobody could work past the examination end.
--
--   1. examination_sessions.extra_seconds: how far this one session may run
--      past the examination end time. 0 for everybody else, so nothing
--      changes for sessions without extra time.
--   2. private.session_closes_at(): the single rule for when a session
--      closes: least(deadline_at, end_at + extra_seconds). Moving the
--      examination end earlier still closes extended sessions earlier too.
--   3. public.session_time_extensions: one row per grant (who, how many
--      minutes, why, before/after), readable by the examination's teachers.
--   4. public.extend_examination_session(session, minutes, reason): the only
--      way to grant time. Teachers of the examination (and administrators)
--      only. It also reopens a session whose time ran out, or that the
--      student handed in, for the given number of minutes from now. Each grant
--      is written to audit_logs as exam.session_time_extended.
--   5. public.examination_session_timing(session): status and closing time
--      on the database clock, so an open examination page notices extra time
--      without reloading.
--   6. Every check that used least(deadline_at, end_at) now uses the rule of
--      step 2: saving answers (code and auto-graded), Submit Answer / Run
--      Code, hand-in, behaviour log, resume, and score visibility.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Column
-- -----------------------------------------------------------------------------
alter table public.examination_sessions
  add column if not exists extra_seconds integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'examination_sessions_extra_seconds_check'
      and conrelid = 'public.examination_sessions'::regclass
  ) then
    alter table public.examination_sessions
      add constraint examination_sessions_extra_seconds_check
      check (extra_seconds between 0 and 7 * 24 * 3600);
  end if;
end;
$$;

-- deadline_at and extra_seconds change only through
-- extend_examination_session (security definer) or the service role.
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
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. When a session closes
-- -----------------------------------------------------------------------------
create or replace function private.session_closes_at(
  p_deadline_at timestamptz, p_end_at timestamptz, p_extra_seconds integer)
returns timestamptz
language sql
immutable
set search_path = ''
as $$
  select least(p_deadline_at, p_end_at + make_interval(secs => coalesce(p_extra_seconds, 0)));
$$;

-- -----------------------------------------------------------------------------
-- 3. History of grants
-- -----------------------------------------------------------------------------
create table if not exists public.session_time_extensions (
  id                 uuid primary key default gen_random_uuid(),
  session_id         uuid not null references public.examination_sessions (id) on delete cascade,
  examination_id     uuid not null references public.examinations (id) on delete cascade,
  student_id         uuid not null references public.profiles (id) on delete cascade,
  granted_by         uuid references public.profiles (id) on delete set null,
  minutes            integer not null check (minutes between 1 and 600),
  reason             text check (char_length(reason) <= 500),
  previous_status    public.session_status not null,
  previous_closes_at timestamptz not null,
  new_closes_at      timestamptz not null,
  reopened           boolean not null default false,
  created_at         timestamptz not null default now()
);
create index if not exists session_time_extensions_session_idx
  on public.session_time_extensions (session_id, created_at);
create index if not exists session_time_extensions_exam_idx
  on public.session_time_extensions (examination_id);

alter table public.session_time_extensions enable row level security;

drop policy if exists session_time_extensions_teacher_read on public.session_time_extensions;
create policy session_time_extensions_teacher_read on public.session_time_extensions
  for select to authenticated
  using ((select private.can_manage_exam(examination_id)));

-- Read only for signed-in users (RLS limits it to the examination's teachers);
-- rows are written by extend_examination_session alone.
revoke all on public.session_time_extensions from anon, authenticated;
grant select on public.session_time_extensions to authenticated;
grant select, insert, update, delete on public.session_time_extensions to service_role;

-- -----------------------------------------------------------------------------
-- 4. Grant extra time
-- -----------------------------------------------------------------------------
-- Errors use a fixed prefix (EXTEND_...) that the app maps to a message.
create or replace function public.extend_examination_session(
  p_session_id uuid,
  p_minutes    integer,
  p_reason     text default null
)
returns table (
  status        public.session_status,
  closes_at     timestamptz,
  extra_seconds integer,
  reopened      boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid       uuid := auth.uid();
  v_session   public.examination_sessions;
  v_exam      public.examinations;
  v_reason    text := nullif(btrim(coalesce(p_reason, '')), '');
  v_old_close timestamptz;
  v_new_close timestamptz;
  v_extra     integer;
  v_reopened  boolean;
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

  -- Locks the row: waits for a running Submit Answer or hand-in of this
  -- session, and two teachers granting at once are applied one after the other.
  select * into v_session
  from public.examination_sessions s
  where s.id = p_session_id
  for update;
  -- Same answer for "does not exist" and "not your examination".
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

  v_old_close := private.session_closes_at(v_session.deadline_at, v_exam.end_at, v_session.extra_seconds);
  v_reopened := v_session.status <> 'in_progress' or now() >= v_old_close;

  -- Still running: add to the time left. Over (time ran out or handed in):
  -- the minutes count from now.
  v_new_close := case when v_reopened then now() else v_old_close end
                 + make_interval(mins => p_minutes);
  v_extra := greatest(
    v_session.extra_seconds,
    ceil(extract(epoch from (v_new_close - v_exam.end_at)))::integer);

  update public.examination_sessions s
     set status = 'in_progress',
         submitted_at = null,
         deadline_at = v_new_close,
         extra_seconds = v_extra
   where s.id = v_session.id;

  insert into public.session_time_extensions
    (session_id, examination_id, student_id, granted_by, minutes, reason,
     previous_status, previous_closes_at, new_closes_at, reopened)
  values
    (v_session.id, v_session.examination_id, v_session.student_id, v_uid, p_minutes, v_reason,
     v_session.status, v_old_close, v_new_close, v_reopened);

  insert into public.audit_logs (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    v_uid, 'exam.session_time_extended', 'examination_sessions', v_session.id::text,
    jsonb_build_object(
      'status', v_session.status,
      'closes_at', v_old_close,
      'deadline_at', v_session.deadline_at,
      'extra_seconds', v_session.extra_seconds),
    jsonb_build_object(
      'examination_id', v_session.examination_id,
      'student_id', v_session.student_id,
      'minutes', p_minutes,
      'reason', v_reason,
      'reopened', v_reopened,
      'status', 'in_progress',
      'closes_at', v_new_close,
      'deadline_at', v_new_close,
      'extra_seconds', v_extra));

  return query select 'in_progress'::public.session_status, v_new_close, v_extra, v_reopened;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Current timing of a session (student's own, or a teacher's)
-- -----------------------------------------------------------------------------
create or replace function public.examination_session_timing(p_session_id uuid)
returns table (
  status     public.session_status,
  closes_at  timestamptz,
  running    boolean,
  server_now timestamptz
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
         now()
  from public.examination_sessions s
  join public.examinations x on x.id = s.examination_id
  where s.id = p_session_id
    and (private.owns_session(p_session_id) or private.can_manage_session(p_session_id));
$$;

-- -----------------------------------------------------------------------------
-- 6. Every closing-time check uses session_closes_at
--    (same functions as before; only the closing time changed)
-- -----------------------------------------------------------------------------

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
         and now() < private.session_closes_at(s.deadline_at, x.end_at, s.extra_seconds)
     );
$$;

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
         and now() < private.session_closes_at(s.deadline_at, x.end_at, s.extra_seconds)
     );
$$;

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
         s.status = 'in_progress' and x.status = 'published' and now() < private.session_closes_at(s.deadline_at, x.end_at, s.extra_seconds)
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
     or now() >= private.session_closes_at(v_session.deadline_at, v_exam.end_at, v_session.extra_seconds) then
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
       floor(extract(epoch from private.session_closes_at(v_session.deadline_at, v_exam.end_at, v_session.extra_seconds) - now()))::integer));

  return query select v_session.status, v_session.submitted_at;
end;
$$;

create or replace function public.log_exam_activity(p_session_id uuid, p_events jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_max_batch      constant integer := 50;
  -- A whole examination rarely produces more than a few hundred events; the
  -- cap only protects the table from a script in a loop.
  c_max_per_session constant integer := 3000;
  c_client_types   constant text[] := array[
    'tab_hidden', 'tab_visible', 'window_blur', 'window_focus',
    'fullscreen_enter', 'fullscreen_exit', 'copy', 'cut', 'paste',
    'context_menu', 'before_unload', 'offline', 'online'];
  c_detail_keys    constant text[] := array[
    'blocked', 'away_ms', 'with_tab_switch', 'chars', 'unsupported', 'in_editor'];

  v_uid      uuid := auth.uid();
  v_session  public.examination_sessions;
  v_exam     public.examinations;
  v_closes   timestamptz;
  v_existing integer;
  v_counts   jsonb;
  v_ev       jsonb;
  v_type     text;
  v_qid      uuid;
  v_at       timestamptz;
  v_details  jsonb;
  v_severity public.activity_severity;
  v_flag     boolean := false;
  v_inserted integer := 0;
  v_leaves   integer;
  v_fs_exits integer;
begin
  if v_uid is null or private.current_app_role() is distinct from 'student' then
    raise exception 'ACTIVITY_FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_session
  from public.examination_sessions s
  where s.id = p_session_id and s.student_id = v_uid;
  -- Same answer for "does not exist" and "not yours".
  if not found then
    raise exception 'ACTIVITY_NOT_FOUND' using errcode = '42501';
  end if;

  select * into v_exam from public.examinations x where x.id = v_session.examination_id;
  v_closes := private.session_closes_at(v_session.deadline_at, v_exam.end_at, v_session.extra_seconds);
  -- A short grace period lets the last batch (sent as time runs out) arrive.
  if v_session.status <> 'in_progress' or now() > v_closes + interval '2 minutes' then
    raise exception 'ACTIVITY_CLOSED' using errcode = 'P0001';
  end if;

  if p_events is null or jsonb_typeof(p_events) <> 'array' then
    raise exception 'ACTIVITY_INVALID' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) > c_max_batch then
    raise exception 'ACTIVITY_TOO_MANY' using errcode = '22023';
  end if;

  -- One batch at a time per session, so counters and the review flag are
  -- computed in order even when two requests arrive together.
  perform pg_advisory_xact_lock(hashtextextended('exam_activity:' || p_session_id::text, 0));

  select count(*) into v_existing from public.exam_activity_logs l where l.session_id = p_session_id;
  v_counts := private.session_activity_counts(p_session_id);
  v_leaves := (v_counts ->> 'leaves')::integer;
  v_fs_exits := (v_counts ->> 'fullscreen_exits')::integer;

  for v_ev in select value from jsonb_array_elements(p_events)
  loop
    exit when v_existing + v_inserted >= c_max_per_session;
    continue when jsonb_typeof(v_ev) <> 'object';

    v_type := v_ev ->> 'type';
    continue when v_type is null or not (v_type = any (c_client_types));

    -- Question: only one of this examination.
    v_qid := null;
    if (v_ev ->> 'question_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select q.id into v_qid
      from public.examination_questions q
      where q.id = (v_ev ->> 'question_id')::uuid and q.examination_id = v_session.examination_id;
    end if;

    -- Browser clock: kept only when plausible (from the session start until now).
    v_at := null;
    if (v_ev ->> 'at') ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:?\d{2})$' then
      begin
        v_at := (v_ev ->> 'at')::timestamptz;
      exception when others then
        v_at := null;
      end;
      if v_at < v_session.started_at - interval '10 minutes' or v_at > now() + interval '10 minutes' then
        v_at := null;
      end if;
    end if;

    -- Details: known keys with boolean or (bounded) number values only.
    v_details := '{}'::jsonb;
    if jsonb_typeof(v_ev -> 'details') = 'object' then
      select coalesce(jsonb_object_agg(
               d.key,
               case when jsonb_typeof(d.value) = 'number'
                    then to_jsonb(least(greatest(round((d.value #>> '{}')::numeric), 0), 604800000))
                    else d.value end), '{}'::jsonb)
        into v_details
      from jsonb_each(v_ev -> 'details') d
      where d.key = any (c_detail_keys)
        and jsonb_typeof(d.value) in ('boolean', 'number');
    end if;

    -- Severity is decided here, from the examination's rules.
    v_severity := 'info';
    if v_type in ('tab_hidden', 'window_blur') then
      if not v_exam.allow_leave_page then
        v_leaves := v_leaves + 1;
        v_severity := case when v_leaves > v_exam.max_tab_switch_warnings
                           then 'review_required' else 'warning' end;
      else
        v_leaves := v_leaves + 1;
      end if;
    elsif v_type = 'fullscreen_exit' then
      if coalesce(v_details ->> 'with_tab_switch', 'false') <> 'true' then
        v_fs_exits := v_fs_exits + 1;
        if v_exam.require_fullscreen then
          v_severity := case when v_fs_exits > v_exam.max_fullscreen_exits
                             then 'review_required' else 'warning' end;
        end if;
      end if;
    elsif v_type in ('copy', 'cut', 'paste') then
      if not v_exam.allow_copy_paste then v_severity := 'warning'; end if;
    elsif v_type = 'context_menu' then
      if not v_exam.allow_right_click then v_severity := 'warning'; end if;
    end if;
    if v_severity = 'review_required' then v_flag := true; end if;

    insert into public.exam_activity_logs
      (examination_id, session_id, student_id, question_id, event_type, severity, details, client_event_at)
    values
      (v_session.examination_id, v_session.id, v_uid, v_qid,
       v_type::public.activity_event_type, v_severity, v_details, v_at);
    v_inserted := v_inserted + 1;
  end loop;

  if v_flag and v_session.review_status = 'not_required' then
    update public.examination_sessions s
       set review_status = 'required'
     where s.id = v_session.id;
  end if;

  -- The heartbeat shows the teacher that the page is still open.
  update public.examination_sessions s
     set last_heartbeat_at = now()
   where s.id = v_session.id;

  return private.session_activity_counts(p_session_id)
    || jsonb_build_object(
         'accepted', v_inserted,
         'capped', v_existing + v_inserted >= c_max_per_session);
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Grants
-- -----------------------------------------------------------------------------
revoke all on function private.session_closes_at(timestamptz, timestamptz, integer) from public, anon;
grant execute on function private.session_closes_at(timestamptz, timestamptz, integer) to authenticated, service_role;

revoke all on function public.extend_examination_session(uuid, integer, text) from public, anon;
grant execute on function public.extend_examination_session(uuid, integer, text) to authenticated, service_role;

revoke all on function public.examination_session_timing(uuid) from public, anon;
grant execute on function public.examination_session_timing(uuid) to authenticated, service_role;

-- Re-stated so a re-run keeps the existing privileges.
revoke all on function public.start_examination_session(uuid) from public, anon;
grant execute on function public.start_examination_session(uuid) to authenticated, service_role;
revoke all on function public.finish_examination_session(uuid) from public, anon;
grant execute on function public.finish_examination_session(uuid) to authenticated, service_role;
revoke all on function public.examination_submission_summary(uuid) from public, anon;
grant execute on function public.examination_submission_summary(uuid) to authenticated, service_role;
