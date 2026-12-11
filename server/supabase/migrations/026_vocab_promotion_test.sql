-- Promotion Test (BO3) fields + round sessions
ALTER TABLE vocab_student_state
  ADD COLUMN IF NOT EXISTS promotion_test_status TEXT NOT NULL DEFAULT 'LOCKED',
  ADD COLUMN IF NOT EXISTS test_wins INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS test_losses INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS promotion_test_unlocked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS promotion_test_notify_unlock BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS promotion_test_notify_retry BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE vocab_student_state
  DROP CONSTRAINT IF EXISTS vocab_student_state_promotion_test_status_check;

ALTER TABLE vocab_student_state
  ADD CONSTRAINT vocab_student_state_promotion_test_status_check
  CHECK (promotion_test_status IN ('LOCKED', 'AVAILABLE', 'IN_PROGRESS', 'PASSED', 'FAILED'));

COMMENT ON COLUMN vocab_student_state.promotion_test_status IS 'LOCKED | AVAILABLE | IN_PROGRESS | PASSED | FAILED';
COMMENT ON COLUMN vocab_student_state.test_wins IS 'Promotion Test BO3 wins (need 2)';
COMMENT ON COLUMN vocab_student_state.test_losses IS 'Promotion Test BO3 losses (fail at 2)';
COMMENT ON COLUMN vocab_student_state.promotion_shield_count IS 'Remaining protected SETS after promotion (3 = 3 sets); blocks demotion while > 0';

-- Convert legacy item-based shields (~30) to set-based (3)
UPDATE vocab_student_state
SET promotion_shield_count = LEAST(3, CEIL(promotion_shield_count::numeric / 10.0)::int)
WHERE promotion_shield_count > 3;

CREATE TABLE IF NOT EXISTS vocab_promotion_test_rounds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id TEXT NOT NULL REFERENCES students(id) ON UPDATE CASCADE,
  round_number INTEGER NOT NULL CHECK (round_number BETWEEN 1 AND 3),
  wins_before INTEGER NOT NULL DEFAULT 0,
  losses_before INTEGER NOT NULL DEFAULT 0,
  grade_level INTEGER NOT NULL,
  tier_name TEXT,
  questions JSONB NOT NULL,
  answers JSONB,
  correct_count INTEGER,
  passed BOOLEAN,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS vocab_promotion_test_rounds_student_idx
  ON vocab_promotion_test_rounds (student_id, created_at DESC);

ALTER TABLE vocab_promotion_test_rounds ENABLE ROW LEVEL SECURITY;

-- Backfill: students already at 400+ unlock Promotion Test
UPDATE vocab_student_state
SET
  promotion_test_status = 'AVAILABLE',
  promotion_score = 400,
  test_wins = 0,
  test_losses = 0,
  promotion_test_notify_unlock = true,
  promotion_test_unlocked_at = COALESCE(promotion_test_unlocked_at, now())
WHERE placement_at IS NOT NULL
  AND COALESCE(promotion_score, 0) >= 400
  AND COALESCE(grade_level, 1) < 12
  AND COALESCE(promotion_test_status, 'LOCKED') = 'LOCKED';
