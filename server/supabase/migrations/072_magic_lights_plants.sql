-- Room lights (ceiling + stand, tap to switch on/off) and potted plants / flowers, sold all year
ALTER TABLE game_inventory ADD COLUMN IF NOT EXISTS light_off boolean NOT NULL DEFAULT false;
INSERT INTO game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order) VALUES
  ('ceil_bell', 'WALL', 'Bell Pendant Light', 4, 'COMMON', '/img/magic/ceil_bell.webp', 0, 2, 4, 900),
  ('ceil_lantern', 'WALL', 'Paper Lantern', 4, 'COMMON', '/img/magic/ceil_lantern.webp', 0, 2, 4, 900),
  ('ceil_ivy', 'WALL', 'Hanging Ivy', 5, 'COMMON', '/img/magic/ceil_ivy.webp', 0, 2, 4, 900),
  ('ceil_cloud', 'WALL', 'Sleepy Cloud Light', 6, 'COMMON', '/img/magic/ceil_cloud.webp', 0, 2, 4, 900),
  ('ceil_star', 'WALL', 'Star Pendant Light', 7, 'COMMON', '/img/magic/ceil_star.webp', 0, 2, 4, 900),
  ('ceil_moon', 'WALL', 'Moon Bunny Light', 10, 'RARE', '/img/magic/ceil_moon.webp', 0, 2, 4, 900),
  ('ceil_jelly', 'WALL', 'Jellyfish Light', 14, 'RARE', '/img/magic/ceil_jelly.webp', 0, 2, 4, 900),
  ('ceil_flower', 'WALL', 'Flower Chandelier', 28, 'EPIC', '/img/magic/ceil_flower.webp', 0, 3, 4, 900),
  ('wall_flower_basket', 'WALL', 'Flower Basket', 4, 'COMMON', '/img/magic/wall_flower_basket.webp', 0, 2, 3, 900),
  ('lamp_bunny', 'FURNITURE', 'Bunny Night Light', 4, 'COMMON', '/img/magic/lamp_bunny.webp', 0, 1, 2, 900),
  ('lamp_classic', 'FURNITURE', 'Cozy Floor Lamp', 4, 'COMMON', '/img/magic/lamp_classic.webp', 0, 1, 4, 900),
  ('lamp_tulip', 'FURNITURE', 'Tulip Floor Lamp', 5, 'COMMON', '/img/magic/lamp_tulip.webp', 0, 1, 4, 900),
  ('lamp_moon', 'FURNITURE', 'Moon Globe Lamp', 6, 'COMMON', '/img/magic/lamp_moon.webp', 0, 1, 2, 900),
  ('lamp_street', 'FURNITURE', 'Garden Street Lamp', 10, 'RARE', '/img/magic/lamp_street.webp', 0, 2, 4, 900),
  ('lamp_crystal', 'FURNITURE', 'Crystal Lamp', 14, 'RARE', '/img/magic/lamp_crystal.webp', 0, 1, 4, 900),
  ('pot_succulent', 'FURNITURE', 'Succulent Trio', 2, 'COMMON', '/img/magic/pot_succulent.webp', 0, 2, 1, 900),
  ('pot_sunflower', 'FURNITURE', 'Sunflower Pot', 3, 'COMMON', '/img/magic/pot_sunflower.webp', 0, 1, 3, 900),
  ('pot_tulips', 'FURNITURE', 'Tulip Vase', 3, 'COMMON', '/img/magic/pot_tulips.webp', 0, 1, 2, 900),
  ('pot_lavender', 'FURNITURE', 'Lavender Pot', 3, 'COMMON', '/img/magic/pot_lavender.webp', 0, 1, 2, 900),
  ('pot_rose', 'FURNITURE', 'Rose Pot', 4, 'COMMON', '/img/magic/pot_rose.webp', 0, 1, 3, 900),
  ('plant_monstera', 'FURNITURE', 'Big Monstera', 6, 'COMMON', '/img/magic/plant_monstera.webp', 0, 2, 3, 900),
  ('plant_bonsai', 'FURNITURE', 'Smiley Bonsai', 10, 'RARE', '/img/magic/plant_bonsai.webp', 0, 2, 2, 900),
  ('pot_glowflower', 'FURNITURE', 'Glow Bell Flower', 12, 'RARE', '/img/magic/pot_glowflower.webp', 0, 1, 2, 900),
  ('plant_sakura', 'FURNITURE', 'Sakura Tree', 24, 'EPIC', '/img/magic/plant_sakura.webp', 0, 2, 4, 900)
ON CONFLICT (id) DO NOTHING;
UPDATE game_items g SET sort_order = r.n FROM (SELECT id, (CASE type WHEN 'ROOM' THEN 0 WHEN 'FURNITURE' THEN 100 ELSE 200 END) + row_number() OVER (PARTITION BY type ORDER BY price, name) AS n FROM game_items WHERE type IN ('ROOM', 'FURNITURE', 'WALL')) r WHERE g.id = r.id;
