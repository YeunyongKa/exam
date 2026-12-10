-- =============================================================================
-- Migration 4/4: reference data
--
-- Judge0 language IDs below are the Judge0 CE defaults. Check them against
-- GET {JUDGE0_URL}/languages for your Judge0 instance (Phase 4) and update the
-- row if your instance uses different IDs.
-- =============================================================================

insert into public.programming_languages
  (key, name, judge0_language_id, monaco_language, file_extension, default_template, is_enabled, sort_order)
values
  ('python3', 'Python 3', 71, 'python', 'py',
   E'# Write your solution here\n', true, 10),
  ('c', 'C (GCC)', 50, 'c', 'c',
   E'#include <stdio.h>\n\nint main(void) {\n    return 0;\n}\n', false, 20),
  ('cpp', 'C++ (GCC)', 54, 'cpp', 'cpp',
   E'#include <iostream>\nusing namespace std;\n\nint main() {\n    return 0;\n}\n', false, 30),
  ('java', 'Java (OpenJDK)', 62, 'java', 'java',
   E'public class Main {\n    public static void main(String[] args) {\n    }\n}\n', false, 40),
  ('dart', 'Dart', 90, 'dart', 'dart',
   E'void main() {\n}\n', false, 50)
on conflict (key) do nothing;

insert into public.system_settings (key, value, description) values
  ('institution.name', '{"th": "มหาวิทยาลัย", "en": "University"}',
   'Institution name shown in the header'),
  ('auth.student_login_identifier', '"student_id"',
   'Students sign in with their student ID'),
  ('exam.autosave_interval_seconds', '15',
   'How often the exam editor auto-saves (Phase 5)'),
  ('exam.heartbeat_interval_seconds', '30',
   'How often the exam page reports that it is still connected (Phase 5)')
on conflict (key) do nothing;
