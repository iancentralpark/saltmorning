-- Marks words that have been through hard-type enrichment (secondary sense + syn/ant fill).
-- Empty secondary_definition after enrichment means the word is treated as monosemous.

ALTER TABLE vocab_words
  ADD COLUMN IF NOT EXISTS hard_types_enriched_at TIMESTAMPTZ;

COMMENT ON COLUMN vocab_words.hard_types_enriched_at IS
  'When secondary sense / synonym / antonym enrichment last ran for this row';
