-- Append-only student portal activity for teacher Activity feed (promotions, etc.)
CREATE TABLE IF NOT EXISTS student_activity_log (
  id           TEXT PRIMARY KEY,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  class_id     TEXT,
  student_id   TEXT NOT NULL,
  student_name TEXT NOT NULL DEFAULT '',
  kind         TEXT NOT NULL,
  title        TEXT NOT NULL DEFAULT '',
  detail       TEXT NOT NULL DEFAULT '',
  meta         JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS student_activity_log_created_idx
  ON student_activity_log (created_at DESC);

CREATE INDEX IF NOT EXISTS student_activity_log_class_created_idx
  ON student_activity_log (class_id, created_at DESC);

CREATE INDEX IF NOT EXISTS student_activity_log_student_created_idx
  ON student_activity_log (student_id, created_at DESC);

ALTER TABLE student_activity_log ENABLE ROW LEVEL SECURITY;
