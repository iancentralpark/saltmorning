-- The pet that joins the next duel. Walking buddies stay in active_pet_id / active_pet_ids.
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS duel_pet_id UUID;
