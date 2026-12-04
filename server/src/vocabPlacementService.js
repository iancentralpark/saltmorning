/**
 * Vocab Placement + AI Deep-Dive.
 * Adaptive Test: ability moves only by Item Grade (via next-item pick) +
 * correct/incorrect with variable step size. Question type never affects score —
 * types are ability-weighted mix only.
 */
const { isGeminiConfigured, askGemini, formatGeminiClientError } = require('./geminiService');

const TIER_BANDS = [
  { id: 1, name: 'Rookie', gradeLevel: 1, label: 'Grade 1' },
  { id: 2, name: 'Iron', gradeLevel: 2, label: 'Grade 2' },
  { id: 3, name: 'Bronze', gradeLevel: 3, label: 'Grade 3' },
  { id: 4, name: 'Silver', gradeLevel: 4, label: 'Grade 4' },
  { id: 5, name: 'Gold', gradeLevel: 5, label: 'Grade 5' },
  { id: 6, name: 'Platinum', gradeLevel: 6, label: 'Grade 6' },
  { id: 7, name: 'Emerald', gradeLevel: 7, label: 'Grade 7' },
  { id: 8, name: 'Diamond', gradeLevel: 8, label: 'Grade 8' },
  { id: 9, name: 'Ascendant', gradeLevel: 9, label: 'Grade 9' },
  { id: 10, name: 'Master', gradeLevel: 10, label: 'Grade 10' },
  { id: 11, name: 'Grandmaster', gradeLevel: 11, label: 'Grade 11' },
  { id: 12, name: 'Legend', gradeLevel: 12, label: 'Grade 12' },
  // Hidden prestige ladder (XP-only; no promotion test). Words from Ascendant–Legend pool.
  { id: 13, name: 'Mythical', gradeLevel: 13, label: 'Hidden 1', hidden: true },
  { id: 14, name: 'Eternal', gradeLevel: 14, label: 'Hidden 2', hidden: true },
  { id: 15, name: 'Transcendent', gradeLevel: 15, label: 'Hidden 3', hidden: true },
  { id: 16, name: 'Singularity', gradeLevel: 16, label: 'Hidden 4', hidden: true },
  { id: 17, name: 'Omega', gradeLevel: 17, label: 'Hidden 5', hidden: true }
];

const GRADE_MIN = 1;
/** Word-bank / placement ceiling (Legend). */
const CONTENT_GRADE_MAX = 12;
/** Last standard tier before hidden XP ladder (= Legend). */
const STANDARD_TIER_MAX = 12;
/** Full student ladder ceiling (Omega). */
const LADDER_GRADE_MAX = 17;
/** Ascendant→Legend content pool for hidden (post-Legend) tiers. */
const HIDDEN_CONTENT_CYCLE_START = 9;
const HIDDEN_CONTENT_CYCLE_LEN = 4;
/** @deprecated Prefer CONTENT_GRADE_MAX for words; LADDER_GRADE_MAX for ranks. */
const GRADE_MAX = CONTENT_GRADE_MAX;
/** @deprecated use PLACEMENT_MAX */
const PLACEMENT_QUESTION_COUNT = 18;
const PLACEMENT_MIN = 12;
const PLACEMENT_MAX = 18;
/** Early-stop: last N abilities' population SD ≤ threshold (after min questions) */
const PLACEMENT_STABLE_WINDOW = 5;
const PLACEMENT_STABLE_SD = 0.3;
const DEFAULT_PLACEMENT_START = 4;

/** Soft widen when exact Math.round(ability) grade has few words */
const PLACEMENT_PICK_RADIUS = 1;

/**
 * Spelling in the product mix = whichWord (definition → pick the word).
 * Polysemy/Sense = secondaryMeaning + senseCloze.
 */
const PLACEMENT_ALL_TYPES = [
  'meaning',
  'sentence',
  'whichWord',
  'synonym',
  'antonym',
  'secondaryMeaning',
  'senseCloze'
];

