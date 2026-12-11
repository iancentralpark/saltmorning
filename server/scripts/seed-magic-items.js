#!/usr/bin/env node
/**
 * Upsert the Magic Academy shop catalog (game_items). Safe to re-run; prices/sizes follow this file.
 * Art: server/public/img/magic/<id>.webp (built by art/magic-academy/build_assets.py).
 *   node scripts/seed-magic-items.js [--dry-run]
 * Room grid is 10×8 square cells; rows 0–3 are wall, rows 4–7 floor. width/height are in cells.
 */
require('dotenv').config();
const { getSupabase } = require('../src/supabaseClient');

// [id, type, name, price, rarity, width, height, combatPower]
const ITEMS = [
  ['room_cozy', 'ROOM', 'Cozy Bedroom', 0, 'COMMON', 1, 1, 0],
  ['room_tower', 'ROOM', 'Wizard Tower', 16, 'RARE', 1, 1, 0],
  ['room_greenhouse', 'ROOM', 'Magic Greenhouse', 18, 'RARE', 1, 1, 0],
  ['room_starlight', 'ROOM', 'Starlight Observatory', 40, 'EPIC', 1, 1, 0],

  ['chair_star', 'FURNITURE', 'Star Chair', 2, 'COMMON', 2, 2, 0],
  ['pot_oli_sprout', 'FURNITURE', 'Oli Sprout Pot', 3, 'COMMON', 2, 2, 0],
  ['lamp_candle', 'FURNITURE', 'Candle Lamp', 3, 'COMMON', 1, 2, 0],
  ['rug_moon', 'FURNITURE', 'Moon Rug', 4, 'COMMON', 3, 1, 0],
  ['rug_rune', 'FURNITURE', 'Rune Rug', 4, 'COMMON', 3, 1, 0],
  ['lantern_pumpkin', 'FURNITURE', 'Pumpkin Lantern', 5, 'COMMON', 2, 2, 0],
  ['sofa_star', 'FURNITURE', 'Starry Sofa', 6, 'COMMON', 3, 2, 0],
  ['desk_spellbook', 'FURNITURE', 'Spellbook Desk', 7, 'COMMON', 3, 2, 0],
  ['table_potions', 'FURNITURE', 'Potion Table', 7, 'COMMON', 2, 2, 0],
  ['bookshelf_tall', 'FURNITURE', 'Tall Bookshelf', 8, 'COMMON', 2, 3, 0],
  ['cauldron_bubble', 'FURNITURE', 'Bubbling Cauldron', 9, 'COMMON', 2, 2, 0],
  ['bed_canopy', 'FURNITURE', 'Canopy Bed', 12, 'RARE', 3, 3, 0],
  ['globe_stars', 'FURNITURE', 'Constellation Globe', 12, 'RARE', 2, 2, 0],
  ['chest_treasure', 'FURNITURE', 'Treasure Chest', 14, 'RARE', 2, 2, 0],
  ['table_crystal_ball', 'FURNITURE', 'Crystal Ball Table', 16, 'RARE', 2, 2, 0],
  ['telescope_brass', 'FURNITURE', 'Brass Telescope', 18, 'RARE', 2, 2, 0],
  ['egg_dragon_nest', 'FURNITURE', 'Dragon Egg Nest', 36, 'EPIC', 2, 2, 0],
  ['throne_wizard', 'FURNITURE', 'Wizard Throne', 40, 'EPIC', 2, 3, 0],

  ['wall_academy_banner', 'WALL', 'Academy Banner', 3, 'COMMON', 2, 2, 0],
  ['wall_star_wreath', 'WALL', 'Star Wreath', 4, 'COMMON', 2, 2, 0],
  ['wall_treasure_map', 'WALL', 'Treasure Map', 4, 'COMMON', 2, 2, 0],
  ['wall_owl_portrait', 'WALL', 'Owl Portrait', 5, 'COMMON', 2, 2, 0],
  ['wall_moon_clock', 'WALL', 'Moon Clock', 5, 'COMMON', 2, 2, 0],
  ['wall_potion_shelf', 'WALL', 'Potion Shelf', 6, 'COMMON', 2, 1, 0],
  ['wall_floating_candles', 'WALL', 'Floating Candles', 6, 'COMMON', 2, 1, 0],
  ['wall_blue_torch', 'WALL', 'Blue Flame Torch', 8, 'COMMON', 1, 2, 0],
  ['wall_magic_mirror', 'WALL', 'Magic Mirror', 17, 'RARE', 2, 3, 0],

  ['wand_twig', 'WAND', 'Twig Wand', 0, 'COMMON', 1, 1, 6],
  ['wand_oak', 'WAND', 'Oak Wand', 5, 'COMMON', 1, 1, 9],
  ['wand_star', 'WAND', 'Star Wand', 9, 'COMMON', 1, 1, 12],
  ['wand_crystal', 'WAND', 'Crystal Wand', 16, 'RARE', 1, 1, 16],
  ['wand_moon', 'WAND', 'Moon Wand', 24, 'RARE', 1, 1, 20],
  ['wand_phoenix', 'WAND', 'Phoenix Wand', 40, 'EPIC', 1, 1, 26],

  ['pet_frog', 'PET', 'Prince Frog', 6, 'COMMON', 1, 1, 4],
  ['pet_owl', 'PET', 'Wizard Owl', 10, 'COMMON', 1, 1, 7],
  ['pet_cat', 'PET', 'Starry Cat', 10, 'COMMON', 1, 1, 7],
  ['pet_bunny', 'PET', 'Cape Bunny', 12, 'COMMON', 1, 1, 8],
  ['pet_fox', 'PET', 'Spirit Fox', 22, 'RARE', 1, 1, 12],
  ['pet_dragon', 'PET', 'Baby Dragon', 44, 'EPIC', 1, 1, 18],

  ['hat_beret', 'HAT', 'Star Beret', 4, 'COMMON', 1, 1, 2],
  ['hat_flower', 'HAT', 'Flower Crown', 5, 'COMMON', 1, 1, 2],
  ['hat_bunny', 'HAT', 'Bunny Ears', 6, 'COMMON', 1, 1, 3],
  ['hat_wizard', 'HAT', 'Wizard Hat', 8, 'COMMON', 1, 1, 4],
  ['hat_witch', 'HAT', 'Moon Witch Hat', 9, 'COMMON', 1, 1, 4],
  ['hat_pumpkin', 'HAT', 'Pumpkin Head', 12, 'RARE', 1, 1, 5],
  ['hat_top', 'HAT', 'Magician Top Hat', 14, 'RARE', 1, 1, 6],
  ['hat_crown', 'HAT', 'Royal Crown', 32, 'EPIC', 1, 1, 9],

  ['back_backpack', 'BACK', 'Star Backpack', 4, 'COMMON', 1, 1, 2],
  ['back_cape_red', 'BACK', 'Hero Cape', 7, 'COMMON', 1, 1, 4],
  ['back_bat', 'BACK', 'Bat Wings', 9, 'COMMON', 1, 1, 5],
  ['back_fairy', 'BACK', 'Fairy Wings', 10, 'COMMON', 1, 1, 5],
  ['back_cape_star', 'BACK', 'Starry Night Cape', 14, 'RARE', 1, 1, 7],
  ['back_angel', 'BACK', 'Angel Wings', 18, 'RARE', 1, 1, 8],
  ['back_dragon', 'BACK', 'Dragon Wings', 22, 'RARE', 1, 1, 10],
  ['back_phoenix', 'BACK', 'Phoenix Wings', 44, 'EPIC', 1, 1, 14]
];

async function main() {
  const dry = process.argv.includes('--dry-run');
  const rows = ITEMS.map(function (r, i) {
    return {
      id: r[0], type: r[1], name: r[2], price: r[3], rarity: r[4], width: r[5], height: r[6],
      combat_power: r[7], image_url: '/img/magic/' + r[0] + '.webp', sort_order: i, is_active: true
    };
  });
  const fs = require('fs');
  const path = require('path');
  const missing = rows.filter(function (r) {
    return !fs.existsSync(path.join(__dirname, '..', 'public', r.image_url));
  });
  if (missing.length) throw new Error('Missing art: ' + missing.map(function (r) { return r.id; }).join(', '));
  console.log(rows.length + ' items' + (dry ? ' (dry run)' : ''));
  if (dry) return;
  const { error } = await getSupabase().from('game_items').upsert(rows, { onConflict: 'id' });
  if (error) throw new Error(error.message);
  console.log('game_items upserted');
}

main().catch(function (e) {
  console.error(e.message || e);
  process.exit(1);
});
