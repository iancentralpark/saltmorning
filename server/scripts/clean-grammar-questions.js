#!/usr/bin/env node
/**
 * Retro-applies the generator quality gates to rows already in the bank.
 *
 *   node scripts/clean-grammar-questions.js              # report only
 *   node scripts/clean-grammar-questions.js --apply      # fix + deactivate
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { isSupabaseEnabled, getSupabase } = require('../src/supabaseClient');

const APPLY = process.argv.includes('--apply');
const PAGE = 1000;

function tidySentence(s) {
  return String(s == null ? '' : s)
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+'/g, "'")
    .trim();
}

function answerMeansNoError(s) {
  return /^(no error|none|correct|no mistake|no change|ok)\b/i.test(String(s || '').trim());
}

/**
 * @returns {{action:'keep'|'fix'|'drop', content?:object, reason?:string}}
 */
function inspect(row) {
  const mode = String(row.play_mode || '').toUpperCase();
  const c = Object.assign({}, row.content || {});
  let changed = false;

  ['prompt', 'sentence', 'correct_sentence', 'correct_answer'].forEach(function (k) {
    if (typeof c[k] === 'string') {
      const t = tidySentence(c[k]);
      if (t !== c[k]) { c[k] = t; changed = true; }
    }
  });
  if (Array.isArray(c.options)) {
    const tidied = c.options.map(function (o) { return tidySentence(o); });
    if (JSON.stringify(tidied) !== JSON.stringify(c.options)) { c.options = tidied; changed = true; }
  }

  if (mode === 'OX') {
    const stem = String(c.prompt || '').trim();
    if (stem.split(/\s+/).filter(Boolean).length < 3) {
      return { action: 'drop', reason: 'ox_stem_too_short' };
    }
    if (c.is_correct === false) {
      const fix = String(c.correct_sentence || '').trim();
      if (!fix || fix === stem || answerMeansNoError(fix)) {
        // The "correction" says nothing is wrong — the stem is valid.
        c.is_correct = true;
        c.correct_sentence = stem;
        c.correct_answer = 'No error';
        return { action: 'fix', content: c, reason: 'ox_contradiction' };
      }
    }
    return changed ? { action: 'fix', content: c, reason: 'tidy' } : { action: 'keep' };
  }

  if (mode === 'SPOT') {
    const tokens = Array.isArray(c.sentence_tokens) ? c.sentence_tokens : [];
    const idx = Array.isArray(c.error_indices) ? c.error_indices : [];
    if (tokens.length < 3 || !idx.length) return { action: 'drop', reason: 'spot_no_target' };
    if (!idx.every(function (i) { return i >= 0 && i < tokens.length; })) {
      return { action: 'drop', reason: 'spot_index_out_of_range' };
    }
    return changed ? { action: 'fix', content: c, reason: 'tidy' } : { action: 'keep' };
  }

  if (mode === 'BUILD') {
    const blocks = Array.isArray(c.blocks) ? c.blocks : [];
    if (blocks.length < 4) return { action: 'drop', reason: 'build_too_few_blocks' };
    return changed ? { action: 'fix', content: c, reason: 'tidy' } : { action: 'keep' };
  }

  const options = Array.isArray(c.options) ? c.options : [];
  if (options.some(function (o) { return /^Option \d+$/i.test(String(o).trim()); })) {
    return { action: 'drop', reason: 'mcq_placeholder_option' };
  }
  const uniq = new Set(options.map(function (o) { return String(o).trim().toLowerCase(); }));
  if (uniq.size < options.length) return { action: 'drop', reason: 'mcq_duplicate_options' };
  if (options.length < 3) return { action: 'drop', reason: 'mcq_too_few_options' };
  if (!String(c.sentence || c.passage || '').trim()) return { action: 'drop', reason: 'mcq_no_stem' };
  return changed ? { action: 'fix', content: c, reason: 'tidy' } : { action: 'keep' };
}

async function fetchAll(db) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('grammar_questions')
      .select('id, node_id, play_mode, content, active')
      .eq('active', true)
      .like('node_id', 'G%')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const batch = data || [];
    rows.push.apply(rows, batch);
    if (batch.length < PAGE) break;
  }
  return rows;
}

async function main() {
  if (!isSupabaseEnabled()) throw new Error('Supabase not configured.');
  const db = getSupabase();
  const rows = await fetchAll(db);

  const fixes = [];
  const drops = [];
  const reasons = {};
  const dropsByNode = {};

  rows.forEach(function (r) {
    const verdict = inspect(r);
    if (verdict.action === 'keep') return;
    reasons[verdict.reason] = (reasons[verdict.reason] || 0) + 1;
    if (verdict.action === 'fix') {
      fixes.push({ id: r.id, content: verdict.content });
    } else {
      drops.push({ id: r.id, node_id: r.node_id, reason: verdict.reason });
      dropsByNode[r.node_id] = (dropsByNode[r.node_id] || 0) + 1;
    }
  });

  const totalByNode = {};
  rows.forEach(function (r) { totalByNode[r.node_id] = (totalByNode[r.node_id] || 0) + 1; });
  const starved = Object.keys(dropsByNode).filter(function (n) {
    return (totalByNode[n] || 0) - dropsByNode[n] < 10;
  });

  console.log('scanned      : ' + rows.length);
  console.log('to fix       : ' + fixes.length);
  console.log('to deactivate: ' + drops.length);
  console.log('reasons      : ' + JSON.stringify(reasons, null, 2));
  console.log('nodes falling below 10 questions: ' + starved.length);
  if (starved.length) console.log('  ' + starved.slice(0, 40).join(', '));

  if (!APPLY) {
    console.log('\nreport only — re-run with --apply to write changes.');
    return;
  }

  for (let i = 0; i < fixes.length; i++) {
    const f = fixes[i];
    const { error } = await db
      .from('grammar_questions')
      .update({ content: f.content, updated_at: new Date().toISOString() })
      .eq('id', f.id);
    if (error) console.warn('fix failed ' + f.id + ': ' + error.message);
  }
  console.log('fixed ' + fixes.length);

  for (let i = 0; i < drops.length; i += 100) {
    const ids = drops.slice(i, i + 100).map(function (d) { return d.id; });
    const { error } = await db
      .from('grammar_questions')
      .update({ active: false, updated_at: new Date().toISOString() })
      .in('id', ids);
    if (error) console.warn('deactivate batch failed: ' + error.message);
  }
  console.log('deactivated ' + drops.length);

  if (starved.length) {
    console.log('\nRefill these nodes:');
    console.log('  node scripts/fill-grammar-curriculum.js --per-node=20 --min-existing=10');
  }
}

main().catch(function (e) {
  console.error(e);
  process.exit(1);
});
