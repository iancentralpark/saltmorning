-- Wave 5: Pet Café room + café furniture + EPIC trophies + mid-tier Hedgehog egg
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order) VALUES
  ('cafe_counter', 'FURNITURE', 'Pet Café Counter', 12, 'RARE', '/img/magic/cafe_counter.webp', 0, 3, 2, 900),
  ('cafe_bowl_stand', 'FURNITURE', 'Treat Bowl Stand', 6, 'COMMON', '/img/magic/cafe_bowl_stand.webp', 0, 1, 2, 900),
  ('cafe_pet_bed', 'FURNITURE', 'Cushion Pet Bed', 8, 'COMMON', '/img/magic/cafe_pet_bed.webp', 0, 2, 1, 900),
  ('cafe_scratch', 'FURNITURE', 'Scratch Tower', 10, 'COMMON', '/img/magic/cafe_scratch.webp', 0, 2, 3, 900),
  ('cafe_rug', 'FURNITURE', 'Pawprint Rug', 5, 'COMMON', '/img/magic/cafe_rug.webp', 0, 3, 1, 900),
  ('wall_cafe_menu', 'WALL', 'Café Menu Board', 5, 'COMMON', '/img/magic/wall_cafe_menu.webp', 0, 2, 2, 900),
  ('wall_cafe_paw', 'WALL', 'Paw Window', 7, 'COMMON', '/img/magic/wall_cafe_paw.webp', 0, 2, 2, 900),
  ('trophy_shelf', 'FURNITURE', 'Golden Trophy Case', 28, 'EPIC', '/img/magic/trophy_shelf.webp', 0, 2, 3, 900),
  ('trophy_carousel', 'FURNITURE', 'Mini Carousel', 34, 'EPIC', '/img/magic/trophy_carousel.webp', 0, 3, 3, 900),
  ('room_petcafe', 'ROOM', 'Pet Café', 22, 'RARE', '/img/magic/room_petcafe.webp', 0, 1, 1, 900)
ON CONFLICT (id) DO NOTHING;

INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active)
VALUES
  ('egg_hedgehog', 'EGG', 'Hedgehog Egg', 24, 'RARE', '/img/magic/pet/evo/egg_hedgehog.webp?v=20261201a', 0, 1, 1, 20, true)
ON CONFLICT (id) DO UPDATE SET
  type = EXCLUDED.type, name = EXCLUDED.name, price = EXCLUDED.price, rarity = EXCLUDED.rarity,
  image_url = EXCLUDED.image_url, sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active;

UPDATE game_items g SET sort_order = r.n
FROM (
  SELECT id,
    (CASE type WHEN 'ROOM' THEN 0 WHEN 'FURNITURE' THEN 100 ELSE 200 END)
      + row_number() OVER (PARTITION BY type ORDER BY price, name) AS n
  FROM game_items
  WHERE type IN ('ROOM', 'FURNITURE', 'WALL')
) r
WHERE g.id = r.id;
