-- Per daily-test submit log for teacher monitoring (score, restudy, promo delta).
CREATE TABLE IF NOT EXISTS vocab_test_attempts (
  id                    BIGSERIAL PRIMARY KEY,
  student_id            TEXT NOT NULL REFERENCES students(id) ON UPDATE CASCADE,
  class_id              TEXT,
  quest_date            DATE NOT NULL,
  attempt_index         INTEGER NOT NULL,
  set_index             INTEGER NOT NULL DEFAULT 1,
  correct_count         INTEGER NOT NULL DEFAULT 0,
  total_count           INTEGER NOT NULL DEFAULT 0,
  score                 NUMERIC NOT NULL DEFAULT 0,
  passed                BOOLEAN NOT NULL DEFAULT false,
  is_restudy_retest     BOOLEAN NOT NULL DEFAULT false,
  restudy_word_count    INTEGER NOT NULL DEFAULT 0,
  promotion_delta       NUMERIC,
  promotion_score_after NUMERIC,
  sessions_after        INTEGER,
  answers               JSONB,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vocab_test_attempts_student_date_idx
  ON vocab_test_attempts (student_id, quest_date DESC, attempt_index ASC);

CREATE INDEX IF NOT EXISTS vocab_test_attempts_class_date_idx
  ON vocab_test_attempts (class_id, quest_date DESC);

ALTER TABLE vocab_test_attempts ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE vocab_test_attempts IS
  'One row per daily-test submit: first try or restudy retest, with promotion score delta';
