/**
 * Grammar Booster learning engine.
 * Session set: 1 grammar-point card + 3 OX + 3 SPOT_THE_ERROR + 4 SENTENCE_BUILDING.
 */
const crypto = require('crypto');
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
const {
  getGrammarTenantId,
  scopeGrammarTenant,
  normalizeTenantId
} = require('./grammarTenant');
const { normalizeConceptCard } = require('./grammarConceptCard');
const { getNode, conceptCardFromNode, sessionMixForStage } = require('./curriculumMatrix');

const GRADE_MIN = 1;
const GRADE_MAX = 12;
const SET_OX = 3;
const SET_SPOT = 3;
const SET_BUILD = 4;
const SET_TOTAL = SET_OX + SET_SPOT + SET_BUILD; // 10 quiz items
const PASS_THRESHOLD = 70;
const FEEDBACK_SECONDS = 3;
const DOLLAR_REWARD_PASS = 1;
const MAX_DAILY_QUEST_SETS = 3;

function requireDb() {
  if (!isSupabaseEnabled()) {
    throw new Error('Grammar Booster requires Supabase (SUPABASE_URL + service role).');
  }
  return getSupabase();
}

function clampGrade(n) {
  const g = Math.round(Number(n) || 1);
  return Math.max(GRADE_MIN, Math.min(GRADE_MAX, g));
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

function todayDateStr() {
  return new Date().toISOString().slice(0, 10);
}

function weekStartDateStr(d) {
  const date = d ? new Date(d) : new Date();
  const day = date.getUTCDay(); // 0 Sun
  const diff = day === 0 ? -6 : 1 - day; // Monday start
  date.setUTCDate(date.getUTCDate() + diff);
  return date.toISOString().slice(0, 10);
}

async function getOrCreateProgress(userId, classId, opts) {
  const db = requireDb();
  const tenantId = getGrammarTenantId();
  userId = String(userId);
  const { data: existing, error: readErr } = await scopeGrammarTenant(
    db.from('grammar_user_progress').select('*').eq('user_id', userId).maybeSingle()
  );
  if (readErr) throw new Error(readErr.message);
  if (existing) return existing;

  const grade = clampGrade(opts && opts.gradeLevel != null ? opts.gradeLevel : 1);
  const row = {
    user_id: userId,
    tenant_id: tenantId,
    class_id: classId ? String(classId) : null,
    current_grade_level: grade,
    promotion_score: 0,
    promotion_test_status: 'none',
    weekly_completed_count: 0,
    daily_completed_count: 0,
    placement_done: false,
    updated_at: new Date().toISOString()
  };
  const { data, error } = await db
    .from('grammar_user_progress')
    .upsert(row, { onConflict: 'tenant_id,user_id' })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return data;
}

function publicGrammarPoint(point) {
  const p = point || {};
  const concept = normalizeConceptCard(p.concept_card || null, p);
  const lessonId = p.node_id || p.id || p.lesson_id || 'gp_fallback';
  const matrixNode = getNode(lessonId);
  const matrixCard = matrixNode ? conceptCardFromNode(matrixNode) : null;
  const targetKeyword = String(
    (matrixCard && (matrixCard.target_keyword || matrixCard.keyword)) ||
    concept.keyword ||
    concept.target_keyword ||
    (matrixNode && matrixNode.topic_name) ||
    p.grammar_category ||
    'TOPIC'
  ).trim().toUpperCase();
  const ruleFormula = String(
    (matrixCard && matrixCard.rule_formula) ||
    concept.rule_formula ||
    concept.summary ||
    p.summary ||
    ''
  ).trim();
  return {
    id: lessonId,
    lesson_id: lessonId,
    node_id: lessonId,
    title: (matrixCard && matrixCard.catchy_title) || concept.catchy_title || p.title || "Today's grammar point",
    summary: ruleFormula || concept.summary || p.summary || '',
    grammar_category: p.grammar_category || 'general',
    grade_level: (matrixNode && matrixNode.grade_level) || p.grade_level || null,
    domain: p.domain || (matrixNode && matrixNode.domain) || null,
    spiral_stage: p.spiral_stage || (matrixNode && matrixNode.spiral_stage) || null,
    topic_name: (matrixNode && matrixNode.topic_name) || p.topic_name || null,
    sub_topic: concept.sub_topic || (matrixNode && matrixNode.sub_topic) || p.sub_topic || targetKeyword,
    target_keyword: targetKeyword,
    display_seconds: p.display_seconds || 3,
    concept_card: (function () {
      const merged = Object.assign({}, concept, matrixCard || {}, {
        keyword: targetKeyword,
        target_keyword: targetKeyword,
        topic_name: (matrixNode && matrixNode.topic_name) || concept.topic_name || null,
        sub_topic: (matrixNode && matrixNode.sub_topic) || concept.sub_topic || null,
        rule_formula: ruleFormula,
        explain: (matrixCard && matrixCard.explain) || concept.explain || '',
        why_bad: (matrixCard && matrixCard.why_bad) || concept.why_bad || '',
        grade_level: (matrixNode && matrixNode.grade_level) || p.grade_level || null,
        nickname: (matrixCard && (matrixCard.kid_title || matrixCard.nickname)) || concept.nickname,
        kid_title: (matrixCard && matrixCard.kid_title) || concept.kid_title || concept.nickname,
        catchy_title: (matrixCard && matrixCard.catchy_title) || concept.catchy_title,
        node_id: lessonId,
        domain: (matrixNode && matrixNode.domain) || concept.domain || null,
        domain_code: (matrixNode && matrixNode.domain_code) || concept.domain_code || null,
        bad_example: (matrixCard && matrixCard.bad_example) || concept.bad_example || '',
        good_example: (matrixCard && matrixCard.good_example) || concept.good_example || '',
        builder: (matrixCard && matrixCard.builder) || concept.builder || null,
        warmup: (matrixCard && matrixCard.warmup) || concept.warmup || null
      });
      try {
        const { buildStepperPlan } = require('./grammarStepperPlan');
        merged.stepper = buildStepperPlan(merged, lessonId, {
          domain_code: merged.domain_code,
          domain: merged.domain
        });
      } catch (_) {
        /* keep whatever concept already had */
      }
      return merged;
    })()
  };
}

function categorySlug(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[,()]+/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

/**
 * Lessons (= grammar_points) at this grade that have enough bound questions.
 */
async function listEligibleLessons(gradeLevel, minQuestions) {
  const db = requireDb();
  const grade = clampGrade(gradeLevel);
  const need = Math.max(1, Number(minQuestions) || SET_TOTAL);

  const { data: points, error } = await db
    .from('grammar_points')
    .select('*')
    .eq('active', true)
    .eq('grade_level', grade);
  if (error) throw new Error(error.message);
  const rows = points || [];
  if (!rows.length) return [];

  const eligible = [];
  for (let i = 0; i < rows.length; i++) {
    const point = rows[i];
    const nodeKey = point.node_id || point.id;
    let count = 0;
    let cErr = null;
    ({ count, error: cErr } = await db
      .from('grammar_questions')
      .select('id', { count: 'exact', head: true })
      .eq('active', true)
      .eq('node_id', nodeKey));
    if (cErr) throw new Error(cErr.message);
    if ((count || 0) < need) {
      ({ count, error: cErr } = await db
        .from('grammar_questions')
        .select('id', { count: 'exact', head: true })
        .eq('active', true)
        .eq('lesson_id', point.id));
      if (cErr) throw new Error(cErr.message);
    }
    if ((count || 0) >= need) eligible.push(point);
  }
  return eligible;
}

async function pickGrammarPoint(gradeLevel) {
  const grade = clampGrade(gradeLevel);
  let eligible = await listEligibleLessons(grade, SET_TOTAL);
  if (!eligible.length) {
    // Soften: any lesson with at least 1 bound question at this grade
    eligible = await listEligibleLessons(grade, 1);
  }
  if (!eligible.length) {
    // Legacy fallback: points without lesson binding yet
    const db = requireDb();
    const { data, error } = await db
      .from('grammar_points')
      .select('*')
      .eq('active', true)
      .eq('grade_level', grade)
      .limit(20);
    if (error) throw new Error(error.message);
    eligible = data || [];
  }
  if (!eligible.length) {
    return {
      id: 'gp_fallback',
      lesson_id: 'gp_fallback',
      grade_level: grade,
      grammar_category: 'general',
      title: "Today's grammar point",
      summary: 'Watch for subject–verb agreement and word order.',
      display_seconds: 3,
      concept_card: null
    };
  }
  // Prefer new curriculum matrix nodes (G##_…) over legacy gp_ai_* when both eligible.
  const matrix = eligible.filter(function (p) {
    return /^G\d{2}_/.test(String(p.node_id || p.id || ''));
  });
  const pool = matrix.length ? matrix : eligible;
  return shuffle(pool)[0];
}

/**
 * Fetch active questions for one lesson/node only (never cross-topic).
 */
async function fetchLessonQuestions(lessonId) {
  const db = requireDb();
  const id = String(lessonId || '');
  if (!id || id === 'gp_fallback') return [];

  // Prefer node_id; fall back to lesson_id for legacy rows.
  let { data, error } = await db
    .from('grammar_questions')
    .select(
      'id, grade_level, grammar_category, question_type, play_mode, content, explanation, lesson_id, node_id, question_order'
    )
    .eq('active', true)
    .eq('node_id', id)
    .order('question_order', { ascending: true })
    .limit(200);
  if (error) throw new Error(error.message);
  if (data && data.length) return data;

  ({ data, error } = await db
    .from('grammar_questions')
    .select(
      'id, grade_level, grammar_category, question_type, play_mode, content, explanation, lesson_id, node_id, question_order'
    )
    .eq('active', true)
    .eq('lesson_id', id)
    .order('question_order', { ascending: true })
    .limit(200));
  if (error) throw new Error(error.message);
  return data || [];
}

function takeFromPool(pool, count, usedIds) {
  const out = [];
  for (let i = 0; i < pool.length && out.length < count; i++) {
    const q = pool[i];
    if (usedIds.has(q.id)) continue;
    usedIds.add(q.id);
    out.push(q);
  }
  return out;
}

/**
 * Build a 10-item set strictly from one node_id / lesson_id.
 * Mix follows spiral stage when possible; otherwise random same-node fill.
 */
function assembleLessonQuiz(allQuestions, spiralStage) {
  const mix = sessionMixForStage(spiralStage) || { OX: SET_OX, SPOT: SET_SPOT, BUILD: SET_BUILD, MCQ: 0 };
  const byMode = { OX: [], SPOT: [], BUILD: [], MCQ: [], OTHER: [] };
  (allQuestions || []).forEach(function (q) {
    const mode = resolvePlayMode(q);
    if (byMode[mode]) byMode[mode].push(q);
    else byMode.OTHER.push(q);
  });
  Object.keys(byMode).forEach(function (k) {
    byMode[k] = shuffle(byMode[k]);
  });

  const used = new Set();
  let ox = takeFromPool(byMode.OX, mix.OX || 0, used);
  let spot = takeFromPool(byMode.SPOT, mix.SPOT || 0, used);
  let build = takeFromPool(byMode.BUILD, mix.BUILD || 0, used);
  let mcq = takeFromPool(byMode.MCQ, mix.MCQ || 0, used);

  const fillers = shuffle(
    byMode.MCQ.concat(byMode.OX, byMode.SPOT, byMode.BUILD, byMode.OTHER)
  );

  function fill(arr, need) {
    if (need <= arr.length) return arr;
    return arr.concat(takeFromPool(fillers, need - arr.length, used));
  }

  ox = fill(ox, mix.OX || 0);
  spot = fill(spot, mix.SPOT || 0);
  build = fill(build, mix.BUILD || 0);
  mcq = fill(mcq, mix.MCQ || 0);

  let quiz = ox.concat(spot, build, mcq);

  // Product rule fallback: random 10 from the same node.
  if (quiz.length < SET_TOTAL) {
    quiz = quiz.concat(takeFromPool(fillers, SET_TOTAL - quiz.length, used));
  }
  if (quiz.length < SET_TOTAL) {
    quiz = shuffle(allQuestions || []).slice(0, SET_TOTAL);
  }

  return spreadPlayModes(shuffle(quiz).slice(0, SET_TOTAL));
}

/**
 * A thin bank can hand back nine O/X in a row, which reads as one long
 * question. Deal round-robin across modes so the set stays varied.
 */
function spreadPlayModes(quiz) {
  const buckets = new Map();
  (quiz || []).forEach(function (q) {
    const mode = resolvePlayMode(q);
    if (!buckets.has(mode)) buckets.set(mode, []);
    buckets.get(mode).push(q);
  });
  if (buckets.size < 2) return quiz || [];

  // Largest bucket first so the dominant mode is spread across the whole set.
  const lanes = Array.from(buckets.values()).sort(function (a, b) {
    return b.length - a.length;
  });

  const out = [];
  while (out.length < (quiz || []).length) {
    let placed = false;
    for (let i = 0; i < lanes.length; i++) {
      const lane = lanes[i];
      if (!lane.length) continue;
      const prev = out[out.length - 1];
      const prevMode = prev ? resolvePlayMode(prev) : null;
      const laneMode = resolvePlayMode(lane[0]);
      // Allow a repeat only when no other mode still has items.
      const otherAvailable = lanes.some(function (l, j) {
        return j !== i && l.length && resolvePlayMode(l[0]) !== prevMode;
      });
      if (laneMode === prevMode && otherAvailable) continue;
      out.push(lane.shift());
      placed = true;
      break;
    }
    if (!placed) {
      const leftovers = lanes.filter(function (l) { return l.length; });
      if (!leftovers.length) break;
      out.push(leftovers[0].shift());
    }
  }
  return out;
}

async function pickQuestionsByPlayMode(gradeLevel, playMode, count) {
  // Legacy helper kept for placement / other callers — grade-scoped only.
  const db = requireDb();
  const grade = clampGrade(gradeLevel);
  const mode = String(playMode || 'OX').toUpperCase();

  async function fetchPool(g, m) {
    let q = db
      .from('grammar_questions')
      .select('id, grade_level, grammar_category, question_type, play_mode, content, explanation, lesson_id')
      .eq('active', true)
      .eq('grade_level', g)
      .not('lesson_id', 'is', null)
      .limit(100);
    if (m === 'OX') {
      q = q.or('play_mode.eq.OX,question_type.eq.GRAMMAR_OX,question_type.eq.CAPITAL_PUNCTUATION_OX');
    } else if (m === 'SPOT') {
      q = q.or('play_mode.eq.SPOT,question_type.eq.SPOT_THE_ERROR,question_type.eq.WORD_CATEGORY_TOUCH,question_type.eq.ERROR_CORRECTION_TEXT');
    } else if (m === 'BUILD') {
      q = q.or(
        'play_mode.eq.BUILD,question_type.eq.SENTENCE_BUILDING,question_type.eq.SENTENCE_BUILDING_EASY,' +
        'question_type.eq.SENTENCE_TRANSFORM_EASY,question_type.eq.CLAUSE_LINK_DRAG,' +
        'question_type.eq.PARTICIPLE_CLAUSE_BUILD,question_type.eq.SYNTAX_RESTRUCTURING'
      );
    } else if (m === 'MCQ') {
      q = q.or(
        'play_mode.eq.MCQ,question_type.eq.BLANK_CHOICE_MID,question_type.eq.PARALLEL_INVERSION_CHOICE,' +
        'question_type.eq.PASSAGE_BASED_EDITING'
      );
    } else {
      q = q.eq('play_mode', m);
    }
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return data || [];
  }

  let pool = await fetchPool(grade, mode);
  return shuffle(pool).slice(0, count);
}

/**
 * Start a 10-item set bound to one concept-card lesson.
 */
async function startSession(userId, classId, options) {
  const progress = await getOrCreateProgress(userId, classId, options);
  const grade = clampGrade(
    (options && options.gradeLevel != null)
      ? options.gradeLevel
      : progress.current_grade_level
  );

  const point = await pickGrammarPoint(grade);
  const lessonId = point.node_id || point.id || point.lesson_id;
  const matrixNode = getNode(lessonId);
  const lessonPool = await fetchLessonQuestions(lessonId);
  const quiz = assembleLessonQuiz(
    lessonPool,
    point.spiral_stage || (matrixNode && matrixNode.spiral_stage) || null
  );

  if (quiz.length < SET_TOTAL) {
    const err = new Error(
      'Not enough questions for node ' + lessonId +
      ' (have ' + quiz.length + ', need ' + SET_TOTAL + ').'
    );
    err.code = 'BANK_INSUFFICIENT';
    err.status = 503;
    throw err;
  }

  // Guard: every item must share the node/lesson (defense in depth).
  const mismatched = quiz.filter(function (q) {
    const qNode = String(q.node_id || q.lesson_id || '');
    return qNode && qNode !== String(lessonId);
  });
  if (mismatched.length) {
    const err = new Error('Lesson binding violation: quiz mixed topics.');
    err.code = 'LESSON_MISMATCH';
    err.status = 500;
    throw err;
  }

  const answerKey = quiz.map(function (q) {
    return {
      id: q.id,
      question_type: q.question_type,
      play_mode: resolvePlayMode(q),
      content: q.content,
      explanation: q.explanation
    };
  });

  const sessionId = crypto.randomUUID ? crypto.randomUUID() : ('gs_' + Date.now());
  const sessionToken = createSessionToken({
    sessionId: sessionId,
    tenantId: getGrammarTenantId(),
    userId: String(userId),
    classId: classId ? String(classId) : null,
    gradeLevel: grade,
    lessonId: lessonId,
    grammarPointId: point.id,
    answerKey: answerKey,
    issuedAt: Date.now()
  });

  return {
    sessionId: sessionId,
    sessionToken: sessionToken,
    tenantId: getGrammarTenantId(),
    gradeLevel: grade,
    lessonId: lessonId,
    nodeId: lessonId,
    sequence: [
      { step: 1, kind: 'GRAMMAR_POINT', display_seconds: point.display_seconds || 3 },
      { step: 2, kind: 'QUIZ', count: SET_TOTAL, spiral_stage: point.spiral_stage || null }
    ],
    grammarPoint: publicGrammarPoint(point),
    questions: quiz.map(function (q, i) { return publicQuestion(q, i); }),
    feedbackSeconds: FEEDBACK_SECONDS,
    passThreshold: PASS_THRESHOLD,
    progress: summarizeProgress(progress)
  };
}

function resolvePlayMode(q) {
  if (q && q.play_mode) return String(q.play_mode).toUpperCase();
  const t = String((q && q.question_type) || '').toUpperCase();
  if (t === 'GRAMMAR_OX' || t === 'CAPITAL_PUNCTUATION_OX' || t.endsWith('_OX')) return 'OX';
  if (t === 'SPOT_THE_ERROR' || t === 'WORD_CATEGORY_TOUCH' || t === 'ERROR_CORRECTION_TEXT') return 'SPOT';
  if (
    t === 'SENTENCE_BUILDING' || t === 'SENTENCE_BUILDING_EASY' ||
    t === 'SENTENCE_TRANSFORM_EASY' || t === 'CLAUSE_LINK_DRAG' ||
    t === 'PARTICIPLE_CLAUSE_BUILD' || t === 'SYNTAX_RESTRUCTURING'
  ) return 'BUILD';
  if (
    t === 'BLANK_CHOICE_MID' || t === 'PARALLEL_INVERSION_CHOICE' ||
    t === 'PASSAGE_BASED_EDITING'
  ) return 'MCQ';
  return 'OX';
}

function publicQuestion(q, index) {
  const content = q.content || {};
  const playMode = resolvePlayMode(q);
  const base = {
    index: index,
    id: q.id,
    lesson_id: q.lesson_id || q.node_id || null,
    node_id: q.node_id || q.lesson_id || null,
    question_type: q.question_type,
    play_mode: playMode,
    grade_level: q.grade_level,
    grammar_category: q.grammar_category,
    explanation: q.explanation || ''
  };

  if (playMode === 'OX') {
    return Object.assign(base, {
      prompt: content.prompt || '',
      time_limit_sec: content.time_limit_sec || 5
    });
  }
  if (playMode === 'SPOT') {
    return Object.assign(base, {
      prompt: content.prompt || '',
      sentence_tokens: content.sentence_tokens || [],
      time_limit_sec: content.time_limit_sec || 15
    });
  }
  if (playMode === 'MCQ') {
    return Object.assign(base, {
      prompt: content.prompt || '',
      passage: content.passage || null,
      sentence: content.sentence || '',
      options: Array.isArray(content.options) ? content.options.slice(0, 4) : [],
      time_limit_sec: content.time_limit_sec || 45
    });
  }
  // BUILD
  const blocks = Array.isArray(content.blocks) ? content.blocks.slice() : [];
  const fixedFirst = content.fixed_first !== false;
  let displayBlocks;
  if (fixedFirst && blocks.length) {
    const rest = shuffle(blocks.slice(1));
    displayBlocks = [blocks[0]].concat(rest);
  } else {
    displayBlocks = shuffle(blocks);
  }
  return Object.assign(base, {
    blocks: displayBlocks,
    fixed_first: fixedFirst,
    audio_url: content.audio_url || null,
    time_limit_sec: content.time_limit_sec || 30
  });
}

function createSessionToken(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const secret = String(process.env.GRAMMAR_SESSION_SECRET || process.env.VOCAB_ENGINE_TOKEN || 'grammar-dev-secret');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return body + '.' + sig;
}

function verifySessionToken(token) {
  const raw = String(token || '');
  const parts = raw.split('.');
  if (parts.length !== 2) {
    const err = new Error('Invalid session token.');
    err.code = 'SESSION_INVALID';
    err.status = 400;
    throw err;
  }
  const secret = String(process.env.GRAMMAR_SESSION_SECRET || process.env.VOCAB_ENGINE_TOKEN || 'grammar-dev-secret');
  const expected = crypto.createHmac('sha256', secret).update(parts[0]).digest('base64url');
  const a = Buffer.from(expected);
  const b = Buffer.from(parts[1]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    const err = new Error('Session token signature mismatch.');
    err.code = 'SESSION_INVALID';
    err.status = 401;
    throw err;
  }
  try {
    return JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch (_) {
    const err = new Error('Corrupt session token.');
    err.code = 'SESSION_INVALID';
    err.status = 400;
    throw err;
  }
}

function normalizeIndices(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map(function (n) { return Number(n); }).filter(function (n) { return Number.isFinite(n); }).sort();
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function gradeAnswer(keyItem, answer) {
  const content = keyItem.content || {};
  const type = keyItem.question_type;
  const playMode = keyItem.play_mode || resolvePlayMode(keyItem);
  let correct = false;
  let correctSentence = content.correct_sentence || content.correct_answer || '';

  if (playMode === 'OX' || type === 'GRAMMAR_OX' || type === 'CAPITAL_PUNCTUATION_OX') {
    const expected = !!content.is_correct;
    const given = answer && (answer.is_correct === true || answer.is_correct === false)
      ? !!answer.is_correct
      : (answer && (answer.choice === 'O' || answer.choice === true || answer.choice === 'correct')
        ? true
        : (answer && (answer.choice === 'X' || answer.choice === false || answer.choice === 'incorrect')
          ? false
          : null));
    correct = given !== null && given === expected;
  } else if (playMode === 'SPOT' || type === 'SPOT_THE_ERROR' || type === 'WORD_CATEGORY_TOUCH' || type === 'ERROR_CORRECTION_TEXT') {
    const expected = normalizeIndices(content.error_indices || []);
    const given = normalizeIndices(
      (answer && (answer.error_indices || answer.selected_indices)) || []
    );
    correct = arraysEqual(expected, given);
  } else if (playMode === 'MCQ') {
    const options = Array.isArray(content.options) ? content.options : [];
    const correctIndex = Number.isFinite(Number(content.correct_index))
      ? Number(content.correct_index)
      : options.findIndex(function (o) { return o === content.correct_answer; });
    const givenIndex = answer && answer.option_index != null
      ? Number(answer.option_index)
      : (answer && answer.choice != null
        ? options.findIndex(function (o) { return o === String(answer.choice); })
        : -1);
    correct = givenIndex >= 0 && givenIndex === correctIndex;
    correctSentence = options[correctIndex] || correctSentence;
  } else if (playMode === 'BUILD' || type === 'SENTENCE_BUILDING' || String(type || '').includes('BUILD') || String(type || '').includes('TRANSFORM') || String(type || '').includes('SYNTAX') || String(type || '').includes('CLAUSE') || String(type || '').includes('PARTICIPLE')) {
    const blocks = content.blocks || [];
    const order = Array.isArray(content.correct_order)
      ? content.correct_order
      : blocks.map(function (_, i) { return i; });
    const expectedTokens = order.map(function (i) { return blocks[i]; });
    let givenTokens = [];
    if (answer && Array.isArray(answer.ordered_blocks)) {
      givenTokens = answer.ordered_blocks.map(String);
    } else if (answer && Array.isArray(answer.order)) {
      givenTokens = answer.order.map(function (i) { return blocks[Number(i)]; });
    }
    correct =
      expectedTokens.length === givenTokens.length &&
      expectedTokens.every(function (t, i) { return t === givenTokens[i]; });
    if (!correctSentence) correctSentence = expectedTokens.join(' ');
  }

  return {
    questionId: keyItem.id,
    question_type: type,
    play_mode: playMode,
    correct: correct,
    correct_sentence: correctSentence,
    explanation: keyItem.explanation || '',
    show_feedback: !correct,
    feedback_seconds: FEEDBACK_SECONDS
  };
}

/**
 * Submit set answers; award dollars + bump daily/weekly quest counters when passed.
 */
async function submitSession(userId, classId, body) {
  const tokenPayload = verifySessionToken(body && body.sessionToken);
  if (String(tokenPayload.userId) !== String(userId)) {
    const err = new Error('Session user mismatch.');
    err.code = 'SESSION_USER_MISMATCH';
    err.status = 403;
    throw err;
  }
  if (normalizeTenantId(tokenPayload.tenantId) !== getGrammarTenantId()) {
    const err = new Error('Session tenant mismatch.');
    err.code = 'SESSION_TENANT_MISMATCH';
    err.status = 403;
    throw err;
  }

  const answers = Array.isArray(body && body.answers) ? body.answers : [];
  const answerById = {};
  answers.forEach(function (a) {
    if (a && a.questionId) answerById[String(a.questionId)] = a;
    else if (a && a.id) answerById[String(a.id)] = a;
  });

  const results = (tokenPayload.answerKey || []).map(function (keyItem) {
    return gradeAnswer(keyItem, answerById[keyItem.id] || {});
  });

  const correctCount = results.filter(function (r) { return r.correct; }).length;
  const totalCount = results.length || SET_TOTAL;
  const scorePercent = Math.round((correctCount / totalCount) * 1000) / 10;
  const passed = scorePercent >= PASS_THRESHOLD;

  const progress = await getOrCreateProgress(userId, classId || tokenPayload.classId);
  const today = todayDateStr();
  let dailyCount = Number(progress.daily_completed_count) || 0;
  let weeklyCount = Number(progress.weekly_completed_count) || 0;

  if (progress.last_completed_date !== today) {
    dailyCount = 0;
  }
  // Reset weekly counter on new ISO week (Mon-start)
  if (progress.last_completed_date) {
    if (weekStartDateStr(progress.last_completed_date) !== weekStartDateStr(today)) {
      weeklyCount = 0;
    }
  }

  let dollarReward = 0;
  let questCounted = false;
  let promotionScore = Number(progress.promotion_score) || 0;

  if (passed) {
    questCounted = dailyCount < MAX_DAILY_QUEST_SETS;
    if (questCounted) {
      dailyCount += 1;
      weeklyCount += 1;
      dollarReward = DOLLAR_REWARD_PASS;
      promotionScore += 10;
    }
  }

  const db = requireDb();
  const tenantId = getGrammarTenantId();

  const { error: attemptErr } = await db.from('grammar_session_attempts').insert({
    tenant_id: tenantId,
    user_id: String(userId),
    class_id: classId ? String(classId) : (tokenPayload.classId || null),
    session_date: today,
    grade_level: tokenPayload.gradeLevel,
    grammar_point_id: tokenPayload.grammarPointId || null,
    correct_count: correctCount,
    total_count: totalCount,
    score_percent: scorePercent,
    passed: passed,
    dollar_reward: dollarReward,
    quest_counted: questCounted,
    answers: results
  });
  if (attemptErr) throw new Error(attemptErr.message);

  const { data: updatedProgress, error: progErr } = await db
    .from('grammar_user_progress')
    .upsert({
      user_id: String(userId),
      tenant_id: tenantId,
      class_id: classId ? String(classId) : (tokenPayload.classId || progress.class_id || null),
      current_grade_level: progress.current_grade_level,
      promotion_score: promotionScore,
      promotion_test_status: progress.promotion_test_status || 'none',
      weekly_completed_count: weeklyCount,
      daily_completed_count: dailyCount,
      last_completed_date: passed && questCounted ? today : (progress.last_completed_date || null),
      last_session_at: new Date().toISOString(),
      placement_done: progress.placement_done,
      updated_at: new Date().toISOString()
    }, { onConflict: 'tenant_id,user_id' })
    .select('*')
    .single();
  if (progErr) throw new Error(progErr.message);

  // Dollars: Mr.Park Sheets only for tenant mrpark. Sister apps (e.g. salt-morning)
  // apply their own currency after proxying /session/submit.
  let dollarApplied = null;
  if (dollarReward > 0 && classId && tenantId === 'mrpark') {
    try {
      const { applyDollarAdjustment } = require('./dollarService');
      await applyDollarAdjustment(
        String(classId),
        String(userId),
        dollarReward,
        'Grammar Booster set (' + tenantId + ')'
      );
      dollarApplied = { amount: dollarReward, tenantId: tenantId, applied: true };
    } catch (dollarErr) {
      console.warn('[grammar] dollar reward', dollarErr.message || dollarErr);
      dollarApplied = { amount: dollarReward, applied: false, error: dollarErr.message };
    }
  } else if (dollarReward > 0) {
    dollarApplied = {
      amount: dollarReward,
      tenantId: tenantId,
      applied: false,
      deferredToClient: true
    };
  }

  return {
    sessionId: tokenPayload.sessionId,
    tenantId: tenantId,
    passed: passed,
    correctCount: correctCount,
    totalCount: totalCount,
    scorePercent: scorePercent,
    passThreshold: PASS_THRESHOLD,
    feedbackSeconds: FEEDBACK_SECONDS,
    results: results,
    wrongFeedback: results.filter(function (r) { return r.show_feedback; }),
    rewards: {
      dollarReward: dollarReward,
      dollarApplied: dollarApplied,
      questCounted: questCounted,
      dailyCompletedCount: dailyCount,
      weeklyCompletedCount: weeklyCount,
      maxDailyQuestSets: MAX_DAILY_QUEST_SETS
    },
    progress: summarizeProgress(updatedProgress || progress)
  };
}

function summarizeProgress(row) {
  if (!row) return null;
  return {
    userId: row.user_id,
    tenantId: row.tenant_id,
    currentGradeLevel: row.current_grade_level,
    promotionScore: Number(row.promotion_score) || 0,
    promotionTestStatus: row.promotion_test_status || 'none',
    weeklyCompletedCount: Number(row.weekly_completed_count) || 0,
    dailyCompletedCount: Number(row.daily_completed_count) || 0,
    lastCompletedDate: row.last_completed_date || null,
    placementDone: !!row.placement_done
  };
}

/**
 * Placement test: MCQ anti-intuition items tagged source=placement.
 * Falls back to regular MCQ bank if placement pool is thin.
 */
async function getPlacementTest(options) {
  const startGrade = clampGrade((options && options.startGrade) || 6);
  const grades = [
    clampGrade(startGrade - 2),
    clampGrade(startGrade - 1),
    startGrade,
    clampGrade(startGrade + 1),
    clampGrade(startGrade + 2)
  ];
  const uniqueGrades = Array.from(new Set(grades));
  const db = requireDb();

  async function fetchPlacementPool(gradeList) {
    const { data, error } = await db
      .from('grammar_questions')
      .select('id, grade_level, grammar_category, question_type, play_mode, content, explanation, source')
      .eq('active', true)
      .eq('source', 'placement')
      .eq('play_mode', 'MCQ')
      .in('grade_level', gradeList)
      .limit(200);
    if (error) throw new Error(error.message);
    return data || [];
  }

  let pool = await fetchPlacementPool(uniqueGrades);
  if (pool.length < 10) {
    // Expand to all placement grades, then any MCQ
    const { data: allPlace } = await db
      .from('grammar_questions')
      .select('id, grade_level, grammar_category, question_type, play_mode, content, explanation, source')
      .eq('active', true)
      .eq('source', 'placement')
      .eq('play_mode', 'MCQ')
      .limit(300);
    pool = allPlace || pool;
  }
  if (pool.length < 8) {
    const { data: mcq } = await db
      .from('grammar_questions')
      .select('id, grade_level, grammar_category, question_type, play_mode, content, explanation, source')
      .eq('active', true)
      .eq('play_mode', 'MCQ')
      .in('grade_level', uniqueGrades)
      .limit(120);
    pool = (pool || []).concat(mcq || []);
  }

  const byGrade = {};
  pool.forEach(function (q) {
    const g = Number(q.grade_level);
    if (!byGrade[g]) byGrade[g] = [];
    byGrade[g].push(q);
  });

  const picked = [];
  const used = new Set();
  uniqueGrades.forEach(function (g) {
    const list = shuffle(byGrade[g] || []);
    let take = 0;
    for (let i = 0; i < list.length && take < 2; i++) {
      if (used.has(list[i].id)) continue;
      picked.push(list[i]);
      used.add(list[i].id);
      take += 1;
    }
  });
  // Top up to 10
  if (picked.length < 10) {
    shuffle(pool).forEach(function (q) {
      if (picked.length >= 10) return;
      if (used.has(q.id)) return;
      const c = q.content || {};
      if (!String(c.sentence || '').trim() && !String(c.passage || '').trim()) return;
      picked.push(q);
      used.add(q.id);
    });
  }

  if (picked.length < 8) {
    const err = new Error('Not enough grammar placement questions. Generate the placement bank first.');
    err.code = 'BANK_INSUFFICIENT';
    err.status = 503;
    throw err;
  }

  const finalPick = picked.slice(0, 10);
  const answerKey = finalPick.map(function (q) {
    return {
      id: q.id,
      question_type: q.question_type,
      play_mode: resolvePlayMode(q),
      content: q.content,
      explanation: q.explanation,
      grade_level: q.grade_level
    };
  });
  const placementToken = createSessionToken({
    kind: 'placement',
    tenantId: getGrammarTenantId(),
    startGrade: startGrade,
    answerKey: answerKey,
    issuedAt: Date.now()
  });

  return {
    tenantId: getGrammarTenantId(),
    placementToken: placementToken,
    startGrade: startGrade,
    questionCount: finalPick.length,
    feedbackSeconds: FEEDBACK_SECONDS,
    questions: finalPick.map(function (q, i) { return publicQuestion(q, i); })
  };
}

function assignPlacementGrade(results, answerKey, startGrade) {
  const byGrade = {};
  (answerKey || []).forEach(function (k, i) {
    const g = clampGrade(k.grade_level);
    if (!byGrade[g]) byGrade[g] = { correct: 0, total: 0 };
    byGrade[g].total += 1;
    if (results[i] && results[i].correct) byGrade[g].correct += 1;
  });
  const grades = Object.keys(byGrade).map(Number).sort(function (a, b) { return a - b; });
  let placed = clampGrade(startGrade - 2);
  grades.forEach(function (g) {
    const row = byGrade[g];
    if (row.total > 0 && row.correct / row.total >= 0.5) placed = g;
  });
  const total = results.length || 1;
  const overall = results.filter(function (r) { return r.correct; }).length / total;
  if (overall >= 0.85) placed = clampGrade(placed + 1);
  if (overall < 0.35) placed = clampGrade(Math.min(placed, startGrade - 1));
  return clampGrade(placed);
}

/**
 * Score placement answers and set current_grade_level + placement_done.
 */
async function submitPlacement(userId, classId, body) {
  const tokenPayload = verifySessionToken(body && body.placementToken);
  if (tokenPayload.kind !== 'placement') {
    const err = new Error('Not a placement session token.');
    err.code = 'SESSION_INVALID';
    err.status = 400;
    throw err;
  }
  if (normalizeTenantId(tokenPayload.tenantId) !== getGrammarTenantId()) {
    const err = new Error('Session tenant mismatch.');
    err.code = 'SESSION_TENANT_MISMATCH';
    err.status = 403;
    throw err;
  }

  const answers = Array.isArray(body && body.answers) ? body.answers : [];
  const answerById = {};
  answers.forEach(function (a) {
    if (a && a.questionId) answerById[String(a.questionId)] = a;
    else if (a && a.id) answerById[String(a.id)] = a;
  });

  const answerKey = tokenPayload.answerKey || [];
  const results = answerKey.map(function (keyItem) {
    return gradeAnswer(
      Object.assign({}, keyItem, { play_mode: keyItem.play_mode || 'MCQ' }),
      answerById[keyItem.id] || {}
    );
  });

  const correctCount = results.filter(function (r) { return r.correct; }).length;
  const totalCount = results.length || 1;
  const scorePercent = Math.round((correctCount / totalCount) * 1000) / 10;
  const startGrade = clampGrade(tokenPayload.startGrade || 6);
  const assignedGrade = assignPlacementGrade(results, answerKey, startGrade);

  const progress = await getOrCreateProgress(userId, classId, { gradeLevel: assignedGrade });
  const db = requireDb();
  const { data: updated, error } = await db
    .from('grammar_user_progress')
    .update({
      current_grade_level: assignedGrade,
      placement_done: true,
      updated_at: new Date().toISOString()
    })
    .eq('tenant_id', getGrammarTenantId())
    .eq('user_id', String(userId))
    .select('*')
    .single();
  if (error) throw new Error(error.message);

  return {
    ok: true,
    correctCount: correctCount,
    totalCount: totalCount,
    scorePercent: scorePercent,
    startGrade: startGrade,
    assignedGrade: assignedGrade,
    gradeLevel: assignedGrade,
    results: results,
    progress: summarizeProgress(updated || progress)
  };
}

async function getStudentSummary(userId, classId) {
  const progress = await getOrCreateProgress(userId, classId);
  return {
    tenantId: getGrammarTenantId(),
    progress: summarizeProgress(progress),
    setSize: SET_TOTAL,
    passThreshold: PASS_THRESHOLD,
    maxDailyQuestSets: MAX_DAILY_QUEST_SETS
  };
}

async function getQuestionStats() {
  const db = requireDb();
  const { data, error } = await db
    .from('grammar_questions')
    .select('id, grade_level, question_type, play_mode, active');
  if (error) throw new Error(error.message);
  const rows = data || [];
  const byGrade = {};
  let active = 0;
  rows.forEach(function (r) {
    if (r.active) active += 1;
    const g = String(r.grade_level);
    if (!byGrade[g]) {
      byGrade[g] = {
        grade: Number(r.grade_level),
        total: 0,
        OX: 0,
        SPOT: 0,
        BUILD: 0,
        MCQ: 0,
        GRAMMAR_OX: 0,
        SPOT_THE_ERROR: 0,
        SENTENCE_BUILDING: 0
      };
    }
    byGrade[g].total += 1;
    const mode = resolvePlayMode(r);
    if (byGrade[g][mode] != null) byGrade[g][mode] += 1;
    // legacy fields for admin UI set-ready check
    if (mode === 'OX') byGrade[g].GRAMMAR_OX += 1;
    if (mode === 'SPOT') byGrade[g].SPOT_THE_ERROR += 1;
    if (mode === 'BUILD') byGrade[g].SENTENCE_BUILDING += 1;
  });
  return {
    total: rows.length,
    activeCount: active,
    byGrade: Object.keys(byGrade)
      .sort(function (a, b) { return Number(a) - Number(b); })
      .map(function (k) { return byGrade[k]; })
  };
}

async function getClassOverview(classId) {
  const db = requireDb();
  classId = String(classId);
  const { data: students, error: stErr } = await db
    .from('students')
    .select('id, name, class_id, status')
    .eq('class_id', classId)
    .order('name');
  if (stErr) throw new Error(stErr.message);

  const { data: progressRows, error: pErr } = await scopeGrammarTenant(
    db.from('grammar_user_progress').select('*').eq('class_id', classId)
  );
  if (pErr) throw new Error(pErr.message);

  const byUser = {};
  (progressRows || []).forEach(function (r) {
    byUser[r.user_id] = r;
  });

  const stats = await getQuestionStats();

  return {
    tenantId: getGrammarTenantId(),
    classId: classId,
    bank: stats,
    students: (students || [])
      .filter(function (s) { return !s.status || s.status === 'Enrolled'; })
      .map(function (s) {
        const p = byUser[s.id];
        return {
          studentId: s.id,
          name: s.name,
          currentGradeLevel: p ? p.current_grade_level : null,
          promotionScore: p ? Number(p.promotion_score) || 0 : 0,
          promotionTestStatus: p ? p.promotion_test_status : 'none',
          weeklyCompletedCount: p ? Number(p.weekly_completed_count) || 0 : 0,
          dailyCompletedCount: p ? Number(p.daily_completed_count) || 0 : 0,
          lastCompletedDate: p ? p.last_completed_date : null,
          placementDone: p ? !!p.placement_done : false
        };
      })
  };
}

module.exports = {
  GRADE_MIN,
  GRADE_MAX,
  SET_TOTAL,
  PASS_THRESHOLD,
  FEEDBACK_SECONDS,
  startSession,
  submitSession,
  getPlacementTest,
  submitPlacement,
  getStudentSummary,
  getQuestionStats,
  getClassOverview,
  getOrCreateProgress,
  summarizeProgress
};
