-- =============================================================================
-- Migration 3/4: privileges and Row Level Security
--
-- Two layers:
--   1. GRANTs decide which columns/commands a role may use at all.
--   2. RLS policies decide which rows.
-- `anon` gets nothing. `authenticated` gets only what the policies below need.
-- `service_role` (server only, bypasses RLS) is used by trusted backend code:
-- grading, session start/submit, activity logging, account creation.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Privileges
-- -----------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;

revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated, service_role;

-- RLS helper functions are callable by signed-in users (they only ever answer
-- questions about the caller).
grant execute on function
  private.current_app_role(),
  private.is_admin(),
  private.is_staff(),
  private.is_course_teacher(uuid),
  private.is_enrolled(uuid),
  private.can_manage_exam(uuid),
  private.student_can_view_exam(uuid),
  private.student_can_view_exam_content(uuid),
  private.can_manage_question(uuid),
  private.student_can_view_question(uuid),
  private.owns_session(uuid),
  private.can_manage_session(uuid),
  private.can_write_answer(uuid, uuid, text),
  private.student_can_view_submission(uuid),
  private.can_manage_submission(uuid)
to authenticated, service_role;

-- Public RPCs
grant execute on function public.admin_update_user(uuid, public.app_role, boolean, text, text, text)
  to authenticated;
grant execute on function public.write_audit_log(uuid, text, text, text, jsonb, text, text)
  to service_role;
grant execute on function public.check_rate_limit(text, integer, integer)
  to service_role;

-- Table privileges for signed-in users (rows are still filtered by RLS)
grant select on public.profiles to authenticated;
grant update (full_name, preferred_locale) on public.profiles to authenticated;

grant select, insert, update, delete on public.courses to authenticated;
grant select, insert, update, delete on public.course_teachers to authenticated;
grant select, insert, update, delete on public.course_enrollments to authenticated;
grant select, insert, update, delete on public.programming_languages to authenticated;
grant select, insert, update, delete on public.system_settings to authenticated;

grant select, insert, update, delete on public.examinations to authenticated;
grant select, insert, update, delete on public.examination_seb_settings to authenticated;
grant select, insert, delete on public.examination_languages to authenticated;
grant select, insert, update, delete on public.examination_questions to authenticated;
grant select, insert, update, delete on public.test_cases to authenticated;

-- Sessions are created / submitted by the backend. Teachers may only change
-- the review status from the browser.
grant select on public.examination_sessions to authenticated;
grant update (review_status) on public.examination_sessions to authenticated;

-- Auto-save from the browser: only the code and the chosen language.
grant select on public.student_answers to authenticated;
grant insert (session_id, question_id, language_key, source_code) on public.student_answers to authenticated;
-- session_id and question_id are included only because an upsert (ON CONFLICT
-- DO UPDATE) names every column; a trigger keeps their original values.
grant update (session_id, question_id, language_key, source_code) on public.student_answers to authenticated;

-- Grading is backend only. Teachers may record a manual review.
grant select on public.submissions to authenticated;
grant update (manual_score, review_status, review_note) on public.submissions to authenticated;
grant select on public.grading_results to authenticated;

-- Activity events are written by the backend (it computes the severity).
grant select on public.exam_activity_logs to authenticated;
grant select on public.audit_logs to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Enable RLS everywhere
-- -----------------------------------------------------------------------------
alter table public.profiles                 enable row level security;
alter table public.courses                  enable row level security;
alter table public.course_teachers          enable row level security;
alter table public.course_enrollments       enable row level security;
alter table public.programming_languages    enable row level security;
alter table public.system_settings          enable row level security;
alter table public.examinations             enable row level security;
alter table public.examination_seb_settings enable row level security;
alter table public.examination_languages    enable row level security;
alter table public.examination_questions    enable row level security;
alter table public.test_cases               enable row level security;
alter table public.examination_sessions     enable row level security;
alter table public.student_answers          enable row level security;
alter table public.submissions              enable row level security;
alter table public.grading_results          enable row level security;
alter table public.exam_activity_logs       enable row level security;
alter table public.audit_logs               enable row level security;
alter table private.rate_limits             enable row level security;

