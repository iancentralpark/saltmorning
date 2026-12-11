-- Room-theme decor: Hanok + Train + Spaceship (23 items)
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order) VALUES
  ('hanok_floor_mat', 'FURNITURE', 'Hanok Floor Mat', 4, 'COMMON', '/img/magic/hanok_floor_mat.webp', 0, 3, 1, 900),
  ('hanok_low_table', 'FURNITURE', 'Low Tea Table', 8, 'COMMON', '/img/magic/hanok_low_table.webp', 0, 3, 2, 900),
  ('hanok_brazier', 'FURNITURE', 'Warm Brazier', 7, 'COMMON', '/img/magic/hanok_brazier.webp', 0, 2, 2, 900),
  ('hanok_screen', 'FURNITURE', 'Folding Screen', 12, 'RARE', '/img/magic/hanok_screen.webp', 0, 3, 3, 900),
  ('hanok_cabinet', 'FURNITURE', 'Hanok Cabinet', 10, 'COMMON', '/img/magic/hanok_cabinet.webp', 0, 2, 3, 900),
  ('wall_hanok_window', 'WALL', 'Lattice Window', 6, 'COMMON', '/img/magic/wall_hanok_window.webp', 0, 2, 2, 900),
  ('wall_hanok_scroll', 'WALL', 'Ink Scroll', 5, 'COMMON', '/img/magic/wall_hanok_scroll.webp', 0, 1, 3, 900),
  ('ceil_hanok_lantern', 'WALL', 'Blue Silk Lantern', 8, 'COMMON', '/img/magic/ceil_hanok_lantern.webp', 0, 2, 3, 900),
  ('train_bunk', 'FURNITURE', 'Train Bunk Bed', 14, 'RARE', '/img/magic/train_bunk.webp', 0, 3, 3, 900),
  ('train_seat', 'FURNITURE', 'Cabin Seat', 8, 'COMMON', '/img/magic/train_seat.webp', 0, 2, 2, 900),
  ('train_trunk', 'FURNITURE', 'Travel Trunk', 6, 'COMMON', '/img/magic/train_trunk.webp', 0, 2, 2, 900),
  ('train_cart_snack', 'FURNITURE', 'Snack Trolley', 12, 'RARE', '/img/magic/train_cart_snack.webp', 0, 2, 2, 900),
  ('wall_train_window', 'WALL', 'Cabin Window View', 7, 'COMMON', '/img/magic/wall_train_window.webp', 0, 2, 2, 900),
  ('wall_train_schedule', 'WALL', 'Train Schedule Board', 4, 'COMMON', '/img/magic/wall_train_schedule.webp', 0, 2, 2, 900),
  ('wall_train_lamp', 'WALL', 'Cabin Wall Lamp', 5, 'COMMON', '/img/magic/wall_train_lamp.webp', 0, 1, 2, 900),
  ('space_pod_bed', 'FURNITURE', 'Sleep Pod', 16, 'RARE', '/img/magic/space_pod_bed.webp', 0, 3, 3, 900),
  ('space_console', 'FURNITURE', 'Pilot Console', 14, 'RARE', '/img/magic/space_console.webp', 0, 3, 2, 900),
  ('space_crate', 'FURNITURE', 'Cargo Crate', 5, 'COMMON', '/img/magic/space_crate.webp', 0, 2, 2, 900),
  ('space_plant', 'FURNITURE', 'Space Greenhouse Pot', 6, 'COMMON', '/img/magic/space_plant.webp', 0, 1, 2, 900),
  ('space_holo_table', 'FURNITURE', 'Holo Table', 18, 'RARE', '/img/magic/space_holo_table.webp', 0, 2, 2, 900),
  ('wall_space_porthole', 'WALL', 'Space Porthole', 8, 'COMMON', '/img/magic/wall_space_porthole.webp', 0, 2, 2, 900),
  ('wall_space_map', 'WALL', 'Star System Map', 7, 'COMMON', '/img/magic/wall_space_map.webp', 0, 3, 2, 900),
  ('ceil_space_panel', 'WALL', 'Cabin Ceiling Light', 9, 'COMMON', '/img/magic/ceil_space_panel.webp', 0, 3, 2, 900)
ON CONFLICT (id) DO NOTHING;
UPDATE game_items g SET sort_order = r.n FROM (SELECT id, (CASE type WHEN 'ROOM' THEN 0 WHEN 'FURNITURE' THEN 100 ELSE 200 END) + row_number() OVER (PARTITION BY type ORDER BY price, name) AS n FROM game_items WHERE type IN ('ROOM', 'FURNITURE', 'WALL')) r WHERE g.id = r.id;
