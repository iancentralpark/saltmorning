/**
 * Magic Academy pets: buy an egg, set it on a nest in the room and hatch it with English Booster sets
 * (fancier nests count each set for more), feed it from the pantry every day to level up 1-20 (~3.5 weeks at best)
 * and evolve through 5 stages. The active pet joins every spell in duels with a skill that grows with it.
 */
const game = require('./gameService');
const { getStudentDollarBalance } = require('./dollarService');
const { scopeVocabTenant } = require('./vocabTenant');
const { TIMEZONE } = require('./config');

const db = game.db;
const tenant = game.tenant;
const err = game.err;

const MAX_LEVEL = 20;
const STAGE_AT = [1, 4, 8, 13, 20];
/** On-screen size as a fraction of the hero height. Babies ~40%; fully grown ~75%. */
const STAGE_SCALE = [0.40, 0.48, 0.56, 0.66, 0.75];
const FEEDS_PER_DAY = 3;
const PET_BASE = { COMMON: 1.5, RARE: 1.8, EPIC: 2.2, MYTHICAL: 4.4 };
const PET_GROWTH = 0.06;
const PET_SKILL_MULT = { tackle: 1, special: 1.6, ult: 2.5 };
const SKILL_AT = { tackle: 1, special: STAGE_AT[2], ult: STAGE_AT[4] };
// 3 feasts a day = 150 XP, so Lv 20 (3,705 XP) takes at least ~25 days.
const FOOD_XP = { food_cookie: 10, food_milk: 12, food_candy: 15, food_fish: 18, food_pie: 25, food_steak: 35, food_feast: 50 };
const FOOD_PACK = { food_cookie: 10, food_milk: 10, food_candy: 8, food_fish: 8, food_pie: 10, food_steak: 5, food_feast: 5 };
const NEST_SPEED = { nest_basic: 1, nest_moss: 1.25, nest_crystal: 1.5, nest_phoenix: 2 };
const NEST_SIZE = 2;
const NICK_MAX = 12;
/** Pet mood follows studying: studied today = happy (meals give more XP), 3+ days without = lonely. */
const LONELY_DAYS = 3;
const HAPPY_FEED_MULT = 1.5;
const STUDY_CACHE_MS = 60 * 1000;
const MOOD_TEXT = {
  happy: '🤩 You studied today — I\'m so happy!',
  calm: '🙂 Let\'s study together today!',
  lonely: '🥺 I miss studying with you…'
};

