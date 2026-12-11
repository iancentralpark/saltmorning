-- Hidden tiers (Mythical → Omega) use ladder grades 13–17; content grade stays clamped to 12 in code.
alter table public.vocab_student_state
  drop constraint if exists vocab_student_state_grade_level_check;
alter table public.vocab_student_state
  add constraint vocab_student_state_grade_level_check
  check (grade_level >= 1 and grade_level <= 17);
