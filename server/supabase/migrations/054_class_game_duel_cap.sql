-- Teacher-set daily duel limit per class (Magic Academy).
ALTER TABLE vocab_class_settings
  ADD COLUMN IF NOT EXISTS game_duels_per_day INTEGER NOT NULL DEFAULT 5
  CHECK (game_duels_per_day BETWEEN 1 AND 10);
