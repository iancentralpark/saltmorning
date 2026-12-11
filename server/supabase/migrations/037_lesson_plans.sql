-- Lesson Plan Generator: AI-assisted daily lesson plans (Novel Study / Non-fiction / Grammar).
-- Sources = uploaded PDFs (novel + novel-study workbook) whose extracted text feeds Gemini.
-- Plans = one row per class session, editable after generation, placed on the class calendar.

CREATE TABLE IF NOT EXISTS lesson_plan_sources (
  id             TEXT PRIMARY KEY,
  class_id       TEXT NOT NULL REFERENCES classes(id) ON UPDATE CASCADE,
  textbook_id    TEXT REFERENCES class_textbooks(textbook_id) ON DELETE CASCADE,
  kind           TEXT NOT NULL DEFAULT 'novel',
  file_name      TEXT NOT NULL DEFAULT '',
  char_count     INTEGER NOT NULL DEFAULT 0,
  extracted_text TEXT NOT NULL DEFAULT '',
    10|  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT lesson_plan_sources_kind_check CHECK (kind IN ('novel', 'workbook'))
);

CREATE INDEX IF NOT EXISTS lesson_plan_sources_class_textbook_idx
  ON lesson_plan_sources (class_id, textbook_id);

CREATE TABLE IF NOT EXISTS lesson_plans (
  id                   TEXT PRIMARY KEY,
  class_id             TEXT NOT NULL REFERENCES classes(id) ON UPDATE CASCADE,
    20|  textbook_id          TEXT REFERENCES class_textbooks(textbook_id) ON DELETE CASCADE,
  session_type        TEXT NOT NULL DEFAULT 'Novel',
  sequence_order       INTEGER NOT NULL DEFAULT 0,
  planned_date         DATE,
  status               TEXT NOT NULL DEFAULT 'planned',
  novel_title          TEXT NOT NULL DEFAULT '',
  ar_level             TEXT NOT NULL DEFAULT '',
  grade                TEXT NOT NULL DEFAULT '',
  teacher_name         TEXT NOT NULL DEFAULT '',
  timeline_label       TEXT NOT NULL DEFAULT '',
    30|  chapter_range        TEXT NOT NULL DEFAULT '',
  materials            JSONB NOT NULL DEFAULT '[]',
  learning_objective   TEXT NOT NULL DEFAULT '',
  pre_reading          TEXT NOT NULL DEFAULT '',
  procedure_steps      JSONB NOT NULL DEFAULT '[]',
  discussion_questions JSONB NOT NULL DEFAULT '[]',
  assessment           TEXT NOT NULL DEFAULT '',
  homework             TEXT NOT NULL DEFAULT '',
  notes                TEXT NOT NULL DEFAULT '',
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    40|  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT lesson_plans_status_check CHECK (status IN ('planned', 'done', 'incomplete', 'skipped'))
);

CREATE INDEX IF NOT EXISTS lesson_plans_class_textbook_idx
  ON lesson_plans (class_id, textbook_id, sequence_order);
CREATE INDEX IF NOT EXISTS lesson_plans_class_date_idx
  ON lesson_plans (class_id, planned_date);

DROP TRIGGER IF EXISTS lesson_plans_updated_at ON lesson_plans;
CREATE TRIGGER lesson_plans_updated_at
    50|  BEFORE UPDATE ON lesson_plans
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE lesson_plan_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE lesson_plans ENABLE ROW LEVEL SECURITY;
