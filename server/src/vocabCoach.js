/**
 * Skill-tier coaching. Rank follows accuracy around 70%:
 * below that line a set pulls the level down, so the prize is withheld
 * and Oli / Livi say why. One careless set is explained when it costs the
 * prize. The "which skill is holding you" line waits until the day itself
 * is under 70% across 3 or more sets.
 */
const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');
const { scopeVocabTenant } = require('./vocabTenant');

const SKILL_ACCURACY_LINE = 0.7;
const COACH_MIN_SETS = 3;
const HOLD_GAP = 0.15;
const READING_RUSH_MS = 3000;

function isUnderSkillLine(accuracy) {
  return accuracy != null && Number.isFinite(Number(accuracy)) && Number(accuracy) < SKILL_ACCURACY_LINE - 1e-9;
}

function pct(accuracy) {
  return Math.round(Number(accuracy) * 100);
}

function prizeClause(luckyDraw) {
  return luckyDraw === false ? 'no dollars' : 'no ticket and no dollars';
}

function countReadingAnswers(answers) {
  if (!Array.isArray(answers) || !answers.length) return null;
  const counted = answers.filter(function (a) {
    const ms = Number(a && a.ms) || 0;
    return !(ms > 0 && ms < READING_RUSH_MS);
  });
  return {
    correct: counted.filter(function (a) { return a && a.correct; }).length,
    total: counted.length
  };
}

function includeCurrent(snapshot, extra) {
  const snap = {
    correct: Math.max(0, Number(snapshot && snapshot.correct) || 0),
    total: Math.max(0, Number(snapshot && snapshot.total) || 0),
    sets: Math.max(0, Number(snapshot && snapshot.sets) || 0)
  };
  if (!extra) return snap;
  if (extra.sets) snap.sets += Number(extra.sets) || 0;
  const n = Math.max(0, Number(extra.total) || 0);
  if (n) {
    snap.total += n;
    snap.correct += Math.max(0, Number(extra.correct) || 0);
  }
  return snap;
}

async function todaySkillSnapshot(studentId, questDate) {
  if (!isSupabaseEnabled()) return { correct: 0, total: 0, sets: 0 };
  const db = getSupabase();
  const sid = String(studentId);
  const day = String(questDate);
  const [vocabRes, readingRes] = await Promise.all([
    scopeVocabTenant(db.from('vocab_test_attempts')
      .select('correct_count, total_count')
      .eq('student_id', sid)
      .eq('quest_date', day)
      .eq('is_restudy_retest', false)),
    scopeVocabTenant(db.from('reading_attempts')
      .select('correct_count, total_count, answers')
      .eq('student_id', sid)
      .eq('quest_date', day))
  ]);
  if (vocabRes.error) throw new Error(vocabRes.error.message);
  if (readingRes.error) throw new Error(readingRes.error.message);
  let correct = 0;
  let total = 0;
  let sets = 0;
  (vocabRes.data || []).forEach(function (row) {
    const n = Number(row.total_count) || 0;
    if (!n) return;
    sets += 1;
    total += n;
    correct += Math.max(0, Number(row.correct_count) || 0);
  });
  (readingRes.data || []).forEach(function (row) {
    const counted = countReadingAnswers(row.answers);
    const n = counted ? counted.total : (Number(row.total_count) || 0);
    const c = counted ? counted.correct : Math.max(0, Number(row.correct_count) || 0);
    sets += 1;
    if (!n) return;
    total += n;
    correct += c;
  });
  return { correct: correct, total: total, sets: sets };
}

async function firstVocabSetAccuracy(studentId, questDate, setIndex) {
  if (!isSupabaseEnabled()) return null;
  const db = getSupabase();
  const { data, error } = await scopeVocabTenant(db.from('vocab_test_attempts')
    .select('correct_count, total_count')
    .eq('student_id', String(studentId))
    .eq('quest_date', String(questDate))
    .eq('set_index', Number(setIndex) || 1)
    .eq('is_restudy_retest', false)
    .order('created_at', { ascending: true })
    .limit(1));
  if (error || !data || !data.length) return null;
  const total = Number(data[0].total_count) || 0;
  if (!total) return null;
  return Math.max(0, Number(data[0].correct_count) || 0) / total;
}

