-- Teacher presses 완료 after reading a submission. The student banner hides.
-- The score stays.

ALTER TABLE cer_homework_submissions
  ADD COLUMN IF NOT EXISTS teacher_closed_at TIMESTAMPTZ;

ALTER TABLE book_homework_assignments
  ADD COLUMN IF NOT EXISTS teacher_closed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS cer_homework_submissions_open_banner_idx
  ON cer_homework_submissions (student_id, assigned_at DESC)
  WHERE teacher_closed_at IS NULL;

CREATE INDEX IF NOT EXISTS book_homework_assignments_open_banner_idx
  ON book_homework_assignments (student_id, assigned_at DESC)
  WHERE teacher_closed_at IS NULL;
