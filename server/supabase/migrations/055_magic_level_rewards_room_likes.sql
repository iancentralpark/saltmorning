-- Level-up chests (only levels reached after this launches) and daily ❤️ likes on classmates' rooms.
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS level_rewarded INTEGER;

CREATE TABLE IF NOT EXISTS game_room_likes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   TEXT NOT NULL,
  owner_id    TEXT NOT NULL,
  liker_id    TEXT NOT NULL,
  day         DATE NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, owner_id, liker_id, day)
);
CREATE INDEX IF NOT EXISTS game_room_likes_owner_idx ON game_room_likes (tenant_id, owner_id, created_at DESC);
ALTER TABLE game_room_likes ENABLE ROW LEVEL SECURITY;
