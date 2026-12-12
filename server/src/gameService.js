/**
 * Magic Academy (Mr.Park only): Magic Room housing + async Magic Duel.
 * Dollars are spent through the game_buy_item RPC (row-locked, never negative).
 */
const { getSupabase } = require('./supabaseClient');
const { TIMEZONE } = require('./config');
const { getVocabTenantId } = require('./vocabTenant');
const { tierForGrade } = require('./vocabPlacementService');
const { getStudentDollarBalance, afterDollarWrite } = require('./dollarService');
const heroLv = require('./gameHeroLevel');

const GRID_COLS = 10;
const GRID_ROWS = 20;
const WALL_ROWS = 11;
const MAX_PLACED = 60;
const DUELS_PER_DAY = 5;
const SAME_OPPONENT_PER_DAY = 2;
const START_TROPHIES = 1000;
const MATCH_WINDOWS = [100, 200, 400];
const ELO_K = 30;
const HERO_CHANGE_PRICE = 50;
const MATCH_LEVEL_GAP = 4;
const MATCH_LEVEL_SAMPLE = 6;
const BOT_TROPHY_SCALE = 0.5;
const IDLE_GRACE_DAYS = 7;
const IDLE_DRIFT = 0.05;
const BOT_NAMES = ['Training Golem', 'Practice Scarecrow', 'Clockwork Owl', 'Mirror Apprentice'];
const HEROES = ['wizard', 'witch', 'cat', 'knight', 'elf', 'robot', 'fox', 'fairy', 'tiger', 'alien', 'priestess', 'ronin', 'vampire'];
const EQUIP_FIELDS = {
  WAND: 'equipped_wand_inv', PET: 'equipped_pet_inv', ROOM: 'room_bg_inv',
  HAT: 'equipped_hat_inv', BACK: 'equipped_back_inv'
};
const TOGGLE_OFF_TYPES = { PET: true, HAT: true, BACK: true };
const LEAGUES = [
  { id: 'apprentice', name: 'Apprentice', icon: '🌱', min: 0 },
  { id: 'adept', name: 'Adept', icon: '✨', min: 1050 },
  { id: 'mage', name: 'Mage', icon: '🔮', min: 1150 },
  { id: 'archmage', name: 'Archmage', icon: '🌟', min: 1300 },
  { id: 'grandmaster', name: 'Grandmaster', icon: '👑', min: 1500 }
];