/** stages: names of the 5 forms; skills: [tackle, special (stage 3), ultimate (stage 5)]; hatch: Booster sets on a Straw Nest. */
const SPECIES = {
  frog: { rarity: 'COMMON', icon: '🐸', hatch: 6, stages: ['Froglet Prince', 'Prince Frog', 'Knight Frog', 'King Frog', 'Emperor Frog'], skills: ['Bubble Hop', 'Lily Splash', 'Royal Tsunami'] },
  hamster: { rarity: 'COMMON', icon: '🐹', hatch: 6, stages: ['Peanut', 'Hammy', 'Explorer Hammy', 'Captain Hammy', 'Royal Hammy'], skills: ['Seed Toss', 'Cheek Cannon', 'Golden Seed Storm'] },
  owl: { rarity: 'COMMON', icon: '🦉', hatch: 7, stages: ['Owlet', 'Wizard Owl', 'Scholar Owl', 'Sage Owl', 'Archmage Owl'], skills: ['Feather Poke', 'Moon Hoot', 'Starfall'] },
  cat: { rarity: 'COMMON', icon: '🐱', hatch: 7, stages: ['Kitten', 'Starry Cat', 'Moon Cat', 'Comet Cat', 'Galaxy Cat'], skills: ['Paw Swipe', 'Moon Pounce', 'Galaxy Meow'] },
  bunny: { rarity: 'COMMON', icon: '🐰', hatch: 7, stages: ['Bun Bun', 'Cape Bunny', 'Hero Bunny', 'Knight Bunny', 'Moon Rabbit Lord'], skills: ['Bunny Kick', 'Carrot Slash', 'Moonlight Hop'] },
  penguin: { rarity: 'COMMON', icon: '🐧', hatch: 8, stages: ['Fluffy Chick', 'Scarf Penguin', 'Ice Mage Penguin', 'Frost Knight', 'Aurora Emperor'], skills: ['Belly Slide', 'Snowball Burst', 'Aurora Blizzard'] },
  slime: { rarity: 'RARE', icon: '💧', hatch: 9, stages: ['Droplet', 'Jelly Slime', 'Bubble Slime', 'Crystal Slime', 'King Slime'], skills: ['Boing Bump', 'Bubble Pop', 'Rainbow Jelly Crush'] },
  panda: { rarity: 'RARE', icon: '🐼', hatch: 10, stages: ['Panda Cub', 'Bamboo Panda', 'Panda Monk', 'Guardian Panda', 'Jade Emperor'], skills: ['Roly Poly', 'Bamboo Strike', 'Jade Cloud Palm'] },
  fox: { rarity: 'RARE', icon: '🦊', hatch: 11, stages: ['Fox Kit', 'Spirit Fox', 'Twin-Tail Fox', 'Ember Fox', 'Nine-Tail Fox'], skills: ['Tail Swish', 'Fox Fire', 'Nine-Tail Blaze'] },
  dragon: { rarity: 'EPIC', icon: '🐲', hatch: 14, stages: ['Hatchling', 'Baby Dragon', 'Young Dragon', 'Sky Dragon', 'Star Dragon'], skills: ['Tiny Flame', 'Dragon Breath', 'Star Dragon Roar'] },
  oyster: { rarity: 'EPIC', icon: '🦪', hatch: 14, stages: ['Baby Oyster', 'Oyster Puff', 'Pearl Oyster', 'Coral Knight Oyster', 'Pearl Emperor'], skills: ['Shell Bonk', 'Pearl Shot', 'Tidal Pearl Storm'] },
  gumiho: { rarity: 'EPIC', icon: '🦊', hatch: 12, stages: ['Blue Kit', 'Twin-Tail Kit', 'Star Fox', 'Moon Gumiho', 'Nine-Tail Gumiho'], skills: ['Tail Gleam', 'Star Wand', 'Aurora Tails'] },
  redpanda: { rarity: 'RARE', icon: '🧡', hatch: 10, stages: ['Rusty Cub', 'Bamboo Scout', 'Maple Panda', 'Lantern Panda', 'Autumn King'], skills: ['Tail Twirl', 'Bamboo Roll', 'Maple Storm'] },
  axolotl: { rarity: 'RARE', icon: '🩷', hatch: 9, stages: ['Pinklet', 'Gill Buddy', 'Coral Axie', 'Tide Axie', 'Pearl Empress'], skills: ['Gill Flip', 'Bubble Kiss', 'Coral Wave'] },
  dolphin: { rarity: 'RARE', icon: '🐬', hatch: 10, stages: ['Splash Pup', 'Wave Rider', 'Coral Dolphin', 'Tide Singer', 'Ocean Crown'], skills: ['Nose Boop', 'Wave Dash', 'Tidal Leap'] },
  trex: { rarity: 'EPIC', icon: '🦖', hatch: 12, stages: ['Tiny Tooth', 'Stomp Cub', 'Jungle Rex', 'Thunder Rex', 'King Tyranno'], skills: ['Tiny Chomp', 'Stomp Quake', 'Rex Roar'] },
  unicorn: { rarity: 'EPIC', icon: '🦄', hatch: 12, stages: ['Sparkle Foal', 'Pastel Unicorn', 'Star Unicorn', 'Rainbow Unicorn', 'Celestial Crown'], skills: ['Horn Tap', 'Star Gallop', 'Rainbow Burst'] },
  turtle: { rarity: 'RARE', icon: '🐢', hatch: 10, stages: ['Shell Tot', 'Pond Scout', 'Reef Turtle', 'Tide Guardian', 'Ocean King'], skills: ['Shell Bonk', 'Slow Surge', 'Tidal Shell Slam'] },
  capybara: { rarity: 'RARE', icon: '🦫', hatch: 10, stages: ['Soft Pup', 'Pond Cub', 'Flower Capy', 'Orange Capy', 'Hydro King'], skills: ['Nose Nuzzle', 'Chill Splash', 'Hydro Hug'] },
  hedgehog: { rarity: 'RARE', icon: '🦔', hatch: 11, stages: ['Prickle Pup', 'Leaf Hog', 'Berry Scout', 'Star Hog', 'Crown Hedgehog'], skills: ['Spike Roll', 'Berry Toss', 'Quill Storm'] },
  chicken: { rarity: 'COMMON', icon: '🐔', hatch: 8, stages: ['Peep Chick', 'Fluff Chick', 'Yard Hen', 'Proud Rooster', 'Golden King'], skills: ['Peck Peck', 'Wing Flap', 'Dawn Crow'] },
  pig: { rarity: 'COMMON', icon: '🐷', hatch: 8, stages: ['Pink Piglet', 'Apple Piglet', 'Spotted Pig', 'Flower Pig', 'King Pig'], skills: ['Snout Boop', 'Apple Roll', 'Royal Oink'] },
  giraffe: { rarity: 'RARE', icon: '🦒', hatch: 10, stages: ['Spot Calf', 'Leaf Giraffe', 'Scarf Giraffe', 'Star Giraffe', 'Crown Giraffe'], skills: ['Nose Boop', 'Leaf Swing', 'Crown Reach'] },
  salt: { rarity: 'MYTHICAL', icon: '🧂', hatch: 16, stages: ['Salt Pinch', 'Flag Sprout', 'Book Hopper', 'Academy Salt', 'Mythic Salt'], skills: ['Flag Tap', 'Salt Burst', 'Academy Shine'] },
  butterfly: { rarity: 'RARE', icon: '🦋', hatch: 10, stages: ['Dew Caterpillar', 'Leaf Caterpillar', 'Silk Chrysalis', 'Bloom Butterfly', 'Garden Butterfly'], skills: ['Wing Tap', 'Petal Gust', 'Garden Shine'] },
  ostrich: { rarity: 'RARE', icon: '🐦', hatch: 10, stages: ['Fluff Chick', 'Leaf Chick', 'Longneck Ostrich', 'Savanna Ostrich', 'Crown Ostrich'], skills: ['Beak Tap', 'Long Stride', 'Crown Dash'] }
};