/** @deprecated scoring no longer uses easy/hard; kept for callers / labels */
const PLACEMENT_EASY_TYPES = { meaning: 1, whichWord: 1 };
const PLACEMENT_HARD_TYPES = { synonym: 1, antonym: 1, secondaryMeaning: 1, senseCloze: 1 };

/**
 * Ability-band type mix. Weights sum to 100.
 * Spelling → whichWord; Synonym/Antonym split evenly; Polysemy/Sense split evenly.
 */
function placementTypeWeights(abilityGrade) {
  const a = Number(abilityGrade);
  const ability = Number.isFinite(a) ? a : DEFAULT_PLACEMENT_START;
  if (ability < 5) {
    // Meaning 50%, Sentence 30%, Spelling 20%
    return {
      meaning: 50,
      sentence: 30,
      whichWord: 20
    };
  }
  if (ability < 8) {
    // Syn/Ant 40%, Spelling 30%, Sentence 20%, Meaning 10%
    return {
      synonym: 20,
      antonym: 20,
      whichWord: 30,
      sentence: 20,
      meaning: 10
    };
  }
  // Syn/Ant 40%, Polysemy/Sense 40%, Spelling 20% — Meaning banned
  return {
    synonym: 20,
    antonym: 20,
    secondaryMeaning: 20,
    senseCloze: 20,
    whichWord: 20
  };
}

function pickWeightedPlacementType(abilityGrade, rng) {
  const weights = placementTypeWeights(abilityGrade);
  const entries = Object.keys(weights).map(function (k) {
    return { type: k, w: Math.max(0, Number(weights[k]) || 0) };
  }).filter(function (e) { return e.w > 0; });
  const total = entries.reduce(function (s, e) { return s + e.w; }, 0);
  if (!total) return 'meaning';

  let r = (typeof rng === 'function' ? rng() : Math.random()) * total;
  for (let i = 0; i < entries.length; i++) {
    r -= entries[i].w;
    if (r <= 0) return entries[i].type;
  }
  return entries[entries.length - 1].type;
}

function isHardPlacementType(type) {
  return !!PLACEMENT_HARD_TYPES[String(type || '')];
}

function isEasyPlacementType(type) {
  return !!PLACEMENT_EASY_TYPES[String(type || '')];
}

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function normalizeSchoolGrade(raw) {
  if (raw == null || raw === '') return null;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < GRADE_MIN || n > GRADE_MAX) return null;
  return n;
}

function placementStartAbility(raw) {
  return normalizeSchoolGrade(raw) != null
    ? normalizeSchoolGrade(raw)
    : DEFAULT_PLACEMENT_START;
}

function clampLadderGrade(grade) {
  return clamp(Math.round(Number(grade) || GRADE_MIN), GRADE_MIN, LADDER_GRADE_MAX);
}

function clampContentGrade(grade) {
  return clamp(Math.round(Number(grade) || GRADE_MIN), GRADE_MIN, CONTENT_GRADE_MAX);
}

function tierForGrade(grade) {
  const g = clampLadderGrade(grade);
  return TIER_BANDS[g - 1] || TIER_BANDS[0];
}

/**
 * Map student ladder grade → primary vocab_words.grade_level for standard tiers.
 * Hidden tiers draw from the full Ascendant–Legend pool (see contentGradeBandForLadderGrade).
 */
function contentGradeForLadderGrade(ladderGrade) {
  return clampContentGrade(ladderGrade);
}

/** Inclusive grade band used when picking words for this ladder grade. */
function contentGradeBandForLadderGrade(ladderGrade) {
  const g = Math.round(Number(ladderGrade) || GRADE_MIN);
  if (isHiddenLadderGrade(g)) {
    return {
      min: HIDDEN_CONTENT_CYCLE_START,
      max: CONTENT_GRADE_MAX,
      grades: [9, 10, 11, 12]
    };
  }
  const one = clampContentGrade(g);
  return { min: one, max: one, grades: [one] };
}

function isHiddenLadderGrade(grade) {
  return clampLadderGrade(grade) > STANDARD_TIER_MAX;
}

/** Promotion Test only while climbing toward Legend (grades 1–11). */
function usesPromotionTest(grade) {
  return clampLadderGrade(grade) < STANDARD_TIER_MAX;
}

