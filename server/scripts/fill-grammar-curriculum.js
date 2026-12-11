#!/usr/bin/env node
/**
 * Long-running curriculum bank fill (resume-safe).
 * Logs to scripts/logs/grammar-gen-progress.jsonl
 *
 *   node scripts/fill-grammar-curriculum.js
 *   node scripts/fill-grammar-curriculum.js --grades=1,2,3 --per-node=20
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const { generateFullBank, listNodes } = require('../src/grammarQuestionGenService');
const { isSupabaseEnabled, getSupabase } = require('../src/supabaseClient');

function parseArgs(argv) {
  const out = { grades: null, perNode: 20, minExisting: 10, retireLegacy: false };
  argv.forEach(function (a) {
    if (a.startsWith('--grades=')) {
      out.grades = a.slice(9).split(',').map(Number).filter(function (n) {
        return n >= 1 && n <= 12;
      });
    } else if (a.startsWith('--per-node=')) {
      out.perNode = Number(a.slice(11)) || 20;
    } else if (a.startsWith('--min-existing=')) {
      out.minExisting = Number(a.slice(15));
      if (!Number.isFinite(out.minExisting)) out.minExisting = 10;
    } else if (a === '--retire-legacy') {
      out.retireLegacy = true;
    }
  });
  return out;
}

function appendLog(file, obj) {
  fs.appendFileSync(file, JSON.stringify(Object.assign({ ts: new Date().toISOString() }, obj)) + '\n');
}

async function countMatrixCoverage() {
  if (!isSupabaseEnabled()) return null;
  const db = getSupabase();
  const { listNodes } = require('../src/curriculumMatrix');
  const by = {};
  let from = 0;
  let questionRows = 0;
  for (;;) {
    const { data, error } = await db
      .from('grammar_questions')
      .select('node_id')
      .eq('active', true)
      .like('node_id', 'G%')
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = data || [];
    rows.forEach(function (r) {
      if (!r.node_id) return;
      by[r.node_id] = (by[r.node_id] || 0) + 1;
      questionRows += 1;
    });
    if (rows.length < 1000) break;
    from += 1000;
  }
  const nodes = listNodes();
  let ready = 0;
  nodes.forEach(function (n) {
    if ((by[n.node_id] || 0) >= 10) ready += 1;
  });
  return { readyNodes: ready, totalNodes: nodes.length, questionRows: questionRows };
}

async function retireLegacy() {
  const db = getSupabase();
  const { error } = await db
    .from('grammar_points')
    .update({ active: false })
    .like('id', 'gp_ai_%');
  if (error) throw new Error(error.message);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const logDir = path.join(__dirname, 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, 'grammar-gen-progress.jsonl');

  console.log('[fill] nodes=', listNodes().length, 'perNode=', args.perNode, 'minExisting=', args.minExisting);
  appendLog(logFile, { event: 'start', args: args });

  const before = await countMatrixCoverage();
  console.log('[fill] coverage before', before);
  appendLog(logFile, { event: 'coverage_before', coverage: before });

  const result = await generateFullBank({
    perNode: args.perNode,
    grades: args.grades || undefined,
    minExisting: args.minExisting,
    onProgress: function (p) {
      if (p.phase === 'skip') {
        console.log('↷ skip ' + p.topic + ' (have ' + p.count + ')');
      } else if (p.phase === 'start') {
        console.log('→ [' + p.index + '/' + p.total + '] G' + p.grade + ' ' + p.topic);
      } else if (p.phase === 'done') {
        const r = p.result || {};
        console.log('  ✓ ' + (r.ok ? r.count + ' q' : 'FAIL ' + r.error));
        appendLog(logFile, { event: 'done', topic: p.topic, result: r });
      } else if (p.phase === 'error') {
        console.log('  ✗ ' + ((p.result && p.result.error) || 'error'));
        appendLog(logFile, { event: 'error', topic: p.topic, result: p.result });
      }
    }
  });

  const after = await countMatrixCoverage();
  console.log('[fill] done upserted=', result.totalUpserted, 'coverage=', after);
  appendLog(logFile, { event: 'finished', totalUpserted: result.totalUpserted, coverage: after });

  const readyRatio = after && after.totalNodes ? after.readyNodes / after.totalNodes : 0;
  if (args.retireLegacy || readyRatio >= 0.5) {
    console.log('[fill] retiring legacy gp_ai_* points (readyRatio=' + readyRatio.toFixed(2) + ')');
    await retireLegacy();
    appendLog(logFile, { event: 'retired_legacy', readyRatio: readyRatio });
  }

  const failed = (result.batches || []).filter(function (b) { return !b.ok; });
  if (failed.length) {
    console.log('[fill] failed batches:', failed.length);
    process.exitCode = 1;
  }
}

main().catch(function (err) {
  console.error('[fill] FATAL', err);
  process.exit(1);
});