/** Students who never picked a hero still get a stable one (e.g. when they defend a duel). */
function heroFor(profile, studentId) {
  if (profile && HEROES.indexOf(profile.character_id) >= 0) return profile.character_id;
  const s = String(studentId || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return HEROES[h % HEROES.length];
}

function db() {
  return getSupabase();
}

function tenant() {
  return getVocabTenantId();
}

function err(message, code, status) {
  const e = new Error(message);
  e.code = code;
  e.status = status || 400;
  return e;
}

function todayStr() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE || 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

function seasonKey() {
  return todayStr().slice(0, 7);
}

function leagueFor(trophies) {
  let out = LEAGUES[0];
  LEAGUES.forEach(function (l) { if (trophies >= l.min) out = l; });
  return out;
}

/** Monthly trophy seasons are retired. Trophies stay as a hidden matchmaking rating and are not reset. */
async function ensureSeason() {
  return seasonKey();
}

let enabledCache = { at: 0, ids: null, caps: {} };

async function loadEnabled() {
  if (enabledCache.ids && Date.now() - enabledCache.at < 60 * 1000) return enabledCache;
  const { data, error } = await db().from('vocab_class_settings').select('class_id, game_duels_per_day')
    .eq('tenant_id', tenant()).eq('game_enabled', true);
  if (error) throw new Error(error.message);
  const caps = {};
  (data || []).forEach(function (r) { caps[String(r.class_id)] = Number(r.game_duels_per_day) || DUELS_PER_DAY; });
  enabledCache = { at: Date.now(), ids: new Set(Object.keys(caps)), caps: caps };
  return enabledCache;
}

async function enabledClassIds() {
  return (await loadEnabled()).ids;
}

async function duelCap(classId) {
  return (await loadEnabled()).caps[String(classId)] || DUELS_PER_DAY;
}

function clearEnabledCache() {
  enabledCache = { at: 0, ids: null, caps: {} };
}

async function isGameEnabled(classId) {
  if (!require('./vocabTenant').isHostTenant()) return false;
  return (await enabledClassIds()).has(String(classId));
}

async function assertGameEnabled(classId) {
  if (!(await isGameEnabled(classId))) throw err('Magic Academy is not open for your class yet.', 'GAME_OFF', 403);
}

/** game_items only changes through migrations (which redeploy), so a short in-memory cache is safe. */
const ITEM_CACHE_MS = 5 * 60 * 1000;
let itemCache = { at: 0, all: null, byId: {}, loading: null };

function allItems() {
  if (itemCache.all && Date.now() - itemCache.at < ITEM_CACHE_MS) return Promise.resolve(itemCache.all);
  if (itemCache.loading) return itemCache.loading;
  itemCache.loading = db().from('game_items').select('*').order('type').order('sort_order').order('price')
    .then(function (res) {
      if (res.error) throw new Error(res.error.message);
      const byId = {};
      (res.data || []).forEach(function (it) { byId[it.id] = it; });
      itemCache = { at: Date.now(), all: res.data || [], byId: byId, loading: null };
      return itemCache.all;
    }, function (e) {
      itemCache.loading = null;
      throw e;
    });
  return itemCache.loading;
}

const LIMITED_EVENTS = {
  10: { icon: '🎃', name: 'Halloween' },
  11: { icon: '🍂', name: 'Autumn Harvest' },
  12: { icon: '🎄', name: 'Christmas' }
};

function kstNow() {
  return new Date(Date.now() + 9 * 3600 * 1000);
}

/** Limited items (limited_month set) are only sold, dropped and shown in the shop during that month (KST). */
function inSeason(it) {
  return !it.limited_month || Number(it.limited_month) === kstNow().getUTCMonth() + 1;
}

function limitedEvent() {
  const now = kstNow();
  const month = now.getUTCMonth() + 1;
  const ev = LIMITED_EVENTS[month];
  if (!ev) return null;
  const end = Date.UTC(now.getUTCFullYear(), month, 1);
  return Object.assign({ month: month, daysLeft: Math.max(1, Math.ceil((end - now.getTime()) / 86400000)) }, ev);
}

async function loadCatalog() {
  return (await allItems()).filter(function (it) { return it.is_active && inSeason(it); });
}

async function itemsById(ids) {
  const uniq = Array.from(new Set((ids || []).filter(Boolean)));
  if (!uniq.length) return {};
  await allItems();
  const map = {};
  const missing = [];
  uniq.forEach(function (id) {
    if (itemCache.byId[id]) map[id] = itemCache.byId[id];
    else missing.push(id);
  });
  if (missing.length) {
    const { data, error } = await db().from('game_items').select('*').in('id', missing);
    if (error) throw new Error(error.message);
    (data || []).forEach(function (it) { map[it.id] = it; });
  }
  return map;
}

/** The teacher's own game identity: no students row, so it never shows up in duels, rankings or class lists. */
const MASTER_ID = 'MASTER';
const MASTER_NAME = '👑 Mr. Park';
const MASTER_BROOKS_ID = 'MASTER_BROOKS';
const MASTER_BROOKS_NAME = '👑 Ms. Brooks';

function isMasterId(studentId) {
  const id = String(studentId || '');
  return id === MASTER_ID || id === MASTER_BROOKS_ID;
}

function masterName(studentId) {
  return String(studentId) === MASTER_BROOKS_ID ? MASTER_BROOKS_NAME : MASTER_NAME;
}

function masterIdForPersona(persona) {
  return persona === 'brooks' ? MASTER_BROOKS_ID : MASTER_ID;
}
const PLAZA_ID = 'plaza';
/** Shared places anyone can walk into. Decor is drawn into the background art. */
const PUBLIC_PLACES = {
  plaza: { name: 'Magic Plaza', imageUrl: '/img/magic/plaza.webp' },
  central: { name: 'Central Park', imageUrl: '/img/magic/central_park.webp' },
  hadoji: { name: 'Haedoji Park', imageUrl: '/img/magic/hadoji_park.webp' },
  mrpark: { name: 'Mr. Park', imageUrl: '/img/magic/mrpark_class.webp' }
};
const MASTER_DOLLARS = 999999;

/** The master shops for free so the teacher can try everything. */
function dollarsOf(studentId) {
  return isMasterId(studentId) ? Promise.resolve(MASTER_DOLLARS) : getStudentDollarBalance(String(studentId));
}

function displayName(stu, studentId) {
  if (isMasterId(studentId)) return masterName(studentId);
  return stu ? stu.name : String(studentId);
}

function isPublicPlace(id) {
  return Object.prototype.hasOwnProperty.call(PUBLIC_PLACES, String(id));
}

/** The shared square every class can walk into. Decor is drawn into the background art. */
function getPlaza() {
  return getWorld(PLAZA_ID);
}

function getWorld(id) {
  const w = PUBLIC_PLACES[String(id)];
  if (!w) throw err('That place is not open.', 'NOT_FOUND', 404);
  return {
    studentId: String(id),
    name: w.name,
    isPlaza: String(id) === PLAZA_ID,
    isWorld: true,
    room: { id: String(id), imageUrl: w.imageUrl },
    grid: { cols: GRID_COLS, rows: GRID_ROWS, wallRows: WALL_ROWS },
    placed: []
  };
}

const studentCache = new Map();
const STUDENT_TTL_MS = 60 * 1000;

async function studentRow(studentId) {
  const sid = String(studentId);
  const hit = studentCache.get(sid);
  if (hit && Date.now() - hit.at < STUDENT_TTL_MS) return hit.row;
  const { data, error } = await db().from('students').select('id, name, class_id, status')
    .eq('id', sid).maybeSingle();
  if (error) throw new Error(error.message);
  studentCache.set(sid, { at: Date.now(), row: data });
  return data;
}

async function readProfile(studentId) {
  await ensureSeason();
  const { data, error } = await db().from('game_profiles').select('*')
    .eq('tenant_id', tenant()).eq('student_id', String(studentId)).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function inventoryOf(studentId) {
  const { data, error } = await db().from('game_inventory').select('*')
    .eq('tenant_id', tenant()).eq('student_id', String(studentId)).order('acquired_at');
  if (error) throw new Error(error.message);
  return data || [];
}

/** First visit: create the profile and hand out every free (price 0) starter item, equipped. */
async function ensureProfile(studentId) {
  const sid = String(studentId);
  let profile = await readProfile(sid);
  if (profile) return profile;
  const { data: created, error } = await db().from('game_profiles')
    .upsert({ tenant_id: tenant(), student_id: sid, trophies: START_TROPHIES, season_key: seasonKey(), season_peak: START_TROPHIES }, { onConflict: 'tenant_id,student_id', ignoreDuplicates: true })
    .select();
  if (error) throw new Error(error.message);
  if (!created || !created.length) return readProfile(sid);

  const starters = (await loadCatalog()).filter(function (it) { return it.price === 0; });
  if (starters.length) {
    const { data: inv, error: invErr } = await db().from('game_inventory')
      .insert(starters.map(function (it) {
        return { tenant_id: tenant(), student_id: sid, item_id: it.id, price_paid: 0 };
      }))
      .select();
    if (invErr) throw new Error(invErr.message);
    const patch = {};
    (inv || []).forEach(function (row) {
      const it = starters.find(function (s) { return s.id === row.item_id; });
      if (!it) return;
      if (it.type === 'WAND' && !patch.equipped_wand_inv) patch.equipped_wand_inv = row.id;
      if (it.type === 'PET' && !patch.equipped_pet_inv) patch.equipped_pet_inv = row.id;
      if (it.type === 'ROOM' && !patch.room_bg_inv) patch.room_bg_inv = row.id;
    });
    if (Object.keys(patch).length) {
      await db().from('game_profiles').update(patch).eq('tenant_id', tenant()).eq('student_id', sid);
    }
  }
  return readProfile(sid);
}

function equippedItem(profile, inventory, catalog, field) {
  const invId = profile && profile[field];
  if (!invId) return null;
  const row = inventory.find(function (r) { return r.id === invId; });
  return row ? (catalog[row.item_id] || null) : null;
}

/** Shop "NEW" badge window — items created within this many days. */
const NEW_ITEM_DAYS = 7;

function isNewItem(it) {
  if (!it || !it.created_at) return false;
  var age = Date.now() - new Date(it.created_at).getTime();
  return age >= 0 && age < NEW_ITEM_DAYS * 86400000;
}

/** Bump when magic item art files change so browsers/SW drop stale sprites. */
const ART_BUST = '20261204b';

function withArtBust(url) {
  if (!url) return url;
  var base = String(url).split('?')[0];
  return base + '?v=' + ART_BUST;
}

function itemView(it) {
  if (!it) return null;
  return {
    id: it.id, type: it.type, name: it.name, price: it.price,
    rarity: it.id === 'egg_salt' ? 'MYTHICAL' : it.rarity,
    imageUrl: withArtBust(it.image_url), combatPower: it.combat_power, width: it.width, height: it.height,
    limited: it.limited_month || null, isNew: isNewItem(it)
  };
}

async function vocabState(studentId) {
  const { data, error } = await db().from('vocab_student_state')
    .select('grade_level, promotion_score, tier_name, placement_at')
    .eq('tenant_id', tenant()).eq('student_id', String(studentId)).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

function heroChangeInfo(profile) {
  if (profile && isMasterId(profile.student_id)) return { canChange: true, free: true, nextAt: null };
  if (!profile || HEROES.indexOf(profile.character_id) < 0) return { canChange: true, free: true, nextAt: null };
  if (!(Number(profile.hero_changes) > 0)) return { canChange: true, free: true, nextAt: null };
  return { canChange: true, free: false, price: HERO_CHANGE_PRICE, nextAt: null };
}

function levelView(lv) {
  return {
    level: lv.level, xp: lv.xp, levelXp: lv.levelXp, nextXp: lv.nextXp,
    studyXp: lv.studyXp, battleXp: lv.battleXp, unlocked: heroLv.unlocked(lv.level), unlockAt: heroLv.UNLOCK
  };
}

const profileFlight = new Map();

async function getProfileView(studentId, classId) {
  const key = String(studentId) + ':' + String(classId || '');
  const pending = profileFlight.get(key);
  if (pending) return pending;
  const job = buildProfileView(studentId, classId).then(function (view) {
    profileFlight.delete(key);
    return view;
  }, function (e) {
    profileFlight.delete(key);
    throw e;
  });
  profileFlight.set(key, job);
  return job;
}

async function buildProfileView(studentId, classId) {
  const sid = String(studentId);
  const petSvc = require('./gamePetService');
  const early = Promise.all([inventoryOf(sid), studentRow(sid), vocabState(sid), dollarsOf(sid), petSvc.nestEggs(sid), roomLikes(sid, null)]);
  early.catch(function () { /* awaited below */ });
  const profile = await ensureProfile(sid);
  const [[inv0, stu, state, balance, eggs, likes], lv, pet] = await Promise.all([
    early, heroLv.heroLevel(sid, profile), petSvc.activePetViews(sid, profile)
  ]);
  // A brand-new profile gets its starter items inside ensureProfile, after the early read.
  const inventory = inv0.length ? inv0 : await inventoryOf(sid);
  const catalog = await itemsById(inventory.map(function (r) { return r.item_id; }));
  const wand = equippedItem(profile, inventory, catalog, 'equipped_wand_inv');
  const room = equippedItem(profile, inventory, catalog, 'room_bg_inv');
  const hat = equippedItem(profile, inventory, catalog, 'equipped_hat_inv');
  const back = equippedItem(profile, inventory, catalog, 'equipped_back_inv');
  let duelPet = pet.find(function (p) { return profile.duel_pet_id && String(p.id) === String(profile.duel_pet_id); }) || null;
  if (profile.duel_pet_id && !duelPet) duelPet = await petSvc.duelPetView(sid, profile);
  if (!duelPet) duelPet = pet[0] || null;
  const power = heroLv.computePower(lv.level, [wand, hat, back], profile.buff_state === 'active');
  const duelsToday = profile.duels_date === todayStr() ? profile.duels_today : 0;
  const cap = await duelCap(classId || (stu && stu.class_id));
  return {
    studentId: sid,
    name: displayName(stu, sid),
    master: isMasterId(sid),
    title: require('./gameTitleService').titleView(profile.title),
    characterId: HEROES.indexOf(profile.character_id) >= 0 ? profile.character_id : null,
    heroes: HEROES,
    heroChange: heroChangeInfo(profile),
    tutorialStep: profile.tutorial_step || 0,
    hero: levelView(lv),
    placed: !!(state && state.placement_at),
    classId: classId || (stu && stu.class_id) || null,
    tierName: state ? (state.tier_name || tierForGrade(state.grade_level).name) : null,
    dollars: balance,
    trophies: profile.trophies,
    league: (function (lg) { return { id: lg.id, name: lg.name, icon: lg.icon }; })(leagueFor(profile.trophies)),
    wins: profile.wins,
    losses: profile.losses,
    buffState: profile.buff_state,
    power: power,
    duels: { today: duelsToday, max: cap, left: Math.max(0, cap - duelsToday) },
    equipped: {
      wandInv: profile.equipped_wand_inv, petInv: profile.equipped_pet_inv, roomInv: profile.room_bg_inv,
      hatInv: profile.equipped_hat_inv, backInv: profile.equipped_back_inv,
      wand: itemView(wand), pet: pet[0] || null, pets: pet, duelPet: duelPet, room: itemView(room), hat: itemView(hat), back: itemView(back)
    },
    grid: { cols: GRID_COLS, rows: GRID_ROWS, wallRows: WALL_ROWS, maxPlaced: MAX_PLACED },
    roomScore: roomScore(inventory.filter(function (r) { return r.is_placed; }).map(function (r) { return catalog[r.item_id]; }), room),
    roomLikes: likes,
    inventory: inventory.map(function (r) {
      return {
        id: r.id, itemId: r.item_id, isPlaced: r.is_placed, x: r.grid_x, y: r.grid_y, z: r.grid_z,
        flipped: r.flipped, lightOff: !!r.light_off, item: itemView(catalog[r.item_id]), egg: eggs[r.id] || null
      };
    })
  };
}

async function getShop(studentId) {
  const pets = require('./gamePetService');
  const sid = String(studentId);
  const [catalog, inventory, balance, profile, eggNests] = await Promise.all([
    loadCatalog(), inventoryOf(sid), dollarsOf(sid), readProfile(sid),
    db().from('game_pets').select('nest_inv_id').eq('tenant_id', tenant()).eq('student_id', sid)
      .is('hatched_at', null).not('nest_inv_id', 'is', null)
  ]);
  if (eggNests.error) throw new Error(eggNests.error.message);
  const owned = {};
  inventory.forEach(function (r) { owned[r.item_id] = (owned[r.item_id] || 0) + 1; });
  const wearing = {};
  if (profile) {
    [profile.equipped_wand_inv, profile.equipped_hat_inv, profile.equipped_back_inv, profile.equipped_pet_inv, profile.room_bg_inv]
      .forEach(function (id) { if (id) wearing[id] = true; });
  }
  const nestBusy = {};
  (eggNests.data || []).forEach(function (r) { nestBusy[r.nest_inv_id] = true; });
  const byItem = {};
  catalog.forEach(function (it) { byItem[it.id] = it; });
  const sell = inventory.filter(function (r) {
    const it = byItem[r.item_id];
    return it && SELL_TYPES[it.type];
  }).map(function (r) {
    const it = byItem[r.item_id];
    return {
      inventoryId: r.id, name: it.name, imageUrl: withArtBust(it.image_url), type: it.type, rarity: it.rarity,
      paid: r.price_paid || 0, sellFor: sellPrice(r.price_paid),
      placed: !!r.is_placed, equipped: !!wearing[r.id], nestBusy: !!nestBusy[r.id]
    };
  });
  const ev = limitedEvent();
  return {
    dollars: balance,
    sell: sell,
    limited: ev && catalog.some(function (it) { return Number(it.limited_month) === ev.month; }) ? ev : null,
    items: catalog.filter(function (it) { return it.price > 0; }).map(function (it) {
      const extra = { owned: owned[it.id] || 0 };
      if (it.type === 'FOOD') extra.pack = pets.FOOD_PACK[it.id] || 1;
      if (it.type === 'BOOST' && it.id === 'cx_letter_5') extra.pack = 5;
      if (it.type === 'NEST') extra.speed = pets.NEST_SPEED[it.id] || 1;
      if (it.type === 'EGG') {
        const sp = pets.SPECIES[it.id.replace(/^egg_/, '')];
        extra.hatchSets = sp ? sp.hatch : null;
      }
      return Object.assign(itemView(it), extra);
    })
  };
}

const SELL_TYPES = { FURNITURE: true, WALL: true, NEST: true, HAT: true, BACK: true, WAND: true, ROOM: true };

/** Half of what they paid, nearest dollar (.5 rounds up). A gift (paid $0) sells for $1. */
function sellPrice(paid) {
  paid = Math.floor(Number(paid) || 0);
  if (paid <= 0) return 1;
  return Math.round(paid / 2);
}

/** Wands, pets, rooms and wearables are one-per-student; furniture can be bought again. */
async function buyItem(studentId, classId, itemId) {
  const sid = String(studentId);
  await ensureProfile(sid);
  const items = await itemsById([itemId]);
  const item = items[itemId];
  if (!item || !item.is_active || item.price <= 0) throw err('That item is not in the shop.', 'NO_ITEM');
  if (!inSeason(item)) throw err('That limited item comes back next year!', 'NOT_IN_SEASON');
  const pets = require('./gamePetService');
  if (EQUIP_FIELDS[item.type] || item.type === 'EGG') {
    const { data: ownedRows, error } = await db().from('game_inventory').select('id')
      .eq('tenant_id', tenant()).eq('student_id', sid).eq('item_id', itemId).limit(1);
    if (error) throw new Error(error.message);
    if (ownedRows && ownedRows.length) {
      // Egg inventory can land before the pet row if deploy lagged — repair instead of blocking.
      if (item.type === 'EGG') {
        const pet = await pets.createEgg(sid, item.id);
        const dollars = isMasterId(sid) ? MASTER_DOLLARS : await getStudentDollarBalance(sid);
        return { ok: true, inventoryId: ownedRows[0].id, dollars: Number(dollars), item: itemView(item), pet: pet };
      }
      throw err('You already own this.', 'ALREADY_OWNED');
    }
  }
  let data;
  if (isMasterId(sid)) {
    const { data: row, error } = await db().from('game_inventory')
      .insert({ tenant_id: tenant(), student_id: sid, item_id: itemId, price_paid: 0 }).select('id').single();
    if (error) throw new Error(error.message);
    data = { ok: true, inventoryId: row.id, balance: MASTER_DOLLARS };
  } else {
    const res = await db().rpc('game_buy_item', {
      p_tenant: tenant(), p_student: sid, p_class: classId ? String(classId) : null, p_item: itemId
    });
    if (res.error) throw new Error(res.error.message);
    data = res.data;
  }
  if (!data || !data.ok) {
    if (data && data.code === 'NOT_ENOUGH') {
      throw err('Not enough dollars yet — study a bit more!', 'NOT_ENOUGH');
    }
    if (data && data.code === 'ALREADY_OWNED') throw err('You already own this.', 'ALREADY_OWNED');
    throw err('That item is not in the shop.', 'NO_ITEM');
  }
  if (!isMasterId(sid)) afterDollarWrite(classId);
  let foodQty;
  let boostQty;
  if (item.type === 'FOOD') {
    await db().from('game_inventory').delete().eq('id', data.inventoryId).eq('tenant_id', tenant());
    foodQty = await pets.addFood(sid, item.id, pets.FOOD_PACK[item.id] || 1);
  }
  if (item.type === 'BOOST') {
    await db().from('game_inventory').delete().eq('id', data.inventoryId).eq('tenant_id', tenant());
    const pack = item.id === 'cx_letter_5' ? 5 : 1;
    boostQty = await require('./gameCrosswordService').addLetters(sid, pack);
  }
  let pet = null;
  if (item.type === 'EGG') {
    try {
      pet = await pets.createEgg(sid, item.id);
    } catch (e) {
      await db().from('game_inventory').delete().eq('id', data.inventoryId).eq('tenant_id', tenant());
      throw e;
    }
  }
  return {
    ok: true, inventoryId: data.inventoryId, dollars: Number(data.balance),
    item: itemView(item), pet: pet, foodQty: foodQty, boostQty: boostQty
  };
}

/** Sell one owned piece back. Eggs, food, and pets stay. Payout is half of price_paid. */
async function sellItem(studentId, classId, inventoryId) {
  const sid = String(studentId);
  const inv = String(inventoryId || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(inv)) {
    throw err('That item is not yours.', 'NOT_OWNED');
  }
  const res = await db().rpc('game_sell_item', {
    p_tenant: tenant(), p_student: sid, p_class: classId ? String(classId) : null, p_inv: inv
  });
  if (res.error) throw new Error(res.error.message);
  const data = res.data;
  if (!data || !data.ok) {
    if (data && data.code === 'NEST_BUSY') throw err('Move the egg off this nest before you sell it.', 'NEST_BUSY');
    if (data && data.code === 'NOT_SELLABLE') throw err('Eggs, food, and pets can\'t be sold.', 'NOT_SELLABLE');
    throw err('That item is not yours.', 'NOT_OWNED');
  }
  if (!isMasterId(sid) && Number(data.payout) > 0) afterDollarWrite(classId);
  return {
    ok: true,
    inventoryId: inv,
    name: data.name,
    payout: Number(data.payout) || 0,
    dollars: isMasterId(sid) ? MASTER_DOLLARS : Number(data.balance)
  };
}

function depthFor(item, y) {
  const layer = /^rug_/.test(item.id) ? 0 : (item.type === 'WALL' ? 1 : 5);
  return (y + item.height) * 10 + layer;
}

/** placements: [{ id, isPlaced, x, y, flipped }] — full room state for the owner's furniture. */
async function saveRoom(studentId, placements) {
  const sid = String(studentId);
  const list = Array.isArray(placements) ? placements : [];
  const inventory = await inventoryOf(sid);
  const catalog = await itemsById(inventory.map(function (r) { return r.item_id; }));
  const byId = {};
  inventory.forEach(function (r) { byId[r.id] = r; });

  const updates = [];
  const packedNests = [];
  let placedCount = 0;
  list.forEach(function (p) {
    const row = p && byId[p.id];
    if (!row) throw err('One of those items is not yours.', 'NOT_OWNED');
    const item = catalog[row.item_id];
    if (!item || (item.type !== 'FURNITURE' && item.type !== 'WALL' && item.type !== 'NEST')) {
      throw err('Only furniture and wall decor can be placed.', 'NOT_PLACEABLE');
    }
    if (!p.isPlaced) {
      if (item.type === 'NEST' && row.is_placed) packedNests.push(row.id);
      updates.push({ id: row.id, is_placed: false, grid_x: null, grid_y: null, grid_z: null, flipped: false });
      return;
    }
    const x = Math.round(Number(p.x));
    const y = Math.round(Number(p.y));
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 ||
        x + item.width > GRID_COLS || y + item.height > GRID_ROWS) {
      throw err(item.name + ' does not fit there.', 'OUT_OF_ROOM');
    }
    if (item.type === 'WALL' && y + item.height > WALL_ROWS) {
      throw err(item.name + ' goes on the wall.', 'WALL_ONLY');
    }
    if (item.type !== 'WALL' && y + item.height <= WALL_ROWS) {
      throw err(item.name + ' must stand on the floor.', 'FLOOR_ONLY');
    }
    placedCount += 1;
    updates.push({ id: row.id, is_placed: true, grid_x: x, grid_y: y, grid_z: depthFor(item, y), flipped: !!p.flipped });
  });
  const untouchedPlaced = inventory.filter(function (r) {
    return r.is_placed && !list.some(function (p) { return p && p.id === r.id; });
  }).length;
  if (placedCount + untouchedPlaced > MAX_PLACED) {
    throw err('Your room can hold up to ' + MAX_PLACED + ' items.', 'ROOM_FULL');
  }
  // The decorate tray sends every owned piece. Writing the unchanged ones one
  // request at a time is what made Save crawl once the inventory got large.
  const changed = updates.filter(function (u) {
    const row = byId[u.id];
    if (!u.is_placed) return !!(row.is_placed || row.grid_x != null || row.grid_y != null || row.grid_z != null || row.flipped);
    return !row.is_placed || row.grid_x !== u.grid_x || row.grid_y !== u.grid_y || row.grid_z !== u.grid_z || !!row.flipped !== !!u.flipped;
  });
  const clearIds = changed.filter(function (u) { return !u.is_placed; }).map(function (u) { return u.id; });
  const placed = changed.filter(function (u) { return u.is_placed; });
  const chunk = 80;
  const clears = [];
  for (let i = 0; i < clearIds.length; i += chunk) clears.push(clearIds.slice(i, i + chunk));
  await Promise.all(clears.map(function (ids) {
    return db().from('game_inventory')
      .update({ is_placed: false, grid_x: null, grid_y: null, grid_z: null, flipped: false })
      .in('id', ids).eq('tenant_id', tenant()).eq('student_id', sid)
      .then(function (res) { if (res.error) throw new Error(res.error.message); });
  }));
  let cursor = 0;
  const writers = Math.min(12, placed.length);
  await Promise.all(new Array(writers).fill(0).map(async function () {
    while (cursor < placed.length) {
      const u = placed[cursor++];
      const { error } = await db().from('game_inventory')
        .update({ is_placed: true, grid_x: u.grid_x, grid_y: u.grid_y, grid_z: u.grid_z, flipped: u.flipped })
        .eq('id', u.id).eq('tenant_id', tenant()).eq('student_id', sid);
      if (error) throw new Error(error.message);
    }
  }));
  if (packedNests.length) await require('./gamePetService').releaseNests(sid, packedNests);
  return { ok: true, saved: changed.length };
}

/** Switches one of the owner's placed room lights on or off. */
async function setLight(studentId, inventoryId, on) {
  const { data, error } = await db().from('game_inventory').update({ light_off: !on })
    .eq('id', String(inventoryId || '')).eq('tenant_id', tenant()).eq('student_id', String(studentId)).eq('is_placed', true)
    .select('id');
  if (error) throw new Error(error.message);
  if (!data || !data.length) throw err('That light is not in your room.', 'NOT_OWNED');
  return { ok: true, on: !!on };
}

async function equip(studentId, inventoryId) {
  const sid = String(studentId);
  const profile = await ensureProfile(sid);
  const { data: row, error } = await db().from('game_inventory').select('*')
    .eq('id', inventoryId).eq('tenant_id', tenant()).eq('student_id', sid).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw err('That item is not yours.', 'NOT_OWNED');
  const item = (await itemsById([row.item_id]))[row.item_id];
  const field = item && EQUIP_FIELDS[item.type];
  if (!field) throw err('That item cannot be equipped.', 'NOT_EQUIPPABLE');
  const patch = { updated_at: new Date().toISOString() };
  patch[field] = profile[field] === row.id && TOGGLE_OFF_TYPES[item.type] ? null : row.id;
  const { error: upErr } = await db().from('game_profiles').update(patch)
    .eq('tenant_id', tenant()).eq('student_id', sid);
  if (upErr) throw new Error(upErr.message);
  return { ok: true, field: field, inventoryId: patch[field] };
}

/** First pick and first change are free; every change after that costs HERO_CHANGE_PRICE dollars. */
async function chooseCharacter(studentId, characterId, classId) {
  const sid = String(studentId);
  const id = String(characterId || '');
  if (HEROES.indexOf(id) < 0) throw err('Pick one of the heroes.', 'NO_HERO');
  const profile = await ensureProfile(sid);
  if (profile.character_id === id) return { ok: true, characterId: id };
  const isChange = HEROES.indexOf(profile.character_id) >= 0;
  const now = new Date().toISOString();
  const patch = { character_id: id, updated_at: now };
  if (isChange && !isMasterId(sid)) {
    const info = heroChangeInfo(profile);
    if (!info.free) {
      const { data: res, error: rpcErr } = await db().rpc('game_change_hero', {
        p_tenant: tenant(), p_student: sid, p_class: classId ? String(classId) : null,
        p_from: profile.character_id, p_hero: id, p_price: HERO_CHANGE_PRICE
      });
      if (rpcErr) throw new Error(rpcErr.message);
      if (!res || !res.ok) {
        if (res && res.code === 'NOT_ENOUGH') throw err('Changing your hero costs $' + HERO_CHANGE_PRICE + ' — study a bit more!', 'NOT_ENOUGH');
        throw err('Please try again.', 'HERO_BUSY', 409);
      }
      afterDollarWrite(classId);
      return { ok: true, characterId: id, dollars: Number(res.balance), paid: HERO_CHANGE_PRICE };
    }
    patch.hero_changes = (Number(profile.hero_changes) || 0) + 1;
    patch.hero_changed_at = now;
  }
  let q = db().from('game_profiles').update(patch).eq('tenant_id', tenant()).eq('student_id', sid);
  q = profile.character_id ? q.eq('character_id', profile.character_id) : q.is('character_id', null);
  const { data, error } = await q.select('student_id');
  if (error) throw new Error(error.message);
  if (!data || !data.length) throw err('Please try again.', 'HERO_BUSY', 409);
  return { ok: true, characterId: id };
}

/** Any enrolled student (or friend/master) may be visited — rooms are school-wide. */
async function assertSameClass(viewerId, viewerClassId, targetId) {
  if (String(viewerId) === String(targetId)) return studentRow(targetId);
  if (isMasterId(targetId)) return null;
  const target = await studentRow(targetId);
  if (isMasterId(viewerId)) {
    if (!target) throw err('Student not found.', 'NOT_FOUND', 404);
    return target;
  }
  if (!target || target.status !== 'Enrolled') throw err('That student\'s room isn\'t open.', 'NOT_CLASSMATE', 403);
  return target;
}

/** Dice button: random enrolled student who has a Magic Academy profile (any class). */
async function pickRandomVisit(viewerId) {
  const sid = String(viewerId);
  const { data: profiles, error } = await db().from('game_profiles')
    .select('student_id')
    .eq('tenant_id', tenant())
    .neq('student_id', sid)
    .limit(800);
  if (error) throw new Error(error.message);
  const ids = (profiles || []).map(function (r) { return String(r.student_id); })
    .filter(function (id) { return !isMasterId(id); });
  if (!ids.length) throw err('No other rooms to visit yet.', 'NO_ROOMS', 404);
  // Shuffle a sample then confirm Enrolled (skip withdrawn).
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
  }
  const sample = ids.slice(0, Math.min(80, ids.length));
  const { data: rows, error: sErr } = await db().from('students')
    .select('id, name, class_id')
    .in('id', sample)
    .eq('status', 'Enrolled');
  if (sErr) throw new Error(sErr.message);
  const ok = rows || [];
  if (!ok.length) throw err('No other rooms to visit yet.', 'NO_ROOMS', 404);
  const pick = ok[Math.floor(Math.random() * ok.length)];
  return { studentId: String(pick.id), name: pick.name || 'Student', classId: pick.class_id || null };
}

async function getRoom(viewerId, viewerClassId, targetId) {
  const target = await assertSameClass(viewerId, viewerClassId, targetId);
  const petSvc = require('./gamePetService');
  const [profile, inventory, eggs, likes] = await Promise.all([
    readProfile(targetId), inventoryOf(targetId), petSvc.nestEggs(targetId), roomLikes(targetId, viewerId)
  ]);
  const [catalog, pet] = await Promise.all([
    itemsById(inventory.map(function (r) { return r.item_id; })), petSvc.activePetViews(targetId, profile)
  ]);
  const gear = function (field) { return profile ? itemView(equippedItem(profile, inventory, catalog, field)) : null; };
  const placedRows = inventory.filter(function (r) { return r.is_placed; });
  return {
    score: roomScore(placedRows.map(function (r) { return catalog[r.item_id]; }),
      profile ? equippedItem(profile, inventory, catalog, 'room_bg_inv') : null),
    likes: likes,
    isMine: String(viewerId) === String(targetId),
    studentId: String(targetId),
    name: displayName(target, targetId),
    trophies: profile ? profile.trophies : START_TROPHIES,
    characterId: heroFor(profile, targetId),
    room: gear('room_bg_inv'),
    pet: pet[0] || null,
    pets: pet,
    wand: gear('equipped_wand_inv'),
    hat: gear('equipped_hat_inv'),
    back: gear('equipped_back_inv'),
    grid: { cols: GRID_COLS, rows: GRID_ROWS, wallRows: WALL_ROWS },
    placed: inventory.filter(function (r) { return r.is_placed; }).map(function (r) {
      return { id: r.id, x: r.grid_x, y: r.grid_y, z: r.grid_z, flipped: r.flipped, lightOff: !!r.light_off, item: itemView(catalog[r.item_id]), egg: eggs[r.id] || null };
    })
  };
}

/** What other players see of a student walking around a room. Cached briefly; dropAvatar() after a look change. */
const AVATAR_TTL_MS = 20 * 1000;
const avatarCache = new Map();
const avatarFlight = new Map();

function dropAvatar(studentId) {
  const sid = String(studentId);
  avatarCache.delete(sid);
  avatarFlight.delete(sid);
}

async function avatarOf(studentId) {
  const sid = String(studentId);
  const hit = avatarCache.get(sid);
  if (hit && Date.now() - hit.at < AVATAR_TTL_MS) return hit.value;
  const flying = avatarFlight.get(sid);
  if (flying) return flying;
  const job = loadAvatar(sid).then(function (value) {
    if (avatarFlight.get(sid) === job) {
      avatarCache.set(sid, { at: Date.now(), value: value });
      avatarFlight.delete(sid);
    }
    return value;
  }, function (e) {
    if (avatarFlight.get(sid) === job) avatarFlight.delete(sid);
    throw e;
  });
  avatarFlight.set(sid, job);
  return job;
}

async function loadAvatar(studentId) {
  const [stu, profile, inventory] = await Promise.all([studentRow(studentId), readProfile(studentId), inventoryOf(studentId)]);
  const [catalog, pet, duelPet] = await Promise.all([
    itemsById(inventory.map(function (r) { return r.item_id; })),
    require('./gamePetService').activePetViews(studentId, profile),
    profile && profile.duel_pet_id ? require('./gamePetService').duelPetView(studentId, profile) : Promise.resolve(null)
  ]);
  const gear = function (field) { return profile ? itemView(equippedItem(profile, inventory, catalog, field)) : null; };
  return {
    studentId: String(studentId),
    name: displayName(stu, studentId),
    master: isMasterId(studentId),
    characterId: heroFor(profile, studentId),
    title: profile ? require('./gameTitleService').titleView(profile.title) : null,
    pet: pet[0] || null,
    pets: pet,
    duelPet: duelPet || pet[0] || null,
    wand: gear('equipped_wand_inv'),
    hat: gear('equipped_hat_inv'),
    back: gear('equipped_back_inv')
  };
}

// ---------------------------------------------------------------- Room score & likes

const ROOM_POINTS = { COMMON: 2, RARE: 5, EPIC: 10 };
const ROOM_STARS = [10, 25, 45, 70, 100];

/** Each different placed item scores by rarity, copies add 1, the room background counts too. */
function roomScore(placedItems, roomItem) {
  const seen = {};
  let score = 0;
  placedItems.filter(Boolean).forEach(function (it) {
    score += seen[it.id] ? 1 : (ROOM_POINTS[it.rarity] || ROOM_POINTS.COMMON);
    seen[it.id] = true;
  });
  if (roomItem) score += ROOM_POINTS[roomItem.rarity] || ROOM_POINTS.COMMON;
  const stars = ROOM_STARS.filter(function (n) { return score >= n; }).length;
  const next = ROOM_STARS[stars] || null;
  return { score: score, stars: stars, next: next };
}

async function roomLikes(ownerId, viewerId) {
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const base = function () {
    return db().from('game_room_likes').select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenant()).eq('owner_id', String(ownerId));
  };
  const [total, week, mine] = await Promise.all([
    base(),
    base().gte('created_at', weekAgo),
    viewerId && String(viewerId) !== String(ownerId)
      ? base().eq('liker_id', String(viewerId)).eq('day', todayStr())
      : Promise.resolve({ count: 0 })
  ]);
  if (total.error) throw new Error(total.error.message);
  return { total: total.count || 0, week: week.count || 0, likedToday: (mine.count || 0) > 0 };
}

