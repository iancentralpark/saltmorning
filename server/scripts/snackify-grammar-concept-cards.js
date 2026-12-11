/**
 * Backfill grammar_points.concept_card into short snack format
 * (formula + VS + real 1-tap warmup). Run from server/:
 *   node scripts/snackify-grammar-concept-cards.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { getSupabase, isSupabaseEnabled } = require('../src/supabaseClient');
const { normalizeConceptCard } = require('../src/grammarConceptCard');

async function main() {
  if (!isSupabaseEnabled()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const db = getSupabase();
  const { data, error } = await db
    .from('grammar_points')
    .select('id, grade_level, grammar_category, title, summary, concept_card, active')
    .eq('active', true);
  if (error) throw new Error(error.message);

  let updated = 0;
  for (const row of data || []) {
    const concept = normalizeConceptCard(row.concept_card || null, row);
    const payload = {
      keyword: concept.keyword,
      nickname: concept.nickname,
      catchy_title: concept.catchy_title,
      rule_formula: concept.rule_formula,
      highlight_terms: concept.highlight_terms,
      bad_label: concept.bad_label,
      bad_example: concept.bad_example,
      good_label: concept.good_label,
      good_example: concept.good_example,
      warmup: concept.warmup
    };
    const { error: upErr } = await db
      .from('grammar_points')
      .update({
        concept_card: payload,
        title: concept.catchy_title,
        summary: concept.rule_formula
      })
      .eq('id', row.id);
    if (upErr) {
      console.warn('fail', row.id, upErr.message);
      continue;
    }
    updated += 1;
  }
  console.log('snackified', updated, '/', (data || []).length);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