const IMG = '/img/magic/pet/evo/';
const ASSET_V = '20261222b';

/** 60 XP for Lv 2, +15 more for each level after. */
function xpForLevel(level) {
  const n = level - 1;
  return 60 * n + 15 * n * (n - 1) / 2;
}

function ymd(at) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE || 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(at));
}

/** Hungry until fed each day (a pet that hatched today is still full). */
function isHungry(row) {
  if (!row.hatched_at) return false;
  const today = game.todayStr();
  return row.fed_date !== today && ymd(row.hatched_at) !== today;
}

function levelFromXp(xp) {
  let level = 1;
  while (level < MAX_LEVEL && xp >= xpForLevel(level + 1)) level += 1;
  return level;
}

function stageOf(level) {
  return STAGE_AT.filter(function (at) { return level >= at; }).length;
}

/** Grows with level inside each evolution band so size climbs toward the next stage. */
function petScale(stage, level) {
  const i = Math.max(0, Math.min(STAGE_SCALE.length - 1, (stage || 1) - 1));
  if (i >= STAGE_SCALE.length - 1) return STAGE_SCALE[i];
  const lvl0 = STAGE_AT[i];
  const lvl1 = STAGE_AT[i + 1];
  const t = Math.max(0, Math.min(1, (level - lvl0) / Math.max(1, lvl1 - lvl0)));
  return Math.round((STAGE_SCALE[i] + (STAGE_SCALE[i + 1] - STAGE_SCALE[i]) * t) * 1000) / 1000;
}

function petAttack(rarity, level) {
  return (PET_BASE[rarity] || PET_BASE.COMMON) * (1 + PET_GROWTH * (level - 1));
}

/** Which pet skill answers the hero's spell (falls back to the best one learned). */
function petSkillFor(heroSkill, stage) {
  if (heroSkill === 'ult' && stage >= 5) return 'ult';
  if ((heroSkill === 'ult' || heroSkill === 'power') && stage >= 3) return 'special';
  return 'tackle';
}

function stillUrl(species, stage) {
  return IMG + species + '_' + stage + '.webp?v=' + ASSET_V;
}

function petView(row, extra) {
  const sp = SPECIES[row.species];
  if (!sp) return null;
  const level = levelFromXp(row.xp);
  const stage = stageOf(level);
  const hatched = !!row.hatched_at;
  const today = game.todayStr();
  const fedToday = row.fed_date === today ? row.fed_today : 0;
  const view = {
    id: row.id,
    species: row.species,
    icon: sp.icon,
    rarity: sp.rarity,
    hatched: hatched,
    nickname: row.nickname || null,
    name: row.nickname || sp.stages[stage - 1],
    stageName: sp.stages[stage - 1],
    level: level,
    maxLevel: MAX_LEVEL,
    xp: row.xp,
    levelXp: xpForLevel(level),
    nextXp: level >= MAX_LEVEL ? null : xpForLevel(level + 1),
    stage: stage,
    scale: petScale(stage, level),
    imageUrl: hatched ? stillUrl(row.species, stage) : IMG + 'egg_' + row.species + '.webp?v=' + ASSET_V,
    eggUrl: IMG + 'egg_' + row.species + '.webp?v=' + ASSET_V,
    anim: !hatched ? null : stage === 5
      ? { idle: IMG + row.species + '_5_idle.webp?v=' + ASSET_V, walk: IMG + row.species + '_5_walk.webp?v=' + ASSET_V }
      : { walk: IMG + row.species + '_' + stage + '_walk.webp?v=' + ASSET_V },
    attack: Math.round(petAttack(sp.rarity, level) * 10) / 10,
    stages: sp.stages.map(function (name, i) {
      return { stage: i + 1, name: name, at: STAGE_AT[i], reached: hatched && stage > i, imageUrl: stillUrl(row.species, i + 1) };
    }),
    skills: ['tackle', 'special', 'ult'].map(function (id, i) {
      return { id: id, name: sp.skills[i], at: SKILL_AT[id], mult: PET_SKILL_MULT[id], learned: level >= SKILL_AT[id] };
    }),
    fedToday: fedToday,
    feedsLeft: Math.max(0, FEEDS_PER_DAY - fedToday),
    hungry: isHungry(row)
  };
  return Object.assign(view, extra || {});
}

