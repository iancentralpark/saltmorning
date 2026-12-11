-- Keep last week's league XP when a new week starts, so the final ranking survives early-Monday XP.
ALTER TABLE vocab_student_state
  ADD COLUMN IF NOT EXISTS weekly_xp_prev NUMERIC,
  ADD COLUMN IF NOT EXISTS weekly_xp_prev_week_key TEXT;

-- One row per finished week: final Top 3 + when the teacher was notified (also the send lock).
CREATE TABLE IF NOT EXISTS vocab_weekly_league_results (
  tenant_id    TEXT NOT NULL,
  week_key     TEXT NOT NULL,
  podium       JSONB NOT NULL DEFAULT '[]'::jsonb,
  notified_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, week_key)
);

ALTER TABLE vocab_weekly_league_results ENABLE ROW LEVEL SECURITY;
