/**
 * Magic Academy daily / weekly quests, reward chests and the first-visit tutorial.
 * Progress is derived from real activity (English Booster sets, duels); claims are one row per quest per period.
 * Chests give items or hero XP — never dollars.
 */
const game = require('./gameService');
const { TIMEZONE } = require('./config');
const { scopeVocabTenant } = require('./vocabTenant');
const heroLv = require('./gameHeroLevel');

const DAILY = [
  { id: 'study', title: 'Pass 1 English Booster set', icon: '📚', goal: 1, xp: 5 },
  { id: 'duel', title: 'Play 1 duel', icon: '⚔️', goal: 1, xp: 5 },
  { id: 'correct', title: 'Get 5 answers right in duels', icon: '✅', goal: 5, xp: 5 }
];
const WEEKLY = { id: 'wins', title: 'Win 5 duels this week', icon: '🏆', goal: 5 };
/** Weekly league XP (English Booster + ranked duels) milestones; everyone can reach them, not just the Top 3. */
const LEAGUE_STEPS = [
  { id: 'lg_50', goal: 50, chest: 'daily' },
  { id: 'lg_150', goal: 150, chest: 'weekly' },
  { id: 'lg_300', goal: 300, chest: 'epic' }
];
const CHESTS = {
  daily: { label: 'Daily Chest', types: ['FURNITURE', 'WALL', 'HAT', 'BACK', 'FOOD'], rarity: ['COMMON'], maxPrice: 10, xp: 15 },
  weekly: { label: 'Weekly Chest', types: ['FURNITURE', 'WALL', 'HAT', 'BACK', 'EGG', 'WAND'], rarity: ['RARE'], maxPrice: 24, xp: 40 },
  drop: { label: 'Lucky Drop', types: ['FURNITURE', 'WALL', 'FOOD'], rarity: ['COMMON'], maxPrice: 8, xp: 8 },
  tutorial: { label: 'Welcome Chest', types: ['FURNITURE', 'WALL'], rarity: ['COMMON'], maxPrice: 8, xp: 15 },
  epic: { label: 'Epic Chest', types: ['FURNITURE', 'WALL', 'HAT', 'BACK', 'EGG', 'WAND', 'ROOM'], rarity: ['RARE', 'EPIC'], maxPrice: 40, xp: 80 },
  legend: { label: 'Legend Chest', types: ['FURNITURE', 'WALL', 'HAT', 'BACK', 'EGG', 'WAND', 'ROOM'], rarity: ['EPIC'], maxPrice: 44, xp: 120 }
};
/** 7-day check-in cycle; a missed school day restarts it at day 1 (weekends never break a streak). */
const CHECKIN = [
  { day: 1, icon: '⭐', xp: 10 },
  { day: 2, icon: '🎁', chest: 'drop' },
  { day: 3, icon: '⭐', xp: 15 },
  { day: 4, icon: '🎁', chest: 'drop' },
  { day: 5, icon: '⭐', xp: 25 },
  { day: 6, icon: '🎁', chest: 'daily' },
  { day: 7, icon: '💎', chest: 'weekly' }
];
/** Only during a limited event month (gameService.limitedEvent); progress counts from the 1st of the month. */
const EVENT_QUESTS = [
  { id: 'ev_study', title: 'Pass 8 English Booster sets', icon: '📚', goal: 8 },
  { id: 'ev_play', title: 'Join 3 quiz shows or friendly duels', icon: '🎤', goal: 3 },
  { id: 'ev_wins', title: 'Win 10 duels', icon: '🏆', goal: 10 }
];
const EVENT_CHEST_XP = 40;
const UNIQUE_TYPES = { WAND: true, PET: true, ROOM: true, HAT: true, BACK: true, EGG: true };
const WIN_DROP_CHANCE = 0.3;
const TUTORIAL_DONE = 4;
const LEVEL_BIG_EVERY = 5;

const db = game.db;
const tenant = game.tenant;
const err = game.err;

// ------------------------------------------------------------ Periods

