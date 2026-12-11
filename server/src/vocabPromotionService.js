/**
 * Unified vocab promotion-score ladder.
 * Grades 1–11: reach promoteAt → unlock Promotion Test (BO3).
 * Legend (12)+ : auto-promote by XP only (no test). Hidden tiers use higher XP caps.
 * Demote when score < 0 with no shield → lower tier @ (promoteAt − 10).
 * Shield = sets remaining (3 after promote); 1 consumed per daily set.
 * Mastery / SRS progress is never wiped on demotion.
 */
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
const {
  tierForGrade,
  GRADE_MIN,
  GRADE_MAX,
  CONTENT_GRADE_MAX,
  STANDARD_TIER_MAX,
  LADDER_GRADE_MAX,
  clampLadderGrade,
  usesPromotionTest,
  usesAutoXpPromote
} = require('./vocabPlacementService');
const { logStudentActivity } = require('./teacherActivityService');
const { cacheGet, cacheSet } = require('./cache');

/** Default / standard-tier XP to unlock Promotion Test (or auto-promote at Legend). */
const PROMOTE_AT = 400;
const TIER_LEVEL_MAX = 4;
const TIER_LEVEL_BAND = 100;
/** After failing Promotion Test (2 losses). */
const FAIL_REENTRY_SCORE = 360;
/** After demotion into a 400-XP tier. */
const DEMOTE_REENTRY_SCORE = 390;

/** XP needed to clear each named tier (sub-ranks 1–4 split this evenly). */
const PROMOTE_AT_BY_TIER = {
  Rookie: 400,
  Iron: 400,
  Bronze: 400,
  Silver: 400,
  Gold: 400,
  Platinum: 400,
  Emerald: 400,
  Diamond: 400,
  Ascendant: 400,
  Master: 400,
  Grandmaster: 400,
  Legend: 600,
  Mythical: 800,
  Eternal: 1000,
  Transcendent: 1200,
  Singularity: 1400,
  Omega: 1600
};

const PROMOTION_TEST_STATUS = {
  LOCKED: 'LOCKED',
  AVAILABLE: 'AVAILABLE',
  IN_PROGRESS: 'IN_PROGRESS',
  PASSED: 'PASSED',
  FAILED: 'FAILED'
};

function promoteAtForTierName(tierName) {
  const name = String(tierName || '').trim();
  if (name && Object.prototype.hasOwnProperty.call(PROMOTE_AT_BY_TIER, name)) {
    return PROMOTE_AT_BY_TIER[name];
  }
  return PROMOTE_AT;
}

function promoteAtForGrade(grade) {
  return promoteAtForTierName(tierForGrade(grade).name);
}

function demoteReentryScoreForGrade(grade) {
  return Math.max(0, promoteAtForGrade(grade) - 10);
}

function tierLevelBandForPromoteAt(promoteAt) {
  const max = Math.max(TIER_LEVEL_MAX, Number(promoteAt) || PROMOTE_AT);
  return max / TIER_LEVEL_MAX;
}

/** Sets of protection after a successful Promotion Test promote. */
const SHIELD_SETS_ON_PROMOTE = 3;
/** Legacy alias — shield is now set-based. */
const SHIELD_ITEMS_ON_PROMOTE = SHIELD_SETS_ON_PROMOTE;
const SCORE_FIRST_CORRECT = 1.5;
const SCORE_FIRST_WRONG = -1.5;
const SCORE_RETRY_CORRECT = 1.5;
const SCORE_RETRY_WRONG = -0.8;
const DECAY_GRACE_DAYS = 3;
const DECAY_MIN = 10;
const DECAY_RATE = 0.05;

function requireDb() {
  if (!isSupabaseEnabled()) {
    throw new Error('Vocab promotion requires Supabase.');
  }
  return getSupabase();
}

function pacificDateKey(d) {
  return (d || new Date()).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
}

function roundScore(n) {
  return Math.round(Number(n) * 10) / 10;
}

function clampScore(n, promoteAt) {
  const max = Math.max(1, Number(promoteAt) || PROMOTE_AT);
  return roundScore(Math.max(0, Math.min(max, Number(n) || 0)));
}

function normalizeTestStatus(raw) {
  const s = String(raw || PROMOTION_TEST_STATUS.LOCKED).toUpperCase();
  if (Object.prototype.hasOwnProperty.call(PROMOTION_TEST_STATUS, s) ||
      Object.values(PROMOTION_TEST_STATUS).indexOf(s) >= 0) {
    return s;
  }
  return PROMOTION_TEST_STATUS.LOCKED;
}

function isPromotionTestOpen(status) {
  const s = normalizeTestStatus(status);
  return s === PROMOTION_TEST_STATUS.AVAILABLE || s === PROMOTION_TEST_STATUS.IN_PROGRESS;
}

/** Sub-rank inside the current tier from promotion XP (1–4). Band = promoteAt / 4. */
function tierLevelFromPromotionScore(score, promoteAtOrTierName) {
  const promoteAt = typeof promoteAtOrTierName === 'string'
    ? promoteAtForTierName(promoteAtOrTierName)
    : (Number(promoteAtOrTierName) > 0 ? Number(promoteAtOrTierName) : PROMOTE_AT);
  const band = tierLevelBandForPromoteAt(promoteAt);
  const s = Math.max(0, Number(score) || 0);
  return Math.max(1, Math.min(TIER_LEVEL_MAX, Math.floor(s / band) + 1));
}

