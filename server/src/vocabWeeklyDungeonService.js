/**
 * Weekly learned-word counter + Sunday Bonus Dollar Dungeon.
 * Calendar: Asia/Seoul (same as daily quest dates). Resets Monday 00:00.
 */
const { TIMEZONE } = require('./config');
const { formatDateInTz } = require('./dateUtils');
const { getVocabTenantId, scopeVocabTenant } = require('./vocabTenant');
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');

const DUNGEON_XP_UNLOCK = 150;
const DUNGEON_WORD_POOL = 50;
const DUNGEON_STAGE_SIZE = 10;
const DUNGEON_STAGE_COUNT = 5;
const DUNGEON_PASS_CORRECT = 7;
const DUNGEON_DOLLAR_MULTIPLIER = 2;
const DUNGEON_CLEAR_TICKETS = 2;

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('Weekly dungeon requires Supabase.');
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

function mondayOfWeek(ymd) {
  const dt = ymdToUtc(ymd || todayStr());
  const dow = dt.getUTCDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return utcToYmd(dt);
}

function isSunday(ymd) {
  return ymdToUtc(ymd || todayStr()).getUTCDay() === 0;
}

function parseIdList(raw) {
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}

function weeklyXpNow(state) {
  if (!state) return 0;
  const week = mondayOfWeek(todayStr());
  if (String(state.weekly_xp_week_key || '') !== week) return 0;
  return Math.round((Number(state.weekly_xp) || 0) * 10) / 10;
}

function isXpUnlocked(state) {
  return weeklyXpNow(state) >= DUNGEON_XP_UNLOCK;
}

function logDungeonStatus(studentId, count, unlocked, weeklyXp) {
  console.log(
    '[Weekly Dungeon] User: ' + studentId +
    ' | Weekly Words: ' + count +
    ' | Weekly XP: ' + (weeklyXp != null ? weeklyXp : '?') + '/' + DUNGEON_XP_UNLOCK +
    ' | Status: ' + (unlocked ? 'UNLOCKED' : 'LOCKED')
  );
}

async function readState(studentId) {
  const db = requireDb();
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_student_state').select('*').eq('student_id', String(studentId))
  ).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

async function writeStatePatch(studentId, patch) {
  const db = requireDb();
  const row = Object.assign({
    tenant_id: getVocabTenantId(),
    student_id: String(studentId),
    updated_at: new Date().toISOString()
  }, patch || {});
  const { error } = await db.from('vocab_student_state').upsert(row, {
    onConflict: 'tenant_id,student_id'
  });
  if (error) throw new Error(error.message);
  return row;
}

/**
 * Reset weekly counters when the Seoul week rolls (Monday).
 */
async function ensureWeeklyState(studentId, state) {
  state = state || (await readState(studentId));
  if (!state) return null;
  const weekKey = mondayOfWeek(todayStr());
  if (String(state.dungeon_week_key || '') === weekKey) {
    return {
      state: state,
      weekKey: weekKey,
      weeklyCount: Math.max(0, Math.round(Number(state.weekly_learned_words_count) || 0)),
      weeklyIds: parseIdList(state.weekly_learned_word_ids),
      unlocked: isXpUnlocked(state),
      stageProgress: Math.max(0, Math.min(DUNGEON_STAGE_COUNT, Math.round(Number(state.dungeon_stage_progress) || 0))),
      dungeonWordIds: parseIdList(state.dungeon_word_ids),
      clearedAt: state.dungeon_cleared_at || null
    };
  }
  const patch = {
    dungeon_week_key: weekKey,
    weekly_learned_words_count: 0,
    weekly_learned_word_ids: '[]',
    dungeon_unlocked: false,
    dungeon_stage_progress: 0,
    dungeon_word_ids: '[]',
    dungeon_cleared_at: null
  };
  await writeStatePatch(studentId, patch);
  const next = Object.assign({}, state, patch);
  logDungeonStatus(studentId, 0, false, 0);
  return {
    state: next,
    weekKey: weekKey,
    weeklyCount: 0,
    weeklyIds: [],
    unlocked: false,
    stageProgress: 0,
    dungeonWordIds: [],
    clearedAt: null
  };
}