function tzOffsetMs(at) {
  const local = new Date(at.toLocaleString('en-US', { timeZone: TIMEZONE || 'Asia/Seoul' }));
  const utc = new Date(at.toLocaleString('en-US', { timeZone: 'UTC' }));
  return local.getTime() - utc.getTime();
}

/** Local midnight of a YYYY-MM-DD in the academy time zone, as an ISO instant. */
function dayStartIso(ymd) {
  return new Date(Date.parse(ymd + 'T00:00:00Z') - tzOffsetMs(new Date())).toISOString();
}

function weekKey(ymd) {
  const d = new Date(Date.parse(ymd + 'T00:00:00Z'));
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
}

function periods() {
  const today = game.todayStr();
  const week = weekKey(today);
  return { today: today, week: week, dayStart: dayStartIso(today), weekStart: dayStartIso(week) };
}

// ------------------------------------------------------------ Progress

async function countPassed(table, sid, since) {
  const { count, error } = await scopeVocabTenant(db().from(table).select('id', { count: 'exact', head: true }))
    .eq('student_id', sid).eq('passed', true).gte('created_at', since);
  if (error) return 0;
  return Number(count) || 0;
}

async function progressOf(sid, p) {
  const [vocab, reading, matchesRes, claimsRes] = await Promise.all([
    countPassed('vocab_test_attempts', sid, p.dayStart),
    countPassed('reading_attempts', sid, p.dayStart),
    db().from('game_pvp_matches').select('attacker_won, created_at, quiz:battle_log->quiz')
      .eq('tenant_id', tenant()).eq('attacker_id', sid).gte('created_at', p.weekStart < p.dayStart ? p.weekStart : p.dayStart),
    db().from('game_quest_claims').select('quest_id, period_key, reward')
      .eq('tenant_id', tenant()).eq('student_id', sid).in('period_key', [p.today, p.week, 'once'])
  ]);
  if (matchesRes.error) throw new Error(matchesRes.error.message);
  if (claimsRes.error) throw new Error(claimsRes.error.message);
  const dayStartMs = Date.parse(p.dayStart);
  let duels = 0;
  let correct = 0;
  let weekWins = 0;
  (matchesRes.data || []).forEach(function (m) {
    if (m.attacker_won) weekWins += 1;
    if (Date.parse(m.created_at) < dayStartMs) return;
    duels += 1;
    correct += Number(m.quiz && m.quiz.correct) || 0;
  });
  const claimed = {};
  (claimsRes.data || []).forEach(function (c) { claimed[c.quest_id + '|' + c.period_key] = c.reward || {}; });
  return { values: { study: vocab + reading, duel: duels, correct: correct, wins: weekWins }, claimed: claimed };
}

async function eventInfo(sid, p) {
  const ev = game.limitedEvent();
  if (!ev) return null;
  const periodKey = 'ev-' + p.today.slice(0, 7);
  const since = dayStartIso(p.today.slice(0, 7) + '-01');
  const [vocab, reading, plays, wins, claims] = await Promise.all([
    countPassed('vocab_test_attempts', sid, since),
    countPassed('reading_attempts', sid, since),
    db().from('game_activity_log').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant()).eq('student_id', sid).gte('created_at', since),
    db().from('game_pvp_matches').select('id', { count: 'exact', head: true }).eq('tenant_id', tenant()).eq('attacker_id', sid).eq('attacker_won', true).gte('created_at', since),
    db().from('game_quest_claims').select('quest_id').eq('tenant_id', tenant()).eq('student_id', sid).eq('period_key', periodKey)
  ]);
  const values = { ev_study: vocab + reading, ev_play: Number(plays.count) || 0, ev_wins: Number(wins.count) || 0 };
  const claimed = {};
  (claims.data || []).forEach(function (c) { claimed[c.quest_id] = true; });
  return {
    icon: ev.icon, name: ev.name, daysLeft: ev.daysLeft, periodKey: periodKey, label: ev.name + ' Chest',
    quests: EVENT_QUESTS.map(function (q) {
      const progress = Math.min(q.goal, values[q.id]);
      return { id: q.id, title: q.title, icon: q.icon, goal: q.goal, progress: progress, done: progress >= q.goal, claimed: !!claimed[q.id] };
    })
  };
}