const MAX_BUDDIES = 5;

/** The pets walking with the student, in slot order (up to 5). */
function buddyIds(profile) {
  if (!profile) return [];
  const extra = Array.isArray(profile.active_pet_ids) ? profile.active_pet_ids : [];
  const ids = [profile.active_pet_id].concat(extra).filter(Boolean).map(String);
  return ids.filter(function (id, i) { return ids.indexOf(id) === i; }).slice(0, MAX_BUDDIES);
}

/** Battle/look views of the hatched pets walking with the student (oldest slot first). */
async function activePetViews(studentId, profile) {
  const ids = buddyIds(profile);
  if (!ids.length) return [];
  const [{ data }, mood] = await Promise.all([
    db().from('game_pets').select('*').eq('tenant_id', tenant()).eq('student_id', String(studentId)).in('id', ids),
    moodOf(studentId)
  ]);
  const byId = {};
  (data || []).forEach(function (r) { byId[r.id] = r; });
  return ids.map(function (id) { return byId[id]; }).filter(function (r) { return r && r.hatched_at && SPECIES[r.species]; })
    .map(function (r) { return petView(r, { mood: mood.mood, moodText: mood.text }); })
    .filter(Boolean);
}

/** Battle/look view of the first active hatched pet (null if none). */
async function activePetView(studentId, profile) {
  const views = await activePetViews(studentId, profile);
  return views[0] || null;
}

const studyCache = new Map();

async function lastPassAt(table, sid) {
  const { data } = await scopeVocabTenant(db().from(table).select('created_at'))
    .eq('student_id', sid).eq('passed', true).order('created_at', { ascending: false }).limit(1);
  return data && data[0] ? data[0].created_at : null;
}

/** Days since the last passed English Booster set decide the pet's mood (cached a minute per student). */
async function moodOf(studentId) {
  const sid = String(studentId);
  const hit = studyCache.get(sid);
  if (hit && Date.now() - hit.at < STUDY_CACHE_MS) return hit.v;
  const [v, r] = await Promise.all([lastPassAt('vocab_test_attempts', sid), lastPassAt('reading_attempts', sid)]);
  const last = [v, r].filter(Boolean).sort().pop() || null;
  let mood = 'calm';
  if (last) {
    const days = Math.round((Date.parse(game.todayStr()) - Date.parse(ymd(last))) / 86400000);
    mood = days <= 0 ? 'happy' : (days >= LONELY_DAYS ? 'lonely' : 'calm');
  }
  const out = { mood: mood, text: MOOD_TEXT[mood] };
  studyCache.set(sid, { at: Date.now(), v: out });
  return out;
}

async function petsOf(studentId) {
  const { data, error } = await db().from('game_pets').select('*').eq('tenant_id', tenant())
    .eq('student_id', String(studentId)).order('created_at');
  if (error) throw new Error(error.message);
  return data || [];
}

async function loadPet(studentId, petId) {
  const { data, error } = await db().from('game_pets').select('*').eq('tenant_id', tenant())
    .eq('id', String(petId || '')).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.student_id !== String(studentId)) throw err('That pet is not yours.', 'NO_PET', 404);
  return data;
}

// ------------------------------------------------------------ Hatching (on a nest)

async function countPassed(table, sid, since) {
  const { count, error } = await scopeVocabTenant(db().from(table).select('id', { count: 'exact', head: true }))
    .eq('student_id', sid).eq('passed', true).gte('created_at', since);
  if (error) return 0;
  return Number(count) || 0;
}

/** English Booster sets (vocab + reading) passed since a time. */
async function setsSince(sid, since) {
  const [vocab, reading] = await Promise.all([
    countPassed('vocab_test_attempts', sid, since),
    countPassed('reading_attempts', sid, since)
  ]);
  return vocab + reading;
}

/** The student's nests: [{ id (inventory), item_id, is_placed, grid_x, grid_y }]. */
async function nestRows(sid) {
  const { data, error } = await db().from('game_inventory').select('id, item_id, is_placed, grid_x, grid_y')
    .eq('tenant_id', tenant()).eq('student_id', sid).in('item_id', Object.keys(NEST_SPEED)).order('acquired_at');
  if (error) throw new Error(error.message);
  return data || [];
}

function nestSpeed(itemId) {
  return NEST_SPEED[itemId] || 1;
}

