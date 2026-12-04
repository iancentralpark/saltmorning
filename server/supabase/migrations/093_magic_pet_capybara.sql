-- New pet: Capybara (RARE)
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active)
VALUES
  ('egg_capybara', 'EGG', 'Capybara Egg', 16, 'RARE', '/img/magic/pet/evo/egg_capybara.webp?v=20261113a', 0, 1, 1, 19, true)
ON CONFLICT (id) DO UPDATE SET
  type = EXCLUDED.type, name = EXCLUDED.name, price = EXCLUDED.price, rarity = EXCLUDED.rarity,
  image_url = EXCLUDED.image_url, sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active;
