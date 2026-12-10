-- Crossword letter hints: shop pack ($1 → 5 one-cell reveals).
ALTER TABLE game_items DROP CONSTRAINT IF EXISTS game_items_type_check;
ALTER TABLE game_items ADD CONSTRAINT game_items_type_check
  CHECK (type IN (
    'FURNITURE', 'WALL', 'ROOM', 'WAND', 'PET', 'CLOTHING',
    'HAT', 'BACK', 'EGG', 'FOOD', 'NEST', 'BOOST'
  ));

INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active)
VALUES (
  'cx_letter_5',
  'BOOST',
  'Crossword Letters ×5',
  1,
  'COMMON',
  '/img/magic/wall_poster_abc.webp',
  0, 1, 1, 5, true
)
ON CONFLICT (id) DO UPDATE SET
  type = EXCLUDED.type,
  name = EXCLUDED.name,
  price = EXCLUDED.price,
  image_url = EXCLUDED.image_url,
  is_active = true;
