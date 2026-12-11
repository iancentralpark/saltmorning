-- Unified promotion-score ladder for vocab tiers
ALTER TABLE vocab_student_state
  ADD COLUMN IF NOT EXISTS promotion_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS promotion_shield_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_decay_date DATE;

COMMENT ON COLUMN vocab_student_state.promotion_score IS '0–400 promotion ladder within current tier';
COMMENT ON COLUMN vocab_student_state.promotion_shield_count IS 'Remaining protected items (~30 = 3 sets) after promotion; blocks demotion while > 0';
COMMENT ON COLUMN vocab_student_state.last_active_at IS 'Last vocab study/test activity';
COMMENT ON COLUMN vocab_student_state.last_decay_date IS 'Pacific date when rank decay was last applied';
