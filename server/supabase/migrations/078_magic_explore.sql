-- Daily Magic Academy exploration progress (fights + cleared mission spots).
CREATE TABLE IF NOT EXISTS game_explore_day (
  tenant_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  day DATE NOT NULL,
  fights INTEGER NOT NULL DEFAULT 0,
  cleared JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id, day)
);
CREATE INDEX IF NOT EXISTS game_explore_day_student_idx ON game_explore_day (tenant_id, student_id, day DESC);

ALTER TABLE game_activity_log DROP CONSTRAINT IF EXISTS game_activity_log_kind_check;
ALTER TABLE game_activity_log ADD CONSTRAINT game_activity_log_kind_check CHECK (kind IN ('quiz', 'fduel', 'explore'));

