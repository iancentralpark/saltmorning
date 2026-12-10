#!/usr/bin/env node
/**
 * Audit + deactivate structurally broken grammar questions.
 * Focus: MCQ that say "complete the sentence" but have no sentence/passage.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { isSupabaseEnabled, getSupabase } = require('../src/supabaseClient');

function needsSentence(prompt) {
  const p = String(prompt || '');
  return /(complete|completes|fill|blank|finish).{0,60}(sentence|blank)/i.test(p) ||
    /best (word|option|determiner|preposition|conjunction|verb|tense|pronoun).{0,40}complete/i.test(p) ||
    /correctly completes the sentence/i.test(p) ||
    /maintaining parallel/i.test(p);
}

async function main() {
  if (!isSupabaseEnabled()) throw new Error('Supabase required');
  const db = getSupabase();
  const deactivate = process.argv.includes('--deactivate');

  const pageSize = 1000;
  let from = 0;
  const data = [];
  for (;;) {
    const { data: page, error } = await db
      .from('grammar_questions')
      .select('id, grade_level, play_mode, source, content, active')
      .eq('active', true)
      .eq('play_mode', 'MCQ')
      .range(from, from + pageSize - 1);
    if (error) throw error;
    if (!page || !page.length) break;
    data.push.apply(data, page);
    if (page.length < pageSize) break;
    from += pageSize;
  }

  const broken = [];
  (data || []).forEach(function (row) {
    const c = row.content || {};
    const sentence = String(c.sentence || '').trim();
    const passage = String(c.passage || '').trim();
    const prompt = String(c.prompt || '').trim();
    if (sentence || passage) return;
    // Placement MCQ always needs a sentence (or passage for G10+)
    if (row.source === 'placement' || needsSentence(prompt)) {
      broken.push(row);
    }
  });

  const byGrade = {};
  broken.forEach(function (r) {
    byGrade[r.grade_level] = (byGrade[r.grade_level] || 0) + 1;
  });

  console.log(JSON.stringify({
    scannedMcq: (data || []).length,
    broken: broken.length,
    byGrade: byGrade,
    deactivate: deactivate
  }, null, 2));

  if (!deactivate) {
    console.log('Dry run only. Re-run with --deactivate to set active=false.');
    return;
  }

  let updated = 0;
  const chunk = 80;
  for (let i = 0; i < broken.length; i += chunk) {
    const ids = broken.slice(i, i + chunk).map(function (r) { return r.id; });
    const { error: upErr } = await db
      .from('grammar_questions')
      .update({ active: false, updated_at: new Date().toISOString() })
      .in('id', ids);
    if (upErr) throw upErr;
    updated += ids.length;
    console.log('deactivated', updated + '/' + broken.length);
  }
  console.log('done. deactivated=' + updated);
}

main().catch(function (e) {
  console.error(e);
  process.exit(1);
});
