-- Keep each teacher's homework for the same class and day, so a later post
-- can update one shared Classroom assignment instead of replacing the other.

ALTER TABLE homework_log
  ADD COLUMN IF NOT EXISTS teacher_persona TEXT NOT NULL DEFAULT 'mrpark';

ALTER TABLE homework_log DROP CONSTRAINT IF EXISTS homework_log_persona_check;
ALTER TABLE homework_log
  ADD CONSTRAINT homework_log_persona_check
  CHECK (teacher_persona IN ('mrpark', 'brooks'));

CREATE UNIQUE INDEX IF NOT EXISTS homework_log_class_date_persona_idx
  ON homework_log (class_id, assigned_date, teacher_persona);
