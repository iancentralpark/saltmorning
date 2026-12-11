-- More Hanok decor + cache-bust updated art (scrolls, mats, nukki fixes)
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order) VALUES
  ('hanok_cushion', 'FURNITURE', 'Indigo Bangseok', 5, 'COMMON', '/img/magic/hanok_cushion.webp?v=20261112a', 0, 2, 1, 900),
  ('hanok_moon_jar', 'FURNITURE', 'Moon Jar', 9, 'COMMON', '/img/magic/hanok_moon_jar.webp?v=20261112a', 0, 2, 2, 900),
  ('hanok_go_board', 'FURNITURE', 'Baduk Board', 11, 'RARE', '/img/magic/hanok_go_board.webp?v=20261112a', 0, 3, 2, 900),
  ('hanok_bandaji', 'FURNITURE', 'Bandaji Chest', 12, 'RARE', '/img/magic/hanok_bandaji.webp?v=20261112a', 0, 3, 2, 900),
  ('wall_hanok_fan', 'WALL', 'Pine Fan', 6, 'COMMON', '/img/magic/wall_hanok_fan.webp?v=20261112a', 0, 2, 2, 900)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  price = EXCLUDED.price,
  rarity = EXCLUDED.rarity,
  image_url = EXCLUDED.image_url,
  width = EXCLUDED.width,
  height = EXCLUDED.height,
  sort_order = EXCLUDED.sort_order,
  is_active = true;

UPDATE game_items SET image_url = '/img/magic/room_hanok.webp?v=20261112a' WHERE id = 'room_hanok';
UPDATE game_items SET image_url = '/img/magic/hanok_floor_mat.webp?v=20261112a' WHERE id = 'hanok_floor_mat';
UPDATE game_items SET image_url = '/img/magic/hanok_low_table.webp?v=20261112a' WHERE id = 'hanok_low_table';
UPDATE game_items SET image_url = '/img/magic/hanok_brazier.webp?v=20261112a' WHERE id = 'hanok_brazier';
UPDATE game_items SET image_url = '/img/magic/hanok_cabinet.webp?v=20261112a' WHERE id = 'hanok_cabinet';
UPDATE game_items SET image_url = '/img/magic/' || id || '.webp?v=20261112a'
WHERE id IN (
  'train_cart_snack', 'train_seat', 'train_trunk', 'space_holo_table', 'space_crate',
  'space_console', 'jukebox_star', 'fountain_candy', 'wall_train_lamp',
  'pet_aquarium_stand', 'wall_portal_gold'
);

UPDATE game_items g SET sort_order = r.n
FROM (
  SELECT id,
    (CASE type WHEN 'ROOM' THEN 0 WHEN 'FURNITURE' THEN 100 ELSE 200 END)
      + row_number() OVER (PARTITION BY type ORDER BY price, name) AS n
  FROM game_items
  WHERE type IN ('ROOM', 'FURNITURE', 'WALL')
) r
WHERE g.id = r.id;
