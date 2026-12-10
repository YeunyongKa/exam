-- =============================================================================
-- Online Programming Examination System
-- Migration 1/4: schemas, enum types and tables
--
-- Design notes
-- * All identifiers live in `public` (exposed through the Supabase Data API)
--   except helper functions and internal tables, which live in `private`
--   (NOT exposed through the API).
-- * Every table has RLS enabled in migration 3. Nothing in this file grants
--   access to anyone.
-- * Tables are created for every phase now, so later phases only add logic.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
comment on schema private is
  'Internal helpers and tables. Never add this schema to the Data API exposed schemas.';

-- -----------------------------------------------------------------------------
-- Enum types
-- -----------------------------------------------------------------------------
create type public.app_role as enum ('student', 'teacher', 'admin');

create type public.course_teacher_role as enum ('owner', 'instructor', 'assistant');

create type public.enrollment_status as enum ('active', 'dropped');

create type public.exam_status as enum ('draft', 'published', 'closed', 'archived');

-- How a question's score is calculated from its test cases.
create type public.scoring_mode as enum ('partial', 'all_or_nothing');

-- How program output is compared to the expected output.
create type public.output_comparison as enum (
  'exact',              -- byte for byte
  'trim_trailing',      -- ignore trailing whitespace on each line and at the end
  'ignore_whitespace'   -- collapse all whitespace runs
);

create type public.session_status as enum (
  'in_progress', 'submitted', 'auto_submitted', 'terminated'
);

create type public.submission_status as enum ('pending', 'grading', 'graded', 'error');

create type public.grading_verdict as enum (
  'accepted',
  'wrong_answer',
  'compilation_error',
  'runtime_error',
  'time_limit_exceeded',
  'memory_limit_exceeded',
  'internal_error'
);

create type public.review_status as enum ('not_required', 'required', 'in_review', 'reviewed');

create type public.activity_event_type as enum (
  'session_start',
  'session_resume',
  'tab_hidden',
  'tab_visible',
  'window_blur',
  'window_focus',
  'fullscreen_enter',
  'fullscreen_exit',
  'copy',
  'cut',
  'paste',
  'context_menu',
  'before_unload',
  'offline',
  'online',
  'seb_check_failed'
);

create type public.activity_severity as enum ('info', 'warning', 'review_required');

-- -----------------------------------------------------------------------------
-- Users and roles
-- -----------------------------------------------------------------------------
create table public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  role             public.app_role not null default 'student',
  -- Student ID used to log in. Stored upper-case and trimmed (see trigger).
  student_id       text unique
                   check (student_id ~ '^[A-Z0-9_-]{3,32}$'),
  -- Optional staff number for teachers and administrators.
  staff_id         text unique
                   check (staff_id ~ '^[A-Z0-9_-]{2,32}$'),
  full_name        text not null default '' check (char_length(full_name) <= 200),
  email            text,
  preferred_locale text not null default 'th' check (preferred_locale in ('th', 'en')),
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
comment on table public.profiles is
  'One row per auth user. role and is_active are the source of truth for authorization.';
create index profiles_role_idx on public.profiles (role);

-- -----------------------------------------------------------------------------
-- Courses
-- -----------------------------------------------------------------------------
create table public.courses (
  id            uuid primary key default gen_random_uuid(),
  code          text not null check (char_length(code) between 2 and 32),
  name          text not null check (char_length(name) between 1 and 200),
  description   text check (char_length(description) <= 5000),
  -- Academic year as used by the university (e.g. 2569 B.E. or 2026 A.D.).
  academic_year integer not null check (academic_year between 2000 and 3000),
  semester      smallint not null check (semester between 1 and 3),
  is_active     boolean not null default true,
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (code, academic_year, semester)
);

create table public.course_teachers (
  course_id   uuid not null references public.courses (id) on delete cascade,
  teacher_id  uuid not null references public.profiles (id) on delete cascade,
  role        public.course_teacher_role not null default 'instructor',
  assigned_by uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (course_id, teacher_id)
);
create index course_teachers_teacher_idx on public.course_teachers (teacher_id);

create table public.course_enrollments (
  id          uuid primary key default gen_random_uuid(),
  course_id   uuid not null references public.courses (id) on delete cascade,
  student_id  uuid not null references public.profiles (id) on delete cascade,
  status      public.enrollment_status not null default 'active',
  enrolled_by uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (course_id, student_id)
);
create index course_enrollments_student_idx on public.course_enrollments (student_id);

