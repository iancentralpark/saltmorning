/**
 * Reading Booster (English Booster): 5-question reading sets that share the Vocab daily slots,
 * XP ladder, dollars, Lucky Draw tickets, streak and weekly league.
 *  - SPRINT: 5 short passages × 1 question. DEEP: 1 long passage × 5 questions.
 *  - Answers stay server-side (reading_active_sets) until submit.
 *  - reading_level / vocab_level are hidden content levels; promotion never touches them.
 */
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
const { getVocabTenantId, scopeVocabTenant } = require('./vocabTenant');
const { tierForGrade } = require('./vocabPlacementService');

const QUESTIONS_PER_SET = 5;
const PASS_CORRECT = 4;
/** Perfect set = 18 XP, close to a perfect Vocab set (15) — Deep Dive must not be a jackpot. */
const SCORE_CORRECT = { SPRINT: 3, DEEP: 3 };
const SCORE_WRONG = -2;
const PERFECT_BONUS_XP = 3;
const COMBO_DAY_XP = 10;
/** First try is scored; a wrong first try gets one more try after the evidence is highlighted. */
const MAX_TRIES_PER_QUESTION = 2;
const RETRY_FIX_XP = 1;
const READING_DOLLAR_MULTIPLIER = 1.5;
const MAX_FULL_REWARD_ATTEMPTS = 2;
const SEEN_COOLDOWN_DAYS = 180;
const CORE_GRADE_SHARE = 0.8;
const SKILL_MIN = 1;
const SKILL_MAX = 12.9;
const SKILL_DAILY_CAP = 0.5;
const SKILL_TARGET_ACCURACY = 0.7;
/** One question, vocab or reading, moves the level by this much per point of accuracy away from 70%. A 10-question vocab set keeps the old 0.25 set weight. */
const SKILL_K_PER_QUESTION = 0.025;
/** A reading answer faster than this did not come from the passage. */
const READING_RUSH_MS = 3000;

/** DEEP DIVE share by content grade (rest is SPRINT). */
const DEEP_SHARE_BY_GRADE = { 1: 0, 2: 0, 3: 0.15, 4: 0.15, 5: 0.25, 6: 0.25, 7: 0.35, 8: 0.35, 9: 0.4, 10: 0.4, 11: 0.5, 12: 0.5 };

/** Passage word ranges by grade: [shortMin, shortMax, longMin, longMax] (long null for G1–2). */
const WORD_RANGES = {
  1: [40, 70, null, null], 2: [40, 70, null, null],
  3: [60, 90, 200, 300], 4: [60, 90, 200, 300],
  5: [80, 110, 300, 400], 6: [80, 110, 300, 400],
  7: [90, 120, 400, 450], 8: [90, 120, 400, 450],
  9: [100, 130, 450, 500], 10: [100, 130, 450, 500],
  11: [100, 140, 500, 550], 12: [100, 140, 500, 550]
};

const QUESTION_TYPES = ['MAIN_IDEA', 'DETAIL', 'INFERENCE', 'VOCAB_IN_CONTEXT', 'TEXT_STRUCTURE', 'AUTHOR_PURPOSE', 'CHARACTER', 'SEQUENCE'];
const GENRES = ['Fiction', 'Science', 'History', 'Biography', 'Social Studies', 'Procedural', 'Opinion'];

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('Reading Booster requires Supabase.');
  return getSupabase();
}

