-- Vocab Booster engagement: streak freezes, weekly XP league, badge collection
ALTER TABLE vocab_student_state
  ADD COLUMN IF NOT EXISTS streak_freezes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS weekly_xp DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS weekly_xp_week_key TEXT,
  ADD COLUMN IF NOT EXISTS badges TEXT NOT NULL DEFAULT '{}';

COMMENT ON COLUMN vocab_student_state.streak_freezes IS 'Streak freezes held (0–2); +1 every 7 streak days, auto-used for a missed day';
COMMENT ON COLUMN vocab_student_state.weekly_xp IS 'Positive promotion XP earned this week (league ranking)';
COMMENT ON COLUMN vocab_student_state.weekly_xp_week_key IS 'Monday YYYY-MM-DD the weekly_xp belongs to';
COMMENT ON COLUMN vocab_student_state.badges IS 'JSON map badgeId -> earned ISO timestamp';

CREATE INDEX IF NOT EXISTS vocab_student_state_weekly_xp_idx
  ON vocab_student_state (tenant_id, weekly_xp_week_key, weekly_xp DESC);