/** Legend+ advances by XP only (no BO3 test). */
function usesAutoXpPromote(grade) {
  return clampLadderGrade(grade) >= STANDARD_TIER_MAX;
}

function readItemGrade(item) {
  const raw = item && (item.frequencyLevel != null ? item.frequencyLevel : item.targetGrade);
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Variable step by 1-based question number.
 * Q1–4: ±1.2 | Q5–10: ±0.6 | Q11–18: ±0.25
 */
function stepSizeForQuestion(questionNumber) {
  const n = Math.max(1, Math.round(Number(questionNumber) || 1));
  if (n <= 4) return 1.2;
  if (n <= 10) return 0.6;
  return 0.25;
}

/** Normalize 0-based questionIndex → 1-based question number */
function questionNumberFromItem(item) {
  if (item && item.questionNumber != null && Number.isFinite(Number(item.questionNumber))) {
    return Math.max(1, Math.round(Number(item.questionNumber)));
  }
  if (item && item.questionIndex != null && Number.isFinite(Number(item.questionIndex))) {
    return Math.max(1, Math.round(Number(item.questionIndex)) + 1);
  }
  return 1;
}

function formatPlacementLog(detail) {
  const q = detail.questionNumber;
  const g = detail.itemGrade != null ? detail.itemGrade : '?';
  const ox = detail.correct ? 'O' : 'X';
  const stepSigned = detail.delta >= 0 ? ('+' + detail.delta) : String(detail.delta);
  return '[Q' + q + '] 난이도: Grade ' + g + ' | 정답여부: ' + ox +
    ' | ability: ' + detail.prev + ' -> ' + detail.ability + ' (Step: ' + stepSigned + ')';
}

/**
 * Adaptive ability update after one item.
 * Only correct/incorrect + question-index step size.
 * No type multipliers, no soft-miss, no overshoot softening.
 */
function updateAbilityDetailed(abilityGrade, item) {
  const prev = clamp(Number(abilityGrade) || DEFAULT_PLACEMENT_START, GRADE_MIN - 0.5, GRADE_MAX + 0.5);
  const correct = !!(item && item.correct);
  const itemGrade = readItemGrade(item);
  const questionNumber = questionNumberFromItem(item);
  const step = stepSizeForQuestion(questionNumber);
  const qType = item && (item.questionType || item.type) || '';

  let delta = correct ? step : -step;
  delta = Math.round(delta * 100) / 100;
  const ability = clamp(Math.round((prev + delta) * 100) / 100, GRADE_MIN - 0.5, GRADE_MAX + 0.5);
  return {
    ability: ability,
    prev: prev,
    step: step,
    delta: delta,
    correct: correct,
    itemGrade: itemGrade,
    questionNumber: questionNumber,
    questionType: qType || null,
    hardType: isHardPlacementType(qType)
  };
}

function updateAbility(abilityGrade, item) {
  return updateAbilityDetailed(abilityGrade, item).ability;
}

/**
 * Next item target = Math.round(ability).
 */
function nextTargetFreq(abilityGrade) {
  const ability = Number(abilityGrade);
  const base = Number.isFinite(ability) ? ability : DEFAULT_PLACEMENT_START;
  return clamp(Math.round(base), GRADE_MIN, GRADE_MAX);
}

/** Population standard deviation */
function populationStdDev(values) {
  const arr = (Array.isArray(values) ? values : [])
    .map(Number)
    .filter(function (n) { return Number.isFinite(n); });
  if (arr.length < 2) return Infinity;
  const mean = arr.reduce(function (s, x) { return s + x; }, 0) / arr.length;
  const variance = arr.reduce(function (s, x) {
    const d = x - mean;
    return s + d * d;
  }, 0) / arr.length;
  return Math.sqrt(variance);
}

/**
 * Stop at max, or after min questions when last 5 abilities' SD ≤ 0.3.
 */
function shouldStopPlacement(abilityTrail) {
  const n = Array.isArray(abilityTrail) ? abilityTrail.length : 0;
  if (n >= PLACEMENT_MAX) return true;
  if (n < PLACEMENT_MIN) return false;
  const window = abilityTrail.slice(-PLACEMENT_STABLE_WINDOW);
  if (window.length < PLACEMENT_STABLE_WINDOW) return false;
  return populationStdDev(window) <= PLACEMENT_STABLE_SD;
}

function scorePlacement(payload) {
  const answers = Array.isArray(payload && payload.answers) ? payload.answers : [];
  const startRaw = payload && (payload.startAbility != null ? payload.startAbility : payload.schoolGrade);
  const startAbility = placementStartAbility(startRaw);
  let ability = startAbility;
  const trail = [];

  for (let i = 0; i < answers.length; i++) {
    const ans = Object.assign({}, answers[i], {
      questionIndex: answers[i] && answers[i].questionIndex != null
        ? answers[i].questionIndex
        : i
    });
    const detail = updateAbilityDetailed(ability, ans);
    ability = detail.ability;
    console.log(formatPlacementLog(detail));
    trail.push({
      index: i,
      abilityGrade: ability,
      correct: detail.correct,
      step: detail.step,
      delta: detail.delta,
      itemGrade: detail.itemGrade
    });
  }

  const correctCount = answers.filter(function (a) { return a && a.correct; }).length;
  const accuracy = answers.length ? correctCount / answers.length : 0;
  const gradeLevel = clamp(Math.round(ability), GRADE_MIN, GRADE_MAX);
  const tier = tierForGrade(gradeLevel);

  return {
    ok: true,
    questionCount: answers.length || PLACEMENT_QUESTION_COUNT,
    correctCount: correctCount,
    accuracy: Math.round(accuracy * 1000) / 10,
    abilityGrade: ability,
    startAbility: startAbility,
    gradeLevel: gradeLevel,
    tier: tier,
    trail: trail,
    message: 'Start at Grade ' + gradeLevel + ' (' + tier.name + ').'
  };
}

function mockDeepDive(word, focus) {
  const w = String(word || 'this word');
  const f = String(focus || 'nuance');
  return {
    ok: true,
    source: 'mock',
    word: w,
    focus: f,
    explanation:
      'Think of "' + w + '" as a precise tool, not a decoration. ' +
      'Pay attention to the company it keeps — nearby verbs and prepositions usually reveal the intended sense. ' +
      'If two readings both fit, prefer the one that matches the tone of the paragraph (casual, academic, or technical).',
    examples: [
      'In a clear context: use "' + w + '" once, then paraphrase instead of repeating.',
      'Contrast pair: try swapping "' + w + '" with a near-synonym and hear which sentence still sounds natural.'
    ]
  };
}

/**
 * AI on-demand deep dive for a word card.
 */
async function deepDiveWord(opts) {
  opts = opts || {};
  const word = String(opts.word || '').trim();
  const partOfSpeech = String(opts.partOfSpeech || '').trim();
  const focus = String(opts.focus || 'nuance').trim() || 'nuance';
  const levelHint = String(opts.levelHint || '').trim();
  const studentLevel = String(opts.studentLevel || '').trim();

  if (!word) throw new Error('word is required.');

  if (!isGeminiConfigured()) {
    return mockDeepDive(word, focus);
  }

  const system =
    'You are a precise English vocabulary coach for students. ' +
    'Reply in clear English only (no other languages). ' +
    'Be concise: 2–4 short paragraphs max, then 2 example sentences. ' +
    'Focus on meaning, nuance, and natural use. Avoid fluff.';

  const user =
    'Word: ' + word + (partOfSpeech ? ' (' + partOfSpeech + ')' : '') + '\n' +
    'Focus: ' + focus + '\n' +
    (levelHint ? 'Card level context: ' + levelHint + '\n' : '') +
    (studentLevel ? 'Student tier: ' + studentLevel + '\n' : '') +
    'Explain the nuance or usage the student is stuck on. Then give exactly 2 natural example sentences.';

  try {
    const result = await askGemini(user, [], {
      model: process.env.VOCAB_DEEP_DIVE_MODEL || process.env.ENGLISH_BUDDY_MODEL || 'gemini-2.5-flash-lite',
      systemInstruction: system,
      temperature: 0.55,
      maxOutputTokens: 700
    });
    const text = String((result && (result.answer || result.text)) || '').trim();
    if (!text || (result && result.ok === false)) return mockDeepDive(word, focus);

    const examples = [];
    const lines = text.split(/\n+/);
    const body = [];
    lines.forEach(function (line) {
      const m = line.match(/^\s*(?:[-*]|\d+[.)])\s*(.+)$/);
      if (m && /[.!?]"?$/.test(m[1]) && examples.length < 2) {
        examples.push(m[1].trim());
      } else {
        body.push(line);
      }
    });

    return {
      ok: true,
      source: 'gemini',
      word: word,
      focus: focus,
      explanation: (body.join('\n').trim() || text).slice(0, 2500),
      examples: examples.slice(0, 2)
    };
  } catch (err) {
    console.error('deepDiveWord', formatGeminiClientError(err) || err.message || err);
    const fallback = mockDeepDive(word, focus);
    fallback.warning = 'AI temporarily unavailable; showing a structured fallback.';
    return fallback;
  }
}

