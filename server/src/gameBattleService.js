/**
 * Magic Academy quiz duel. Every turn starts with an English question. A hard question charges more energy
 * than an easy one. The basic spell is free. 3 energy casts a power spell, 6 casts the ultimate.
 * A wrong answer only makes a tiny spark. The opponent is a "ghost" of a classmate (or a bot).
 */
const game = require('./gameService');
const heroLv = require('./gameHeroLevel');
const pets = require('./gamePetService');
const { scopeVocabTenant } = require('./vocabTenant');
const { buildClozePrompt } = require('./vocabClozeUtils');

const HP = 100;
const MAX_ROUNDS = 8;
const BASE_DMG = 13;
const MISS_DMG = 5;
const SKILL_MULT = { basic: 1, power: 1.6, ult: 2.6 };
const SKILL_COST = { basic: 0, power: 3, ult: 6 };
const MANA_MAX = 9;
const PRACTICE_ACC = 0.45;
const PRACTICE_POWER = 0.85;
const FAST_MS = 5000;
const FAST_BONUS = 1.2;
const CRIT_CHANCE = 0.1;
const CRIT_CHANCE_PASSIVE = 0.25;
const CRIT_MULT = 1.5;
const TIME_LIMIT_YOUNG = 20;
const TIME_LIMIT = 15;
const YOUNG_MAX_GRADE = 3;
const ANSWER_GRACE_MS = 3000;
const BATTLE_EXPIRE_MS = 2 * 3600 * 1000;
const XP_WIN = 6;
const XP_LOSS = 3;
const XP_FIRST_WIN = 6;
// Ranked duels feed the weekly league, capped so studying stays the main way up.
const LEAGUE_XP_WIN = 3;
const LEAGUE_XP_LOSS = 1;
const LEAGUE_XP_DAILY_CAP = 10;
const POOL_SIZE = 30;
const STUDIED_WORDS = 12;
const LOWER_SHARE = 8;
// Duels are fluency practice: words sit under the Booster level and drift with recent accuracy (target ~80%).
const EASE_DEFAULT = 1;
const EASE_MAX = 2;
const EASE_SAMPLE = 40;
const EASE_MIN_ANSWERS = 12;
const EASE_DOWN_BELOW = 0.65;
const EASE_UP_ABOVE = 0.9;
const GHOST_ACC_DEFAULT = 0.65;
const GHOST_ACC_MIN = 0.4;
const GHOST_ACC_MAX = 0.9;
const GHOST_FAST_CHANCE = 0.35;
const BOT_ACC = 0.6;

const db = game.db;
const tenant = game.tenant;
const err = game.err;

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

// ------------------------------------------------------------ Questions

function defOf(w) {
  const basic = (w.levels && w.levels.basic) || {};
  return String(w.simple_definition || basic.intuitive_definition || '').trim();
}

function compactWord(w, studied) {
  return {
    id: String(w.word_id),
    w: String(w.word || '').trim(),
    def: defOf(w),
    ko: String(w.korean_meaning || '').trim(),
    cloze: buildClozePrompt(w),
    s: !!studied
  };
}

/** How many grades under the Booster level this student's duel words sit, from their last duel answers. */
async function duelEase(studentId) {
  const { data } = await db().from('game_battles').select('answers:state->answers')
    .eq('tenant_id', tenant()).eq('student_id', String(studentId)).order('created_at', { ascending: false }).limit(10);
  const answers = [];
  (data || []).forEach(function (r) { (Array.isArray(r.answers) ? r.answers : []).forEach(function (a) { answers.push(a); }); });
  const recent = answers.slice(0, EASE_SAMPLE);
  if (recent.length < EASE_MIN_ANSWERS) return EASE_DEFAULT;
  const acc = recent.filter(function (a) { return a && a.correct; }).length / recent.length;
  if (acc < EASE_DOWN_BELOW) return EASE_MAX;
  if (acc > EASE_UP_ABOVE) return 0;
  return EASE_DEFAULT;
}

