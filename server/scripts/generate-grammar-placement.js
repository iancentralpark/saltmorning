#!/usr/bin/env node
/**
 * Generate Grammar Booster placement-test bank via Gemini.
 *
 * Usage:
 *   node scripts/generate-grammar-placement.js
 *   node scripts/generate-grammar-placement.js --per-grade=40
 *   node scripts/generate-grammar-placement.js --grades=6,7,8 --per-grade=20
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { generateFullPlacementBank } = require('../src/grammarPlacementGenService');

function parseArgs(argv) {
  const out = { grades: null, perGrade: 40 };
  argv.forEach(function (a) {
    if (a.startsWith('--grades=')) {
      out.grades = a.slice(9).split(',').map(Number).filter(function (n) {
        return n >= 1 && n <= 12;
      });
    } else if (a.startsWith('--per-grade=')) {
      out.perGrade = Number(a.slice(12)) || 40;
    }
  });
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log('[grammar-placement-gen] starting… perGrade=' + args.perGrade);
  const result = await generateFullPlacementBank({
    perGrade: args.perGrade,
    grades: args.grades || undefined,
    onProgress: function (p) {
      if (p.phase === 'start') console.log('→ Placement Grade ' + p.grade);
      else if (p.phase === 'done') {
        console.log('  ✓ ' + ((p.result && p.result.count) || 0) + ' questions');
      } else if (p.phase === 'error') {
        console.log('  ✗ ' + ((p.result && p.result.error) || 'error'));
      }
    }
  });
  console.log('\n[grammar-placement-gen] done. totalUpserted=' + result.totalUpserted);
  const failed = (result.batches || []).filter(function (b) { return !b.ok; });
  if (failed.length) {
    console.log('Failed:', failed.length);
    failed.forEach(function (f) {
      console.log(' - G' + f.gradeLevel + ': ' + f.error);
    });
    process.exit(1);
  }
}

main().catch(function (e) {
  console.error(e);
  process.exit(1);
});