async function bumpWeeklyLearnedWords(studentId, wordIds) {
  const incoming = Array.from(new Set((wordIds || []).map(String).filter(Boolean)));
  if (!incoming.length) {
    const weekly = await ensureWeeklyState(studentId);
    return weeklySummary(studentId, weekly);
  }
  let state = await readState(studentId);
  const weekly = await ensureWeeklyState(studentId, state);
  if (!weekly) return null;
  state = weekly.state;
  const ids = weekly.weeklyIds.slice();
  const seen = new Set(ids);
  incoming.forEach(function (id) {
    if (seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  });
  const count = ids.length;
  const unlocked = isXpUnlocked(state);
  let dungeonWordIds = weekly.dungeonWordIds.slice();
  if (dungeonWordIds.length < DUNGEON_WORD_POOL) {
    dungeonWordIds = ids.slice(0, DUNGEON_WORD_POOL);
  }
  await writeStatePatch(studentId, {
    dungeon_week_key: weekly.weekKey,
    weekly_learned_words_count: count,
    weekly_learned_word_ids: JSON.stringify(ids),
    dungeon_unlocked: unlocked,
    dungeon_word_ids: JSON.stringify(dungeonWordIds),
    dungeon_stage_progress: weekly.stageProgress,
    dungeon_cleared_at: weekly.clearedAt
  });
  logDungeonStatus(studentId, count, unlocked, weeklyXpNow(state));
  return Object.assign({
    weeklyLearnedWordsCount: count,
    weeklyUnlockAt: DUNGEON_WORD_POOL,
    dungeonUnlocked: unlocked,
    dungeonStatus: unlocked ? 'UNLOCKED' : 'LOCKED',
    dungeonStageProgress: weekly.stageProgress,
    dungeonWordIds: dungeonWordIds,
    weekKey: weekly.weekKey,
    isSunday: isSunday(todayStr())
  }, xpFields(state));
}

function xpFields(state) {
  return { weeklyXp: weeklyXpNow(state), weeklyXpUnlockAt: DUNGEON_XP_UNLOCK };
}

function weeklySummary(_studentId, weekly) {
  if (!weekly) {
    return {
      weeklyLearnedWordsCount: 0,
      weeklyXp: 0,
      weeklyXpUnlockAt: DUNGEON_XP_UNLOCK,
      weeklyUnlockAt: DUNGEON_WORD_POOL,
      dungeonUnlocked: false,
      dungeonStatus: 'LOCKED',
      dungeonStageProgress: 0,
      dungeonWordCount: 0,
      dungeonCleared: false,
      weekKey: mondayOfWeek(todayStr()),
      isSunday: isSunday(todayStr())
    };
  }
  return Object.assign({
    weeklyLearnedWordsCount: weekly.weeklyCount,
    weeklyUnlockAt: DUNGEON_WORD_POOL,
    dungeonUnlocked: weekly.unlocked,
    dungeonStatus: weekly.unlocked ? 'UNLOCKED' : 'LOCKED',
    dungeonStageProgress: weekly.stageProgress,
    dungeonWordCount: weekly.dungeonWordIds.length || Math.min(DUNGEON_WORD_POOL, weekly.weeklyIds.length),
    dungeonCleared: weekly.stageProgress >= DUNGEON_STAGE_COUNT || !!weekly.clearedAt,
    weekKey: weekly.weekKey,
    isSunday: isSunday(todayStr())
  }, xpFields(weekly.state));
}

async function getWeeklyDungeonSummary(studentId) {
  const weekly = await ensureWeeklyState(studentId);
  return weeklySummary(studentId, weekly);
}

/**
 * Words studied on stealth SR days: 1 / 7 / 30 days ago (Seoul calendar).
 */
async function pickStealthReviewIds(studentId, count, excludeIds) {
  const db = requireDb();
  const need = Math.max(0, Math.round(Number(count) || 0));
  if (!need) return [];
  const exclude = new Set((excludeIds || []).map(String));
  const today = todayStr();
  const dates = [1, 7, 30].map(function (d) { return addDaysYmd(today, -d); });
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_daily_progress')
      .select('quest_date, studied_word_ids')
      .eq('student_id', String(studentId))
      .in('quest_date', dates)
  );
  if (error) throw new Error(error.message);
  const pool = [];
  const seen = new Set();
  (data || []).forEach(function (row) {
    parseIdList(row.studied_word_ids).forEach(function (id) {
      if (!id || exclude.has(id) || seen.has(id)) return;
      seen.add(id);
      pool.push(id);
    });
  });
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = pool[i];
    pool[i] = pool[j];
    pool[j] = t;
  }
  return pool.slice(0, need);
}