/** e.g. "Bronze 2" — empty if no tier name. */
function formatTierLabel(tierName, score) {
  const name = String(tierName || '').trim();
  if (!name) return '';
  return name + ' ' + tierLevelFromPromotionScore(score, name);
}

function logScoreUpdate(studentId, eventName, before, after) {
  const b = roundScore(before);
  const a = roundScore(after);
  const diff = roundScore(a - b);
  const sign = diff > 0 ? '+' + diff : String(diff);
  console.log(
    '[Score Update] User: ' + studentId +
    ' | Event: ' + eventName +
    ' | 점수변동: ' + b + ' -> ' + a +
    ' (diff: ' + sign + ')'
  );
}

async function readState(studentId) {
  const db = requireDb();
  const { getVocabTenantId, scopeVocabTenant } = require('./vocabTenant');
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_student_state').select('*').eq('student_id', String(studentId))
  ).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

async function writeStatePatch(studentId, patch) {
  const db = requireDb();
  const { getVocabTenantId } = require('./vocabTenant');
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

function scoreDeltaForAnswer(answer) {
  const correct = !!(answer && answer.correct);
  const attempt = String((answer && answer.attempt) || 'first').toLowerCase();
  const isRetry = attempt === 'retry' || attempt === 'retest' || !!answer.isRetry;
  if (correct) return isRetry ? SCORE_RETRY_CORRECT : SCORE_FIRST_CORRECT;
  return isRetry ? SCORE_RETRY_WRONG : SCORE_FIRST_WRONG;
}

/**
 * Compute set score delta from per-item answers.
 * @param {Array<{ correct: boolean, attempt?: string, isRetry?: boolean }>} answers
 */
function computeSetScoreDelta(answers) {
  const list = Array.isArray(answers) ? answers : [];
  let delta = 0;
  list.forEach(function (a) {
    delta += scoreDeltaForAnswer(a);
  });
  return roundScore(delta);
}

async function touchLastActive(studentId) {
  if (!studentId) return;
  try {
    await writeStatePatch(studentId, { last_active_at: new Date().toISOString() });
  } catch (e) {
    console.warn('touchLastActive', e.message || e);
  }
}

async function logTierChange(studentId, state, kind, fromGrade, toGrade) {
  if (!require('./vocabTenant').isHostTenant()) return;
  try {
    const db = requireDb();
    let studentName = '';
    let classId = state && state.class_id;
    const { data: stu } = await db.from('students')
      .select('name, class_id')
      .eq('id', String(studentId))
      .maybeSingle();
    if (stu) {
      studentName = String(stu.name || '');
      if (!classId) classId = stu.class_id || null;
    }
    const fromTier = tierForGrade(fromGrade).name;
    const toTier = tierForGrade(toGrade).name;
    await logStudentActivity({
      classId: classId,
      studentId: studentId,
      studentName: studentName,
      kind: kind,
      title: kind === 'vocab_promote'
        ? ('Promoted to ' + toTier)
        : ('Demoted to ' + toTier),
      detail: fromTier + ' (G' + fromGrade + ') → ' + toTier + ' (G' + toGrade + ')',
      meta: {
        fromGrade: fromGrade,
        toGrade: toGrade,
        fromTier: fromTier,
        toTier: toTier
      }
    });
  } catch (e) {
    console.error('logTierChange', e.message || e);
  }
}

/* ---------- English Booster skill tier (B): tier follows avg(vocab_level, reading_level) ---------- */

const SKILL_DEMOTE_GAP = 0.5;
/** Sets a student must finish before a failed Promotion Test can open again. Skill levels stay put. */
const PROMO_COOLDOWN_SETS = 3;

/** Reading-enabled class, standard tiers (below Legend) and skill levels present. */
async function isSkillTierMode(state) {
  if (!state || !state.placement_at || state.vocab_level == null) return false;
  if (clampLadderGrade(state.grade_level || 6) >= STANDARD_TIER_MAX) return false;
  if (!state.class_id) return false;
  try {
    const settings = await require('./vocabLearningService').getClassSettings(state.class_id);
    return !!(settings && settings.reading_enabled);
  } catch (e) {
    return false;
  }
}

function skillAverage(state) {
  const v = Number(state && state.vocab_level);
  const r = state && state.reading_level != null ? Number(state.reading_level) : v;
  return Math.round(((v + r) / 2) * 100) / 100;
}

/** Ladder score implied by skill levels: 0 at the tier floor, promoteAt at the next grade. */
function skillScoreFor(state, grade) {
  return roundScore((skillAverage(state) - grade) * promoteAtForGrade(grade));
}

function seoulToday() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' });
}

