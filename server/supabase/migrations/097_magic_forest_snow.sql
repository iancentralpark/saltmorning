-- Wave 3: Forest/Fairy decor (for room_forest) + Snow cabin decor (for room_snow)
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order) VALUES
  ('forest_mushroom_chair', 'FURNITURE', 'Mushroom Chair', 6, 'COMMON', '/img/magic/forest_mushroom_chair.webp', 0, 1, 2, 900),
  ('forest_branch_desk', 'FURNITURE', 'Branch Desk', 10, 'COMMON', '/img/magic/forest_branch_desk.webp', 0, 3, 2, 900),
  ('forest_dew_lamp', 'FURNITURE', 'Dewdrop Lamp', 7, 'COMMON', '/img/magic/forest_dew_lamp.webp', 0, 1, 2, 900),
  ('forest_petal_rug', 'FURNITURE', 'Petal Rug', 5, 'COMMON', '/img/magic/forest_petal_rug.webp', 0, 3, 1, 900),
  ('forest_fairy_swing', 'FURNITURE', 'Fairy Swing', 14, 'RARE', '/img/magic/forest_fairy_swing.webp', 0, 2, 3, 900),
  ('forest_acorn_chest', 'FURNITURE', 'Acorn Chest', 8, 'COMMON', '/img/magic/forest_acorn_chest.webp', 0, 2, 2, 900),
  ('wall_forest_vine', 'WALL', 'Vine Window', 7, 'COMMON', '/img/magic/wall_forest_vine.webp', 0, 2, 2, 900),
  ('ceil_forest_fireflies', 'WALL', 'Firefly Garland', 6, 'COMMON', '/img/magic/ceil_forest_fireflies.webp', 0, 3, 2, 900),
  ('snow_fur_rug', 'FURNITURE', 'Fur Rug', 5, 'COMMON', '/img/magic/snow_fur_rug.webp', 0, 3, 1, 900),
  ('snow_stove', 'FURNITURE', 'Cabin Stove', 12, 'RARE', '/img/magic/snow_stove.webp', 0, 2, 3, 900),
  ('snow_ski_rack', 'FURNITURE', 'Ski Rack', 7, 'COMMON', '/img/magic/snow_ski_rack.webp', 0, 2, 3, 900),
  ('snow_snowman', 'FURNITURE', 'Snowman Buddy', 9, 'COMMON', '/img/magic/snow_snowman.webp', 0, 2, 2, 900),
  ('snow_cocoa_cart', 'FURNITURE', 'Hot Cocoa Cart', 11, 'RARE', '/img/magic/snow_cocoa_cart.webp', 0, 2, 2, 900),
  ('snow_log_sofa', 'FURNITURE', 'Log Sofa', 10, 'COMMON', '/img/magic/snow_log_sofa.webp', 0, 3, 2, 900),
  ('wall_snow_frost', 'WALL', 'Frost Window', 7, 'COMMON', '/img/magic/wall_snow_frost.webp', 0, 2, 2, 900),
  ('ceil_snow_flakes', 'WALL', 'Snowflake Lights', 6, 'COMMON', '/img/magic/ceil_snow_flakes.webp', 0, 3, 2, 900)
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
