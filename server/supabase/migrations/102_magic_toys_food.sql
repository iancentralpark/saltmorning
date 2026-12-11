-- Roaming toys + extra pet food
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active) VALUES
  ('toy_rc_car', 'FURNITURE', 'RC Racer', 12, 'COMMON', '/img/magic/toy_rc_car.webp', 0, 2, 2, 900, true),
  ('toy_drone', 'FURNITURE', 'Sky Drone', 16, 'RARE', '/img/magic/toy_drone.webp', 0, 2, 2, 900, true),
  ('food_milk', 'FOOD', 'Warm Milk', 1, 'COMMON', '/img/magic/pet/food_milk.webp', 0, 1, 1, 4, true),
  ('food_candy', 'FOOD', 'Candy Bites', 2, 'COMMON', '/img/magic/pet/food_candy.webp', 0, 1, 1, 5, true),
  ('food_fish', 'FOOD', 'Fish Jerky', 2, 'COMMON', '/img/magic/pet/food_fish.webp', 0, 1, 1, 6, true),
  ('food_steak', 'FOOD', 'Mini Steak', 3, 'RARE', '/img/magic/pet/food_steak.webp', 0, 1, 1, 7, true)
ON CONFLICT (id) DO UPDATE SET
  type = EXCLUDED.type, name = EXCLUDED.name, price = EXCLUDED.price, rarity = EXCLUDED.rarity,
  image_url = EXCLUDED.image_url, width = EXCLUDED.width, height = EXCLUDED.height,
  sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active;