/** Words the student already got right in English Booster come first, topped up from under their grade band. */
async function buildPool(studentId, gradeLevel) {
  const vocab = require('./vocabLearningService');
  const [progRes, ease] = await Promise.all([
    scopeVocabTenant(db().from('vocab_student_progress').select('word_id'))
      .eq('student_id', String(studentId)).gt('correct_count', 0).eq('last_result', true)
      .order('updated_at', { ascending: false }).limit(80),
    duelEase(studentId)
  ]);
  const studiedIds = shuffle((progRes.data || []).map(function (r) { return String(r.word_id); })).slice(0, STUDIED_WORDS);
  const grade = Math.max(1, (gradeLevel || 1) - ease);
  const lower = ease > 0 && grade > 1;
  const [studied, main, below] = await Promise.all([
    studiedIds.length ? vocab.getWordsByIds(studiedIds) : [],
    vocab.pickWordsForGrade(grade, lower ? POOL_SIZE - LOWER_SHARE : POOL_SIZE, studiedIds),
    lower ? vocab.pickWordsForGrade(grade - 1, LOWER_SHARE, studiedIds, { maxRadius: 0 }) : []
  ]);
  const fill = main.concat(below);
  const seen = {};
  const pool = [];
  studied.concat(fill).forEach(function (w, i) {
    const c = compactWord(w, i < studied.length);
    if (!c.w || !c.def || seen[c.w.toLowerCase()]) return;
    seen[c.w.toLowerCase()] = true;
    pool.push(c);
  });
  if (pool.length < 6) throw err('Not enough words to start a duel yet. Ask your teacher!', 'NO_WORDS');
  return pool;
}

function pickWord(state, needCloze) {
  const used = state.used;
  const base = state.focusOnly ? state.pool.filter(function (w) { return w.s; }) : state.pool;
  const free = base.filter(function (w) { return used.indexOf(w.id) < 0 && (!needCloze || w.cloze); });
  const list = free.length ? free : base.filter(function (w) { return !needCloze || w.cloze; });
  if (!list.length) return null;
  const studied = list.filter(function (w) { return w.s; });
  const from = studied.length && Math.random() < 0.6 ? studied : list;
  return from[Math.floor(Math.random() * from.length)];
}

function choicesFor(state, word, field) {
  const right = word[field];
  const seen = {};
  seen[right.toLowerCase()] = true;
  const wrongs = [];
  shuffle(state.pool.slice()).forEach(function (w) {
    const v = w[field];
    if (wrongs.length >= 3 || !v || seen[v.toLowerCase()]) return;
    seen[v.toLowerCase()] = true;
    wrongs.push(v);
  });
  return shuffle([right].concat(wrongs));
}

/** Mix of meaning / Korean → word / sentence cloze (fewer sentences for grades 1–3). */
function buildQuestion(state) {
  const r = Math.random();
  const sentence = state.young ? 0.15 : 0.3;
  let type = r < sentence ? 'sentence' : (r < sentence + (1 - sentence) / 2 ? 'korean' : 'meaning');
  let word = pickWord(state, type === 'sentence');
  if (!word) { type = 'meaning'; word = pickWord(state, false); }
  if (type === 'korean' && !word.ko) type = 'meaning';
  state.used.push(word.id);
  const meta = { w: word.w, s: !!word.s };
  if (type === 'meaning') {
    return Object.assign({ type: type, wordId: word.id, prompt: 'What does “' + word.w + '” mean?', choices: choicesFor(state, word, 'def'), correct: word.def }, meta);
  }
  if (type === 'korean') {
    return Object.assign({ type: type, wordId: word.id, prompt: 'Which word means “' + word.ko + '”?', choices: choicesFor(state, word, 'w'), correct: word.w }, meta);
  }
  return Object.assign({ type: type, wordId: word.id, prompt: word.cloze, choices: choicesFor(state, word, 'w'), correct: word.w }, meta);
}

// ------------------------------------------------------------ Combat

function damage(att, def, skill, opts) {
  if (!opts.correct) return { dmg: MISS_DMG, crit: false };
  const critChance = att.passive && att.streak >= 2 ? CRIT_CHANCE_PASSIVE : CRIT_CHANCE;
  const crit = Math.random() < critChance;
  const ratio = Math.sqrt(Math.max(1, att.power) / Math.max(1, def.power));
  const dmg = BASE_DMG * SKILL_MULT[skill] * (opts.fast ? FAST_BONUS : 1) * (crit ? CRIT_MULT : 1) *
    heroLv.matchup(att.element, def.element) * ratio * rand(0.9, 1.1);
  return { dmg: Math.max(1, Math.round(dmg)), crit: crit };
}

/** Easy words and words you already studied give 1. A long word gives 3. A sentence gives 3. */
function chargeOf(question, word) {
  if (question && question.type === 'sentence') return 3;
  const text = word && word.w ? String(word.w) : '';
  if ((word && word.s) || (text && text.length <= 4)) return 1;
  if (text.length >= 8) return 3;
  return 2;
}

