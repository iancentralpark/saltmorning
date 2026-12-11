-- Per-student daily booster set ceiling (null = class default self-serve max of 10).
ALTER TABLE vocab_student_state
  ADD COLUMN IF NOT EXISTS daily_sets_cap INTEGER;

ALTER TABLE vocab_student_state
  DROP CONSTRAINT IF EXISTS vocab_student_state_daily_sets_cap_check;

ALTER TABLE vocab_student_state
  ADD CONSTRAINT vocab_student_state_daily_sets_cap_check
  CHECK (daily_sets_cap IS NULL OR (daily_sets_cap >= 1 AND daily_sets_cap <= 10));

COMMENT ON COLUMN vocab_student_state.daily_sets_cap IS
  'Optional hard ceiling on booster sets per day (1–10). NULL uses the global self-serve max (10).';
