/**
 * Titles: small badges earned from things a student already does (duels, studying, room likes, collecting, pets,
 * limited events). The chosen one shows on their name tag in rooms, on the player card and in rankings.
 */
const game = require('./gameService');
const heroLv = require('./gameHeroLevel');

const db = game.db;
const tenant = game.tenant;

function err(message, code, status) {
  const e = new Error(message);
  e.code = code;
  e.status = status || 400;
  return e;
}

const TITLES = [
  { id: 'rookie', icon: '🐣', name: 'Rookie Wizard', need: 'Join Magic Academy', test: function () { return true; } },
  { id: 'duelist', icon: '⚔️', name: 'Duelist', need: 'Win 10 duels', test: function (s) { return s.wins >= 10; } },
  { id: 'champion', icon: '🏆', name: 'Champion', need: 'Win 50 duels', test: function (s) { return s.wins >= 50; } },
  { id: 'mage', icon: '🔮', name: 'Mage', need: 'Reach Mage League (1150 🏆)', test: function (s) { return s.peak >= 1150; } },
  { id: 'grandmaster', icon: '👑', name: 'Grandmaster', need: 'Reach Grandmaster League (1500 🏆)', test: function (s) { return s.peak >= 1500; } },
  { id: 'scholar', icon: '📚', name: 'Word Scholar', need: 'Reach hero level 10', test: function (s) { return s.level >= 10; } },
  { id: 'sage', icon: '🌟', name: 'Wise Sage', need: 'Reach hero level 20', test: function (s) { return s.level >= 20; } },
  { id: 'designer', icon: '🏠', name: 'Interior Designer', need: 'Get 20 room likes', test: function (s) { return s.likes >= 20; } },
  { id: 'superstar', icon: '💖', name: 'Room Superstar', need: 'Get 100 room likes', test: function (s) { return s.likes >= 100; } },
  { id: 'collector', icon: '🧺', name: 'Collector', need: 'Own 30 items', test: function (s) { return s.items >= 30; } },
  { id: 'petpal', icon: '🐾', name: 'Pet Pal', need: 'Hatch 3 pets', test: function (s) { return s.pets >= 3; } },
  { id: 'pumpkin', icon: '🎃', name: 'Pumpkin Collector', need: 'Own 5 Halloween items', test: function (s) { return s.halloween >= 5; } },
  { id: 'harvest', icon: '🍂', name: 'Harvest Hero', need: 'Own 5 Autumn Harvest items', test: function (s) { return s.autumn >= 5; } },
  { id: 'snowflake', icon: '❄️', name: 'Holiday Spirit', need: 'Own 5 Christmas items', test: function (s) { return s.xmas >= 5; } },
  { id: 'trailblazer', icon: '🧭', name: 'Trailblazer', need: 'Defeat 3 Word Trail bosses', test: function (s) { return s.trailBosses >= 3; } },
  { id: 'pathfinder', icon: '🍃', name: 'Pathfinder', need: 'Discover 8 hidden paths on the Word Trail', test: function (s) { return s.trailHidden >= 8; } },
  { id: 'lexicon', icon: '📖', name: 'Lexicon Keeper', need: 'Defeat Ink Blot at the Lexicon Tower', test: function (s) { return !!s.trailFinal; } },
  { id: 'festival', icon: '🎪', name: 'Festival Star', need: 'Finish 4 Weekend Festivals on the Word Trail', test: function (s) { return s.trailFestivals >= 4; } }
];
const BY_ID = {};
TITLES.forEach(function (t) { BY_ID[t.id] = t; });

function titleView(id) {
  const t = BY_ID[id];
  return t ? { id: t.id, icon: t.icon, name: t.name } : null;
}

async function statsOf(sid, profile) {
  const [lv, inventory, petRows, likes, trail] = await Promise.all([
    heroLv.heroLevel(sid, profile),
    game.inventoryOf(sid),
    db().from('game_pets').select('hatched_at').eq('tenant_id', tenant()).eq('student_id', sid).then(function (r) { return r.data || []; }),
    db().from('game_room_likes').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant()).eq('owner_id', sid),
    require('./gameExploreService').trailStats(sid).catch(function () { return { bosses: 0, hidden: 0, finalBoss: false, festivals: 0 }; })
  ]);
  const ids = inventory.map(function (r) { return r.item_id; });
  return {
    trailBosses: trail.bosses,
    trailHidden: trail.hidden,
    trailFinal: trail.finalBoss,
    trailFestivals: trail.festivals || 0,
    wins: Number(profile && profile.wins) || 0,
    peak: Math.max(Number(profile && profile.season_peak) || 0, Number(profile && profile.trophies) || 0),
    level: lv.level,
    likes: likes.count || 0,
    items: ids.length,
    pets: petRows.filter(function (p) { return p.hatched_at; }).length,
    halloween: ids.filter(function (id) { return /^hw_/.test(id); }).length,
    autumn: ids.filter(function (id) { return /^fall_/.test(id); }).length,
    xmas: ids.filter(function (id) { return /^xmas_/.test(id); }).length
  };
}

async function getTitles(studentId) {
  const sid = String(studentId);
  const profile = await game.ensureProfile(sid);
  const stats = await statsOf(sid, profile);
  return {
    current: titleView(profile.title),
    titles: TITLES.map(function (t) {
      return { id: t.id, icon: t.icon, name: t.name, need: t.need, unlocked: !!t.test(stats) };
    })
  };
}

async function setTitle(studentId, titleId) {
  const sid = String(studentId);
  const profile = await game.ensureProfile(sid);
  const id = titleId ? String(titleId) : null;
  if (id) {
    const t = BY_ID[id];
    if (!t) throw err('Unknown title.', 'BAD_TITLE');
    if (!t.test(await statsOf(sid, profile))) throw err('You have not earned that title yet.', 'TITLE_LOCKED');
  }
  const { error } = await db().from('game_profiles').update({ title: id, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenant()).eq('student_id', sid);
  if (error) throw new Error(error.message);
  return getTitles(sid);
}

module.exports = { TITLES, titleView, getTitles, setTitle };