function addDaysYmd(ymd, days) {
  const p = String(ymd || '').split('-').map(Number);
  const dt = new Date(Date.UTC(p[0], (p[1] || 1) - 1, p[2] || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function skillTierView(state) {
  if (!state || state.vocab_level == null) return null;
  const grade = clampLadderGrade(state.grade_level || 6);
  const average = skillAverage(state);
  const demoteBelow = Math.round((grade - SKILL_DEMOTE_GAP) * 100) / 100;
  const yesterday = addDaysYmd(seoulToday(), -1);
  return {
    vocabLevel: Math.round(Number(state.vocab_level) * 100) / 100,
    readingLevel: Math.round(Number(state.reading_level != null ? state.reading_level : state.vocab_level) * 100) / 100,
    average: average,
    unlockAt: grade + 1,
    demoteBelow: demoteBelow,
    belowLine: average < demoteBelow,
    demoteArmed: average < demoteBelow && String(state.below_line_date || '') === yesterday
  };
}

/**
 * What the midnight job should do. `endedDay` is the Seoul date that just closed.
 * Demote only when that day and the day before it both finished under the line.
 */
function skillDemoteDecision(belowLineDate, endedDay, prevDay, belowNow, shield) {
  const date = belowLineDate ? String(belowLineDate) : '';
  const ended = String(endedDay);
  const prev = String(prevDay);
  if (date === 'reset:' + ended) return { action: 'skip' };
  if (!belowNow) return date ? { action: 'clear' } : { action: 'skip' };
  if (date === ended) return { action: 'skip' };
  if (date === 'reset:' + prev) return { action: 'watch', date: ended };
  if (Number(shield) > 0) return { action: 'hold', date: ended };
  if (date === prev) return { action: 'demote', date: ended };
  return { action: 'watch', date: ended };
}

/** Re-derive ladder score from current skill levels (unlock / demote as needed). */
async function syncSkillTier(studentId, eventName) {
  return applyPromotionScoreDelta(studentId, 0, eventName || 'skill_sync', { consumeShieldSets: 0, skipTouchActive: true });
}

function baseStatePatch(state, grade, score, shield, extra) {
  const tier = tierForGrade(grade);
  const patch = Object.assign({
    grade_level: grade,
    tier_name: tier.name,
    promotion_score: score,
    promotion_shield_count: shield
  }, extra || {});
  if (state && state.class_id) patch.class_id = state.class_id;
  if (state && state.placement_at) patch.placement_at = state.placement_at;
  if (state && state.placement_accuracy != null) patch.placement_accuracy = state.placement_accuracy;
  if (state && state.rating_score != null) patch.rating_score = state.rating_score;
  return patch;
}

/**
 * Apply a raw score delta, then resolve demotions / Promotion Test unlock / auto XP promote.
 * Grades 1–11: hitting promoteAt unlocks BO3 Promotion Test.
 * Legend+: hitting promoteAt auto-promotes (carry overflow XP).
 */
async function applyPromotionScoreDelta(studentId, delta, eventName, opts) {
  opts = opts || {};
  const state = await readState(studentId);
  if (!state || !state.placement_at) {
    return {
      ok: false,
      reason: 'not_placed',
      promotionScore: 0,
      gradeLevel: null,
      tierName: null,
      promoted: null,
      demoted: null,
      subPromoted: null,
      subDemoted: null,
      fromTierLabel: null,
      toTierLabel: null,
      tierLevelBefore: null,
      tierLevelAfter: null,
      shieldCount: 0,
      promotionTestStatus: PROMOTION_TEST_STATUS.LOCKED,
      promotionTestUnlocked: false
    };
  }

  let grade = clampLadderGrade(state.grade_level || 6);
  let promoteAt = promoteAtForGrade(grade);
  let score = roundScore(Number(state.promotion_score) || 0);
  let shield = Math.max(0, Math.round(Number(state.promotion_shield_count) || 0));
  let testStatus = normalizeTestStatus(state.promotion_test_status);
  let testWins = Math.max(0, Math.round(Number(state.test_wins) || 0));
  let testLosses = Math.max(0, Math.round(Number(state.test_losses) || 0));
  const before = score;
  const gradeBefore = grade;
  const tierLevelBefore = tierLevelFromPromotionScore(before, promoteAt);
  const fromTierLabel = formatTierLabel(tierForGrade(gradeBefore).name, before);
  const d = roundScore(Number(delta) || 0);

  let promoted = null;
  let demoted = null;
  let subPromoted = null;
  let subDemoted = null;
  let promotionTestUnlocked = false;
  let notifyUnlock = !!state.promotion_test_notify_unlock;
  let notifyRetry = !!state.promotion_test_notify_retry;
  const skillMode = await isSkillTierMode(state);
  let cooldown = Math.max(0, Math.round(Number(state.promo_cooldown_sets) || 0));
  if (skillMode && opts.consumeShieldSets && cooldown > 0) {
    cooldown = Math.max(0, cooldown - Math.max(1, Math.round(Number(opts.consumeShieldSets) || 0)));
  }

  // While Promotion Test is open, freeze ladder score (mastery/dollars still flow elsewhere).
  if (isPromotionTestOpen(testStatus) && !opts.forceScoreWhileTest) {
    score = promoteAt;
  } else if (skillMode) {
    // XP still counts for weekly league / badges, but the ladder follows skill levels.
    score = skillScoreFor(state, grade);
  } else {
    score = roundScore(score + d);
  }

  // Unlock Promotion Test (grades 1–11 only). A failed test waits out a few sets first.
  if (
    !isPromotionTestOpen(testStatus) &&
    testStatus !== PROMOTION_TEST_STATUS.PASSED &&
    usesPromotionTest(grade) &&
    score >= promoteAt
  ) {
    score = promoteAt;
    if (cooldown > 0) {
      testStatus = PROMOTION_TEST_STATUS.LOCKED;
    } else {
      testStatus = PROMOTION_TEST_STATUS.AVAILABLE;
      testWins = 0;
      testLosses = 0;
      promotionTestUnlocked = true;
      notifyUnlock = true;
      console.log(
        '[Promotion Test] User: ' + studentId +
        ' | Current Tier: ' + tierForGrade(grade).name +
        ' | Round: unlock | Result: AVAILABLE | Wins: 0, Losses: 0'
      );
    }
  }

  // Legend+: auto-promote when XP fills (carry overflow; may multi-promote).
  if (
    !isPromotionTestOpen(testStatus) &&
    usesAutoXpPromote(grade) &&
    score >= promoteAt &&
    grade < LADDER_GRADE_MAX
  ) {
    while (usesAutoXpPromote(grade) && grade < LADDER_GRADE_MAX && score >= promoteAtForGrade(grade)) {
      const from = grade;
      const clearedAt = promoteAtForGrade(grade);
      grade += 1;
      score = roundScore(score - clearedAt);
      promoteAt = promoteAtForGrade(grade);
      shield = Math.max(shield, SHIELD_SETS_ON_PROMOTE);
      testStatus = PROMOTION_TEST_STATUS.LOCKED;
      testWins = 0;
      testLosses = 0;
      promoted = 'up';
      await logTierChange(studentId, state, 'vocab_promote', from, grade);
    }
  }

  // Cap at Omega / max ladder tier.
  if (grade >= LADDER_GRADE_MAX && score > promoteAtForGrade(grade)) {
    score = promoteAtForGrade(grade);
  }
  promoteAt = promoteAtForGrade(grade);

  // XP ladder demotes immediately under 0. Skill ladder keeps the badge and the real
  // (possibly negative) score; a Seoul midnight job drops it after two days under the line.
  const demoteLine = skillMode ? -promoteAt * SKILL_DEMOTE_GAP : 0;
  if (skillMode && !opts.forceSkillDemote) {
    // score stays as skillScoreFor computed it
  } else if (score < 0 && (score >= demoteLine || shield > 0)) {
    score = 0;
  } else if (score < 0) {
    if (grade > GRADE_MIN) {
      const from = grade;
      grade -= 1;
      promoteAt = promoteAtForGrade(grade);
      score = skillMode
        ? Math.max(0, Math.min(promoteAt - 1, skillScoreFor(state, grade)))
        : demoteReentryScoreForGrade(grade);
      demoted = 'down';
      testStatus = PROMOTION_TEST_STATUS.LOCKED;
      testWins = 0;
      testLosses = 0;
      await logTierChange(studentId, state, 'vocab_demote', from, grade);
      // Set-complete path already briefs demotion; only alert separately for decay.
      if (String(eventName || '') === 'rank_decay' || String(eventName || '') === 'skill_demote_watch') {
        try {
          const { notifyVocabDemotion } = require('./vocabMessengerNotify');
          await notifyVocabDemotion({
            studentId: studentId,
            classId: state && state.class_id,
            fromTier: tierForGrade(from).name,
            toTier: tierForGrade(grade).name,
            reason: String(eventName || '') === 'skill_demote_watch'
              ? 'Below the line for two days'
              : 'rank_decay'
          });
        } catch (e) {
          console.error('vocab messenger demote decay', e.message || e);
        }
      }
    } else {
      score = 0;
    }
  }

  // Consume 1 shield per completed daily set (not per item).
  if (opts.consumeShieldSets) {
    const used = Math.max(0, Math.round(Number(opts.consumeShieldSets) || 0));
    if (used > 0 && shield > 0) {
      shield = Math.max(0, shield - used);
    }
  } else if (opts.consumeShieldItems) {
    // Backward-compat: treat a full set (≥1 answers) as 1 set consumed.
    const used = Math.max(0, Math.round(Number(opts.consumeShieldItems) || 0));
    if (used > 0 && shield > 0) {
      shield = Math.max(0, shield - 1);
    }
  }

  promoteAt = promoteAtForGrade(grade);
  if (skillMode) {
    score = roundScore(Math.min(promoteAt, score));
  } else {
    score = clampScore(score, promoteAt);
  }
  const tier = tierForGrade(grade);
  const tierLevelAfter = tierLevelFromPromotionScore(score, promoteAt);
  const toTierLabel = formatTierLabel(tier.name, score);
  if (!demoted && !promoted && grade === gradeBefore) {
    if (tierLevelAfter > tierLevelBefore) subPromoted = 'up';
    else if (tierLevelAfter < tierLevelBefore) subDemoted = 'down';
  } else if (promoted && grade !== gradeBefore) {
    subPromoted = 'up';
  }
  const patch = baseStatePatch(state, grade, score, shield, {
    promotion_test_status: testStatus,
    test_wins: testWins,
    test_losses: testLosses,
    promotion_test_notify_unlock: notifyUnlock,
    promotion_test_notify_retry: notifyRetry,
    promo_cooldown_sets: cooldown
  });
  if (promotionTestUnlocked) {
    patch.promotion_test_unlocked_at = new Date().toISOString();
  }
  if (!opts.skipTouchActive) {
    patch.last_active_at = new Date().toISOString();
  }

  await writeStatePatch(studentId, patch);
  logScoreUpdate(studentId, eventName || 'score_delta', before, score);

  return {
    ok: true,
    gradeLevel: grade,
    tierName: tier.name,
    tierLevel: tierLevelAfter,
    tierLabel: toTierLabel,
    fromTierLabel: fromTierLabel,
    toTierLabel: toTierLabel,
    tierLevelBefore: tierLevelBefore,
    tierLevelAfter: tierLevelAfter,
    promotionScore: score,
    promotionScoreMax: promoteAt,
    promotionPercent: Math.round((score / promoteAt) * 1000) / 10,
    remainingToPromote: roundScore(Math.max(0, promoteAt - score)),
    shieldCount: shield,
    promoted: promoted,
    demoted: demoted,
    subPromoted: subPromoted,
    subDemoted: subDemoted,
    delta: isPromotionTestOpen(testStatus) && !opts.forceScoreWhileTest ? 0 : d,
    beforeScore: before,
    afterScore: score,
    promotionTestStatus: testStatus,
    promotionTestUnlocked: promotionTestUnlocked,
    testWins: testWins,
    testLosses: testLosses,
    notifyUnlock: notifyUnlock,
    notifyRetry: notifyRetry,
    nextTierName: (grade < STANDARD_TIER_MAX)
      ? tierForGrade(grade + 1).name
      : (grade > STANDARD_TIER_MAX && grade < LADDER_GRADE_MAX
        ? tierForGrade(grade + 1).name
        : null),
    skillTier: skillMode ? skillTierView(Object.assign({}, state, { grade_level: grade })) : null,
    promoCooldownSets: cooldown
  };
}

/**
 * Score a daily-test set from answer list (first vs retry).
 * Consumes 1 promotion shield set per submit.
 */
async function applySetPromotionScore(studentId, answers, eventName) {
  const list = Array.isArray(answers) ? answers : [];
  const delta = computeSetScoreDelta(list);
  return applyPromotionScoreDelta(studentId, delta, eventName || 'daily_set', {
    consumeShieldSets: 1
  });
}

/**
 * Apply a successful BO3 Promotion Test: +1 grade, score 0, shield 3.
 */
async function applyPromotionTestPass(studentId, state) {
  state = state || (await readState(studentId));
  if (!state || !state.placement_at) throw new Error('Not placed');
  const from = clampLadderGrade(state.grade_level || 6);
  if (!usesPromotionTest(from)) {
    throw new Error('Promotion Test is not used at ' + tierForGrade(from).name + '+ (XP auto-promote).');
  }
  const grade = from + 1;
  const shield = SHIELD_SETS_ON_PROMOTE;
  const score = 0;
  const tier = tierForGrade(grade);
  const promoteAt = promoteAtForGrade(grade);
  const patch = baseStatePatch(state, grade, score, shield, {
    promotion_test_status: PROMOTION_TEST_STATUS.LOCKED,
    test_wins: 0,
    test_losses: 0,
    promotion_test_notify_unlock: false,
    promotion_test_notify_retry: false,
    promo_cooldown_sets: 0,
    last_active_at: new Date().toISOString()
  });
  // Transient PASSED is logged; persisted status returns to LOCKED for next ladder climb.
  await writeStatePatch(studentId, Object.assign({}, patch, {
    promotion_test_status: PROMOTION_TEST_STATUS.PASSED
  }));
  await writeStatePatch(studentId, patch);
  await logTierChange(studentId, state, 'vocab_promote', from, grade);
  logScoreUpdate(studentId, 'promotion_test_pass', Number(state.promotion_score) || promoteAtForGrade(from), 0);
  if (await isSkillTierMode(Object.assign({}, state, { grade_level: grade }))) {
    try { await syncSkillTier(studentId, 'skill_sync_test_pass'); } catch (e) { console.error('skill sync pass', e.message || e); }
  }
  return {
    ok: true,
    fromGrade: from,
    toGrade: grade,
    fromTier: tierForGrade(from).name,
    toTier: tier.name,
    promotionScore: 0,
    promotionScoreMax: promoteAt,
    shieldCount: shield,
    promotionTestStatus: PROMOTION_TEST_STATUS.LOCKED,
    promoted: 'up'
  };
}

/**
 * Apply a failed BO3 Promotion Test: keep tier, cushion score 360.
 */
async function applyPromotionTestFail(studentId, state) {
  state = state || (await readState(studentId));
  if (!state || !state.placement_at) throw new Error('Not placed');
  const grade = clampLadderGrade(state.grade_level || 6);
  const shield = Math.max(0, Math.round(Number(state.promotion_shield_count) || 0));
  const score = FAIL_REENTRY_SCORE;
  const tier = tierForGrade(grade);
  const promoteAt = promoteAtForGrade(grade);
  const patch = baseStatePatch(state, grade, score, shield, {
    promotion_test_status: PROMOTION_TEST_STATUS.LOCKED,
    test_wins: 0,
    test_losses: 0,
    promotion_test_notify_unlock: false,
    promotion_test_notify_retry: true,
    last_active_at: new Date().toISOString()
  });
  await writeStatePatch(studentId, Object.assign({}, patch, {
    promotion_test_status: PROMOTION_TEST_STATUS.FAILED
  }));
  await writeStatePatch(studentId, patch);
  logScoreUpdate(studentId, 'promotion_test_fail', Number(state.promotion_score) || promoteAt, score);
  let finalScore = score;
  if (await isSkillTierMode(state)) {
    // Keep the measured levels. The test stays shut for a few sets so it cannot reopen immediately.
    try {
      await writeStatePatch(studentId, { promo_cooldown_sets: PROMO_COOLDOWN_SETS });
      const synced = await syncSkillTier(studentId, 'skill_sync_test_fail');
      if (synced && synced.promotionScore != null) finalScore = synced.promotionScore;
    } catch (e) {
      console.error('skill sync fail', e.message || e);
    }
  }
  return {
    ok: true,
    gradeLevel: grade,
    tierName: tier.name,
    promotionScore: finalScore,
    promotionScoreMax: promoteAt,
    shieldCount: shield,
    promotionTestStatus: PROMOTION_TEST_STATUS.LOCKED,
    failReentryScore: FAIL_REENTRY_SCORE,
    promoCooldownSets: await isSkillTierMode(state) ? PROMO_COOLDOWN_SETS : 0,
    notifyRetry: true
  };
}

async function clearPromotionNotifyFlags(studentId, flags) {
  flags = flags || {};
  const patch = {};
  if (flags.unlock) patch.promotion_test_notify_unlock = false;
  if (flags.retry) patch.promotion_test_notify_retry = false;
  if (!Object.keys(patch).length) return;
  await writeStatePatch(studentId, patch);
}

function inactiveDaysSince(lastActiveAt, now) {
  if (!lastActiveAt) return 0;
  const last = new Date(lastActiveAt);
  if (Number.isNaN(last.getTime())) return 0;
  const end = now || new Date();
  const a = pacificDateKey(last);
  const b = pacificDateKey(end);
  const MS = 24 * 60 * 60 * 1000;
  return Math.max(0, Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / MS));
}

function shouldWarnDecay(lastActiveAt) {
  return inactiveDaysSince(lastActiveAt) >= DECAY_GRACE_DAYS + 1;
}

async function applyDailyDecayForStudent(studentId, state, todayKey) {
  studentId = String(studentId);
  state = state || (await readState(studentId));
  if (!state || !state.placement_at) return null;
  if (!state.last_active_at) return null;
  if (isPromotionTestOpen(state.promotion_test_status)) {
    await writeStatePatch(studentId, { last_decay_date: todayKey || pacificDateKey() });
    return null;
  }

  const today = todayKey || pacificDateKey();
  if (state.last_decay_date === today) return null;

  const days = inactiveDaysSince(state.last_active_at);
  if (days <= DECAY_GRACE_DAYS) {
    await writeStatePatch(studentId, { last_decay_date: today });
    return null;
  }

  const score = roundScore(Number(state.promotion_score) || 0);
  if (score <= 0) {
    await writeStatePatch(studentId, { last_decay_date: today });
    return null;
  }

  const decay = roundScore(Math.max(score * DECAY_RATE, DECAY_MIN));
  const result = await applyPromotionScoreDelta(studentId, -decay, 'rank_decay', {
    consumeShieldSets: 0,
    skipTouchActive: true
  });
  await writeStatePatch(studentId, { last_decay_date: today });
  return result;
}

async function runVocabRankDecayBatch() {
  if (!isSupabaseEnabled()) return { ok: false, reason: 'no_supabase' };
  const today = pacificDateKey();
  const guardKey = 'vocab_decay_ran_' + today;
  if (cacheGet(guardKey)) return { ok: true, skipped: true, dateKey: today };

  const db = requireDb();
  const { scopeVocabTenant } = require('./vocabTenant');
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_student_state')
      .select('student_id, placement_at, last_active_at, last_decay_date, promotion_score, promotion_shield_count, grade_level, tier_name, class_id, rating_score, placement_accuracy, promotion_test_status')
      .not('placement_at', 'is', null)
  );
  if (error) throw new Error(error.message);

  let processed = 0;
  let decayed = 0;
  const rows = data || [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    try {
      processed += 1;
      const res = await applyDailyDecayForStudent(row.student_id, row, today);
      if (res && res.delta) decayed += 1;
    } catch (e) {
      console.error('vocab decay student', row.student_id, e.message || e);
    }
  }

  cacheSet(guardKey, true, 36 * 3600);
  console.log('[vocab-decay] date=' + today + ' processed=' + processed + ' decayed=' + decayed);
  return { ok: true, dateKey: today, processed: processed, decayed: decayed };
}

function startVocabDecayScheduler() {
  setInterval(function () {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).formatToParts(new Date());
      const hour = Number((parts.find(function (p) { return p.type === 'hour'; }) || {}).value);
      const minute = Number((parts.find(function (p) { return p.type === 'minute'; }) || {}).value);
      if (hour === 0 && minute <= 1) {
        runVocabRankDecayBatch().catch(function (e) {
          console.error('[vocab-decay] batch failed', e.message || e);
        });
      }
    } catch (e) {
      console.error('[vocab-decay] scheduler tick', e.message || e);
    }
  }, 60 * 1000);
  console.log('[vocab-decay] scheduler armed (Pacific midnight)');
}