function holdBackLine(skillTier, nextTierName) {
  if (!skillTier || skillTier.vocabLevel == null || skillTier.readingLevel == null) return null;
  const words = Number(skillTier.vocabLevel);
  const reading = Number(skillTier.readingLevel);
  const average = Number(skillTier.average);
  const unlockAt = Number(skillTier.unlockAt);
  if (![words, reading, average, unlockAt].every(Number.isFinite)) return null;
  if (average >= unlockAt - 0.001) return null;
  if (Math.abs(words - reading) < HOLD_GAP) return null;
  const readingBehind = reading < words;
  const behind = readingBehind ? 'Reading' : 'Words';
  const next = nextTierName || 'The next rank';
  return {
    speaker: readingBehind ? 'livi' : 'oli',
    mood: 'think',
    text: 'Words are ' + words.toFixed(2) + ' and Reading is ' + reading.toFixed(2) +
      '. ' + next + ' opens at an average of ' + unlockAt.toFixed(2) + '. ' + behind + ' is holding you back.'
  };
}

/**
 * @param {{
 *   skillMode: boolean,
 *   skill: 'vocab'|'reading',
 *   phase: 'fail'|'pass'|'retest',
 *   setAccuracy: number|null,
 *   levelBefore?: number|null,
 *   levelAfter?: number|null,
 *   rewardBlocked: boolean,
 *   luckyDraw?: boolean,
 *   todaySets: number,
 *   todayCorrect: number,
 *   todayTotal: number,
 *   skillTier?: object|null,
 *   nextTierName?: string|null
 * }} opts
 */
function buildCoach(opts) {
  const empty = { rewardBlocked: false, warn: false, lines: [] };
  if (!opts || !opts.skillMode) return empty;
  const speaker = opts.skill === 'reading' ? 'livi' : 'oli';
  const skillName = opts.skill === 'reading' ? 'Reading' : 'Words';
  const acc = opts.setAccuracy == null ? null : Number(opts.setAccuracy);
  const accPct = acc == null || !Number.isFinite(acc) ? null : pct(acc);
  const low = isUnderSkillLine(acc);
  const dropped = opts.levelBefore != null && opts.levelAfter != null &&
    Number(opts.levelAfter) < Number(opts.levelBefore) - 0.004;
  const prize = prizeClause(opts.luckyDraw);
  const lines = [];

  if (opts.rewardBlocked) {
    if (opts.phase === 'retest') {
      lines.push({
        speaker: speaker,
        mood: 'think',
        text: 'You finished the review, but the first try was ' + accPct +
          '%. You get ' + prize + '. Your rank only goes up above 70%.'
      });
    } else if (opts.skill === 'reading' && accPct == null) {
      lines.push({
        speaker: 'livi',
        mood: 'think',
        text: 'Those answers were too fast to count. You get ' + prize + '. Read the passage, then answer.'
      });
    } else if (opts.phase === 'fail') {
      lines.push({
        speaker: speaker,
        mood: 'think',
        text: 'This set was ' + accPct + '%. Your rank only goes up above 70%, so you get ' + prize +
          ', even after the review.' + (dropped ? ' This one pulled ' + skillName + ' down.' : '')
      });
    } else {
      lines.push({
        speaker: speaker,
        mood: 'think',
        text: 'This set was ' + (accPct == null ? 'under 70' : accPct) +
          '%. You get ' + prize + '. Your rank only goes up above 70%.'
      });
    }
  }

  const todayTotal = Math.max(0, Number(opts.todayTotal) || 0);
  const todayAcc = todayTotal > 0 ? (Number(opts.todayCorrect) || 0) / todayTotal : null;
  const warn = (Number(opts.todaySets) || 0) >= COACH_MIN_SETS && isUnderSkillLine(todayAcc);
  if (warn) {
    const hold = holdBackLine(opts.skillTier, opts.nextTierName);
    if (hold) lines.push(hold);
    if (low && !opts.rewardBlocked) {
      lines.unshift({
        speaker: speaker,
        mood: 'think',
        text: 'This set was ' + accPct + '%. Your rank only goes up above 70%.' +
          (dropped ? ' This one pulled ' + skillName + ' down.' : '')
      });
    } else if (!lines.length) {
      lines.push({
        speaker: speaker,
        mood: 'think',
        text: 'Today is at ' + pct(todayAcc) + '%. Your rank only goes up above 70%, so slow down and aim higher.'
      });
    }
  }

  return {
    rewardBlocked: !!opts.rewardBlocked,
    warn: warn,
    lines: lines
  };
}

module.exports = {
  SKILL_ACCURACY_LINE,
  COACH_MIN_SETS,
  isUnderSkillLine,
  countReadingAnswers,
  includeCurrent,
  todaySkillSnapshot,
  firstVocabSetAccuracy,
  buildCoach
};
