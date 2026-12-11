-- Track teacher review outcome separately from current completion.
-- empty = unchecked (never reviewed); done = marked complete; not_done = incomplete / needs fix.
-- Pending (not_done) does not auto-correct monthly report when later completed;
-- unchecked later completed does auto-correct for that check day.

ALTER TABLE homework_completion
  ADD COLUMN IF NOT EXISTS check_outcome TEXT NOT NULL DEFAULT '';

COMMENT ON COLUMN homework_completion.check_outcome IS
  'Teacher check outcome: empty=unchecked, done, not_done.';

CREATE TABLE IF NOT EXISTS homework_check_override (
  class_id    TEXT NOT NULL REFERENCES classes(id) ON UPDATE CASCADE ON DELETE CASCADE,
  student_id  TEXT NOT NULL REFERENCES students(id) ON UPDATE CASCADE ON DELETE CASCADE,
  check_date  DATE NOT NULL,
  done        INT NOT NULL DEFAULT 0,
  total       INT NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (class_id, student_id, check_date)
);

CREATE INDEX IF NOT EXISTS homework_check_override_class_date_idx
  ON homework_check_override (class_id, check_date);

ALTER TABLE homework_check_override ENABLE ROW LEVEL SECURITY;
