/**
 * Vocab Booster Promotion Test — BO3, 10 Q/round, 8/10 pass.
 * Types: SPELLING_BUILD (4), SYNONYM_ANTONYM (3), SPEED_ATTACK O/X (3 · 10s).
 */
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
const {
  tierForGrade,
  GRADE_MIN,
  GRADE_MAX,
  CONTENT_GRADE_MAX,
  clampLadderGrade,
  usesPromotionTest
} = require('./vocabPlacementService');
const {
  PROMOTE_AT,
  FAIL_REENTRY_SCORE,
  PROMOTION_TEST_STATUS,
  SHIELD_SETS_ON_PROMOTE,
  readState,
  writeStatePatch,
  applyPromotionTestPass,
  applyPromotionTestFail,
  clearPromotionNotifyFlags,
  normalizeTestStatus,
  isPromotionTestOpen,
  formatTierLabel,
  promoteAtForGrade
} = require('./vocabPromotionService');

const ROUND_SIZE = 10;
const PASS_CORRECT = 8;
const WINS_TO_PROMOTE = 2;
const LOSSES_TO_FAIL = 2;
const SPEED_LIMIT_SEC = 10;
const PRIOR_WRONG_RATIO = 0.3;
const SPELLING_SYLLABLE_MIN_LEN = 8;

const TYPE_COUNTS = {
  SPELLING_BUILD: 4,
  SYNONYM_ANTONYM: 3,
  SPEED_ATTACK: 3
};

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('Promotion Test requires Supabase.');
  return getSupabase();
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

function wordDef(w) {
  if (!w) return '';
  const L = w.levels || {};
  const basic = L.basic || {};
  return String(w.simple_definition || basic.intuitive_definition || '').trim();
}

function firstCleanListItem(arr, banWord) {
  const ban = String(banWord || '').trim().toLowerCase();
  const list = Array.isArray(arr) ? arr : [];
  for (let i = 0; i < list.length; i++) {
    const s = String(list[i] || '').trim();
    if (!s) continue;
    if (ban && s.toLowerCase() === ban) continue;
    return s;
  }
  return '';
}

function uniqueChoices(correct, wrongs, need) {
  const n = need || 4;
  const out = [];
  const seen = new Set();
  function add(v) {
    const s = String(v || '').trim();
    if (!s) return;
    const key = s.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  }
  add(correct);
  (wrongs || []).forEach(add);
  return out.slice(0, n);
}

function scrambleLetters(word) {
  const letters = String(word || '').split('');
  if (letters.length <= 1) return letters;
  let guard = 0;
  do {
    shuffleInPlace(letters);
    guard += 1;
  } while (letters.join('') === word && guard < 12);
  return letters;
}

function scrambleTiles(tiles) {
  const list = (tiles || []).slice();
  if (list.length <= 1) return list;
  let guard = 0;
  const original = list.join('\u0001');
  do {
    shuffleInPlace(list);
    guard += 1;
  } while (list.join('\u0001') === original && guard < 12);
  return list;
}

function lettersOnly(word) {
  return String(word || '').replace(/[^A-Za-z]/g, '');
}

/**
 * Lightweight English syllable/chunker for long spelling tiles (≥8 letters).
 * Prefers 2–4 letter blocks ending on a vowel (or vowel+consonant).
 */
function splitEnglishSyllables(word) {
  const w = lettersOnly(word).toLowerCase();
  if (!w) return [];
  if (w.length < SPELLING_SYLLABLE_MIN_LEN) return w.split('');
  const parts = [];
  let i = 0;
  while (i < w.length) {
    const left = w.length - i;
    if (left <= 4) {
      parts.push(w.slice(i));
      break;
    }
    let cut = 3;
    for (let len = 4; len >= 2; len--) {
      const slice = w.slice(i, i + len);
      if (/[aeiouy]$/i.test(slice) || /[aeiouy][^aeiouy]$/i.test(slice)) {
        cut = len;
        break;
      }
    }
    if (w.length - i - cut === 1) cut += 1;
    parts.push(w.slice(i, i + cut));
    i += cut;
  }
  return parts.filter(Boolean);
}

