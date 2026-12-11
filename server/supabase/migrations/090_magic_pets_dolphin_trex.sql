-- New pets: Dolphin (RARE), T-Rex (EPIC).
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active)
VALUES
  ('egg_dolphin', 'EGG', 'Dolphin Egg', 17, 'RARE', '/img/magic/pet/evo/egg_dolphin.webp?v=20261109a', 0, 1, 1, 15, true),
  ('egg_trex', 'EGG', 'T-Rex Egg', 30, 'EPIC', '/img/magic/pet/evo/egg_trex.webp?v=20261109a', 0, 1, 1, 16, true)
ON CONFLICT (id) DO UPDATE SET
  type = EXCLUDED.type, name = EXCLUDED.name, price = EXCLUDED.price, rarity = EXCLUDED.rarity,
  image_url = EXCLUDED.image_url, sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active;
