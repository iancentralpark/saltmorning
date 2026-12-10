/**
 * WordDex “anytime” crossword practice.
 * Same puzzle engine as Word Trail; dollars only for clears 1–3 per KST day.
 * Session lives in game_explore_state.meta so it never collides with a trail run.
 */
const game = require('./gameService');
const quests = require('./gameQuestService');
const { TYPES } = require('./explore/activities');

const DOLLAR_CLEARS = 3;
const XP_BY_STARS = { 1: 8, 2: 12, 3: 15 };

const db = game.db;
const tenant = game.tenant;
const err = game.err;

async function loadState(sid) {
  const { data, error } = await db().from('game_explore_state').select('*')
    .eq('tenant_id', tenant()).eq('student_id', sid).maybeSingle();
  if (error) throw new Error(error.message);
  const today = game.todayStr();
  if (!data) return { day: today, steps_used: 0, pages: 0, shards: 0, meta: {} };
  // Keep steps_used when day rolls — explore service owns that reset; we only reset crossword counters.
  return Object.assign({}, data, { meta: data.meta || {} });
}

async function saveState(sid, st) {
  const { error } = await db().from('game_explore_state').upsert({
    tenant_id: tenant(), student_id: sid,
    day: st.day || game.todayStr(),
    steps_used: st.steps_used || 0,
    pages: st.pages || 0,
    shards: st.shards || 0,
    meta: st.meta || {},
    updated_at: new Date().toISOString()
  }, { onConflict: 'tenant_id,student_id' });
  if (error) throw new Error(error.message);
}

function dayInfo(meta) {
  const today = game.todayStr();
  const day = String(meta.crossword_day || '');
  const clears = day === today ? (Number(meta.crossword_clears) || 0) : 0;
  const dollarLeft = Math.max(0, DOLLAR_CLEARS - clears);
  return { today: today, clears: clears, dollarLeft: dollarLeft, dollarCap: DOLLAR_CLEARS };
}

function lettersOf(meta) {
  return Math.max(0, Number(meta && meta.crossword_letters) || 0);
}

async function addLetters(studentId, qty) {
  const sid = String(studentId);
  const n = Math.max(0, Math.round(Number(qty) || 0));
  if (!n) return lettersOf((await loadState(sid)).meta);
  const st = await loadState(sid);
  st.meta = st.meta || {};
  st.meta.crossword_letters = lettersOf(st.meta) + n;
  await saveState(sid, st);
  return st.meta.crossword_letters;
}

async function consumeLetter(studentId) {
  const sid = String(studentId);
  const st = await loadState(sid);
  st.meta = st.meta || {};
  const have = lettersOf(st.meta);
  if (have < 1) throw err('No letter hints left — buy Crossword Letters ×5 in the Shop ($1)!', 'NO_LETTERS', 402);
  st.meta.crossword_letters = have - 1;
  await saveState(sid, st);
  return st.meta.crossword_letters;
}

function sessionLettersLeft(state, shopLetters) {
  const free = Math.max(0, Number(state && state.sessionLettersLeft) || 0);
  const shop = Math.max(0, Number(shopLetters) || 0);
  return free + shop;
}

function publicSession(state, day, letters) {
  const act = TYPES.crossword;
  const shop = letters != null ? letters : 0;
  return {
    sessionId: state.sessionId,
    type: 'crossword',
    label: 'Crossword',
    view: act.view(state),
    practice: true,
    difficulty: state.difficulty || 'easy',
    dollarLeft: day.dollarLeft,
    clearsToday: day.clears,
    lettersLeft: sessionLettersLeft(state, shop)
  };
}

async function studentCtx(sid, classId) {
  const learning = require('./vocabLearningService');
  const state = await learning.getStudentState(sid).catch(function () { return null; });
  const grade = Math.max(1, Math.min(12, Number(state && state.grade_level) || 3));
  return { sid: sid, classId: classId, grade: grade, young: grade <= 3, readingEnabled: false };
}

async function status(studentId) {
  const st = await loadState(String(studentId));
  const day = dayInfo(st.meta || {});
  const session = st.meta && st.meta.crosswordSession;
  return {
    dollarLeft: day.dollarLeft,
    clearsToday: day.clears,
    dollarCap: day.dollarCap,
    lettersLeft: lettersOf(st.meta),
    active: !!(session && !session.done)
  };
}

async function start(studentId, classId, opts) {
  const sid = String(studentId);
  const st = await loadState(sid);
  const day = dayInfo(st.meta || {});
  const ctx = await studentCtx(sid, classId);
  // Default Easy until UI exposes a picker; clients may pass { difficulty: 'normal'|'hard' }.
  ctx.crosswordDifficulty = String((opts && opts.difficulty) || 'easy').toLowerCase();
  const state = await TYPES.crossword.build(ctx);
  state.sessionId = 'cx_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  state.practice = true;
  // Easy mode: free letter unlocks for this session only (not shop inventory).
  state.sessionLettersLeft = Math.max(0, Number(state.freeLetters) || 0);
  st.meta = st.meta || {};
  st.meta.crosswordSession = state;
  st.meta.crossword_day = day.today;
  st.meta.crossword_clears = day.clears;
  await saveState(sid, st);
  return publicSession(state, day, lettersOf(st.meta));
}