/** Points earned on the current nest since it was set there (each set × nest speed). */
async function runPoints(sid, row, nestItemId) {
  if (!row.nest_inv_id || !row.incubate_at) return 0;
  return (await setsSince(sid, row.incubate_at)) * nestSpeed(nestItemId);
}

/** wobble 0-4 grows as the egg warms up; 5 = ready to hatch. */
async function hatchProgress(sid, row, nests) {
  if (!SPECIES[row.species]) {
    return { points: 0, need: 1, pct: 0, ready: false, inNest: false, nestInvId: null, nestItemId: null, speed: 0, wobble: 0 };
  }
  const need = SPECIES[row.species].hatch;
  const nest = row.nest_inv_id ? (nests || []).find(function (n) { return n.id === row.nest_inv_id; }) : null;
  let raw = (Number(row.hatch_points) || 0) + (nest ? await runPoints(sid, row, nest.item_id) : 0);
  if (String(sid) === game.MASTER_ID && nest) raw = need;
  const points = Math.min(need, Math.floor(raw * 100) / 100);
  const ready = raw >= need;
  return {
    points: points, need: need, pct: Math.min(1, raw / need), ready: ready,
    inNest: !!nest, nestInvId: nest ? nest.id : null, nestItemId: nest ? nest.item_id : null,
    speed: nest ? nestSpeed(nest.item_id) : 0,
    wobble: ready ? 5 : Math.min(4, Math.floor(raw / need * 5))
  };
}

function rectsOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** A free floor spot for a nest, mid-floor first (the bottom rows sit behind the chat bar). */
async function freeNestSpot(sid) {
  const inv = await game.inventoryOf(sid);
  const placed = inv.filter(function (r) { return r.is_placed; });
  const catalog = await game.itemsById(placed.map(function (r) { return r.item_id; }));
  const boxes = placed.map(function (r) {
    const it = catalog[r.item_id];
    if (!it || it.type === 'WALL' || /^rug_/.test(it.id)) return null;
    return { x: r.grid_x, y: r.grid_y, w: it.width, h: it.height };
  }).filter(Boolean);
  const front = game.GRID_ROWS - NEST_SIZE - 3;
  const rows = [];
  for (let y = front; y >= game.WALL_ROWS - 1; y--) rows.push(y);
  for (let y = front + 1; y <= game.GRID_ROWS - NEST_SIZE; y++) rows.push(y);
  for (const y of rows) {
    for (let x = 0; x <= game.GRID_COLS - NEST_SIZE; x++) {
      const box = { x: x, y: y, w: NEST_SIZE, h: NEST_SIZE };
      if (!boxes.some(function (b) { return rectsOverlap(box, b); })) return { x: x, y: y };
    }
  }
  return { x: 1, y: front };
}

async function placeNestIfNeeded(sid, nest) {
  if (nest.is_placed) return;
  const spot = await freeNestSpot(sid);
  const { error } = await db().from('game_inventory')
    .update({ is_placed: true, grid_x: spot.x, grid_y: spot.y, grid_z: (spot.y + NEST_SIZE) * 10 + 5, flipped: false })
    .eq('id', nest.id).eq('tenant_id', tenant()).eq('student_id', sid);
  if (error) throw new Error(error.message);
}

/**
 * Sets an egg on a nest (nestInvId = 'auto' picks the fastest free one; null takes it off).
 * Progress already earned is banked, so moving to a faster nest never loses anything.
 */
async function setNest(studentId, petId, nestInvId) {
  const sid = String(studentId);
  const row = await loadPet(sid, petId);
  if (row.hatched_at) throw err('Already hatched!', 'HATCHED');
  const nests = await nestRows(sid);
  const { data: busyRows, error: busyErr } = await db().from('game_pets').select('id, nest_inv_id')
    .eq('tenant_id', tenant()).eq('student_id', sid).not('nest_inv_id', 'is', null);
  if (busyErr) throw new Error(busyErr.message);
  const busy = {};
  (busyRows || []).forEach(function (r) { if (r.id !== row.id) busy[r.nest_inv_id] = true; });

  let nest = null;
  if (nestInvId === 'auto' || nestInvId === undefined) {
    nest = nests.filter(function (n) { return !busy[n.id]; })
      .sort(function (a, b) { return nestSpeed(b.item_id) - nestSpeed(a.item_id); })[0] || null;
    if (!nest) throw err('All your nests are busy. Get another nest in the Shop! 🪺', 'NO_NEST');
  } else if (nestInvId) {
    nest = nests.find(function (n) { return n.id === String(nestInvId); });
    if (!nest) throw err('That nest is not yours.', 'NOT_OWNED');
    if (busy[nest.id]) throw err('Another egg is already on that nest.', 'NEST_BUSY');
  }
  if (nest && nest.id === row.nest_inv_id) return { pet: petView(row, { hatch: await hatchProgress(sid, row, nests) }) };

  const old = row.nest_inv_id ? nests.find(function (n) { return n.id === row.nest_inv_id; }) : null;
  const banked = (Number(row.hatch_points) || 0) + (old ? await runPoints(sid, row, old.item_id) : 0);
  const patch = { nest_inv_id: nest ? nest.id : null, incubate_at: nest ? new Date().toISOString() : null, hatch_points: Math.round(banked * 100) / 100 };
  const { data, error } = await db().from('game_pets').update(patch).eq('id', row.id).is('hatched_at', null).select('*');
  if (error) {
    if (error.code === '23505') throw err('Another egg is already on that nest.', 'NEST_BUSY');
    throw new Error(error.message);
  }
  if (!data || !data.length) throw err('Already hatched!', 'HATCHED');
  if (nest) await placeNestIfNeeded(sid, nest);
  const fresh = await nestRows(sid);
  return { pet: petView(data[0], { hatch: await hatchProgress(sid, data[0], fresh) }) };
}

