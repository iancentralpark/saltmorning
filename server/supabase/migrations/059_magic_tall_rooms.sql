-- Rooms became tall portrait scenes: grid 10x8 (4 wall rows) -> 10x20 (11 wall rows).
-- The old room sits 7 rows down in the new one, so placed items keep their spot on the wall/floor.
UPDATE game_inventory SET grid_y = grid_y + 7, grid_z = grid_z + 70 WHERE is_placed AND grid_y IS NOT NULL;
