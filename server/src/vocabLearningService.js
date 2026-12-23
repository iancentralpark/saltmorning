/**
 * AI Vocab Learning — Round 2 (Supabase-backed):
 *  - Bulk word bank upload/management (teacher LMS)
 *  - Leitner-style spaced repetition (SRS) progress per student
 *  - Daily quest (study N words -> pass a short test -> auto reward)
 *  - Teacher LMS overview + per-class settings + manual overrides
 */
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
const { getEnrolledStudents } = require('./homeworkService');
const { tierForGrade, GRADE_MIN, GRADE_MAX, LADDER_GRADE_MAX, clampLadderGrade } = require('./vocabPlacementService');
const { applyDollarAdjustment } = require('./dollarService');
const { logStudentActivity } = require('./teacherActivityService');
const { formatDateInTz } = require('./dateUtils');
const { TIMEZONE } = require('./config');
const { getVocabTenantId, scopeVocabTenant, isHostTenant } = require('./vocabTenant');
const { learnerName } = require('./vocabLearnerDirectory');

const DEFAULT_DAILY_TARGET = 10;
const DEFAULT_PASS_THRESHOLD = 100;
const DEFAULT_REWARD_TIER = 'Common';
const DEFAULT_MAX_DAILY_SESSIONS = 3;
/** Lucky Draw + the low-tier bonus only on set attempt 1–2; attempt 3+ pays the tier amount only. */
const MAX_FULL_REWARD_SET_ATTEMPTS = 2;
/** Safety ceiling: class max + teacher grants cannot exceed this in one day. */
const ABSOLUTE_MAX_DAILY_SETS = 20;
/** Students can self-extend from Mission Complete up to this many sets (3+3+3+1). */
const SELF_SERVE_DAILY_MAX = 10;
const READING_FAILS_TO_UNLOCK_VOCAB = 2;
const MASTERY_PROMOTE_AT = 0.8; // display-only bank coverage (legacy)
const RATING_START = 100;
const {
  applySetPromotionScore,
  touchLastActive,
  promotionProgressFromState,
  formatTierLabel,
  normalizeTestStatus,
  promoteAtForGrade,
  PROMOTION_TEST_STATUS,
  PROMOTE_AT
} = require('./vocabPromotionService');

// Leitner box -> review interval in days. Box 0 = due immediately (new/failed).
const BOX_INTERVAL_DAYS = [0, 1, 3, 7, 14, 30];
const MAX_BOX = BOX_INTERVAL_DAYS.length - 1;

// rating_score kept on student state for display/legacy; no longer drives promote/demote.

// Tier-scaled dollar bonus per passed set (on top of Lucky Draw ticket).
// Rookie–Gold stay put. Platinum and up are lower, and Legend–Omega no longer
// pay more than Ascendant. Amount 0 skips the adjustment call.
const DAILY_DOLLAR_BONUS_BY_TIER = {
  Rookie: 0.5,
  Iron: 0.5,
  Bronze: 1,
  Silver: 1,
  Gold: 1,
  Platinum: 1.5,
  Emerald: 1.5,
  Diamond: 1.5,
  Ascendant: 2,
  Master: 2,
  Grandmaster: 2,
  Legend: 2,
  Mythical: 2,
  Eternal: 2,
  Transcendent: 2,
  Singularity: 2,
  Omega: 2
};
/** Extra dollars on top of the tier rate, so Rookie–Gold still earn a usable amount. */
const LOW_TIER_EFFORT_BONUS = {
  Rookie: 0.5,
  Iron: 0.5,
  Bronze: 0.5,
  Silver: 0.5,
  Gold: 0.5
};

function requireDb() {
  if (!isSupabaseEnabled()) {
    throw new Error('Vocab learning requires Supabase to be configured.');
  }
  return getSupabase();
}

/** Calendar "today" for Vocab daily quest / 3-set limit — Korea midnight reset. */
function todayStr() {
  return formatDateInTz(new Date(), TIMEZONE || 'Asia/Seoul');
}

function daysBetween(a, b) {
  const MS = 24 * 60 * 60 * 1000;
  return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / MS);
}

/** Case-insensitive identity key for a vocab word. */
function wordKeyFor(word) {
  return String(word || '').trim().toLowerCase();
}

/** Stable primary key: one row per distinct word (grade is a column, not part of the id). */
function wordIdForWord(word) {
  const slug = wordKeyFor(word).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'word';
  return 'w_' + slug;
}

/* ----------------------------- Word bank (teacher) ----------------------------- */

function normalizeWordEntry(raw, idx) {
  if (!raw || typeof raw !== 'object') throw new Error('Row ' + (idx + 1) + ': invalid word entry.');
  const word = String(raw.word || '').trim();
  if (!word) throw new Error('Row ' + (idx + 1) + ': "word" is required.');
  const grade = Number(raw.grade_level != null ? raw.grade_level : raw.gradeLevel);
  if (!Number.isFinite(grade) || grade < GRADE_MIN || grade > GRADE_MAX) {
    throw new Error('Row ' + (idx + 1) + ' (' + word + '): grade_level must be ' + GRADE_MIN + '-' + GRADE_MAX + '.');
  }
  const { calibrateWordGrade } = require('./vocabGradeCalibration');
  const cal = calibrateWordGrade(word, Math.round(grade));
  const gradeLevel = cal.gradeLevel;
  const tierName = String(raw.tier_name || raw.tierName || '').trim() || cal.tierName || tierForGrade(gradeLevel).name;
  const simpleDefinition = String(raw.simple_definition || raw.simpleDefinition || '').trim();
  const koreanMeaning = String(raw.korean_meaning || raw.koreanMeaning || '').trim();
  const exampleSentence = String(raw.example_sentence || raw.exampleSentence || '').trim();
  if (!simpleDefinition) throw new Error('Row ' + (idx + 1) + ' (' + word + '): simple_definition is required.');
  if (!koreanMeaning) throw new Error('Row ' + (idx + 1) + ' (' + word + '): korean_meaning is required.');
  if (!exampleSentence) throw new Error('Row ' + (idx + 1) + ' (' + word + '): example_sentence is required.');

  const synonyms = Array.isArray(raw.synonyms) ? raw.synonyms.map(String) : [];
  const antonyms = Array.isArray(raw.antonyms) ? raw.antonyms.map(String) : [];
  const wrongOptions = Array.isArray(raw.wrong_options || raw.wrongOptions)
    ? (raw.wrong_options || raw.wrongOptions).map(String).slice(0, 3)
    : [];
  const secondaryDefinition = String(
    raw.secondary_definition || raw.secondaryDefinition || ''
  ).trim();
  const secondaryKorean = String(raw.secondary_korean || raw.secondaryKorean || '').trim();
  const secondaryExample = String(raw.secondary_example || raw.secondaryExample || '').trim();
  const secondaryCloze = String(raw.secondary_cloze || raw.secondaryCloze || '').trim();

  // One row per word (case-insensitive). Grade is a field, not part of the primary key —
  // otherwise re-uploads / concurrent jobs create duplicate rows when AI assigns a different grade.
  const wordKey = wordKeyFor(word);
  const wordId = String(raw.word_id || raw.wordId || '').trim() || wordIdForWord(word);

  return {
    word_id: wordId,
    word,
    word_key: wordKey,
    part_of_speech: String(raw.part_of_speech || raw.partOfSpeech || '').trim(),
    pronunciation: String(raw.pronunciation || '').trim(),
    grade_level: gradeLevel,
    tier_name: tierName,
    simple_definition: simpleDefinition,
    korean_meaning: koreanMeaning,
    example_sentence: exampleSentence,
    synonyms: synonyms,
    antonyms: antonyms,
    cloze_question: String(raw.cloze_question || raw.clozeQuestion || '').trim() || null,
    wrong_options: wrongOptions.length ? wrongOptions : null,
    explanation_for_wrong: String(raw.explanation_for_wrong || raw.explanationForWrong || '').trim() || null,
    secondary_definition: secondaryDefinition || null,
    secondary_korean: secondaryKorean || null,
    secondary_example: secondaryExample || null,
    secondary_cloze: secondaryCloze || null,
    source: String(raw.source || 'upload'),
    active: raw.active !== false
  };
}

async function bulkUpsertWords(rawWords) {
  const db = requireDb();
  const { filterJunkWords } = require('./vocabJunkFilter');
  const list = Array.isArray(rawWords) ? rawWords : [];
  if (!list.length) throw new Error('No words provided.');
  if (list.length > 8000) throw new Error('Too many words in one upload (max 8000). Split into batches.');

  const filtered = filterJunkWords(list);
  if (!filtered.keep.length) {
    throw new Error(
      filtered.skipped.length
        ? ('No usable words left after skipping ' + filtered.skipped.length + ' title/stopword entries.')
        : 'No words provided.'
    );
  }

  const normalized = filtered.keep.map(normalizeWordEntry);
  // Collapse same-word rows inside one upload (keep last).
  const byKey = new Map();
  normalized.forEach(function (w) { byKey.set(w.word_key, w); });
  const unique = Array.from(byKey.values());

  const CHUNK = 200;
  let upserted = 0;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK).map(function (w) {
      return Object.assign({}, w, { updated_at: new Date().toISOString() });
    });
    const keys = chunk.map(function (w) { return w.word_key; });
    // Drop any legacy rows for these words that used a different word_id (e.g. grade-suffixed).
    const { data: legacy, error: legacyErr } = await db
      .from('vocab_words')
      .select('word_id, word_key')
      .in('word_key', keys);
    if (legacyErr) {
      // word_key column may not exist yet on a fresh boot mid-migration — fall through to plain upsert.
      console.warn('bulkUpsertWords legacy lookup:', legacyErr.message);
    } else if (legacy && legacy.length) {
      const keepIds = new Set(chunk.map(function (w) { return w.word_id; }));
      const toDelete = legacy
        .filter(function (row) { return row.word_id && !keepIds.has(row.word_id); })
        .map(function (row) { return row.word_id; });
      if (toDelete.length) {
        const { error: delErr } = await db.from('vocab_words').delete().in('word_id', toDelete);
        if (delErr) throw new Error('Could not clear duplicate word rows: ' + delErr.message);
      }
    }

    const { error } = await db.from('vocab_words').upsert(chunk, { onConflict: 'word_id' });
    if (error) throw new Error('Upload failed: ' + error.message);
    upserted += chunk.length;
  }
  return { ok: true, upserted, total: unique.length, skippedJunk: filtered.skipped.length, skippedJunkWords: filtered.skipped.slice(0, 50) };
}

/**
 * Returns a Set of word_key values that already exist in vocab_words.
 * @param {string[]} words
 */
async function getExistingWordKeys(words) {
  const db = requireDb();
  const wanted = Array.from(new Set(
    (Array.isArray(words) ? words : [])
      .map(function (w) { return wordKeyFor(typeof w === 'string' ? w : (w && w.word)); })
      .filter(Boolean)
  ));
  const found = new Set();
  if (!wanted.length) return found;

  const CHUNK = 200;
  for (let i = 0; i < wanted.length; i += CHUNK) {
    const slice = wanted.slice(i, i + CHUNK);
    const { data, error } = await db.from('vocab_words').select('word_key, word').in('word_key', slice);
    if (error) {
      // Fallback before migration: match by exact word strings (case variants included in slice).
      const { data: fallback, error: fbErr } = await db.from('vocab_words').select('word').in('word', slice);
      if (fbErr) throw new Error(fbErr.message);
      (fallback || []).forEach(function (row) { found.add(wordKeyFor(row.word)); });
      continue;
    }
    (data || []).forEach(function (row) {
      found.add(wordKeyFor(row.word_key || row.word));
    });
  }
  return found;
}

/**
 * Boot-safe cleanup: ensure word_key is set and drop duplicate rows (keep newest).
 * word_id canonicalization is handled by migration 014 + subsequent upserts.
 */
async function dedupeVocabWords() {
  const db = requireDb();
  const PAGE = 1000;
  let offset = 0;
  const all = [];
  for (;;) {
    const { data, error } = await db
      .from('vocab_words')
      .select('word_id, word, word_key, updated_at, created_at')
      .range(offset, offset + PAGE - 1);
    if (error) throw new Error(error.message);
    if (!data || !data.length) break;
    all.push.apply(all, data);
    if (data.length < PAGE) break;
    offset += PAGE;
  }

  // Backfill missing word_key values.
  let keyed = 0;
  for (let i = 0; i < all.length; i++) {
    const row = all[i];
    const key = wordKeyFor(row.word_key || row.word);
    if (!key) continue;
    if (wordKeyFor(row.word_key) !== key) {
      const { error } = await db.from('vocab_words').update({ word_key: key }).eq('word_id', row.word_id);
      if (!error) {
        row.word_key = key;
        keyed += 1;
      }
    } else {
      row.word_key = key;
    }
  }

  const byKey = new Map();
  all.forEach(function (row) {
    const key = wordKeyFor(row.word_key || row.word);
    if (!key) return;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, row);
      return;
    }
    const prevTs = Date.parse(prev.updated_at || prev.created_at || 0) || 0;
    const rowTs = Date.parse(row.updated_at || row.created_at || 0) || 0;
    if (rowTs >= prevTs) byKey.set(key, row);
  });

  const keepIds = new Set(Array.from(byKey.values()).map(function (r) { return r.word_id; }));
  const toDelete = all.filter(function (r) { return !keepIds.has(r.word_id); }).map(function (r) { return r.word_id; });

  let deleted = 0;
  for (let i = 0; i < toDelete.length; i += 200) {
    const chunk = toDelete.slice(i, i + 200);
    const { error } = await db.from('vocab_words').delete().in('word_id', chunk);
    if (error) throw new Error(error.message);
    deleted += chunk.length;
  }

  return { scanned: all.length, unique: byKey.size, deleted, keyed };
}

async function listWords(opts) {
  const db = requireDb();
  opts = opts || {};
  const limit = Math.min(200, Math.max(1, Number(opts.limit) || 50));
  const offset = Math.max(0, Number(opts.offset) || 0);
  let query = db.from('vocab_words').select('word_id, word, part_of_speech, grade_level, tier_name, source, active, updated_at', { count: 'exact' })
    .order('grade_level', { ascending: true })
    .range(offset, offset + limit - 1);
  if (opts.search) {
    query = query.ilike('word', '%' + String(opts.search).trim() + '%');
  }
  const { data, error, count } = await query;
  if (error) throw new Error(error.message);
  return { words: data || [], total: count || 0, limit, offset };
}

