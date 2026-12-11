-- Quiz duels: hero level (study XP + battle XP), limited hero changes, server-held battle sessions.
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS battle_xp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS last_win_date DATE;
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS hero_changes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS hero_changed_at TIMESTAMPTZ;

-- One live quiz duel per student; state holds questions (with answers), HP, turns. Never sent to the client raw.
CREATE TABLE IF NOT EXISTS game_battles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   TEXT NOT NULL,
  student_id  TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done')),
  version     INTEGER NOT NULL DEFAULT 0,
  state       JSONB NOT NULL DEFAULT '{}'::jsonb,
  match_id    UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_battles_owner_idx ON game_battles (tenant_id, student_id, status, created_at DESC);
ALTER TABLE game_battles ENABLE ROW LEVEL SECURITY;
