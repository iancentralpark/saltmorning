-- Saved grammar-textbook units and per-unit curriculum edits.
CREATE TABLE IF NOT EXISTS salt_morning.grammar_textbook_units (
  unit_number INTEGER PRIMARY KEY,
  curriculum JSONB,
  document JSONB,
  warnings JSONB,
  pages JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
