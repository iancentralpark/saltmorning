/**
 * Vocab Booster engagement: daily streak (+ freezes), weekly XP league, badge collection.
 * Calendar: Asia/Seoul (same as daily quest dates). Weeks start Monday.
 */
const { TIMEZONE } = require('./config');
const { formatDateInTz } = require('./dateUtils');
const { getVocabTenantId, scopeVocabTenant } = require('./vocabTenant');
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
const { cacheGet, cacheSet } = require('./cache');

const STREAK_FREEZE_MAX = 2;
const STREAK_FREEZE_EVERY = 7;
const LEAGUE_SIZE = 5;
const LEAGUE_CACHE_SEC = 60;

const BADGE_LEVELS = 10;
const BADGE_STORE_VERSION = 4;
const LEAGUE_HISTORY_CACHE_SEC = 600;
const ATTEMPT_PAGE = 1000;

/** Duolingo-style tiered achievements: each has 10 level goals. */
const TIERED_BADGES = [
  { id: 'wildfire', icon: '🔥', name: 'Wildfire', stat: 'longestStreak',
    goals: [3, 7, 14, 30, 50, 75, 100, 150, 200, 365],
    desc: function (n) { return 'Reach a ' + n + '-day streak'; } },
  { id: 'words', icon: '📚', name: 'Word Collector', stat: 'wordsMet',
    goals: [50, 100, 250, 500, 750, 1000, 1500, 2000, 3000, 5000],
    desc: function (n) { return 'Meet ' + n.toLocaleString('en-US') + ' words'; } },
  { id: 'sets', icon: '🎯', name: 'Set Crusher', stat: 'setsCleared',
    goals: [1, 5, 10, 25, 50, 100, 200, 300, 500, 1000],
    desc: function (n) { return 'Clear ' + n + (n === 1 ? ' set' : ' sets'); } },
  { id: 'perfect', icon: '💯', name: 'Perfectionist', stat: 'perfectSets',
    goals: [1, 3, 5, 10, 25, 50, 75, 100, 150, 200],
    desc: function (n) { return 'Score 100% on ' + n + (n === 1 ? ' set' : ' sets'); } },
  { id: 'mission', icon: '🏁', name: 'Mission Master', stat: 'missionDays',
    goals: [1, 3, 7, 14, 30, 50, 75, 100, 150, 200],
    desc: function (n) { return 'Finish every set in a day ' + n + (n === 1 ? ' time' : ' times'); } },
  { id: 'climber', icon: '🧗', name: 'Tier Climber', stat: 'gradeLevel',
    goals: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    desc: function (n, level) { return 'Climb to tier step ' + level; } },
  { id: 'champion', icon: '🥇', name: 'League Champion', stat: 'podiumWeeks',
    goals: [1, 2, 3, 5, 7, 10, 15, 20, 30, 50],
    desc: function (n) { return 'Finish a week in the league Top 3 ' + n + (n === 1 ? ' time' : ' times'); } },
  { id: 'early', icon: '🌅', name: 'Early Riser', stat: 'earlySets',
    goals: [3, 10, 20, 30, 40, 50, 75, 100, 150, 200],
    desc: function (n) { return 'Study ' + n + ' sets before 9 AM'; } },
  { id: 'owl', icon: '🦉', name: 'Night Owl', stat: 'nightSets',
    goals: [3, 10, 20, 30, 40, 50, 75, 100, 150, 200],
    desc: function (n) { return 'Study ' + n + ' sets after 10 PM'; } },
  { id: 'xp', icon: '⚡', name: 'XP Olympian', stat: 'totalXp',
    goals: [100, 250, 500, 1000, 2000, 3000, 5000, 7500, 10000, 15000],
    desc: function (n) { return 'Earn ' + n.toLocaleString('en-US') + ' XP'; } },
  { id: 'regular', icon: '🗓️', name: 'Regular', stat: 'activeDays',
    goals: [3, 7, 14, 30, 50, 75, 100, 150, 200, 300],
    desc: function (n) { return 'Study on ' + n + ' different days'; } },
  { id: 'brain', icon: '🧠', name: 'Brainiac', stat: 'correctAnswers',
    goals: [50, 100, 250, 500, 1000, 2000, 3000, 5000, 7500, 10000],
    desc: function (n) { return 'Answer ' + n.toLocaleString('en-US') + ' questions right on the first try'; } },
  { id: 'hotstreak', icon: '🌪️', name: 'Combo Storm', stat: 'combo10',
    goals: [1, 3, 5, 10, 20, 30, 50, 75, 100, 150],
    desc: function (n) { return 'Get 10 right in a row ' + n + (n === 1 ? ' time' : ' times'); } },
  { id: 'sharp', icon: '🏹', name: 'Sharpshooter', stat: 'sharpSets',
    goals: [5, 10, 25, 50, 75, 100, 150, 200, 300, 500],
    desc: function (n) { return 'Score 90% or more on ' + n + ' sets'; } },
  { id: 'comeback', icon: '🔁', name: 'Comeback Kid', stat: 'restudyPassed',
    goals: [1, 3, 5, 10, 20, 30, 50, 75, 100, 150],
    desc: function (n) { return 'Pass ' + n + (n === 1 ? ' retest' : ' retests') + ' after restudying'; } },
  { id: 'weekend', icon: '🎡', name: 'Weekend Warrior', stat: 'weekendSets',
    goals: [3, 10, 20, 30, 50, 75, 100, 150, 200, 300],
    desc: function (n) { return 'Clear ' + n + ' sets on weekends'; } },
  { id: 'perfectweek', icon: '📅', name: 'Perfect Week', stat: 'perfectWeeks',
    goals: [1, 2, 3, 5, 8, 12, 16, 20, 30, 52],
    desc: function (n) { return 'Study all 7 days of a week ' + n + (n === 1 ? ' time' : ' times'); } },
  { id: 'bigday', icon: '🚀', name: 'Big Day', stat: 'bestDayXp',
    goals: [10, 15, 20, 25, 30, 40, 50, 60, 75, 100],
    desc: function (n) { return 'Earn ' + n + ' XP in a single day'; } },
  { id: 'monthhero', icon: '🏆', name: 'Monthly Hero', stat: 'monthsWon',
    goals: [1, 2, 3, 4, 5, 6, 8, 10, 12, 24],
    desc: function (n) { return 'Win ' + n + (n === 1 ? ' monthly challenge' : ' monthly challenges'); } },
  { id: 'reader', icon: '📖', name: 'Bookworm', stat: 'readingSets', requiresReading: true,
    goals: [1, 5, 10, 25, 50, 100, 150, 200, 300, 500],
    desc: function (n) { return 'Clear ' + n + (n === 1 ? ' Reading set' : ' Reading sets'); } },
  { id: 'combo', icon: '🤝', name: 'Combo Master', stat: 'comboDays', requiresReading: true,
    goals: [1, 3, 7, 14, 30, 50, 75, 100, 150, 200],
    desc: function (n) { return 'Get ' + n + (n === 1 ? ' Combo Day' : ' Combo Days'); } }
];

