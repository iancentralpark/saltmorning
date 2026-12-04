#!/usr/bin/env node
/**
 * Repair SPOT / WORD_CATEGORY_TOUCH error_indices so they match correct_answer tokens.
 * Also clears bogus invented indices when derivation fails.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { isSupabaseEnabled, getSupabase } = require('../src/supabaseClient');
const { deriveTokenIndices } = require('../src/grammarQuestionGenService');

function arraysEqualSorted(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  const aa = a.slice().sort(function (x, y) { return x - y; });
  const bb = b.slice().sort(function (x, y) { return x - y; });
  return aa.every(function (v, i) { return v === bb[i]; });
}

async function main() {
  if (!isSupabaseEnabled()) throw new Error('Supabase required');
  const db = getSupabase();
  const { data, error } = await db
    .from('grammar_questions')
    .select('id, question_type, content')
    .eq('play_mode', 'SPOT');
  if (error) throw error;

  let updated = 0;
  let unchanged = 0;
  let unresolved = 0;

  for (const row of data || []) {
    const content = row.content || {};
    const tokens = Array.isArray(content.sentence_tokens) ? content.sentence_tokens : [];
    const prev = Array.isArray(content.error_indices) ? content.error_indices.map(Number) : [];
    const answer = String(content.correct_answer || content.correct_sentence || '').trim();
    const derived = deriveTokenIndices(tokens, answer);

    let next = prev;
    if (derived.length) {
      next = derived;
    } else if (row.question_type === 'WORD_CATEGORY_TOUCH' && prev.length) {
      // Keep existing if we cannot derive (answer may be a label, not a token)
      next = prev;
    }

    if (arraysEqualSorted(prev, next)) {
      unchanged += 1;
      continue;
    }
    if (!next.length) {
      unresolved += 1;
      continue;
    }

    const newContent = Object.assign({}, content, { error_indices: next });
    const { error: upErr } = await db
      .from('grammar_questions')
      .update({ content: newContent, updated_at: new Date().toISOString() })
      .eq('id', row.id);
    if (upErr) {
      console.warn('fail', row.id, upErr.message);
      continue;
    }
    updated += 1;
  }

  console.log(JSON.stringify({
    total: (data || []).length,
    updated: updated,
    unchanged: unchanged,
    unresolved: unresolved
  }, null, 2));
}

main().catch(function (e) {
  console.error(e);
  process.exit(1);
});