async function getWordBankStats() {
  const db = requireDb();
  const { count, error } = await db.from('vocab_words').select('word_id', { count: 'exact', head: true }).eq('active', true);
  if (error) throw new Error(error.message);

  const PAGE = 1000;
  let offset = 0;
  const rows = [];
  for (;;) {
    const { data, error: pageErr } = await db
      .from('vocab_words')
      .select('grade_level, tier_name, cloze_question, wrong_options')
      .eq('active', true)
      .range(offset, offset + PAGE - 1);
    if (pageErr) throw new Error(pageErr.message);
    if (!data || !data.length) break;
    rows.push.apply(rows, data);
    if (data.length < PAGE) break;
    offset += PAGE;
  }

  const byGrade = {};
  for (let g = GRADE_MIN; g <= GRADE_MAX; g++) {
    const tier = tierForGrade(g);
    byGrade[g] = {
      gradeLevel: g,
      tierName: tier.name,
      words: 0,
      withQuiz: 0,
      missingQuiz: 0
    };
  }

  rows.forEach(function (row) {
    const g = Math.max(GRADE_MIN, Math.min(GRADE_MAX, Math.round(Number(row.grade_level) || GRADE_MIN)));
    const bucket = byGrade[g];
    bucket.words += 1;
    const cloze = String(row.cloze_question || '').trim();
    const wrong = Array.isArray(row.wrong_options) ? row.wrong_options : [];
    if (cloze && wrong.length >= 3) bucket.withQuiz += 1;
    else bucket.missingQuiz += 1;
  });

  const byTier = [];
  for (let g = GRADE_MIN; g <= GRADE_MAX; g++) byTier.push(byGrade[g]);

  return {
    activeCount: count || rows.length,
    withQuizTotal: byTier.reduce(function (sum, t) { return sum + t.withQuiz; }, 0),
    missingQuizTotal: byTier.reduce(function (sum, t) { return sum + t.missingQuiz; }, 0),
    byTier: byTier
  };
}

async function deleteWord(wordId) {
  const db = requireDb();
  wordId = String(wordId || '').trim();
  if (!wordId) throw new Error('wordId is required.');
  const { error } = await db.from('vocab_words').delete().eq('word_id', wordId);
  if (error) throw new Error(error.message);
  return { ok: true };
}

async function getWordsByIds(wordIds) {
  const db = requireDb();
  const ids = Array.from(new Set((wordIds || []).map(String).filter(Boolean)));
  if (!ids.length) return [];
  const { data, error } = await db.from('vocab_words').select('*').in('word_id', ids);
  if (error) throw new Error(error.message);
  return data || [];
}

/**
 * Ladder grade used for word picking. With English Booster on, standard tiers read from the
 * hidden vocab_level (floor); hidden tiers (G13+) keep the prestige pool from grade_level.
 */
function vocabContentLadderGrade(state, settings) {
  const ladder = (state && state.grade_level) || 6;
  if (!(settings && settings.reading_enabled) || !state || state.vocab_level == null) return ladder;
  if (require('./vocabPlacementService').isHiddenLadderGrade(ladder)) return ladder;
  return Math.max(1, Math.min(12, Math.floor(Number(state.vocab_level))));
}

async function pickWordsForGrade(gradeLevel, count, excludeIds, opts) {
  const db = requireDb();
  opts = opts || {};
  const need = Math.max(0, Math.round(Number(count) || 0));
  if (!need) return [];
  const exclude = new Set((excludeIds || []).map(String));
  const {
    contentGradeBandForLadderGrade,
    CONTENT_GRADE_MAX,
    isHiddenLadderGrade
  } = require('./vocabPlacementService');
  const ladderGrade = Math.round(Number(gradeLevel) || 6);
  const band = contentGradeBandForLadderGrade(ladderGrade);
  const prestige = isHiddenLadderGrade(ladderGrade);
  const bandMin = band.min;
  const bandMax = band.max;
  const maxRadius = prestige
    ? 0
    : Math.max(0, Math.min(
      CONTENT_GRADE_MAX - GRADE_MIN,
      opts.maxRadius != null ? Number(opts.maxRadius) : 2
    ));
  // Absolute band relative to ability (placement uses tight cap).
  const abilityAnchor = opts.abilityGrade != null && Number.isFinite(Number(opts.abilityGrade))
    ? Math.round(Number(opts.abilityGrade))
    : null;
  const maxDist = opts.maxDistance != null ? Number(opts.maxDistance) : null;

  function inBand(g) {
    if (g < bandMin || g > bandMax) return false;
    if (maxDist == null || abilityAnchor == null) return true;
    return Math.abs(g - abilityAnchor) <= maxDist;
  }

  // IDs only — full-row select(*) per grade was ~1s / ~700KB and made daily-queue crawl.
  async function fetchGradeIds(g) {
    const { data, error } = await db.from('vocab_words')
      .select('word_id')
      .eq('active', true)
      .eq('grade_level', g);
    if (error) throw new Error(error.message);
    const out = [];
    (data || []).forEach(function (row) {
      const id = String(row.word_id || '');
      if (id && !exclude.has(id)) out.push(id);
    });
    return out;
  }

  let pickedIds = [];
  const pickedSet = new Set();

  function takeFrom(ids) {
    shuffleInPlace(ids);
    for (let i = 0; i < ids.length && pickedIds.length < need; i++) {
      const id = ids[i];
      if (pickedSet.has(id)) continue;
      pickedSet.add(id);
      pickedIds.push(id);
    }
  }

  if (prestige) {
    // Hidden tiers: random from full Ascendant–Legend (9–12) pool.
    const lists = await Promise.all(band.grades.map(fetchGradeIds));
    const pooled = [];
    lists.forEach(function (ids) {
      ids.forEach(function (id) { pooled.push(id); });
    });
    takeFrom(pooled);
  } else {
    const grade = band.grades[0];
    if (inBand(grade)) takeFrom(await fetchGradeIds(grade));

    if (pickedIds.length < need && maxRadius > 0) {
      const widen = [];
      for (let radius = 1; radius <= maxRadius; radius++) {
        if (grade - radius >= GRADE_MIN && inBand(grade - radius)) widen.push(grade - radius);
        if (grade + radius <= CONTENT_GRADE_MAX && inBand(grade + radius)) widen.push(grade + radius);
      }
      if (widen.length) {
        const lists = await Promise.all(widen.map(fetchGradeIds));
        lists.forEach(takeFrom);
      }
    }
  }

  const rows = await getWordsByIds(pickedIds);
  const byId = new Map(rows.map(function (w) { return [String(w.word_id), w]; }));
  return pickedIds.map(function (id) { return byId.get(id); }).filter(Boolean);
}

/** Same ladder grade only. Oldest studied words come back first once the new pool is empty. */
async function pickRecycledGradeWords(studentId, gradeLevel, count, excludeIds) {
  const db = requireDb();
  const need = Math.max(0, Math.round(Number(count) || 0));
  if (!need) return [];
  const exclude = new Set((excludeIds || []).map(String));
  const grade = Math.round(Number(gradeLevel) || 0);
  const { data: words, error } = await db.from('vocab_words')
    .select('word_id')
    .eq('active', true)
    .eq('grade_level', grade)
    .limit(2000);
  if (error) throw new Error(error.message);
  const ids = [];
  (words || []).forEach(function (row) {
    const id = String(row.word_id || '');
    if (id && !exclude.has(id)) ids.push(id);
  });
  if (!ids.length) return [];
  const gradeIds = new Set(ids);
  const touched = new Map();
  const pageSize = 1000;
  for (let from = 0; from < 20000; from += pageSize) {
    const { data: progress, error: progressError } = await scopeVocabTenant(
      db.from('vocab_student_progress')
        .select('word_id, updated_at')
        .eq('student_id', String(studentId))
        .order('word_id', { ascending: true })
        .range(from, from + pageSize - 1)
    );
    if (progressError) throw new Error(progressError.message);
    const rows = progress || [];
    rows.forEach(function (row) {
      const id = String(row.word_id || '');
      if (gradeIds.has(id)) touched.set(id, Date.parse(row.updated_at || 0) || 0);
    });
    if (rows.length < pageSize) break;
  }
  ids.sort(function (a, b) {
    const ta = touched.has(a) ? touched.get(a) : 0;
    const tb = touched.has(b) ? touched.get(b) : 0;
    if (ta !== tb) return ta - tb;
    return a < b ? -1 : (a > b ? 1 : 0);
  });
  return getWordsByIds(ids.slice(0, need));
}

/* ----------------------------- Placement persistence ----------------------------- */

async function savePlacementResult(studentId, classId, result) {
  const db = requireDb();
  studentId = String(studentId);
  classId = classId ? String(classId) : null;

  // One Placement per student until a teacher explicitly resets placement_at.
  const existing = await getStudentState(studentId);
  if (existing && existing.placement_at) {
    const err = new Error(
      'Placement already completed. Ask your teacher to reset your tier if you need to retake it.'
    );
    err.code = 'PLACEMENT_ALREADY_DONE';
    throw err;
  }

  const classSettings = classId ? await getClassSettings(classId) : null;
  const row = {
    tenant_id: getVocabTenantId(),
    student_id: studentId,
    class_id: classId,
    grade_level: Math.round(result.gradeLevel),
    tier_name: result.tier && result.tier.name,
    rating_score: RATING_START,
    promotion_score: 0,
    promotion_shield_count: 0,
    last_active_at: new Date().toISOString(),
    placement_accuracy: result.accuracy,
    placement_at: new Date().toISOString(),
    vocab_level: Math.round(Math.max(1, Math.min(12.9, Number(result.abilityGrade != null ? result.abilityGrade : result.gradeLevel) || 4)) * 100) / 100,
    updated_at: new Date().toISOString()
  };
  if (classSettings && classSettings.reading_enabled) row.skill_tier_init_at = new Date().toISOString();
  const { error } = await db.from('vocab_student_state').upsert(row, {
    onConflict: 'tenant_id,student_id'
  });
  if (error) throw new Error(error.message);
  return { ok: true };
}

async function getStudentState(studentId) {
  const db = requireDb();
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_student_state').select('*').eq('student_id', String(studentId))
  ).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

async function assertPlacementNotDone(studentId) {
  const state = await getStudentState(studentId);
  if (state && state.placement_at) {
    const err = new Error(
      'Placement already completed. Ask your teacher to reset your tier if you need to retake it.'
    );
    err.code = 'PLACEMENT_ALREADY_DONE';
    throw err;
  }
  return state;
}

/* ----------------------------- Class settings ----------------------------- */

async function getClassSettings(classId) {
  const db = requireDb();
  classId = String(classId);
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_class_settings').select('*').eq('class_id', classId)
  ).maybeSingle();
  if (error) throw new Error(error.message);
  const row = data || {
    class_id: classId,
    daily_target: DEFAULT_DAILY_TARGET,
    pass_threshold: DEFAULT_PASS_THRESHOLD,
    reward_tier: DEFAULT_REWARD_TIER,
    max_daily_sessions: DEFAULT_MAX_DAILY_SESSIONS
  };
  if (row.max_daily_sessions == null) row.max_daily_sessions = DEFAULT_MAX_DAILY_SESSIONS;
  return row;
}

async function saveClassSettings(classId, opts) {
  const db = requireDb();
  classId = String(classId);
  opts = opts || {};
  const existing = await getClassSettings(classId);
  const dailyTarget = Math.max(3, Math.min(60, Math.round(Number(opts.dailyTarget) || DEFAULT_DAILY_TARGET)));
  const passThreshold = Math.max(30, Math.min(100, Math.round(Number(opts.passThreshold) || DEFAULT_PASS_THRESHOLD)));
  const maxSessions = Math.max(1, Math.min(5, Math.round(
    Number(opts.maxDailySessions != null ? opts.maxDailySessions : existing.max_daily_sessions) || DEFAULT_MAX_DAILY_SESSIONS
  )));
  // reward_tier kept in DB for backwards compat; grants now use rollLuckyPrize.
  const rewardTier = String(opts.rewardTier || existing.reward_tier || DEFAULT_REWARD_TIER).trim() || DEFAULT_REWARD_TIER;
  const row = {
    tenant_id: getVocabTenantId(),
    class_id: classId,
    daily_target: dailyTarget,
    pass_threshold: passThreshold,
    reward_tier: rewardTier,
    max_daily_sessions: maxSessions,
    reading_enabled: opts.readingEnabled != null ? !!opts.readingEnabled : !!existing.reading_enabled,
    reading_required: opts.readingRequired != null ? !!opts.readingRequired : existing.reading_required !== false,
    game_enabled: opts.gameEnabled != null ? !!opts.gameEnabled : !!existing.game_enabled,
    updated_at: new Date().toISOString()
  };
  const { error } = await db.from('vocab_class_settings').upsert(row, {
    onConflict: 'tenant_id,class_id'
  });
  if (error) throw new Error(error.message);
  if (row.reading_enabled && !existing.reading_enabled) {
    row.skillTierInit = await require('./readingLearningService').initSkillTierForClass(classId);
  }
  return row;
}

/* ----------------------------- Daily quest + SRS ----------------------------- */

function baseMaxSessions(settings) {
  return Math.max(1, Number(settings && settings.max_daily_sessions) || DEFAULT_MAX_DAILY_SESSIONS);
}

function extraSessionsGranted(daily) {
  return Math.max(0, Math.round(Number(daily && daily.extra_sessions_granted) || 0));
}

/**
 * Optional per-student hard ceiling (1–10). null/invalid → no personal limit.
 */
function studentSetsCeiling(studentState) {
  if (!studentState || studentState.daily_sets_cap == null || studentState.daily_sets_cap === '') return null;
  const n = Math.round(Number(studentState.daily_sets_cap));
  if (!Number.isFinite(n)) return null;
  return Math.max(1, Math.min(SELF_SERVE_DAILY_MAX, n));
}

/** Ceiling used when students self-extend from Mission Complete. */
function selfServeCeiling(studentState) {
  const personal = studentSetsCeiling(studentState);
  return personal != null ? personal : SELF_SERVE_DAILY_MAX;
}

/** Hard ceiling for effective max (personal cap, else absolute 20 for teacher grants). */
function hardDailyCeiling(studentState) {
  const personal = studentSetsCeiling(studentState);
  return personal != null ? personal : ABSOLUTE_MAX_DAILY_SETS;
}

/**
 * Keep ~2 Vocab : 1 Reading as the daily cap grows (1 Reading per 3 slots).
 * Vocab reopens after READING_FAILS_TO_UNLOCK_VOCAB failed Reading tries so no one gets stuck.
 */