const SINGLE_BADGES = [
  { id: 'promoted', icon: '🎖️', name: 'Promoted', desc: 'Pass a Promotion Test' },
  { id: 'dungeon', icon: '🗡️', name: 'Dungeon Hero', desc: 'Clear the Dollar Dungeon' },
  { id: 'hall_of_fame', icon: '🌟', name: 'Hall of Famer', desc: 'Enter the all-time Top 5' },
  { id: 'perfect_day', icon: '✨', name: 'Flawless Day', desc: 'Score 100% on 3 sets in one day' },
  { id: 'month_60', icon: '💥', name: 'Super Month', desc: 'Clear 60 sets in one month' },
  { id: 'midnight', icon: '🕛', name: 'Midnight Scholar', desc: 'Study a set between midnight and 1 AM' },
  { id: 'dawn', icon: '🌄', name: 'Dawn Patrol', desc: 'Study a set between 5 and 7 AM' },
  { id: 'all_rounder', icon: '🌈', name: 'All-Rounder', desc: 'Reach Level 1 in every achievement' },
  { id: 'level_max', icon: '👑', name: 'Maxed Out', desc: 'Reach Level 10 in any achievement' },
  { id: 'new_year', icon: '🎆', name: 'New Year Learner', desc: 'Study on January 1st' },
  { id: 'halloween', icon: '🎃', name: 'Spooky Scholar', desc: 'Study on Halloween (Oct 31)' },
  { id: 'christmas', icon: '🎄', name: 'Holiday Hero', desc: 'Study on Christmas Day' },
  { id: 'deep_diver', icon: '🤿', name: 'Deep Diver', desc: 'Get 5/5 on a Deep Dive reading set', requiresReading: true }
];

/** Student-facing "how to earn" text shown in the badge detail box. */
const BADGE_HOW = {
  wildfire: 'Finish at least 1 set every day without missing a day to grow your streak. Your longest streak ever counts.',
  words: 'Every new word you see in a set is added to your collection. Meet more new words to level up!',
  sets: 'Each time you finish a set (Vocab or Reading) all the way to the end, it counts as 1.',
  perfect: 'Get 100% (every answer right) on a set test. Retests do not count.',
  mission: 'Finish 3 or more sets in one day to complete the daily mission. Each mission day counts as 1.',
  climber: 'Pass a Promotion Test to move up a tier step. Your level goes up with it.',
  champion: 'Finish a week in the Top 3 of the weekly league (This week). Each week counts as 1.',
  early: 'Finish a set test between 4 AM and 9 AM. Each set counts as 1.',
  owl: 'Finish a set test between 10 PM and 4 AM. Each set counts as 1.',
  xp: 'All the XP you earn from sets adds up. The more answers you get right, the more XP you get.',
  regular: 'Every day you finish at least 1 set counts. The days do not need to be in a row!',
  brain: 'Counts questions you answer right on your first try in set tests. Answers fixed on a retry do not count.',
  hotstreak: 'Get 10 questions in a row right on the first try in one set. 20 in a row counts as 2!',
  sharp: 'Score 90% or higher on a set test. Each set counts as 1.',
  comeback: 'Restudy a set you missed, then pass the retest. Each pass counts as 1.',
  weekend: 'Counts the sets you finish on Saturdays and Sundays.',
  perfectweek: 'Finish at least 1 set every day from Monday to Sunday. Each full week counts as 1.',
  bigday: 'Your best XP in a single day counts. Try doing lots of sets in one day!',
  monthhero: 'Clear 30 sets in a month to win the monthly challenge. Each month you win counts as 1.',
  promoted: 'Pass a Promotion Test once.',
  dungeon: 'Clear the weekly Dollar Dungeon all the way to the end.',
  hall_of_fame: 'Get into the Top 5 of the all-time Hall of Fame.',
  perfect_day: 'Score 100% on 3 sets in a single day.',
  month_60: 'Finish 60 sets in one month.',
  midnight: 'Finish a set test between midnight and 1 AM.',
  dawn: 'Finish a set test between 5 AM and 7 AM.',
  all_rounder: 'Get at least Level 1 on every Achievements badge.',
  level_max: 'Raise any one Achievements badge to Level 10.',
  new_year: 'Finish at least 1 set on January 1st.',
  halloween: 'Finish at least 1 set on October 31st (Halloween).',
  christmas: 'Finish at least 1 set on December 25th (Christmas).',
  reader: 'Pass a Reading set (4 or more right out of 5). Each set you clear counts as 1.',
  combo: 'Clear at least 1 Vocab set AND 1 Reading set on the same day. Each Combo Day counts as 1.',
  deep_diver: 'Get all 5 questions right on a Deep Dive reading set (one long passage).'
};
const SINGLE_BY_ID = SINGLE_BADGES.reduce(function (m, b) { m[b.id] = b; return m; }, {});