/** One ❤️ per classmate's room per day. */
async function likeRoom(viewerId, viewerClassId, targetId) {
  if (String(viewerId) === String(targetId)) throw err('You can\'t like your own room!', 'OWN_ROOM');
  await assertSameClass(viewerId, viewerClassId, targetId);
  const { error } = await db().from('game_room_likes').insert({
    tenant_id: tenant(), owner_id: String(targetId), liker_id: String(viewerId), day: todayStr()
  });
  if (error && error.code !== '23505') throw new Error(error.message);
  return { ok: true, already: !!error, likes: await roomLikes(targetId, viewerId) };
}

async function listClassmates(studentId, classId) {
  const { data: mates, error } = await db().from('students').select('id, name')
    .eq('class_id', String(classId)).eq('status', 'Enrolled').order('sort_order');
  if (error) throw new Error(error.message);
  const ids = (mates || []).map(function (m) { return m.id; });
  const { data: profiles } = ids.length
    ? await db().from('game_profiles').select('student_id, trophies, character_id').eq('tenant_id', tenant()).in('student_id', ids)
    : { data: [] };
  const byId = {};
  (profiles || []).forEach(function (p) { byId[p.student_id] = p; });
  const teacher = await readProfile(MASTER_ID);
  const showBrooks = require('./config').BROOKS_CLASS_IDS.indexOf(String(classId)) >= 0;
  const brooksTeacher = showBrooks ? await readProfile(MASTER_BROOKS_ID) : null;
  const list = (mates || []).filter(function (m) { return m.id !== String(studentId); }).map(function (m) {
    return {
      studentId: m.id, name: m.name, trophies: byId[m.id] ? byId[m.id].trophies : null, hasRoom: !!byId[m.id],
      characterId: heroFor(byId[m.id], m.id)
    };
  });
  if (!isMasterId(studentId)) {
    if (brooksTeacher) {
      list.unshift({ studentId: MASTER_BROOKS_ID, name: MASTER_BROOKS_NAME, trophies: null, hasRoom: true, teacher: true, characterId: heroFor(brooksTeacher, MASTER_BROOKS_ID) });
    }
    if (teacher) {
      list.unshift({ studentId: MASTER_ID, name: MASTER_NAME, trophies: null, hasRoom: true, teacher: true, characterId: heroFor(teacher, MASTER_ID) });
    }
  }
  const where = require('./gameRealtime').presence();
  const names = {};
  list.forEach(function (c) { names[c.studentId] = c.name; });
  list.forEach(function (c) {
    const at = where[c.studentId] || null;
    c.online = !!at;
    c.at = at;
    c.atName = (PUBLIC_PLACES[at] && PUBLIC_PLACES[at].name) || (at && at !== String(c.studentId) ? (names[at] || null) : null);
    if (at && at !== String(c.studentId) && !PUBLIC_PLACES[at] && !names[at]) c.at = null;
  });
  return { classmates: list };
}

