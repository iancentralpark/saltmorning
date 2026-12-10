-- Pets 2.0: eggs hatch on a nest in the room (study sets only, faster on fancy nests), pet food is bought in packs
-- and kept in a pantry, pets get hungry every day, and leveling is much slower.
ALTER TABLE game_items DROP CONSTRAINT IF EXISTS game_items_type_check;
ALTER TABLE game_items ADD CONSTRAINT game_items_type_check
  CHECK (type IN ('FURNITURE', 'WALL', 'ROOM', 'WAND', 'PET', 'CLOTHING', 'HAT', 'BACK', 'EGG', 'FOOD', 'NEST'));

INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order) VALUES
  ('nest_basic',   'NEST', 'Straw Nest',   0,  'COMMON', '/img/magic/nest_basic.webp',   0, 2, 2, 1),
  ('nest_moss',    'NEST', 'Mossy Nest',   8,  'COMMON', '/img/magic/nest_moss.webp',    0, 2, 2, 2),
  ('nest_crystal', 'NEST', 'Crystal Nest', 18, 'RARE',   '/img/magic/nest_crystal.webp', 0, 2, 2, 3),
  ('nest_phoenix', 'NEST', 'Phoenix Nest', 36, 'EPIC',   '/img/magic/nest_phoenix.webp', 0, 2, 2, 4)
ON CONFLICT (id) DO NOTHING;

UPDATE game_items SET name = 'Star Cookies ×10', price = 1 WHERE id = 'food_cookie';
UPDATE game_items SET name = 'Berry Pies ×10',   price = 3 WHERE id = 'food_pie';
UPDATE game_items SET name = 'Royal Feasts ×5',  price = 5 WHERE id = 'food_feast';

CREATE TABLE IF NOT EXISTS game_pet_food (
  tenant_id  TEXT NOT NULL,
  student_id TEXT NOT NULL,
  food_id    TEXT NOT NULL,
  qty        INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
  PRIMARY KEY (tenant_id, student_id, food_id)
);
ALTER TABLE game_pet_food ENABLE ROW LEVEL SECURITY;

-- Old single foods (chest drops) move into the pantry, 5 each.
INSERT INTO game_pet_food (tenant_id, student_id, food_id, qty)
SELECT tenant_id, student_id, item_id, 5 * count(*) FROM game_inventory
WHERE item_id IN ('food_cookie', 'food_pie', 'food_feast')
GROUP BY tenant_id, student_id, item_id
ON CONFLICT (tenant_id, student_id, food_id) DO UPDATE SET qty = game_pet_food.qty + EXCLUDED.qty;
DELETE FROM game_inventory WHERE item_id IN ('food_cookie', 'food_pie', 'food_feast');

ALTER TABLE game_pets ADD COLUMN IF NOT EXISTS nest_inv_id UUID;
ALTER TABLE game_pets ADD COLUMN IF NOT EXISTS incubate_at TIMESTAMPTZ;
ALTER TABLE game_pets ADD COLUMN IF NOT EXISTS hatch_points NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE game_pets ADD COLUMN IF NOT EXISTS last_fed_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS game_pets_nest_uniq ON game_pets (nest_inv_id) WHERE nest_inv_id IS NOT NULL;

-- Everyone gets one free Straw Nest (new students get it as a price-0 starter).
INSERT INTO game_inventory (tenant_id, student_id, item_id, price_paid)
SELECT p.tenant_id, p.student_id, 'nest_basic', 0 FROM game_profiles p
WHERE NOT EXISTS (SELECT 1 FROM game_inventory g WHERE g.tenant_id = p.tenant_id AND g.student_id = p.student_id AND g.item_id = 'nest_basic');

-- Each student's oldest waiting egg goes on their Straw Nest (front-left of the room); study since buying still counts.
WITH first_egg AS (
  SELECT DISTINCT ON (tenant_id, student_id) id, tenant_id, student_id
  FROM game_pets WHERE hatched_at IS NULL
  ORDER BY tenant_id, student_id, created_at
), nest AS (
  SELECT DISTINCT ON (g.tenant_id, g.student_id) g.id AS inv_id, g.tenant_id, g.student_id
  FROM game_inventory g WHERE g.item_id = 'nest_basic'
  ORDER BY g.tenant_id, g.student_id, g.acquired_at
)
UPDATE game_pets gp SET nest_inv_id = n.inv_id, incubate_at = gp.created_at
FROM first_egg e JOIN nest n ON n.tenant_id = e.tenant_id AND n.student_id = e.student_id
WHERE gp.id = e.id;

UPDATE game_inventory g SET is_placed = true, grid_x = 1, grid_y = 15, grid_z = 175, flipped = false
WHERE g.item_id = 'nest_basic' AND NOT g.is_placed AND EXISTS (SELECT 1 FROM game_pets gp WHERE gp.nest_inv_id = g.id);

-- New level curve (60 XP for Lv 2, +15 per level; ~3,700 XP to Lv 20). Pets keep their current level.
UPDATE game_pets SET xp = 60 * (level - 1) + 15 * (level - 1) * (level - 2) / 2 WHERE hatched_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.game_add_food(p_tenant text, p_student text, p_food text, p_qty integer)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  INSERT INTO game_pet_food (tenant_id, student_id, food_id, qty) VALUES (p_tenant, p_student, p_food, GREATEST(p_qty, 0))
  ON CONFLICT (tenant_id, student_id, food_id) DO UPDATE SET qty = game_pet_food.qty + EXCLUDED.qty
  RETURNING qty;
$function$;

-- Takes one food; returns the qty left, or -1 if there was none.
CREATE OR REPLACE FUNCTION public.game_use_food(p_tenant text, p_student text, p_food text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_left INTEGER;
BEGIN
  UPDATE game_pet_food SET qty = qty - 1
  WHERE tenant_id = p_tenant AND student_id = p_student AND food_id = p_food AND qty > 0
  RETURNING qty INTO v_left;
  RETURN COALESCE(v_left, -1);
END;
$function$;
REVOKE ALL ON FUNCTION public.game_add_food(text, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.game_use_food(text, text, text) FROM PUBLIC, anon, authenticated;
