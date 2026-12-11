-- Plaza quiz show + friendly duel results per player (for the teacher's logs)
CREATE TABLE IF NOT EXISTS game_activity_log (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL DEFAULT 'mrpark',
  student_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('quiz', 'fduel')),
  points integer NOT NULL DEFAULT 0,
  correct integer NOT NULL DEFAULT 0,
  total integer NOT NULL DEFAULT 0,
  won boolean,
  xp integer NOT NULL DEFAULT 0,
  meta jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_activity_log_student_idx ON game_activity_log (tenant_id, student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS game_activity_log_created_idx ON game_activity_log (tenant_id, created_at DESC);
ALTER TABLE game_activity_log ENABLE ROW LEVEL SECURITY;
