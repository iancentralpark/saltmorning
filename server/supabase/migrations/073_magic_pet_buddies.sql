-- Up to 3 pets can walk with a student. The first stays in active_pet_id (duels, quests,
-- older clients); the 2nd and 3rd live here.
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS active_pet_ids uuid[] NOT NULL DEFAULT '{}';