// ---------------------------------------------------------------- Magic Duel

function eloChange(myTrophies, oppTrophies, won) {
  const expected = 1 / (1 + Math.pow(10, (oppTrophies - myTrophies) / 400));
  const raw = ELO_K * ((won ? 1 : 0) - expected);
  return won ? Math.max(5, Math.round(raw)) : Math.min(-3, Math.round(raw));
}

async function fighterFor(studentId) {
  const profile = await readProfile(studentId);
  const state = await vocabState(studentId);
  const inventory = profile ? await inventoryOf(studentId) : [];
  const catalog = await itemsById(inventory.map(function (r) { return r.item_id; }));
  const pick = function (field) { return profile ? equippedItem(profile, inventory, catalog, field) : null; };
  const lv = await heroLv.heroLevel(studentId, profile);
  const wand = pick('equipped_wand_inv');
  const pet = await require('./gamePetService').duelPetView(studentId, profile);
  const hat = pick('equipped_hat_inv');
  const back = pick('equipped_back_inv');
  return {
    profile: profile,
    state: state,
    character: heroFor(profile, studentId),
    wand: wand,
    pet: pet,
    hat: hat,
    back: back,
    trophies: profile ? profile.trophies : START_TROPHIES,
    level: lv.level,
    power: heroLv.computePower(lv.level, [wand, hat, back], !!profile && profile.buff_state === 'active')
  };
}

