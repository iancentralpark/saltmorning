-- Novel-Linked Cross-Curricular Project Workbooks
-- Stores generated multi-article project workbooks linked to debrief_books.

CREATE TABLE IF NOT EXISTS salt_morning.novel_project_workbooks (
  id           TEXT PRIMARY KEY,
  book_id      TEXT NOT NULL REFERENCES salt_morning.debrief_books(id) ON DELETE CASCADE,
  title        TEXT NOT NULL DEFAULT '',
  subject_tag  TEXT NOT NULL DEFAULT '',
  accent_color TEXT NOT NULL DEFAULT '#1E3A5F',
  config       JSONB NOT NULL DEFAULT '{}'::jsonb,
  proposal     JSONB NOT NULL DEFAULT '{}'::jsonb,
  workbook     JSONB NOT NULL DEFAULT '{}'::jsonb,
  status       TEXT NOT NULL DEFAULT 'running',
  progress     INTEGER NOT NULL DEFAULT 0,
  step_label   TEXT NOT NULL DEFAULT '',
  error        TEXT,
  created_by   TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sm_novel_project_workbooks_book_idx
  ON salt_morning.novel_project_workbooks (book_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS sm_novel_project_workbooks_updated_idx
  ON salt_morning.novel_project_workbooks (updated_at DESC);
