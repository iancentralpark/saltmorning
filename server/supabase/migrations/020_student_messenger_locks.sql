-- Teacher can freeze a student's Message-to-Mr-Park chat until unlocked.
CREATE TABLE IF NOT EXISTS student_messenger_locks (
  student_id  TEXT PRIMARY KEY REFERENCES students(id) ON UPDATE CASCADE ON DELETE CASCADE,
  class_id    TEXT NOT NULL REFERENCES classes(id) ON UPDATE CASCADE,
  locked_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  unlocked_at TIMESTAMPTZ,
  active      BOOLEAN NOT NULL DEFAULT true,
  note        TEXT NOT NULL DEFAULT '',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS student_messenger_locks_class_active_idx
  ON student_messenger_locks (class_id)
  WHERE active = true;

ALTER TABLE student_messenger_locks ENABLE ROW LEVEL SECURITY;