/** Matchmaking only: a student who hasn't studied for over a week drifts back toward the starting rating (5% a day). */
function idleRating(trophies, lastActiveAt) {
  const t = Number(trophies) || START_TROPHIES;
  if (!lastActiveAt) return t;
  const idleDays = (Date.now() - Date.parse(lastActiveAt)) / 86400000 - IDLE_GRACE_DAYS;
  if (!(idleDays > 0)) return t;
  return Math.round(START_TROPHIES + (t - START_TROPHIES) * Math.pow(1 - IDLE_DRIFT, idleDays));
}

/** Within the trophy window and MATCH_LEVEL_GAP levels, pick among the 3 students closest in tier. */
async function pickOpponent(attackerId, attackerTrophies, attackerGrade, attackerLevel) {
  const classes = Array.from(await enabledClassIds());
  if (!classes.length) return null;
  const { data: enrolled, error } = await db().from('students').select('id, name')
    .eq('status', 'Enrolled').in('class_id', classes);
  if (error) throw new Error(error.message);
  const ids = (enrolled || []).map(function (s) { return s.id; }).filter(function (id) { return id !== String(attackerId); });
  if (!ids.length) return null;
  const [{ data: placed }, { data: profiles }, { data: todays }] = await Promise.all([
    db().from('vocab_student_state').select('student_id, grade_level, last_active_at').eq('tenant_id', tenant()).in('student_id', ids).not('placement_at', 'is', null),
    db().from('game_profiles').select('student_id, trophies, battle_xp').eq('tenant_id', tenant()).in('student_id', ids),
    db().from('game_pvp_matches').select('defender_id').eq('tenant_id', tenant()).eq('attacker_id', String(attackerId))
      .gte('created_at', new Date(Date.now() - 24 * 3600 * 1000).toISOString())
  ]);
  const trophiesById = {};
  const profileById = {};
  (profiles || []).forEach(function (p) { trophiesById[p.student_id] = p.trophies; profileById[p.student_id] = p; });
  const fought = {};
  (todays || []).forEach(function (m) { if (m.defender_id) fought[m.defender_id] = (fought[m.defender_id] || 0) + 1; });
  const nameById = {};
  (enrolled || []).forEach(function (s) { nameById[s.id] = s.name; });
  const pool = (placed || [])
    .filter(function (r) { return (fought[r.student_id] || 0) < SAME_OPPONENT_PER_DAY; })
    .map(function (r) {
      return {
        id: r.student_id,
        name: nameById[r.student_id],
        grade: Number(r.grade_level) || 1,
        trophies: idleRating(trophiesById[r.student_id] != null ? trophiesById[r.student_id] : START_TROPHIES, r.last_active_at)
      };
    });
  const levelById = {};
  const levelOf = async function (c) {
    if (levelById[c.id] == null) levelById[c.id] = (await heroLv.heroLevel(c.id, profileById[c.id] || null)).level;
    return levelById[c.id];
  };
  for (const w of MATCH_WINDOWS) {
    const near = pool.filter(function (c) { return Math.abs(c.trophies - attackerTrophies) <= w; })
      .sort(function (a, b) { return Math.abs(a.grade - attackerGrade) - Math.abs(b.grade - attackerGrade) || Math.random() - 0.5; })
      .slice(0, MATCH_LEVEL_SAMPLE);
    let fair = near;
    if (attackerLevel != null && near.length) {
      const levels = await Promise.all(near.map(levelOf));
      fair = near.filter(function (c, i) { return Math.abs(levels[i] - attackerLevel) <= MATCH_LEVEL_GAP; });
    }
    fair = fair.slice(0, 3);
    if (fair.length) return fair[Math.floor(Math.random() * fair.length)];
  }
  return null;
}