function seoulClock(now) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now || new Date());
  const get = function (type) {
    return (parts.find(function (p) { return p.type === type; }) || {}).value;
  };
  let hour = Number(get('hour'));
  if (hour === 24) hour = 0;
  return { ymd: get('year') + '-' + get('month') + '-' + get('day'), hour: hour, minute: Number(get('minute')) };
}

/** After Seoul midnight, drop a skill-tier badge only if yesterday and the day before both ended under the line. */
async function runSkillDemoteWatch() {
  if (!isSupabaseEnabled()) return { ok: false, reason: 'no_supabase' };
  const today = seoulToday();
  const ended = addDaysYmd(today, -1);
  const prev = addDaysYmd(today, -2);
  const db = requireDb();
  const { scopeVocabTenant, getVocabTenantId } = require('./vocabTenant');
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_student_state')
      .select('student_id, placement_at, vocab_level, reading_level, grade_level, promotion_shield_count, below_line_date, class_id, tier_name, promotion_test_status')
      .not('placement_at', 'is', null)
      .not('vocab_level', 'is', null)
  );
  if (error) throw new Error(error.message);
  let demoted = 0;
  let watched = 0;
  const rows = data || [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    try {
      if (!(await isSkillTierMode(row))) continue;
      if (isPromotionTestOpen(row.promotion_test_status)) continue;
      const grade = clampLadderGrade(row.grade_level || 6);
      const below = skillAverage(row) < grade - SKILL_DEMOTE_GAP;
      const decision = skillDemoteDecision(row.below_line_date, ended, prev, below, row.promotion_shield_count);
      if (decision.action === 'skip') continue;
      if (decision.action === 'demote') {
        const { data: claimed, error: claimErr } = await db.from('vocab_student_state')
          .update({ below_line_date: decision.date, updated_at: new Date().toISOString() })
          .eq('tenant_id', getVocabTenantId())
          .eq('student_id', String(row.student_id))
          .eq('below_line_date', String(prev))
          .select('student_id');
        if (claimErr) throw new Error(claimErr.message);
        if (!claimed || !claimed.length) continue;
        await applyPromotionScoreDelta(row.student_id, 0, 'skill_demote_watch', {
          forceSkillDemote: true,
          consumeShieldSets: 0,
          skipTouchActive: true
        });
        await writeStatePatch(row.student_id, { below_line_date: 'reset:' + ended });
        demoted += 1;
        continue;
      }
      await writeStatePatch(row.student_id, {
        below_line_date: decision.action === 'clear' ? null : decision.date
      });
      if (decision.action === 'watch' || decision.action === 'hold') watched += 1;
    } catch (e) {
      console.error('skill demote watch', row.student_id, e.message || e);
    }
  }
  console.log('[skill-demote] ended=' + ended + ' watched=' + watched + ' demoted=' + demoted);
  return { ok: true, ended: ended, watched: watched, demoted: demoted };
}

