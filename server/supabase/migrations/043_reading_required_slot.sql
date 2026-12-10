-- Reading Booster classes: the last daily slot is reserved for Reading until 1 Reading set is cleared
-- (Vocab reopens after 2 failed Reading tries that day). Teachers can turn the rule off per class.
ALTER TABLE vocab_class_settings
  ADD COLUMN IF NOT EXISTS reading_required BOOLEAN NOT NULL DEFAULT true;
