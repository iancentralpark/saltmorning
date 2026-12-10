-- Monthly duel seasons: trophies soft-reset toward 1000 when a new month starts; final results are kept for badges / rewards.
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS season_key TEXT;
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS season_peak INTEGER;

CREATE TABLE IF NOT EXISTS game_seasons (
  tenant_id   TEXT NOT NULL,
  season_key  TEXT NOT NULL,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, season_key)
);
ALTER TABLE game_seasons ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS game_season_results (
  tenant_id   TEXT NOT NULL,
  student_id  TEXT NOT NULL,
  season_key  TEXT NOT NULL,
  trophies    INTEGER NOT NULL,
  peak        INTEGER NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id, season_key)
);
ALTER TABLE game_season_results ENABLE ROW LEVEL SECURITY;

-- The first season starts now without a reset.
INSERT INTO game_seasons (tenant_id, season_key)
SELECT DISTINCT tenant_id, '2026-10' FROM game_profiles
ON CONFLICT DO NOTHING;
UPDATE game_profiles SET season_key = '2026-10', season_peak = trophies WHERE season_key IS NULL;

-- Idempotent: only the first caller for a new season archives results and resets trophies (all in one transaction).
CREATE OR REPLACE FUNCTION game_season_rollover(p_tenant TEXT, p_season TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  prev TEXT;
BEGIN
  SELECT season_key INTO prev FROM game_seasons WHERE tenant_id = p_tenant ORDER BY season_key DESC LIMIT 1;
  IF prev IS NOT NULL AND p_season <= prev THEN
    RETURN FALSE;
  END IF;
  INSERT INTO game_seasons (tenant_id, season_key) VALUES (p_tenant, p_season) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  IF prev IS NOT NULL THEN
    INSERT INTO game_season_results (tenant_id, student_id, season_key, trophies, peak)
    SELECT tenant_id, student_id, prev, trophies, GREATEST(COALESCE(season_peak, trophies), trophies)
    FROM game_profiles WHERE tenant_id = p_tenant
    ON CONFLICT DO NOTHING;
  END IF;
  UPDATE game_profiles
     SET trophies = 1000 + (trophies - 1000) / 2,
         season_peak = 1000 + (trophies - 1000) / 2,
         season_key = p_season,
         updated_at = now()
   WHERE tenant_id = p_tenant AND season_key IS DISTINCT FROM p_season;
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION game_season_rollover(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