function startSkillDemoteScheduler() {
  setInterval(function () {
    try {
      const clock = seoulClock();
      if (clock.hour !== 0 || clock.minute < 5 || clock.minute > 20) return;
      const guard = 'skill_demote_watch_' + clock.ymd;
      if (cacheGet(guard)) return;
      cacheSet(guard, true, 36 * 3600);
      runSkillDemoteWatch().catch(function (e) {
        console.error('[skill-demote] batch failed', e.message || e);
      });
    } catch (e) {
      console.error('[skill-demote] scheduler tick', e.message || e);
    }
  }, 60 * 1000);
  console.log('[skill-demote] scheduler armed (Seoul 00:05–00:20)');
}

const HALL_OF_FAME_SIZE = 5;
const HALL_OF_FAME_CACHE_SEC = 300;

/**
 * Top learners across all classes: highest ladder grade, then XP.
 * Tenant-scoped, or across every tenant that opted into the shared ranking.
 */
async function getVocabHallOfFame(viewerStudentId, opts) {
  if (!isSupabaseEnabled()) return { top: [] };
  const { getVocabTenantId } = require('./vocabTenant');
  const directory = require('./vocabLearnerDirectory');
  const size = Math.max(1, Math.min(30, Math.round(Number(opts && opts.size) || HALL_OF_FAME_SIZE)));
  const scope = await directory.rankingScope();
  const cacheKey = 'vocab_hall_of_fame_' + scope.tenantIds.join(',') + '_' + size;
  let top = cacheGet(cacheKey);
  if (!top) {
    const db = requireDb();
    const { data, error } = await db.from('vocab_student_state')
      .select('tenant_id, student_id, grade_level, tier_name, promotion_score')
      .in('tenant_id', scope.tenantIds)
      .not('placement_at', 'is', null)
      .order('grade_level', { ascending: false })
      .order('promotion_score', { ascending: false })
      .limit(60 * scope.tenantIds.length);
    if (error) throw new Error(error.message);
    const rows = data || [];
    const nameByKey = await directory.learnerNamesAcrossTenants(rows, { enrolledOnly: true });
    top = [];
    for (let i = 0; i < rows.length && top.length < size; i++) {
      const r = rows[i];
      const key = directory.rankingKey(r.tenant_id, r.student_id);
      if (!nameByKey[key]) continue;
      const grade = clampLadderGrade(r.grade_level || 1);
      const tierName = r.tier_name || tierForGrade(grade).name;
      const score = roundScore(Number(r.promotion_score) || 0);
      top.push({
        key: key,
        tenantId: String(r.tenant_id),
        name: nameByKey[key],
        gradeLevel: grade,
        tierName: tierName,
        tierLabel: formatTierLabel(tierName, score),
        score: score
      });
    }
    cacheSet(cacheKey, top, HALL_OF_FAME_CACHE_SEC);
  }
  const viewerKey = viewerStudentId ? directory.rankingKey(getVocabTenantId(), viewerStudentId) : '';
  return {
    shared: scope.shared,
    top: top.map(function (t, i) {
      return {
        rank: i + 1,
        name: t.name,
        school: scope.shared ? scope.labels[t.tenantId] || t.tenantId : undefined,
        gradeLevel: t.gradeLevel,
        tierName: t.tierName,
        tierLabel: t.tierLabel,
        score: t.score,
        isMe: !!viewerKey && t.key === viewerKey
      };
    })
  };
}

