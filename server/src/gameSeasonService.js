/**
 * Magic Academy monthly duel seasons (league chests + end-of-season reward) and the collection album.
 * Rewards reuse the quest claim table, so each league / milestone pays out once.
 */
const game = require('./gameService');
const quests = require('./gameQuestService');

const LEAGUE_CHEST = {
  adept: { kind: 'daily', label: 'Adept League Chest' },
  mage: { kind: 'weekly', label: 'Mage League Chest' },
  archmage: { kind: 'epic', label: 'Archmage League Chest' },
  grandmaster: { kind: 'legend', label: 'Grandmaster Chest' }
};
const SEASON_END_CHEST = {
  apprentice: { xp: 15, label: 'Season Reward' },
  adept: { kind: 'daily', label: 'Season Chest' },
  mage: { kind: 'weekly', label: 'Season Chest' },
  archmage: { kind: 'epic', label: 'Season Chest' },
  grandmaster: { kind: 'legend', label: 'Season Chest' }
};
const ALBUM_MILESTONES = [
  { id: 'album_10', goal: 10, xp: 20 },
  { id: 'album_20', goal: 20, kind: 'daily', label: 'Collector Chest' },
  { id: 'album_30', goal: 30, kind: 'weekly', label: 'Collector Chest' },
  { id: 'album_40', goal: 40, xp: 60 },
  { id: 'album_50', goal: 50, kind: 'epic', label: 'Collector Chest' },
  { id: 'album_all', goal: 0, xp: 150 }
];
const ALBUM_GROUPS = [
  { type: 'FURNITURE', title: 'Furniture', icon: '🪑' },
  { type: 'WALL', title: 'Wall Decor', icon: '🖼️' },
  { type: 'ROOM', title: 'Rooms', icon: '🏠' },
  { type: 'HAT', title: 'Hats', icon: '🎩' },
  { type: 'BACK', title: 'Backs', icon: '🦋' },
  { type: 'WAND', title: 'Wands', icon: '🪄' },
  { type: 'EGG', title: 'Pet Eggs', icon: '🥚' }
];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const db = game.db;
const tenant = game.tenant;
const err = game.err;

function seasonLabel(key) {
  const m = Number(String(key).slice(5, 7));
  return (MONTHS[m - 1] || key) + ' ' + String(key).slice(0, 4) + ' Season';
}

function prevSeasonKey(key) {
  let y = Number(key.slice(0, 4));
  let m = Number(key.slice(5, 7)) - 1;
  if (m < 1) { m = 12; y -= 1; }
  return y + '-' + String(m).padStart(2, '0');
}

function nextSeasonStart(key) {
  let y = Number(key.slice(0, 4));
  let m = Number(key.slice(5, 7)) + 1;
  if (m > 12) { m = 1; y += 1; }
  return quests.dayStartIso(y + '-' + String(m).padStart(2, '0') + '-01');
}

function leagueView(l) {
  return { id: l.id, name: l.name, icon: l.icon, min: l.min };
}

async function claimsFor(sid, periodKeys) {
  const { data, error } = await db().from('game_quest_claims').select('quest_id, period_key')
    .eq('tenant_id', tenant()).eq('student_id', sid).in('period_key', periodKeys);
  if (error) throw new Error(error.message);
  const out = {};
  (data || []).forEach(function (c) { out[c.quest_id + '|' + c.period_key] = true; });
  return out;
}

function grantReward(sid, spec) {
  return async function () {
    if (spec.kind) return quests.rollChest(sid, spec.kind, spec.label);
    await quests.addXp(sid, spec.xp);
    return { type: 'xp', xp: spec.xp, label: spec.label || null };
  };
}

function rewardLabel(spec) {
  return spec.kind ? spec.label : '+' + spec.xp + ' XP';
}

// ------------------------------------------------------------ Season