async function getDungeonStatus(studentId) {
  const weekly = await ensureWeeklyState(studentId);
  const summary = weeklySummary(studentId, weekly);
  const luckyDrawOn = await require('./vocabGuestLuckyDraw').isLuckyDrawOn();
  return Object.assign({}, summary, {
    locked: !summary.dungeonUnlocked,
    canPlay: !!summary.isSunday && !!summary.dungeonUnlocked && !summary.dungeonCleared,
    lockReason: !summary.dungeonUnlocked
      ? 'NEED_WEEKLY_XP'
      : (!summary.isSunday ? 'NOT_SUNDAY' : (summary.dungeonCleared ? 'CLEARED' : null)),
    nextStage: Math.min(DUNGEON_STAGE_COUNT, (summary.dungeonStageProgress || 0) + 1),
    stageSize: DUNGEON_STAGE_SIZE,
    stageCount: DUNGEON_STAGE_COUNT,
    passCorrect: DUNGEON_PASS_CORRECT,
    dollarMultiplier: DUNGEON_DOLLAR_MULTIPLIER,
    clearTickets: luckyDrawOn ? DUNGEON_CLEAR_TICKETS : 0
  });
}

async function extraStudiedIds(studentId, have, need) {
  if (need <= 0) return [];
  const db = requireDb();
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_student_progress')
      .select('word_id')
      .eq('student_id', String(studentId))
      .order('updated_at', { ascending: false })
      .limit(Math.max(need + have.length, 40))
  );
  if (error) throw new Error(error.message);
  const seen = new Set((have || []).map(String));
  const out = [];
  (data || []).forEach(function (row) {
    const id = String(row.word_id || '');
    if (!id || seen.has(id) || out.length >= need) return;
    seen.add(id);
    out.push(id);
  });
  return out;
}

async function startDungeonStage(studentId) {
  const { getWordsByIds } = require('./vocabLearningService');
  const weekly = await ensureWeeklyState(studentId);
  if (!weekly) throw new Error('Not placed');
  if (!weekly.unlocked) {
    const err = new Error('Earn 150 weekly XP to unlock the Sunday Dollar Dungeon.');
    err.code = 'DUNGEON_LOCKED';
    throw err;
  }
  if (!isSunday(todayStr())) {
    const err = new Error('The Dollar Dungeon opens on Sundays only.');
    err.code = 'DUNGEON_NOT_SUNDAY';
    throw err;
  }
  if (weekly.stageProgress >= DUNGEON_STAGE_COUNT) {
    const err = new Error("You already cleared this week's dungeon.");
    err.code = 'DUNGEON_CLEARED';
    throw err;
  }
  let wordIds = weekly.dungeonWordIds.slice();
  if (wordIds.length < DUNGEON_WORD_POOL) {
    wordIds = weekly.weeklyIds.slice(0, DUNGEON_WORD_POOL);
    await writeStatePatch(studentId, {
      dungeon_week_key: weekly.weekKey,
      dungeon_word_ids: JSON.stringify(wordIds),
      dungeon_unlocked: true,
      weekly_learned_words_count: weekly.weeklyCount,
      weekly_learned_word_ids: JSON.stringify(weekly.weeklyIds)
    });
  }
  const stageIndex = weekly.stageProgress;
  const start = stageIndex * DUNGEON_STAGE_SIZE;
  let stageIds = wordIds.slice(start, start + DUNGEON_STAGE_SIZE);
  if (stageIds.length < DUNGEON_STAGE_SIZE) {
    const extra = await extraStudiedIds(studentId, wordIds, DUNGEON_STAGE_SIZE - stageIds.length);
    stageIds = stageIds.concat(extra);
  }
  if (!stageIds.length) {
    const err = new Error('Learn a few words this week so the dungeon has questions.');
    err.code = 'DUNGEON_NO_WORDS';
    throw err;
  }
  const passCorrect = Math.min(DUNGEON_PASS_CORRECT, stageIds.length);
  const words = await getWordsByIds(stageIds);
  words.sort(function (a, b) {
    return stageIds.indexOf(a.word_id) - stageIds.indexOf(b.word_id);
  });
  return {
    ok: true,
    stage: stageIndex + 1,
    stageIndex: stageIndex,
    stageCount: DUNGEON_STAGE_COUNT,
    passCorrect: passCorrect,
    words: words
  };
}