function buildSpellingTileSet(label) {
  const raw = lettersOnly(label);
  const lower = raw.toLowerCase();
  if (!lower) {
    return {
      firstLetter: '',
      tiles: [],
      tileMode: 'letter',
      wordLength: 0,
      speakWord: String(label || '').trim()
    };
  }
  const firstLetter = lower.charAt(0);
  let tiles;
  let tileMode;
  if (lower.length >= SPELLING_SYLLABLE_MIN_LEN) {
    const syllables = splitEnglishSyllables(lower);
    tiles = [];
    syllables.forEach(function (syl, i) {
      if (i === 0 && syl.charAt(0) === firstLetter) {
        const tail = syl.slice(1);
        if (tail) tiles.push(tail);
      } else {
        tiles.push(syl);
      }
    });
    tileMode = 'syllable';
  } else {
    tiles = lower.slice(1).split('');
    tileMode = 'letter';
  }
  return {
    firstLetter: firstLetter,
    tiles: scrambleTiles(tiles),
    tileMode: tileMode,
    wordLength: lower.length,
    speakWord: String(label || raw).trim()
  };
}

function exampleSentence(word) {
  if (!word) return '';
  if (word.cloze_question) return String(word.cloze_question).trim();
  const L = word.levels || {};
  const mid = L.intermediate || {};
  const examples = Array.isArray(mid.examples) ? mid.examples : [];
  if (examples.length) return String(examples[0] || '').trim();
  return '';
}

/**
 * Words the student has studied at (or near) current grade, with wrong bias.
 */
async function pickPromotionWords(studentId, gradeLevel, count) {
  const db = requireDb();
  const grade = Math.max(GRADE_MIN, Math.min(GRADE_MAX, Math.round(Number(gradeLevel) || 6)));
  const need = Math.max(count, ROUND_SIZE);

  const { data: progress, error: pErr } = await db
    .from('vocab_student_progress')
    .select('word_id, correct_count, wrong_count, last_result, box')
    .eq('tenant_id', require('./vocabTenant').getVocabTenantId())
    .eq('student_id', String(studentId));
  if (pErr) throw new Error(pErr.message);

  const progRows = progress || [];
  const wordIds = progRows.map(function (r) { return r.word_id; }).filter(Boolean);
  let studied = [];
  if (wordIds.length) {
    const { data: words, error: wErr } = await db
      .from('vocab_words')
      .select('*')
      .in('word_id', wordIds)
      .eq('active', true);
    if (wErr) throw new Error(wErr.message);
    studied = words || [];
  }

  const progById = {};
  progRows.forEach(function (r) { progById[r.word_id] = r; });

  function gradeDist(w) {
    return Math.abs((Number(w.grade_level) || grade) - grade);
  }

  // Prefer current-tier words (same grade), then nearby grades.
  studied.sort(function (a, b) {
    return gradeDist(a) - gradeDist(b);
  });

  const wrongFirst = studied.filter(function (w) {
    const p = progById[w.word_id];
    return p && (Number(p.wrong_count) || 0) > 0;
  });
  const rest = studied.filter(function (w) {
    const p = progById[w.word_id];
    return !(p && (Number(p.wrong_count) || 0) > 0);
  });

  const wrongNeed = Math.round(need * PRIOR_WRONG_RATIO);
  const picked = [];
  const used = new Set();

  function takeFrom(list, n) {
    shuffleInPlace(list.slice()).forEach(function (w) {
      if (picked.length >= n) return;
      if (used.has(w.word_id)) return;
      used.add(w.word_id);
      picked.push(w);
    });
  }

  takeFrom(wrongFirst, Math.min(wrongNeed, need));
  takeFrom(rest, need);

  if (picked.length < need) {
    const { data: bank, error: bErr } = await db
      .from('vocab_words')
      .select('*')
      .eq('active', true)
      .eq('grade_level', grade)
      .limit(80);
    if (bErr) throw new Error(bErr.message);
    takeFrom(bank || [], need);
  }

  if (picked.length < need) {
    const { data: bank2, error: b2 } = await db
      .from('vocab_words')
      .select('*')
      .eq('active', true)
      .gte('grade_level', Math.max(GRADE_MIN, grade - 1))
      .lte('grade_level', Math.min(GRADE_MAX, grade + 1))
      .limit(120);
    if (b2) throw new Error(b2.message);
    takeFrom(bank2 || [], need);
  }

  if (picked.length < ROUND_SIZE) {
    throw new Error('Not enough words in your tier bank for a Promotion Test yet. Study a few more sets first.');
  }

  return shuffleInPlace(picked).slice(0, need);
}

