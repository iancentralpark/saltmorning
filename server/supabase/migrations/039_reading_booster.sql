-- English Booster: Reading Booster bank + attempts, hidden skill levels, shared daily slots.
-- Display tier (vocab_student_state.grade_level / promotion_score) is unchanged.

-- Shared content bank (global, like vocab_words).
CREATE TABLE IF NOT EXISTS reading_passages (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  grade_level      INTEGER NOT NULL CHECK (grade_level BETWEEN 1 AND 12),
  genre            TEXT NOT NULL,
  passage_type     TEXT NOT NULL CHECK (passage_type IN ('SHORT', 'LONG')),
  title            TEXT NOT NULL DEFAULT '',
  content_text     TEXT NOT NULL,
  word_count       INTEGER NOT NULL DEFAULT 0,
  readability_fk   NUMERIC,
  target_word_ids  JSONB NOT NULL DEFAULT '[]'::jsonb,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected')),
  reject_reason    TEXT,
  model            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reading_passages_pick_idx
  ON reading_passages (grade_level, passage_type, status);

CREATE TABLE IF NOT EXISTS reading_questions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  passage_id       UUID NOT NULL REFERENCES reading_passages(id) ON DELETE CASCADE,
  question_number  INTEGER NOT NULL DEFAULT 1,
  question_type    TEXT NOT NULL,
  prompt           TEXT NOT NULL,
  options          JSONB NOT NULL,
  correct_index    INTEGER NOT NULL CHECK (correct_index BETWEEN 0 AND 3),
  explanation_en   TEXT NOT NULL DEFAULT '',
  explanation_ko   TEXT NOT NULL DEFAULT '',
  target_word_id   TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reading_questions_passage_idx
  ON reading_questions (passage_id, question_number);

-- Per-student records (tenant-scoped).
CREATE TABLE IF NOT EXISTS reading_attempts (
  id                    BIGSERIAL PRIMARY KEY,
  tenant_id             TEXT NOT NULL,
  student_id            TEXT NOT NULL,
  class_id              TEXT,
  quest_date            DATE NOT NULL,
  set_index             INTEGER NOT NULL DEFAULT 1,
  attempt_index         INTEGER NOT NULL DEFAULT 1,
  mode                  TEXT NOT NULL CHECK (mode IN ('SPRINT', 'DEEP')),
  content_grade         INTEGER,
  passage_ids           JSONB NOT NULL DEFAULT '[]'::jsonb,
  answers               JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_count         INTEGER NOT NULL DEFAULT 0,
  total_count           INTEGER NOT NULL DEFAULT 0,
  score                 NUMERIC NOT NULL DEFAULT 0,
  passed                BOOLEAN NOT NULL DEFAULT false,
  xp_delta              NUMERIC,
  reading_level_before  NUMERIC,
  reading_level_after   NUMERIC,
  duration_ms           INTEGER,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reading_attempts_student_date_idx
  ON reading_attempts (tenant_id, student_id, quest_date DESC);
CREATE INDEX IF NOT EXISTS reading_attempts_class_date_idx
  ON reading_attempts (tenant_id, class_id, quest_date DESC);

CREATE TABLE IF NOT EXISTS reading_student_passages (
  tenant_id   TEXT NOT NULL,
  student_id  TEXT NOT NULL,
  passage_id  UUID NOT NULL REFERENCES reading_passages(id) ON DELETE CASCADE,
  seen_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id, passage_id)
);

-- Server-issued set waiting for submit (answers never sent to the client).
CREATE TABLE IF NOT EXISTS reading_active_sets (
  tenant_id    TEXT NOT NULL,
  student_id   TEXT NOT NULL,
  quest_date   DATE NOT NULL,
  mode         TEXT NOT NULL,
  content_grade INTEGER,
  payload      JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id)
);

ALTER TABLE reading_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE reading_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE reading_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE reading_student_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE reading_active_sets ENABLE ROW LEVEL SECURITY;

-- Hidden skill levels (content difficulty only; never changed by promotion/demotion).
ALTER TABLE vocab_student_state
  ADD COLUMN IF NOT EXISTS vocab_level NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS reading_level NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS reading_placement_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS skill_day_anchor TEXT;

COMMENT ON COLUMN vocab_student_state.skill_day_anchor IS 'JSON {d, v, r}: skill levels at the start of quest day d (caps daily change at ±0.5)';
COMMENT ON COLUMN vocab_student_state.vocab_level IS 'Hidden vocab content level 1.0–12.9 (word grade = floor)';
COMMENT ON COLUMN vocab_student_state.reading_level IS 'Hidden reading content level 1.0–12.9 (passage grade = floor)';

-- Shared daily slots: sessions_completed counts both types.
ALTER TABLE vocab_daily_progress
  ADD COLUMN IF NOT EXISTS vocab_sets_completed INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reading_sets_completed INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reading_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS combo_day_awarded BOOLEAN NOT NULL DEFAULT false;

-- Existing passed sets were all vocab.
UPDATE vocab_daily_progress
   SET vocab_sets_completed = COALESCE(sessions_completed, 0)
 WHERE vocab_sets_completed = 0 AND COALESCE(sessions_completed, 0) > 0;

ALTER TABLE vocab_class_settings
  ADD COLUMN IF NOT EXISTS reading_enabled BOOLEAN NOT NULL DEFAULT false;

-- Backfill: vocab_level = current content grade (hidden tiers reuse the Ascendant–Legend pool), reading_level provisional = vocab_level.
UPDATE vocab_student_state
   SET vocab_level = LEAST(12, GREATEST(1, COALESCE(grade_level, 6)))::numeric
 WHERE vocab_level IS NULL AND placement_at IS NOT NULL;

UPDATE vocab_student_state
   SET reading_level = vocab_level
 WHERE reading_level IS NULL AND vocab_level IS NOT NULL;