/** Nests packed away in decorate mode drop their eggs back to the Pets tab (progress banked). */
async function releaseNests(studentId, nestInvIds) {
  const sid = String(studentId);
  const ids = (nestInvIds || []).map(String);
  if (!ids.length) return;
  const { data } = await db().from('game_pets').select('id').eq('tenant_id', tenant()).eq('student_id', sid)
    .is('hatched_at', null).in('nest_inv_id', ids);
  for (const r of data || []) await setNest(sid, r.id, null);
}

/** Eggs sitting on placed nests, keyed by nest inventory id (for drawing rooms). */
async function nestEggs(studentId) {
  const sid = String(studentId);
  const [{ data, error }, nests] = await Promise.all([
    db().from('game_pets').select('*').eq('tenant_id', tenant()).eq('student_id', sid)
      .is('hatched_at', null).not('nest_inv_id', 'is', null),
    nestRows(sid)
  ]);
  if (error || !data || !data.length) return {};
  const progress = await Promise.all(data.map(function (r) { return hatchProgress(sid, r, nests); }));
  const out = {};
  data.forEach(function (r, i) {
    const h = progress[i];
    if (!h || !SPECIES[r.species]) return;
    out[r.nest_inv_id] = {
      petId: r.id, species: r.species, icon: SPECIES[r.species].icon,
      eggUrl: IMG + 'egg_' + r.species + '.webp?v=' + ASSET_V,
      points: h.points, need: h.need, pct: h.pct, ready: h.ready, wobble: h.wobble, speed: h.speed
    };
  });
  return out;
}

/** Called after an egg is bought or dropped from a chest; it goes straight onto a free nest if there is one. */
async function createEgg(studentId, eggItemId) {
  const species = String(eggItemId || '').replace(/^egg_/, '');
  if (!SPECIES[species]) throw err('That pet is not ready yet. Try again in a moment!', 'NO_SPECIES');
  const sid = String(studentId);
  const { data: existing } = await db().from('game_pets').select('*')
    .eq('tenant_id', tenant()).eq('student_id', sid).eq('species', species).maybeSingle();
  if (existing) {
    if (!existing.hatched_at && !existing.nest_inv_id) {
      try { return (await setNest(sid, existing.id, 'auto')).pet; }
      catch (e) { if (e.code !== 'NO_NEST') throw e; }
    }
    return petView(existing, { hatch: await hatchProgress(sid, existing, await nestRows(sid)) });
  }
  const { data, error } = await db().from('game_pets')
    .insert({ tenant_id: tenant(), student_id: sid, species: species })
    .select('*').maybeSingle();
  if (error && error.code !== '23505') throw new Error(error.message);
  if (!data) return null;
  try {
    return (await setNest(sid, data.id, 'auto')).pet;
  } catch (e) {
    if (e.code !== 'NO_NEST') throw e;
    return petView(data, { hatch: await hatchProgress(sid, data, []) });
  }
}

async function hatch(studentId, petId) {
  const sid = String(studentId);
  const row = await loadPet(sid, petId);
  if (row.hatched_at) throw err('Already hatched!', 'HATCHED');
  const progress = await hatchProgress(sid, row, await nestRows(sid));
  if (!progress.ready) throw err('Keep studying to warm up your egg!', 'NOT_READY');
  const { data, error } = await db().from('game_pets')
    .update({ hatched_at: new Date().toISOString(), nest_inv_id: null, incubate_at: null })
    .eq('id', row.id).is('hatched_at', null).select('*');
  if (error) throw new Error(error.message);
  if (!data || !data.length) throw err('Already hatched!', 'HATCHED');
  const profile = await game.readProfile(sid);
  if (!profile.active_pet_id) {
    await db().from('game_profiles').update({ active_pet_id: row.id }).eq('tenant_id', tenant()).eq('student_id', sid);
  }
  return { pet: petView(data[0]) };
}