function buildSpellingQuestion(word, qIndex) {
  const label = String(word.word || '').trim();
  const def = wordDef(word);
  const ko = String(word.korean_meaning || '').trim();
  const tileSet = buildSpellingTileSet(label);
  let prompt = 'Spell this word';
  if (def && ko) prompt = def + '\n🇰🇷 ' + ko;
  else if (def) prompt = 'Spell the word that means:\n' + def;
  else if (ko) prompt = 'Spell the word for:\n' + ko;
  return {
    id: 'q' + qIndex,
    type: 'SPELLING_BUILD',
    wordId: word.word_id,
    prompt: prompt,
    firstLetter: tileSet.firstLetter,
    tiles: tileSet.tiles,
    tileMode: tileSet.tileMode,
    wordLength: tileSet.wordLength || label.length,
    speakWord: tileSet.speakWord || label,
    _correct: label
  };
}

function buildSynAntQuestion(word, pool, qIndex) {
  const syn = firstCleanListItem(word.synonyms, word.word);
  const ant = firstCleanListItem(word.antonyms, word.word);
  let mode = 'synonym';
  if (syn && ant) mode = Math.random() < 0.5 ? 'synonym' : 'antonym';
  else if (ant && !syn) mode = 'antonym';
  else if (!syn && !ant) {
    // Fallback: meaning MC under SYNONYM_ANTONYM (not SPEED_ATTACK).
    return buildMeaningFallbackQuestion(word, pool, qIndex);
  }

  const correct = mode === 'synonym' ? syn : ant;
  const ctx = exampleSentence(word);
  const prompt = mode === 'synonym'
    ? ('Which word is a SYNONYM (same meaning) of “' + word.word + '”?' +
      (ctx ? '\n\nContext: ' + ctx : ''))
    : ('Which word is an ANTONYM (opposite) of “' + word.word + '”?' +
      (ctx ? '\n\nContext: ' + ctx : ''));

  const trap = mode === 'synonym' ? ant : syn;
  const wrongs = pool
    .filter(function (w) { return w.word_id !== word.word_id; })
    .map(function (w) { return String(w.word || '').trim(); })
    .filter(Boolean);
  if (trap) wrongs.unshift(trap);

  return {
    id: 'q' + qIndex,
    type: 'SYNONYM_ANTONYM',
    mode: mode,
    wordId: word.word_id,
    stemWord: String(word.word || ''),
    prompt: prompt,
    choices: shuffleInPlace(uniqueChoices(correct, wrongs, 4)),
    _correct: correct
  };
}

function buildMeaningFallbackQuestion(word, pool, qIndex) {
  const def = wordDef(word) || String(word.word || '');
  const wrongs = pool
    .filter(function (w) { return w.word_id !== word.word_id; })
    .map(wordDef)
    .filter(Boolean);
  return {
    id: 'q' + qIndex,
    type: 'SYNONYM_ANTONYM',
    mode: 'meaning',
    wordId: word.word_id,
    stemWord: String(word.word || ''),
    prompt: 'What does “' + word.word + '” mean?',
    choices: shuffleInPlace(uniqueChoices(def, wrongs, 4)),
    _correct: def
  };
}

/** SPEED_ATTACK: O/X only — English word + one English definition, 10s. */
function buildSpeedQuestion(word, pool, qIndex) {
  const stem = String(word.word || '').trim();
  const trueDef = wordDef(word) || stem;
  const wrongDefs = pool
    .filter(function (w) { return w.word_id !== word.word_id; })
    .map(wordDef)
    .filter(function (d) {
      return d && d.toLowerCase() !== trueDef.toLowerCase();
    });
  const truth = Math.random() < 0.5 || !wrongDefs.length;
  const displayDef = truth
    ? trueDef
    : wrongDefs[Math.floor(Math.random() * wrongDefs.length)];
  return {
    id: 'q' + qIndex,
    type: 'SPEED_ATTACK',
    wordId: word.word_id,
    stemWord: stem,
    displayDef: displayDef,
    prompt: 'Does this match?\n' + stem + '\n= ' + displayDef,
    choices: ['O', 'X'],
    timeLimitSec: SPEED_LIMIT_SEC,
    speakWord: stem,
    _correct: truth ? 'O' : 'X'
  };
}

