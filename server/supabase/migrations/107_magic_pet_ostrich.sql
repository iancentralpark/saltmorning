-- Cute ostrich pet: chick → crowned ostrich
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active)
VALUES
  ('egg_ostrich', 'EGG', 'Ostrich Egg', 18, 'RARE', '/img/magic/pet/evo/egg_ostrich.webp?v=20261222b', 0, 1, 1, 25, true)
ON CONFLICT (id) DO UPDATE SET
  type = EXCLUDED.type, name = EXCLUDED.name, price = EXCLUDED.price, rarity = EXCLUDED.rarity,
  image_url = EXCLUDED.image_url, sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active;