-- -----------------------------------------------------------------------------
-- 3. Policies
-- -----------------------------------------------------------------------------

-- profiles ------------------------------------------------------------------
-- Everyone reads their own profile; staff read student profiles (to enrol and
-- grade them) and teachers read co-teachers of their courses; admins read all.
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    id = (select auth.uid())
    or (select private.is_admin())
    or ((select private.is_staff()) and role = 'student')
    or ((select private.is_staff()) and exists (
          select 1
          from public.course_teachers mine
          join public.course_teachers other on other.course_id = mine.course_id
          where mine.teacher_id = (select auth.uid())
            and other.teacher_id = profiles.id))
  );

-- Users may edit their own display name and language (column grant above).
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) and is_active)
  with check (id = (select auth.uid()));

-- courses -------------------------------------------------------------------
-- The creator clause lets INSERT ... RETURNING succeed: the owner row in
-- course_teachers is added by an AFTER trigger, after RETURNING is checked.
create policy courses_select on public.courses
  for select to authenticated
  using (
    (select private.is_course_teacher(id))
    or (select private.is_enrolled(id))
    or (created_by = (select auth.uid()) and (select private.is_staff()))
  );

create policy courses_insert on public.courses
  for insert to authenticated
  with check ((select private.is_staff()) and created_by = (select auth.uid()));

create policy courses_update on public.courses
  for update to authenticated
  using ((select private.is_course_teacher(id)))
  with check ((select private.is_course_teacher(id)));

create policy courses_delete on public.courses
  for delete to authenticated
  using ((select private.is_admin()));

-- course_teachers -------------------------------------------------------------
create policy course_teachers_select on public.course_teachers
  for select to authenticated
  using (
    (select private.is_course_teacher(course_id))
    or (select private.is_enrolled(course_id))
  );

-- Administrators assign teachers to courses.
create policy course_teachers_admin_write on public.course_teachers
  for all to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

-- course_enrollments ----------------------------------------------------------
create policy course_enrollments_select on public.course_enrollments
  for select to authenticated
  using (
    student_id = (select auth.uid())
    or (select private.is_course_teacher(course_id))
  );

create policy course_enrollments_teacher_insert on public.course_enrollments
  for insert to authenticated
  with check ((select private.is_course_teacher(course_id)));

create policy course_enrollments_teacher_update on public.course_enrollments
  for update to authenticated
  using ((select private.is_course_teacher(course_id)))
  with check ((select private.is_course_teacher(course_id)));

create policy course_enrollments_teacher_delete on public.course_enrollments
  for delete to authenticated
  using ((select private.is_course_teacher(course_id)));

-- programming_languages / system_settings ------------------------------------
create policy programming_languages_select on public.programming_languages
  for select to authenticated using (true);

create policy programming_languages_admin_write on public.programming_languages
  for all to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

create policy system_settings_select on public.system_settings
  for select to authenticated using (true);

create policy system_settings_admin_write on public.system_settings
  for all to authenticated
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

-- examinations ----------------------------------------------------------------
create policy examinations_select on public.examinations
  for select to authenticated
  using (
    (select private.is_course_teacher(course_id))
    or (status in ('published', 'closed') and (select private.is_enrolled(course_id)))
  );

create policy examinations_insert on public.examinations
  for insert to authenticated
  with check (
    (select private.is_course_teacher(course_id))
    and created_by = (select auth.uid())
  );

create policy examinations_update on public.examinations
  for update to authenticated
  using ((select private.is_course_teacher(course_id)))
  with check ((select private.is_course_teacher(course_id)));