function buildRoundQuestions(words) {
  const pool = words.slice();
  const schedule = [];
  Object.keys(TYPE_COUNTS).forEach(function (type) {
    for (let i = 0; i < TYPE_COUNTS[type]; i++) schedule.push(type);
  });
  shuffleInPlace(schedule);

  const usedIds = new Set();
  const questions = [];
  let wi = 0;

  function nextWord(preferSynAnt) {
    let tries = 0;
    while (tries < pool.length * 2) {
      const w = pool[wi % pool.length];
      wi += 1;
      tries += 1;
      if (!w || usedIds.has(w.word_id)) continue;
      if (preferSynAnt) {
        const has = firstCleanListItem(w.synonyms, w.word) || firstCleanListItem(w.antonyms, w.word);
        if (!has && tries < pool.length) continue;
      }
      usedIds.add(w.word_id);
      return w;
    }
    return pool[0];
  }

  schedule.forEach(function (type, idx) {
    if (type === 'SPELLING_BUILD') {
      questions.push(buildSpellingQuestion(nextWord(false), idx + 1));
    } else if (type === 'SYNONYM_ANTONYM') {
      questions.push(buildSynAntQuestion(nextWord(true), pool, idx + 1));
    } else {
      questions.push(buildSpeedQuestion(nextWord(false), pool, idx + 1));
    }
  });

  return questions;
}

const READING_ITEMS_PER_ROUND = 3;

/** English Booster: 3 short-passage reading items (graded by option text like other choice items). */
async function buildReadingPromoQuestions(studentId, state, n) {
  const reading = require('./readingLearningService');
  const grade = reading.contentGradeFor(reading.readingLevelOf(state));
  const ids = await reading.pickPassageIds(studentId, grade, 'SHORT', n);
  if (ids.length < n) return [];
  const loaded = await reading.loadPassagesWithQuestions(ids);
  const out = [];
  ids.forEach(function (pid, i) {
    const p = loaded.passages.find(function (x) { return x.id === pid; });
    const q = loaded.questions.find(function (x) { return x.passage_id === pid; });
    if (!p || !q || !Array.isArray(q.options)) return;
    const correct = String(q.options[q.correct_index] || '');
    out.push({
      id: 'r' + (i + 1),
      type: 'READING',
      prompt: q.prompt,
      choices: shuffleInPlace(q.options.map(String)),
      passage: { title: p.title, genre: p.genre, text: p.content_text },
      _correct: correct
    });
  });
  return out.length === n ? out : [];
}

async function roundQuestionsFor(studentId, state, words) {
  const vocabQs = buildRoundQuestions(words);
  let readingQs = [];
  try {
    const settings = state.class_id
      ? await require('./vocabLearningService').getClassSettings(state.class_id)
      : null;
    if (settings && settings.reading_enabled) {
      readingQs = await buildReadingPromoQuestions(studentId, state, READING_ITEMS_PER_ROUND);
    }
  } catch (e) {
    console.error('promotion reading items', e.message || e);
  }
  if (!readingQs.length) return vocabQs;
  return shuffleInPlace(vocabQs.slice(0, ROUND_SIZE - readingQs.length).concat(readingQs));
}

function sanitizeQuestion(q) {
  const out = {
    id: q.id,
    type: q.type,
    wordId: q.wordId,
    prompt: q.prompt
  };
  if (q.tiles) out.tiles = q.tiles;
  if (q.firstLetter) out.firstLetter = q.firstLetter;
  if (q.tileMode) out.tileMode = q.tileMode;
  if (q.wordLength != null) out.wordLength = q.wordLength;
  if (q.speakWord) out.speakWord = q.speakWord;
  if (q.choices) out.choices = q.choices;
  if (q.mode) out.mode = q.mode;
  if (q.stemWord) out.stemWord = q.stemWord;
  if (q.displayDef) out.displayDef = q.displayDef;
  if (q.displayKo) out.displayKo = q.displayKo;
  if (q.timeLimitSec) out.timeLimitSec = q.timeLimitSec;
  if (q.passage) out.passage = q.passage;
  return out;
}