function readingSlotRule(settings, daily, studentState) {
  const off = { required: false, vocabLocked: false, readingFails: 0, requiredReading: 0 };
  if (!settings || !settings.reading_enabled || settings.reading_required === false) return off;
  const max = effectiveMaxSessions(settings, daily, studentState);
  if (max < 2) return off;
  const sessions = Math.max(0, Number(daily && daily.sessions_completed) || 0);
  const readingSets = Math.max(0, Number(daily && daily.reading_sets_completed) || 0);
  const readingFails = Math.max(0, (Number(daily && daily.reading_attempts) || 0) - readingSets);
  const requiredReading = Math.max(1, Math.floor(max / 3));
  const missing = Math.max(0, requiredReading - readingSets);
  const slotsLeft = Math.max(0, max - sessions);
  const vocabLocked = missing > 0 &&
    slotsLeft <= missing &&
    sessions < max &&
    readingFails < READING_FAILS_TO_UNLOCK_VOCAB;
  return { required: true, vocabLocked: vocabLocked, readingFails: readingFails, requiredReading: requiredReading };
}

/** How many more sets the student can unlock from Mission Complete (0 / 1 / 3). */
function nextSelfServeGrant(settings, daily, studentState) {
  const used = Math.max(0, Math.round(Number(daily && daily.sessions_completed) || 0));
  const current = effectiveMaxSessions(settings, daily, studentState);
  const ceiling = selfServeCeiling(studentState);
  if (used < current) return 0;
  if (current >= ceiling) return 0;
  if (current >= ceiling - 1) return ceiling - current;
  return Math.min(3, ceiling - current);
}

function moreTodayInfo(settings, daily, studentState) {
  const nextGrant = nextSelfServeGrant(settings, daily, studentState);
  const ceiling = selfServeCeiling(studentState);
  return {
    canRequestMore: nextGrant > 0,
    nextMoreGrant: nextGrant,
    selfServeMax: ceiling,
    dailySetsCap: studentSetsCeiling(studentState)
  };
}

/** Class daily cap + teacher-granted extras (clamped by absolute or personal ceiling). */
function effectiveMaxSessions(settings, daily, studentState) {
  return Math.min(
    hardDailyCeiling(studentState),
    baseMaxSessions(settings) + extraSessionsGranted(daily)
  );
}

async function getOrCreateDailyProgress(studentId, classId, dailyTarget) {
  const db = requireDb();
  studentId = String(studentId);
  const date = todayStr();
  const { data: existing, error: readErr } = await scopeVocabTenant(
    db.from('vocab_daily_progress').select('*').eq('student_id', studentId).eq('quest_date', date)
  ).maybeSingle();
  if (readErr) throw new Error(readErr.message);
  if (existing) {
    if (existing.extra_sessions_granted == null) existing.extra_sessions_granted = 0;
    return existing;
  }

  const row = {
    tenant_id: getVocabTenantId(),
    student_id: studentId,
    class_id: classId ? String(classId) : null,
    quest_date: date,
    target_count: dailyTarget,
    studied_count: 0,
    studied_word_ids: '[]',
    test_attempts: 0,
    test_passed: false,
    sessions_completed: 0,
    extra_sessions_granted: 0
  };
  const { data: inserted, error: insErr } = await db.from('vocab_daily_progress').insert(row).select().maybeSingle();
  if (insErr) throw new Error(insErr.message);
  return inserted || row;
}

/**
 * Teacher LMS: grant N more Vocab sets for today (Pacific).
 * Extends today's effective cap; rewarded like normal sets.
 */
/**
 * Teacher: set (or clear) this student's daily booster ceiling (1–10).
 * null/empty clears the personal cap (back to global self-serve max of 10).
 */
async function setStudentDailySetsCap(studentId, classId, rawCap) {
  const id = String(studentId || '').trim();
  const cid = String(classId || '').trim();
  if (!id) throw new Error('studentId is required.');
  if (!cid) throw new Error('classId is required.');

  let cap = null;
  if (rawCap != null && rawCap !== '') {
    cap = Math.round(Number(rawCap));
    if (!Number.isFinite(cap) || cap < 1 || cap > SELF_SERVE_DAILY_MAX) {
      throw new Error('Daily sets cap must be between 1 and ' + SELF_SERVE_DAILY_MAX + ', or empty for default.');
    }
  }

  const state = await getStudentState(id);
  if (!state) throw new Error('Student has no Vocab placement yet.');

  const db = requireDb();
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_student_state')
      .update({
        daily_sets_cap: cap,
        class_id: cid,
        updated_at: new Date().toISOString()
      })
      .eq('student_id', id)
  ).select('*').maybeSingle();
  if (error) throw new Error(error.message);

  const settings = await getClassSettings(cid);
  const daily = await getOrCreateDailyProgress(id, cid, settings.daily_target);
  const maxSessions = effectiveMaxSessions(settings, daily, data || Object.assign({}, state, { daily_sets_cap: cap }));
  const sessionsCompleted = Math.max(0, Math.round(Number(daily.sessions_completed) || 0));

  if (isHostTenant()) try {
    await logStudentActivity({
      classId: cid,
      studentId: id,
      studentName: '',
      kind: 'vocab_daily_sets_cap',
      title: cap == null ? 'Cleared daily booster cap (default 10)' : ('Set daily booster cap to ' + cap),
      detail: 'cap ' + (cap == null ? 'default' : cap) + ' · effective today ' + maxSessions,
      meta: { dailySetsCap: cap, maxSessions: maxSessions, sessionsCompleted: sessionsCompleted }
    });
  } catch (e) {
    console.warn('setStudentDailySetsCap audit', e.message || e);
  }

  try {
    const { invalidateWorkCache } = require('./workCacheService');
    invalidateWorkCache(cid);
  } catch (_) { /* optional */ }

  return {
    ok: true,
    studentId: id,
    classId: cid,
    dailySetsCap: cap,
    maxSessions: maxSessions,
    sessionsCompleted: sessionsCompleted,
    remainingSets: Math.max(0, maxSessions - sessionsCompleted),
    selfServeMax: selfServeCeiling(data || { daily_sets_cap: cap })
  };
}

async function grantExtraDailySessions(studentId, classId, addCount) {
  const id = String(studentId || '').trim();
  const cid = String(classId || '').trim();
  const add = Math.max(1, Math.min(10, Math.round(Number(addCount) || 0)));
  if (!id) throw new Error('studentId is required.');
  if (!cid) throw new Error('classId is required.');

  const [settings, state] = await Promise.all([getClassSettings(cid), getStudentState(id)]);
  const daily = await getOrCreateDailyProgress(id, cid, settings.daily_target);
  const beforeExtra = extraSessionsGranted(daily);
  const base = baseMaxSessions(settings);
  const ceiling = hardDailyCeiling(state);
  const room = Math.max(0, ceiling - base - beforeExtra);
  const granted = Math.min(add, room);
  if (granted <= 0) {
    throw new Error('This student already has the maximum sets allowed for today (' + ceiling + ').');
  }

  const afterExtra = beforeExtra + granted;
  const db = requireDb();
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_daily_progress')
      .update({
        extra_sessions_granted: afterExtra,
        updated_at: new Date().toISOString()
      })
      .eq('student_id', id)
      .eq('quest_date', daily.quest_date)
  ).select('*').maybeSingle();
  if (error) throw new Error(error.message);

  const row = data || Object.assign({}, daily, { extra_sessions_granted: afterExtra });
  const sessionsCompleted = Math.max(0, Math.round(Number(row.sessions_completed) || 0));
  const maxSessions = effectiveMaxSessions(settings, row, state);

  if (isHostTenant()) try {
    await logStudentActivity({
      classId: cid,
      studentId: id,
      studentName: '',
      kind: 'vocab_extra_sets_grant',
      title: 'Granted +' + granted + ' Vocab set(s) today',
      detail: 'extra ' + beforeExtra + ' → ' + afterExtra + ' · effective cap ' + maxSessions,
      meta: {
        granted: granted,
        extraBefore: beforeExtra,
        extraAfter: afterExtra,
        baseMaxSessions: base,
        maxSessions: maxSessions,
        sessionsCompleted: sessionsCompleted,
        questDate: daily.quest_date,
        dailySetsCap: studentSetsCeiling(state)
      }
    });
  } catch (e) {
    console.warn('grantExtraDailySessions audit', e.message || e);
  }

  try {
    const { invalidateWorkCache } = require('./workCacheService');
    invalidateWorkCache(cid);
  } catch (_) { /* optional */ }

  return {
    ok: true,
    studentId: id,
    classId: cid,
    questDate: daily.quest_date,
    granted: granted,
    extraSessionsGranted: afterExtra,
    baseMaxSessions: base,
    maxSessions: maxSessions,
    sessionsCompleted: sessionsCompleted,
    remainingSets: Math.max(0, maxSessions - sessionsCompleted),
    dailySetsCap: studentSetsCeiling(state)
  };
}

/**
 * Student self-serve: from Mission Complete, unlock +3 (or final +1) up to SELF_SERVE_DAILY_MAX.
 */
async function requestMoreDailySessions(studentId, classId) {
  const id = String(studentId || '').trim();
  const cid = String(classId || '').trim();
  if (!id) throw new Error('studentId is required.');
  if (!cid) throw new Error('classId is required.');

  const [settings, state] = await Promise.all([getClassSettings(cid), getStudentState(id)]);
  const daily = await getOrCreateDailyProgress(id, cid, settings.daily_target);
  const add = nextSelfServeGrant(settings, daily, state);
  if (add <= 0) {
    const err = new Error('You already finished all the bonus sets for today. Come back tomorrow!');
    err.code = 'NO_MORE_TODAY';
    throw err;
  }

  const beforeExtra = extraSessionsGranted(daily);
  const base = baseMaxSessions(settings);
  const ceiling = selfServeCeiling(state);
  const room = Math.max(0, ceiling - base - beforeExtra);
  const granted = Math.min(add, room);
  if (granted <= 0) {
    const err = new Error('You already finished all the bonus sets for today. Come back tomorrow!');
    err.code = 'NO_MORE_TODAY';
    throw err;
  }

  const afterExtra = beforeExtra + granted;
  const db = requireDb();
  const { data, error } = await scopeVocabTenant(
    db.from('vocab_daily_progress')
      .update({
        extra_sessions_granted: afterExtra,
        updated_at: new Date().toISOString()
      })
      .eq('student_id', id)
      .eq('quest_date', daily.quest_date)
  ).select('*').maybeSingle();
  if (error) throw new Error(error.message);

  const row = data || Object.assign({}, daily, { extra_sessions_granted: afterExtra });
  const sessionsCompleted = Math.max(0, Math.round(Number(row.sessions_completed) || 0));
  const maxSessions = effectiveMaxSessions(settings, row, state);

  if (isHostTenant()) try {
    await logStudentActivity({
      classId: cid,
      studentId: id,
      studentName: '',
      kind: 'vocab_extra_sets_self',
      title: 'Student unlocked +' + granted + ' more set(s) today',
      detail: 'self-serve extra ' + beforeExtra + ' → ' + afterExtra + ' · cap ' + maxSessions,
      meta: {
        granted: granted,
        extraBefore: beforeExtra,
        extraAfter: afterExtra,
        baseMaxSessions: base,
        maxSessions: maxSessions,
        sessionsCompleted: sessionsCompleted,
        questDate: daily.quest_date,
        selfServe: true,
        dailySetsCap: studentSetsCeiling(state)
      }
    });
  } catch (e) {
    console.warn('requestMoreDailySessions audit', e.message || e);
  }

  try {
    const { invalidateWorkCache } = require('./workCacheService');
    invalidateWorkCache(cid);
  } catch (_) { /* optional */ }

  return Object.assign({
    ok: true,
    studentId: id,
    classId: cid,
    questDate: daily.quest_date,
    granted: granted,
    extraSessionsGranted: afterExtra,
    baseMaxSessions: base,
    maxSessions: maxSessions,
    sessionsCompleted: sessionsCompleted,
    remainingSets: Math.max(0, maxSessions - sessionsCompleted),
    dailyComplete: false,
    canStartAnother: sessionsCompleted < maxSessions
  }, moreTodayInfo(settings, row, state));
}

