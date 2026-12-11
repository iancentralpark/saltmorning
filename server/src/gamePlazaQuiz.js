/**
 * Plaza Quiz Show: the teacher (MASTER) starts a live quiz in the Magic Plaza; everyone standing in the plaza gets the
 * same English question at the same time. Faster right answers score more; the top players earn hero XP (never dollars).
 * One quiz at a time, in memory (single Railway instance).
 */
const QUESTION_MS = 15000;
const INTRO_MS = 4000;
const REVEAL_MS = 4500;
const DONE_HOLD_MS = 20000;
const BASE_POINTS = 100;
const SPEED_POINTS = 100;
const RANK_XP = [30, 20, 15];
const PLAY_XP = 5;
const TEAM_XP = 10;
const BOARD_SIZE = 10;
const TIERS = require('./vocabPlacementService').TIER_BANDS
  .filter(function (t) { return !t.hidden; })
  .map(function (t) { return t.name; });
const CUSTOM_MAX = 40;
const CLASS_WORDS = 60;
const CLASS_DAYS = 21;
const TEAM_COLORS = { red: { name: 'Red Team', icon: '🔴' }, blue: { name: 'Blue Team', icon: '🔵' } };

let quiz = null;

function teamOf(sid, classId) {
  if (quiz.mode === 'class') return String(classId || '?');
  if (quiz.mode !== 'redblue') return null;
  let red = 0;
  let blue = 0;
  quiz.scores.forEach(function (s) { if (s.team === 'red') red += 1; else if (s.team === 'blue') blue += 1; });
  return red <= blue ? 'red' : 'blue';
}

function teamLabel(key) {
  if (TEAM_COLORS[key]) return TEAM_COLORS[key];
  return { name: quiz.classNames[key] || key, icon: '🏫' };
}

/** Team standing = average points per player, so a small class can beat a big one. */
function teamBoard() {
  if (!quiz.mode || quiz.mode === 'solo') return null;
  const by = {};
  quiz.scores.forEach(function (s) {
    if (!s.team) return;
    const t = by[s.team] || (by[s.team] = { key: s.team, players: 0, total: 0, correct: 0 });
    t.players += 1;
    t.total += s.points;
    t.correct += s.correct;
  });
  return Object.keys(by).map(function (k) {
    const t = by[k];
    const l = teamLabel(k);
    return { key: k, name: l.name, icon: l.icon, players: t.players, points: Math.round(t.total / t.players), correct: t.correct };
  }).sort(function (a, b) { return b.points - a.points || b.correct - a.correct; })
    .map(function (t, i) { t.rank = i + 1; return t; });
}

function publicQuestion(q, idx, total, msLeft) {
  return { phase: 'question', idx: idx, total: total, type: q.type, prompt: q.prompt, choices: q.choices, msLeft: msLeft, msTotal: QUESTION_MS };
}

function board(limit) {
  return Array.from(quiz.scores.values())
    .sort(function (a, b) { return b.points - a.points || b.correct - a.correct; })
    .slice(0, limit || BOARD_SIZE)
    .map(function (s, i) { return { rank: i + 1, studentId: s.studentId, name: s.name, points: s.points, correct: s.correct, team: s.team || null }; });
}

function myTeams() {
  const out = {};
  quiz.scores.forEach(function (s) { if (s.team) out[s.studentId] = s.team; });
  return out;
}

function stateFor() {
  if (!quiz) return null;
  const total = quiz.questions.length;
  if (quiz.phase === 'intro') {
    return { phase: 'intro', total: total, grade: quiz.grade, mode: quiz.mode, label: quiz.label, msLeft: Math.max(0, quiz.phaseEnds - Date.now()) };
  }
  if (quiz.phase === 'question') {
    return publicQuestion(quiz.questions[quiz.idx], quiz.idx, total, Math.max(0, quiz.phaseEnds - Date.now()));
  }
  if (quiz.phase === 'reveal') return quiz.lastReveal;
  if (quiz.phase === 'done') return quiz.final;
  return null;
}

function emit(payload) {
  quiz.io.to(quiz.roomKey).emit('game:quiz', payload);
}

function clearTimer() {
  if (quiz && quiz.timer) clearTimeout(quiz.timer);
}

function schedule(ms, fn) {
  clearTimer();
  const id = quiz.id;
  quiz.timer = setTimeout(function () { if (quiz && quiz.id === id) fn(); }, ms);
}

