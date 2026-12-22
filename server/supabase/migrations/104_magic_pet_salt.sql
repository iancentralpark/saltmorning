-- Mythical Salt Academy mascot pet
ALTER TABLE game_items DROP CONSTRAINT IF EXISTS game_items_rarity_check;
ALTER TABLE game_items ADD CONSTRAINT game_items_rarity_check
  CHECK (rarity IN ('COMMON', 'RARE', 'EPIC', 'MYTHICAL'));

INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active)
VALUES
  ('egg_salt', 'EGG', 'Salt Egg', 50, 'MYTHICAL', '/img/magic/pet/evo/egg_salt.webp?v=20261210a', 0, 1, 1, 0, true)
ON CONFLICT (id) DO UPDATE SET
  type = EXCLUDED.type, name = EXCLUDED.name, price = EXCLUDED.price, rarity = EXCLUDED.rarity,
  image_url = EXCLUDED.image_url, sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active;