function gradeAnswer(question, answer) {
  if (!question) return false;
  if (question.type === 'SPEED_ATTACK' && answer && answer.timedOut) return false;
  const correct = String(question._correct || '').trim().toLowerCase();
  const given = String(
    (answer && (answer.value != null ? answer.value : answer.answer)) || ''
  ).trim().toLowerCase();
  if (!correct || !given) return false;
  if (question.type === 'SPEED_ATTACK' && answer && answer.elapsedMs != null) {
    if (Number(answer.elapsedMs) > (SPEED_LIMIT_SEC * 1000 + 1500)) return false;
  }
  if (question.type === 'SPELLING_BUILD') {
    return lettersOnly(given).toLowerCase() === lettersOnly(correct).toLowerCase();
  }
  return given === correct;
}

async function getStudentDisplayName(studentId) {
  return require('./vocabLearnerDirectory').learnerName(studentId);
}

function promotionTestSnapshot(state) {
  const grade = clampLadderGrade(state.grade_level || 6);
  const tierName = state.tier_name || tierForGrade(grade).name;
  const status = normalizeTestStatus(state.promotion_test_status);
  const promoteAt = promoteAtForGrade(grade);
  return {
    promotionTestStatus: status,
    testWins: Math.max(0, Math.round(Number(state.test_wins) || 0)),
    testLosses: Math.max(0, Math.round(Number(state.test_losses) || 0)),
    promotionScore: Number(state.promotion_score) || 0,
    promotionScoreMax: promoteAt,
    gradeLevel: grade,
    tierName: tierName,
    tierLabel: formatTierLabel(tierName, state.promotion_score),
    nextTierName: usesPromotionTest(grade) ? tierForGrade(grade + 1).name : null,
    shieldCount: Math.max(0, Math.round(Number(state.promotion_shield_count) || 0)),
    failReentryScore: FAIL_REENTRY_SCORE,
    passCorrectNeeded: PASS_CORRECT,
    roundSize: ROUND_SIZE,
    winsToPromote: WINS_TO_PROMOTE,
    lossesToFail: LOSSES_TO_FAIL
  };
}

async function getPromotionTestStatus(studentId) {
  const state = await readState(studentId);
  if (!state || !state.placement_at) {
    return { ok: false, reason: 'not_placed', promotionTestStatus: PROMOTION_TEST_STATUS.LOCKED };
  }
  const name = await getStudentDisplayName(studentId);
  const snap = promotionTestSnapshot(state);
  return Object.assign({ ok: true, studentName: name }, snap, {
    notifyUnlock: !!state.promotion_test_notify_unlock,
    notifyRetry: !!state.promotion_test_notify_retry
  });
}

async function ackPromotionNotifications(studentId, body) {
  body = body || {};
  const unlock = !!(body.unlock || body.all || (!body.unlock && !body.retry));
  const retry = !!(body.retry || body.all || (!body.unlock && !body.retry));
  await clearPromotionNotifyFlags(studentId, { unlock: unlock, retry: retry });
  return getPromotionTestStatus(studentId);
}

/**
 * Start or resume Promotion Test; create next round questions.
 */
