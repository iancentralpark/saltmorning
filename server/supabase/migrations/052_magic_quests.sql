-- Tutorial progress and quest / chest claims (one row per quest per period, so a reward can't be claimed twice).
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS tutorial_step INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS game_quest_claims (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   TEXT NOT NULL,
  student_id  TEXT NOT NULL,
  quest_id    TEXT NOT NULL,
  period_key  TEXT NOT NULL,
  reward      JSONB NOT NULL DEFAULT '{}'::jsonb,
  claimed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, student_id, quest_id, period_key)
);
CREATE INDEX IF NOT EXISTS game_quest_claims_owner_idx ON game_quest_claims (tenant_id, student_id, claimed_at DESC);
ALTER TABLE game_quest_claims ENABLE ROW LEVEL SECURITY;
