-- Teacher-granted extra Vocab sets for a given Pacific day (on top of class max_daily_sessions).
ALTER TABLE vocab_daily_progress
  ADD COLUMN IF NOT EXISTS extra_sessions_granted INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN vocab_daily_progress.extra_sessions_granted IS
  'Extra sets a teacher granted for this student on this quest_date (added to class max_daily_sessions).';
