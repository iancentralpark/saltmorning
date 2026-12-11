-- Saved vocab test sheets so a teacher can reprint them later.

CREATE TABLE IF NOT EXISTS vocab_worksheets (
  id               TEXT PRIMARY KEY,
  teacher_persona  TEXT NOT NULL DEFAULT 'mrpark',
  class_id         TEXT,
  class_name       TEXT NOT NULL DEFAULT '',
  title            TEXT NOT NULL DEFAULT '',
  mode             TEXT NOT NULL DEFAULT 'context',
  word_count       INTEGER NOT NULL DEFAULT 0,
  words            JSONB NOT NULL DEFAULT '[]'::jsonb,
  sheet            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT vocab_worksheets_persona_check CHECK (teacher_persona IN ('mrpark', 'brooks')),
  CONSTRAINT vocab_worksheets_mode_check CHECK (mode IN ('context', 'story'))
);

CREATE INDEX IF NOT EXISTS vocab_worksheets_persona_created_idx
  ON vocab_worksheets (teacher_persona, created_at DESC);

ALTER TABLE vocab_worksheets ENABLE ROW LEVEL SECURITY;
