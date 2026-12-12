-- =============================================================================
-- Migration 12: student roster import from reg.up.ac.th, and password resets
--
-- Run this AFTER migration 11 (20261212000300_multiple_choice.sql). It only adds
-- two columns with defaults and replaces one trigger function; it does not
-- change or delete existing data, and it is safe to run more than once.
--
--   * profiles.full_name_en: the student's English name from the reg export
--     ("PEERAPHON SRIKAN", title removed). Used to rebuild the default
--     password <student ID>@<First name> when a teacher resets a password.
--   * profiles.must_change_password: when true, the app sends the user to
--     "My account" until they choose a new password. Only the server (service
--     role) can set or clear it: users have no UPDATE grant on these columns
--     (see the column grant in migration 3), so a student cannot clear it.
-- =============================================================================

alter table public.profiles
  add column if not exists full_name_en text not null default ''
    check (char_length(full_name_en) <= 200),
  add column if not exists must_change_password boolean not null default false;

comment on column public.profiles.full_name_en is
  'English name without title, e.g. PEERAPHON SRIKAN. Source of the default password.';
comment on column public.profiles.must_change_password is
  'Set by the server when an account gets an initial / reset password; cleared when the user changes it.';

-- Normalise login identifiers so look-ups are exact and case-insensitive.
create or replace function private.normalize_profile()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.student_id := nullif(upper(btrim(new.student_id)), '');
  new.staff_id := nullif(upper(btrim(new.staff_id)), '');
  new.full_name := btrim(new.full_name);
  new.full_name_en := btrim(regexp_replace(coalesce(new.full_name_en, ''), '\s+', ' ', 'g'));
  new.email := nullif(lower(btrim(new.email)), '');
  return new;
end;
$$;
