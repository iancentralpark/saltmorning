-- TNT Dice Challenge: uploaded novel PDFs whose extracted text feeds Claude question generation.

CREATE TABLE IF NOT EXISTS tnt_sources (
  id             TEXT PRIMARY KEY,
  class_id       TEXT NOT NULL REFERENCES classes(id) ON UPDATE CASCADE,
  title          TEXT NOT NULL DEFAULT '',
  file_name      TEXT NOT NULL DEFAULT '',
  char_count     INTEGER NOT NULL DEFAULT 0,
  extracted_text TEXT NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tnt_sources_class_idx
  ON tnt_sources (class_id, created_at DESC);