function askNext() {
  quiz.idx += 1;
  if (quiz.idx >= quiz.questions.length) return finish();
  quiz.phase = 'question';
  quiz.phaseStart = Date.now();
  quiz.phaseEnds = quiz.phaseStart + QUESTION_MS;
  quiz.answers = new Map();
  emit(publicQuestion(quiz.questions[quiz.idx], quiz.idx, quiz.questions.length, QUESTION_MS));
  schedule(QUESTION_MS, reveal);
}

function reveal() {
  const q = quiz.questions[quiz.idx];
  const gained = {};
  quiz.answers.forEach(function (a, sid) {
    const s = quiz.scores.get(sid);
    if (a.choice === q.correct) {
      const pts = BASE_POINTS + Math.round(SPEED_POINTS * Math.max(0, quiz.phaseEnds - a.at) / QUESTION_MS);
      s.points += pts;
      s.correct += 1;
      gained[sid] = pts;
    } else {
      gained[sid] = 0;
    }
  });
  const right = Object.keys(gained).filter(function (k) { return gained[k] > 0; }).length;
  quiz.phase = 'reveal';
  quiz.lastReveal = {
    phase: 'reveal', idx: quiz.idx, total: quiz.questions.length, prompt: q.prompt, choices: q.choices, correct: q.correct,
    gained: gained, answered: quiz.answers.size, right: right, board: board(5), teams: teamBoard(), myTeams: myTeams()
  };
  emit(quiz.lastReveal);
  schedule(REVEAL_MS, askNext);
}

async function finish() {
  quiz.phase = 'done';
  const final = board(BOARD_SIZE);
  const teams = teamBoard();
  const topTeam = teams && teams.length > 1 && teams[0].points > teams[1].points ? teams[0].key : null;
  const rewards = {};
  Array.from(quiz.scores.values()).forEach(function (s) {
    const rank = final.findIndex(function (b) { return b.studentId === s.studentId; });
    let xp = rank >= 0 && rank < RANK_XP.length && s.correct > 0 ? RANK_XP[rank] : (s.correct > 0 ? PLAY_XP : 0);
    if (topTeam && s.team === topTeam && s.correct > 0) xp += TEAM_XP;
    if (xp) rewards[s.studentId] = xp;
  });
  quiz.final = {
    phase: 'done', total: quiz.questions.length, board: final, rewards: rewards, players: quiz.scores.size,
    mode: quiz.mode, teams: teams, topTeam: topTeam, teamXp: TEAM_XP, myTeams: myTeams()
  };
  emit(quiz.final);
  const total = quiz.questions.length;
  const meta = { grade: quiz.grade, players: quiz.scores.size, mode: quiz.mode, source: quiz.label };
  require('./gameActivity').record('quiz', Array.from(quiz.scores.values()).map(function (s) {
    const rank = final.findIndex(function (b) { return b.studentId === s.studentId; });
    return { studentId: s.studentId, points: s.points, correct: s.correct, total: total, won: rank === 0, xp: rewards[s.studentId] || 0,
      meta: Object.assign({ rank: rank >= 0 ? rank + 1 : null, team: s.team || null }, meta) };
  })).catch(function () {});
  const addXp = require('./gameQuestService').addXp;
  await Promise.all(Object.keys(rewards).map(function (sid) {
    return addXp(sid, rewards[sid]).catch(function (e) { console.error('plaza quiz xp', sid, e.message); });
  }));
  schedule(DONE_HOLD_MS, function () { quiz = null; });
}

function fail(msg) {
  const e = new Error(msg);
  e.code = 'QUIZ_WORDS';
  return e;
}

/** Teacher-typed list ("apple, brave, ...") → word bank rows. */
async function customWords(text) {
  const vocab = require('./vocabLearningService');
  const list = Array.from(new Set(String(text || '').split(/[\n,;]+/).map(function (w) { return vocab.wordKeyFor(w); }).filter(Boolean))).slice(0, CUSTOM_MAX);
  if (!list.length) throw fail('Type some words first (comma or one per line).');
  const rows = await vocab.getWordsByIds(list.map(vocab.wordIdForWord));
  if (rows.length < 3) throw fail('Only ' + rows.length + ' of those words are in the word bank — add at least 3 known words.');
  return { rows: rows, missing: list.length - rows.length };
}