async function startPromotionRound(studentId) {
  const state = await readState(studentId);
  if (!state || !state.placement_at) {
    const err = new Error('Finish Placement before the Promotion Test.');
    err.code = 'PLACEMENT_REQUIRED';
    throw err;
  }
  const grade = clampLadderGrade(state.grade_level || 6);
  if (!usesPromotionTest(grade)) {
    const err = new Error(
      grade >= 12
        ? 'Legend and hidden tiers promote by XP only — no Promotion Test.'
        : 'You are already at the top tier.'
    );
    err.code = 'MAX_TIER';
    throw err;
  }

  let status = normalizeTestStatus(state.promotion_test_status);
  let wins = Math.max(0, Math.round(Number(state.test_wins) || 0));
  let losses = Math.max(0, Math.round(Number(state.test_losses) || 0));
  const score = Number(state.promotion_score) || 0;
  const promoteAt = promoteAtForGrade(grade);

  if (status === PROMOTION_TEST_STATUS.LOCKED) {
    if (score < promoteAt) {
      const err = new Error('Reach ' + promoteAt + ' promotion points to unlock the Promotion Test.');
      err.code = 'NOT_READY';
      throw err;
    }
    status = PROMOTION_TEST_STATUS.AVAILABLE;
  }

  if (wins >= WINS_TO_PROMOTE || losses >= LOSSES_TO_FAIL) {
    wins = 0;
    losses = 0;
  }

  const db = requireDb();
  // Reuse active unsubmitted round if present.
  const { data: existing } = await db
    .from('vocab_promotion_test_rounds')
    .select('*')
    .eq('tenant_id', require('./vocabTenant').getVocabTenantId())
    .eq('student_id', String(studentId))
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing && existing.questions) {
    const qs = existing.questions;
    return {
      ok: true,
      resumed: true,
      roundId: existing.id,
      roundNumber: existing.round_number,
      wins: wins,
      losses: losses,
      questions: qs.map(sanitizeQuestion),
      board: buildBoard(wins, losses, existing.round_number),
      meta: promotionTestSnapshot(Object.assign({}, state, {
        promotion_test_status: PROMOTION_TEST_STATUS.IN_PROGRESS,
        test_wins: wins,
        test_losses: losses
      }))
    };
  }

  const roundNumber = wins + losses + 1;
  const words = await pickPromotionWords(studentId, grade, ROUND_SIZE + 6);
  const questions = await roundQuestionsFor(studentId, state, words);
  const tierName = state.tier_name || tierForGrade(grade).name;

  const { data: row, error } = await db.from('vocab_promotion_test_rounds').insert({
    tenant_id: require('./vocabTenant').getVocabTenantId(),
    student_id: String(studentId),
    round_number: roundNumber,
    wins_before: wins,
    losses_before: losses,
    grade_level: grade,
    tier_name: tierName,
    questions: questions,
    status: 'active'
  }).select('id').single();
  if (error) throw new Error(error.message);

  await writeStatePatch(studentId, {
    promotion_test_status: PROMOTION_TEST_STATUS.IN_PROGRESS,
    test_wins: wins,
    test_losses: losses,
    promotion_score: promoteAtForGrade(grade),
    last_active_at: new Date().toISOString()
  });

  return {
    ok: true,
    resumed: false,
    roundId: row.id,
    roundNumber: roundNumber,
    wins: wins,
    losses: losses,
    questions: questions.map(sanitizeQuestion),
    board: buildBoard(wins, losses, roundNumber),
    meta: promotionTestSnapshot(Object.assign({}, state, {
      promotion_test_status: PROMOTION_TEST_STATUS.IN_PROGRESS,
      test_wins: wins,
      test_losses: losses,
      promotion_score: promoteAtForGrade(grade)
    }))
  };
}

function buildBoard(wins, losses, currentRound) {
  const rounds = [];
  for (let i = 1; i <= 3; i++) {
    let result = 'pending';
    if (i < currentRound) {
      // Reconstruct rough W/L order: first `wins+losses` decided rounds.
      // We don't store per-round history on state; mark earlier as done generically.
      result = 'done';
    } else if (i === currentRound) {
      result = 'active';
    }
    rounds.push({ round: i, result: result });
  }
  return {
    wins: wins,
    losses: losses,
    currentRound: currentRound,
    rounds: rounds,
    label: 'BO3 · First to 2 round wins'
  };
}

/**
 * Submit one round of answers; resolve BO3 outcome.
 */