/** Claim one of today's duels with a compare-and-set so double taps can't exceed the cap. */
async function claimDuelSlot(profile, cap) {
  const today = todayStr();
  const used = profile.duels_date === today ? profile.duels_today : 0;
  if (used >= (cap || DUELS_PER_DAY)) throw err('No duels left today. Come back tomorrow!', 'DUEL_CAP');
  let q = db().from('game_profiles').update({ duels_date: today, duels_today: used + 1, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenant()).eq('student_id', profile.student_id).eq('duels_today', profile.duels_today);
  q = profile.duels_date ? q.eq('duels_date', profile.duels_date) : q.is('duels_date', null);
  const { data, error } = await q.select();
  if (error) throw new Error(error.message);
  if (!data || !data.length) throw err('Duel already in progress — try again.', 'DUEL_BUSY', 409);
  return used + 1;
}

async function duelHistory(studentId) {
  const sid = String(studentId);
  const { data, error } = await db().from('game_pvp_matches')
    .select('id, attacker_id, defender_id, defender_is_bot, attacker_won, attacker_trophy_change, defender_trophy_change, battle_log, created_at')
    .eq('tenant_id', tenant()).or('attacker_id.eq.' + sid + ',defender_id.eq.' + sid)
    .order('created_at', { ascending: false }).limit(15);
  if (error) throw new Error(error.message);
  return {
    matches: (data || []).map(function (m) {
      const iAttacked = m.attacker_id === sid;
      const log = m.battle_log || {};
      const opp = iAttacked ? log.defender : log.attacker;
      return {
        id: m.id,
        role: iAttacked ? 'attack' : 'defend',
        opponent: opp ? opp.name : '?',
        isBot: iAttacked && m.defender_is_bot,
        won: iAttacked ? m.attacker_won : !m.attacker_won,
        trophyChange: iAttacked ? m.attacker_trophy_change : m.defender_trophy_change,
        at: m.created_at
      };
    })
  };
}

async function getMatch(studentId, matchId) {
  const sid = String(studentId);
  const { data, error } = await db().from('game_pvp_matches').select('*')
    .eq('tenant_id', tenant()).eq('id', matchId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || (data.attacker_id !== sid && data.defender_id !== sid)) throw err('Duel not found.', 'NO_MATCH', 404);
  return { matchId: data.id, won: data.attacker_id === sid ? data.attacker_won : !data.attacker_won, battleLog: data.battle_log };
}

/** Reading set cleared after a lost duel → next duel gets the Study Buff. */
async function onReadingSetPassed(studentId) {
  const { data, error } = await db().from('game_profiles')
    .update({ buff_state: 'active', buff_updated_at: new Date().toISOString() })
    .eq('tenant_id', tenant()).eq('student_id', String(studentId)).eq('buff_state', 'pending')
    .select('student_id');
  if (error) throw new Error(error.message);
  return { activated: !!(data && data.length) };
}

async function topTrophies(limit) {
  await ensureSeason();
  const { data, error } = await db().from('game_profiles').select('student_id, trophies, wins, losses')
    .eq('tenant_id', tenant()).order('trophies', { ascending: false }).limit(Math.min(50, limit || 10));
  if (error) throw new Error(error.message);
  const ids = (data || []).map(function (p) { return p.student_id; });
  const { data: names } = ids.length
    ? await db().from('students').select('id, name, status').in('id', ids)
    : { data: [] };
  const nameById = {};
  (names || []).forEach(function (n) { if (n.status === 'Enrolled') nameById[n.id] = n.name; });
  return {
    ranking: (data || []).filter(function (p) { return nameById[p.student_id]; }).map(function (p, i) {
      const lg = leagueFor(p.trophies);
      return { rank: i + 1, studentId: p.student_id, name: nameById[p.student_id], trophies: p.trophies, wins: p.wins, losses: p.losses,
        league: { id: lg.id, name: lg.name, icon: lg.icon } };
    })
  };
}

const RANK_BY = ['trophies', 'wins', 'likes'];

/** Leaderboard for my class or everyone, by trophies, duel wins or room likes (enrolled students only). */
async function ranking(viewerId, classId, scope, by) {
  await ensureSeason();
  const metric = RANK_BY.indexOf(by) >= 0 ? by : 'trophies';
  const mine = scope !== 'all' && classId && !isMasterId(viewerId);
  let roster = null;
  if (mine) {
    const { data, error } = await db().from('students').select('id, name').eq('class_id', String(classId)).eq('status', 'Enrolled');
    if (error) throw new Error(error.message);
    roster = data || [];
  }
  let profiles;
  if (metric === 'likes') {
    let q = db().from('game_room_likes').select('owner_id').eq('tenant_id', tenant());
    if (roster) q = q.in('owner_id', roster.map(function (s) { return s.id; }));
    const { data, error } = await q.limit(20000);
    if (error) throw new Error(error.message);
    const counts = {};
    (data || []).forEach(function (r) { counts[r.owner_id] = (counts[r.owner_id] || 0) + 1; });
    const ids = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 60);
    const { data: ps } = ids.length
      ? await db().from('game_profiles').select('student_id, trophies, wins, losses, title').eq('tenant_id', tenant()).in('student_id', ids)
      : { data: [] };
    profiles = (ps || []).map(function (p) { return Object.assign({ likes: counts[p.student_id] || 0 }, p); })
      .sort(function (a, b) { return b.likes - a.likes; });
  } else {
    let q = db().from('game_profiles').select('student_id, trophies, wins, losses, title').eq('tenant_id', tenant())
      .order(metric, { ascending: false }).limit(roster ? 200 : 60);
    if (roster) q = q.in('student_id', roster.map(function (s) { return s.id; }));
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    profiles = data || [];
  }
  const names = {};
  if (roster) roster.forEach(function (s) { names[s.id] = s.name; });
  else {
    const ids = profiles.map(function (p) { return p.student_id; });
    const { data } = ids.length ? await db().from('students').select('id, name, status').in('id', ids) : { data: [] };
    (data || []).forEach(function (n) { if (n.status === 'Enrolled') names[n.id] = n.name; });
  }
  const titles = require('./gameTitleService');
  const rows = profiles.filter(function (p) { return names[p.student_id]; }).slice(0, mine ? 30 : 15).map(function (p, i) {
    const lg = leagueFor(p.trophies);
    return {
      rank: i + 1, studentId: p.student_id, name: names[p.student_id], trophies: p.trophies, wins: p.wins, losses: p.losses,
      likes: p.likes || 0, title: titles.titleView(p.title), league: { id: lg.id, name: lg.name, icon: lg.icon }
    };
  });
  return { scope: mine ? 'class' : 'all', by: metric, ranking: rows };
}