// ------------------------------------------------------------ Pantry & feeding

async function pantry(sid) {
  const { data, error } = await db().from('game_pet_food').select('food_id, qty').eq('tenant_id', tenant()).eq('student_id', sid);
  if (error) throw new Error(error.message);
  const out = {};
  (data || []).forEach(function (r) { out[r.food_id] = Number(r.qty) || 0; });
  return out;
}

/** Adds food to the pantry (shop packs, chest drops); returns the new count. */
async function addFood(studentId, foodId, qty) {
  const { data, error } = await db().rpc('game_add_food', {
    p_tenant: tenant(), p_student: String(studentId), p_food: String(foodId), p_qty: Number(qty) || 0
  });
  if (error) throw new Error(error.message);
  return Number(data) || 0;
}

async function feed(studentId, classId, petId, foodId) {
  const sid = String(studentId);
  const food = String(foodId || '');
  if (!FOOD_XP[food]) throw err('Pick a food.', 'NO_ITEM');
  let row = await loadPet(sid, petId);
  if (!row.hatched_at) throw err('Hatch your egg first!', 'NOT_HATCHED');
  const today = game.todayStr();
  const fedToday = function (r) { return r.fed_date === today ? r.fed_today : 0; };
  if (fedToday(row) >= FEEDS_PER_DAY && !game.isMasterId(sid)) throw err('Your pet is full! Come back tomorrow. 💤', 'FULL');
  const mood = await moodOf(sid);
  const before = petView(row);
  const { data: left, error: useErr } = await db().rpc('game_use_food', { p_tenant: tenant(), p_student: sid, p_food: food });
  if (useErr) throw new Error(useErr.message);
  if (Number(left) < 0) throw err('You are out of that food. Buy pet food in the Shop! 🛒', 'NO_FOOD');
  const gain = before.level >= MAX_LEVEL ? 0 : Math.round(FOOD_XP[food] * (mood.mood === 'happy' ? HAPPY_FEED_MULT : 1));
  for (let i = 0; i < 4; i++) {
    const xp = Math.min(xpForLevel(MAX_LEVEL), row.xp + gain);
    let q = db().from('game_pets').update({
      xp: xp, level: levelFromXp(xp), fed_date: today, fed_today: fedToday(row) + 1, last_fed_at: new Date().toISOString()
    }).eq('id', row.id).eq('xp', row.xp).eq('fed_today', row.fed_today);
    q = row.fed_date ? q.eq('fed_date', row.fed_date) : q.is('fed_date', null);
    const { data, error } = await q.select('*');
    if (error) throw new Error(error.message);
    if (data && data.length) {
      const after = petView(data[0], { mood: mood.mood, moodText: mood.text });
      return {
        pet: after,
        studyBoost: mood.mood === 'happy',
        gained: after.xp - before.xp,
        wasHungry: before.hungry,
        foodLeft: Number(left),
        levelUp: after.level > before.level,
        evolved: after.stage > before.stage ? { from: before.stageName, to: after.stageName, fromUrl: before.imageUrl, toUrl: after.imageUrl } : null,
        learned: after.skills.filter(function (s, k) { return s.learned && !before.skills[k].learned; }).map(function (s) { return s.name; })
      };
    }
    row = await loadPet(sid, petId);
    if (fedToday(row) >= FEEDS_PER_DAY && !game.isMasterId(sid)) break;
  }
  await addFood(sid, food, 1);
  throw err('Please try again.', 'PET_BUSY', 409);
}

// ------------------------------------------------------------ Views & settings

