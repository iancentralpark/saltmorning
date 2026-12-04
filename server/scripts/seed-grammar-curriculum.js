#!/usr/bin/env node
/**
 * Seed grammar_points from curriculum_matrix.json (concept cards + node metadata).
 *
 * Usage:
 *   node scripts/seed-grammar-curriculum.js
 *   node scripts/seed-grammar-curriculum.js --retire-legacy
 *   node scripts/seed-grammar-curriculum.js --grades=1,2,3
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { isSupabaseEnabled, getSupabase } = require('../src/supabaseClient');
const { listNodes, conceptCardFromNode } = require('../src/curriculumMatrix');
const { normalizeConceptCard } = require('../src/grammarConceptCard');

function parseArgs(argv) {
  const out = { grades: null, retireLegacy: false };
  argv.forEach(function (a) {
    if (a.startsWith('--grades=')) {
      out.grades = a.slice(9).split(',').map(Number).filter(function (n) {
        return n >= 1 && n <= 12;
      });
    } else if (a === '--retire-legacy') {
      out.retireLegacy = true;
    }
  });
  return out;
}

async function main() {
  if (!isSupabaseEnabled()) {
    console.error('Supabase not configured.');
    process.exit(1);
  }
  const args = parseArgs(process.argv.slice(2));
  const db = getSupabase();
  const nodes = listNodes().filter(function (n) {
    if (!args.grades) return true;
    return args.grades.indexOf(Number(n.grade_level)) >= 0;
  });

  console.log('[curriculum-seed] upserting', nodes.length, 'nodes…');
  let ok = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const concept = normalizeConceptCard(conceptCardFromNode(node), {
      id: node.node_id,
      node_id: node.node_id
    });
    const row = {
      id: node.node_id,
      node_id: node.node_id,
      grade_level: node.grade_level,
      grammar_category: String(node.domain_code || 'general').toLowerCase(),
      domain: node.domain,
      spiral_stage: node.spiral_stage,
      sub_topic: node.sub_topic,
      title: concept.catchy_title || node.topic_name,
      summary: [concept.rule_formula, node.sub_topic].filter(Boolean).join(' · '),
      display_seconds: 3,
      active: true,
      concept_card: Object.assign({}, concept, {
        node_id: node.node_id,
        domain: node.domain,
        topic_name: node.topic_name,
        sub_topic: node.sub_topic,
        spiral_stage: node.spiral_stage
      })
    };
    const { error } = await db.from('grammar_points').upsert(row, { onConflict: 'id' });
    if (error) {
      console.error('  ✗', node.node_id, error.message);
    } else {
      ok += 1;
      if (ok % 32 === 0) console.log('  …', ok, '/', nodes.length);
    }
  }

  if (args.retireLegacy) {
    console.log('[curriculum-seed] retiring legacy gp_ai_* points…');
    const { error } = await db
      .from('grammar_points')
      .update({ active: false })
      .like('id', 'gp_ai_%');
    if (error) console.error('retire failed', error.message);
  }

  console.log('[curriculum-seed] done. upserted=', ok);
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