function getPlacementMeta() {
  return {
    questionCount: PLACEMENT_QUESTION_COUNT,
    questionMin: PLACEMENT_MIN,
    questionMax: PLACEMENT_MAX,
    gradeMin: GRADE_MIN,
    gradeMax: CONTENT_GRADE_MAX,
    ladderGradeMax: LADDER_GRADE_MAX,
    pickRadius: PLACEMENT_PICK_RADIUS,
    stepSizes: { early: 1.2, mid: 0.6, late: 0.25 },
    earlyStop: {
      minQuestions: PLACEMENT_MIN,
      window: PLACEMENT_STABLE_WINDOW,
      maxStdDev: PLACEMENT_STABLE_SD
    },
    tiers: TIER_BANDS.filter(function (t) { return !t.hidden; }),
    // Intentionally omit hiddenTiers from public placement meta (spoilers).
    questionTypes: PLACEMENT_ALL_TYPES.slice(),
    typeWeightsByAbility: {
      below5: placementTypeWeights(4),
      from5: placementTypeWeights(5),
      from8: placementTypeWeights(8)
    },
    dbFree: false
  };
}

module.exports = {
  TIER_BANDS,
  GRADE_MIN,
  GRADE_MAX,
  CONTENT_GRADE_MAX,
  STANDARD_TIER_MAX,
  LADDER_GRADE_MAX,
  HIDDEN_CONTENT_CYCLE_START,
  HIDDEN_CONTENT_CYCLE_LEN,
  PLACEMENT_QUESTION_COUNT,
  PLACEMENT_MIN,
  PLACEMENT_MAX,
  PLACEMENT_STABLE_WINDOW,
  PLACEMENT_STABLE_SD,
  DEFAULT_PLACEMENT_START,
  PLACEMENT_PICK_RADIUS,
  PLACEMENT_ALL_TYPES,
  PLACEMENT_HARD_TYPES,
  PLACEMENT_EASY_TYPES,
  /** @deprecated soft pick radius only; kept for callers */
  MAX_ITEM_GRADE_DISTANCE: PLACEMENT_PICK_RADIUS,
  clamp,
  clampLadderGrade,
  clampContentGrade,
  tierForGrade,
  contentGradeForLadderGrade,
  contentGradeBandForLadderGrade,
  isHiddenLadderGrade,
  usesPromotionTest,
  usesAutoXpPromote,
  normalizeSchoolGrade,
  placementStartAbility,
  stepSizeForQuestion,
  updateAbility,
  updateAbilityDetailed,
  formatPlacementLog,
  nextTargetFreq,
  shouldStopPlacement,
  populationStdDev,
  scorePlacement,
  deepDiveWord,
  getPlacementMeta,
  placementTypeWeights,
  pickWeightedPlacementType,
  isHardPlacementType,
  isEasyPlacementType
};
