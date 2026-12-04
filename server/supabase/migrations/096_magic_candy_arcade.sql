-- Wave 2: Candy Kingdom decor (for room_candy) + Neon Arcade room & furniture
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order) VALUES
  ('candy_macaron_stool', 'FURNITURE', 'Macaron Stool', 5, 'COMMON', '/img/magic/candy_macaron_stool.webp', 0, 1, 1, 900),
  ('candy_stick_shelf', 'FURNITURE', 'Lollipop Shelf', 8, 'COMMON', '/img/magic/candy_stick_shelf.webp', 0, 2, 3, 900),
  ('candy_cake_bed', 'FURNITURE', 'Cake Bed', 16, 'RARE', '/img/magic/candy_cake_bed.webp', 0, 3, 3, 900),
  ('candy_cloud_lamp', 'FURNITURE', 'Cotton Candy Lamp', 7, 'COMMON', '/img/magic/candy_cloud_lamp.webp', 0, 2, 2, 900),
  ('candy_jelly_rug', 'FURNITURE', 'Jellybean Rug', 5, 'COMMON', '/img/magic/candy_jelly_rug.webp', 0, 3, 1, 900),
  ('candy_choco_fountain', 'FURNITURE', 'Chocolate Fountain', 12, 'RARE', '/img/magic/candy_choco_fountain.webp', 0, 2, 2, 900),
  ('wall_candy_poster', 'WALL', 'Candy Poster', 4, 'COMMON', '/img/magic/wall_candy_poster.webp', 0, 2, 2, 900),
  ('wall_candy_window', 'WALL', 'Gummy Window', 7, 'COMMON', '/img/magic/wall_candy_window.webp', 0, 2, 2, 900),
  ('arcade_cabinet', 'FURNITURE', 'Star Arcade Cabinet', 14, 'RARE', '/img/magic/arcade_cabinet.webp', 0, 2, 3, 900),
  ('arcade_claw', 'FURNITURE', 'Prize Claw Machine', 16, 'RARE', '/img/magic/arcade_claw.webp', 0, 2, 3, 900),
  ('arcade_sofa', 'FURNITURE', 'Neon Lounge Sofa', 10, 'COMMON', '/img/magic/arcade_sofa.webp', 0, 3, 2, 900),
  ('arcade_ticket_counter', 'FURNITURE', 'Ticket Counter', 9, 'COMMON', '/img/magic/arcade_ticket_counter.webp', 0, 2, 2, 900),
  ('arcade_rug', 'FURNITURE', 'Pixel Rug', 5, 'COMMON', '/img/magic/arcade_rug.webp', 0, 3, 1, 900),
  ('wall_arcade_neon', 'WALL', 'Neon Sign', 8, 'COMMON', '/img/magic/wall_arcade_neon.webp', 0, 3, 2, 900),
  ('wall_arcade_poster', 'WALL', 'High Score Poster', 4, 'COMMON', '/img/magic/wall_arcade_poster.webp', 0, 2, 2, 900),
  ('ceil_arcade_disco', 'WALL', 'Disco Ball', 9, 'COMMON', '/img/magic/ceil_arcade_disco.webp', 0, 2, 2, 900),
  ('room_arcade', 'ROOM', 'Neon Arcade', 24, 'RARE', '/img/magic/room_arcade.webp', 0, 1, 1, 900)
ON CONFLICT (id) DO NOTHING;

UPDATE game_items g SET sort_order = r.n
FROM (
  SELECT id,
    (CASE type WHEN 'ROOM' THEN 0 WHEN 'FURNITURE' THEN 100 ELSE 200 END)
      + row_number() OVER (PARTITION BY type ORDER BY price, name) AS n
  FROM game_items
  WHERE type IN ('ROOM', 'FURNITURE', 'WALL')
) r
WHERE g.id = r.id;
