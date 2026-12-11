-- Christmas decor: 11 furniture, 6 wall decor, 5 ornaments, 1 room (art: art/magic-academy/hf/xmas/xmas_items.py)
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order) VALUES
  ('xmas_orn_ball', 'WALL', 'Red Bauble', 1, 'COMMON', '/img/magic/xmas_orn_ball.webp', 0, 1, 1, 900),
  ('xmas_orn_star', 'WALL', 'Star Ornament', 1, 'COMMON', '/img/magic/xmas_orn_star.webp', 0, 1, 1, 900),
  ('xmas_orn_snowflake', 'WALL', 'Snowflake Ornament', 2, 'COMMON', '/img/magic/xmas_orn_snowflake.webp', 0, 1, 1, 900),
  ('xmas_orn_bell', 'WALL', 'Jingle Bell', 2, 'COMMON', '/img/magic/xmas_orn_bell.webp', 0, 1, 1, 900),
  ('xmas_orn_ginger', 'WALL', 'Gingerbread Ornament', 2, 'COMMON', '/img/magic/xmas_orn_ginger.webp', 0, 1, 1, 900),
  ('xmas_candy_lamp', 'FURNITURE', 'Candy Cane Lamp', 3, 'COMMON', '/img/magic/xmas_candy_lamp.webp', 0, 1, 2, 900),
  ('xmas_mistletoe', 'WALL', 'Mistletoe', 3, 'COMMON', '/img/magic/xmas_mistletoe.webp', 0, 1, 2, 900),
  ('xmas_gifts', 'FURNITURE', 'Gift Pile', 4, 'COMMON', '/img/magic/xmas_gifts.webp', 0, 2, 2, 900),
  ('xmas_wreath', 'WALL', 'Christmas Wreath', 4, 'COMMON', '/img/magic/xmas_wreath.webp', 0, 2, 2, 900),
  ('xmas_lights', 'WALL', 'Christmas Lights', 4, 'COMMON', '/img/magic/xmas_lights.webp', 0, 3, 1, 900),
  ('xmas_stockings', 'WALL', 'Stockings', 5, 'COMMON', '/img/magic/xmas_stockings.webp', 0, 3, 2, 900),
  ('xmas_garland', 'WALL', 'Pine Garland', 5, 'COMMON', '/img/magic/xmas_garland.webp', 0, 3, 1, 900),
  ('xmas_cookies', 'FURNITURE', 'Cookies for Santa', 5, 'COMMON', '/img/magic/xmas_cookies.webp', 0, 2, 2, 900),
  ('xmas_snowman', 'FURNITURE', 'Snowman', 6, 'COMMON', '/img/magic/xmas_snowman.webp', 0, 2, 2, 900),
  ('xmas_window', 'WALL', 'Snowy Window', 6, 'COMMON', '/img/magic/xmas_window.webp', 0, 2, 2, 900),
  ('xmas_nutcracker', 'FURNITURE', 'Nutcracker', 7, 'COMMON', '/img/magic/xmas_nutcracker.webp', 0, 1, 3, 900),
  ('xmas_reindeer', 'FURNITURE', 'Reindeer Plush', 8, 'COMMON', '/img/magic/xmas_reindeer.webp', 0, 2, 2, 900),
  ('xmas_gingerbread', 'FURNITURE', 'Gingerbread House', 9, 'COMMON', '/img/magic/xmas_gingerbread.webp', 0, 2, 2, 900),
  ('xmas_tree', 'FURNITURE', 'Christmas Tree', 10, 'COMMON', '/img/magic/xmas_tree.webp', 0, 2, 3, 900),
  ('xmas_snowglobe', 'FURNITURE', 'Giant Snow Globe', 12, 'RARE', '/img/magic/xmas_snowglobe.webp', 0, 2, 2, 900),
  ('xmas_fireplace', 'FURNITURE', 'Christmas Fireplace', 16, 'RARE', '/img/magic/xmas_fireplace.webp', 0, 3, 3, 900),
  ('xmas_sleigh', 'FURNITURE', 'Santa''s Sleigh', 22, 'RARE', '/img/magic/xmas_sleigh.webp', 0, 3, 2, 900),
  ('xmas_room', 'ROOM', 'Christmas Cottage', 24, 'RARE', '/img/magic/xmas_room.webp', 0, 1, 1, 900),
  ('xmas_tree_grand', 'FURNITURE', 'Grand Christmas Tree', 36, 'EPIC', '/img/magic/xmas_tree_grand.webp', 0, 3, 3, 900)
ON CONFLICT (id) DO NOTHING;
UPDATE game_items g SET sort_order = r.n FROM (SELECT id, (CASE type WHEN 'ROOM' THEN 0 WHEN 'FURNITURE' THEN 100 ELSE 200 END) + row_number() OVER (PARTITION BY type ORDER BY price, name) AS n FROM game_items WHERE type IN ('ROOM', 'FURNITURE', 'WALL')) r WHERE g.id = r.id;
