-- Magic Academy: Magic Room (housing) + Magic Duel (async PVP).

CREATE TABLE IF NOT EXISTS game_items (
  id            TEXT PRIMARY KEY,
  type          TEXT NOT NULL CHECK (type IN ('FURNITURE', 'WALL', 'ROOM', 'WAND', 'PET', 'CLOTHING')),
  name          TEXT NOT NULL,
  price         INTEGER NOT NULL CHECK (price >= 0),
  rarity        TEXT NOT NULL DEFAULT 'COMMON' CHECK (rarity IN ('COMMON', 'RARE', 'EPIC')),
  image_url     TEXT NOT NULL,
  combat_power  INTEGER NOT NULL DEFAULT 0,
  width         INTEGER NOT NULL DEFAULT 1 CHECK (width BETWEEN 1 AND 6),
  height        INTEGER NOT NULL DEFAULT 1 CHECK (height BETWEEN 1 AND 6),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- buff_state: none → pending (lost a duel) → active (cleared a Reading set) → none (used in a duel).
CREATE TABLE IF NOT EXISTS game_profiles (
  tenant_id          TEXT NOT NULL,
  student_id         TEXT NOT NULL,
  trophies           INTEGER NOT NULL DEFAULT 1000 CHECK (trophies >= 0),
  wins               INTEGER NOT NULL DEFAULT 0,
  losses             INTEGER NOT NULL DEFAULT 0,
  buff_state         TEXT NOT NULL DEFAULT 'none' CHECK (buff_state IN ('none', 'pending', 'active')),
  buff_updated_at    TIMESTAMPTZ,
  equipped_wand_inv  UUID,
  equipped_pet_inv   UUID,
  room_bg_inv        UUID,
  duels_date         DATE,
  duels_today        INTEGER NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id)
);
CREATE INDEX IF NOT EXISTS game_profiles_trophies_idx ON game_profiles (tenant_id, trophies);

CREATE TABLE IF NOT EXISTS game_inventory (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    TEXT NOT NULL,
  student_id   TEXT NOT NULL,
  item_id      TEXT NOT NULL REFERENCES game_items(id),
  price_paid   INTEGER NOT NULL DEFAULT 0,
  is_placed    BOOLEAN NOT NULL DEFAULT false,
  grid_x       INTEGER,
  grid_y       INTEGER,
  grid_z       INTEGER,
  flipped      BOOLEAN NOT NULL DEFAULT false,
  acquired_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_inventory_owner_idx ON game_inventory (tenant_id, student_id);

CREATE TABLE IF NOT EXISTS game_pvp_matches (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               TEXT NOT NULL,
  attacker_id             TEXT NOT NULL,
  defender_id             TEXT,
  defender_is_bot         BOOLEAN NOT NULL DEFAULT false,
  winner_id               TEXT,
  attacker_won            BOOLEAN NOT NULL,
  attacker_trophy_change  INTEGER NOT NULL DEFAULT 0,
  defender_trophy_change  INTEGER NOT NULL DEFAULT 0,
  attacker_power          NUMERIC,
  defender_power          NUMERIC,
  buff_used               BOOLEAN NOT NULL DEFAULT false,
  battle_log              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_pvp_attacker_idx ON game_pvp_matches (tenant_id, attacker_id, created_at DESC);
CREATE INDEX IF NOT EXISTS game_pvp_defender_idx ON game_pvp_matches (tenant_id, defender_id, created_at DESC);

ALTER TABLE game_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE game_pvp_matches ENABLE ROW LEVEL SECURITY;

-- Atomic purchase: lock the balance row, refuse if short, then charge + log + grant in one transaction.
CREATE OR REPLACE FUNCTION game_buy_item(p_tenant TEXT, p_student TEXT, p_class TEXT, p_item TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item game_items%ROWTYPE;
  v_balance NUMERIC;
  v_new NUMERIC;
  v_inv UUID;
BEGIN
  SELECT * INTO v_item FROM game_items WHERE id = p_item AND is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_ITEM');
  END IF;

  SELECT balance INTO v_balance FROM dollar_balances WHERE student_id = p_student FOR UPDATE;
  v_balance := COALESCE(v_balance, 0);
  IF v_balance < v_item.price THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_ENOUGH', 'balance', v_balance, 'price', v_item.price);
  END IF;

  v_new := v_balance - v_item.price;
  IF v_item.price > 0 THEN
    UPDATE dollar_balances SET balance = v_new, updated_at = now() WHERE student_id = p_student;
    INSERT INTO dollar_transactions (class_id, student_id, amount, new_balance, reason)
    VALUES (p_class, p_student, -v_item.price, v_new, 'Magic Shop: ' || v_item.name);
  END IF;

  INSERT INTO game_inventory (tenant_id, student_id, item_id, price_paid)
  VALUES (p_tenant, p_student, p_item, v_item.price)
  RETURNING id INTO v_inv;

  RETURN jsonb_build_object('ok', true, 'inventoryId', v_inv, 'balance', v_new, 'price', v_item.price);
END;
$$;

REVOKE ALL ON FUNCTION game_buy_item(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION game_buy_item(TEXT, TEXT, TEXT, TEXT) TO service_role;
