-- Autumn Harvest set, sold in November only (KST)
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, limited_month) VALUES
  ('fall_acorn_lamp', 'FURNITURE', 'Acorn Lamp', 3, 'COMMON', '/img/magic/fall_acorn_lamp.webp', 0, 1, 1, 900, 11),
  ('fall_leaf_garland', 'WALL', 'Maple Leaf Garland', 3, 'COMMON', '/img/magic/fall_leaf_garland.webp', 0, 3, 1, 900, 11),
  ('fall_leaf_pile', 'FURNITURE', 'Leaf Pile', 4, 'COMMON', '/img/magic/fall_leaf_pile.webp', 0, 2, 2, 900, 11),
  ('fall_wreath', 'WALL', 'Harvest Wreath', 5, 'COMMON', '/img/magic/fall_wreath.webp', 0, 2, 2, 900, 11),
  ('fall_pie_table', 'FURNITURE', 'Pumpkin Pie Table', 6, 'COMMON', '/img/magic/fall_pie_table.webp', 0, 2, 2, 900, 11),
  ('fall_hay_bale', 'FURNITURE', 'Hay Bale Seat', 6, 'COMMON', '/img/magic/fall_hay_bale.webp', 0, 2, 2, 900, 11),
  ('fall_squirrel_plush', 'FURNITURE', 'Squirrel Plush', 7, 'COMMON', '/img/magic/fall_squirrel_plush.webp', 0, 2, 2, 900, 11),
  ('fall_cornucopia', 'FURNITURE', 'Cornucopia Basket', 8, 'RARE', '/img/magic/fall_cornucopia.webp', 0, 2, 2, 900, 11),
  ('fall_maple_tree', 'FURNITURE', 'Golden Maple Tree', 12, 'RARE', '/img/magic/fall_maple_tree.webp', 0, 2, 3, 900, 11),
  ('fall_harvest_cart', 'FURNITURE', 'Harvest Wagon', 30, 'EPIC', '/img/magic/fall_harvest_cart.webp', 0, 3, 3, 900, 11)
ON CONFLICT (id) DO NOTHING;
UPDATE game_items g SET sort_order = r.n FROM (SELECT id, (CASE type WHEN 'ROOM' THEN 0 WHEN 'FURNITURE' THEN 100 ELSE 200 END) + row_number() OVER (PARTITION BY type ORDER BY price, name) AS n FROM game_items WHERE type IN ('ROOM', 'FURNITURE', 'WALL')) r WHERE g.id = r.id;
