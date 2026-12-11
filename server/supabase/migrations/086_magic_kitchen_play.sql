-- Kitchen + playroom decor wave 1 (17 items)
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order) VALUES
  ('kitchen_sink', 'FURNITURE', 'Magic Sink', 8, 'COMMON', '/img/magic/kitchen_sink.webp', 0, 2, 2, 900),
  ('kitchen_stove', 'FURNITURE', 'Magic Stove', 8, 'COMMON', '/img/magic/kitchen_stove.webp', 0, 2, 2, 900),
  ('kitchen_oven', 'FURNITURE', 'Cookie Oven', 9, 'COMMON', '/img/magic/kitchen_oven.webp', 0, 2, 3, 900),
  ('table_dining', 'FURNITURE', 'Dining Table', 10, 'COMMON', '/img/magic/table_dining.webp', 0, 3, 2, 900),
  ('counter_smoothie', 'FURNITURE', 'Smoothie Bar', 12, 'RARE', '/img/magic/counter_smoothie.webp', 0, 2, 2, 900),
  ('cart_dessert', 'FURNITURE', 'Dessert Cart', 14, 'RARE', '/img/magic/cart_dessert.webp', 0, 2, 2, 900),
  ('wall_spice_rack', 'WALL', 'Spice Rack', 4, 'COMMON', '/img/magic/wall_spice_rack.webp', 0, 2, 1, 900),
  ('wall_menu_board', 'WALL', 'Today Menu Board', 5, 'COMMON', '/img/magic/wall_menu_board.webp', 0, 2, 2, 900),
  ('toy_blocks', 'FURNITURE', 'Magic Blocks', 3, 'COMMON', '/img/magic/toy_blocks.webp', 0, 2, 2, 900),
  ('toy_train_set', 'FURNITURE', 'Toy Train Set', 6, 'COMMON', '/img/magic/toy_train_set.webp', 0, 3, 2, 900),
  ('dollhouse_mini', 'FURNITURE', 'Mini Dollhouse', 10, 'COMMON', '/img/magic/dollhouse_mini.webp', 0, 2, 3, 900),
  ('blackboard_stand', 'FURNITURE', 'Study Blackboard', 7, 'COMMON', '/img/magic/blackboard_stand.webp', 0, 2, 3, 900),
  ('mic_stage', 'FURNITURE', 'Karaoke Mic Stand', 12, 'RARE', '/img/magic/mic_stage.webp', 0, 2, 2, 900),
  ('beanbag_star', 'FURNITURE', 'Star Beanbag', 5, 'COMMON', '/img/magic/beanbag_star.webp', 0, 2, 2, 900),
  ('rug_galaxy', 'FURNITURE', 'Galaxy Rug', 5, 'COMMON', '/img/magic/rug_galaxy.webp', 0, 3, 1, 900),
  ('wall_trophy', 'WALL', 'Trophy Shelf', 8, 'COMMON', '/img/magic/wall_trophy.webp', 0, 2, 2, 900),
  ('wall_leaderboard', 'WALL', 'Star Leaderboard', 6, 'COMMON', '/img/magic/wall_leaderboard.webp', 0, 2, 2, 900)
ON CONFLICT (id) DO NOTHING;
UPDATE game_items g SET sort_order = r.n FROM (SELECT id, (CASE type WHEN 'ROOM' THEN 0 WHEN 'FURNITURE' THEN 100 ELSE 200 END) + row_number() OVER (PARTITION BY type ORDER BY price, name) AS n FROM game_items WHERE type IN ('ROOM', 'FURNITURE', 'WALL')) r WHERE g.id = r.id;
