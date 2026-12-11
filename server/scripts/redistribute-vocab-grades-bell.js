#!/usr/bin/env node
/**
 * Redistribute vocab_words.grade_level into a smooth bell curve.
 *
 * Sort by corpus frequency (Google 10k proxy), then assign target quotas so
 * Grades 4–9 each land around 450–600 words. Rare / AWL words fill the right tail;
 * elementary STEM fills the left.
 *
 * Usage (from server/):
 *   node scripts/redistribute-vocab-grades-bell.js [--dry-run]
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { isSupabaseEnabled, getSupabase } = require('../src/supabaseClient');
const {
  getCalibrationIndex,
  normalizeWordKey,
  calibrationStats
} = require('../src/vocabGradeCalibration');
const { tierForGrade, GRADE_MIN, GRADE_MAX } = require('../src/vocabPlacementService');

/**
 * Preferred absolute counts for a 5797-word bank (bell curve).
 * Grades 4–9 stay in the 450–600 waist. Scaled if N differs.
 */
const TARGET_COUNTS_BASE = {
  1: 280,
  2: 360,
  3: 480,
  4: 540,
  5: 580,
  6: 600,
  7: 580,
  8: 540,
  9: 510,
  10: 520,
  11: 420,
  12: 387
};

function buildQuotas(n) {
  const grades = [];
  for (let g = GRADE_MIN; g <= GRADE_MAX; g++) grades.push(g);
  const baseSum = grades.reduce(function (s, g) { return s + TARGET_COUNTS_BASE[g]; }, 0);

  // Scale base counts to actual N, then largest-remainder for exact total.
  const raw = grades.map(function (g) {
    const exact = n * (TARGET_COUNTS_BASE[g] / baseSum);
    return { g: g, floor: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let used = raw.reduce(function (s, r) { return s + r.floor; }, 0);
  let remain = n - used;
  raw.sort(function (a, b) { return b.frac - a.frac; });
  for (let i = 0; i < raw.length && remain > 0; i++) {
    raw[i].floor += 1;
    remain -= 1;
  }
  const quotas = {};
  raw.forEach(function (r) { quotas[r.g] = r.floor; });
  return quotas;
}

function sortKeyForWord(word, idx) {
  const key = normalizeWordKey(word);
  const overlays = idx.overlays;
  const freq = idx.freq;

  // Elementary → left tail (treat as very common)
  if (key && overlays.elementary[key]) {
    const r = freq[key] != null ? Math.min(freq[key], 1200) : 800;
    return r;
  }

  // In frequency list → primary corpus order
  if (key && freq[key] != null) return freq[key];

  // AWL not in 10k → upper-mid / high band
  if (key && overlays.awl[key]) return 8500 + (key.length % 40);

  // Sadlier pin → push toward that band's rarity
  if (key && overlays.sadlier[key] != null) {
    const g = overlays.sadlier[key];
    return 5000 + g * 400 + (key.charCodeAt(0) % 50);
  }

  // Unknown rare: after 10k, longer / more "latin-looking" later
  let score = 10000 + key.length * 25;
  for (let i = 0; i < key.length; i++) score += key.charCodeAt(i) % 7;
  return score;
}

async function fetchAllWords(db) {
  const rows = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from('vocab_words')
      .select('word_id, word, grade_level, tier_name, active')
      .order('word')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const batch = data || [];
    if (!batch.length) break;
    rows.push.apply(rows, batch);
    console.log('Fetched', rows.length, '…');
    if (batch.length < PAGE) break;
  }
  return rows;
}

function histogram(rows, field) {
  const h = {};
  rows.forEach(function (r) {
    const g = Math.round(Number(r[field]) || 0);
    h[g] = (h[g] || 0) + 1;
  });
  return h;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  if (!isSupabaseEnabled()) {
    console.error('Supabase is not configured.');
    process.exit(1);
  }

  const db = getSupabase();
  const idx = getCalibrationIndex();
  console.log('Index:', calibrationStats());

  const rows = await fetchAllWords(db);
  const before = histogram(rows, 'grade_level');
  console.log('Before:', before);

  const sorted = rows.slice().sort(function (a, b) {
    const ka = sortKeyForWord(a.word, idx);
    const kb = sortKeyForWord(b.word, idx);
    if (ka !== kb) return ka - kb;
    return String(a.word).localeCompare(String(b.word));
  });

  const quotas = buildQuotas(sorted.length);
  console.log('Target quotas:', quotas);
  console.log('Waist 4–9:', [4, 5, 6, 7, 8, 9].map(function (g) {
    return g + ':' + quotas[g];
  }).join(' '));

  // Expand quotas into a grade assignment list in order
  const gradeSlots = [];
  for (let g = GRADE_MIN; g <= GRADE_MAX; g++) {
    for (let i = 0; i < quotas[g]; i++) gradeSlots.push(g);
  }
  while (gradeSlots.length < sorted.length) gradeSlots.push(GRADE_MAX);
  if (gradeSlots.length > sorted.length) gradeSlots.length = sorted.length;

  const changes = [];
  const planned = sorted.map(function (row, i) {
    const to = gradeSlots[i];
    const tier = tierForGrade(to).name;
    const from = Math.round(Number(row.grade_level) || 0);
    if (from !== to || row.tier_name !== tier) {
      changes.push({
        word_id: row.word_id,
        word: row.word,
        from: from,
        to: to,
        tier: tier,
        sortKey: sortKeyForWord(row.word, idx)
      });
    }
    return { word_id: row.word_id, grade_level: to, tier_name: tier };
  });

  const after = {};
  planned.forEach(function (p) {
    after[p.grade_level] = (after[p.grade_level] || 0) + 1;
  });
  console.log('After (planned):', after);
  console.log('Changes:', changes.length);
  console.log('Sample (former G8 → elsewhere):', changes.filter(function (c) {
    return c.from === 8;
  }).slice(0, 12));
  console.log('Sample into G5–7:', changes.filter(function (c) {
    return c.to >= 5 && c.to <= 7;
  }).slice(0, 10));

  if (dryRun) {
    console.log('Dry run — no DB writes.');
    return;
  }

  const now = new Date().toISOString();
  const BATCH = 80;
  let updated = 0;
  for (let i = 0; i < changes.length; i += BATCH) {
    const slice = changes.slice(i, i + BATCH);
    await Promise.all(slice.map(function (c) {
      return db.from('vocab_words').update({
        grade_level: c.to,
        tier_name: c.tier,
        updated_at: now
      }).eq('word_id', c.word_id).then(function (res) {
        if (res.error) throw new Error(res.error.message);
        updated += 1;
      });
    }));
    console.log('Updated', Math.min(i + BATCH, changes.length), '/', changes.length);
  }
  console.log('Done. Updated', updated, 'words.');
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