async function getDailyQueue(studentId, classId) {
  const db = requireDb();
  studentId = String(studentId);
  const [settings, state] = await Promise.all([
    getClassSettings(classId),
    getStudentState(studentId)
  ]);
  if (!state || !state.placement_at) {
    const err = new Error('Finish the Placement test before starting today\'s words.');
    err.code = 'PLACEMENT_REQUIRED';
    throw err;
  }
  const gradeLevel = vocabContentLadderGrade(state, settings);
  const daily = await getOrCreateDailyProgress(studentId, classId, settings.daily_target);
  const sessionsCompleted = Math.max(0, Number(daily.sessions_completed) || 0);
  const baseMax = baseMaxSessions(settings);
  const extraGranted = extraSessionsGranted(daily);
  const maxSessions = effectiveMaxSessions(settings, daily, state);
  const canStartAnother = sessionsCompleted < maxSessions;
  if (!canStartAnother) {
    return Object.assign({
      date: daily.quest_date,
      targetCount: settings.daily_target,
      passThreshold: settings.pass_threshold,
      studiedCount: daily.studied_count,
      testPassed: !!daily.test_passed,
      testAttempts: daily.test_attempts,
      sessionsCompleted: sessionsCompleted,
      maxSessions: maxSessions,
      baseMaxSessions: baseMax,
      extraSessionsGranted: extraGranted,
      canStartAnother: false,
      dailyComplete: true,
      words: []
    }, moreTodayInfo(settings, daily, state));
  }
  const slotRule = readingSlotRule(settings, daily, state);
  if (slotRule.vocabLocked) {
    return Object.assign({
      date: daily.quest_date,
      targetCount: settings.daily_target,
      passThreshold: settings.pass_threshold,
      studiedCount: daily.studied_count,
      testPassed: !!daily.test_passed,
      testAttempts: daily.test_attempts,
      sessionsCompleted: sessionsCompleted,
      maxSessions: maxSessions,
      baseMaxSessions: baseMax,
      extraSessionsGranted: extraGranted,
      canStartAnother: true,
      dailyComplete: false,
      readingRequired: true,
      readingFails: slotRule.readingFails,
      words: []
    }, moreTodayInfo(settings, daily, state));
  }

  let studiedToday = [];
  try {
    studiedToday = JSON.parse(daily.studied_word_ids || '[]');
  } catch (e) {
    studiedToday = [];
  }

  const target = Math.max(1, Number(settings.daily_target) || DEFAULT_DAILY_TARGET);
  const stealthCount = Math.min(3, Math.max(2, 2 + Math.floor(Math.random() * 2)));
  const newCount = Math.max(0, target - stealthCount);
  const { pickStealthReviewIds } = require('./vocabWeeklyDungeonService');

  const [seenResult, stealthResult] = await Promise.all([
    scopeVocabTenant(
      db.from('vocab_student_progress').select('word_id').eq('student_id', studentId)
    ),
    pickStealthReviewIds(studentId, stealthCount, studiedToday).catch(function (e) {
      console.warn('pickStealthReviewIds', e.message || e);
      return [];
    })
  ]);
  const seenRows = seenResult && seenResult.data;
  let stealthIds = stealthResult || [];
  const seenIds = (seenRows || []).map(r => r.word_id).concat(studiedToday);

  // Fallback stealth pool: due SRS cards not already studied today.
  if (stealthIds.length < stealthCount) {
    const nowIso = new Date().toISOString();
    const { data: due } = await scopeVocabTenant(
      db.from('vocab_student_progress')
        .select('word_id')
        .eq('student_id', studentId)
        .lte('next_due_at', nowIso)
        .order('next_due_at', { ascending: true })
        .limit(target)
    );
    const studiedSet = new Set(studiedToday.map(String));
    const stealthSet = new Set(stealthIds.map(String));
    (due || []).forEach(function (row) {
      if (stealthIds.length >= stealthCount) return;
      const id = String(row.word_id || '');
      if (!id || studiedSet.has(id) || stealthSet.has(id)) return;
      stealthSet.add(id);
      stealthIds.push(id);
    });
  }

  let reviewWords = await getWordsByIds(stealthIds);
  reviewWords.sort(function (a, b) {
    return stealthIds.indexOf(a.word_id) - stealthIds.indexOf(b.word_id);
  });
  const excludeForNew = seenIds.concat(stealthIds);
  let fresh = await pickWordsForGrade(
    gradeLevel,
    Math.max(newCount, target - reviewWords.length),
    excludeForNew,
    { maxRadius: 0 }
  );
  if (sessionsCompleted > 0) {
    const studiedSet = new Set(studiedToday.map(String));
    reviewWords = reviewWords.filter(function (w) { return !studiedSet.has(String(w.word_id)); });
    fresh = fresh.filter(function (w) { return !studiedSet.has(String(w.word_id)); });
    if (reviewWords.length + fresh.length < target) {
      const more = await pickWordsForGrade(
        gradeLevel,
        target - reviewWords.length - fresh.length,
        excludeForNew.concat(fresh.map(function (w) { return w.word_id; })),
        { maxRadius: 0 }
      );
      fresh = fresh.concat(more);
    }
  }
  if (reviewWords.length + fresh.length < target) {
    const used = reviewWords.concat(fresh).map(function (w) { return w.word_id; }).concat(studiedToday);
    const recycled = await pickRecycledGradeWords(
      studentId,
      gradeLevel,
      target - reviewWords.length - fresh.length,
      used
    );
    fresh = fresh.concat(recycled);
  }

  let words = reviewWords.concat(fresh);
  // Interleave so stealth reviews are not a visible block at the front.
  const mixed = [];
  const a = reviewWords.slice();
  const b = fresh.slice();
  while (mixed.length < target && (a.length || b.length)) {
    if (b.length && (mixed.length % 4 !== 3 || !a.length)) mixed.push(b.shift());
    else if (a.length) mixed.push(a.shift());
    else if (b.length) mixed.push(b.shift());
  }
  words = mixed.length ? mixed : words;

  return Object.assign({
    date: daily.quest_date,
    targetCount: settings.daily_target,
    passThreshold: settings.pass_threshold,
    studiedCount: daily.studied_count,
    testPassed: !!daily.test_passed,
    testAttempts: daily.test_attempts,
    sessionsCompleted: sessionsCompleted,
    maxSessions: maxSessions,
    baseMaxSessions: baseMax,
    extraSessionsGranted: extraGranted,
    canStartAnother: canStartAnother,
    dailyComplete: false,
    readingRequired: false,
    readingFails: slotRule.readingFails,
    sequenceMode: 'dual_process',
    stealthReviewCount: reviewWords.length,
    words: words.slice(0, target)
  }, moreTodayInfo(settings, daily, state));
}

async function recordReview(studentId, classId, wordId, correct) {
  const db = requireDb();
  studentId = String(studentId);
  wordId = String(wordId);
  const { data: existing, error: readErr } = await scopeVocabTenant(
    db.from('vocab_student_progress').select('*').eq('student_id', studentId).eq('word_id', wordId)
  ).maybeSingle();
  if (readErr) throw new Error(readErr.message);

  let box = existing ? existing.box : 0;
  box = correct ? Math.min(MAX_BOX, box + 1) : 0;
  const intervalDays = BOX_INTERVAL_DAYS[box];
  const nextDueAt = new Date(Date.now() + intervalDays * 24 * 60 * 60 * 1000).toISOString();

  const row = {
    tenant_id: getVocabTenantId(),
    student_id: studentId,
    class_id: classId ? String(classId) : null,
    word_id: wordId,
    box,
    next_due_at: nextDueAt,
    correct_count: (existing ? existing.correct_count : 0) + (correct ? 1 : 0),
    wrong_count: (existing ? existing.wrong_count : 0) + (correct ? 0 : 1),
    last_result: !!correct,
    updated_at: new Date().toISOString()
  };
  const { error } = await db.from('vocab_student_progress').upsert(row, {
    onConflict: 'tenant_id,student_id,word_id'
  });
  if (error) throw new Error(error.message);

  const settings = await getClassSettings(classId);
  const daily = await getOrCreateDailyProgress(studentId, classId, settings.daily_target);
  const studiedIds = new Set(JSON.parse(daily.studied_word_ids || '[]'));
  studiedIds.add(wordId);
  const studiedList = Array.from(studiedIds);
  const { error: updErr } = await db.from('vocab_daily_progress').update({
    studied_count: studiedList.length,
    studied_word_ids: JSON.stringify(studiedList),
    updated_at: new Date().toISOString()
  }).eq('tenant_id', getVocabTenantId()).eq('student_id', studentId).eq('quest_date', daily.quest_date);
  if (updErr) throw new Error(updErr.message);

  try {
    await touchLastActive(studentId);
  } catch (e) { /* ignore */ }

  return { box, nextDueAt, studiedCount: studiedList.length, targetCount: settings.daily_target };
}

/**
 * Batch SRS updates after a daily test submit (one read + one upsert vs N sequential recordReview calls).
 */
async function batchRecordTestReviews(studentId, classId, answers) {
  const db = requireDb();
  studentId = String(studentId);
  classId = classId ? String(classId) : null;
  const items = (answers || []).filter(function (a) { return a && a.wordId; });
  if (!items.length) return { updated: 0 };

  const correctByWord = {};
  items.forEach(function (a) {
    correctByWord[String(a.wordId)] = !!a.correct;
  });
  const wordIds = Object.keys(correctByWord);
  if (!wordIds.length) return { updated: 0 };

  const { data: existingRows, error: readErr } = await scopeVocabTenant(
    db.from('vocab_student_progress').select('*').eq('student_id', studentId).in('word_id', wordIds)
  );
  if (readErr) throw new Error(readErr.message);
  const byWordId = new Map((existingRows || []).map(function (r) {
    return [String(r.word_id), r];
  }));

  const rows = wordIds.map(function (wid) {
    const correct = !!correctByWord[wid];
    const existing = byWordId.get(wid);
    let box = existing ? existing.box : 0;
    box = correct ? Math.min(MAX_BOX, box + 1) : 0;
    const intervalDays = BOX_INTERVAL_DAYS[box];
    const nextDueAt = new Date(Date.now() + intervalDays * 24 * 60 * 60 * 1000).toISOString();
    return {
      tenant_id: getVocabTenantId(),
      student_id: studentId,
      class_id: classId,
      word_id: wid,
      box: box,
      next_due_at: nextDueAt,
      correct_count: (existing ? existing.correct_count : 0) + (correct ? 1 : 0),
      wrong_count: (existing ? existing.wrong_count : 0) + (correct ? 0 : 1),
      last_result: correct,
      updated_at: new Date().toISOString()
    };
  });

  const { error } = await db.from('vocab_student_progress').upsert(rows, {
    onConflict: 'tenant_id,student_id,word_id'
  });
  if (error) throw new Error(error.message);

  const settings = await getClassSettings(classId);
  const daily = await getOrCreateDailyProgress(studentId, classId, settings.daily_target);
  const studiedIds = new Set(JSON.parse(daily.studied_word_ids || '[]'));
  wordIds.forEach(function (id) { studiedIds.add(id); });
  const studiedList = Array.from(studiedIds);
  const { error: updErr } = await db.from('vocab_daily_progress').update({
    studied_count: studiedList.length,
    studied_word_ids: JSON.stringify(studiedList),
    updated_at: new Date().toISOString()
  }).eq('tenant_id', getVocabTenantId()).eq('student_id', studentId).eq('quest_date', daily.quest_date);
  if (updErr) throw new Error(updErr.message);

  try {
    await touchLastActive(studentId);
  } catch (e) { /* ignore */ }

  return { updated: rows.length, studiedCount: studiedList.length };
}

/** Grant a random Lucky Draw ticket (same weighted roll as a student spin). */
async function grantDailyReward(classId, studentId, source) {
  // Host Lucky Draw tables are keyed by bare student_id, so guest schools use their own ticket table.
  if (!isHostTenant()) {
    return require('./vocabGuestLuckyDraw').grantGuestTicket(classId, studentId, source || 'vocab');
  }
  const { saveLuckyDrawTicket, rollLuckyPrize } = require('./luckyDrawService');
  const rolled = await rollLuckyPrize();
  return saveLuckyDrawTicket(classId, studentId, rolled.tier, rolled.prizeText);
}

/** Tier-scaled Dollar bonus, granted every day the quest test passes (skips $0 tiers). */
async function grantTierDollarBonus(classId, studentId, tierName, options) {
  const name = String(tierName || '');
  const tierAmount = DAILY_DOLLAR_BONUS_BY_TIER[name] || 0;
  const effort = LOW_TIER_EFFORT_BONUS[name] || 0;
  const fullAmount = Math.round((tierAmount + effort) * 10) / 10;
  const reduced = !!(options && options.reduced);
  const multiplier = Math.max(1, Number(options && options.multiplier) || 1);
  // 3rd+ try of the same set: drop the low-tier extra, and shave $0.50 off higher tiers
  // so a late clear is never the same as a clean pass.
  const lateBase = effort > 0
    ? tierAmount
    : Math.max(0.5, Math.round((tierAmount - 0.5) * 10) / 10);
  const base = reduced ? lateBase : fullAmount;
  const amount = Math.round(base * multiplier * 10) / 10;
  if (amount <= 0) return null;
  const notePrefix = options && options.notePrefix
    ? String(options.notePrefix)
    : (reduced
      ? 'Vocab daily quest late clear (' + tierName + ')'
      : 'Vocab daily quest (' + tierName + ')');
  const note = multiplier > 1 ? (notePrefix + ' ×' + multiplier) : notePrefix;
  // Guest tenants keep their own dollar ledger: report the amount, the guest app credits it.
  if (!isHostTenant()) {
    return { amount, tierName, fullAmount, reduced, multiplier, note, creditedBy: 'guest' };
  }
  await applyDollarAdjustment(classId, studentId, amount, note);
  return { amount, tierName, fullAmount, reduced, multiplier, note, creditedBy: 'host' };
}

/** How many times this student has already submitted the current set today (0 before first submit). */
async function countPriorSetAttempts(studentId, questDate, setIndex) {
  const db = requireDb();
  const { count, error } = await scopeVocabTenant(db
    .from('vocab_test_attempts')
    .select('id', { count: 'exact', head: true }))
    .eq('student_id', String(studentId))
    .eq('quest_date', String(questDate))
    .eq('set_index', Number(setIndex) || 1);
  if (error) {
    console.warn('countPriorSetAttempts', error.message || error);
    return 0;
  }
  return Math.max(0, Number(count) || 0);
}

/**
 * Tier mastery: share of current-grade bank words with correct_count >= 1.
 */
async function getTierMastery(studentId, gradeLevel) {
  const db = requireDb();
  studentId = String(studentId);
  const grade = Math.max(GRADE_MIN, Math.min(GRADE_MAX, Math.round(Number(gradeLevel) || 6)));

  const { count: tierCount, error: countErr } = await db
    .from('vocab_words')
    .select('word_id', { count: 'exact', head: true })
    .eq('active', true)
    .eq('grade_level', grade);
  if (countErr) throw new Error(countErr.message);
  const tierWords = Number(tierCount) || 0;

  if (!tierWords) {
    return {
      gradeLevel: grade,
      tierWords: 0,
      mastered: 0,
      remaining: 0,
      percent: 0,
      promoteAt: Math.round(MASTERY_PROMOTE_AT * 100),
      ready: false
    };
  }

  // Fetch progress for this student, then filter to current-grade word ids.
  const PAGE = 1000;
  let offset = 0;
  const progressRows = [];
  for (;;) {
    const { data, error } = await scopeVocabTenant(
      db.from('vocab_student_progress')
        .select('word_id, correct_count')
        .eq('student_id', studentId)
        .gt('correct_count', 0)
        .range(offset, offset + PAGE - 1)
    );
    if (error) throw new Error(error.message);
    if (!data || !data.length) break;
    progressRows.push.apply(progressRows, data);
    if (data.length < PAGE) break;
    offset += PAGE;
  }

  const progressedIds = progressRows.map(function (r) { return r.word_id; });
  let mastered = 0;
  if (progressedIds.length) {
    for (let i = 0; i < progressedIds.length; i += 200) {
      const slice = progressedIds.slice(i, i + 200);
      const { data: matched, error: mErr } = await db
        .from('vocab_words')
        .select('word_id')
        .eq('active', true)
        .eq('grade_level', grade)
        .in('word_id', slice);
      if (mErr) throw new Error(mErr.message);
      mastered += (matched || []).length;
    }
  }

  const percent = Math.round((mastered / tierWords) * 1000) / 10;
  const need = Math.ceil(tierWords * MASTERY_PROMOTE_AT);
  const remaining = Math.max(0, need - mastered);
  return {
    gradeLevel: grade,
    tierWords: tierWords,
    mastered: mastered,
    remaining: remaining,
    percent: percent,
    promoteAt: Math.round(MASTERY_PROMOTE_AT * 100),
    ready: mastered / tierWords >= MASTERY_PROMOTE_AT
  };
}

/**
 * After a scored set: promotion_score may promote/demote.
 * Bank mastery % remains display-only (never wiped on demotion).
 */
