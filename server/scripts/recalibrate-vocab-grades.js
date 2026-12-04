#!/usr/bin/env node
/**
 * Recalibrate vocab_words.grade_level using frequency + educational overlays.
 * Usage (from server/): node scripts/recalibrate-vocab-grades.js [--dry-run] [--limit=N]
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { isSupabaseEnabled, getSupabase } = require('../src/supabaseClient');
const { calibrateWordGrade, calibrationStats } = require('../src/vocabGradeCalibration');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const limitArg = process.argv.find(function (a) { return a.indexOf('--limit=') === 0; });
  const limit = limitArg ? Number(limitArg.split('=')[1]) : null;

  if (!isSupabaseEnabled()) {
    console.error('Supabase is not configured.');
    process.exit(1);
  }

  const db = getSupabase();
  console.log('Calibration index:', calibrationStats());

  const rows = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    if (limit && Number.isFinite(limit) && rows.length >= limit) break;
    const to = from + PAGE - 1;
    const { data, error } = await db.from('vocab_words')
      .select('word_id, word, grade_level, tier_name')
      .order('word')
      .range(from, to);
    if (error) throw new Error(error.message);
    const batch = data || [];
    if (!batch.length) break;
    rows.push.apply(rows, batch);
    console.log('Fetched', rows.length, 'words…');
    if (batch.length < PAGE) break;
  }
  const limited = (limit && Number.isFinite(limit)) ? rows.slice(0, limit) : rows;

  const changes = [];
  const histBefore = {};
  const histAfter = {};

  limited.forEach(function (row) {
    const before = Math.round(Number(row.grade_level) || 6);
    histBefore[before] = (histBefore[before] || 0) + 1;
    const cal = calibrateWordGrade(row.word, before);
    histAfter[cal.gradeLevel] = (histAfter[cal.gradeLevel] || 0) + 1;
    if (cal.gradeLevel !== before || cal.tierName !== row.tier_name) {
      changes.push({
        word_id: row.word_id,
        word: row.word,
        from: before,
        to: cal.gradeLevel,
        tier: cal.tierName,
        reasons: cal.reasons.join(',')
      });
    }
  });

  console.log('Words scanned:', limited.length);
  console.log('Would change:', changes.length);
  console.log('Before histogram:', histBefore);
  console.log('After histogram:', histAfter);
  console.log('Sample changes:', changes.slice(0, 15));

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