function learning() {
  return require('./vocabLearningService');
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function round1(n) {
  return Math.round(Number(n) * 10) / 10;
}

function contentGradeFor(level) {
  return clamp(Math.floor(Number(level) || 1), 1, 12);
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

function err(message, code) {
  const e = new Error(message);
  e.code = code;
  return e;
}

/** Current reading level (provisional = vocab level / ladder grade until reading placement). */
function readingLevelOf(state) {
  if (state && state.reading_level != null) return Number(state.reading_level);
  if (state && state.vocab_level != null) return Number(state.vocab_level);
  return clamp(Number(state && state.grade_level) || 4, 1, 12);
}

function vocabLevelOf(state) {
  if (state && state.vocab_level != null) return Number(state.vocab_level);
  return clamp(Number(state && state.grade_level) || 4, 1, 12);
}

async function isReadingEnabled(classId) {
  if (!classId) return false;
  const settings = await learning().getClassSettings(classId);
  return !!settings.reading_enabled;
}

/* ---------------------------- Skill levels (hidden MMR) ---------------------------- */

function parseAnchor(raw) {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return v && typeof v === 'object' ? v : {};
  } catch (e) {
    return {};
  }
}

/**
 * level += (0.025 × questionCount) × (accuracy − 0.70), capped at ±0.5 from the start of the quest day.
 * Returns { skill, before, after } or null (not placed / nothing counted).
 */
async function adjustSkillLevel(studentId, skill, accuracy, questionCount) {
  const n = Math.max(0, Math.round(Number(questionCount) || 0));
  if (!n || accuracy == null || !Number.isFinite(Number(accuracy))) return null;
  const key = skill === 'vocab' ? 'vocab' : 'reading';
  const state = await learning().getStudentState(studentId);
  if (!state || !state.placement_at) return null;
  const today = learning().todayStr();
  const v = vocabLevelOf(state);
  const r = readingLevelOf(state);
  let anchor = parseAnchor(state.skill_day_anchor);
  if (anchor.d !== today) anchor = { d: today, v: v, r: r };
  const before = key === 'vocab' ? v : r;
  const base = Number(key === 'vocab' ? anchor.v : anchor.r);
  let after = before + SKILL_K_PER_QUESTION * n * (Number(accuracy) - SKILL_TARGET_ACCURACY);
  after = clamp(after, base - SKILL_DAILY_CAP, base + SKILL_DAILY_CAP);
  after = round2(clamp(after, SKILL_MIN, SKILL_MAX));
  const patch = { skill_day_anchor: JSON.stringify(anchor), updated_at: new Date().toISOString() };
  patch[key === 'vocab' ? 'vocab_level' : 'reading_level'] = after;
  const { error } = await scopeVocabTenant(
    requireDb().from('vocab_student_state').update(patch).eq('student_id', String(studentId))
  );
  if (error) throw new Error(error.message);
  return { skill: key, before: round2(before), after: after };
}

/* ---------------------------- Combo Day ---------------------------- */

/** +10 XP once per day after ≥1 passed Vocab set AND ≥1 passed Reading set. */
async function maybeAwardComboDay(studentId, classId, questDate) {
  const db = requireDb();
  const { data: daily, error } = await scopeVocabTenant(
    db.from('vocab_daily_progress')
      .select('vocab_sets_completed, reading_sets_completed, combo_day_awarded')
      .eq('student_id', String(studentId))
      .eq('quest_date', questDate)
  ).maybeSingle();
  if (error || !daily) return null;
  if (daily.combo_day_awarded) return null;
  if (!(Number(daily.vocab_sets_completed) >= 1 && Number(daily.reading_sets_completed) >= 1)) return null;
  const { data: claimed, error: claimErr } = await scopeVocabTenant(
    db.from('vocab_daily_progress')
      .update({ combo_day_awarded: true, updated_at: new Date().toISOString() })
      .eq('student_id', String(studentId))
      .eq('quest_date', questDate)
      .eq('combo_day_awarded', false)
  ).select('id');
  if (claimErr || !claimed || !claimed.length) return null;
  const { applyPromotionScoreDelta } = require('./vocabPromotionService');
  let promotion = null;
  try {
    promotion = await applyPromotionScoreDelta(studentId, COMBO_DAY_XP, 'combo_day', { consumeShieldSets: 0 });
  } catch (e) {
    console.error('combo day xp', e.message || e);
  }
  let weeklyXp = null;
  try {
    weeklyXp = await require('./vocabEngagementService').addWeeklyXp(studentId, COMBO_DAY_XP);
  } catch (e) {
    console.error('combo day weekly xp', e.message || e);
  }
  return { xp: COMBO_DAY_XP, promotion: promotion, weeklyXp: weeklyXp };
}

/* ---------------------------- Passage selection ---------------------------- */

async function seenPassageMap(studentId) {
  const { data, error } = await scopeVocabTenant(
    requireDb().from('reading_student_passages').select('passage_id, seen_at').eq('student_id', String(studentId))
  );
  if (error) throw new Error(error.message);
  const out = {};
  (data || []).forEach(function (r) { out[String(r.passage_id)] = new Date(r.seen_at).getTime() || 0; });
  return out;
}

async function passagePool(type, gradeLo, gradeHi) {
  const { data, error } = await requireDb().from('reading_passages')
    .select('id, grade_level')
    .eq('status', 'approved')
    .eq('passage_type', type)
    .gte('grade_level', gradeLo)
    .lte('grade_level', gradeHi)
    .limit(5000);
  if (error) throw new Error(error.message);
  return data || [];
}

/**
 * Pick `count` passage ids: 80% at the content grade, 20% at ±1.
 * Skips passages seen in the last 180 days; falls back to the oldest-seen ones.
 */
async function pickPassageIds(studentId, grade, type, count) {
  const seen = await seenPassageMap(studentId);
  let pool = [];
  for (let spread = 1; spread <= 3 && pool.length < count; spread++) {
    pool = await passagePool(type, grade - spread, grade + spread);
  }
  if (!pool.length) return [];
  const cutoff = Date.now() - SEEN_COOLDOWN_DAYS * 86400000;
  const fresh = pool.filter(function (p) { return !(seen[p.id] > cutoff); });
  const core = shuffle(fresh.filter(function (p) { return p.grade_level === grade; }));
  const side = shuffle(fresh.filter(function (p) { return p.grade_level !== grade; }));
  const picked = [];
  for (let i = 0; i < count; i++) {
    const wantSide = Math.random() >= CORE_GRADE_SHARE;
    const src = (wantSide && side.length) || !core.length ? side : core;
    if (src.length) picked.push(src.shift().id);
  }
  if (picked.length < count) {
    const used = new Set(picked);
    pool.filter(function (p) { return !used.has(p.id); })
      .sort(function (a, b) { return (seen[a.id] || 0) - (seen[b.id] || 0); })
      .slice(0, count - picked.length)
      .forEach(function (p) { picked.push(p.id); });
  }
  return picked;
}

function pickMode(grade) {
  return Math.random() < (DEEP_SHARE_BY_GRADE[grade] || 0) ? 'DEEP' : 'SPRINT';
}

async function loadPassagesWithQuestions(ids) {
  if (!ids.length) return { passages: [], questions: [] };
  const db = requireDb();
  const [pRes, qRes] = await Promise.all([
    db.from('reading_passages').select('id, grade_level, genre, passage_type, title, content_text, word_count').in('id', ids),
    db.from('reading_questions').select('*').in('passage_id', ids).order('question_number')
  ]);
  if (pRes.error) throw new Error(pRes.error.message);
  if (qRes.error) throw new Error(qRes.error.message);
  return { passages: pRes.data || [], questions: qRes.data || [] };
}

/** Shuffle options and remap the correct index. */
function shuffledItem(q) {
  const opts = (Array.isArray(q.options) ? q.options : []).map(function (text, i) { return { text: String(text), i: i }; });
  shuffle(opts);
  return {
    questionId: q.id,
    passageId: q.passage_id,
    type: q.question_type,
    prompt: q.prompt,
    options: opts.map(function (o) { return o.text; }),
    correct: opts.findIndex(function (o) { return o.i === Number(q.correct_index); }),
    explanationEn: q.explanation_en || '',
    explanationKo: q.explanation_ko || '',
    evidence: q.evidence || '',
    targetWordId: q.target_word_id || null
  };
}

async function buildSet(studentId, grade) {
  let mode = pickMode(grade);
  let ids = [];
  if (mode === 'DEEP') {
    ids = await pickPassageIds(studentId, grade, 'LONG', 1);
    if (!ids.length) mode = 'SPRINT';
  }
  if (mode === 'SPRINT') ids = await pickPassageIds(studentId, grade, 'SHORT', QUESTIONS_PER_SET);
  if (!ids.length) throw err('Reading passages for your level are not ready yet. Please try Vocab today!', 'READING_BANK_EMPTY');
  const loaded = await loadPassagesWithQuestions(ids);
  const byId = {};
  loaded.passages.forEach(function (p) { byId[p.id] = p; });
  const orderedPassages = ids.map(function (id) { return byId[id]; }).filter(Boolean);
  let items;
  if (mode === 'DEEP') {
    items = loaded.questions.filter(function (q) { return q.passage_id === ids[0]; }).slice(0, QUESTIONS_PER_SET).map(shuffledItem);
  } else {
    items = orderedPassages.map(function (p) {
      const q = loaded.questions.find(function (x) { return x.passage_id === p.id; });
      return q ? shuffledItem(q) : null;
    }).filter(Boolean);
  }
  if (!items.length) throw err('Reading passages for your level are not ready yet. Please try Vocab today!', 'READING_BANK_EMPTY');
  return {
    mode: mode,
    contentGrade: grade,
    passages: orderedPassages.map(function (p) {
      return { id: p.id, title: p.title, genre: p.genre, text: p.content_text, wordCount: p.word_count, gradeLevel: p.grade_level };
    }),
    items: items,
    startedAt: new Date().toISOString()
  };
}

/** What the client may see about a checked question (the answer only once the question is finished). */
function checkView(it, c) {
  if (!c) return null;
  const out = { tries: c.tries, done: !!c.done, wrongChoices: c.wrongChoices || [], evidence: it.evidence || '' };
  if (c.done) {
    out.firstCorrect = !!c.firstCorrect;
    out.finalCorrect = !!c.finalCorrect;
    out.correctIndex = it.correct;
    out.explanationEn = it.explanationEn;
    out.explanationKo = it.explanationKo;
  }
  return out;
}

function clientView(set) {
  const checks = set.checks || {};
  return {
    mode: set.mode,
    contentGrade: set.contentGrade,
    passages: set.passages,
    questions: set.items.map(function (it, i) {
      return {
        index: i, questionId: it.questionId, passageId: it.passageId, type: it.type, prompt: it.prompt, options: it.options,
        check: checkView(it, checks[it.questionId])
      };
    }),
    passCorrect: PASS_CORRECT,
    total: set.items.length,
    maxTries: MAX_TRIES_PER_QUESTION,
    scoring: { correct: SCORE_CORRECT[set.mode], wrong: SCORE_WRONG, perfectBonus: PERFECT_BONUS_XP, retryFix: RETRY_FIX_XP }
  };
}

/* ---------------------------- Student flow ---------------------------- */

async function assertCanRead(studentId, classId) {
  const L = learning();
  const [settings, state] = await Promise.all([L.getClassSettings(classId), L.getStudentState(studentId)]);
  if (!settings.reading_enabled) throw err('Reading Booster is not turned on for your class yet.', 'READING_DISABLED');
  if (!state || !state.placement_at) throw err('Finish the Placement test first.', 'PLACEMENT_REQUIRED');
  const daily = await L.getOrCreateDailyProgress(studentId, classId, settings.daily_target);
  return { settings: settings, state: state, daily: daily };
}

/** Start or resume today's reading set (resuming prevents rerolling for an easier set). */
async function startReadingSet(studentId, classId) {
  studentId = String(studentId);
  const ctx = await assertCanRead(studentId, classId);
  const L = learning();
  const sessions = Math.max(0, Number(ctx.daily.sessions_completed) || 0);
  const maxSessions = L.effectiveMaxSessions(ctx.settings, ctx.daily, ctx.state);
  if (sessions >= maxSessions) throw err('You used all of today\'s sets. Come back tomorrow!', 'DAILY_CAP');
  const db = requireDb();
  const { data: active } = await scopeVocabTenant(
    db.from('reading_active_sets').select('*').eq('student_id', studentId)
  ).maybeSingle();
  if (active && String(active.quest_date).slice(0, 10) === ctx.daily.quest_date && active.payload) {
    return Object.assign(clientView(active.payload), { resumed: true, slots: slotView(ctx.daily, maxSessions) });
  }
  const set = await buildSet(studentId, contentGradeFor(readingLevelOf(ctx.state)));
  const { error } = await db.from('reading_active_sets').upsert({
    tenant_id: getVocabTenantId(),
    student_id: studentId,
    quest_date: ctx.daily.quest_date,
    mode: set.mode,
    content_grade: set.contentGrade,
    payload: set,
    created_at: new Date().toISOString()
  }, { onConflict: 'tenant_id,student_id' });
  if (error) throw new Error(error.message);
  return Object.assign(clientView(set), { resumed: false, slots: slotView(ctx.daily, maxSessions) });
}

function slotView(daily, maxSessions) {
  return {
    used: Math.max(0, Number(daily.sessions_completed) || 0),
    max: maxSessions,
    vocab: Math.max(0, Number(daily.vocab_sets_completed) || 0),
    reading: Math.max(0, Number(daily.reading_sets_completed) || 0)
  };
}

/**
 * Check one answer of the active set. Wrong first try → evidence + one retry; the answer is revealed
 * only when the question is finished. Re-checking a finished question returns the stored result.
 */
async function checkReadingAnswer(studentId, classId, questionId, choice) {
  studentId = String(studentId);
  await assertCanRead(studentId, classId);
  const db = requireDb();
  const { data: active, error: aErr } = await scopeVocabTenant(
    db.from('reading_active_sets').select('*').eq('student_id', studentId)
  ).maybeSingle();
  if (aErr) throw new Error(aErr.message);
  if (!active || !active.payload) throw err('No reading set in progress. Start a new one.', 'NO_ACTIVE_SET');
  const set = active.payload;
  const it = set.items.find(function (x) { return String(x.questionId) === String(questionId); });
  if (!it) throw err('That question is not in your current set.', 'BAD_QUESTION');
  const pick = Number(choice);
  if (!Number.isInteger(pick) || pick < 0 || pick >= it.options.length) throw err('Pick an answer first.', 'BAD_CHOICE');

  set.checks = set.checks || {};
  const c = set.checks[it.questionId] || { tries: 0, wrongChoices: [], done: false };
  if (!c.done && c.wrongChoices.indexOf(pick) === -1) {
    c.tries += 1;
    const correct = pick === it.correct;
    if (c.tries === 1) {
      c.first = pick;
      c.firstAt = new Date().toISOString();
    }
    if (correct) {
      c.done = true;
      c.firstCorrect = c.tries === 1;
      c.finalCorrect = true;
    } else {
      c.wrongChoices.push(pick);
      if (c.tries >= MAX_TRIES_PER_QUESTION) {
        c.done = true;
        c.firstCorrect = false;
        c.finalCorrect = false;
      }
    }
    set.checks[it.questionId] = c;
    const { error } = await scopeVocabTenant(
      db.from('reading_active_sets').update({ payload: set }).eq('student_id', studentId)
    );
    if (error) throw new Error(error.message);
  }
  return Object.assign({ questionId: it.questionId, correct: pick === it.correct }, checkView(it, c));
}

async function countPriorSlotAttempts(studentId, questDate, setIndex) {
  const { count, error } = await scopeVocabTenant(
    requireDb().from('reading_attempts').select('id', { count: 'exact', head: true })
      .eq('student_id', String(studentId)).eq('quest_date', questDate).eq('set_index', setIndex)
  );
  if (error) return 0;
  return Number(count) || 0;
}

async function markPassagesSeen(studentId, ids) {
  if (!ids.length) return;
  const now = new Date().toISOString();
  const rows = ids.map(function (id) {
    return { tenant_id: getVocabTenantId(), student_id: String(studentId), passage_id: id, seen_at: now };
  });
  const { error } = await requireDb().from('reading_student_passages').upsert(rows, { onConflict: 'tenant_id,student_id,passage_id' });
  if (error) console.error('markPassagesSeen', error.message);
}

/**
 * Time until the first tap, measured on the server between checks.
 * A few seconds means they tapped without reading. The clock on the
 * result screen is not this number — that one includes rereading.
 */
function serverAnswerMs(set) {
  const checks = (set && set.checks) || {};
  const start = Date.parse(set && set.startedAt);
  let prev = Number.isFinite(start) ? start : null;
  const out = {};
  (set && set.items || []).forEach(function (it) {
    const c = checks[it.questionId];
    const at = c && c.firstAt ? Date.parse(c.firstAt) : NaN;
    const id = String(it.questionId);
    if (!Number.isFinite(at) || prev == null) out[id] = null;
    else out[id] = Math.max(0, Math.round(at - prev));
    if (Number.isFinite(at)) prev = at;
  });
  return out;
}

/**
 * Grade the active set. answers: [{ questionId, choice, ms }].
 * Fail → passages are marked seen so "Try again" always gets a new set.
 */
async function submitReadingSet(studentId, classId, answers) {
  studentId = String(studentId);
  const ctx = await assertCanRead(studentId, classId);
  const L = learning();
  const db = requireDb();
  const { data: active, error: aErr } = await scopeVocabTenant(
    db.from('reading_active_sets').select('*').eq('student_id', studentId)
  ).maybeSingle();
  if (aErr) throw new Error(aErr.message);
  if (!active || !active.payload) throw err('No reading set in progress. Start a new one.', 'NO_ACTIVE_SET');
  const set = active.payload;
  const questDate = ctx.daily.quest_date;
  const byQ = {};
  (Array.isArray(answers) ? answers : []).forEach(function (a) {
    if (a && a.questionId) byQ[String(a.questionId)] = a;
  });

  const checks = set.checks || {};
  const answerMs = serverAnswerMs(set);
  const graded = set.items.map(function (it) {
    const a = byQ[String(it.questionId)] || {};
    const c = checks[it.questionId];
    const clientChoice = Number.isInteger(Number(a.choice)) && a.choice !== null && a.choice !== '' ? Number(a.choice) : -1;
    const choice = c && c.first != null ? Number(c.first) : clientChoice;
    return {
      questionId: it.questionId,
      passageId: it.passageId,
      type: it.type,
      prompt: it.prompt,
      options: it.options,
      choice: choice,
      correctIndex: it.correct,
      correct: choice === it.correct,
      explanationEn: it.explanationEn,
      explanationKo: it.explanationKo,
      targetWordId: it.targetWordId,
      evidence: it.evidence || '',
      retryFixed: !!(c && c.done && !c.firstCorrect && c.finalCorrect),
      ms: answerMs[String(it.questionId)] != null
        ? answerMs[String(it.questionId)]
        : Math.max(0, Math.round(Number(a.ms) || 0))
    };
  });
  const total = graded.length;
  const correct = graded.filter(function (g) { return g.correct; }).length;
  const retryFixed = graded.filter(function (g) { return g.retryFixed; }).length;
  const passed = correct >= Math.min(PASS_CORRECT, total);
  const perfect = total > 0 && correct === total;
  const score = Math.round((correct / Math.max(1, total)) * 1000) / 10;
  let xp = correct * SCORE_CORRECT[set.mode] + (total - correct) * SCORE_WRONG + retryFixed * RETRY_FIX_XP;
  if (perfect) xp += PERFECT_BONUS_XP;

  const sessionsBefore = Math.max(0, Number(ctx.daily.sessions_completed) || 0);
  const maxSessions = L.effectiveMaxSessions(ctx.settings, ctx.daily, ctx.state);
  const setIndex = sessionsBefore + 1;
  const attemptIndex = (await countPriorSlotAttempts(studentId, questDate, setIndex)) + 1;
  const fullReward = attemptIndex <= MAX_FULL_REWARD_ATTEMPTS;

  const counted = graded.filter(function (g) { return !(g.ms > 0 && g.ms < READING_RUSH_MS); });
  const tooFast = graded.length - counted.length;
  const countedCorrect = counted.filter(function (g) { return g.correct; }).length;
  const countedAccuracy = counted.length ? countedCorrect / counted.length : null;
  let level = null;
  try {
    level = await adjustSkillLevel(
      studentId,
      'reading',
      counted.length ? countedCorrect / counted.length : null,
      counted.length
    );
  } catch (e) {
    console.error('reading level', e.message || e);
  }

  const { applyPromotionScoreDelta } = require('./vocabPromotionService');
  let promotion = null;
  try {
    promotion = await applyPromotionScoreDelta(studentId, xp, passed ? 'reading_set_pass' : 'reading_set_fail', { consumeShieldSets: 1 });
  } catch (e) {
    console.error('reading xp', e.message || e);
  }
  let weeklyXp = null;
  if (promotion && Number(promotion.delta) > 0) {
    try {
      weeklyXp = await require('./vocabEngagementService').addWeeklyXp(studentId, promotion.delta);
    } catch (e) {
      console.error('reading weekly xp', e.message || e);
    }
  }

  const update = {
    reading_attempts: Math.max(0, Number(ctx.daily.reading_attempts) || 0) + 1,
    updated_at: new Date().toISOString()
  };
  let reward = null;
  let dollarBonus = null;
  let streak = null;
  let sessionsCompleted = sessionsBefore;
  const slotGranted = passed && sessionsBefore < maxSessions;
  let skillMode = false;
  try {
    skillMode = await require('./vocabPromotionService').isSkillTierMode(ctx.state);
  } catch (e) {
    skillMode = false;
  }
  const coachLib = require('./vocabCoach');
  // A pass that didn't clear 70% on the answers that move Reading pays nothing.
  const withholdPrize = skillMode && slotGranted && (
    coachLib.isUnderSkillLine(countedAccuracy) || (counted.length === 0 && tooFast > 0)
  );
  if (slotGranted) {
    sessionsCompleted = sessionsBefore + 1;
    update.sessions_completed = sessionsCompleted;
    update.reading_sets_completed = Math.max(0, Number(ctx.daily.reading_sets_completed) || 0) + 1;
    update.completed_at = ctx.daily.completed_at || new Date().toISOString();
    if (fullReward && !withholdPrize) {
      try {
        reward = await L.grantDailyReward(classId, studentId, 'reading');
      } catch (e) {
        console.error('reading ticket', e.message || e);
      }
    }
    if (!withholdPrize) {
      try {
        const fresh = await L.getStudentState(studentId);
        const tierName = (fresh && fresh.tier_name) || ctx.state.tier_name || tierForGrade(ctx.state.grade_level).name;
        dollarBonus = await L.grantTierDollarBonus(classId, studentId, tierName, {
          reduced: !fullReward,
          multiplier: READING_DOLLAR_MULTIPLIER,
          notePrefix: 'Reading Booster set (' + tierName + (fullReward ? '' : ', half') + ')'
        });
      } catch (e) {
        console.error('reading dollars', e.message || e);
      }
    }
    if (sessionsBefore === 0) streak = await L.bumpStreak(studentId, questDate);
  }
  {
    const { error } = await scopeVocabTenant(
      db.from('vocab_daily_progress').update(update).eq('student_id', studentId).eq('quest_date', questDate)
    );
    if (error) throw new Error(error.message);
  }

  const passageIds = set.passages.map(function (p) { return p.id; });
  await markPassagesSeen(studentId, passageIds);
  await scopeVocabTenant(db.from('reading_active_sets').delete().eq('student_id', studentId));

  const targetAnswers = graded.filter(function (g) { return g.targetWordId; })
    .map(function (g) { return { wordId: g.targetWordId, correct: g.correct }; });
  if (targetAnswers.length) {
    try {
      await L.batchRecordTestReviews(studentId, classId, targetAnswers);
      await require('./vocabWeeklyDungeonService').bumpWeeklyLearnedWords(
        studentId,
        targetAnswers.filter(function (a) { return a.correct; }).map(function (a) { return a.wordId; })
      );
    } catch (e) {
      console.error('reading target words', e.message || e);
    }
  }

  const durationMs = graded.reduce(function (s, g) { return s + g.ms; }, 0);
  try {
    await db.from('reading_attempts').insert({
      tenant_id: getVocabTenantId(),
      student_id: studentId,
      class_id: classId ? String(classId) : (ctx.state.class_id || null),
      quest_date: questDate,
      set_index: setIndex,
      attempt_index: attemptIndex,
      mode: set.mode,
      content_grade: set.contentGrade,
      passage_ids: passageIds,
      answers: graded.map(function (g) {
        return { questionId: g.questionId, type: g.type, choice: g.choice, correct: g.correct, retryFixed: g.retryFixed, ms: g.ms };
      }),
      correct_count: correct,
      total_count: total,
      score: score,
      passed: passed,
      xp_delta: promotion && promotion.delta != null ? promotion.delta : null,
      reading_level_before: level ? level.before : null,
      reading_level_after: level ? level.after : null,
      duration_ms: durationMs || null
    });
  } catch (e) {
    console.error('reading_attempts insert', e.message || e);
  }

  let duelBuff = null;
  if (passed && require('./vocabTenant').isHostTenant()) {
    try {
      duelBuff = await require('./gameService').onReadingSetPassed(studentId);
    } catch (e) {
      console.error('duel study buff', e.message || e);
    }
  }

  let comboDay = null;
  if (slotGranted) {
    try {
      comboDay = await maybeAwardComboDay(studentId, classId, questDate);
    } catch (e) {
      console.error('combo day', e.message || e);
    }
  }

  try {
    if (slotGranted) {
      await require('./vocabMessengerNotify').notifyReadingSetComplete({
        studentId: studentId,
        classId: classId,
        setNumber: sessionsCompleted,
        mode: set.mode,
        correctCount: correct,
        totalCount: total,
        attemptIndex: attemptIndex,
        promotion: promotion,
        dollarBonus: dollarBonus,
        reward: reward,
        comboDay: comboDay
      });
    } else if (promotion && promotion.demoted) {
      await require('./vocabMessengerNotify').notifyVocabDemotion({
        studentId: studentId,
        classId: classId,
        fromTier: promotion.fromTierLabel,
        toTier: promotion.toTierLabel,
        reason: 'Reading set result'
      });
    }
  } catch (e) {
    console.error('reading messenger', e.message || e);
  }

  let newBadges = [];
  try {
    newBadges = (await require('./vocabEngagementService').awardBadges(studentId, {})).newBadges || [];
  } catch (e) {
    console.error('reading badges', e.message || e);
  }

  let coach = { rewardBlocked: false, warn: false, lines: [] };
  try {
    let snap = { correct: 0, total: 0, sets: 0 };
    try {
      snap = await coachLib.todaySkillSnapshot(studentId, questDate);
    } catch (e) {
      console.error('reading coach today', e.message || e);
    }
    coach = coachLib.buildCoach({
      skillMode: skillMode,
      skill: 'reading',
      phase: passed ? 'pass' : 'fail',
      setAccuracy: countedAccuracy,
      levelBefore: level && level.before,
      levelAfter: level && level.after,
      rewardBlocked: withholdPrize,
      luckyDraw: await require('./vocabGuestLuckyDraw').isLuckyDrawOn(),
      todaySets: snap.sets,
      todayCorrect: snap.correct,
      todayTotal: snap.total,
      skillTier: promotion && promotion.skillTier,
      nextTierName: promotion && promotion.nextTierName
    });
  } catch (e) {
    console.error('reading coach', e.message || e);
  }

  return Object.assign({
    passed: passed,
    perfect: perfect,
    score: score,
    correctCount: correct,
    totalCount: total,
    passCorrect: PASS_CORRECT,
    mode: set.mode,
    xp: xp,
    retryFixed: retryFixed,
    tooFast: tooFast,
    retryFixXp: RETRY_FIX_XP,
    perfectBonusXp: PERFECT_BONUS_XP,
    duelBuffActivated: !!(duelBuff && duelBuff.activated),
    promotion: promotion,
    weeklyXp: weeklyXp,
    reward: reward,
    luckyDrawEnabled: await require('./vocabGuestLuckyDraw').isLuckyDrawOn(),
    dollarBonus: dollarBonus,
    streak: streak,
    comboDay: comboDay,
    newBadges: newBadges,
    readingLevel: level ? level.after : readingLevelOf(ctx.state),
    attemptIndex: attemptIndex,
    rewardReduced: slotGranted && !fullReward && !withholdPrize,
    rewardBlocked: !!withholdPrize,
    coach: coach,
    slotGranted: slotGranted,
    capReached: passed && !slotGranted,
    review: graded.map(function (g) {
      return {
        questionId: g.questionId,
        passageId: g.passageId,
        type: g.type,
        prompt: g.prompt,
        options: g.options,
        choice: g.choice,
        correctIndex: g.correctIndex,
        correct: g.correct,
        retryFixed: g.retryFixed,
        explanationEn: g.explanationEn,
        explanationKo: g.explanationKo
      };
    }),
    slots: {
      used: sessionsCompleted,
      max: maxSessions,
      vocab: Math.max(0, Number(ctx.daily.vocab_sets_completed) || 0),
      reading: Math.max(0, Number(ctx.daily.reading_sets_completed) || 0) + (slotGranted ? 1 : 0)
    },
    canStartAnother: sessionsCompleted < maxSessions,
    dailyComplete: sessionsCompleted >= maxSessions
  }, L.moreTodayInfo(ctx.settings, Object.assign({}, ctx.daily, {
    sessions_completed: sessionsCompleted
  }), ctx.state));
}

/* ---------------------------- Reading placement ---------------------------- */

const PLACEMENT_MAX_ITEMS = 10;
/** Final level = mean of the last N positions (the staircase oscillates around the true level). */
const PLACEMENT_FINAL_WINDOW = 4;
/** First reading check can land at most this far above the vocab level; sets adjust it from there. */
const PLACEMENT_MAX_ABOVE_VOCAB = 2;
const PLACEMENT_MIN_ITEMS = 6;
const PLACEMENT_STABLE_WINDOW = 5;
const PLACEMENT_STABLE_SD = 0.3;

async function placementContext(studentId, classId) {
  const L = learning();
  const [settings, state] = await Promise.all([L.getClassSettings(classId), L.getStudentState(studentId)]);
  if (!settings.reading_enabled) throw err('Reading Booster is not turned on for your class yet.', 'READING_DISABLED');
  if (!state || !state.placement_at) throw err('Finish the Placement test first.', 'PLACEMENT_REQUIRED');
  if (state.reading_placement_at) throw err('Reading check already done.', 'READING_PLACEMENT_DONE');
  return { settings: settings, state: state };
}

/** Grade answered items server-side and replay the adaptive ability (same steps as Vocab placement). */
async function replayPlacement(startAbility, answers) {
  const ids = answers.map(function (a) { return String(a.questionId || ''); }).filter(Boolean);
  const db = requireDb();
  let rows = [];
  if (ids.length) {
    const { data, error } = await db.from('reading_questions')
      .select('id, passage_id, correct_index, reading_passages(grade_level)')
      .in('id', ids);
    if (error) throw new Error(error.message);
    rows = data || [];
  }
  const byId = {};
  rows.forEach(function (r) { byId[r.id] = r; });
  const { stepSizeForQuestion } = require('./vocabPlacementService');
  let ability = startAbility;
  const trail = [];
  const usedPassages = [];
  let correctCount = 0;
  answers.slice(0, PLACEMENT_MAX_ITEMS).forEach(function (a, i) {
    const row = byId[String(a.questionId)];
    if (!row) return;
    usedPassages.push(row.passage_id);
    const correct = Number(a.choice) === Number(row.correct_index);
    if (correct) correctCount += 1;
    const step = stepSizeForQuestion(i + 1);
    ability = clamp(round2(ability + (correct ? step : -step)), SKILL_MIN - 0.5, SKILL_MAX + 0.5);
    trail.push(ability);
  });
  return { ability: ability, trail: trail, usedPassages: usedPassages, correctCount: correctCount };
}

function placementStable(trail) {
  if (trail.length >= PLACEMENT_MAX_ITEMS) return true;
  if (trail.length < PLACEMENT_MIN_ITEMS) return false;
  const w = trail.slice(-PLACEMENT_STABLE_WINDOW);
  const mean = w.reduce(function (s, x) { return s + x; }, 0) / w.length;
  const sd = Math.sqrt(w.reduce(function (s, x) { return s + (x - mean) * (x - mean); }, 0) / w.length);
  return sd <= PLACEMENT_STABLE_SD;
}

async function pickPlacementItem(grade, excludeIds) {
  const exclude = new Set(excludeIds.map(String));
  let pool = [];
  for (let spread = 0; spread <= 3 && !pool.length; spread++) {
    pool = (await passagePool('SHORT', grade - spread, grade + spread)).filter(function (p) { return !exclude.has(String(p.id)); });
  }
  if (!pool.length) throw err('Reading passages are not ready yet. Please try again later.', 'READING_BANK_EMPTY');
  const exact = pool.filter(function (p) { return p.grade_level === grade; });
  const choice = shuffle(exact.length ? exact : pool)[0];
  const loaded = await loadPassagesWithQuestions([choice.id]);
  const p = loaded.passages[0];
  const q = loaded.questions[0];
  if (!p || !q) throw err('Reading passages are not ready yet. Please try again later.', 'READING_BANK_EMPTY');
  return {
    questionId: q.id,
    type: q.question_type,
    prompt: q.prompt,
    options: q.options,
    passage: { id: p.id, title: p.title, genre: p.genre, text: p.content_text }
  };
}

/**
 * Stateless adaptive reading check (max 8 items). Client sends every answer so far;
 * the server grades, replays ability and either serves the next item or saves reading_level.
 * Options are not shuffled here because the server keeps no per-item state.
 */
async function readingPlacementNext(studentId, classId, answers) {
  studentId = String(studentId);
  const ctx = await placementContext(studentId, classId);
  const start = clamp(vocabLevelOf(ctx.state), SKILL_MIN, SKILL_MAX);
  const list = Array.isArray(answers) ? answers.slice(0, PLACEMENT_MAX_ITEMS) : [];
  const run = await replayPlacement(start, list);
  if (!placementStable(run.trail)) {
    const item = await pickPlacementItem(contentGradeFor(Math.round(run.ability)), run.usedPassages);
    return { done: false, questionNumber: run.trail.length + 1, maxQuestions: PLACEMENT_MAX_ITEMS, item: item };
  }
  const tail = run.trail.slice(-PLACEMENT_FINAL_WINDOW);
  const estimate = tail.length ? tail.reduce(function (s, x) { return s + x; }, 0) / tail.length : run.ability;
  const level = round2(clamp(Math.min(estimate, start + PLACEMENT_MAX_ABOVE_VOCAB), SKILL_MIN, SKILL_MAX));
  const update = { reading_level: level, reading_placement_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  const newStudent = await isFreshlyPlaced(studentId, ctx.state);
  let gradeLevel = null;
  if (newStudent) {
    gradeLevel = clamp(Math.floor((vocabLevelOf(ctx.state) + level) / 2), 1, 12);
    update.grade_level = gradeLevel;
    update.tier_name = tierForGrade(gradeLevel).name;
  }
  const { error } = await scopeVocabTenant(
    requireDb().from('vocab_student_state').update(update).eq('student_id', studentId)
  );
  if (error) throw new Error(error.message);
  await markPassagesSeen(studentId, run.usedPassages);
  const tier = await syncTierIfSkillMode(studentId, 'skill_sync_reading_check');
  if (tier) {
    gradeLevel = tier.gradeLevel;
    update.tier_name = tier.tierName;
  }
  return {
    done: true,
    readingLevel: level,
    contentGrade: contentGradeFor(level),
    correctCount: run.correctCount,
    totalCount: run.trail.length,
    gradeLevel: gradeLevel,
    tierName: gradeLevel ? update.tier_name : null
  };
}

/** Unified tier (avg of skills) applies only right after first placement, before any set. */
async function isFreshlyPlaced(studentId, state) {
  if (!state || !state.placement_at) return false;
  if (Number(state.promotion_score) > 0) return false;
  const db = requireDb();
  const [v, r] = await Promise.all([
    scopeVocabTenant(db.from('vocab_test_attempts').select('id', { count: 'exact', head: true }).eq('student_id', studentId)),
    scopeVocabTenant(db.from('reading_attempts').select('id', { count: 'exact', head: true }).eq('student_id', studentId))
  ]);
  return !(v.count > 0) && !(r.count > 0);
}

/** Skip the check: keep reading_level = vocab level. */
async function skipReadingPlacement(studentId, classId) {
  studentId = String(studentId);
  const ctx = await placementContext(studentId, classId);
  const level = round2(clamp(readingLevelOf(ctx.state), SKILL_MIN, SKILL_MAX));
  const { error } = await scopeVocabTenant(
    requireDb().from('vocab_student_state')
      .update({ reading_level: level, reading_placement_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('student_id', studentId)
  );
  if (error) throw new Error(error.message);
  await syncTierIfSkillMode(studentId, 'skill_sync_reading_skip');
  return { done: true, skipped: true, readingLevel: level, contentGrade: contentGradeFor(level) };
}

/* ---------------------------- Teacher console ---------------------------- */

async function getReadingBankStats() {
  const db = requireDb();
  const grades = {};
  for (let g = 1; g <= 12; g++) grades[g] = { SHORT: 0, LONG: 0, draft: 0, rejected: 0 };
  // PostgREST returns at most 1000 rows per request. A single select stopped at Grade 2,
  // so every later grade showed 0 even when hundreds of passages were approved.
  const pageSize = 1000;
  for (let page = 0; page < 40; page++) {
    const from = page * pageSize;
    const { data, error } = await db.from('reading_passages')
      .select('grade_level, passage_type, status')
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const rows = data || [];
    rows.forEach(function (r) {
      const row = grades[r.grade_level];
      if (!row) return;
      if (r.status === 'approved') row[r.passage_type] += 1;
      else if (r.status === 'draft') row.draft += 1;
      else row.rejected += 1;
    });
    if (rows.length < pageSize) break;
  }
  return {
    grades: Object.keys(grades).map(function (g) { return Object.assign({ grade: Number(g) }, grades[g]); }),
    targets: { SHORT: 400, LONG: 60 }
  };
}

async function listReadingPassages(opts) {
  opts = opts || {};
  const db = requireDb();
  let q = db.from('reading_passages')
    .select('id, grade_level, genre, passage_type, title, content_text, word_count, readability_fk, status, reject_reason, created_at')
    .order('created_at', { ascending: false })
    .limit(Math.min(200, Math.max(1, Number(opts.limit) || 50)));
  if (opts.grade) q = q.eq('grade_level', Number(opts.grade));
  if (opts.type) q = q.eq('passage_type', String(opts.type).toUpperCase());
  if (opts.status) q = q.eq('status', String(opts.status));
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const ids = (data || []).map(function (p) { return p.id; });
  const { data: qs, error: qErr } = ids.length
    ? await db.from('reading_questions').select('*').in('passage_id', ids).order('question_number')
    : { data: [], error: null };
  if (qErr) throw new Error(qErr.message);
  return (data || []).map(function (p) {
    return Object.assign({}, p, {
      questions: (qs || []).filter(function (x) { return x.passage_id === p.id; })
    });
  });
}

async function setPassageStatus(passageId, status, reason) {
  const s = String(status || '');
  if (['draft', 'approved', 'rejected'].indexOf(s) < 0) throw new Error('Invalid status');
  const { error } = await requireDb().from('reading_passages')
    .update({ status: s, reject_reason: s === 'rejected' ? (reason || 'teacher') : null })
    .eq('id', String(passageId));
  if (error) throw new Error(error.message);
  return { ok: true };
}

/** Recent reading attempts for one student (teacher detail). */
async function getStudentReadingAttempts(studentId, limit) {
  const { data, error } = await scopeVocabTenant(
    requireDb().from('reading_attempts')
      .select('quest_date, set_index, attempt_index, mode, content_grade, correct_count, total_count, score, passed, xp_delta, reading_level_before, reading_level_after, duration_ms, answers, created_at')
      .eq('student_id', String(studentId))
      .order('created_at', { ascending: false })
      .limit(Math.min(100, Number(limit) || 30))
  );
  if (error) throw new Error(error.message);
  return data || [];
}

/** studentId → { reading_attempts today, last reading score } for the class overview. */
async function getClassReadingToday(studentIds, questDate) {
  if (!studentIds.length) return {};
  const { data, error } = await scopeVocabTenant(
    requireDb().from('reading_attempts')
      .select('student_id, correct_count, total_count, passed, created_at')
      .in('student_id', studentIds.map(String))
      .eq('quest_date', questDate)
      .order('created_at', { ascending: true })
  );
  if (error) return {};
  const out = {};
  (data || []).forEach(function (r) {
    const id = String(r.student_id);
    const o = out[id] || (out[id] = { attempts: 0, last: null });
    o.attempts += 1;
    o.last = r.correct_count + '/' + r.total_count;
  });
  return out;
}

/** Teacher override of hidden skill levels. srScore = Star Reading grade equivalent. Never touches the tier. */
async function overrideSkillLevels(studentId, opts) {
  opts = opts || {};
  const patch = {};
  function lvl(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error('Level must be a number between 1.0 and 12.9');
    return round2(clamp(n, SKILL_MIN, SKILL_MAX));
  }
  if (opts.vocabLevel != null && opts.vocabLevel !== '') patch.vocab_level = lvl(opts.vocabLevel);
  if (opts.srScore != null && opts.srScore !== '') patch.reading_level = lvl(opts.srScore);
  else if (opts.readingLevel != null && opts.readingLevel !== '') patch.reading_level = lvl(opts.readingLevel);
  if (!Object.keys(patch).length) return null;
  if (patch.reading_level != null) patch.reading_placement_at = new Date().toISOString();
  patch.skill_day_anchor = null;
  patch.updated_at = new Date().toISOString();
  const { error } = await scopeVocabTenant(
    requireDb().from('vocab_student_state').update(patch).eq('student_id', String(studentId))
  );
  if (error) throw new Error(error.message);
  const tier = await syncTierIfSkillMode(studentId, 'skill_override');
  return { vocabLevel: patch.vocab_level, readingLevel: patch.reading_level, tier: tier };
}

/**
 * Console: set vocab/reading levels; with matchTier, also move the ladder to floor(average)
 * (progress inside the tier = the decimal part). Hidden prestige tiers (13+) are left alone.
 */
async function setSkillLevelsForClass(studentId, classId, opts) {
  opts = opts || {};
  const L = learning();
  const P = require('./vocabPromotionService');
  const { clampLadderGrade, STANDARD_TIER_MAX } = require('./vocabPlacementService');
  const id = String(studentId || '').trim();
  const cid = String(classId || '').trim();
  const before = await L.getStudentState(id);
  if (!before || !before.placement_at) throw new Error('Student has not finished Placement yet.');
  if (before.class_id && String(before.class_id) !== cid) throw new Error('Student is not in the selected class.');
  const skills = await overrideSkillLevels(id, { vocabLevel: opts.vocabLevel, readingLevel: opts.readingLevel });
  if (!skills) throw new Error('Enter a Vocab or Reading level.');

  let ladder = null;
  if (opts.matchTier) {
    const st = await L.getStudentState(id);
    const current = clampLadderGrade(st.grade_level || 6);
    const avg = P.skillAverage(st);
    const target = clampLadderGrade(Math.max(1, Math.min(STANDARD_TIER_MAX, Math.floor(avg))));
    if (current <= STANDARD_TIER_MAX && target !== current) {
      const promoteAt = P.promoteAtForGrade(target);
      const score = target >= STANDARD_TIER_MAX ? 0 : Math.max(0, Math.min(promoteAt - 1, (avg - target) * promoteAt));
      await L.setStudentLadder(id, cid, {
        gradeLevel: target,
        promotionScore: Math.round(score * 10) / 10,
        promotionTestStatus: 'LOCKED',
        resetTestRecord: true,
        touchLastActive: false,
        notifyUnlock: false
      });
      await syncTierIfSkillMode(id, 'skill_override');
      ladder = { from: current, to: target };
    }
  }
  const after = await L.getStudentState(id);
  return {
    vocabLevel: after.vocab_level != null ? Number(after.vocab_level) : null,
    readingLevel: after.reading_level != null ? Number(after.reading_level) : null,
    gradeLevel: after.grade_level,
    tierName: after.tier_name,
    promotionScore: Number(after.promotion_score) || 0,
    ladderMoved: ladder
  };
}

/** English Booster classes: re-derive the tier from skill levels (no grandfathering). */
async function syncTierIfSkillMode(studentId, eventName) {
  const P = require('./vocabPromotionService');
  try {
    const state = await learning().getStudentState(studentId);
    if (!(await P.isSkillTierMode(state))) return null;
    const r = await P.syncSkillTier(studentId, eventName);
    return r && {
      gradeLevel: r.gradeLevel,
      tierName: r.tierName,
      demoted: r.demoted,
      promotionTestUnlocked: r.promotionTestUnlocked,
      skillTier: r.skillTier
    };
  } catch (e) {
    console.error('skill tier sync', e.message || e);
    return null;
  }
}

/**
 * Reading just turned on for a class: seed vocab_level = reading_level = tier grade + ladder progress,
 * so nobody's tier or progress bar moves at the switch. Runs once per student (skill_tier_init_at).
 */
async function initSkillTierForClass(classId) {
  const P = require('./vocabPromotionService');
  const { clampLadderGrade, STANDARD_TIER_MAX } = require('./vocabPlacementService');
  const db = requireDb();
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_student_state')
      .select('student_id, grade_level, promotion_score, promotion_test_status, placement_at, skill_tier_init_at')
      .eq('class_id', String(classId))
      .not('placement_at', 'is', null)
      .is('skill_tier_init_at', null)
  );
  if (error) throw new Error(error.message);
  let count = 0;
  for (const st of data || []) {
    const grade = clampLadderGrade(st.grade_level || 6);
    let level = SKILL_MAX;
    if (grade < STANDARD_TIER_MAX) {
      const promoteAt = P.promoteAtForGrade(grade);
      const frac = P.isPromotionTestOpen(st.promotion_test_status)
        ? 1
        : clamp((Number(st.promotion_score) || 0) / promoteAt, 0, 0.99);
      level = round2(clamp(grade + frac, SKILL_MIN, SKILL_MAX));
    }
    const { error: upErr } = await scopeVocabTenant(
      db.from('vocab_student_state').update({
        vocab_level: level,
        reading_level: level,
        skill_day_anchor: null,
        skill_tier_init_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }).eq('student_id', st.student_id)
    );
    if (upErr) console.error('initSkillTier', st.student_id, upErr.message);
    else count += 1;
  }
  return { initialized: count };
}

module.exports = {
  initSkillTierForClass,
  syncTierIfSkillMode,
  PLACEMENT_MAX_ITEMS,
  readingPlacementNext,
  skipReadingPlacement,
  QUESTIONS_PER_SET,
  PASS_CORRECT,
  SCORE_CORRECT,
  SCORE_WRONG,
  PERFECT_BONUS_XP,
  COMBO_DAY_XP,
  READING_DOLLAR_MULTIPLIER,
  DEEP_SHARE_BY_GRADE,
  WORD_RANGES,
  QUESTION_TYPES,
  GENRES,
  contentGradeFor,
  readingLevelOf,
  vocabLevelOf,
  isReadingEnabled,
  adjustSkillLevel,
  maybeAwardComboDay,
  pickPassageIds,
  loadPassagesWithQuestions,
  startReadingSet,
  submitReadingSet,
  checkReadingAnswer,
  getReadingBankStats,
  listReadingPassages,
  setPassageStatus,
  getStudentReadingAttempts,
  getClassReadingToday,
  overrideSkillLevels,
  setSkillLevelsForClass
};
