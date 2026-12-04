-- Extra reading homework: a teacher uploads a book PDF, questions are
-- stored per chapter (or a short-chapter group), then assigned to students.

CREATE TABLE IF NOT EXISTS book_homework_books (
  id               TEXT PRIMARY KEY,
  teacher_persona  TEXT NOT NULL DEFAULT 'mrpark',
  title            TEXT NOT NULL DEFAULT '',
  file_name        TEXT NOT NULL DEFAULT '',
  char_count       INTEGER NOT NULL DEFAULT 0,
  split_note       TEXT NOT NULL DEFAULT '',
  extracted_text   TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT book_homework_books_persona_check CHECK (teacher_persona IN ('mrpark', 'brooks'))
);

CREATE INDEX IF NOT EXISTS book_homework_books_persona_created_idx
  ON book_homework_books (teacher_persona, created_at DESC);

CREATE TABLE IF NOT EXISTS book_homework_units (
  id               TEXT PRIMARY KEY,
  book_id          TEXT NOT NULL REFERENCES book_homework_books(id) ON DELETE CASCADE,
  sort_order       INTEGER NOT NULL DEFAULT 0,
  title            TEXT NOT NULL DEFAULT '',
  excerpt          TEXT NOT NULL DEFAULT '',
  char_count       INTEGER NOT NULL DEFAULT 0,
  question_status  TEXT NOT NULL DEFAULT 'pending',
  question_error   TEXT NOT NULL DEFAULT '',
  CONSTRAINT book_homework_units_status_check CHECK (question_status IN ('pending', 'ready', 'failed'))
);

CREATE INDEX IF NOT EXISTS book_homework_units_book_idx
  ON book_homework_units (book_id, sort_order);

CREATE TABLE IF NOT EXISTS book_homework_questions (
  id           TEXT PRIMARY KEY,
  unit_id      TEXT NOT NULL REFERENCES book_homework_units(id) ON DELETE CASCADE,
  book_id      TEXT NOT NULL REFERENCES book_homework_books(id) ON DELETE CASCADE,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  kind         TEXT NOT NULL,
  prompt       TEXT NOT NULL DEFAULT '',
  choices      JSONB NOT NULL DEFAULT '[]'::jsonb,
  answer_key   TEXT NOT NULL DEFAULT '',
  points       INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT book_homework_questions_kind_check CHECK (kind IN ('mc', 'short', 'long'))
);

CREATE INDEX IF NOT EXISTS book_homework_questions_unit_idx
  ON book_homework_questions (unit_id, sort_order);

CREATE TABLE IF NOT EXISTS book_homework_assignments (
  id               TEXT PRIMARY KEY,
  book_id          TEXT NOT NULL REFERENCES book_homework_books(id) ON DELETE CASCADE,
  unit_id          TEXT NOT NULL REFERENCES book_homework_units(id) ON DELETE CASCADE,
  student_id       TEXT NOT NULL,
  class_id         TEXT NOT NULL,
  teacher_persona  TEXT NOT NULL DEFAULT 'mrpark',
  status           TEXT NOT NULL DEFAULT 'assigned',
  score            NUMERIC(6,1) NOT NULL DEFAULT 0,
  max_score        NUMERIC(6,1) NOT NULL DEFAULT 0,
  assigned_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  graded_at        TIMESTAMPTZ,
  CONSTRAINT book_homework_assignments_status_check CHECK (status IN ('assigned', 'graded')),
  CONSTRAINT book_homework_assignments_persona_check CHECK (teacher_persona IN ('mrpark', 'brooks'))
);

CREATE INDEX IF NOT EXISTS book_homework_assignments_student_idx
  ON book_homework_assignments (student_id, status, assigned_at DESC);

CREATE INDEX IF NOT EXISTS book_homework_assignments_book_idx
  ON book_homework_assignments (book_id, assigned_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS book_homework_assignments_open_uidx
  ON book_homework_assignments (unit_id, student_id)
  WHERE status = 'assigned';

CREATE TABLE IF NOT EXISTS book_homework_answers (
  id              TEXT PRIMARY KEY,
  assignment_id   TEXT NOT NULL REFERENCES book_homework_assignments(id) ON DELETE CASCADE,
  question_id     TEXT NOT NULL REFERENCES book_homework_questions(id) ON DELETE CASCADE,
  response        TEXT NOT NULL DEFAULT '',
  score           NUMERIC(6,1) NOT NULL DEFAULT 0,
  max_score       NUMERIC(6,1) NOT NULL DEFAULT 0,
  feedback        TEXT NOT NULL DEFAULT '',
  CONSTRAINT book_homework_answers_once UNIQUE (assignment_id, question_id)
);

CREATE INDEX IF NOT EXISTS book_homework_answers_assignment_idx
  ON book_homework_answers (assignment_id);

ALTER TABLE book_homework_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE book_homework_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE book_homework_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE book_homework_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE book_homework_answers ENABLE ROW LEVEL SECURITY;