async function getSeason(studentId) {
  const sid = String(studentId);
  const profile = await game.ensureProfile(sid);
  const key = await game.ensureSeason();
  const prev = prevSeasonKey(key);
  const [claimed, resultsRes] = await Promise.all([
    claimsFor(sid, [key, prev]),
    db().from('game_season_results').select('season_key, trophies, peak')
      .eq('tenant_id', tenant()).eq('student_id', sid).order('season_key', { ascending: false }).limit(24)
  ]);
  if (resultsRes.error) throw new Error(resultsRes.error.message);
  const peak = Math.max(Number(profile.season_peak) || 0, profile.trophies);
  const league = game.leagueFor(profile.trophies);
  const peakLeague = game.leagueFor(peak);
  const idx = game.LEAGUES.indexOf(league);
  const next = game.LEAGUES[idx + 1] || null;
  const endsAt = nextSeasonStart(key);
  const leagues = game.LEAGUES.map(function (l) {
    const chest = LEAGUE_CHEST[l.id];
    return Object.assign(leagueView(l), {
      reached: peak >= l.min,
      reward: chest ? chest.label : null,
      claimed: !!claimed['league_' + l.id + '|' + key],
      claimable: !!chest && peak >= l.min && !claimed['league_' + l.id + '|' + key]
    });
  });
  const results = resultsRes.data || [];
  const last = results.find(function (r) { return r.season_key === prev; });
  let lastSeason = null;
  if (last) {
    const lg = game.leagueFor(last.trophies);
    lastSeason = {
      key: prev, label: seasonLabel(prev), trophies: last.trophies, league: leagueView(lg),
      reward: rewardLabel(SEASON_END_CHEST[lg.id]), claimed: !!claimed['season_end|' + prev]
    };
    lastSeason.claimable = !lastSeason.claimed;
  }
  return {
    key: key,
    label: seasonLabel(key),
    endsAt: endsAt,
    daysLeft: Math.max(0, Math.ceil((Date.parse(endsAt) - Date.now()) / 86400000)),
    trophies: profile.trophies,
    peak: peak,
    league: leagueView(league),
    peakLeague: leagueView(peakLeague),
    next: next ? Object.assign(leagueView(next), { need: next.min - profile.trophies }) : null,
    leagues: leagues,
    lastSeason: lastSeason,
    history: results.map(function (r) {
      return { key: r.season_key, label: seasonLabel(r.season_key), trophies: r.trophies, league: leagueView(game.leagueFor(r.trophies)) };
    }),
    claimable: leagues.filter(function (l) { return l.claimable; }).length + (lastSeason && lastSeason.claimable ? 1 : 0)
  };
}

async function claimSeason(studentId, rewardId) {
  const sid = String(studentId);
  const s = await getSeason(sid);
  const id = String(rewardId || '');
  let reward;
  if (id === 'season_end') {
    if (!s.lastSeason) throw err('No finished season yet.', 'NOT_DONE');
    reward = await quests.claimOnce(sid, 'season_end', s.lastSeason.key, grantReward(sid, SEASON_END_CHEST[s.lastSeason.league.id]));
  } else {
    const l = s.leagues.find(function (x) { return 'league_' + x.id === id; });
    if (!l || !LEAGUE_CHEST[l.id]) throw err('Unknown reward.', 'NO_QUEST');
    if (!l.reached) throw err('Reach ' + l.name + ' league first!', 'NOT_DONE');
    reward = await quests.claimOnce(sid, id, s.key, grantReward(sid, LEAGUE_CHEST[l.id]));
  }
  return { reward: reward, season: await getSeason(sid) };
}

// ------------------------------------------------------------ Album

async function getAlbum(studentId) {
  const sid = String(studentId);
  await game.ensureProfile(sid);
  const [fullCatalog, inventory, claimed] = await Promise.all([
    game.loadCatalog(), game.inventoryOf(sid), claimsFor(sid, ['once'])
  ]);
  const catalog = fullCatalog.filter(function (it) {
    return ALBUM_GROUPS.some(function (g) { return g.type === it.type; });
  });
  const owned = {};
  inventory.forEach(function (r) { owned[r.item_id] = true; });
  const total = catalog.length;
  const have = catalog.filter(function (it) { return owned[it.id]; }).length;
  const groups = ALBUM_GROUPS.map(function (g) {
    const items = catalog.filter(function (it) { return it.type === g.type; }).map(function (it) {
      return Object.assign(game.itemView(it), { owned: !!owned[it.id] });
    });
    return {
      type: g.type, title: g.title, icon: g.icon, items: items,
      have: items.filter(function (it) { return it.owned; }).length, total: items.length
    };
  }).filter(function (g) { return g.total > 0; });
  const milestones = ALBUM_MILESTONES.map(function (m) {
    const goal = m.goal || total;
    return {
      id: m.id, goal: goal, reward: rewardLabel(m), done: have >= goal,
      claimed: !!claimed[m.id + '|once'], claimable: have >= goal && !claimed[m.id + '|once']
    };
  });
  return {
    have: have, total: total, groups: groups, milestones: milestones,
    claimable: milestones.filter(function (m) { return m.claimable; }).length
  };
}

async function claimAlbum(studentId, milestoneId) {
  const sid = String(studentId);
  const a = await getAlbum(sid);
  const m = a.milestones.find(function (x) { return x.id === String(milestoneId || ''); });
  if (!m) throw err('Unknown reward.', 'NO_QUEST');
  if (!m.done) throw err('Collect ' + m.goal + ' items first!', 'NOT_DONE');
  const spec = ALBUM_MILESTONES.find(function (x) { return x.id === m.id; });
  const reward = await quests.claimOnce(sid, m.id, 'once', grantReward(sid, Object.assign({ label: 'Collector Reward' }, spec)));
  return { reward: reward, album: await getAlbum(sid) };
}

module.exports = {
  getSeason,
  claimSeason,
  getAlbum,
  claimAlbum
};
