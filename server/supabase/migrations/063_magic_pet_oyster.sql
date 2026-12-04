-- Oyster pet (EPIC, from the oyster plush): egg in the Pet Shop.
insert into game_items (id, type, name, price, rarity, image_url, combat_power, width, height, sort_order, is_active)
values ('egg_oyster', 'EGG', 'Oyster Egg', 36, 'EPIC', '/img/magic/pet/evo/egg_oyster.webp', 0, 1, 1, 11, true)
on conflict (id) do update set
  type = excluded.type, name = excluded.name, price = excluded.price, rarity = excluded.rarity,
  image_url = excluded.image_url, sort_order = excluded.sort_order, is_active = excluded.is_active;
