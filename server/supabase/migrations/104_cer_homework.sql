-- CER homework: one short passage and one Claim / Evidence / Reasoning
-- set per item. A set is drafted, then assigned to every enrolled student.

CREATE TABLE IF NOT EXISTS cer_homework_sets (
  id               TEXT PRIMARY KEY,
  teacher_persona  TEXT NOT NULL DEFAULT 'mrpark',
  class_id         TEXT NOT NULL,
  title            TEXT NOT NULL DEFAULT '',
  topic            TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'draft',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  assigned_at      TIMESTAMPTZ,
  CONSTRAINT cer_homework_sets_status_check CHECK (status IN ('draft', 'assigned')),
  CONSTRAINT cer_homework_sets_persona_check CHECK (teacher_persona IN ('mrpark', 'brooks'))
);

CREATE INDEX IF NOT EXISTS cer_homework_sets_persona_created_idx
  ON cer_homework_sets (teacher_persona, created_at DESC);

CREATE INDEX IF NOT EXISTS cer_homework_sets_class_idx
  ON cer_homework_sets (class_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cer_homework_items (
  id             TEXT PRIMARY KEY,
  set_id         TEXT NOT NULL REFERENCES cer_homework_sets(id) ON DELETE CASCADE,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  passage        TEXT NOT NULL DEFAULT '',
  prompt         TEXT NOT NULL DEFAULT '',
  key_claim      TEXT NOT NULL DEFAULT '',
  key_evidence   TEXT NOT NULL DEFAULT '',
  key_reasoning  TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS cer_homework_items_set_idx
  ON cer_homework_items (set_id, sort_order);

CREATE TABLE IF NOT EXISTS cer_homework_submissions (
  id               TEXT PRIMARY KEY,
  set_id           TEXT NOT NULL REFERENCES cer_homework_sets(id) ON DELETE CASCADE,
  student_id       TEXT NOT NULL,
  class_id         TEXT NOT NULL,
  teacher_persona  TEXT NOT NULL DEFAULT 'mrpark',
  status           TEXT NOT NULL DEFAULT 'assigned',
  score            INTEGER NOT NULL DEFAULT 0,
  max_score        INTEGER NOT NULL DEFAULT 0,
  assigned_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  graded_at        TIMESTAMPTZ,
  CONSTRAINT cer_homework_submissions_status_check CHECK (status IN ('assigned', 'graded')),
  CONSTRAINT cer_homework_submissions_persona_check CHECK (teacher_persona IN ('mrpark', 'brooks')),
  CONSTRAINT cer_homework_submissions_once UNIQUE (set_id, student_id)
);

CREATE INDEX IF NOT EXISTS cer_homework_submissions_student_idx
  ON cer_homework_submissions (student_id, status, assigned_at DESC);

CREATE INDEX IF NOT EXISTS cer_homework_submissions_set_idx
  ON cer_homework_submissions (set_id, status);

CREATE TABLE IF NOT EXISTS cer_homework_answers (
  id                  TEXT PRIMARY KEY,
  submission_id       TEXT NOT NULL REFERENCES cer_homework_submissions(id) ON DELETE CASCADE,
  item_id             TEXT NOT NULL REFERENCES cer_homework_items(id) ON DELETE CASCADE,
  claim               TEXT NOT NULL DEFAULT '',
  evidence            TEXT NOT NULL DEFAULT '',
  reasoning           TEXT NOT NULL DEFAULT '',
  claim_score         SMALLINT NOT NULL DEFAULT 0,
  evidence_score      SMALLINT NOT NULL DEFAULT 0,
  reasoning_score     SMALLINT NOT NULL DEFAULT 0,
  claim_feedback      TEXT NOT NULL DEFAULT '',
  evidence_feedback   TEXT NOT NULL DEFAULT '',
  reasoning_feedback  TEXT NOT NULL DEFAULT '',
  CONSTRAINT cer_homework_answers_once UNIQUE (submission_id, item_id),
  CONSTRAINT cer_homework_answers_claim_score_check CHECK (claim_score BETWEEN 0 AND 2),
  CONSTRAINT cer_homework_answers_evidence_score_check CHECK (evidence_score BETWEEN 0 AND 2),
  CONSTRAINT cer_homework_answers_reasoning_score_check CHECK (reasoning_score BETWEEN 0 AND 2)
);

CREATE INDEX IF NOT EXISTS cer_homework_answers_submission_idx
  ON cer_homework_answers (submission_id);

ALTER TABLE cer_homework_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE cer_homework_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE cer_homework_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cer_homework_answers ENABLE ROW LEVEL SECURITY;
