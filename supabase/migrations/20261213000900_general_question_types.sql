-- =============================================================================
-- Exams for any subject (1/2): three new question types
--
-- Run this AFTER 20261213000800_reopen_counts_from_return.sql and BEFORE
-- 20261213001000_general_questions.sql. A new enum value has to be committed
-- before functions can use it, so it lives in its own file. Safe to re-run;
-- no data is changed.
--
--   true_false    ถูก/ผิด          graded automatically
--   short_answer  เติมคำตอบสั้น    graded automatically (several accepted answers)
--   essay         อัตนัย           graded by the teacher
-- =============================================================================
alter type public.question_type add value if not exists 'true_false' after 'multiple_choice';
alter type public.question_type add value if not exists 'short_answer' after 'true_false';
alter type public.question_type add value if not exists 'essay' after 'short_answer';
