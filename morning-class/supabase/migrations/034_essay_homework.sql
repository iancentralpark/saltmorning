-- Typed essay homework: assignments, drafts, coaching comments, and review state.
CREATE TABLE IF NOT EXISTS salt_morning.essay_assignments (
  homework_id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL,
  prompt TEXT NOT NULL DEFAULT '',
  writing_level TEXT NOT NULL DEFAULT 'elementary_upper',
  revision_required BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS salt_morning.essay_drafts (
  draft_id TEXT PRIMARY KEY,
  homework_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  draft_no INTEGER NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  word_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  submitted_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (homework_id, student_id, draft_no)
);

CREATE TABLE IF NOT EXISTS salt_morning.essay_comments (
  comment_id TEXT PRIMARY KEY,
  homework_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  draft_no INTEGER NOT NULL,
  category TEXT NOT NULL,
  quote TEXT NOT NULL DEFAULT '',
  start_offset INTEGER,
  end_offset INTEGER,
  hint TEXT NOT NULL,
  teacher_note TEXT NOT NULL DEFAULT '',
  error_code TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  source TEXT NOT NULL DEFAULT 'teacher',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS salt_morning.essay_reviews (
  homework_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'writing',
  encouragement TEXT NOT NULL DEFAULT '',
  send_mode TEXT NOT NULL DEFAULT '',
  current_draft_no INTEGER NOT NULL DEFAULT 1,
  ai_status TEXT NOT NULL DEFAULT 'idle',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (homework_id, student_id)
);

CREATE INDEX IF NOT EXISTS essay_drafts_homework_idx
  ON salt_morning.essay_drafts (homework_id, student_id);

CREATE INDEX IF NOT EXISTS essay_comments_homework_idx
  ON salt_morning.essay_comments (homework_id, student_id, draft_no);