function promotionProgressFromState(state) {
  if (!state || !state.placement_at) {
    return {
      promotionScore: 0,
      promotionScoreMax: PROMOTE_AT,
      promotionPercent: 0,
      shieldCount: 0,
      remainingToPromote: PROMOTE_AT,
      tierLevel: 1,
      promotionTestStatus: PROMOTION_TEST_STATUS.LOCKED,
      testWins: 0,
      testLosses: 0
    };
  }
  const grade = clampLadderGrade(state.grade_level || 6);
  const tierName = state.tier_name || tierForGrade(grade).name;
  const promoteAt = promoteAtForGrade(grade);
  const skill = state.vocab_level != null && grade < STANDARD_TIER_MAX;
  const raw = roundScore(Number(state.promotion_score) || 0);
  const score = skill ? Math.min(promoteAt, raw) : clampScore(state.promotion_score, promoteAt);
  const testStatus = normalizeTestStatus(state.promotion_test_status);
  return {
    promotionScore: score,
    promotionScoreMax: promoteAt,
    promotionPercent: Math.round((score / promoteAt) * 1000) / 10,
    shieldCount: Math.max(0, Math.round(Number(state.promotion_shield_count) || 0)),
    remainingToPromote: isPromotionTestOpen(testStatus)
      ? 0
      : roundScore(Math.max(0, promoteAt - score)),
    tierLevel: tierLevelFromPromotionScore(score, promoteAt),
    lastActiveAt: state.last_active_at || null,
    decayWarning: shouldWarnDecay(state.last_active_at),
    promotionTestStatus: testStatus,
    testWins: Math.max(0, Math.round(Number(state.test_wins) || 0)),
    testLosses: Math.max(0, Math.round(Number(state.test_losses) || 0)),
    promoCooldownSets: Math.max(0, Math.round(Number(state.promo_cooldown_sets) || 0)),
    skillTier: skillTierView(state),
    notifyUnlock: !!state.promotion_test_notify_unlock,
    notifyRetry: !!state.promotion_test_notify_retry,
    // Spoilers: do not name Mythical+ while the student is still on Legend.
    nextTierName: (grade < STANDARD_TIER_MAX)
      ? tierForGrade(grade + 1).name
      : (grade > STANDARD_TIER_MAX && grade < LADDER_GRADE_MAX
        ? tierForGrade(grade + 1).name
        : null)
  };
}