/** A limited item from this month's event set the student doesn't own yet (XP once they own them all). */
async function rollEventChest(sid, label) {
  const month = new Date(Date.now() + 9 * 3600 * 1000).getUTCMonth() + 1;
  const [catalog, { data: inv, error: invErr }] = await Promise.all([
    game.loadCatalog(),
    db().from('game_inventory').select('item_id').eq('tenant_id', tenant()).eq('student_id', sid)
  ]);
  if (invErr) throw new Error(invErr.message);
  const owned = {};
  (inv || []).forEach(function (r) { owned[r.item_id] = true; });
  const pool = (catalog || []).filter(function (it) { return Number(it.limited_month) === month && !owned[it.id]; });
  if (!pool.length) {
    await addXp(sid, EVENT_CHEST_XP);
    return { kind: 'event', label: label, type: 'xp', xp: EVENT_CHEST_XP };
  }
  const it = pool[Math.floor(Math.random() * pool.length)];
  const { error } = await db().from('game_inventory').insert({ tenant_id: tenant(), student_id: sid, item_id: it.id, price_paid: 0 });
  if (error) throw new Error(error.message);
  return { kind: 'event', label: label, type: 'item', item: game.itemView(it) };
}

/** True when every day strictly between prev and today is a Saturday or Sunday. */
function streakContinues(prevYmd, todayYmd) {
  const one = 24 * 3600 * 1000;
  const from = Date.parse(prevYmd + 'T00:00:00Z');
  const to = Date.parse(todayYmd + 'T00:00:00Z');
  if (!(to > from) || to - from > 10 * one) return false;
  for (let t = from + one; t < to; t += one) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) return false;
  }
  return true;
}

