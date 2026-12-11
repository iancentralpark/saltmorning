-- Weekly learned-word counter + Sunday Bonus Dollar Dungeon progress
ALTER TABLE vocab_student_state
  ADD COLUMN IF NOT EXISTS weekly_learned_words_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS weekly_learned_word_ids TEXT NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS dungeon_unlocked BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS dungeon_stage_progress INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS dungeon_week_key TEXT,
  ADD COLUMN IF NOT EXISTS dungeon_word_ids TEXT NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS dungeon_cleared_at TIMESTAMPTZ;

ALTER TABLE vocab_student_state
  DROP CONSTRAINT IF EXISTS vocab_student_state_dungeon_stage_check;

ALTER TABLE vocab_student_state
  ADD CONSTRAINT vocab_student_state_dungeon_stage_check
  CHECK (dungeon_stage_progress BETWEEN 0 AND 5);

COMMENT ON COLUMN vocab_student_state.weekly_learned_words_count IS 'Unique words learned Mon–Sun; reset each Seoul Monday 00:00';
COMMENT ON COLUMN vocab_student_state.dungeon_unlocked IS 'True once weekly unique words reach 50';
COMMENT ON COLUMN vocab_student_state.dungeon_stage_progress IS 'Sunday dungeon stages cleared (0–5)';
COMMENT ON COLUMN vocab_student_state.dungeon_week_key IS 'Monday YYYY-MM-DD of the current Seoul week';
