-- English Booster tier mode (B): tier follows avg(vocab_level, reading_level) in reading-enabled classes.
-- Marks students whose skill levels were seeded from their ladder position (once per student).
ALTER TABLE vocab_student_state
  ADD COLUMN IF NOT EXISTS skill_tier_init_at TIMESTAMPTZ;