/** Right answer: streak + energy from how hard the question was. Wrong: streak resets, no energy. */
function scoreAnswer(side, correct, gain) {
  if (correct) {
    side.streak += 1;
    side.mana = Math.min(MANA_MAX, side.mana + (gain || 1));
  } else {
    side.streak = 0;
  }
}

function canCast(side, skill) {
  if (skill === 'power' && !side.powerOk) return false;
  if (skill === 'ult' && !side.ult) return false;
  return side.mana >= SKILL_COST[skill];
}

/** The ghost spends the strongest spell it can afford. The student picks their own. */
function autoSkill(side) {
  if (canCast(side, 'ult')) return 'ult';
  if (canCast(side, 'power')) return 'power';
  return 'basic';
}

/** Applies one attack and returns the turn record (same shape the replay player understands). */
function applyTurn(state, side, skill, correct, fast, wordId) {
  const att = side === 'A' ? state.me : state.opp;
  const def = side === 'A' ? state.opp : state.me;
  const usedSkill = correct ? skill : 'basic';
  if (correct) att.mana = Math.max(0, att.mana - SKILL_COST[usedSkill]);
  const hit = damage(att, def, usedSkill, { correct: correct, fast: fast });
  def.hp = Math.max(0, def.hp - hit.dmg);
  const turn = {
    actor: side,
    move: !correct ? 'miss' : (hit.crit ? 'crit' : 'spell'),
    skill: usedSkill,
    dmg: hit.dmg,
    correct: !!correct,
    fast: !!(correct && fast),
    hpA: state.me.hp,
    hpD: state.opp.hp
  };
  if (wordId) turn.wordId = wordId;
  state.turns.push(turn);
  return turn;
}

/** The active pet joins every spell; its skill matches the spell (special for power, ultimate for ult once learned). */
function petAssist(state, side, heroSkill) {
  const att = side === 'A' ? state.me : state.opp;
  const def = side === 'A' ? state.opp : state.me;
  if (!att.pet || def.hp <= 0) return null;
  const petSkill = pets.petSkillFor(heroSkill, att.pet.stage);
  const ratio = Math.sqrt(Math.max(1, att.power) / Math.max(1, def.power));
  const dmg = Math.max(1, Math.round(pets.petAttack(att.pet.rarity, att.pet.level) * pets.PET_SKILL_MULT[petSkill] * ratio * rand(0.9, 1.1)));
  def.hp = Math.max(0, def.hp - dmg);
  const turn = { actor: side, move: 'pet', skill: 'basic', petSkill: petSkill, dmg: dmg, correct: true, fast: false, hpA: state.me.hp, hpD: state.opp.hp };
  state.turns.push(turn);
  return turn;
}

/** The ghost answers with its owner's real accuracy and spends mana like a sensible player. */
function ghostTurn(state) {
  const g = state.opp;
  const correct = Math.random() < g.acc;
  const fast = correct && Math.random() < GHOST_FAST_CHANCE;
  scoreAnswer(g, correct, correct ? (1 + Math.floor(Math.random() * 3)) : 0);
  const skill = correct ? autoSkill(g) : 'basic';
  const events = [applyTurn(state, 'D', skill, correct, fast, null)];
  const pet = correct ? petAssist(state, 'D', skill) : null;
  if (pet) events.push(pet);
  return events;
}

// ------------------------------------------------------------ Fighters

async function ghostAccuracy(studentId) {
  const { data } = await scopeVocabTenant(db().from('vocab_test_attempts').select('score'))
    .eq('student_id', String(studentId)).order('created_at', { ascending: false }).limit(20);
  const scores = (data || []).map(function (r) { return Number(r.score); }).filter(function (n) { return Number.isFinite(n); });
  if (!scores.length) return GHOST_ACC_DEFAULT;
  const avg = scores.reduce(function (a, b) { return a + b; }, 0) / scores.length / 100;
  return Math.max(GHOST_ACC_MIN, Math.min(GHOST_ACC_MAX, avg));
}

function lookOf(f) {
  return {
    character: f.character,
    wand: game.itemView(f.wand), pet: f.pet && f.pet.species ? f.pet : null, hat: game.itemView(f.hat), back: game.itemView(f.back)
  };
}