/** Words the class met in English Booster over the last few weeks. */
async function classWords(classId) {
  const game = require('./gameService');
  const { scopeVocabTenant } = require('./vocabTenant');
  const { data: kids, error } = await game.db().from('students').select('id').eq('class_id', String(classId)).eq('status', 'Enrolled');
  if (error) throw new Error(error.message);
  const ids = (kids || []).map(function (k) { return String(k.id); });
  if (!ids.length) throw fail('That class has no students.');
  const since = new Date(Date.now() - CLASS_DAYS * 86400000).toISOString();
  const { data: prog, error: pErr } = await scopeVocabTenant(game.db().from('vocab_student_progress').select('word_id'))
    .in('student_id', ids).gte('updated_at', since).order('updated_at', { ascending: false }).limit(600);
  if (pErr) throw new Error(pErr.message);
  const wordIds = Array.from(new Set((prog || []).map(function (r) { return String(r.word_id); }))).slice(0, CLASS_WORDS);
  if (wordIds.length < 4) throw fail('That class has not studied enough words lately — pick a word level instead.');
  return require('./vocabLearningService').getWordsByIds(wordIds);
}

async function classNameMap() {
  const { data } = await require('./gameService').db().from('classes').select('id, name');
  const out = {};
  (data || []).forEach(function (c) { out[String(c.id)] = c.name; });
  return out;
}

/**
 * Called by the MASTER socket while standing in the plaza.
 * opts: grade 1–12, count, source 'grade' | 'class' (classId) | 'custom' (words), mode 'solo' | 'class' | 'redblue'.
 */
async function start(io, roomKey, opts) {
  if (quiz && quiz.phase !== 'done') return { ok: false, error: 'A quiz is already running.' };
  opts = opts || {};
  const grade = Math.max(1, Math.min(TIERS.length, Math.round(Number(opts.grade) || 3)));
  const count = Math.max(3, Math.min(15, Math.round(Number(opts.count) || 5)));
  const mode = ['class', 'redblue'].indexOf(opts.mode) >= 0 ? opts.mode : 'solo';
  const names = await classNameMap();
  let focus = null;
  let label = TIERS[grade - 1] + ' words';
  let missing = 0;
  try {
    if (opts.source === 'custom') {
      const c = await customWords(opts.words);
      focus = c.rows;
      missing = c.missing;
      label = 'Teacher’s word list';
    } else if (opts.source === 'class' && opts.classId) {
      focus = await classWords(opts.classId);
      label = (names[String(opts.classId)] || 'Class') + ' study words';
    }
  } catch (e) {
    if (e.code === 'QUIZ_WORDS') return { ok: false, error: e.message };
    throw e;
  }
  const questions = await require('./gameBattleService').questionDeck(grade, count, focus);
  clearTimer();
  quiz = {
    id: Date.now(), io: io, roomKey: roomKey, grade: grade, questions: questions, idx: -1, phase: 'intro',
    mode: mode, label: label, classNames: names,
    phaseEnds: Date.now() + INTRO_MS, answers: new Map(), scores: new Map(), timer: null, lastReveal: null, final: null
  };
  emit(stateFor());
  schedule(INTRO_MS, askNext);
  return { ok: true, total: count, missing: missing };
}

function stop() {
  if (!quiz) return { ok: false };
  clearTimer();
  emit({ phase: 'stopped' });
  quiz = null;
  return { ok: true };
}

/** A student in the plaza answers the current question; first answer counts. */
function answer(studentId, name, idx, choice, presentCount, classId) {
  if (!quiz || quiz.phase !== 'question' || Number(idx) !== quiz.idx) return { ok: false, error: 'Too late!' };
  const sid = String(studentId);
  if (quiz.answers.has(sid)) return { ok: false, error: 'You already answered.' };
  const q = quiz.questions[quiz.idx];
  if (q.choices.indexOf(choice) < 0) return { ok: false, error: 'Pick one of the answers.' };
  const now = Date.now();
  if (now > quiz.phaseEnds) return { ok: false, error: 'Time is up!' };
  quiz.answers.set(sid, { choice: choice, at: now });
  if (!quiz.scores.has(sid)) quiz.scores.set(sid, { studentId: sid, name: name, points: 0, correct: 0, team: teamOf(sid, classId) });
  emit({ phase: 'progress', idx: quiz.idx, answered: quiz.answers.size });
  if (presentCount && quiz.answers.size >= presentCount) schedule(600, reveal);
  return { ok: true };
}

function current() {
  return stateFor();
}

/** Deploy/restart: tell the plaza the quiz is over instead of leaving everyone on a frozen question. */
function shutdown() {
  if (!quiz) return;
  clearTimer();
  if (quiz.phase !== 'done') emit({ phase: 'stopped', reason: 'restart' });
  quiz = null;
}

module.exports = { start, stop, answer, current, shutdown, TIERS };