module.exports = {
  PROMOTE_AT,
  PROMOTE_AT_BY_TIER,
  TIER_LEVEL_BAND,
  TIER_LEVEL_MAX,
  DEMOTE_REENTRY_SCORE,
  FAIL_REENTRY_SCORE,
  PROMOTION_TEST_STATUS,
  SHIELD_SETS_ON_PROMOTE,
  SHIELD_ITEMS_ON_PROMOTE,
  SCORE_FIRST_CORRECT,
  SCORE_FIRST_WRONG,
  SCORE_RETRY_CORRECT,
  SCORE_RETRY_WRONG,
  DECAY_GRACE_DAYS,
  computeSetScoreDelta,
  scoreDeltaForAnswer,
  applyPromotionScoreDelta,
  applySetPromotionScore,
  applyPromotionTestPass,
  applyPromotionTestFail,
  clearPromotionNotifyFlags,
  touchLastActive,
  applyDailyDecayForStudent,
  runVocabRankDecayBatch,
  startVocabDecayScheduler,
  promotionProgressFromState,
  getVocabHallOfFame,
  tierLevelFromPromotionScore,
  formatTierLabel,
  promoteAtForTierName,
  promoteAtForGrade,
  demoteReentryScoreForGrade,
  normalizeTestStatus,
  isPromotionTestOpen,
  shouldWarnDecay,
  inactiveDaysSince,
  pacificDateKey,
  logScoreUpdate,
  readState,
  writeStatePatch,
  SKILL_DEMOTE_GAP,
  PROMO_COOLDOWN_SETS,
  isSkillTierMode,
  skillAverage,
  skillTierView,
  skillDemoteDecision,
  syncSkillTier,
  runSkillDemoteWatch,
  startSkillDemoteScheduler
};
