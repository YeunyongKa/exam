-- =============================================================================
-- Permanently delete an archived examination
--
-- Run this AFTER 20261225000100_bank_folders.sql. Safe to re-run. It only adds
-- one function; running this file does not delete or change any data.
--
-- Until now an examination that students had started could only be archived.
-- delete_archived_examination removes it for good, together with every
-- session, answer, submission, score and activity log (foreign keys cascade).
--
-- The rules are checked here, not only on the page:
--   * the caller teaches the course (or is an administrator),
--   * the examination is archived, so it is never one in use,
--   * the caller typed the examination's title (EXAM_TITLE_MISMATCH).
--
-- SECURITY DEFINER because the examinations_delete policy still allows only
-- drafts, and the content lock blocks teachers from removing questions once
-- students have started. The audit triggers still record who deleted what.
-- =============================================================================
create or replace function public.delete_archived_examination(
  p_examination_id uuid,
  p_confirm_title text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exam public.examinations;
begin
  if not private.can_manage_exam(p_examination_id) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  -- Locked, so it cannot be restored while it is being deleted.
  select * into v_exam from public.examinations where id = p_examination_id for update;
  if not found then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if v_exam.status <> 'archived' then
    raise exception 'EXAM_NOT_ARCHIVED' using errcode = 'check_violation';
  end if;

  -- Browsers show repeated spaces as one, so spacing is not compared.
  if btrim(regexp_replace(normalize(coalesce(p_confirm_title, '')), '\s+', ' ', 'g'))
     <> btrim(regexp_replace(normalize(v_exam.title), '\s+', ' ', 'g')) then
    raise exception 'EXAM_TITLE_MISMATCH' using errcode = 'check_violation';
  end if;

  delete from public.examinations where id = p_examination_id;
  return v_exam.course_id;
end;
$$;

revoke all on function public.delete_archived_examination(uuid, text) from public, anon;
grant execute on function public.delete_archived_examination(uuid, text) to authenticated, service_role;
