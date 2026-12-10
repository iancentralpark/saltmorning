-- SAT Syntax Lab: which Reading & Writing questions have been scanned,
-- the hard sentences pulled out of them, and the lesson/workbook JSON.

ALTER TABLE salt_morning.sat_questions
  ADD COLUMN IF NOT EXISTS syntax_scanned BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE salt_morning.sat_questions
  ADD COLUMN IF NOT EXISTS syntax_scanned_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS sm_sat_questions_syntax_scan_idx
  ON salt_morning.sat_questions (section, syntax_scanned, difficulty);

CREATE TABLE IF NOT EXISTS salt_morning.sat_syntax_sentences (
  id                 TEXT PRIMARY KEY,
  question_id        TEXT NOT NULL REFERENCES salt_morning.sat_questions(id) ON DELETE CASCADE,
  source_id          TEXT NOT NULL DEFAULT '',
  sentence           TEXT NOT NULL,
  sentence_hash      TEXT NOT NULL,
  word_count         INTEGER NOT NULL DEFAULT 0,
  heuristic_score    INTEGER NOT NULL DEFAULT 0,
  signals            JSONB NOT NULL DEFAULT '[]'::jsonb,
  status             TEXT NOT NULL DEFAULT 'pending_ai',
  complexity         INTEGER,
  primary_category   TEXT NOT NULL DEFAULT '',
  tags               JSONB NOT NULL DEFAULT '[]'::jsonb,
  core_skeleton_en   TEXT NOT NULL DEFAULT '',
  trap_summary_kr    TEXT NOT NULL DEFAULT '',
  lesson             JSONB,
  lesson_model       TEXT NOT NULL DEFAULT '',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS sm_sat_syntax_hash_idx
  ON salt_morning.sat_syntax_sentences (sentence_hash);

CREATE INDEX IF NOT EXISTS sm_sat_syntax_status_idx
  ON salt_morning.sat_syntax_sentences (status, primary_category);

CREATE INDEX IF NOT EXISTS sm_sat_syntax_question_idx
  ON salt_morning.sat_syntax_sentences (question_id);

CREATE TABLE IF NOT EXISTS salt_morning.sat_syntax_jobs (
  id          TEXT PRIMARY KEY,
  owner_key   TEXT NOT NULL DEFAULT '',
  kind        TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'running',
  progress    JSONB,
  result      JSONB,
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sm_sat_syntax_jobs_updated_idx
  ON salt_morning.sat_syntax_jobs (updated_at DESC);
