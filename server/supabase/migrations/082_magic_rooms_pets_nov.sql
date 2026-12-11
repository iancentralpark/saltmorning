-- New rooms: Hanok Study, Night Train Cabin, Starship Berth.
-- New pets: Red Panda (RARE), Axolotl (RARE).
insert into game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active)
values
  ('room_hanok', 'ROOM', 'Hanok Study', 22, 'RARE', '/img/magic/room_hanok.webp?v=20261105a', 0, 1, 1, 50, true),
  ('room_train', 'ROOM', 'Night Train Cabin', 24, 'RARE', '/img/magic/room_train.webp?v=20261105a', 0, 1, 1, 51, true),
  ('room_spaceship', 'ROOM', 'Starship Berth', 28, 'EPIC', '/img/magic/room_spaceship.webp?v=20261105a', 0, 1, 1, 52, true),
  ('egg_redpanda', 'EGG', 'Red Panda Egg', 18, 'RARE', '/img/magic/pet/evo/egg_redpanda.webp?v=20261105a', 0, 1, 1, 13, true),
  ('egg_axolotl', 'EGG', 'Axolotl Egg', 16, 'RARE', '/img/magic/pet/evo/egg_axolotl.webp?v=20261105a', 0, 1, 1, 14, true)
on conflict (id) do update set
  type = excluded.type, name = excluded.name, price = excluded.price, rarity = excluded.rarity,
  image_url = excluded.image_url, sort_order = excluded.sort_order, is_active = excluded.is_active;

update game_items g
set sort_order = r.n
from (
  select id,
    (case type when 'ROOM' then 0 when 'FURNITURE' then 100 else 200 end)
      + row_number() over (partition by type order by price, name) as n
  from game_items
  where type in ('ROOM', 'FURNITURE', 'WALL')
) r
where g.id = r.id;
