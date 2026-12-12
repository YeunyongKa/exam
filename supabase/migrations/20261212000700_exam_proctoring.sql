-- =============================================================================
-- Migration 15: exam proctoring (behaviour log, tab switches, fullscreen)
--
-- Run this AFTER migration 14 (20261212000600_answer_key_corrections.sql). It
-- only adds functions, grants and one index; it does not change or delete any
-- data, and it is safe to run more than once.
--
-- The table public.exam_activity_logs and the examination rules
-- (require_fullscreen, max_tab_switch_warnings, max_fullscreen_exits,
-- allow_copy_paste, allow_right_click, allow_leave_page, show_warnings) exist
-- since migration 1. This migration makes them work:
--
--   1. private.session_activity_counts(session_id): the counters that the
--      student's warning banner and the teacher's monitor both show.
--   2. public.log_exam_activity(session_id, events): the ONLY way a browser
--      writes to exam_activity_logs. Students still have no INSERT, UPDATE or
--      DELETE privilege on the table, so they cannot remove or edit an entry,
--      and they can only add entries to their own running session. The
--      database sets occurred_at (its own clock), the severity and the review
--      flag; the browser's own time is kept in client_event_at for reference.
--   3. public.get_session_activity_counts(session_id): counters for the
--      student of the session (to restore the banner after a reload) or a
--      teacher of the examination.
--   4. public.examination_activity_summary(examination_id): one row per
--      session for the teacher's monitor page.
--
-- Events never change a score and never end a session automatically. When a
-- counter goes over the examination's limit, the event is stored with severity
-- 'review_required' and the session's review_status becomes 'required' (once;
-- a teacher can set it back to 'reviewed').
-- =============================================================================

-- Timeline of one session, oldest first.
create index if not exists exam_activity_logs_session_time_idx
  on public.exam_activity_logs (session_id, occurred_at, id);

-- -----------------------------------------------------------------------------
-- 1. Counters
-- -----------------------------------------------------------------------------
-- leaves            : tab_hidden + window_blur (the browser sends window_blur
--                     only when the page stayed visible, e.g. another app took
--                     focus, so one tab switch is counted once)
-- fullscreen_exits  : fullscreen_exit, except those caused by a tab switch
--                     (details.with_tab_switch), which are already a leave
-- clipboard         : copy + cut + paste attempts (blocked or not)
-- context_menu      : right-click attempts
create or replace function private.session_activity_counts(p_session_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'leaves', count(*) filter (where l.event_type in ('tab_hidden', 'window_blur')),
    'fullscreen_exits', count(*) filter (
      where l.event_type = 'fullscreen_exit'
        and coalesce(l.details ->> 'with_tab_switch', 'false') <> 'true'),
    'clipboard', count(*) filter (where l.event_type in ('copy', 'cut', 'paste')),
    'context_menu', count(*) filter (where l.event_type = 'context_menu'),
    'away_ms', coalesce(sum(
      case when l.event_type in ('tab_visible', 'window_focus')
                and jsonb_typeof(l.details -> 'away_ms') = 'number'
           then (l.details ->> 'away_ms')::numeric end), 0)::bigint,
    'total', count(*),
    'last_event_at', max(l.occurred_at)
  )
  from public.exam_activity_logs l
  where l.session_id = p_session_id;
$$;

revoke all on function private.session_activity_counts(uuid) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Write events (student's browser)
-- -----------------------------------------------------------------------------
-- p_events: JSON array (at most 50) of
--   { "type": "tab_hidden", "at": "2026-12-12T10:00:00.000Z",
--     "question_id": "<uuid>", "details": { "blocked": true, ... } }
-- Unknown types, foreign question ids, unknown detail keys and implausible
-- client times are dropped, not rejected, so one bad entry does not lose the
-- rest of the batch. Server-side events (session_start, session_resume,
-- session_submit, seb_check_failed) cannot be written here.
--
-- Errors use a fixed prefix (ACTIVITY_...) that the app maps to a message.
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
  v_closes := least(v_session.deadline_at, v_exam.end_at);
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

revoke all on function public.log_exam_activity(uuid, jsonb) from public, anon;
grant execute on function public.log_exam_activity(uuid, jsonb) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Counters of one session (student of the session, or its teachers)
-- -----------------------------------------------------------------------------
create or replace function public.get_session_activity_counts(p_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.owns_session(p_session_id) or private.can_manage_session(p_session_id)) then
    raise exception 'ACTIVITY_NOT_FOUND' using errcode = '42501';
  end if;
  return private.session_activity_counts(p_session_id);
end;
$$;

revoke all on function public.get_session_activity_counts(uuid) from public, anon;
grant execute on function public.get_session_activity_counts(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Monitor: one row per session of an examination (teachers only)
-- -----------------------------------------------------------------------------
create or replace function public.examination_activity_summary(p_examination_id uuid)
returns table (
  session_id        uuid,
  leaves            integer,
  fullscreen_exits  integer,
  clipboard         integer,
  context_menu      integer,
  away_ms           bigint,
  warnings          integer,
  review_events     integer,
  total             integer,
  last_event_at     timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.can_manage_exam(p_examination_id) then
    raise exception 'ACTIVITY_NOT_FOUND' using errcode = '42501';
  end if;

  return query
    select
      s.id,
      (count(l.id) filter (where l.event_type in ('tab_hidden', 'window_blur')))::integer,
      (count(l.id) filter (
        where l.event_type = 'fullscreen_exit'
          and coalesce(l.details ->> 'with_tab_switch', 'false') <> 'true'))::integer,
      (count(l.id) filter (where l.event_type in ('copy', 'cut', 'paste')))::integer,
      (count(l.id) filter (where l.event_type = 'context_menu'))::integer,
      coalesce(sum(
        case when l.event_type in ('tab_visible', 'window_focus')
                  and jsonb_typeof(l.details -> 'away_ms') = 'number'
             then (l.details ->> 'away_ms')::numeric end), 0)::bigint,
      (count(l.id) filter (where l.severity = 'warning'))::integer,
      (count(l.id) filter (where l.severity = 'review_required'))::integer,
      count(l.id)::integer,
      max(l.occurred_at)
    from public.examination_sessions s
    left join public.exam_activity_logs l on l.session_id = s.id
    where s.examination_id = p_examination_id
    group by s.id;
end;
$$;

revoke all on function public.examination_activity_summary(uuid) from public, anon;
grant execute on function public.examination_activity_summary(uuid) to authenticated, service_role;

-- Server code runs as service_role. Re-state its privileges so this file is
-- safe to run on any project.
grant usage on schema public to service_role;
grant usage on schema private to service_role;
