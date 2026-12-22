-- Pretty butterfly pet: caterpillar → crowned garden butterfly
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active)
VALUES
  ('egg_butterfly', 'EGG', 'Butterfly Egg', 18, 'RARE', '/img/magic/pet/evo/egg_butterfly.webp?v=20261221a', 0, 1, 1, 24, true)
ON CONFLICT (id) DO UPDATE SET
  type = EXCLUDED.type, name = EXCLUDED.name, price = EXCLUDED.price, rarity = EXCLUDED.rarity,
  image_url = EXCLUDED.image_url, sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active;