-- Only drafts can be deleted; published exams are closed or archived instead.
create policy examinations_delete on public.examinations
  for delete to authenticated
  using ((select private.is_course_teacher(course_id)) and status = 'draft');

-- examination_seb_settings (teachers only, never students) --------------------
create policy examination_seb_settings_teacher on public.examination_seb_settings
  for all to authenticated
  using ((select private.can_manage_exam(examination_id)))
  with check ((select private.can_manage_exam(examination_id)));

-- examination_languages -------------------------------------------------------
create policy examination_languages_select on public.examination_languages
  for select to authenticated
  using (
    (select private.can_manage_exam(examination_id))
    or (select private.student_can_view_exam(examination_id))
  );

create policy examination_languages_teacher_insert on public.examination_languages
  for insert to authenticated
  with check ((select private.can_manage_exam(examination_id)));

create policy examination_languages_teacher_delete on public.examination_languages
  for delete to authenticated
  using ((select private.can_manage_exam(examination_id)));

-- examination_questions -------------------------------------------------------
create policy examination_questions_select on public.examination_questions
  for select to authenticated
  using (
    (select private.can_manage_exam(examination_id))
    or (select private.student_can_view_exam_content(examination_id))
  );

create policy examination_questions_teacher_write on public.examination_questions
  for all to authenticated
  using ((select private.can_manage_exam(examination_id)))
  with check ((select private.can_manage_exam(examination_id)));

-- test_cases: students see public samples only, never hidden cases ------------
create policy test_cases_select_teacher on public.test_cases
  for select to authenticated
  using ((select private.can_manage_question(question_id)));

create policy test_cases_select_student_public on public.test_cases
  for select to authenticated
  using (not is_hidden and (select private.student_can_view_question(question_id)));

create policy test_cases_teacher_write on public.test_cases
  for all to authenticated
  using ((select private.can_manage_question(question_id)))
  with check ((select private.can_manage_question(question_id)));

-- examination_sessions --------------------------------------------------------
create policy examination_sessions_select on public.examination_sessions
  for select to authenticated
  using (
    (student_id = (select auth.uid()) and (select private.current_app_role()) = 'student')
    or (select private.can_manage_exam(examination_id))
  );

create policy examination_sessions_teacher_review on public.examination_sessions
  for update to authenticated
  using ((select private.can_manage_exam(examination_id)))
  with check ((select private.can_manage_exam(examination_id)));

-- student_answers -------------------------------------------------------------
create policy student_answers_select on public.student_answers
  for select to authenticated
  using (
    (select private.owns_session(session_id))
    or (select private.can_manage_session(session_id))
  );

create policy student_answers_insert_own on public.student_answers
  for insert to authenticated
  with check ((select private.can_write_answer(session_id, question_id, language_key)));

create policy student_answers_update_own on public.student_answers
  for update to authenticated
  using ((select private.owns_session(session_id)))
  with check ((select private.can_write_answer(session_id, question_id, language_key)));

-- submissions -----------------------------------------------------------------
create policy submissions_select on public.submissions
  for select to authenticated
  using (
    (select private.can_manage_session(session_id))
    or (select private.student_can_view_submission(id))
  );

create policy submissions_teacher_review on public.submissions
  for update to authenticated
  using ((select private.can_manage_session(session_id)))
  with check ((select private.can_manage_session(session_id)));

-- grading_results: students see released results of public test cases only ----
create policy grading_results_select on public.grading_results
  for select to authenticated
  using (
    (select private.can_manage_submission(submission_id))
    or (not test_case_was_hidden and (select private.student_can_view_submission(submission_id)))
  );

-- exam_activity_logs / audit_logs ----------------------------------------------
create policy exam_activity_logs_select on public.exam_activity_logs
  for select to authenticated
  using ((select private.can_manage_exam(examination_id)));

create policy audit_logs_select on public.audit_logs
  for select to authenticated
  using ((select private.is_admin()));

-- private.rate_limits: no policies; service functions only.
