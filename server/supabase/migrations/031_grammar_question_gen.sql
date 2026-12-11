-- Grammar question bank: flexible types + Gemini generation jobs
ALTER TABLE grammar_questions
  ALTER COLUMN question_type TYPE TEXT
  USING question_type::text;

DROP TYPE IF EXISTS grammar_question_type;

ALTER TABLE grammar_questions
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'seed',
  ADD COLUMN IF NOT EXISTS play_mode TEXT NOT NULL DEFAULT 'OX'
    CHECK (play_mode IN ('OX', 'SPOT', 'BUILD', 'MCQ'));

CREATE INDEX IF NOT EXISTS grammar_questions_play_mode_idx
  ON grammar_questions (grade_level, play_mode)
  WHERE active = true;

COMMENT ON COLUMN grammar_questions.question_type IS
  'Curriculum type (e.g. SPOT_THE_ERROR, PASSAGE_BASED_EDITING, CAPITAL_PUNCTUATION_OX)';
COMMENT ON COLUMN grammar_questions.play_mode IS
  'Student UI mode: OX | SPOT | BUILD | MCQ';

CREATE TABLE IF NOT EXISTS grammar_gen_jobs (
  id            TEXT PRIMARY KEY,
  status        TEXT NOT NULL DEFAULT 'pending',
  grade_level   INTEGER,
  grammar_topic TEXT,
  batch_size    INTEGER NOT NULL DEFAULT 20,
  created_by    TEXT,
  total         INTEGER NOT NULL DEFAULT 0,
  completed     INTEGER NOT NULL DEFAULT 0,
  failed        INTEGER NOT NULL DEFAULT 0,
  pending       JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_message TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE grammar_gen_jobs ENABLE ROW LEVEL SECURITY;

-- Backfill play_mode for existing seed rows
UPDATE grammar_questions
SET play_mode = CASE question_type
  WHEN 'GRAMMAR_OX' THEN 'OX'
  WHEN 'SPOT_THE_ERROR' THEN 'SPOT'
  WHEN 'SENTENCE_BUILDING' THEN 'BUILD'
  ELSE play_mode
END
WHERE source = 'seed' OR source IS NULL OR source = 'seed';
