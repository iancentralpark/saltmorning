-- Pets become living companions: buy an egg, hatch it by studying, feed it to level up (Lv 1-20) and evolve through 5 stages.
ALTER TABLE game_items DROP CONSTRAINT IF EXISTS game_items_type_check;
ALTER TABLE game_items ADD CONSTRAINT game_items_type_check
  CHECK (type IN ('FURNITURE', 'WALL', 'ROOM', 'WAND', 'PET', 'CLOTHING', 'HAT', 'BACK', 'EGG', 'FOOD'));

CREATE TABLE IF NOT EXISTS game_pets (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   TEXT NOT NULL,
  student_id  TEXT NOT NULL,
  species     TEXT NOT NULL,
  nickname    TEXT,
  xp          INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  level       INTEGER NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 20),
  hatched_at  TIMESTAMPTZ,
  fed_date    DATE,
  fed_today   INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, student_id, species)
);
CREATE INDEX IF NOT EXISTS game_pets_student_idx ON game_pets (tenant_id, student_id);
ALTER TABLE game_pets ENABLE ROW LEVEL SECURITY;

ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS active_pet_id UUID;

INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, sort_order) VALUES
  ('egg_frog',    'EGG', 'Frog Egg',    6,  'COMMON', '/img/magic/pet/evo/egg_frog.webp',    0, 1),
  ('egg_hamster', 'EGG', 'Hamster Egg', 6,  'COMMON', '/img/magic/pet/evo/egg_hamster.webp', 0, 2),
  ('egg_owl',     'EGG', 'Owl Egg',     8,  'COMMON', '/img/magic/pet/evo/egg_owl.webp',     0, 3),
  ('egg_cat',     'EGG', 'Cat Egg',     8,  'COMMON', '/img/magic/pet/evo/egg_cat.webp',     0, 4),
  ('egg_bunny',   'EGG', 'Bunny Egg',   8,  'COMMON', '/img/magic/pet/evo/egg_bunny.webp',   0, 5),
  ('egg_penguin', 'EGG', 'Penguin Egg', 10, 'COMMON', '/img/magic/pet/evo/egg_penguin.webp', 0, 6),
  ('egg_slime',   'EGG', 'Slime Egg',   16, 'RARE',   '/img/magic/pet/evo/egg_slime.webp',   0, 7),
  ('egg_panda',   'EGG', 'Panda Egg',   18, 'RARE',   '/img/magic/pet/evo/egg_panda.webp',   0, 8),
  ('egg_fox',     'EGG', 'Fox Egg',     20, 'RARE',   '/img/magic/pet/evo/egg_fox.webp',     0, 9),
  ('egg_dragon',  'EGG', 'Dragon Egg',  36, 'EPIC',   '/img/magic/pet/evo/egg_dragon.webp',  0, 10),
  ('food_cookie', 'FOOD', 'Star Cookie',     1, 'COMMON', '/img/magic/pet/food_cookie.webp', 0, 1),
  ('food_pie',    'FOOD', 'Berry Pie',       2, 'COMMON', '/img/magic/pet/food_pie.webp',    0, 2),
  ('food_feast',  'FOOD', 'Royal Feast',     4, 'RARE',   '/img/magic/pet/food_feast.webp',  0, 3)
ON CONFLICT (id) DO NOTHING;

UPDATE game_items SET is_active = false WHERE type = 'PET';

-- Pets bought before this update arrive already hatched at stage 2 (the art they already know).
INSERT INTO game_pets (tenant_id, student_id, species, xp, level, hatched_at)
SELECT g.tenant_id, g.student_id, substring(g.item_id from 5), 105, 4, now()
FROM game_inventory g
WHERE g.item_id IN ('pet_frog', 'pet_owl', 'pet_cat', 'pet_bunny', 'pet_fox', 'pet_dragon')
ON CONFLICT (tenant_id, student_id, species) DO NOTHING;

UPDATE game_profiles p SET active_pet_id = gp.id, equipped_pet_inv = NULL
FROM game_inventory g, game_pets gp
WHERE p.equipped_pet_inv = g.id AND gp.tenant_id = g.tenant_id AND gp.student_id = g.student_id
  AND gp.species = substring(g.item_id from 5);

CREATE OR REPLACE FUNCTION public.game_buy_item(p_tenant text, p_student text, p_class text, p_item text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  IF v_item.type IN ('WAND', 'PET', 'ROOM', 'HAT', 'BACK', 'EGG') AND EXISTS (
    SELECT 1 FROM game_inventory WHERE tenant_id = p_tenant AND student_id = p_student AND item_id = p_item
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_OWNED');
  END IF;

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
$function$;
REVOKE ALL ON FUNCTION public.game_buy_item(text, text, text, text) FROM PUBLIC, anon, authenticated;