-- -----------------------------------------------------------------------------
-- Programming languages (Judge0 mapping). Python 3 enabled first; C, C++,
-- Java and Dart are seeded disabled and can be switched on later.
-- -----------------------------------------------------------------------------
create table public.programming_languages (
  key                text primary key check (key ~ '^[a-z0-9_+-]{1,32}$'),
  name               text not null,
  judge0_language_id integer not null,
  monaco_language    text not null,
  file_extension     text not null,
  default_template   text not null default '',
  is_enabled         boolean not null default false,
  sort_order         integer not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- System settings (admin managed). Never store secrets here: every signed-in
-- user can read this table.
-- -----------------------------------------------------------------------------
create table public.system_settings (
  key         text primary key check (key ~ '^[a-z0-9_.]{1,64}$'),
  value       jsonb not null,
  description text,
  updated_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Examinations
-- -----------------------------------------------------------------------------
create table public.examinations (
  id                       uuid primary key default gen_random_uuid(),
  course_id                uuid not null references public.courses (id) on delete restrict,
  title                    text not null check (char_length(title) between 1 and 200),
  description              text check (char_length(description) <= 10000),
  instructions             text check (char_length(instructions) <= 20000),
  status                   public.exam_status not null default 'draft',
  start_at                 timestamptz not null,
  end_at                   timestamptz not null,
  -- Optional per-student time limit. NULL means "until end_at".
  duration_minutes         integer check (duration_minutes between 1 and 1440),
  published_at             timestamptz,
  -- Result release (students see nothing until the teacher allows it).
  show_scores_to_students  boolean not null default false,
  show_feedback_to_students boolean not null default false,
  -- Anti-cheating rules (Phase 6). Browser events are only ever recorded for
  -- review; they never change a score automatically.
  require_fullscreen       boolean not null default true,
  max_tab_switch_warnings  integer not null default 3 check (max_tab_switch_warnings between 0 and 100),
  max_fullscreen_exits     integer not null default 3 check (max_fullscreen_exits between 0 and 100),
  allow_copy_paste         boolean not null default false,
  allow_right_click        boolean not null default false,
  allow_leave_page         boolean not null default false,
  show_warnings            boolean not null default true,
  require_seb              boolean not null default false,
  created_by               uuid references public.profiles (id) on delete set null,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  constraint examinations_time_window check (end_at > start_at)
);
create index examinations_course_idx on public.examinations (course_id);
create index examinations_status_start_idx on public.examinations (status, start_at);

-- Safe Exam Browser keys are kept apart from public.examinations because
-- students can read examination rows, and knowing these keys would let a
-- student forge SEB request hashes.
create table public.examination_seb_settings (
  examination_id    uuid primary key references public.examinations (id) on delete cascade,
  config_key_hashes text[] not null default '{}',
  browser_exam_keys text[] not null default '{}',
  quit_url          text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table public.examination_languages (
  examination_id uuid not null references public.examinations (id) on delete cascade,
  language_key   text not null references public.programming_languages (key) on delete restrict,
  primary key (examination_id, language_key)
);

create table public.examination_questions (
  id              uuid primary key default gen_random_uuid(),
  examination_id  uuid not null references public.examinations (id) on delete cascade,
  position        integer not null check (position >= 1),
  title           text not null check (char_length(title) between 1 and 200),
  description     text not null default '' check (char_length(description) <= 50000),
  -- Optional starter code per language key, e.g. {"python3": "def solve():\n    ..."}
  starter_code    jsonb not null default '{}'::jsonb check (jsonb_typeof(starter_code) = 'object'),
  max_score       numeric(8, 2) not null default 10 check (max_score >= 0),
  time_limit_ms   integer not null default 2000 check (time_limit_ms between 100 and 20000),
  memory_limit_kb integer not null default 131072 check (memory_limit_kb between 2048 and 1048576),
  scoring_mode    public.scoring_mode not null default 'partial',
  comparison_mode public.output_comparison not null default 'trim_trailing',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint examination_questions_position_key
    unique (examination_id, position) deferrable initially deferred
);

create table public.test_cases (
  id              uuid primary key default gen_random_uuid(),
  question_id     uuid not null references public.examination_questions (id) on delete cascade,
  position        integer not null check (position >= 1),
  input           text not null default '' check (char_length(input) <= 1000000),
  expected_output text not null check (char_length(expected_output) <= 1000000),
  -- Hidden test cases are only readable by course teachers and the backend.
  is_hidden       boolean not null default true,
  weight          numeric(8, 2) not null default 1 check (weight > 0),
  note            text check (char_length(note) <= 2000),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint test_cases_position_key unique (question_id, position) deferrable initially deferred
);
create index test_cases_question_visibility_idx on public.test_cases (question_id, is_hidden);

-- -----------------------------------------------------------------------------
-- Taking an examination
-- -----------------------------------------------------------------------------
create table public.examination_sessions (
  id                uuid primary key default gen_random_uuid(),
  examination_id    uuid not null references public.examinations (id) on delete cascade,
  student_id        uuid not null references public.profiles (id) on delete cascade,
  status            public.session_status not null default 'in_progress',
  -- Server clock only. Set by trigger, never by the client.
  started_at        timestamptz not null default now(),
  deadline_at       timestamptz not null,
  last_heartbeat_at timestamptz,
  submitted_at      timestamptz,
  ip_address        inet,
  user_agent        text check (char_length(user_agent) <= 1000),
  seb_verified      boolean not null default false,
  review_status     public.review_status not null default 'not_required',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (examination_id, student_id)
);
create index examination_sessions_student_idx on public.examination_sessions (student_id);
create index examination_sessions_exam_status_idx on public.examination_sessions (examination_id, status);

-- Latest auto-saved code: one row per (session, question).
create table public.student_answers (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.examination_sessions (id) on delete cascade,
  question_id  uuid not null references public.examination_questions (id) on delete cascade,
  language_key text not null references public.programming_languages (key) on delete restrict,
  source_code  text not null default '' check (char_length(source_code) <= 100000),
  revision     integer not null default 1,
  saved_at     timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (session_id, question_id)
);
create index student_answers_question_idx on public.student_answers (question_id);

-- A graded submission. Only one final submission per (session, question).
create table public.submissions (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references public.examination_sessions (id) on delete cascade,
  question_id   uuid not null references public.examination_questions (id) on delete cascade,
  language_key  text not null references public.programming_languages (key) on delete restrict,
  source_code   text not null check (char_length(source_code) <= 100000),
  is_final      boolean not null default true,
  status        public.submission_status not null default 'pending',
  max_score     numeric(8, 2) not null check (max_score >= 0),
  auto_score    numeric(8, 2) check (auto_score >= 0),
  manual_score  numeric(8, 2) check (manual_score >= 0),
  final_score   numeric(8, 2) generated always as (coalesce(manual_score, auto_score)) stored,
  passed_count  integer not null default 0 check (passed_count >= 0),
  failed_count  integer not null default 0 check (failed_count >= 0),
  total_count   integer not null default 0 check (total_count >= 0),
  submitted_at  timestamptz not null default now(),
  graded_at     timestamptz,
  review_status public.review_status not null default 'not_required',
  review_note   text check (char_length(review_note) <= 5000),
  reviewed_by   uuid references public.profiles (id) on delete set null,
  reviewed_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint submissions_auto_score_max check (auto_score is null or auto_score <= max_score),
  constraint submissions_manual_score_max check (manual_score is null or manual_score <= max_score)
);
create unique index submissions_one_final_per_question
  on public.submissions (session_id, question_id) where is_final;
create index submissions_question_idx on public.submissions (question_id);
create index submissions_status_idx on public.submissions (status) where status in ('pending', 'grading');

-- Per-test-case result of a submission.
create table public.grading_results (
  id                   uuid primary key default gen_random_uuid(),
  submission_id        uuid not null references public.submissions (id) on delete cascade,
  test_case_id         uuid references public.test_cases (id) on delete set null,
  -- Snapshot, because the test case may be edited or deleted later.
  test_case_was_hidden boolean not null,
  verdict              public.grading_verdict not null,
  points_awarded       numeric(8, 2) not null default 0 check (points_awarded >= 0),
  stdout               text check (char_length(stdout) <= 200000),
  stderr               text check (char_length(stderr) <= 200000),
  compile_output       text check (char_length(compile_output) <= 200000),
  time_ms              integer check (time_ms >= 0),
  memory_kb            integer check (memory_kb >= 0),
  judge0_token         text,
  judge0_status_id     integer,
  created_at           timestamptz not null default now(),
  unique (submission_id, test_case_id)
);
create index grading_results_test_case_idx on public.grading_results (test_case_id);

-- -----------------------------------------------------------------------------
-- Monitoring and auditing
-- -----------------------------------------------------------------------------
create table public.exam_activity_logs (
  id              bigint generated always as identity primary key,
  examination_id  uuid not null references public.examinations (id) on delete cascade,
  session_id      uuid not null references public.examination_sessions (id) on delete cascade,
  student_id      uuid not null references public.profiles (id) on delete cascade,
  question_id     uuid references public.examination_questions (id) on delete set null,
  event_type      public.activity_event_type not null,
  severity        public.activity_severity not null default 'info',
  details         jsonb not null default '{}'::jsonb
                  check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 8192),
  -- Reported by the browser; informational only. occurred_at is authoritative.
  client_event_at timestamptz,
  occurred_at     timestamptz not null default now()
);
create index exam_activity_logs_exam_time_idx on public.exam_activity_logs (examination_id, occurred_at desc);
create index exam_activity_logs_session_idx on public.exam_activity_logs (session_id, event_type);
create index exam_activity_logs_student_idx on public.exam_activity_logs (student_id);

create table public.audit_logs (
  id          bigint generated always as identity primary key,
  -- No FK: the trail must survive the deletion of the actor.
  actor_id    uuid,
  action      text not null check (char_length(action) between 1 and 100),
  table_name  text,
  record_id   text,
  old_data    jsonb,
  new_data    jsonb,
  ip_address  inet,
  user_agent  text,
  created_at  timestamptz not null default now()
);
create index audit_logs_created_idx on public.audit_logs (created_at desc);
create index audit_logs_actor_idx on public.audit_logs (actor_id, created_at desc);
create index audit_logs_record_idx on public.audit_logs (table_name, record_id);

-- -----------------------------------------------------------------------------
-- Internal: fixed-window rate limiting usable from serverless functions.
-- -----------------------------------------------------------------------------
create table private.rate_limits (
  key          text primary key,
  window_start timestamptz not null,
  hits         integer not null
);