async function getPets(studentId) {
  const sid = String(studentId);
  const profile = await game.ensureProfile(sid);
  const [rows, stock, dollars, catalog, nests, mood] = await Promise.all([
    petsOf(sid), pantry(sid), game.dollarsOf(sid), game.loadCatalog(), nestRows(sid), moodOf(sid)
  ]);
  const pets = [];
  for (const r of rows) {
    if (!SPECIES[r.species]) continue;
    const view = petView(r, r.hatched_at ? { mood: mood.mood, moodText: mood.text } : { hatch: await hatchProgress(sid, r, nests) });
    if (view) pets.push(view);
  }
  const ownedSpecies = {};
  rows.forEach(function (r) { ownedSpecies[r.species] = true; });
  const eggOn = {};
  rows.forEach(function (r) { if (!r.hatched_at && r.nest_inv_id) eggOn[r.nest_inv_id] = r.id; });
  const byId = {};
  catalog.forEach(function (it) { byId[it.id] = it; });
  return {
    activeId: profile.active_pet_id || null,
    activeIds: buddyIds(profile),
    duelPetId: profile.duel_pet_id || profile.active_pet_id || null,
    maxBuddies: MAX_BUDDIES,
    pets: pets,
    dollars: dollars,
    feedsPerDay: FEEDS_PER_DAY,
    happyFeedMult: HAPPY_FEED_MULT,
    foods: catalog.filter(function (it) { return it.type === 'FOOD'; }).map(function (it) {
      return { id: it.id, name: it.name.replace(/\s*×\d+$/, ''), packName: it.name, price: it.price, imageUrl: it.image_url,
        xp: FOOD_XP[it.id] || 0, pack: FOOD_PACK[it.id] || 1, owned: stock[it.id] || 0 };
    }),
    nests: nests.map(function (n) {
      const it = byId[n.item_id] || {};
      return { invId: n.id, itemId: n.item_id, name: it.name, imageUrl: it.image_url, speed: nestSpeed(n.item_id),
        isPlaced: !!n.is_placed, eggId: eggOn[n.id] || null };
    }),
    eggs: catalog.filter(function (it) { return it.type === 'EGG'; }).map(function (it) {
      const species = it.id.replace(/^egg_/, '');
      const sp = SPECIES[species] || {};
      return { id: it.id, species: species, name: it.name, price: it.price, rarity: it.id === 'egg_salt' ? 'MYTHICAL' : it.rarity, imageUrl: it.image_url,
        icon: sp.icon, finalName: sp.stages ? sp.stages[4] : null, hatchSets: sp.hatch || null, owned: !!ownedSpecies[species] };
    }),
    stageAt: STAGE_AT
  };
}

/** Toggles a hatched pet in the walking party (up to 5). The first slot stays in active_pet_id. */
async function setActive(studentId, petId) {
  const sid = String(studentId);
  const row = await loadPet(sid, petId);
  if (!row.hatched_at) throw err('Hatch your egg first!', 'NOT_HATCHED');
  const profile = await game.readProfile(sid);
  let ids = buddyIds(profile);
  const i = ids.indexOf(String(row.id));
  if (i >= 0) ids.splice(i, 1);
  else {
    if (ids.length >= MAX_BUDDIES) throw err('You can walk with up to ' + MAX_BUDDIES + ' pets. Tap one to send it home first.', 'BUDDIES_FULL');
    ids.push(String(row.id));
  }
  const { error } = await db().from('game_profiles')
    .update({ active_pet_id: ids[0] || null, active_pet_ids: ids.slice(1), updated_at: new Date().toISOString() })
    .eq('tenant_id', tenant()).eq('student_id', sid);
  if (error) throw new Error(error.message);
  return { ok: true, activeId: ids[0] || null, activeIds: ids };
}

/** Which hatched pet comes into the next duel. Walking buddies stay as they are. */
async function setDuelPet(studentId, petId) {
  const sid = String(studentId);
  const row = await loadPet(sid, petId);
  if (!row.hatched_at) throw err('Hatch your egg first!', 'NOT_HATCHED');
  const { error } = await db().from('game_profiles')
    .update({ duel_pet_id: row.id, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenant()).eq('student_id', sid);
  if (error) throw new Error(error.message);
  return { ok: true, duelPetId: row.id };
}

/** The pet that fights. Falls back to the first walking buddy. */
async function duelPetView(studentId, profile) {
  const sid = String(studentId);
  const want = profile && profile.duel_pet_id;
  if (want) {
    const { data } = await db().from('game_pets').select('*').eq('tenant_id', tenant()).eq('student_id', sid).eq('id', want).maybeSingle();
    if (data && data.hatched_at) {
      const mood = await moodOf(sid);
      return petView(data, { mood: mood.mood, moodText: mood.text });
    }
  }
  return activePetView(sid, profile);
}

async function rename(studentId, petId, name) {
  const sid = String(studentId);
  const row = await loadPet(sid, petId);
  const nick = String(name || '').replace(/[<>]/g, '').trim().slice(0, NICK_MAX) || null;
  const { error } = await db().from('game_pets').update({ nickname: nick }).eq('id', row.id);
  if (error) throw new Error(error.message);
  return { ok: true, nickname: nick };
}

module.exports = {
  SPECIES,
  MAX_LEVEL,
  STAGE_AT,
  PET_SKILL_MULT,
  FOOD_PACK,
  NEST_SPEED,
  petAttack,
  petSkillFor,
  petView,
  activePetView,
  activePetViews,
  duelPetView,
  setDuelPet,
  moodOf,
  createEgg,
  hatch,
  setNest,
  releaseNests,
  nestEggs,
  addFood,
  feed,
  getPets,
  setActive,
  rename,
  _test: { xpForLevel, levelFromXp, stageOf }
};
