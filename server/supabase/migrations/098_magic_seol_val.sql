-- Wave 4: Seollal (Jan) + Valentine (Feb) limited decor + 3 wearables
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, limited_month) VALUES
  ('seol_bokjumeoni', 'FURNITURE', 'Lucky Pouch', 4, 'COMMON', '/img/magic/seol_bokjumeoni.webp', 0, 1, 1, 900, 1),
  ('seol_kite', 'FURNITURE', 'Festival Kite', 5, 'COMMON', '/img/magic/seol_kite.webp', 0, 2, 3, 900, 1),
  ('seol_money_box', 'FURNITURE', 'Sebaetdon Box', 6, 'COMMON', '/img/magic/seol_money_box.webp', 0, 2, 2, 900, 1),
  ('seol_hanbok_cushion', 'FURNITURE', 'Hanbok Cushion', 7, 'COMMON', '/img/magic/seol_hanbok_cushion.webp', 0, 2, 1, 900, 1),
  ('seol_tteok_table', 'FURNITURE', 'Tteok Table', 9, 'RARE', '/img/magic/seol_tteok_table.webp', 0, 2, 2, 900, 1),
  ('wall_seol_scroll', 'WALL', 'Fortune Scroll', 5, 'COMMON', '/img/magic/wall_seol_scroll.webp', 0, 1, 2, 900, 1),
  ('ceil_seol_lantern', 'WALL', 'Red Lanterns', 6, 'COMMON', '/img/magic/ceil_seol_lantern.webp', 0, 3, 2, 900, 1),
  ('val_heart_sofa', 'FURNITURE', 'Heart Sofa', 10, 'COMMON', '/img/magic/val_heart_sofa.webp', 0, 3, 2, 900, 2),
  ('val_choco_box', 'FURNITURE', 'Chocolate Box', 7, 'COMMON', '/img/magic/val_choco_box.webp', 0, 2, 2, 900, 2),
  ('val_cupid_lamp', 'FURNITURE', 'Cupid Lamp', 8, 'COMMON', '/img/magic/val_cupid_lamp.webp', 0, 1, 2, 900, 2),
  ('val_rose_rug', 'FURNITURE', 'Rose Petal Rug', 5, 'COMMON', '/img/magic/val_rose_rug.webp', 0, 3, 1, 900, 2),
  ('wall_val_banner', 'WALL', 'Heart Banner', 4, 'COMMON', '/img/magic/wall_val_banner.webp', 0, 3, 1, 900, 2),
  ('ceil_val_balloons', 'WALL', 'Heart Balloons', 6, 'COMMON', '/img/magic/ceil_val_balloons.webp', 0, 2, 2, 900, 2),
  ('hat_chef', 'HAT', 'Chef Hat', 6, 'COMMON', '/img/magic/hat_chef.webp', 3, 1, 1, 900, NULL),
  ('back_leaf', 'BACK', 'Leaf Cape', 10, 'COMMON', '/img/magic/back_leaf.webp', 5, 1, 1, 900, NULL),
  ('wand_pencil', 'WAND', 'Pencil Wand', 8, 'COMMON', '/img/magic/wand_pencil.webp', 12, 1, 1, 900, NULL)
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

UPDATE game_items g SET sort_order = r.n
FROM (
  SELECT id,
    (CASE type WHEN 'WAND' THEN 30 WHEN 'HAT' THEN 40 ELSE 60 END)
      + row_number() OVER (PARTITION BY type ORDER BY price, name) AS n
  FROM game_items
  WHERE type IN ('WAND', 'HAT', 'BACK')
) r
WHERE g.id = r.id;
