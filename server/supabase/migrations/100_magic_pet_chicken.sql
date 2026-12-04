-- Chicken pet: chick → golden king rooster
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active)
VALUES
  ('egg_chicken', 'EGG', 'Chicken Egg', 12, 'COMMON', '/img/magic/pet/evo/egg_chicken.webp?v=20261201b', 0, 1, 1, 21, true)
ON CONFLICT (id) DO UPDATE SET
  type = EXCLUDED.type, name = EXCLUDED.name, price = EXCLUDED.price, rarity = EXCLUDED.rarity,
  image_url = EXCLUDED.image_url, sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active;