/** Monthly challenge: clear this many sets in one calendar month. */
const MONTHLY_GOAL = 30;
const MONTH_ICONS = ['❄️', '💝', '🌸', '🌷', '🌿', '🌻', '🏖️', '🍉', '🍂', '🎃', '🍁', '🎄'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function totalGoals(readingOn) {
  const tiers = TIERED_BADGES.filter(function (t) { return readingOn || !t.requiresReading; }).length;
  const singles = SINGLE_BADGES.filter(function (b) { return readingOn || !b.requiresReading; }).length;
  return tiers * BADGE_LEVELS + singles + MONTH_NAMES.length;
}

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('Vocab engagement requires Supabase.');
  return getSupabase();
}

function todayStr() {
  return formatDateInTz(new Date(), TIMEZONE || 'Asia/Seoul');
}

function ymdToUtc(ymd) {
  const parts = String(ymd || '').split('-').map(Number);
  return new Date(Date.UTC(parts[0], (parts[1] || 1) - 1, parts[2] || 1));
}

function utcToYmd(dt) {
  return dt.toISOString().slice(0, 10);
}

function addDaysYmd(ymd, days) {
  const dt = ymdToUtc(ymd);
  dt.setUTCDate(dt.getUTCDate() + days);
  return utcToYmd(dt);
}

function daysBetween(a, b) {
  return Math.round((ymdToUtc(b) - ymdToUtc(a)) / 86400000);
}