async function applyMasteryPromotion(studentId) {
  const state = (await getStudentState(studentId)) || {};
  if (!state.placement_at) {
    return {
      gradeLevel: state.grade_level || null,
      tierName: state.tier_name || null,
      ratingScore: state.rating_score != null ? Number(state.rating_score) : null,
      promotionScore: 0,
      promotionScoreMax: PROMOTE_AT,
      promoted: null,
      demoted: null,
      mastery: null,
      shieldCount: 0
    };
  }
  const grade = clampLadderGrade(state.grade_level || 6);
  const mastery = await getTierMastery(studentId, grade);
  const progress = promotionProgressFromState(state);
  return {
    gradeLevel: grade,
    tierName: state.tier_name || tierForGrade(grade).name,
    ratingScore: state.rating_score != null ? Number(state.rating_score) : RATING_START,
    promotionScore: progress.promotionScore,
    promotionScoreMax: progress.promotionScoreMax,
    promotionPercent: progress.promotionPercent,
    remainingToPromote: progress.remainingToPromote,
    shieldCount: progress.shieldCount,
    promoted: null,
    demoted: null,
    mastery: mastery
  };
}

/** Share of first-try answers that were correct (null when there were none). */
function firstTryAccuracy(answers) {
  const first = (answers || []).filter(function (a) {
    return a && !a.isRetry && String(a.attempt || 'first').toLowerCase() === 'first';
  });
  if (!first.length) return null;
  return first.filter(function (a) { return a.correct; }).length / first.length;
}

async function recordDailyTestResult(studentId, classId, correctCount, totalCount, answers) {
  const db = requireDb();
  studentId = String(studentId);
  const settings = await getClassSettings(classId);
  const state = await getStudentState(studentId);
  if (!state || !state.placement_at) {
    const err = new Error('Finish the Placement test before taking the daily test.');
    err.code = 'PLACEMENT_REQUIRED';
    throw err;
  }
  const daily = await getOrCreateDailyProgress(studentId, classId, settings.daily_target);
  const total = Math.max(1, Number(totalCount) || 0);
  const correct = Math.max(0, Math.min(total, Math.round(Number(correctCount) || 0)));
  const score = Math.round((correct / total) * 1000) / 10;
  const passed = score >= settings.pass_threshold;
  const sessionsBefore = Math.max(0, Number(daily.sessions_completed) || 0);
  const attemptIndex = Math.max(0, Number(daily.test_attempts) || 0) + 1;
  const setIndex = sessionsBefore + 1;
  const priorSetAttempts = await countPriorSetAttempts(studentId, daily.quest_date, setIndex);
  const setAttemptIndex = priorSetAttempts + 1;
  const luckyDrawEligible = setAttemptIndex <= MAX_FULL_REWARD_SET_ATTEMPTS;
  const rewardReduced = setAttemptIndex > MAX_FULL_REWARD_SET_ATTEMPTS;
  const luckyDrawOn = await require('./vocabGuestLuckyDraw').isLuckyDrawOn();

  const scoredAnswers = Array.isArray(answers) && answers.length
    ? answers
    : buildSyntheticAnswers(correctCount, total);
  const isRestudyRetest = scoredAnswers.some(function (a) {
    return a && (a.isRetry || String(a.attempt || '').toLowerCase() === 'retry');
  });
  const restudyWordCount = scoredAnswers.filter(function (a) {
    return a && (a.isRetry || String(a.attempt || '').toLowerCase() === 'retry');
  }).length;

  const update = {
    test_attempts: attemptIndex,
    test_score: score,
    test_passed: !!daily.test_passed || passed,
    updated_at: new Date().toISOString()
  };

  let reward = null;
  let dollarBonus = null;
  let streakInfo = null;
  let ratingUpdate = null;
  let promotionUpdate = null;
  let sessionsCompleted = sessionsBefore;

  // Skill level first: in English Booster classes the ladder score is derived from it.
  let vocabLevel = null;
  try {
    const firstTries = (scoredAnswers || []).filter(function (a) {
      return a && !a.isRetry && String(a.attempt || 'first').toLowerCase() === 'first';
    });
    const firstCorrect = firstTries.filter(function (a) { return a.correct; }).length;
    vocabLevel = await require('./readingLearningService').adjustSkillLevel(
      studentId,
      'vocab',
      firstTries.length ? firstCorrect / firstTries.length : null,
      firstTries.length
    );
  } catch (e) {
    console.error('vocab skill level', e.message || e);
  }

  // Always apply promotion-score for this attempt (pass or fail / first or retry).
  // Fail → restudy → pass still counts as ONE passed set when they finally clear 100%.
  try {
    promotionUpdate = await applySetPromotionScore(
      studentId,
      scoredAnswers,
      passed ? 'daily_set_pass' : 'daily_set_fail'
    );
  } catch (e) {
    console.error('applySetPromotionScore failed', e.message || e);
  }

  let weeklyXp = null;
  if (promotionUpdate && Number(promotionUpdate.delta) > 0) {
    try {
      weeklyXp = await require('./vocabEngagementService').addWeeklyXp(studentId, promotionUpdate.delta);
    } catch (e) {
      console.error('addWeeklyXp failed', e.message || e);
    }
  }

  const coachLib = require('./vocabCoach');
  const coachFirstTries = (scoredAnswers || []).filter(function (a) {
    return a && !a.isRetry && String(a.attempt || 'first').toLowerCase() === 'first';
  });
  const coachFirstCorrect = coachFirstTries.filter(function (a) { return a.correct; }).length;
  let levelAccuracy = coachFirstTries.length ? coachFirstCorrect / coachFirstTries.length : null;
  if (isRestudyRetest) {
    try {
      const prior = await coachLib.firstVocabSetAccuracy(studentId, daily.quest_date, setIndex);
      if (prior != null) levelAccuracy = prior;
    } catch (e) {
      console.error('vocab coach first try', e.message || e);
    }
  }
  let skillMode = false;
  try {
    skillMode = await require('./vocabPromotionService').isSkillTierMode(state);
  } catch (e) {
    skillMode = false;
  }
  const underLine = coachLib.isUnderSkillLine(levelAccuracy);
  // A first try under 70% must not pay on the later review clear. The set still counts.
  const rewardBlocked = skillMode && underLine && (
    (!isRestudyRetest && !passed) || (isRestudyRetest && passed)
  );
  const withholdPrize = skillMode && isRestudyRetest && passed && underLine;

  if (passed) {
    const maxSessions = effectiveMaxSessions(settings, daily, state);
    if (sessionsBefore >= maxSessions) {
      // Cap reached — score still applied above; no rewards / count bump.
      sessionsCompleted = sessionsBefore;
    } else {
      sessionsCompleted = sessionsBefore + 1;
      update.sessions_completed = sessionsCompleted;
      update.vocab_sets_completed = Math.max(0, Number(daily.vocab_sets_completed) || 0) + 1;
      update.completed_at = daily.completed_at || new Date().toISOString();

      // Attempt 1–2 of this set: Lucky Draw ticket. Attempt 3+: no ticket.
      // Under 70% on the first try: no ticket and no dollars, review included.
      if (luckyDrawEligible && !withholdPrize) {
        try {
          reward = await grantDailyReward(classId, studentId);
          if (reward) update.reward_ticket_id = reward.ticketId;
        } catch (e) {
          console.error('grantDailyReward failed', e.message || e);
        }
      }
      if (!withholdPrize) {
        try {
          const fresh = await getStudentState(studentId);
          const tierName = (fresh && fresh.tier_name) || state.tier_name || tierForGrade(state.grade_level).name;
          dollarBonus = await grantTierDollarBonus(classId, studentId, tierName, {
            reduced: rewardReduced
          });
        } catch (e) {
          console.error('grantTierDollarBonus failed', e.message || e);
        }
      }
      if (sessionsBefore === 0) {
        streakInfo = await bumpStreak(studentId, daily.quest_date);
      }
    }
  }

  try {
    const { bumpWeeklyLearnedWords } = require('./vocabWeeklyDungeonService');
    const setWordIds = scoredAnswers.map(function (a) { return a && a.wordId; }).filter(Boolean);
    await bumpWeeklyLearnedWords(studentId, setWordIds);
  } catch (e) {
    console.error('bumpWeeklyLearnedWords failed', e.message || e);
  }

  try {
    ratingUpdate = await applyMasteryPromotion(studentId);
    if (promotionUpdate) {
      ratingUpdate = Object.assign({}, ratingUpdate, {
        promotionScore: promotionUpdate.promotionScore,
        promotionScoreMax: promotionUpdate.promotionScoreMax,
        promotionPercent: promotionUpdate.promotionPercent,
        remainingToPromote: promotionUpdate.remainingToPromote != null
          ? promotionUpdate.remainingToPromote
          : Math.max(0, (promotionUpdate.promotionScoreMax || PROMOTE_AT) - (promotionUpdate.promotionScore || 0)),
        shieldCount: promotionUpdate.shieldCount,
        promoted: promotionUpdate.promoted,
        demoted: promotionUpdate.demoted,
        subPromoted: promotionUpdate.subPromoted || null,
        subDemoted: promotionUpdate.subDemoted || null,
        fromTierLabel: promotionUpdate.fromTierLabel || null,
        toTierLabel: promotionUpdate.toTierLabel || null,
        tierLevelBefore: promotionUpdate.tierLevelBefore != null ? promotionUpdate.tierLevelBefore : null,
        tierLevelAfter: promotionUpdate.tierLevelAfter != null ? promotionUpdate.tierLevelAfter : null,
        scoreDelta: promotionUpdate.delta,
        gradeLevel: promotionUpdate.gradeLevel,
        tierName: promotionUpdate.tierName,
        tierLevel: promotionUpdate.tierLevel,
        tierLabel: promotionUpdate.tierLabel,
        promotionTestStatus: promotionUpdate.promotionTestStatus,
        promotionTestUnlocked: !!promotionUpdate.promotionTestUnlocked,
        testWins: promotionUpdate.testWins,
        testLosses: promotionUpdate.testLosses,
        notifyUnlock: !!promotionUpdate.notifyUnlock,
        nextTierName: promotionUpdate.nextTierName || null
      });
    }
  } catch (e) {
    console.error('applyMasteryPromotion failed', e.message || e);
  }

  const { error } = await db.from('vocab_daily_progress').update(update)
    .eq('tenant_id', getVocabTenantId()).eq('student_id', studentId).eq('quest_date', daily.quest_date);
  if (error) throw new Error(error.message);

  // Teacher monitoring log — every submit (first try + restudy retests).
  try {
    await db.from('vocab_test_attempts').insert({
      tenant_id: getVocabTenantId(),
      student_id: studentId,
      class_id: classId ? String(classId) : (state.class_id || null),
      quest_date: daily.quest_date,
      attempt_index: attemptIndex,
      set_index: setIndex,
      correct_count: correct,
      total_count: total,
      score: score,
      passed: passed,
      is_restudy_retest: isRestudyRetest,
      restudy_word_count: restudyWordCount,
      promotion_delta: promotionUpdate && promotionUpdate.delta != null ? promotionUpdate.delta : null,
      promotion_score_after: promotionUpdate && promotionUpdate.promotionScore != null
        ? promotionUpdate.promotionScore
        : null,
      sessions_after: sessionsCompleted,
      answers: scoredAnswers.map(function (a) {
        return {
          wordId: a && a.wordId ? a.wordId : null,
          correct: !!(a && a.correct),
          attempt: a && a.attempt ? a.attempt : (a && a.isRetry ? 'retry' : 'first')
        };
      })
    });
  } catch (e) {
    console.error('vocab_test_attempts insert failed', e.message || e);
  }

  // Teacher messenger: VocabBooster virtual contact
  try {
    if (passed && sessionsCompleted > sessionsBefore) {
      const { notifyVocabSetComplete } = require('./vocabMessengerNotify');
      const pu = promotionUpdate || {};
      await notifyVocabSetComplete({
        studentId: studentId,
        classId: classId,
        setIndex: setIndex,
        sessionsCompleted: sessionsCompleted,
        questDate: daily.quest_date,
        correctCount: correct,
        totalCount: total,
        score: score,
        passed: passed,
        isRestudyRetest: isRestudyRetest,
        setAttemptIndex: setAttemptIndex,
        tierName: (ratingUpdate && ratingUpdate.tierName) || pu.tierName || state.tier_name,
        tierLabel: (ratingUpdate && ratingUpdate.tierLabel) || pu.tierLabel,
        promotionScore: pu.promotionScore != null
          ? pu.promotionScore
          : (ratingUpdate && ratingUpdate.promotionScore),
        promotionScoreMax: pu.promotionScoreMax || PROMOTE_AT,
        scoreDelta: pu.delta != null ? pu.delta : null,
        shieldCount: pu.shieldCount,
        demoted: !!pu.demoted,
        subPromoted: !!pu.subPromoted,
        subDemoted: !!pu.subDemoted,
        fromTierLabel: pu.fromTierLabel,
        toTierLabel: pu.toTierLabel,
        fromTier: pu.fromTierLabel,
        toTier: pu.toTierLabel,
        promotionTestUnlocked: !!pu.promotionTestUnlocked,
        notifyUnlock: !!pu.notifyUnlock,
        nextTierName: pu.nextTierName,
        dollarBonus: dollarBonus,
        reward: reward
      });
    } else if (promotionUpdate && promotionUpdate.demoted) {
      const { notifyVocabDemotion } = require('./vocabMessengerNotify');
      await notifyVocabDemotion({
        studentId: studentId,
        classId: classId,
        fromTier: promotionUpdate.fromTierLabel,
        toTier: promotionUpdate.toTierLabel,
        reason: 'Vocab set result'
      });
    }
  } catch (e) {
    console.error('vocab messenger notify set', e.message || e);
  }

  let comboDay = null;
  try {
    if (passed && sessionsCompleted > sessionsBefore) {
      comboDay = await require('./readingLearningService').maybeAwardComboDay(studentId, classId, daily.quest_date);
    }
  } catch (e) {
    console.error('vocab combo day', e.message || e);
  }

  const dailyComplete = sessionsCompleted >= effectiveMaxSessions(settings, daily, state);
  let newBadges = [];
  try {
    const setCleared = passed && sessionsCompleted > sessionsBefore;
    const awarded = await require('./vocabEngagementService').awardBadges(studentId, {
      setPassed: setCleared,
      perfectFirstTry: setCleared && score >= 100 && setAttemptIndex === 1 && !isRestudyRetest,
      dailyComplete: setCleared && dailyComplete
    });
    newBadges = awarded.newBadges || [];
  } catch (e) {
    console.error('awardBadges failed', e.message || e);
  }

  let coach = { rewardBlocked: false, warn: false, lines: [] };
  try {
    let snap = { correct: 0, total: 0, sets: 0 };
    try {
      snap = await coachLib.todaySkillSnapshot(studentId, daily.quest_date);
    } catch (e) {
      console.error('vocab coach today', e.message || e);
    }
    const phase = isRestudyRetest && passed ? 'retest' : (passed ? 'pass' : 'fail');
    coach = coachLib.buildCoach({
      skillMode: skillMode,
      skill: 'vocab',
      phase: phase,
      setAccuracy: levelAccuracy,
      levelBefore: vocabLevel && vocabLevel.before,
      levelAfter: vocabLevel && vocabLevel.after,
      rewardBlocked: rewardBlocked,
      luckyDraw: luckyDrawOn,
      todaySets: snap.sets,
      todayCorrect: snap.correct,
      todayTotal: snap.total,
      skillTier: promotionUpdate && promotionUpdate.skillTier,
      nextTierName: promotionUpdate && promotionUpdate.nextTierName
    });
  } catch (e) {
    console.error('vocab coach', e.message || e);
  }

  return Object.assign({
    passed,
    score,
    weeklyXp: weeklyXp,
    comboDay: comboDay,
    vocabLevel: vocabLevel,
    newBadges: newBadges,
    threshold: settings.pass_threshold,
    correctCount: correct,
    totalCount: total,
    reward,
    dollarBonus,
    rating: ratingUpdate,
    mastery: ratingUpdate && ratingUpdate.mastery,
    promotion: promotionUpdate,
    streak: streakInfo,
    alreadyPassedToday: sessionsBefore >= 1,
    sessionsCompleted: sessionsCompleted,
    attemptIndex: attemptIndex,
    setIndex: setIndex,
    setAttemptIndex: setAttemptIndex,
    luckyDrawEnabled: luckyDrawOn,
    luckyDrawEligible: luckyDrawEligible && luckyDrawOn,
    rewardReduced: rewardReduced,
    rewardBlocked: !!rewardBlocked,
    coach: coach,
    maxFullRewardSetAttempts: MAX_FULL_REWARD_SET_ATTEMPTS,
    isRestudyRetest: isRestudyRetest,
    maxSessions: effectiveMaxSessions(settings, daily, state),
    baseMaxSessions: baseMaxSessions(settings),
    extraSessionsGranted: extraSessionsGranted(daily),
    canStartAnother: sessionsCompleted < effectiveMaxSessions(settings, daily, state),
    dailyComplete: sessionsCompleted >= effectiveMaxSessions(settings, daily, state),
    rewardClaimedToday: false
  }, moreTodayInfo(settings, daily, state));
}

