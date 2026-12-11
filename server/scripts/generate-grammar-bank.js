#!/usr/bin/env node
/**
 * Generate Grammar Booster question bank via Gemini (curriculum matrix nodes).
 *
 * Usage:
 *   node scripts/generate-grammar-bank.js --node=G04_VERB_PRESENT_PERFECT_INTRO --size=24
 *   node scripts/generate-grammar-bank.js --grades=1,2 --per-node=24
 *   node scripts/generate-grammar-bank.js --grades=4 --size=24
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const {
  generateFullBank,
  generateAndPersistNode,
  generateAndPersist,
  GRADE_TOPICS,
  listNodes
} = require('../src/grammarQuestionGenService');

function parseArgs(argv) {
  const out = {
    grades: null,
    perNode: 24,
    grade: null,
    topic: null,
    node: null,
    size: 24
  };
  argv.forEach(function (a) {
    if (a.startsWith('--grades=')) {
      out.grades = a.slice(9).split(',').map(Number).filter(function (n) {
        return n >= 1 && n <= 12;
      });
    } else if (a.startsWith('--per-topic=') || a.startsWith('--per-node=')) {
      out.perNode = Number(a.split('=')[1]) || 24;
    } else if (a.startsWith('--grade=')) {
      out.grade = Number(a.slice(8));
    } else if (a.startsWith('--topic=')) {
      out.topic = a.slice(8);
    } else if (a.startsWith('--node=')) {
      out.node = a.slice(7);
    } else if (a.startsWith('--size=')) {
      out.size = Number(a.slice(7)) || 24;
    }
  });
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log('[grammar-gen] matrix nodes=', listNodes().length);

  if (args.node) {
    const r = await generateAndPersistNode(args.node, args.size);
    console.log(JSON.stringify(r, null, 2));
    if (!r.ok) process.exit(1);
    return;
  }

  if (args.grade && args.topic) {
    const r = await generateAndPersist(args.grade, args.topic, args.size);
    console.log(JSON.stringify(r, null, 2));
    if (!r.ok) process.exit(1);
    return;
  }

  const result = await generateFullBank({
    perNode: args.perNode,
    perTopic: args.perNode,
    grades: args.grades || (args.grade ? [args.grade] : undefined),
    onProgress: function (p) {
      if (p.phase === 'start') {
        console.log('→ [' + p.index + '/' + (p.total || '?') + '] Grade ' + p.grade + ' · ' + p.topic);
      } else if (p.phase === 'done') {
        const r = p.result || {};
        console.log(
          '  ✓ ' + (r.ok ? (r.count + ' questions') : ('FAIL: ' + r.error)) +
          (r.playModes ? ' ' + JSON.stringify(r.playModes) : '')
        );
      } else if (p.phase === 'error') {
        console.log('  ✗ ' + ((p.result && p.result.error) || 'error'));
      }
    }
  });

  console.log('\n[grammar-gen] done. totalUpserted=' + result.totalUpserted);
  const failed = (result.batches || []).filter(function (b) { return !b.ok; });
  if (failed.length) {
    console.log('Failed batches:', failed.length);
    failed.slice(0, 10).forEach(function (f) {
      console.log(' - G' + f.gradeLevel + ' ' + (f.topic || f.nodeId) + ': ' + f.error);
    });
  }
  if (!args.grades && !args.grade) {
    console.log('\nNodes/grade:');
    Object.keys(GRADE_TOPICS).forEach(function (g) {
      console.log('  Grade ' + g + ': ' + GRADE_TOPICS[g].length + ' nodes');
    });
  }
}

main().catch(function (err) {
  console.error('[grammar-gen] FATAL', err);
  process.exit(1);
});
