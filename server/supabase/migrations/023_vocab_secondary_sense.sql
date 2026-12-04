-- Secondary / alternate sense for harder Placement items (polysemy).
-- Used by synonym / antonym / secondaryMeaning / senseCloze question types.

ALTER TABLE vocab_words
  ADD COLUMN IF NOT EXISTS secondary_definition TEXT,
  ADD COLUMN IF NOT EXISTS secondary_korean TEXT,
  ADD COLUMN IF NOT EXISTS secondary_example TEXT,
  ADD COLUMN IF NOT EXISTS secondary_cloze TEXT;

COMMENT ON COLUMN vocab_words.secondary_definition IS
  'Alternate English sense (polysemy) for Placement secondaryMeaning / senseCloze items';
COMMENT ON COLUMN vocab_words.secondary_cloze IS
  'Cloze prompt targeting the secondary sense; must blank the headword';