module.exports = {
  ranking,
  limitedEvent,
  isGameEnabled,
  assertGameEnabled,
  GRID_COLS,
  GRID_ROWS,
  WALL_ROWS,
  DUELS_PER_DAY,
  START_TROPHIES,
  BOT_TROPHY_SCALE,
  BOT_NAMES,
  LEAGUES,
  leagueFor,
  seasonKey,
  ensureSeason,
  inventoryOf,
  itemsById,
  loadCatalog,
  eloChange,
  HEROES,
  db,
  tenant,
  err,
  todayStr,
  itemView,
  ensureProfile,
  readProfile,
  vocabState,
  studentRow,
  fighterFor,
  pickOpponent,
  claimDuelSlot,
  duelCap,
  clearEnabledCache,
  heroFor,
  getProfileView,
  chooseCharacter,
  getShop,
  buyItem,
  sellItem,
  sellPrice,
  saveRoom,
  setLight,
  likeRoom,
  roomScore,
  equip,
  getRoom,
  assertSameClass,
  MASTER_ID,
  MASTER_BROOKS_ID,
  isMasterId,
  masterName,
  masterIdForPersona,
  PLAZA_ID,
  PUBLIC_PLACES,
  isPublicPlace,
  dollarsOf,
  getPlaza,
  getWorld,
  avatarOf,
  dropAvatar,
  listClassmates,
  pickRandomVisit,
  duelHistory,
  getMatch,
  onReadingSetPassed,
  topTrophies
};