async function checkinInfo(sid, today) {
  const { data, error } = await db().from('game_quest_claims').select('period_key, reward')
    .eq('tenant_id', tenant()).eq('student_id', sid).eq('quest_id', 'checkin')
    .order('period_key', { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  const last = data && data[0];
  const lastDay = last && Number(last.reward && last.reward.day) || 0;
  const lastStreak = last && Number(last.reward && last.reward.streak) || 0;
  let day;
  let streak;
  let claimed = false;
  if (last && last.period_key === today) {
    claimed = true;
    day = lastDay || 1;
    streak = lastStreak || 1;
  } else if (last && streakContinues(last.period_key, today)) {
    day = lastDay % CHECKIN.length + 1;
    streak = lastStreak + 1;
  } else {
    day = 1;
    streak = 1;
  }
  return {
    claimed: claimed,
    day: day,
    streak: streak,
    lostStreak: !claimed && streak === 1 && lastStreak > 1 ? lastStreak : 0,
    days: CHECKIN.map(function (c) {
      return { day: c.day, icon: c.icon, label: c.xp ? '+' + c.xp + ' XP' : CHESTS[c.chest].label };
    })
  };
}

/** This week's league standing (shared with English Booster) plus the XP milestone chests. */
async function leagueInfo(sid) {
  let lg;
  try {
    lg = await require('./vocabEngagementService').getWeeklyLeague(sid, { size: 10 });
  } catch (e) {
    console.warn('league info', e.message || e);
    return null;
  }
  const periodKey = 'lg-' + lg.weekKey;
  const { data } = await db().from('game_quest_claims').select('quest_id')
    .eq('tenant_id', tenant()).eq('student_id', sid).eq('period_key', periodKey);
  const claimed = {};
  (data || []).forEach(function (c) { claimed[c.quest_id] = true; });
  const xp = Number(lg.me && lg.me.weeklyXp) || 0;
  return {
    weekKey: lg.weekKey,
    periodKey: periodKey,
    daysLeft: lg.daysLeft,
    participants: lg.participants,
    myXp: xp,
    myRank: lg.me ? lg.me.rank : null,
    top: lg.top,
    steps: LEAGUE_STEPS.map(function (s) {
      return { id: s.id, goal: s.goal, label: CHESTS[s.chest].label, done: xp >= s.goal, claimed: !!claimed[s.id] };
    })
  };
}

/** Levels reached since Magic Academy started tracking (no back-pay for levels earned before). */
async function levelRewardInfo(sid, profile) {
  const lv = await heroLv.heroLevel(sid, profile);
  let rewarded = profile.level_rewarded;
  if (rewarded == null) {
    rewarded = lv.level;
    await db().from('game_profiles').update({ level_rewarded: rewarded })
      .eq('tenant_id', tenant()).eq('student_id', sid).is('level_rewarded', null);
  }
  const next = rewarded + 1;
  return {
    level: lv.level,
    next: next,
    pending: Math.max(0, lv.level - rewarded),
    big: next % LEVEL_BIG_EVERY === 0,
    label: 'Level ' + next + ' Reward'
  };
}

const questFlight = new Map();

async function getQuests(studentId) {
  const sid = String(studentId);
  const pending = questFlight.get(sid);
  if (pending) return pending;
  const job = buildQuests(sid).then(function (quests) {
    questFlight.delete(sid);
    return quests;
  }, function (e) {
    questFlight.delete(sid);
    throw e;
  });
  questFlight.set(sid, job);
  return job;
}

async function buildQuests(sid) {
  const profile = await game.ensureProfile(sid);
  const p = periods();
  const [st, levelReward, checkin, event, league] = await Promise.all([
    progressOf(sid, p), levelRewardInfo(sid, profile), checkinInfo(sid, p.today), eventInfo(sid, p), leagueInfo(sid)
  ]);
  const daily = DAILY.map(function (q) {
    const progress = Math.min(q.goal, st.values[q.id]);
    return {
      id: q.id, title: q.title, icon: q.icon, goal: q.goal, progress: progress, xp: q.xp,
      done: progress >= q.goal, claimed: !!st.claimed[q.id + '|' + p.today]
    };
  });
  const allClaimed = daily.every(function (q) { return q.claimed; });
  const weeklyProgress = Math.min(WEEKLY.goal, st.values.wins);
  const out = {
    daily: daily,
    dailyChest: { ready: allClaimed, claimed: !!st.claimed['daily_chest|' + p.today], label: CHESTS.daily.label },
    weekly: {
      id: WEEKLY.id, title: WEEKLY.title, icon: WEEKLY.icon, goal: WEEKLY.goal, progress: weeklyProgress,
      done: weeklyProgress >= WEEKLY.goal, claimed: !!st.claimed[WEEKLY.id + '|' + p.week], label: CHESTS.weekly.label
    },
    tutorial: { step: profile.tutorial_step || 0, done: (profile.tutorial_step || 0) >= TUTORIAL_DONE,
      chestClaimed: !!st.claimed['tutorial|once'] },
    levelReward: levelReward,
    checkin: checkin,
    event: event,
    league: league
  };
  out.claimable = (checkin.claimed ? 0 : 1) + daily.filter(function (q) { return q.done && !q.claimed; }).length +
    (league ? league.steps.filter(function (s) { return s.done && !s.claimed; }).length : 0) +
    (out.dailyChest.ready && !out.dailyChest.claimed ? 1 : 0) + (out.weekly.done && !out.weekly.claimed ? 1 : 0) +
    (levelReward.pending > 0 ? 1 : 0) + (event ? event.quests.filter(function (q) { return q.done && !q.claimed; }).length : 0);
  return out;
}

// ------------------------------------------------------------ Rewards

/** Adds game XP with a compare-and-set so two claims can't overwrite each other. */
async function addXp(sid, amount) {
  for (let i = 0; i < 4; i++) {
    const profile = await game.readProfile(sid);
    const cur = Number(profile.battle_xp) || 0;
    const { data, error } = await db().from('game_profiles')
      .update({ battle_xp: cur + amount, updated_at: new Date().toISOString() })
      .eq('tenant_id', tenant()).eq('student_id', sid).eq('battle_xp', cur).select('student_id');
    if (error) throw new Error(error.message);
    if (data && data.length) return cur + amount;
  }
  throw err('Please try again.', 'XP_BUSY', 409);
}

async function rollChest(sid, kind, label) {
  const spec = Object.assign({}, CHESTS[kind], label ? { label: label } : {});
  const [catalog, { data: inv, error: invErr }] = await Promise.all([
    game.loadCatalog(),
    db().from('game_inventory').select('item_id').eq('tenant_id', tenant()).eq('student_id', sid)
  ]);
  if (invErr) throw new Error(invErr.message);
  const owned = {};
  (inv || []).forEach(function (r) { owned[r.item_id] = true; });
  const fits = (catalog || []).filter(function (it) {
    return it.price > 0 && it.price <= spec.maxPrice && spec.types.indexOf(it.type) >= 0 &&
      spec.rarity.indexOf(it.rarity) >= 0 && !(UNIQUE_TYPES[it.type] && owned[it.id]);
  });
  const fresh = fits.filter(function (it) { return !owned[it.id]; });
  const pool = fresh.length ? fresh : fits.filter(function (it) { return !UNIQUE_TYPES[it.type]; });
  if (!pool.length) {
    await addXp(sid, spec.xp);
    return { kind: kind, label: spec.label, type: 'xp', xp: spec.xp };
  }
  const it = pool[Math.floor(Math.random() * pool.length)];
  if (it.type === 'FOOD') {
    const pets = require('./gamePetService');
    const qty = pets.FOOD_PACK[it.id] || 1;
    await pets.addFood(sid, it.id, qty);
    return { kind: kind, label: spec.label, type: 'item', item: game.itemView(it), qty: qty };
  }
  const { error: insErr } = await db().from('game_inventory')
    .insert({ tenant_id: tenant(), student_id: sid, item_id: it.id, price_paid: 0 });
  if (insErr) throw new Error(insErr.message);
  if (it.type === 'EGG') await require('./gamePetService').createEgg(sid, it.id);
  return { kind: kind, label: spec.label, type: 'item', item: game.itemView(it) };
}

/** Reserve the claim row first (unique per period); release it if granting fails so the student can retry. */
async function claimOnce(sid, questId, periodKey, grant) {
  const { data: row, error } = await db().from('game_quest_claims')
    .insert({ tenant_id: tenant(), student_id: sid, quest_id: questId, period_key: periodKey })
    .select('id').maybeSingle();
  if (error) {
    if (error.code === '23505') throw err('You already claimed this one!', 'ALREADY_CLAIMED');
    throw new Error(error.message);
  }
  try {
    const reward = await grant();
    await db().from('game_quest_claims').update({ reward: reward }).eq('id', row.id);
    return reward;
  } catch (e) {
    await db().from('game_quest_claims').delete().eq('id', row.id);
    throw e;
  }
}

async function claimQuest(studentId, questId) {
  const sid = String(studentId);
  const q = await getQuests(sid);
  const p = periods();
  const id = String(questId || '');
  const dq = q.daily.find(function (x) { return x.id === id; });
  let reward;
  if (id === 'checkin') {
    const ci = q.checkin;
    if (ci.claimed) throw err('You already checked in today!', 'ALREADY_CLAIMED');
    const spec = CHECKIN[ci.day - 1];
    const label = 'Day ' + ci.day + ' Reward';
    reward = await claimOnce(sid, id, p.today, async function () {
      let r;
      if (spec.xp) {
        await addXp(sid, spec.xp);
        r = { type: 'xp', xp: spec.xp, label: label };
      } else {
        r = await rollChest(sid, spec.chest, label);
      }
      return Object.assign(r, { day: ci.day, streak: ci.streak });
    });
  } else if (dq) {
    if (!dq.done) throw err('Finish the quest first!', 'NOT_DONE');
    reward = await claimOnce(sid, id, p.today, async function () {
      await addXp(sid, dq.xp);
      return { type: 'xp', xp: dq.xp };
    });
  } else if (id === 'daily_chest') {
    if (!q.dailyChest.ready) throw err('Claim all 3 daily quests first!', 'NOT_DONE');
    reward = await claimOnce(sid, id, p.today, function () { return rollChest(sid, 'daily'); });
  } else if (id === WEEKLY.id) {
    if (!q.weekly.done) throw err('Win 5 duels this week first!', 'NOT_DONE');
    reward = await claimOnce(sid, id, p.week, function () { return rollChest(sid, 'weekly'); });
  } else if (id === 'level') {
    const lr = q.levelReward;
    if (!(lr.pending > 0)) throw err('Level up to open this chest!', 'NOT_DONE');
    const bump = function () {
      return db().from('game_profiles').update({ level_rewarded: lr.next })
        .eq('tenant_id', tenant()).eq('student_id', sid).eq('level_rewarded', lr.next - 1);
    };
    try {
      reward = await claimOnce(sid, 'level_' + lr.next, 'once', function () {
        return rollChest(sid, lr.big ? 'weekly' : 'drop', lr.label);
      });
    } catch (e) {
      if (e.code === 'ALREADY_CLAIMED') await bump();
      throw e;
    }
    await bump();
  } else if (/^lg_/.test(id)) {
    const step = q.league && q.league.steps.find(function (x) { return x.id === id; });
    const spec = LEAGUE_STEPS.find(function (x) { return x.id === id; });
    if (!step || !spec) throw err('Unknown league reward.', 'NO_QUEST');
    if (!step.done) throw err('Earn ' + step.goal + ' league XP this week first!', 'NOT_DONE');
    reward = await claimOnce(sid, id, q.league.periodKey, function () { return rollChest(sid, spec.chest, 'League ' + step.goal + ' XP Chest'); });
  } else if (/^ev_/.test(id)) {
    const evq = q.event && q.event.quests.find(function (x) { return x.id === id; });
    if (!evq) throw err('This event is over.', 'NO_QUEST');
    if (!evq.done) throw err('Finish the quest first!', 'NOT_DONE');
    reward = await claimOnce(sid, id, q.event.periodKey, function () { return rollEventChest(sid, q.event.label); });
  } else if (id === 'tutorial') {
    if (q.tutorial.step < 2) throw err('Finish the practice duel first!', 'NOT_DONE');
    reward = await claimOnce(sid, id, 'once', function () { return rollChest(sid, 'tutorial'); });
    await setTutorialStep(sid, 3);
  } else {
    throw err('Unknown quest.', 'NO_QUEST');
  }
  return { reward: reward, quests: await getQuests(sid) };
}

/** After a won duel: 30% chance of a small furniture drop, at most once per day. */
async function tryWinDrop(studentId) {
  if (Math.random() >= WIN_DROP_CHANCE) return null;
  try {
    return await claimOnce(String(studentId), 'win_drop', periods().today, function () { return rollChest(String(studentId), 'drop'); });
  } catch (e) {
    if (e.code !== 'ALREADY_CLAIMED') console.error('win drop', e.message || e);
    return null;
  }
}

// ------------------------------------------------------------ Tutorial

async function setTutorialStep(studentId, step) {
  const sid = String(studentId);
  const target = Math.max(0, Math.min(TUTORIAL_DONE, Math.round(Number(step) || 0)));
  const profile = await game.ensureProfile(sid);
  if ((profile.tutorial_step || 0) >= target) return { step: profile.tutorial_step || 0 };
  const { error } = await db().from('game_profiles').update({ tutorial_step: target, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenant()).eq('student_id', sid).lt('tutorial_step', target);
  if (error) throw new Error(error.message);
  return { step: target };
}

module.exports = {
  TUTORIAL_DONE,
  dayStartIso,
  addXp,
  rollChest,
  claimOnce,
  getQuests,
  claimQuest,
  tryWinDrop,
  setTutorialStep
};