/** Fallback when client sends only correctCount/totalCount (all treated as first attempts). */
function buildSyntheticAnswers(correctCount, totalCount) {
  const total = Math.max(0, Math.round(Number(totalCount) || 0));
  const correct = Math.max(0, Math.min(total, Math.round(Number(correctCount) || 0)));
  const out = [];
  for (let i = 0; i < correct; i++) out.push({ correct: true, attempt: 'first' });
  for (let j = correct; j < total; j++) out.push({ correct: false, attempt: 'first' });
  return out;
}

async function bumpStreak(studentId, questDate) {
  try {
    return await require('./vocabEngagementService').bumpStreakForDay(studentId, questDate);
  } catch (e) {
    console.error('bumpStreak failed', e.message || e);
    return null;
  }
}

async function getStudentVocabSummary(studentId, classId) {
  const [settings, state] = await Promise.all([
    getClassSettings(classId),
    getStudentState(studentId)
  ]);
  const daily = await getOrCreateDailyProgress(studentId, classId, settings.daily_target);
  const placed = !!(state && state.placement_at);
  const sessionsCompleted = Math.max(0, Number(daily.sessions_completed) || 0);
  const baseMax = baseMaxSessions(settings);
  const extraGranted = extraSessionsGranted(daily);
  const maxSessions = effectiveMaxSessions(settings, daily, state);
  const canStartAnother = sessionsCompleted < maxSessions;
  const { learnerSchoolGrade } = require('./vocabLearnerDirectory');
  const { placementStartAbility } = require('./vocabPlacementService');
  const { getWeeklyDungeonSummary } = require('./vocabWeeklyDungeonService');
  const db = requireDb();

  const [mastery, schoolGrade, studentName, weeklyDungeon, luckyDrawOn] = await Promise.all([
    placed
      ? getTierMastery(studentId, state.grade_level).catch(function (e) {
        console.warn('getTierMastery', e.message || e);
        return null;
      })
      : Promise.resolve(null),
    learnerSchoolGrade(studentId)
      .catch(function (e) {
        console.warn('getStudentSchoolGrade', e.message || e);
        return null;
      }),
    learnerName(studentId),
    getWeeklyDungeonSummary(studentId).catch(function (e) {
      console.warn('weeklyDungeon summary', e.message || e);
      return null;
    }),
    require('./vocabGuestLuckyDraw').isLuckyDrawOn()
  ]);
  const placementStartGrade = placementStartAbility(schoolGrade);
  const progress = promotionProgressFromState(state);
  const streak = require('./vocabEngagementService').streakView(state);
  return {
    studentName: studentName,
    luckyDrawEnabled: luckyDrawOn,
    tierName: placed ? state.tier_name : null,
    tierLevel: placed ? progress.tierLevel : null,
    tierLabel: placed ? formatTierLabel(state.tier_name, progress.promotionScore) : null,
    gradeLevel: placed ? state.grade_level : null,
    ratingScore: null,
    promotionScore: placed ? progress.promotionScore : 0,
    promotionScoreMax: placed ? progress.promotionScoreMax : PROMOTE_AT,
    promotionPercent: placed ? progress.promotionPercent : 0,
    remainingToPromote: placed ? progress.remainingToPromote : PROMOTE_AT,
    shieldCount: placed ? progress.shieldCount : 0,
    lastActiveAt: placed ? progress.lastActiveAt : null,
    decayWarning: placed ? !!progress.decayWarning : false,
    promotionTestStatus: placed ? progress.promotionTestStatus : 'LOCKED',
    testWins: placed ? progress.testWins : 0,
    testLosses: placed ? progress.testLosses : 0,
    nextTierName: placed ? progress.nextTierName : null,
    notifyUnlock: placed ? !!progress.notifyUnlock : false,
    notifyRetry: placed ? !!progress.notifyRetry : false,
    streakDays: streak.streakDays,
    longestStreak: streak.longestStreak,
    streak: streak,
    placementDone: placed,
    placementAt: state && state.placement_at,
    placementAccuracy: placed ? state.placement_accuracy : null,
    schoolGrade: schoolGrade,
    placementStartGrade: placementStartGrade,
    mastery: mastery,
    today: Object.assign({
      date: daily.quest_date,
      targetCount: daily.target_count,
      studiedCount: daily.studied_count,
      testPassed: !!daily.test_passed,
      testAttempts: daily.test_attempts,
      testScore: daily.test_score,
      sessionsCompleted: sessionsCompleted,
      maxSessions: maxSessions,
      baseMaxSessions: baseMax,
      extraSessionsGranted: extraGranted,
      canStartAnother: canStartAnother,
      dailyComplete: !canStartAnother,
      vocabSets: Math.max(0, Number(daily.vocab_sets_completed) || 0),
      readingSets: Math.max(0, Number(daily.reading_sets_completed) || 0),
      comboDayAwarded: !!daily.combo_day_awarded,
      vocabLocked: readingSlotRule(settings, daily, state).vocabLocked,
      dailySetsCap: studentSetsCeiling(state)
    }, moreTodayInfo(settings, daily, state)),
    settings: {
      dailyTarget: settings.daily_target,
      passThreshold: settings.pass_threshold,
      rewardTier: settings.reward_tier,
      maxDailySessions: maxSessions,
      readingEnabled: !!settings.reading_enabled,
      readingRequired: !!settings.reading_enabled && settings.reading_required !== false
    },
    readingEnabled: !!settings.reading_enabled,
    vocabLevel: placed && state.vocab_level != null ? Number(state.vocab_level) : null,
    readingLevel: placed && state.reading_level != null ? Number(state.reading_level) : null,
    readingPlacementDone: !!(state && state.reading_placement_at),
    skillTier: placed && settings.reading_enabled && state.vocab_level != null &&
      Number(state.grade_level) < require('./vocabPlacementService').STANDARD_TIER_MAX
      ? progress.skillTier
      : null,
    promoCooldownSets: placed ? progress.promoCooldownSets : 0,
    weeklyDungeon: weeklyDungeon
  };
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

function wordDefFromRow(w) {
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

function wordHasSecondarySense(word) {
  return !!(word && String(word.secondary_definition || '').trim());
}

function wordHasSynonym(word) {
  return !!firstCleanListItem(word && word.synonyms, word && word.word);
}

function wordHasAntonym(word) {
  return !!firstCleanListItem(word && word.antonyms, word && word.word);
}

function wordSupportsPlacementType(word, type) {
  if (!word) return false;
  if (type === 'synonym') return wordHasSynonym(word);
  if (type === 'antonym') return wordHasAntonym(word);
  if (type === 'secondaryMeaning') return wordHasSecondarySense(word);
  if (type === 'senseCloze') {
    return wordHasSecondarySense(word) &&
      !!(String(word.secondary_cloze || '').trim() || String(word.secondary_example || '').trim());
  }
  return true;
}

/**
 * Build one adaptive Placement item from the live word bank.
 * Type mix is ability-weighted (harder types at higher ability) to fight
 * morphology / surface-cue inflation.
 * @param {{ abilityGrade?: number, questionIndex?: number, avoidWordIds?: string[] }} opts
 */
async function buildPlacementItem(opts) {
  const { buildClozePrompt, blankWordInText } = require('./vocabClozeUtils');
  const {
    nextTargetFreq,
    shouldStopPlacement,
    pickWeightedPlacementType,
    placementTypeWeights,
    PLACEMENT_PICK_RADIUS,
    PLACEMENT_MAX,
    DEFAULT_PLACEMENT_START
  } = require('./vocabPlacementService');
  opts = opts || {};
  const abilityGrade = Number(opts.abilityGrade);
  const ability = Number.isFinite(abilityGrade) ? abilityGrade : DEFAULT_PLACEMENT_START;
  const qIndex = Math.max(0, Number(opts.questionIndex) || 0);
  const abilityTrail = Array.isArray(opts.abilityTrail) ? opts.abilityTrail.map(Number) : [];
  const avoid = new Set((opts.avoidWordIds || []).map(String));

  if (shouldStopPlacement(abilityTrail) && abilityTrail.length) {
    return { done: true, reason: 'stable' };
  }
  if (qIndex >= PLACEMENT_MAX) {
    return { done: true, reason: 'max' };
  }

  const targetGrade = nextTargetFreq(ability);
  const pickRadius = PLACEMENT_PICK_RADIUS != null ? PLACEMENT_PICK_RADIUS : 1;

  let pool = await pickWordsForGrade(targetGrade, 48, Array.from(avoid), {
    maxRadius: pickRadius
  });
  if (!pool.length) {
    pool = await pickWordsForGrade(targetGrade, 48, [], {
      maxRadius: pickRadius
    });
  }
  if (!pool.length) throw new Error('Word bank is empty — ask your teacher to upload vocabulary.');

  let preferredType = pickWeightedPlacementType(ability);
  // Prefer a word that can support the preferred type when possible.
  let candidates = pool.filter(function (w) {
    return wordSupportsPlacementType(w, preferredType);
  });
  if (!candidates.length) {
    // Soft fallback within the ability band's allowed types, then any type.
    const weights = placementTypeWeights(ability);
    const bandOrder = Object.keys(weights || {}).filter(function (t) {
      return Number(weights[t]) > 0;
    });
    const fallbackOrder = bandOrder.concat([
      'meaning', 'sentence', 'whichWord', 'synonym', 'antonym', 'secondaryMeaning', 'senseCloze'
    ]);
    const seen = {};
    for (let i = 0; i < fallbackOrder.length; i++) {
      const t = fallbackOrder[i];
      if (seen[t]) continue;
      seen[t] = true;
      candidates = pool.filter(function (w) { return wordSupportsPlacementType(w, t); });
      if (candidates.length) {
        preferredType = t;
        break;
      }
    }
  }
  if (!candidates.length) candidates = pool;

  const word = candidates[Math.floor(Math.random() * candidates.length)];
  const distractorPool = pool.filter(function (w) { return w.word_id !== word.word_id; });
  let type = preferredType;
  if (!wordSupportsPlacementType(word, type)) {
    type = 'meaning';
  }

  function uniqueChoices(correct, wrongs) {
    const out = [];
    const seen = {};
    function add(v) {
      const s = String(v == null ? '' : v).trim();
      if (!s || seen[s.toLowerCase()]) return;
      seen[s.toLowerCase()] = true;
      out.push(s);
    }
    add(correct);
    (wrongs || []).forEach(add);
    return out;
  }

  function wordChoices(correctWord) {
    return uniqueChoices(
      correctWord,
      shuffleInPlace(distractorPool.slice()).map(function (w) { return w.word; })
    );
  }

  function defChoices(correctDef, extraWrongs) {
    const wrongs = (extraWrongs || []).concat(
      shuffleInPlace(distractorPool.slice()).map(wordDefFromRow)
    );
    return uniqueChoices(correctDef, wrongs);
  }

  let prompt = '';
  let correct = '';
  let choices = [];

  function buildMeaning() {
    type = 'meaning';
    prompt = 'What does “' + word.word + '” mean?';
    correct = wordDefFromRow(word) || word.word;
    choices = defChoices(correct);
  }

  function buildWhichWord() {
    type = 'whichWord';
    const def = wordDefFromRow(word) || word.word;
    const ko = String(word.korean_meaning || '').trim();
    prompt = ko
      ? ('Which word means this?\n' + ko + '\n(' + def + ')')
      : ('Which word means “' + def + '”?');
    correct = String(word.word || '').trim();
    choices = wordChoices(correct);
  }

  function buildSentence() {
    const cloze = buildClozePrompt(word);
    if (!cloze) {
      buildMeaning();
      return;
    }
    type = 'sentence';
    prompt = cloze;
    correct = String(word.word || '').trim();
    choices = wordChoices(correct);
  }

  function buildSynonym() {
    const syn = firstCleanListItem(word.synonyms, word.word);
    if (!syn) {
      buildMeaning();
      return;
    }
    type = 'synonym';
    prompt = 'Which word is closest in meaning to “' + word.word + '”?';
    correct = syn;
    // Distractors: other bank words (not the headword, not the synonym)
    const wrongs = shuffleInPlace(distractorPool.slice())
      .map(function (w) { return String(w.word || '').trim(); })
      .filter(function (w) {
        return w && w.toLowerCase() !== syn.toLowerCase() &&
          w.toLowerCase() !== String(word.word || '').toLowerCase();
      });
    choices = uniqueChoices(correct, wrongs);
  }

  function buildAntonym() {
    const ant = firstCleanListItem(word.antonyms, word.word);
    if (!ant) {
      buildSynonym();
      return;
    }
    type = 'antonym';
    prompt = 'Which word is the opposite of “' + word.word + '”?';
    correct = ant;
    const wrongs = shuffleInPlace(distractorPool.slice())
      .map(function (w) { return String(w.word || '').trim(); })
      .filter(function (w) {
        return w && w.toLowerCase() !== ant.toLowerCase() &&
          w.toLowerCase() !== String(word.word || '').toLowerCase();
      });
    // Near-synonyms are strong traps for antonym items
    const synTrap = firstCleanListItem(word.synonyms, word.word);
    if (synTrap) wrongs.unshift(synTrap);
    choices = uniqueChoices(correct, wrongs);
  }

  function buildSecondaryMeaning() {
    const secondary = String(word.secondary_definition || '').trim();
    if (!secondary) {
      buildSynonym();
      return;
    }
    type = 'secondaryMeaning';
    const primary = wordDefFromRow(word);
    // Show the known sense first — "ALSO" is nonsense without it.
    // Do NOT put primary in the choices (it's already in the stem).
    if (primary) {
      prompt = 'One meaning of “' + word.word + '” is:\n' + primary +
        '\n\nWhich is ALSO a meaning?';
    } else {
      prompt = 'Which is another common meaning of “' + word.word + '”?';
    }
    correct = secondary;
    choices = defChoices(correct, []);
  }

  function buildSenseCloze() {
    let cloze = String(word.secondary_cloze || '').trim();
    if (!cloze && word.secondary_example) {
      const blanked = blankWordInText(String(word.secondary_example), word.word);
      if (!blanked.leaked && blanked.prompt.indexOf('______') >= 0) cloze = blanked.prompt;
    }
    if (!cloze) {
      buildSecondaryMeaning();
      return;
    }
    type = 'senseCloze';
    prompt = 'Choose the word that fits this sentence:\n' + cloze;
    correct = String(word.word || '').trim();
    choices = wordChoices(correct);
  }

  if (type === 'synonym') buildSynonym();
  else if (type === 'antonym') buildAntonym();
  else if (type === 'secondaryMeaning') buildSecondaryMeaning();
  else if (type === 'senseCloze') buildSenseCloze();
  else if (type === 'whichWord') buildWhichWord();
  else if (type === 'sentence') buildSentence();
  else buildMeaning();

  while (choices.length < 4 && distractorPool.length) {
    const filler = distractorPool[Math.floor(Math.random() * distractorPool.length)];
    const text = (type === 'meaning' || type === 'secondaryMeaning')
      ? wordDefFromRow(filler)
      : String(filler.word || '');
    if (text && choices.indexOf(text) < 0) choices.push(text);
    else break;
  }

  return {
    done: false,
    type: type,
    prompt: prompt,
    correct: correct,
    choices: shuffleInPlace(choices.slice(0, 4)),
    word: {
      word_id: word.word_id,
      word: word.word,
      grade_level: word.grade_level,
      tier_name: word.tier_name,
      part_of_speech: word.part_of_speech
    },
    frequencyLevel: word.grade_level,
    targetGrade: targetGrade,
    questionIndex: qIndex,
    questionMin: 12,
    questionMax: 18,
    hardType: !!(type === 'synonym' || type === 'antonym' ||
      type === 'secondaryMeaning' || type === 'senseCloze')
  };
}

/* ----------------------------- Teacher LMS overview ----------------------------- */

async function getClassOverviewForStudents(classId, students) {
  const db = requireDb();
  classId = String(classId);
  students = Array.isArray(students) ? students : [];
  const ids = students.map((s) => s.id);
  if (!ids.length) return { students: [], settings: await getClassSettings(classId) };

  const settings = await getClassSettings(classId);
  const date = todayStr();

  const [{ data: states }, { data: dailies }] = await Promise.all([
    scopeVocabTenant(db.from('vocab_student_state').select('*').in('student_id', ids)),
    scopeVocabTenant(db.from('vocab_daily_progress').select('*').in('student_id', ids).eq('quest_date', date))
  ]);

  const stateById = new Map((states || []).map(s => [String(s.student_id), s]));
  const dailyById = new Map((dailies || []).map(d => [String(d.student_id), d]));
  const readingToday = settings.reading_enabled
    ? await require('./readingLearningService').getClassReadingToday(ids, date).catch(function () { return {}; })
    : {};

  const rows = students.map(function (s) {
    const st = stateById.get(String(s.id));
    const d = dailyById.get(String(s.id));
    const placed = !!(st && st.placement_at);
    const progress = promotionProgressFromState(st);
    return {
      studentId: s.id,
      name: s.name,
      tierName: placed ? st.tier_name : null,
      tierLevel: placed ? progress.tierLevel : null,
      tierLabel: placed ? formatTierLabel(st.tier_name, progress.promotionScore) : null,
      gradeLevel: placed ? st.grade_level : null,
      ratingScore: placed ? st.rating_score : null,
      promotionScore: placed ? progress.promotionScore : 0,
      promotionScoreMax: placed ? progress.promotionScoreMax : PROMOTE_AT,
      promotionPercent: placed ? progress.promotionPercent : 0,
      shieldCount: placed ? progress.shieldCount : 0,
      promotionTestStatus: placed
        ? (progress.promotionTestStatus || PROMOTION_TEST_STATUS.LOCKED)
        : null,
      testWins: placed ? progress.testWins : 0,
      testLosses: placed ? progress.testLosses : 0,
      streakDays: st ? st.streak_days : 0,
      longestStreak: st ? st.longest_streak : 0,
      placementAt: st ? st.placement_at : null,
      lastActiveAt: st ? st.last_active_at : null,
      todayStudied: d ? d.studied_count : 0,
      todayTarget: d ? d.target_count : settings.daily_target,
      todayTestPassed: d ? !!d.test_passed : false,
      todayTestScore: d ? d.test_score : null,
      sessionsCompleted: d ? Math.max(0, Number(d.sessions_completed) || 0) : 0,
      baseMaxSessions: baseMaxSessions(settings),
      extraSessionsGranted: d ? extraSessionsGranted(d) : 0,
      dailySetsCap: studentSetsCeiling(st),
      maxSessions: effectiveMaxSessions(settings, d || {}, st),
      remainingSets: Math.max(
        0,
        effectiveMaxSessions(settings, d || {}, st) - (d ? Math.max(0, Number(d.sessions_completed) || 0) : 0)
      ),
      vocabSetsToday: d ? Math.max(0, Number(d.vocab_sets_completed) || 0) : 0,
      readingSetsToday: d ? Math.max(0, Number(d.reading_sets_completed) || 0) : 0,
      comboDayToday: d ? !!d.combo_day_awarded : false,
      readingTriesToday: readingToday[String(s.id)] ? readingToday[String(s.id)].attempts : 0,
      readingLastToday: readingToday[String(s.id)] ? readingToday[String(s.id)].last : null,
      vocabLevel: placed && st.vocab_level != null ? Number(st.vocab_level) : null,
      readingLevel: placed && st.reading_level != null ? Number(st.reading_level) : null,
      readingPlaced: !!(st && st.reading_placement_at)
    };
  });

  return { students: rows, settings };
}

async function getClassOverview(classId) {
  const students = await getEnrolledStudents(String(classId));
  return getClassOverviewForStudents(classId, students);
}

/**
 * Teacher drill-down: daily set history + per-word correct/wrong totals.
 */
async function getStudentVocabDetail(studentId, classId, opts) {
  const db = requireDb();
  studentId = String(studentId || '').trim();
  classId = String(classId || '').trim();
  opts = opts || {};
  if (!studentId) throw new Error('studentId is required');

  const days = Math.max(1, Math.min(90, Math.round(Number(opts.days) || 30)));
  const wordLimit = Math.max(10, Math.min(200, Math.round(Number(opts.wordLimit) || 80)));

  const state = await getStudentState(studentId);
  const progress = promotionProgressFromState(state);
  const placed = !!(state && state.placement_at);

  let dailyQ = scopeVocabTenant(
    db.from('vocab_daily_progress')
      .select('quest_date, studied_count, target_count, test_attempts, test_score, test_passed, sessions_completed, completed_at, updated_at, reward_ticket_id')
      .eq('student_id', studentId)
      .order('quest_date', { ascending: false })
      .limit(days)
  );
  if (classId) dailyQ = dailyQ.eq('class_id', classId);
  const { data: dailies, error: dailyErr } = await dailyQ;
  if (dailyErr) throw new Error(dailyErr.message);

  let attemptsQ = scopeVocabTenant(db
    .from('vocab_test_attempts')
    .select('id, quest_date, attempt_index, set_index, correct_count, total_count, score, passed, is_restudy_retest, restudy_word_count, promotion_delta, promotion_score_after, sessions_after, created_at'))
    .eq('student_id', studentId)
    .order('quest_date', { ascending: false })
    .order('attempt_index', { ascending: true })
    .limit(Math.min(400, days * 20));
  if (classId) attemptsQ = attemptsQ.eq('class_id', classId);
  const { data: attemptRows, error: attErr } = await attemptsQ;
  if (attErr) {
    // Table may not exist on older deploys briefly — don't hard-fail the whole detail view.
    console.warn('vocab_test_attempts read', attErr.message || attErr);
  }
  const attempts = (attemptRows || []).map(function (a) {
    return {
      id: a.id,
      date: a.quest_date,
      attemptIndex: a.attempt_index,
      setIndex: a.set_index,
      correctCount: a.correct_count,
      totalCount: a.total_count,
      score: a.score,
      passed: !!a.passed,
      isRestudyRetest: !!a.is_restudy_retest,
      restudyWordCount: a.restudy_word_count || 0,
      promotionDelta: a.promotion_delta,
      promotionScoreAfter: a.promotion_score_after,
      sessionsAfter: a.sessions_after,
      createdAt: a.created_at
    };
  });
  const attemptsByDate = {};
  attempts.forEach(function (a) {
    const key = String(a.date || '');
    if (!attemptsByDate[key]) attemptsByDate[key] = [];
    attemptsByDate[key].push(a);
  });

  const { data: progRows, error: progErr } = await scopeVocabTenant(
    db.from('vocab_student_progress')
      .select('word_id, correct_count, wrong_count, last_result, box, updated_at')
      .eq('student_id', studentId)
      .order('updated_at', { ascending: false })
      .limit(500)
  );
  if (progErr) throw new Error(progErr.message);

  const progressList = progRows || [];
  const wordIds = progressList.map(function (r) { return r.word_id; }).filter(Boolean);
  let wordById = new Map();
  if (wordIds.length) {
    const { data: words, error: wErr } = await db
      .from('vocab_words')
      .select('word_id, word, grade_level, korean_meaning')
      .in('word_id', wordIds);
    if (wErr) throw new Error(wErr.message);
    wordById = new Map((words || []).map(function (w) { return [String(w.word_id), w]; }));
  }

  let totalCorrect = 0;
  let totalWrong = 0;
  const words = progressList.map(function (r) {
    const w = wordById.get(String(r.word_id)) || {};
    const correct = Math.max(0, Number(r.correct_count) || 0);
    const wrong = Math.max(0, Number(r.wrong_count) || 0);
    totalCorrect += correct;
    totalWrong += wrong;
    return {
      wordId: r.word_id,
      word: w.word || r.word_id,
      gradeLevel: w.grade_level != null ? w.grade_level : null,
      koreanMeaning: w.korean_meaning || null,
      correctCount: correct,
      wrongCount: wrong,
      lastResult: r.last_result,
      box: r.box,
      updatedAt: r.updated_at
    };
  });

  // Prefer words with misses first for the teacher glance list.
  const wordsForUi = words.slice().sort(function (a, b) {
    if (b.wrongCount !== a.wrongCount) return b.wrongCount - a.wrongCount;
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  }).slice(0, wordLimit);

  const studentName = (await learnerName(studentId)) || studentId;

  return {
    studentId: studentId,
    name: studentName,
    classId: classId || (state && state.class_id) || null,
    placed: placed,
    tierName: placed ? state.tier_name : null,
    tierLevel: placed ? progress.tierLevel : null,
    tierLabel: placed ? formatTierLabel(state.tier_name, progress.promotionScore) : null,
    gradeLevel: placed ? state.grade_level : null,
    placementAccuracy: placed ? state.placement_accuracy : null,
    placementAt: state ? state.placement_at : null,
    streakDays: state ? state.streak_days : 0,
    longestStreak: state ? state.longest_streak : 0,
    promotionScore: placed ? progress.promotionScore : 0,
    promotionScoreMax: placed ? progress.promotionScoreMax : PROMOTE_AT,
    shieldCount: placed ? progress.shieldCount : 0,
    vocabLevel: placed && state.vocab_level != null ? Number(state.vocab_level) : null,
    readingLevel: placed && state.reading_level != null ? Number(state.reading_level) : null,
    readingPlaced: !!(state && state.reading_placement_at),
    readingAttempts: await require('./readingLearningService').getStudentReadingAttempts(studentId, 40).catch(function () { return []; }),
    totals: {
      correct: totalCorrect,
      wrong: totalWrong,
      wordsTouched: words.length
    },
    daily: (dailies || []).map(function (d) {
      const dateKey = String(d.quest_date || '');
      return {
        date: d.quest_date,
        studiedCount: d.studied_count,
        targetCount: d.target_count,
        testAttempts: d.test_attempts,
        testScore: d.test_score,
        testPassed: !!d.test_passed,
        sessionsCompleted: d.sessions_completed,
        completedAt: d.completed_at,
        updatedAt: d.updated_at,
        rewardTicketId: d.reward_ticket_id,
        attempts: attemptsByDate[dateKey] || []
      };
    }),
    attempts: attempts,
    words: wordsForUi
  };
}

async function overrideStudentState(studentId, opts) {
  const db = requireDb();
  studentId = String(studentId);
  opts = opts || {};
  const patch = { tenant_id: getVocabTenantId(), student_id: studentId, updated_at: new Date().toISOString() };

  let grade = opts.gradeLevel != null ? Math.round(Number(opts.gradeLevel)) : null;
  if (!Number.isFinite(grade)) {
    try {
      grade = await require('./vocabLearnerDirectory').learnerSchoolGrade(studentId);
    } catch (e) {
      console.warn('overrideStudentState school grade', e.message || e);
    }
  }
  if (!Number.isFinite(grade)) {
    const { DEFAULT_PLACEMENT_START } = require('./vocabPlacementService');
    grade = DEFAULT_PLACEMENT_START;
  }
  grade = Math.max(GRADE_MIN, Math.min(GRADE_MAX, Math.round(grade)));
  patch.grade_level = grade;
  patch.rating_score = RATING_START;
  // Keep a provisional tier for the next Placement start ability — UI must treat
  // placement_at=null as Unranked regardless of tier_name.
  patch.tier_name = tierForGrade(grade).name;
  patch.promotion_score = 0;
  patch.promotion_shield_count = 0;
  patch.promotion_test_status = 'LOCKED';
  patch.test_wins = 0;
  patch.test_losses = 0;
  patch.promotion_test_notify_unlock = false;
  patch.promotion_test_notify_retry = false;
  patch.last_active_at = new Date().toISOString();

  if (opts.resetPlacement !== false) {
    patch.placement_at = null;
    patch.placement_accuracy = null;
  }
  const { error } = await db.from('vocab_student_state').upsert(patch, {
    onConflict: 'tenant_id,student_id'
  });
  if (error) throw new Error(error.message);

  // Attendance roster caches vocab badges for ~5 min — bust so Unranked shows immediately.
  if (isHostTenant()) try {
    const { data: stu } = await db.from('students').select('class_id').eq('id', studentId).maybeSingle();
    const classId = stu && stu.class_id ? String(stu.class_id) : '';
    if (classId) {
      const { invalidateWorkCache } = require('./workCacheService');
      invalidateWorkCache(classId);
    }
  } catch (e) {
    console.warn('overrideStudentState invalidateWorkCache', e.message || e);
  }

  return {
    ok: true,
    placementReset: opts.resetPlacement !== false,
    vocabPlaced: opts.resetPlacement === false,
    gradeLevel: grade,
    tierName: opts.resetPlacement !== false ? null : patch.tier_name,
    promotionScore: 0
  };
}

/**
 * Teacher console: set tier / promotion score / test status for one student.
 * Does not reset placement (use overrideStudentState for that).
 */
async function setStudentLadder(studentId, classId, opts) {
  const db = requireDb();
  const id = String(studentId || '').trim();
  const cid = String(classId || '').trim();
  if (!id) throw new Error('studentId is required.');
  if (!cid) throw new Error('classId is required.');
  opts = opts || {};

  const state = await getStudentState(id);
  if (!state) throw new Error('Student vocab state not found. Run Placement first.');
  if (state.class_id && String(state.class_id) !== cid) {
    throw new Error('Student is not in the selected class.');
  }

  const before = {
    gradeLevel: clampLadderGrade(state.grade_level || GRADE_MIN),
    tierName: state.tier_name || tierForGrade(Number(state.grade_level) || GRADE_MIN).name,
    promotionScore: Number(state.promotion_score) || 0,
    shieldCount: Math.max(0, Math.round(Number(state.promotion_shield_count) || 0)),
    promotionTestStatus: normalizeTestStatus(state.promotion_test_status),
    testWins: Math.max(0, Math.round(Number(state.test_wins) || 0)),
    testLosses: Math.max(0, Math.round(Number(state.test_losses) || 0)),
    lastActiveAt: state.last_active_at || null
  };

  const patch = {};
  let touched = false;

  if (opts.gradeLevel != null && opts.gradeLevel !== '') {
    const g = clampLadderGrade(opts.gradeLevel);
    if (!Number.isFinite(Number(opts.gradeLevel))) {
      throw new Error('gradeLevel must be ' + GRADE_MIN + '-' + LADDER_GRADE_MAX + '.');
    }
    patch.grade_level = g;
    patch.tier_name = tierForGrade(g).name;
    touched = true;
  }

  const gradeForScore = patch.grade_level != null ? patch.grade_level : before.gradeLevel;
  const scoreMax = promoteAtForGrade(gradeForScore);

  if (opts.promotionScore != null && opts.promotionScore !== '') {
    const score = Math.max(0, Math.min(scoreMax, Number(opts.promotionScore)));
    if (!Number.isFinite(score)) throw new Error('promotionScore must be 0–' + scoreMax + '.');
    patch.promotion_score = Math.round(score * 10) / 10;
    touched = true;
  }

  if (opts.shieldCount != null && opts.shieldCount !== '') {
    const sh = Math.max(0, Math.min(99, Math.round(Number(opts.shieldCount))));
    if (!Number.isFinite(sh)) throw new Error('shieldCount must be a non-negative number.');
    patch.promotion_shield_count = sh;
    touched = true;
  }

  if (opts.promotionTestStatus != null && String(opts.promotionTestStatus).trim()) {
    const st = normalizeTestStatus(opts.promotionTestStatus);
    const allowed = [
      PROMOTION_TEST_STATUS.LOCKED,
      PROMOTION_TEST_STATUS.AVAILABLE,
      PROMOTION_TEST_STATUS.IN_PROGRESS
    ];
    if (allowed.indexOf(st) < 0) {
      throw new Error('promotionTestStatus must be LOCKED, AVAILABLE, or IN_PROGRESS.');
    }
    patch.promotion_test_status = st;
    touched = true;
  }

  if (opts.resetTestRecord) {
    patch.test_wins = 0;
    patch.test_losses = 0;
    touched = true;
  }

  const scoreAfter = patch.promotion_score != null ? patch.promotion_score : before.promotionScore;
  const statusAfter = patch.promotion_test_status != null
    ? patch.promotion_test_status
    : before.promotionTestStatus;

  if (opts.notifyUnlock === true) {
    patch.promotion_test_notify_unlock = true;
    touched = true;
  } else if (opts.notifyUnlock === false) {
    patch.promotion_test_notify_unlock = false;
    touched = true;
  } else if (
    gradeForScore < 12 &&
    (scoreAfter >= scoreMax || statusAfter === PROMOTION_TEST_STATUS.AVAILABLE) &&
    (before.promotionScore < scoreMax || before.promotionTestStatus === PROMOTION_TEST_STATUS.LOCKED) &&
    (statusAfter === PROMOTION_TEST_STATUS.AVAILABLE || scoreAfter >= scoreMax)
  ) {
    // Auto-flag unlock toast when teacher opens the test / fills to promoteAt (standard tiers only).
    patch.promotion_test_notify_unlock = true;
  }

  if (!touched) throw new Error('No ladder fields to update.');

  if (!patch.class_id && !state.class_id) patch.class_id = cid;

  const { writeStatePatch } = require('./vocabPromotionService');
  await writeStatePatch(id, patch);

  if (opts.touchLastActive !== false) {
    try {
      await touchLastActive(id);
    } catch (e) {
      console.warn('setStudentLadder touchLastActive', e.message || e);
    }
  }

  try {
    const { invalidateWorkCache } = require('./workCacheService');
    invalidateWorkCache(cid);
  } catch (e) {
    console.warn('setStudentLadder invalidateWorkCache', e.message || e);
  }

  const afterState = await getStudentState(id);
  const progress = promotionProgressFromState(afterState);
  const after = {
    gradeLevel: clampLadderGrade(afterState.grade_level || before.gradeLevel),
    tierName: afterState.tier_name || tierForGrade(Number(afterState.grade_level) || before.gradeLevel).name,
    promotionScore: progress.promotionScore,
    shieldCount: progress.shieldCount,
    promotionTestStatus: progress.promotionTestStatus,
    testWins: progress.testWins,
    testLosses: progress.testLosses,
    lastActiveAt: afterState.last_active_at || null,
    tierLabel: formatTierLabel(
      afterState.tier_name || tierForGrade(Number(afterState.grade_level) || before.gradeLevel).name,
      progress.promotionScore
    )
  };

  if (isHostTenant()) try {
    await logStudentActivity({
      classId: cid,
      studentId: id,
      studentName: await learnerName(id),
      kind: 'vocab_ladder_override',
      title: 'Ladder override: ' + after.tierName + ' ' + after.promotionScore,
      detail:
        before.tierName + ' ' + before.promotionScore + ' (' + before.promotionTestStatus + ')' +
        ' → ' + after.tierName + ' ' + after.promotionScore + ' (' + after.promotionTestStatus + ')',
      meta: { before: before, after: after, patch: patch }
    });
  } catch (e) {
    console.warn('setStudentLadder audit', e.message || e);
  }

  return {
    ok: true,
    studentId: id,
    classId: cid,
    before: before,
    after: after
  };
}

async function manualGrantReward(classId, studentId) {
  const reward = await grantDailyReward(classId, studentId, 'manual');
  if (!reward) {
    const err = new Error('Lucky Draw is not available for this school.');
    err.code = 'LUCKY_DRAW_DISABLED';
    err.status = 400;
    throw err;
  }
  return reward;
}

/* ----------------------------- AI word-generation jobs ----------------------------- */

function newJobId(prefix) {
  const p = String(prefix || 'genjob').replace(/[^a-z0-9_]/gi, '') || 'genjob';
  return p + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

async function createGenerationJob(pendingWords, createdBy, opts) {
  const db = requireDb();
  const id = newJobId(opts && opts.idPrefix ? opts.idPrefix : 'genjob');
  const row = {
    id: id,
    status: 'queued',
    total: pendingWords.length,
    completed: 0,
    failed_words: [],
    pending: pendingWords,
    created_by: createdBy ? String(createdBy) : null
  };
  const { error } = await db.from('vocab_gen_jobs').insert(row);
  if (error) throw new Error(error.message);
  return id;
}

/**
 * Active words not yet hard-type enriched (secondary sense / syn-ant fill).
 * Higher grades first — Placement uses hard types mainly from ability ~4+.
 */
async function listWordsNeedingHardTypeEnrichment(limit) {
  const db = requireDb();
  const max = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.min(Math.round(Number(limit)), 8000) : null;
  const PAGE = 1000;
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    if (max && rows.length >= max) break;
    const to = from + PAGE - 1;
    const { data, error } = await db
      .from('vocab_words')
      .select('word_id, word, grade_level, part_of_speech, simple_definition, korean_meaning, synonyms, antonyms')
      .eq('active', true)
      .is('hard_types_enriched_at', null)
      .order('grade_level', { ascending: false })
      .order('word', { ascending: true })
      .range(from, to);
    if (error) throw new Error(error.message);
    const batch = data || [];
    if (!batch.length) break;
    rows.push.apply(rows, batch);
    if (batch.length < PAGE) break;
  }
  return max ? rows.slice(0, max) : rows;
}

/** Patch secondary sense + syn/ant without rewriting primary definition fields. */
async function applyHardTypeEnrichmentPatches(patches) {
  const db = requireDb();
  const list = Array.isArray(patches) ? patches : [];
  if (!list.length) return { updated: 0 };
  const now = new Date().toISOString();
  let updated = 0;
  // Sequential updates keep Supabase happy under concurrent Railway jobs; batches are small (≤25).
  for (let i = 0; i < list.length; i += 1) {
    const p = list[i];
    const wordId = String(p.word_id || '').trim();
    if (!wordId) continue;
    const row = {
      secondary_definition: p.secondary_definition ? String(p.secondary_definition).trim() : null,
      secondary_korean: p.secondary_korean ? String(p.secondary_korean).trim() : null,
      secondary_example: p.secondary_example ? String(p.secondary_example).trim() : null,
      secondary_cloze: p.secondary_cloze ? String(p.secondary_cloze).trim() : null,
      hard_types_enriched_at: now,
      updated_at: now
    };
    if (Array.isArray(p.synonyms)) row.synonyms = p.synonyms.map(String);
    if (Array.isArray(p.antonyms)) row.antonyms = p.antonyms.map(String);
    const { error } = await db.from('vocab_words').update(row).eq('word_id', wordId);
    if (error) throw new Error(error.message);
    updated += 1;
  }
  return { updated };
}

async function getGenerationJob(jobId) {
  const db = requireDb();
  const { data, error } = await db.from('vocab_gen_jobs').select('*').eq('id', String(jobId)).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

async function updateGenerationJob(jobId, patch) {
  const db = requireDb();
  const row = Object.assign({}, patch, { updated_at: new Date().toISOString() });
  const { error } = await db.from('vocab_gen_jobs').update(row).eq('id', String(jobId));
  if (error) throw new Error(error.message);
}

/** Active (queued/running) generation jobs, newest first — used to reattach the teacher UI after refresh. */
async function listActiveGenerationJobs() {
  const db = requireDb();
  const { data, error } = await db
    .from('vocab_gen_jobs')
    .select('id, status, total, completed, failed_words, created_at, updated_at')
    .in('status', ['queued', 'running'])
    .order('updated_at', { ascending: false })
    .limit(10);
  if (error) throw new Error(error.message);
  return data || [];
}

module.exports = {
  DEFAULT_DAILY_TARGET,
  DEFAULT_PASS_THRESHOLD,
  DEFAULT_REWARD_TIER,
  DEFAULT_MAX_DAILY_SESSIONS,
  ABSOLUTE_MAX_DAILY_SETS,
  SELF_SERVE_DAILY_MAX,
  MASTERY_PROMOTE_AT,
  bulkUpsertWords,
  normalizeWordEntry,
  listWords,
  getWordBankStats,
  deleteWord,
  getWordsByIds,
  pickWordsForGrade,
  savePlacementResult,
  getStudentState,
  getClassSettings,
  saveClassSettings,
  getOrCreateDailyProgress,
  effectiveMaxSessions,
  readingSlotRule,
  baseMaxSessions,
  bumpStreak,
  todayStr,
  getDailyQueue,
  recordReview,
  batchRecordTestReviews,
  recordDailyTestResult,
  grantDailyReward,
  grantTierDollarBonus,
  getStudentVocabSummary,
  getClassOverview,
  getClassOverviewForStudents,
  getStudentVocabDetail,
  overrideStudentState,
  setStudentLadder,
  grantExtraDailySessions,
  setStudentDailySetsCap,
  studentSetsCeiling,
  requestMoreDailySessions,
  moreTodayInfo,
  manualGrantReward,
  createGenerationJob,
  getGenerationJob,
  updateGenerationJob,
  listActiveGenerationJobs,
  listWordsNeedingHardTypeEnrichment,
  applyHardTypeEnrichmentPatches,
  getExistingWordKeys,
  dedupeVocabWords,
  wordKeyFor,
  wordIdForWord,
  getTierMastery,
  applyMasteryPromotion,
  buildPlacementItem,
  assertPlacementNotDone
};
