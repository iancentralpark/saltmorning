-- Magic Academy is opt-in per class (teacher toggles it in the Vocab admin).
ALTER TABLE vocab_class_settings
  ADD COLUMN IF NOT EXISTS game_enabled BOOLEAN NOT NULL DEFAULT false;