async function answer(studentId, classId, body) {
  const sid = String(studentId);
  const st = await loadState(sid);
  const state = st.meta && st.meta.crosswordSession;
  if (!state || state.done) throw err('No crossword in progress.', 'NO_RUN', 404);
  const act = TYPES.crossword;
  const action = String((body && body.action) || 'guess');
  let usedSessionLetter = false;
  if (action === 'letter') {
    const free = Math.max(0, Number(state.sessionLettersLeft) || 0);
    const have = lettersOf(st.meta);
    if (free < 1 && have < 1) {
      throw err('No letter hints left — buy Crossword Letters ×5 in the Shop ($1)!', 'NO_LETTERS', 402);
    }
    if (free > 0) {
      state.sessionLettersLeft = free - 1;
      usedSessionLetter = true;
    } else {
      st.meta.crossword_letters = have - 1;
    }
  }
  const step = act.answer(state, body || {});
  if (action === 'letter' && !step.ok && !step.letter) {
    // refund if nothing opened
    if (usedSessionLetter) state.sessionLettersLeft = Math.max(0, Number(state.sessionLettersLeft) || 0) + 1;
    else st.meta.crossword_letters = lettersOf(st.meta) + 1;
  }
  st.meta.crosswordSession = state;
  let reward = null;
  if (step.finished && state.done) {
    // Reveal = peek at answers. No XP, dollars, or daily clear credit.
    if (state.revealed || step.revealed) {
      reward = {
        stars: 0, xp: 0, dollars: 0,
        clearsToday: dayInfo(st.meta).clears,
        dollarLeft: dayInfo(st.meta).dollarLeft,
        revealed: true,
        story: 'Answers revealed — no reward this time. Try solving next round!'
      };
    } else {
      reward = await grantPracticeReward(sid, classId, st, state);
    }
    st.meta.crosswordSession = null;
  }
  await saveState(sid, st);
  const day = dayInfo(st.meta);
  const shopLetters = lettersOf(st.meta);
  const letters = state.done ? shopLetters : sessionLettersLeft(state, shopLetters);
  step.lettersLeft = letters;
  const out = {
    step: step,
    run: state.done ? null : publicSession(state, day, shopLetters),
    dollarLeft: day.dollarLeft,
    clearsToday: day.clears,
    lettersLeft: letters
  };
  if (reward) out.result = reward;
  return out;
}

async function grantPracticeReward(sid, classId, st, state) {
  const today = game.todayStr();
  let clears = 0;
  if (String(st.meta.crossword_day) === today) clears = Number(st.meta.crossword_clears) || 0;
  clears += 1;
  st.meta.crossword_day = today;
  st.meta.crossword_clears = clears;

  const stars = Math.max(1, Math.min(3, Number(state.stars) || 1));
  const xp = XP_BY_STARS[stars] || 8;
  await quests.addXp(sid, xp).catch(function (e) { console.error('crossword xp', e.message || e); });

  (state.correctIds || state.wordIds || []).forEach(function (wid) {
    try { require('./gameWordDex').record(sid, wid, true); } catch (e) { /* ignore */ }
  });

  let dollars = 0;
  const gotDollar = clears <= DOLLAR_CLEARS;
  if (gotDollar && classId) {
    try {
      await require('./dollarService').applyDollarAdjustment(classId, sid, 1, 'WordDex crossword');
      dollars = 1;
    } catch (e) {
      console.error('crossword dollar', e.message || e);
      dollars = 0;
    }
  }

  require('./gameActivity').record('crossword', [{
    studentId: sid, points: stars, correct: (state.correctIds || []).length,
    total: (state.wordIds || []).length || 1, won: true, xp: xp,
    meta: { stars: stars, clears: clears, dollars: dollars, practice: true }
  }]).catch(function () {});

  return {
    stars: stars,
    xp: xp,
    dollars: dollars,
    clearsToday: clears,
    dollarLeft: Math.max(0, DOLLAR_CLEARS - clears),
    dollarTomorrow: !gotDollar,
    story: gotDollar
      ? ('Crossword clear! +$' + dollars + ' · +' + xp + ' XP')
      : ('Nice work! +' + xp + ' XP — dollar bonus is full for today. Come back tomorrow!')
  };
}

async function abandon(studentId) {
  const sid = String(studentId);
  const st = await loadState(sid);
  if (st.meta) st.meta.crosswordSession = null;
  await saveState(sid, st);
  return { ok: true };
}

module.exports = {
  status, start, answer, abandon, DOLLAR_CLEARS,
  addLetters, consumeLetter, lettersOf, loadState, saveState
};