async function submitDungeonStage(studentId, classId, payload) {
  payload = payload || {};
  const weekly = await ensureWeeklyState(studentId);
  if (!weekly) throw new Error('Not placed');
  if (!weekly.unlocked) {
    const err = new Error('Dungeon is locked.');
    err.code = 'DUNGEON_LOCKED';
    throw err;
  }
  if (!isSunday(todayStr())) {
    const err = new Error('The Dollar Dungeon opens on Sundays only.');
    err.code = 'DUNGEON_NOT_SUNDAY';
    throw err;
  }
  const expectedStage = weekly.stageProgress + 1;
  const stage = Math.round(Number(payload.stage) || expectedStage);
  if (stage !== expectedStage) {
    const err = new Error('This stage was already cleared or is out of order.');
    err.code = 'DUNGEON_STAGE_MISMATCH';
    throw err;
  }
  const answers = Array.isArray(payload.answers) ? payload.answers : [];
  const total = Math.max(1, answers.length || DUNGEON_STAGE_SIZE);
  const correct = answers.filter(function (a) { return a && a.correct; }).length;
  const passLine = Math.min(DUNGEON_PASS_CORRECT, total);
  const passed = correct >= passLine;
  if (!passed) {
    return {
      ok: true,
      passed: false,
      stage: stage,
      correctCount: correct,
      totalCount: total,
      passCorrect: passLine,
      message: 'Stage failed — get at least ' + passLine + ' correct to clear.',
      dungeonStageProgress: weekly.stageProgress,
      dollarBonus: null,
      tickets: []
    };
  }

  const { getStudentState, grantTierDollarBonus, grantDailyReward } = require('./vocabLearningService');
  const state = await getStudentState(studentId);
  const tierName = (state && state.tier_name) || 'Gold';
  let dollarBonus = null;
  try {
    dollarBonus = await grantTierDollarBonus(classId, studentId, tierName, {
      multiplier: DUNGEON_DOLLAR_MULTIPLIER,
      notePrefix: 'Vocab Sunday dungeon stage ' + stage
    });
  } catch (e) {
    console.error('dungeon dollar bonus', e.message || e);
  }

  const nextProgress = weekly.stageProgress + 1;
  const allClear = nextProgress >= DUNGEON_STAGE_COUNT;
  const tickets = [];
  if (allClear) {
    for (let i = 0; i < DUNGEON_CLEAR_TICKETS; i++) {
      try {
        const ticket = await grantDailyReward(classId, studentId, 'dungeon');
        if (ticket) tickets.push(ticket);
      } catch (e) {
        console.error('dungeon ticket grant', e.message || e);
      }
    }
  }

  await writeStatePatch(studentId, {
    dungeon_week_key: weekly.weekKey,
    dungeon_unlocked: true,
    dungeon_stage_progress: nextProgress,
    dungeon_word_ids: JSON.stringify(weekly.dungeonWordIds.length ? weekly.dungeonWordIds : weekly.weeklyIds.slice(0, DUNGEON_WORD_POOL)),
    weekly_learned_words_count: weekly.weeklyCount,
    weekly_learned_word_ids: JSON.stringify(weekly.weeklyIds),
    dungeon_cleared_at: allClear ? new Date().toISOString() : weekly.clearedAt
  });

  return {
    ok: true,
    passed: true,
    stage: stage,
    correctCount: correct,
    totalCount: total,
    passCorrect: passLine,
    dungeonStageProgress: nextProgress,
    allClear: allClear,
    dollarBonus: dollarBonus,
    tickets: tickets,
    message: allClear
      ? (tickets.length
        ? 'ALL CLEAR! Bonus Lucky Draw tickets ×' + tickets.length + ' awarded.'
        : 'ALL CLEAR! Dungeon conquered this week.')
      : ('Stage ' + stage + ' clear! 2× dollars saved.')
  };
}

module.exports = {
  DUNGEON_XP_UNLOCK,
  DUNGEON_WORD_POOL,
  DUNGEON_STAGE_SIZE,
  DUNGEON_STAGE_COUNT,
  DUNGEON_PASS_CORRECT,
  todayStr,
  mondayOfWeek,
  isSunday,
  addDaysYmd,
  ensureWeeklyState,
  bumpWeeklyLearnedWords,
  getWeeklyDungeonSummary,
  pickStealthReviewIds,
  getDungeonStatus,
  startDungeonStage,
  submitDungeonStage,
  logDungeonStatus
};
