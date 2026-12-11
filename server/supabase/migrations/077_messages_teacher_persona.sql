-- Separate Mr. Park and Ms. Brooks messenger threads with the same students.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS teacher_persona TEXT NOT NULL DEFAULT 'mrpark';

CREATE INDEX IF NOT EXISTS messages_teacher_thread_idx
  ON messages (class_id, student_id, teacher_persona, created_at)
  WHERE deleted_at IS NULL;