function sideState(f, name, id, extra) {
  const unlocked = heroLv.unlocked(f.level);
  return Object.assign({
    id: id || null,
    name: name,
    level: f.level,
    power: f.power.total,
    powerInfo: f.power,
    element: heroLv.elementOf(f.character),
    look: lookOf(f),
    trophies: f.trophies,
    hp: HP,
    streak: 0,
    mana: 0,
    pet: f.pet && f.pet.species ? { rarity: f.pet.rarity, level: f.pet.level, stage: f.pet.stage } : null,
    powerOk: unlocked.power,
    ult: unlocked.ult,
    passive: unlocked.passive
  }, extra || {});
}

// ------------------------------------------------------------ Views

function publicSide(s, mine) {
  const out = {
    name: s.name, level: s.level, power: s.power, element: s.element, look: s.look, hp: s.hp, maxHp: HP,
    streak: s.streak, mana: s.mana, trophies: s.trophies
  };
  if (mine) {
    out.powerInfo = s.powerInfo;
    out.unlocked = { basic: true, power: s.powerOk, ult: s.ult, passive: s.passive };
  } else {
    out.isBot = !!s.isBot;
  }
  return out;
}

function publicView(row, state) {
  const p = state.pending;
  return {
    battleId: row.id,
    status: row.status,
    round: state.round,
    maxRounds: MAX_ROUNDS,
    timeLimit: state.timeLimit,
    practice: !!state.practice,
    phase: state.phase || 'question',
    mana: { max: MANA_MAX, costs: SKILL_COST, mult: SKILL_MULT },
    me: publicSide(state.me, true),
    opp: publicSide(state.opp, false),
    matchup: {
      mine: heroLv.matchup(state.me.element, state.opp.element),
      theirs: heroLv.matchup(state.opp.element, state.me.element)
    },
    turns: state.turns,
    question: p ? {
      type: p.type, prompt: p.prompt, choices: p.choices, timeLimit: state.timeLimit,
      timeLeft: Math.max(0, Math.round(state.timeLimit - (Date.now() - p.issuedAt) / 1000)),
      energy: chargeOf(p, (state.pool || []).find(function (w) { return w.id === p.wordId; }))
    } : null,
    result: state.result || null
  };
}

// ------------------------------------------------------------ Persistence

/** Duels started before the mana update have no mana/phase yet. */
function upgrade(row) {
  if (!row || !row.state) return row;
  const st = row.state;
  [st.me, st.opp].forEach(function (side) {
    if (!side) return;
    side.mana = Math.min(MANA_MAX, side.mana || 0);
    if (side.ult == null) side.ult = true;
  });
  if (!st.phase) st.phase = st.pending ? 'answer' : 'question';
  return row;
}