function mondayOfWeek(ymd) {
  const dt = ymdToUtc(ymd || todayStr());
  const dow = dt.getUTCDay();
  dt.setUTCDate(dt.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return utcToYmd(dt);
}

function roundXp(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

async function readState(studentId) {
  const db = requireDb();
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_student_state').select('*').eq('student_id', String(studentId))
  ).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

async function patchState(studentId, patch) {
  const db = requireDb();
  const { error } = await scopeVocabTenant(
    db.from('vocab_student_state')
      .update(Object.assign({ updated_at: new Date().toISOString() }, patch))
      .eq('student_id', String(studentId))
  );
  if (error) throw new Error(error.message);
}

/* ---------- Streak ---------- */

/**
 * Streak as the student should see it today.
 * alive: still counting (done today, done yesterday, or a missed gap fully covered by freezes).
 */
function streakView(state, today) {
  today = today || todayStr();
  const st = state || {};
  const last = st.last_completed_date ? String(st.last_completed_date).slice(0, 10) : null;
  const freezes = Math.max(0, Number(st.streak_freezes) || 0);
  const longest = Math.max(0, Number(st.longest_streak) || 0);
  let days = Math.max(0, Number(st.streak_days) || 0);
  let doneToday = false;
  let atRisk = false;
  if (!last) {
    days = 0;
  } else {
    const gap = daysBetween(last, today);
    if (gap <= 0) {
      doneToday = true;
    } else if (gap === 1) {
      atRisk = true;
    } else if (gap - 1 <= freezes) {
      atRisk = true;
    } else {
      days = 0;
    }
  }
  return {
    streakDays: days,
    longestStreak: Math.max(longest, days),
    doneToday: doneToday,
    atRisk: atRisk,
    freezes: freezes,
    freezeMax: STREAK_FREEZE_MAX
  };
}

/** First passed set of the day: extend streak, spend freezes for missed days, earn a freeze every 7 days. */
async function bumpStreakForDay(studentId, questDate) {
  const state = (await readState(studentId)) || {};
  const last = state.last_completed_date ? String(state.last_completed_date).slice(0, 10) : null;
  let streak = Math.max(0, Number(state.streak_days) || 0);
  let freezes = Math.max(0, Number(state.streak_freezes) || 0);
  let freezesUsed = 0;
  let freezeEarned = false;
  if (last === questDate) {
    return Object.assign(streakView(state, questDate), { extended: false, freezesUsed: 0, freezeEarned: false });
  }
  const gap = last ? daysBetween(last, questDate) : null;
  if (gap === 1) {
    streak += 1;
  } else if (gap != null && gap > 1 && gap - 1 <= freezes) {
    freezesUsed = gap - 1;
    freezes -= freezesUsed;
    streak += 1;
  } else {
    streak = 1;
  }
  if (streak % STREAK_FREEZE_EVERY === 0 && freezes < STREAK_FREEZE_MAX) {
    freezes += 1;
    freezeEarned = true;
  }
  const longest = Math.max(Number(state.longest_streak) || 0, streak);
  await patchState(studentId, {
    streak_days: streak,
    longest_streak: longest,
    last_completed_date: questDate,
    streak_freezes: freezes
  });
  return {
    streakDays: streak,
    longestStreak: longest,
    doneToday: true,
    atRisk: false,
    freezes: freezes,
    freezeMax: STREAK_FREEZE_MAX,
    extended: true,
    freezesUsed: freezesUsed,
    freezeEarned: freezeEarned
  };
}

/* ---------- Weekly XP league ---------- */

async function addWeeklyXp(studentId, delta) {
  const gain = roundXp(delta);
  if (!(gain > 0)) return null;
  const state = await readState(studentId);
  if (!state) return null;
  const week = mondayOfWeek(todayStr());
  const prevKey = String(state.weekly_xp_week_key || '');
  const base = prevKey === week ? Number(state.weekly_xp) || 0 : 0;
  const next = roundXp(base + gain);
  const patch = { weekly_xp: next, weekly_xp_week_key: week };
  if (prevKey && prevKey !== week) {
    patch.weekly_xp_prev = Number(state.weekly_xp) || 0;
    patch.weekly_xp_prev_week_key = prevKey;
  }
  await patchState(studentId, patch);
  return { weekKey: week, weeklyXp: next };
}

/* ---------- Weekly league settlement (Top 3 → teacher messenger) ---------- */

const WEEKLY_PODIUM_TICKETS = [10, 7, 5];
/** Weeks before this were not tracked with weekly_xp_prev, so their final ranking is unreliable. */
const FIRST_SETTLED_WEEK = '2026-10-05';
let settledWeekInMemory = '';

/** Final ranking of a finished week (host tenant only), robust to XP already earned in the new week. */
async function finalWeeklyRanking(weekKey) {
  const db = requireDb();
  const cols = 'student_id, tier_name, weekly_xp, weekly_xp_week_key, weekly_xp_prev, weekly_xp_prev_week_key';
  const [cur, prev] = await Promise.all([
    scopeVocabTenant(db.from('vocab_student_state').select(cols)).eq('weekly_xp_week_key', weekKey).gt('weekly_xp', 0),
    scopeVocabTenant(db.from('vocab_student_state').select(cols)).eq('weekly_xp_prev_week_key', weekKey).gt('weekly_xp_prev', 0)
  ]);
  if (cur.error) throw new Error(cur.error.message);
  if (prev.error) throw new Error(prev.error.message);
  const xpBy = {};
  const tierBy = {};
  (cur.data || []).forEach(function (r) { xpBy[r.student_id] = Number(r.weekly_xp) || 0; tierBy[r.student_id] = r.tier_name || ''; });
  (prev.data || []).forEach(function (r) {
    if (xpBy[r.student_id] == null) xpBy[r.student_id] = Number(r.weekly_xp_prev) || 0;
    tierBy[r.student_id] = r.tier_name || '';
  });
  const ids = Object.keys(xpBy);
  const names = ids.length ? await namesForIds(ids) : {};
  return ids
    .filter(function (id) { return names[id]; })
    .sort(function (a, b) { return xpBy[b] - xpBy[a]; })
    .map(function (id, i) {
      return { rank: i + 1, studentId: id, name: names[id], tierName: tierBy[id], weeklyXp: roundXp(xpBy[id]) };
    });
}

function shortDate(ymd) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = String(ymd).split('-').map(Number);
  return months[(p[1] || 1) - 1] + ' ' + p[2];
}

function formatPodiumMessage(weekKey, ranking) {
  const medals = ['🥇', '🥈', '🥉'];
  const lines = ['🏆 Weekly Ranking final · ' + shortDate(weekKey) + ' – ' + shortDate(addDaysYmd(weekKey, 6))];
  if (!ranking.length) {
    lines.push('No one earned XP this week.');
    return lines.join('\n');
  }
  ranking.slice(0, 3).forEach(function (r, i) {
    lines.push(medals[i] + ' ' + r.name + ' · ' + r.weeklyXp + ' XP → ' + WEEKLY_PODIUM_TICKETS[i] + ' Lucky Draw tickets');
  });
  const third = ranking[2];
  const tied = third ? ranking.slice(3).filter(function (r) { return r.weeklyXp === third.weeklyXp; }) : [];
  if (tied.length) {
    lines.push('⚠️ Tie for 3rd: ' + tied.map(function (r) { return r.name; }).join(', ') + ' also has ' + third.weeklyXp + ' XP');
  }
  return lines.join('\n');
}

/**
 * Settle the last finished week once: store the Top 3 and message the teacher.
 * The results row doubles as a lock, so restarts / multiple instances never send twice.
 */
async function settleWeeklyLeague(opts) {
  opts = opts || {};
  if (!isSupabaseEnabled()) return { ok: false, reason: 'no_db' };
  if (!require('./vocabTenant').isHostTenant()) return { ok: false, reason: 'not_host' };
  const weekKey = opts.weekKey || addDaysYmd(mondayOfWeek(todayStr()), -7);
  if (weekKey < FIRST_SETTLED_WEEK) return { ok: false, reason: 'before_tracking', weekKey: weekKey };
  if (!opts.force && settledWeekInMemory === weekKey) return { ok: true, already: true, weekKey: weekKey };
  const db = requireDb();
  const ranking = await finalWeeklyRanking(weekKey);
  const podium = ranking.slice(0, 3).map(function (r, i) {
    return Object.assign({ tickets: WEEKLY_PODIUM_TICKETS[i] }, r);
  });
  const { data: inserted, error } = await db.from('vocab_weekly_league_results')
    .upsert({ tenant_id: getVocabTenantId(), week_key: weekKey, podium: podium }, { onConflict: 'tenant_id,week_key', ignoreDuplicates: true })
    .select('week_key');
  if (error) throw new Error(error.message);
  settledWeekInMemory = weekKey;
  if (!inserted || !inserted.length) {
    if (!opts.force) return { ok: true, already: true, weekKey: weekKey };
  }
  const text = formatPodiumMessage(weekKey, ranking);
  await require('./vocabMessengerNotify').sendVocabBotMessage(text);
  await db.from('vocab_weekly_league_results').update({ notified_at: new Date().toISOString() })
    .eq('tenant_id', getVocabTenantId()).eq('week_key', weekKey);
  console.log('[weekly-league] settled ' + weekKey + ': ' + podium.map(function (p) { return p.name + ' ' + p.weeklyXp; }).join(', '));
  return { ok: true, weekKey: weekKey, podium: podium, message: text };
}

function startWeeklyLeagueScheduler() {
  function tick() {
    settleWeeklyLeague().catch(function (e) {
      console.error('[weekly-league] settle failed', e.message || e);
    });
  }
  setTimeout(tick, 30 * 1000);
  setInterval(tick, 5 * 60 * 1000);
  console.log('[weekly-league] scheduler armed (settles the finished week after Monday 00:00 ' + (TIMEZONE || 'Asia/Seoul') + ')');
}

async function namesForIds(ids) {
  return require('./vocabLearnerDirectory').learnerNames(ids, { enrolledOnly: true });
}

async function weeklyRanking(weekKey, scope) {
  const cacheKey = 'vocab_weekly_league_' + scope.tenantIds.join(',') + '_' + weekKey;
  const hit = cacheGet(cacheKey);
  if (hit) return hit;
  const directory = require('./vocabLearnerDirectory');
  const db = requireDb();
  const { data, error } = await db.from('vocab_student_state')
    .select('tenant_id, student_id, weekly_xp, tier_name, grade_level')
    .in('tenant_id', scope.tenantIds)
    .eq('weekly_xp_week_key', weekKey)
    .gt('weekly_xp', 0)
    .order('weekly_xp', { ascending: false })
    .limit(300 * scope.tenantIds.length);
  if (error) throw new Error(error.message);
  const rows = data || [];
  const names = await directory.learnerNamesAcrossTenants(rows, { enrolledOnly: true });
  const ranked = rows
    .filter(function (r) { return names[directory.rankingKey(r.tenant_id, r.student_id)]; })
    .map(function (r, i) {
      const key = directory.rankingKey(r.tenant_id, r.student_id);
      return {
        key: key,
        tenantId: String(r.tenant_id),
        rank: i + 1,
        name: names[key],
        tierName: r.tier_name || '',
        weeklyXp: roundXp(r.weekly_xp)
      };
    });
  cacheSet(cacheKey, ranked, LEAGUE_CACHE_SEC);
  return ranked;
}

function podiumRows(rows) {
  return (rows || []).slice(0, 3).map(function (r, i) {
    return {
      rank: r.rank || i + 1,
      name: r.name || '',
      weeklyXp: roundXp(r.weeklyXp)
    };
  });
}

/** Teacher corner card: this week's live top 3 and last week's final top 3. */
async function getTeacherWeeklyPodium() {
  const weekly = await getWeeklyLeague(null, { size: 3 });
  const lastWeekKey = addDaysYmd(weekly.weekKey || mondayOfWeek(todayStr()), -7);
  let lastTop = [];
  let lastSource = 'none';
  if (isSupabaseEnabled()) {
    const db = requireDb();
    const { data, error } = await db.from('vocab_weekly_league_results')
      .select('podium')
      .eq('tenant_id', getVocabTenantId())
      .eq('week_key', lastWeekKey)
      .maybeSingle();
    if (error && !/does not exist|schema cache/i.test(error.message)) throw new Error(error.message);
    if (data && Array.isArray(data.podium) && data.podium.length) {
      lastTop = podiumRows(data.podium);
      lastSource = 'settled';
    }
  }
  if (!lastTop.length && lastWeekKey >= FIRST_SETTLED_WEEK) {
    lastTop = podiumRows(await finalWeeklyRanking(lastWeekKey));
    if (lastTop.length) lastSource = 'reconstructed';
  }
  return {
    thisWeek: {
      weekKey: weekly.weekKey,
      daysLeft: weekly.daysLeft,
      top: podiumRows(weekly.top)
    },
    lastWeek: {
      weekKey: lastWeekKey,
      source: lastSource,
      top: lastTop
    }
  };
}

async function getWeeklyLeague(viewerStudentId, opts) {
  if (!isSupabaseEnabled()) return { top: [], me: null };
  const size = Math.max(1, Math.min(30, Math.round(Number(opts && opts.size) || LEAGUE_SIZE)));
  const directory = require('./vocabLearnerDirectory');
  const scope = await directory.rankingScope();
  const today = todayStr();
  const weekKey = mondayOfWeek(today);
  const ranked = await weeklyRanking(weekKey, scope);
  const viewerKey = viewerStudentId ? directory.rankingKey(getVocabTenantId(), viewerStudentId) : '';
  const mine = ranked.find(function (r) { return r.key === viewerKey; }) || null;
  const endsOn = addDaysYmd(weekKey, 6);
  return {
    weekKey: weekKey,
    shared: scope.shared,
    daysLeft: Math.max(0, daysBetween(today, endsOn)),
    participants: ranked.length,
    top: ranked.slice(0, size).map(function (r) {
      return {
        rank: r.rank,
        name: r.name,
        school: scope.shared ? scope.labels[r.tenantId] || r.tenantId : undefined,
        tierName: r.tierName,
        weeklyXp: r.weeklyXp,
        isMe: r.key === viewerKey
      };
    }),
    me: mine ? { rank: mine.rank, weeklyXp: mine.weeklyXp } : { rank: null, weeklyXp: 0 }
  };
}

/* ---------- Badges ---------- */

function parseBadges(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : {};
  } catch (e) {
    return {};
  }
}

const seoulHourFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TIMEZONE || 'Asia/Seoul', hour: 'numeric', hourCycle: 'h23'
});

function seoulHour(iso) {
  if (!iso) return null;
  const dt = new Date(iso);
  if (isNaN(dt.getTime())) return null;
  return Number(seoulHourFmt.format(dt)) % 24;
}

async function fetchAllRows(build) {
  const out = [];
  for (let from = 0; ; from += ATTEMPT_PAGE) {
    const { data, error } = await build().range(from, from + ATTEMPT_PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = data || [];
    out.push.apply(out, rows);
    if (rows.length < ATTEMPT_PAGE) break;
  }
  return out;
}

async function countWordsMet(studentId) {
  const db = requireDb();
  const { count, error } = await scopeVocabTenant(
    db.from('vocab_student_progress').select('id', { count: 'exact', head: true }).eq('student_id', String(studentId))
  );
  if (error) return 0;
  return Number(count) || 0;
}

/** studentId → number of finished weeks spent in the league Top 3 (same XP source as weekly_xp). */
async function leaguePodiumCounts() {
  const currentWeek = mondayOfWeek(todayStr());
  const cacheKey = 'vocab_league_podiums_' + getVocabTenantId() + '_' + currentWeek;
  const hit = cacheGet(cacheKey);
  if (hit) return hit;
  const db = requireDb();
  const states = await fetchAllRows(function () {
    return scopeVocabTenant(db.from('vocab_student_state').select('student_id').order('student_id'));
  });
  const names = await namesForIds(states.map(function (r) { return String(r.student_id); }));
  const rows = await fetchAllRows(function () {
    return scopeVocabTenant(db.from('vocab_test_attempts')
      .select('student_id, quest_date, promotion_delta'))
      .gt('promotion_delta', 0)
      .lt('quest_date', currentWeek)
      .order('id');
  });
  const weeks = {};
  rows.forEach(function (r) {
    const sid = String(r.student_id);
    if (!names[sid]) return;
    const wk = mondayOfWeek(String(r.quest_date).slice(0, 10));
    weeks[wk] = weeks[wk] || {};
    weeks[wk][sid] = (weeks[wk][sid] || 0) + (Number(r.promotion_delta) || 0);
  });
  const counts = {};
  Object.keys(weeks).forEach(function (wk) {
    Object.keys(weeks[wk])
      .sort(function (a, b) { return weeks[wk][b] - weeks[wk][a]; })
      .slice(0, 3)
      .forEach(function (sid) { counts[sid] = (counts[sid] || 0) + 1; });
  });
  cacheSet(cacheKey, counts, LEAGUE_HISTORY_CACHE_SEC);
  return counts;
}

async function collectBadgeStats(studentId, state) {
  const db = requireDb();
  const sid = String(studentId);
  const results = await Promise.all([
    fetchAllRows(function () {
      return scopeVocabTenant(db.from('vocab_test_attempts')
        .select('quest_date, score, passed, is_restudy_retest, promotion_delta, created_at, answers'))
        .eq('student_id', sid)
        .order('id');
    }),
    fetchAllRows(function () {
      return scopeVocabTenant(
        db.from('vocab_daily_progress')
          .select('quest_date, sessions_completed, reading_sets_completed, combo_day_awarded')
          .eq('student_id', sid)
          .order('quest_date')
      );
    }),
    countWordsMet(sid),
    leaguePodiumCounts().catch(function (e) {
      console.warn('leaguePodiumCounts', e.message || e);
      return {};
    }),
    fetchAllRows(function () {
      return scopeVocabTenant(
        db.from('reading_attempts')
          .select('quest_date, mode, score, passed, correct_count, total_count, xp_delta, created_at')
          .eq('student_id', sid)
          .order('id')
      );
    }).catch(function (e) {
      console.warn('reading attempts for badges', e.message || e);
      return [];
    }),
    state.class_id
      ? require('./vocabLearningService').getClassSettings(state.class_id).catch(function () { return {}; })
      : Promise.resolve({})
  ]);
  const attempts = results[0];
  const days = results[1];
  const readingAttempts = results[4];
  const stats = {
    longestStreak: Math.max(Number(state.longest_streak) || 0, Number(state.streak_days) || 0),
    wordsMet: results[2],
    setsCleared: 0,
    perfectSets: 0,
    missionDays: 0,
    gradeLevel: Number(state.grade_level) || 0,
    podiumWeeks: results[3][sid] || 0,
    earlySets: 0,
    nightSets: 0,
    totalXp: 0,
    activeDays: 0,
    correctAnswers: 0,
    combo10: 0,
    sharpSets: 0,
    restudyPassed: 0,
    weekendSets: 0,
    perfectWeeks: 0,
    bestDayXp: 0,
    monthsWon: 0,
    readingSets: 0,
    comboDays: 0,
    readingOn: !!(results[5] && results[5].reading_enabled) || readingAttempts.length > 0,
    monthSets: {},
    flags: {}
  };
  const weekDays = {};
  days.forEach(function (d) {
    const n = Number(d.sessions_completed) || 0;
    const ymd = String(d.quest_date || '').slice(0, 10);
    stats.setsCleared += n;
    stats.readingSets += Number(d.reading_sets_completed) || 0;
    if (d.combo_day_awarded) stats.comboDays += 1;
    if (n >= 3) stats.missionDays += 1;
    if (!ymd || n <= 0) return;
    stats.activeDays += 1;
    const month = ymd.slice(0, 7);
    stats.monthSets[month] = (stats.monthSets[month] || 0) + n;
    const dow = ymdToUtc(ymd).getUTCDay();
    if (dow === 0 || dow === 6) stats.weekendSets += n;
    const wk = mondayOfWeek(ymd);
    weekDays[wk] = (weekDays[wk] || 0) + 1;
    const md = ymd.slice(5);
    if (md === '01-01') stats.flags.new_year = true;
    if (md === '10-31') stats.flags.halloween = true;
    if (md === '12-25') stats.flags.christmas = true;
  });
  Object.keys(weekDays).forEach(function (wk) { if (weekDays[wk] >= 7) stats.perfectWeeks += 1; });
  Object.keys(stats.monthSets).forEach(function (m) {
    if (stats.monthSets[m] >= MONTHLY_GOAL) stats.monthsWon += 1;
    if (stats.monthSets[m] >= 60) stats.flags.month_60 = true;
  });
  const dayXp = {};
  const dayPerfect = {};
  attempts.forEach(function (a) {
    const delta = Number(a.promotion_delta) || 0;
    const ymd = String(a.quest_date || '').slice(0, 10);
    if (delta > 0) {
      stats.totalXp += delta;
      dayXp[ymd] = (dayXp[ymd] || 0) + delta;
    }
    if (a.is_restudy_retest) {
      if (a.passed) stats.restudyPassed += 1;
      return;
    }
    const score = Number(a.score) || 0;
    if (score >= 100) {
      stats.perfectSets += 1;
      dayPerfect[ymd] = (dayPerfect[ymd] || 0) + 1;
    }
    if (score >= 90) stats.sharpSets += 1;
    let run = 0;
    (Array.isArray(a.answers) ? a.answers : []).forEach(function (ans) {
      if (!ans || (ans.attempt && ans.attempt !== 'first')) return;
      if (ans.correct) {
        stats.correctAnswers += 1;
        run += 1;
        if (run % 10 === 0) stats.combo10 += 1;
      } else {
        run = 0;
      }
    });
    const h = seoulHour(a.created_at);
    if (h == null) return;
    if (h >= 4 && h < 9) stats.earlySets += 1;
    else if (h >= 22 || h < 4) stats.nightSets += 1;
    if (h === 0) stats.flags.midnight = true;
    if (h >= 5 && h < 7) stats.flags.dawn = true;
  });
  readingAttempts.forEach(function (a) {
    const delta = Number(a.xp_delta) || 0;
    const ymd = String(a.quest_date || '').slice(0, 10);
    if (delta > 0) {
      stats.totalXp += delta;
      dayXp[ymd] = (dayXp[ymd] || 0) + delta;
    }
    const score = Number(a.score) || 0;
    if (score >= 100) {
      stats.perfectSets += 1;
      dayPerfect[ymd] = (dayPerfect[ymd] || 0) + 1;
      if (a.mode === 'DEEP') stats.flags.deep_diver = true;
    }
    if (score >= 90) stats.sharpSets += 1;
    stats.correctAnswers += Number(a.correct_count) || 0;
    const h = seoulHour(a.created_at);
    if (h == null) return;
    if (h >= 4 && h < 9) stats.earlySets += 1;
    else if (h >= 22 || h < 4) stats.nightSets += 1;
    if (h === 0) stats.flags.midnight = true;
    if (h >= 5 && h < 7) stats.flags.dawn = true;
  });
  Object.keys(dayXp).forEach(function (d) { stats.bestDayXp = Math.max(stats.bestDayXp, dayXp[d]); });
  stats.bestDayXp = Math.floor(stats.bestDayXp);
  if (Object.keys(dayPerfect).some(function (d) { return dayPerfect[d] >= 3; })) stats.flags.perfect_day = true;
  stats.totalXp = Math.floor(stats.totalXp);
  return stats;
}

function levelFor(tier, value) {
  const v = Number(value) || 0;
  let level = 0;
  tier.goals.forEach(function (g) { if (v >= g) level += 1; });
  return level;
}

function tierEvent(tier, level) {
  return {
    id: tier.id,
    icon: tier.icon,
    name: tier.name,
    level: level,
    maxLevel: BADGE_LEVELS,
    desc: tier.desc(tier.goals[level - 1], level)
  };
}

function monthEvent(key) {
  const parts = String(key).split('-');
  const m = Math.max(1, Math.min(12, Number(parts[1]) || 1));
  return {
    id: 'month_' + key,
    icon: MONTH_ICONS[m - 1],
    name: MONTH_NAMES[m - 1] + ' Challenge',
    desc: 'Clear ' + MONTHLY_GOAL + ' sets in ' + MONTH_NAMES[m - 1] + ' ' + parts[0],
    how: 'Finish ' + MONTHLY_GOAL + ' sets during ' + MONTH_NAMES[m - 1] + ' ' + parts[0] + '. A new challenge starts every month.',
    monthly: true
  };
}

function ownedLevel(owned, id) {
  const v = owned[id];
  return v && typeof v === 'object' ? Number(v.l) || 0 : 0;
}

async function isInHallOfFame(studentId) {
  const { getVocabHallOfFame } = require('./vocabPromotionService');
  const hof = await getVocabHallOfFame(studentId);
  return (hof.top || []).some(function (t) { return t.isMe; });
}

/**
 * Recompute every badge from real data and store level-ups.
 * Stored JSON: { _v, <tierId>: { l, at }, <singleId>: iso, month_YYYY-MM: iso }.
 * A pass after a store version bump is a silent backfill (no teacher message, no celebration).
 */
async function computeBadges(studentId, ctx) {
  ctx = ctx || {};
  const state = await readState(studentId);
  if (!state || !state.placement_at) return { newBadges: [], owned: {}, stats: null };
  const prev = parseBadges(state.badges);
  const migrating = Number(prev._v) !== BADGE_STORE_VERSION;
  const now = new Date().toISOString();
  const keepsLevels = Number(prev._v) >= 2;
  const owned = migrating && !keepsLevels ? { _v: BADGE_STORE_VERSION } : Object.assign({}, prev, { _v: BADGE_STORE_VERSION });
  if (migrating && !keepsLevels) {
    SINGLE_BADGES.forEach(function (b) {
      if (prev[b.id]) owned[b.id] = typeof prev[b.id] === 'string' ? prev[b.id] : now;
    });
  }
  const stats = await collectBadgeStats(studentId, state);
  const earned = [];
  TIERED_BADGES.forEach(function (t) {
    const level = levelFor(t, stats[t.stat]);
    if (level > ownedLevel(owned, t.id)) {
      owned[t.id] = { l: level, at: now };
      earned.push(tierEvent(t, level));
    }
  });
  function grantSingle(id, ok) {
    if (ok && !owned[id]) {
      owned[id] = now;
      earned.push(Object.assign({}, SINGLE_BY_ID[id]));
    }
  }
  grantSingle('promoted', ctx.promotionPassed);
  grantSingle('dungeon', !!state.dungeon_cleared_at);
  ['perfect_day', 'month_60', 'midnight', 'dawn', 'new_year', 'halloween', 'christmas', 'deep_diver'].forEach(function (id) {
    grantSingle(id, !!stats.flags[id]);
  });
  const levels = TIERED_BADGES.map(function (t) { return ownedLevel(owned, t.id); });
  const coreLevels = TIERED_BADGES.filter(function (t) { return !t.requiresReading; })
    .map(function (t) { return ownedLevel(owned, t.id); });
  grantSingle('all_rounder', coreLevels.every(function (l) { return l >= 1; }));
  grantSingle('level_max', levels.some(function (l) { return l >= BADGE_LEVELS; }));
  if (!owned.hall_of_fame) {
    grantSingle('hall_of_fame', await isInHallOfFame(studentId).catch(function () { return false; }));
  }
  Object.keys(stats.monthSets).sort().forEach(function (key) {
    const id = 'month_' + key;
    if (stats.monthSets[key] >= MONTHLY_GOAL && !owned[id]) {
      owned[id] = now;
      earned.push(monthEvent(key));
    }
  });
  if (!earned.length && !migrating) return { newBadges: [], owned: owned, stats: stats };
  await patchState(studentId, { badges: JSON.stringify(owned) });
  if (migrating) return { newBadges: [], owned: owned, stats: stats };
  try {
    const { notifyVocabBadges } = require('./vocabMessengerNotify');
    await notifyVocabBadges({ studentId: studentId, classId: state.class_id, badges: earned });
  } catch (e) {
    console.error('notifyVocabBadges', e.message || e);
  }
  return { newBadges: earned, owned: owned, stats: stats };
}

/** ctx (optional): promotionPassed. Everything else is derived from stored data. */
async function awardBadges(studentId, ctx) {
  const res = await computeBadges(studentId, ctx);
  return { newBadges: res.newBadges };
}

async function getBadgeCollection(studentId) {
  const res = await computeBadges(studentId, {}).catch(function (e) {
    console.warn('computeBadges', e.message || e);
    return { newBadges: [], owned: {}, stats: null };
  });
  const owned = res.owned || {};
  const stats = res.stats || { monthSets: {} };
  const readingOn = !!stats.readingOn;
  const tiers = TIERED_BADGES.filter(function (t) { return readingOn || !t.requiresReading; }).map(function (t) {
    const level = ownedLevel(owned, t.id);
    const maxed = level >= BADGE_LEVELS;
    const goal = maxed ? t.goals[BADGE_LEVELS - 1] : t.goals[level];
    const value = Number(stats[t.stat]) || 0;
    return {
      id: t.id,
      icon: t.icon,
      name: t.name,
      level: level,
      maxLevel: BADGE_LEVELS,
      value: Math.floor(value),
      goal: goal,
      prevGoal: level > 0 ? t.goals[level - 1] : 0,
      hideNumbers: t.id === 'climber',
      desc: t.desc(goal, maxed ? BADGE_LEVELS : level + 1),
      how: BADGE_HOW[t.id] || '',
      earnedAt: owned[t.id] && owned[t.id].at ? owned[t.id].at : null
    };
  });
  const singles = SINGLE_BADGES.filter(function (b) { return readingOn || !b.requiresReading; }).map(function (b) {
    return Object.assign({}, b, { how: BADGE_HOW[b.id] || '', earned: !!owned[b.id], earnedAt: owned[b.id] || null });
  });
  const today = todayStr();
  const monthKey = today.slice(0, 7);
  const nextMonth = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1));
  const monthlyEarned = Object.keys(owned)
    .filter(function (k) { return k.indexOf('month_') === 0; })
    .map(function (k) { return k.slice(6); })
    .sort()
    .reverse();
  const levelsEarned = tiers.reduce(function (sum, t) { return sum + t.level; }, 0);
  return {
    earnedCount: levelsEarned + singles.filter(function (b) { return b.earned; }).length + monthlyEarned.length,
    total: totalGoals(readingOn),
    newBadges: res.newBadges,
    tiers: tiers,
    singles: singles,
    monthly: {
      current: Object.assign(monthEvent(monthKey), {
        key: monthKey,
        value: stats.monthSets[monthKey] || 0,
        goal: MONTHLY_GOAL,
        earned: !!owned['month_' + monthKey],
        daysLeft: Math.max(0, daysBetween(today, utcToYmd(nextMonth)) - 1)
      }),
      past: monthlyEarned
        .filter(function (k) { return k !== monthKey; })
        .map(function (k) { return Object.assign(monthEvent(k), { key: k }); })
    }
  };
}

module.exports = {
  TIERED_BADGES,
  SINGLE_BADGES,
  STREAK_FREEZE_MAX,
  streakView,
  bumpStreakForDay,
  addWeeklyXp,
  getWeeklyLeague,
  getTeacherWeeklyPodium,
  finalWeeklyRanking,
  formatPodiumMessage,
  settleWeeklyLeague,
  startWeeklyLeagueScheduler,
  awardBadges,
  getBadgeCollection,
  mondayOfWeek
};
