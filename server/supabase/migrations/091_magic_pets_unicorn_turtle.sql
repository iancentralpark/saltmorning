-- New pets: Unicorn (EPIC), Turtle (RARE).
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active)
VALUES
  ('egg_unicorn', 'EGG', 'Unicorn Egg', 30, 'EPIC', '/img/magic/pet/evo/egg_unicorn.webp?v=20261110b', 0, 1, 1, 17, true),
  ('egg_turtle', 'EGG', 'Turtle Egg', 17, 'RARE', '/img/magic/pet/evo/egg_turtle.webp?v=20261110b', 0, 1, 1, 18, true)
ON CONFLICT (id) DO UPDATE SET
  type = EXCLUDED.type, name = EXCLUDED.name, price = EXCLUDED.price, rarity = EXCLUDED.rarity,
  image_url = EXCLUDED.image_url, sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active;
