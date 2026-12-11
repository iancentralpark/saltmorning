#!/usr/bin/env node
/**
 * Backfill secondary sense + synonyms/antonyms for existing vocab_words (no re-upload).
 * Usage (from server/):
 *   npx @railway/cli run node scripts/enrich-vocab-hard-types.js
 *   npx @railway/cli run node scripts/enrich-vocab-hard-types.js --limit=100
 *   node scripts/enrich-vocab-hard-types.js --limit=50   # needs GEMINI_API_KEY in .env
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { isSupabaseEnabled } = require('../src/supabaseClient');
const { isGeminiConfigured } = require('../src/geminiService');
const { getGenerationJob } = require('../src/vocabLearningService');
const { startEnrichmentJob } = require('../src/vocabWordGenService');

function argNum(name) {
  const hit = process.argv.find(function (a) { return a.indexOf('--' + name + '=') === 0; });
  if (!hit) return null;
  const n = Number(hit.split('=')[1]);
  return Number.isFinite(n) ? n : null;
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

async function main() {
  const limit = argNum('limit');
  if (!isSupabaseEnabled()) {
    console.error('Supabase is not configured.');
    process.exit(1);
  }
  if (!isGeminiConfigured()) {
    console.error('GEMINI_API_KEY missing. Run via: npx @railway/cli run node scripts/enrich-vocab-hard-types.js');
    process.exit(1);
  }

  console.log('Starting hard-type enrichment' + (limit ? ' (limit=' + limit + ')' : ' (all pending)') + '…');
  const started = await startEnrichmentJob({ limit: limit }, 'enrich-script');
  console.log('Job', started.jobId, '—', started.total, 'words queued');

  let lastCompleted = -1;
  for (;;) {
    await sleep(5000);
    const job = await getGenerationJob(started.jobId);
    if (!job) {
      console.error('Job disappeared.');
      process.exit(1);
    }
    if (job.completed !== lastCompleted) {
      lastCompleted = job.completed;
      const failed = Array.isArray(job.failed_words) ? job.failed_words.length : 0;
      console.log(
        '[' + job.status + '] ' + (job.completed || 0) + '/' + job.total +
        '  failed=' + failed +
        '  pending=' + (Array.isArray(job.pending) ? job.pending.length : 0)
      );
    }
    if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') {
      const failed = Array.isArray(job.failed_words) ? job.failed_words : [];
      console.log('Finished:', job.status, 'completed=' + job.completed, 'failed=' + failed.length);
      if (failed.length) {
        console.log('Sample failures:', JSON.stringify(failed.slice(0, 10), null, 2));
      }
      process.exit(job.status === 'done' ? 0 : 1);
    }
  }
}

main().catch(function (err) {
  console.error(err.message || err);
  process.exit(1);
});
