-- Pet corner + premium decor (8 items)
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order) VALUES
  ('pet_bowl_set', 'FURNITURE', 'Pet Bowl Set', 3, 'COMMON', '/img/magic/pet_bowl_set.webp', 0, 2, 1, 900),
  ('pet_bed_cloud', 'FURNITURE', 'Cloud Pet Bed', 6, 'COMMON', '/img/magic/pet_bed_cloud.webp', 0, 2, 2, 900),
  ('pet_scratch_post', 'FURNITURE', 'Scratch Post', 7, 'COMMON', '/img/magic/pet_scratch_post.webp', 0, 1, 3, 900),
  ('pet_aquarium_stand', 'FURNITURE', 'Desk Aquarium', 12, 'RARE', '/img/magic/pet_aquarium_stand.webp', 0, 2, 2, 900),
  ('wall_pet_photos', 'WALL', 'Pet Photo Frames', 5, 'COMMON', '/img/magic/wall_pet_photos.webp', 0, 2, 2, 900),
  ('fountain_candy', 'FURNITURE', 'Candy Fountain', 36, 'EPIC', '/img/magic/fountain_candy.webp', 0, 2, 3, 900),
  ('jukebox_star', 'FURNITURE', 'Star Jukebox', 34, 'EPIC', '/img/magic/jukebox_star.webp', 0, 2, 3, 900),
  ('wall_portal_gold', 'WALL', 'Golden Portal', 40, 'EPIC', '/img/magic/wall_portal_gold.webp', 0, 2, 3, 900)
ON CONFLICT (id) DO NOTHING;
UPDATE game_items g SET sort_order = r.n FROM (SELECT id, (CASE type WHEN 'ROOM' THEN 0 WHEN 'FURNITURE' THEN 100 ELSE 200 END) + row_number() OVER (PARTITION BY type ORDER BY price, name) AS n FROM game_items WHERE type IN ('ROOM', 'FURNITURE', 'WALL')) r WHERE g.id = r.id;
