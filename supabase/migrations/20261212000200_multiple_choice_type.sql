-- =============================================================================
-- Migration 10: multiple-choice question type (1/2)
--
-- Run this AFTER migration 9 (20261212000100_logic_questions.sql) and BEFORE
-- 20261212000300_multiple_choice.sql. A new enum value has to be committed
-- before functions can use it, so it lives in its own file. Safe to re-run.
-- =============================================================================
alter type public.question_type add value if not exists 'multiple_choice' before 'parsons';