async function activeBattle(studentId) {
  const { data, error } = await db().from('game_battles').select('*')
    .eq('tenant_id', tenant()).eq('student_id', String(studentId)).eq('status', 'active')
    .order('created_at', { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  return upgrade(data && data[0]);
}

async function loadBattle(studentId, battleId) {
  const { data, error } = await db().from('game_battles').select('*')
    .eq('tenant_id', tenant()).eq('id', String(battleId || '')).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.student_id !== String(studentId)) throw err('Duel not found.', 'NO_BATTLE', 404);
  return upgrade(data);
}

async function saveBattle(row, state, patch) {
  const next = (row.version || 0) + 1;
  const { data, error } = await db().from('game_battles')
    .update(Object.assign({ state: state, version: next, updated_at: new Date().toISOString() }, patch || {}))
    .eq('id', row.id).eq('version', row.version || 0).select('id');
  if (error) throw new Error(error.message);
  if (!data || !data.length) throw err('Hold on — that answer was already counted.', 'BATTLE_BUSY', 409);
  row.version = next;
  Object.assign(row, patch || {});
}

/** Wrong battle words go back to the front of the student's English Booster review queue. */
async function sendWrongWordsToReview(studentId, classId, wordIds) {
  const ids = Array.from(new Set(wordIds || [])).filter(Boolean);
  if (!ids.length) return;
  const { data: existing } = await scopeVocabTenant(db().from('vocab_student_progress').select('word_id, correct_count, wrong_count'))
    .eq('student_id', String(studentId)).in('word_id', ids);
  const byId = {};
  (existing || []).forEach(function (r) { byId[r.word_id] = r; });
  const now = new Date().toISOString();
  const rows = ids.map(function (id) {
    const ex = byId[id];
    return {
      tenant_id: tenant(), student_id: String(studentId), class_id: classId ? String(classId) : null, word_id: id,
      box: 0, next_due_at: now, correct_count: ex ? ex.correct_count : 0, wrong_count: (ex ? ex.wrong_count : 0) + 1,
      last_result: false, updated_at: now
    };
  });
  const { error } = await db().from('vocab_student_progress').upsert(rows, { onConflict: 'tenant_id,student_id,word_id' });
  if (error) console.error('duel review words', error.message);
}

// ------------------------------------------------------------ Flow

async function startBattle(studentId, classId) {
  const sid = String(studentId);
  const profile = await game.ensureProfile(sid);
  const state0 = await game.vocabState(sid);
  if (!state0 || !state0.placement_at) throw err('Finish your Vocab placement test first!', 'NOT_PLACED');

  const live = await activeBattle(sid);
  if (live) {
    const fresh = Date.now() - new Date(live.created_at).getTime() < BATTLE_EXPIRE_MS;
    if (live.state.practice) await abandonPractice(live);
    else if (fresh) return publicView(live, live.state);
    else await finishBattle(live, live.state, { forfeit: true });
  }

  await game.claimDuelSlot(profile, await game.duelCap(classId));
  const me = await game.fighterFor(sid);
  const meRow = await game.studentRow(sid);
  const grade = Number(state0.grade_level) || 1;
  const opp = await game.pickOpponent(sid, me.trophies, grade, me.level);
  let them;
  let oppName;
  let acc = BOT_ACC;
  if (opp) {
    them = await game.fighterFor(opp.id);
    them.power = heroLv.computePower(them.level, [them.wand, them.hat, them.back], false);
    oppName = opp.name;
    acc = await ghostAccuracy(opp.id);
  } else {
    oppName = game.BOT_NAMES[Math.floor(Math.random() * game.BOT_NAMES.length)];
    them = {
      trophies: me.trophies, level: me.level, character: game.HEROES[Math.floor(Math.random() * game.HEROES.length)],
      wand: null, pet: null, hat: null, back: null, power: heroLv.computePower(me.level, [], false)
    };
  }

  const state = {
    v: 2,
    phase: 'question',
    classId: classId ? String(classId) : null,
    young: grade <= YOUNG_MAX_GRADE,
    timeLimit: grade <= YOUNG_MAX_GRADE ? TIME_LIMIT_YOUNG : TIME_LIMIT,
    round: 0,
    me: sideState(me, meRow ? meRow.name : sid, sid, { buff: me.power.buff }),
    opp: sideState(them, oppName, opp ? opp.id : null, { isBot: !opp, acc: acc }),
    turns: [],
    pool: await buildPool(sid, grade),
    used: [],
    answers: [],
    pending: null,
    result: null
  };
  const { data: row, error } = await db().from('game_battles')
    .insert({ tenant_id: tenant(), student_id: sid, status: 'active', version: 0, state: state }).select('*').single();
  if (error) throw new Error(error.message);
  return publicView(row, state);
}

/** Unlimited no-stakes duel against a slightly weaker Training Golem (no duel slot, trophies, XP or drops). */
async function startPractice(studentId, classId) {
  const sid = String(studentId);
  await game.ensureProfile(sid);
  const state0 = await game.vocabState(sid);
  if (!state0 || !state0.placement_at) throw err('Finish your Vocab placement test first!', 'NOT_PLACED');
  const live = await activeBattle(sid);
  if (live) {
    const fresh = Date.now() - new Date(live.created_at).getTime() < BATTLE_EXPIRE_MS;
    if (live.state.practice) await abandonPractice(live);
    else if (fresh) throw err('Finish your duel first!', 'DUEL_LIVE');
    else await finishBattle(live, live.state, { forfeit: true });
  }
  const me = await game.fighterFor(sid);
  const meRow = await game.studentRow(sid);
  const grade = Number(state0.grade_level) || 1;
  const golem = {
    trophies: me.trophies, level: me.level, character: 'robot', wand: null, pet: null, hat: null, back: null,
    power: (function (p) { return Object.assign({}, p, { total: Math.max(1, Math.round(p.total * PRACTICE_POWER)) }); })(heroLv.computePower(me.level, [], false))
  };
  const state = {
    v: 2,
    practice: true,
    phase: 'question',
    classId: classId ? String(classId) : null,
    young: grade <= YOUNG_MAX_GRADE,
    timeLimit: grade <= YOUNG_MAX_GRADE ? TIME_LIMIT_YOUNG : TIME_LIMIT,
    round: 0,
    me: sideState(me, meRow ? meRow.name : sid, sid, { buff: false }),
    opp: sideState(golem, 'Training Golem', null, { isBot: true, acc: PRACTICE_ACC }),
    turns: [],
    pool: await buildPool(sid, grade),
    used: [],
    answers: [],
    pending: null,
    result: null
  };
  state.me.buff = false;
  const { data: row, error } = await db().from('game_battles')
    .insert({ tenant_id: tenant(), student_id: sid, status: 'active', version: 0, state: state }).select('*').single();
  if (error) throw new Error(error.message);
  return publicView(row, state);
}

async function abandonPractice(row) {
  const state = row.state;
  state.pending = null;
  state.result = { practice: true, abandoned: true, won: false, quiz: { correct: 0, total: 0 }, wrongWords: [] };
  await saveBattle(row, state, { status: 'done' });
}

async function getBattle(studentId, battleId) {
  const row = battleId ? await loadBattle(studentId, battleId) : await activeBattle(studentId);
  if (!row) return { battle: null };
  return { battle: publicView(row, row.state) };
}

async function askQuestion(studentId, battleId) {
  const row = await loadBattle(studentId, battleId);
  if (row.status !== 'active') throw err('This duel is over.', 'BATTLE_DONE');
  const state = row.state;
  if (state.pending) return publicView(row, state);
  if (state.phase === 'action') throw err('Pick your spell first!', 'PICK_SPELL');
  const q = buildQuestion(state);
  state.pending = Object.assign({ issuedAt: Date.now() }, q);
  state.phase = 'answer';
  await saveBattle(row, state);
  return publicView(row, state);
}

/** Opponent's turn, next round, and finish when someone drops or rounds run out. */
async function endRound(row, state, events) {
  if (state.opp.hp > 0 && state.me.hp > 0) ghostTurn(state).forEach(function (t) { events.push(t); });
  state.round += 1;
  state.phase = 'question';
  const over = state.opp.hp <= 0 || state.me.hp <= 0 || state.round >= MAX_ROUNDS;
  if (over) await finishBattle(row, state, {});
  else await saveBattle(row, state);
}

async function answerQuestion(studentId, battleId, choice) {
  const row = await loadBattle(studentId, battleId);
  if (row.status !== 'active') throw err('This duel is over.', 'BATTLE_DONE');
  const state = row.state;
  const p = state.pending;
  if (!p) throw err('Get your question first.', 'NO_QUESTION');
  const ms = Date.now() - p.issuedAt;
  const inTime = ms <= state.timeLimit * 1000 + ANSWER_GRACE_MS;
  const correct = inTime && choice != null && String(choice) === p.correct;
  const fast = correct && ms <= FAST_MS;
  state.answers.push({ wordId: p.wordId, type: p.type, correct: correct, ms: ms });
  require('./gameWordDex').record(studentId, p.wordId, correct);
  const reveal = { correct: correct, fast: fast, timedOut: !inTime || choice == null, answer: p.correct, word: null };
  const word = state.pool.find(function (w) { return w.id === p.wordId; });
  if (word) reveal.word = { w: word.w, ko: word.ko, def: word.def };
  state.pending = null;
  const gain = correct ? chargeOf(p, word) : 0;
  reveal.energy = gain;
  scoreAnswer(state.me, correct, gain);
  const events = [];
  if (correct) {
    state.phase = 'action';
    state.lastFast = fast;
    state.lastWordId = p.wordId;
    await saveBattle(row, state);
    return { events: events, reveal: reveal, battle: publicView(row, state) };
  }
  events.push(applyTurn(state, 'A', 'basic', false, false, p.wordId));
  await endRound(row, state, events);
  return { events: events, reveal: reveal, battle: publicView(row, state) };
}

/** After a right answer: cast basic (free), power or ultimate if there is enough mana. */
async function castSpell(studentId, battleId, skill) {
  const row = await loadBattle(studentId, battleId);
  if (row.status !== 'active') throw err('This duel is over.', 'BATTLE_DONE');
  const state = row.state;
  if (state.phase !== 'action') throw err('Answer a question first!', 'NO_ACTION');
  const sk = SKILL_COST[skill] != null ? skill : 'basic';
  const me = state.me;
  if (sk === 'power' && !me.powerOk) throw err('Reach Level ' + heroLv.UNLOCK.power + ' to use this spell.', 'SKILL_LOCKED');
  if (sk === 'ult' && !me.ult) throw err('Reach Level ' + heroLv.UNLOCK.ult + ' to use your ultimate.', 'SKILL_LOCKED');
  if (me.mana < SKILL_COST[sk]) throw err('Not enough mana yet.', 'NO_MANA');
  const events = [applyTurn(state, 'A', sk, true, !!state.lastFast, state.lastWordId)];
  const pet = petAssist(state, 'A', sk);
  if (pet) events.push(pet);
  state.lastFast = false;
  state.lastWordId = null;
  await endRound(row, state, events);
  return { events: events, battle: publicView(row, state) };
}

/** Weekly league XP for a ranked duel, after today's earlier duels count toward the daily cap. */
async function duelLeagueXp(sid, won) {
  const since = require('./gameQuestService').dayStartIso(game.todayStr());
  const { data, error } = await db().from('game_pvp_matches').select('attacker_won')
    .eq('tenant_id', tenant()).eq('attacker_id', sid).gte('created_at', since);
  if (error) return 0;
  const earned = (data || []).reduce(function (a, m) { return a + (m.attacker_won ? LEAGUE_XP_WIN : LEAGUE_XP_LOSS); }, 0);
  const gain = Math.max(0, Math.min(won ? LEAGUE_XP_WIN : LEAGUE_XP_LOSS, LEAGUE_XP_DAILY_CAP - earned));
  if (!gain) return 0;
  try {
    await require('./vocabEngagementService').addWeeklyXp(sid, gain);
  } catch (e) {
    console.warn('duel league xp', e.message || e);
    return 0;
  }
  return gain;
}

async function finishBattle(row, state, opts) {
  const sid = row.student_id;
  const winner = opts.forfeit ? 'D'
    : (state.opp.hp <= 0 ? 'A' : (state.me.hp <= 0 ? 'D' : (state.me.hp >= state.opp.hp ? 'A' : 'D')));
  const won = winner === 'A';
  const wrongIds = state.answers.filter(function (a) { return !a.correct; }).map(function (a) { return a.wordId; });
  const wrongWords = state.answers.filter(function (a) { return !a.correct; }).map(function (a) {
    const w = state.pool.find(function (x) { return x.id === a.wordId; });
    return w ? { w: w.w, ko: w.ko } : null;
  }).filter(Boolean);
  const quiz = { correct: state.answers.filter(function (a) { return a.correct; }).length, total: state.answers.length };
  if (state.practice) {
    await sendWrongWordsToReview(sid, state.classId, wrongIds);
    state.pending = null;
    state.phase = 'done';
    state.result = { practice: true, won: won, quiz: quiz, wrongWords: wrongWords };
    await saveBattle(row, state, { status: 'done' });
    return state.result;
  }
  const isBot = !!state.opp.isBot;
  const profile = await game.readProfile(sid);
  let myChange = game.eloChange(profile.trophies, state.opp.trophies, won);
  let theirChange = 0;
  if (isBot) {
    myChange = Math.round(myChange * game.BOT_TROPHY_SCALE) || (won ? 1 : -1);
  } else {
    theirChange = Math.max(0, game.eloChange(state.opp.trophies, profile.trophies, !won));
  }

  const today = game.todayStr();
  const leagueXp = opts.forfeit ? 0 : await duelLeagueXp(sid, won);
  const firstWin = won && profile.last_win_date !== today;
  const xp = (won ? XP_WIN : XP_LOSS) + (firstWin ? XP_FIRST_WIN : 0);
  const before = await heroLv.heroLevel(sid, profile);
  const after = heroLv.levelFromXp(before.xp + xp);
  const now = new Date().toISOString();
  const myPatch = {
    trophies: Math.max(0, profile.trophies + myChange),
    season_peak: Math.max(Number(profile.season_peak) || 0, profile.trophies + myChange),
    wins: profile.wins + (won ? 1 : 0),
    losses: profile.losses + (won ? 0 : 1),
    battle_xp: (Number(profile.battle_xp) || 0) + xp,
    updated_at: now
  };
  if (won) myPatch.last_win_date = today;
  const buffUsed = !!state.me.buff;
  if (buffUsed && profile.buff_state === 'active') { myPatch.buff_state = 'none'; myPatch.buff_updated_at = now; }
  if (!won) { myPatch.buff_state = 'pending'; myPatch.buff_updated_at = now; }
  {
    const { error } = await db().from('game_profiles').update(myPatch).eq('tenant_id', tenant()).eq('student_id', sid);
    if (error) throw new Error(error.message);
  }
  if (!isBot && state.opp.id) {
    const them = await game.ensureProfile(state.opp.id);
    const { error } = await db().from('game_profiles').update({
      trophies: Math.max(0, them.trophies + theirChange),
      season_peak: Math.max(Number(them.season_peak) || 0, them.trophies + theirChange),
      wins: them.wins + (won ? 0 : 1),
      losses: them.losses + (won ? 1 : 0),
      updated_at: now
    }).eq('tenant_id', tenant()).eq('student_id', state.opp.id);
    if (error) throw new Error(error.message);
  }

  const logSide = function (s, isA) {
    return Object.assign({ id: s.id, name: s.name, level: s.level, power: { total: s.power, buff: isA && buffUsed }, trophies: s.trophies },
      s.look, isA ? {} : { isBot: isBot });
  };
  const log = {
    v: 2,
    attacker: logSide(state.me, true),
    defender: logSide(state.opp, false),
    hp: HP,
    turns: state.turns,
    winner: winner,
    trophies: { attacker: myChange, defender: theirChange },
    quiz: quiz,
    forfeit: !!opts.forfeit
  };
  const { data: match, error: mErr } = await db().from('game_pvp_matches').insert({
    tenant_id: tenant(),
    attacker_id: sid,
    defender_id: isBot ? null : state.opp.id,
    defender_is_bot: isBot,
    winner_id: won ? sid : (isBot ? null : state.opp.id),
    attacker_won: won,
    attacker_trophy_change: myChange,
    defender_trophy_change: theirChange,
    attacker_power: state.me.power,
    defender_power: state.opp.power,
    buff_used: buffUsed,
    battle_log: log
  }).select('id').single();
  if (mErr) throw new Error(mErr.message);

  await sendWrongWordsToReview(sid, state.classId, wrongIds);

  const drop = won && !opts.forfeit ? await require('./gameQuestService').tryWinDrop(sid) : null;

  state.pending = null;
  state.phase = 'done';
  state.result = {
    matchId: match.id,
    drop: drop,
    won: won,
    forfeit: !!opts.forfeit,
    trophies: myPatch.trophies,
    trophyChange: myChange,
    xp: xp,
    leagueXp: leagueXp,
    firstWin: firstWin,
    level: after.level,
    levelUp: after.level > before.level,
    unlocked: after.level > before.level ? newUnlocks(before.level, after.level) : [],
    quiz: quiz,
    wrongWords: wrongWords,
    buffUsed: buffUsed,
    buffState: myPatch.buff_state || (buffUsed ? 'none' : profile.buff_state)
  };
  await saveBattle(row, state, { status: 'done', match_id: match.id });
  return state.result;
}

/**
 * A question deck for a group (plaza quiz show), same mix as duels. With `focus` (vocab rows) every question is about
 * those words and the grade band only supplies wrong choices.
 */
async function questionDeck(gradeLevel, count, focus) {
  const vocab = require('./vocabLearningService');
  const focused = (focus || []).map(function (w) { return compactWord(w, true); }).filter(function (c) { return c.w && c.def; });
  const words = await vocab.pickWordsForGrade(gradeLevel || 3, Math.max(POOL_SIZE, count * 3), focused.map(function (c) { return c.id; }));
  const seen = {};
  const pool = [];
  focused.concat(words.map(function (w) { return compactWord(w, false); })).forEach(function (c) {
    if (!c.w || !c.def || seen[c.w.toLowerCase()]) return;
    seen[c.w.toLowerCase()] = true;
    pool.push(c);
  });
  if (pool.length < 6) throw err('Not enough words for a quiz at this grade.', 'NO_WORDS');
  const state = { pool: pool, used: [], young: gradeLevel <= 3, focusOnly: focused.length > 0 };
  const out = [];
  for (let i = 0; i < count; i++) out.push(buildQuestion(state));
  return out;
}

function newUnlocks(fromLevel, toLevel) {
  return Object.keys(heroLv.UNLOCK).filter(function (k) {
    return heroLv.UNLOCK[k] > fromLevel && heroLv.UNLOCK[k] <= toLevel;
  });
}

module.exports = {
  HP,
  MAX_ROUNDS,
  startBattle,
  getBattle,
  startPractice,
  askQuestion,
  answerQuestion,
  castSpell,
  buildPool,
  buildQuestion,
  questionDeck,
  SKILL_COST,
  MANA_MAX,
  _test: { buildQuestion, applyTurn, ghostTurn, damage, publicView, scoreAnswer, canCast, petAssist, sideState }
};
