-- TNT Dice: saved question decks + question bank with categories

CREATE TABLE IF NOT EXISTS tnt_decks (
  id          TEXT PRIMARY KEY,
  class_id    TEXT NOT NULL REFERENCES classes(id) ON UPDATE CASCADE,
  name        TEXT NOT NULL DEFAULT '',
  meta        JSONB NOT NULL DEFAULT '{}'::jsonb,
  questions   JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tnt_decks_class_idx
  ON tnt_decks (class_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS tnt_bank_categories (
  id          TEXT PRIMARY KEY,
  class_id    TEXT NOT NULL REFERENCES classes(id) ON UPDATE CASCADE,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (class_id, name)
);

CREATE INDEX IF NOT EXISTS tnt_bank_categories_class_idx
  ON tnt_bank_categories (class_id, name);

CREATE TABLE IF NOT EXISTS tnt_bank_questions (
  id            TEXT PRIMARY KEY,
  class_id      TEXT NOT NULL REFERENCES classes(id) ON UPDATE CASCADE,
  category_id   TEXT REFERENCES tnt_bank_categories(id) ON DELETE SET NULL,
  category_name TEXT NOT NULL DEFAULT '',
  prompt        TEXT NOT NULL DEFAULT '',
  choices       JSONB NOT NULL DEFAULT '[]'::jsonb,
  answer        TEXT NOT NULL DEFAULT '',
  explanation   TEXT NOT NULL DEFAULT '',
  focus         TEXT NOT NULL DEFAULT '',
  grade         INTEGER,
  difficulty    TEXT NOT NULL DEFAULT '',
  chapter       TEXT NOT NULL DEFAULT '',
  source_title  TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tnt_bank_questions_class_idx
  ON tnt_bank_questions (class_id, created_at DESC);

CREATE INDEX IF NOT EXISTS tnt_bank_questions_category_idx
  ON tnt_bank_questions (class_id, category_id);
