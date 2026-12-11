-- Monthly limited items (sold only in limited_month, KST) + Halloween set + student titles
ALTER TABLE game_items ADD COLUMN IF NOT EXISTS limited_month smallint CHECK (limited_month BETWEEN 1 AND 12);
UPDATE game_items SET limited_month = 12 WHERE id LIKE 'xmas\_%';
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, limited_month) VALUES
  ('hw_candy_bucket', 'FURNITURE', 'Candy Bucket', 3, 'COMMON', '/img/magic/hw_candy_bucket.webp', 0, 1, 1, 900, 10),
  ('hw_spider_web', 'WALL', 'Friendly Spider Web', 3, 'COMMON', '/img/magic/hw_spider_web.webp', 0, 2, 2, 900, 10),
  ('hw_bat_garland', 'WALL', 'Bat Garland', 4, 'COMMON', '/img/magic/hw_bat_garland.webp', 0, 3, 1, 900, 10),
  ('hw_tombstones', 'FURNITURE', 'Smiley Tombstones', 5, 'COMMON', '/img/magic/hw_tombstones.webp', 0, 2, 2, 900, 10),
  ('hw_pumpkins', 'FURNITURE', 'Jack-o''-Lantern Trio', 6, 'COMMON', '/img/magic/hw_pumpkins.webp', 0, 2, 2, 900, 10),
  ('hw_window', 'WALL', 'Moonlit Window', 6, 'COMMON', '/img/magic/hw_window.webp', 0, 2, 2, 900, 10),
  ('hw_ghost_plush', 'FURNITURE', 'Ghost Plush', 7, 'COMMON', '/img/magic/hw_ghost_plush.webp', 0, 2, 2, 900, 10),
  ('hw_cauldron', 'FURNITURE', 'Candy Cauldron', 8, 'RARE', '/img/magic/hw_cauldron.webp', 0, 2, 2, 900, 10),
  ('hw_scarecrow', 'FURNITURE', 'Scarecrow', 12, 'RARE', '/img/magic/hw_scarecrow.webp', 0, 1, 3, 900, 10),
  ('hw_haunted_house', 'FURNITURE', 'Haunted Dollhouse', 30, 'EPIC', '/img/magic/hw_haunted_house.webp', 0, 3, 3, 900, 10)
ON CONFLICT (id) DO NOTHING;
UPDATE game_items g SET sort_order = r.n FROM (SELECT id, (CASE type WHEN 'ROOM' THEN 0 WHEN 'FURNITURE' THEN 100 ELSE 200 END) + row_number() OVER (PARTITION BY type ORDER BY price, name) AS n FROM game_items WHERE type IN ('ROOM', 'FURNITURE', 'WALL')) r WHERE g.id = r.id;
ALTER TABLE game_profiles ADD COLUMN IF NOT EXISTS title text;