async function submitPromotionRound(studentId, body) {
  body = body || {};
  const roundId = String(body.roundId || '').trim();
  const answers = Array.isArray(body.answers) ? body.answers : [];
  if (!roundId) throw new Error('roundId required');

  const db = requireDb();
  const { data: round, error } = await db
    .from('vocab_promotion_test_rounds')
    .select('*')
    .eq('id', roundId)
    .eq('student_id', String(studentId))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!round) throw new Error('Round not found');
  if (round.status !== 'active') {
    const err = new Error('This round was already submitted.');
    err.code = 'ALREADY_SUBMITTED';
    throw err;
  }

  const questions = Array.isArray(round.questions) ? round.questions : [];
  const answerById = {};
  answers.forEach(function (a) {
    if (a && a.id) answerById[String(a.id)] = a;
  });

  let correctCount = 0;
  const graded = questions.map(function (q) {
    const a = answerById[String(q.id)] || {};
    const ok = gradeAnswer(q, a);
    if (ok) correctCount += 1;
    return {
      id: q.id,
      type: q.type,
      correct: ok,
      given: a.value != null ? a.value : a.answer,
      expected: q._correct
    };
  });

  const passed = correctCount >= PASS_CORRECT;
  let wins = Math.max(0, Math.round(Number(round.wins_before) || 0));
  let losses = Math.max(0, Math.round(Number(round.losses_before) || 0));
  if (passed) wins += 1;
  else losses += 1;

  const state = await readState(studentId);
  const tierName = (state && state.tier_name) || round.tier_name || 'Unknown';

  console.log(
    '[Promotion Test] User: ' + studentId +
    ' | Current Tier: ' + tierName +
    ' | Round: ' + round.round_number +
    ' | Result: ' + (passed ? 'Pass' : 'Fail') +
    ' (' + correctCount + '/' + ROUND_SIZE + ')' +
    ' | Wins: ' + wins + ', Losses: ' + losses
  );

  await db.from('vocab_promotion_test_rounds').update({
    answers: graded,
    correct_count: correctCount,
    passed: passed,
    status: 'submitted',
    submitted_at: new Date().toISOString()
  }).eq('id', roundId);

  await writeStatePatch(studentId, {
    test_wins: wins,
    test_losses: losses,
    promotion_test_status: PROMOTION_TEST_STATUS.IN_PROGRESS,
    last_active_at: new Date().toISOString()
  });

  const roundResult = {
    ok: true,
    roundNumber: round.round_number,
    correctCount: correctCount,
    total: ROUND_SIZE,
    passed: passed,
    wins: wins,
    losses: losses,
    roundCleared: passed,
    final: null,
    promote: null,
    fail: null,
    board: buildBoard(wins, losses, Math.min(3, wins + losses + 1))
  };

  if (wins >= WINS_TO_PROMOTE) {
    const promote = await applyPromotionTestPass(studentId, state);
    roundResult.final = 'PASSED';
    roundResult.promote = promote;
    roundResult.message = 'New tier unlocked! You earned 3 promotion shields.';
    roundResult.shieldGranted = SHIELD_SETS_ON_PROMOTE;
    try {
      const { notifyVocabPromotion } = require('./vocabMessengerNotify');
      await notifyVocabPromotion({
        studentId: studentId,
        classId: state && state.class_id,
        fromTier: promote.fromTier,
        toTier: promote.toTier,
        correctCount: correctCount,
        totalCount: ROUND_SIZE,
        wins: wins,
        losses: losses,
        shieldCount: promote.shieldCount
      });
    } catch (e) {
      console.error('vocab messenger promote', e.message || e);
    }
    try {
      const awarded = await require('./vocabEngagementService').awardBadges(studentId, { promotionPassed: true });
      roundResult.newBadges = awarded.newBadges || [];
    } catch (e) {
      console.error('awardBadges promote', e.message || e);
    }
    return roundResult;
  }

  if (losses >= LOSSES_TO_FAIL) {
    const fail = await applyPromotionTestFail(studentId, state);
    roundResult.final = 'FAILED';
    roundResult.fail = fail;
    roundResult.message =
      'Promotion failed. Score restored to ' + FAIL_REENTRY_SCORE + ' in ' + tierName + '.';
    roundResult.retryHint =
      'Review missed words in your ' + tierName + ' bank to refill points, then retry!';
    try {
      const { notifyVocabPromotionTestFail } = require('./vocabMessengerNotify');
      await notifyVocabPromotionTestFail({
        studentId: studentId,
        classId: state && state.class_id,
        tierName: tierName,
        correctCount: correctCount,
        totalCount: ROUND_SIZE,
        wins: wins,
        losses: losses,
        promotionScore: fail && fail.promotionScore
      });
    } catch (e) {
      console.error('vocab messenger promote fail', e.message || e);
    }
    return roundResult;
  }

  roundResult.message = passed
    ? 'ROUND CLEAR! ⚔️ (+1 win)'
    : 'ROUND FAILED 💔 — You can still turn it around next round.';
  roundResult.canContinue = true;
  return roundResult;
}

module.exports = {
  ROUND_SIZE,
  PASS_CORRECT,
  WINS_TO_PROMOTE,
  LOSSES_TO_FAIL,
  SPEED_LIMIT_SEC,
  TYPE_COUNTS,
  getPromotionTestStatus,
  ackPromotionNotifications,
  startPromotionRound,
  submitPromotionRound,
  promotionTestSnapshot
};
