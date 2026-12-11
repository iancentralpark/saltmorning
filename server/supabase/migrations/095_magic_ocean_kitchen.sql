-- Wave 1: Ocean decor set (for room_ocean) + Magic Kitchen room & extras
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order) VALUES
  ('ocean_coral_sofa', 'FURNITURE', 'Coral Sofa', 10, 'COMMON', '/img/magic/ocean_coral_sofa.webp', 0, 3, 2, 900),
  ('ocean_clam_bed', 'FURNITURE', 'Clam Bed', 14, 'RARE', '/img/magic/ocean_clam_bed.webp', 0, 3, 3, 900),
  ('ocean_seaweed_rug', 'FURNITURE', 'Seaweed Rug', 5, 'COMMON', '/img/magic/ocean_seaweed_rug.webp', 0, 3, 1, 900),
  ('ocean_treasure', 'FURNITURE', 'Treasure Chest', 8, 'COMMON', '/img/magic/ocean_treasure.webp', 0, 2, 2, 900),
  ('ocean_jelly_lamp', 'FURNITURE', 'Jellyfish Lamp', 7, 'COMMON', '/img/magic/ocean_jelly_lamp.webp', 0, 1, 2, 900),
  ('ocean_sandcastle', 'FURNITURE', 'Sandcastle Table', 9, 'COMMON', '/img/magic/ocean_sandcastle.webp', 0, 2, 2, 900),
  ('wall_ocean_window', 'WALL', 'Aquarium Window', 8, 'COMMON', '/img/magic/wall_ocean_window.webp', 0, 2, 2, 900),
  ('wall_ocean_anchor', 'WALL', 'Anchor Decor', 5, 'COMMON', '/img/magic/wall_ocean_anchor.webp', 0, 2, 2, 900),
  ('ceil_ocean_bubbles', 'WALL', 'Bubble Lights', 6, 'COMMON', '/img/magic/ceil_ocean_bubbles.webp', 0, 3, 2, 900),
  ('kitchen_island', 'FURNITURE', 'Prep Island', 12, 'RARE', '/img/magic/kitchen_island.webp', 0, 3, 2, 900),
  ('kitchen_pantry', 'FURNITURE', 'Cookie Pantry', 10, 'COMMON', '/img/magic/kitchen_pantry.webp', 0, 2, 3, 900),
  ('kitchen_dish_rack', 'FURNITURE', 'Dish Tower', 6, 'COMMON', '/img/magic/kitchen_dish_rack.webp', 0, 1, 2, 900),
  ('wall_kitchen_window', 'WALL', 'Cafe Window', 7, 'COMMON', '/img/magic/wall_kitchen_window.webp', 0, 2, 2, 900),
  ('ceil_kitchen_pendant', 'WALL', 'Pendant Lights', 8, 'COMMON', '/img/magic/ceil_kitchen_pendant.webp', 0, 3, 2, 900),
  ('room_kitchen', 'ROOM', 'Magic Kitchen', 20, 'RARE', '/img/magic/room_kitchen.webp', 0, 1, 1, 900)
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
