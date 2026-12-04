-- Magic Academy play time: one row per continuous visit (page open and visible), written when the student leaves.
CREATE TABLE IF NOT EXISTS game_play_sessions (
  id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'mrpark',
  student_id TEXT NOT NULL,
  class_id TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL,
  seconds INTEGER NOT NULL CHECK (seconds >= 0)
);
CREATE INDEX IF NOT EXISTS game_play_sessions_student_idx ON game_play_sessions (tenant_id, student_id, started_at DESC);
CREATE INDEX IF NOT EXISTS game_play_sessions_class_idx ON game_play_sessions (tenant_id, class_id, started_at DESC);
ALTER TABLE game_play_sessions ENABLE ROW LEVEL SECURITY;
