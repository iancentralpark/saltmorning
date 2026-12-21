-- Daily SAT practice (non-adaptive), wrong-answer drills, and AI learning reports.
-- Formal Digital SAT mocks stay kind = 'exam'. Practice/drill never produce a 400–1600 score.

ALTER TABLE salt_morning.sat_test_sets
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'exam',
  ADD COLUMN IF NOT EXISTS band TEXT NOT NULL DEFAULT 'mixed',
  ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'manual';

ALTER TABLE salt_morning.sat_sessions
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'exam';

CREATE INDEX IF NOT EXISTS sm_sat_test_sets_kind_idx
  ON salt_morning.sat_test_sets (kind) WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS sm_sat_sessions_kind_idx
  ON salt_morning.sat_sessions (kind);

CREATE TABLE IF NOT EXISTS salt_morning.sat_learning_reports (
  id            TEXT PRIMARY KEY,
  student_id    TEXT NOT NULL,
  class_id      TEXT NOT NULL DEFAULT '',
  generated_by  TEXT NOT NULL DEFAULT '',
  source        TEXT NOT NULL DEFAULT 'heuristic',
  payload       JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sm_sat_learning_reports_student_idx
  ON salt_morning.sat_learning_reports (student_id, created_at DESC);
