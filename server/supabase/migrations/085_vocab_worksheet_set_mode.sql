-- Allow a mixed 20-question vocab set (multiple choice, story, and example sentences).

ALTER TABLE vocab_worksheets DROP CONSTRAINT IF EXISTS vocab_worksheets_mode_check;
ALTER TABLE vocab_worksheets
  ADD CONSTRAINT vocab_worksheets_mode_check CHECK (mode IN ('context', 'story', 'set'));
