#!/usr/bin/env node
/**
 * Parse a Wordly Wise 3000 "Books K–12 Word Lists" text export and start an
 * AI generation job for words not already in the bank.
 *
 * Usage (from server/):
 *   npx @railway/cli run node scripts/upload-ww3k-wordlist.js /path/to/ww3k.txt
 *   npx @railway/cli run node scripts/upload-ww3k-wordlist.js /path/to/ww3k.txt --dry-run
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const { isSupabaseEnabled } = require('../src/supabaseClient');
const { isGeminiConfigured } = require('../src/geminiService');
const { getGenerationJob, getExistingWordKeys } = require('../src/vocabLearningService');
const { startGenerationJob } = require('../src/vocabWordGenService');
const { filterJunkWords, normalizeKey } = require('../src/vocabJunkFilter');

// Only a single space between multi-word tokens — column gaps use many spaces and
// must not glue neighboring headwords (e.g. "extemporaneous      pinnacle (14)").
const ENTRY_RE = /([A-Za-z][A-Za-z'’-]*(?:[ ][A-Za-z][A-Za-z'’-]*){0,2})\s*\(\s*\d+(?:\s*,\s*\d+)*\s*\)/g;
const BOOK_RE = /\bBook\s+(K|\d{1,2})\b/i;

const HEADER_PHRASES = new Set([
  'word list',
  'extend and challenge words',
  'oral vocabulary development',
  'wordly wise',
  'wordly wise 3ooo',
  'wordly wise 3000',
  '2nd edition',
  'books k–12 word lists',
  'books k-12 word lists'
]);

function bookToGrade(book) {
  const b = String(book || '').toUpperCase();
  if (b === 'K') return 1;
  const n = Number(b);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(12, Math.max(1, Math.round(n)));
}

function looksLikeHeader(word) {
  const key = normalizeKey(word);
  if (HEADER_PHRASES.has(key)) return true;
  if (/^www\./i.test(key)) return true;
  if (/^xvi+$/i.test(key)) return true;
  if (/^numbers in parentheses/i.test(key)) return true;
  return false;
}

function parseWw3k(text) {
  const lines = String(text || '').split(/\r?\n/);
  let currentBook = null;
  const byKey = new Map(); // lower grade wins when duplicated across books

  lines.forEach(function (line) {
    const bookMatch = line.match(BOOK_RE);
    if (bookMatch) {
      currentBook = bookMatch[1].toUpperCase();
    }
    // Skip obvious boilerplate lines entirely (no lesson numbers → no entries).
    const trimmed = line.trim();
    if (!trimmed) return;
    if (/WORDLY\s+WISE/i.test(trimmed) && !ENTRY_RE.test(trimmed)) return;
    ENTRY_RE.lastIndex = 0;

    let m;
    const re = new RegExp(ENTRY_RE.source, 'g');
    while ((m = re.exec(line)) !== null) {
      const word = String(m[1] || '').trim().replace(/\s+/g, ' ');
      if (!word || looksLikeHeader(word)) continue;
      if (word.length > 40) continue;
      const gradeLevel = bookToGrade(currentBook) || 5;
      const key = normalizeKey(word);
      const prev = byKey.get(key);
      if (!prev || gradeLevel < prev.gradeLevel) {
        byKey.set(key, { word: word, gradeLevel: gradeLevel, book: currentBook });
      }
    }
  });

  recoverOrphanHeadwords(text, byKey);

  return Array.from(byKey.values()).sort(function (a, b) {
    if (a.gradeLevel !== b.gradeLevel) return a.gradeLevel - b.gradeLevel;
    return a.word.localeCompare(b.word);
  });
}

/**
 * OCR sometimes drops the lesson number, leaving a bare headword between columns.
 * Only recover long tokens on lines that already have numbered vocab entries.
 */
function recoverOrphanHeadwords(text, byKey) {
  const lines = String(text || '').split(/\r?\n/);
  let currentBook = null;
  lines.forEach(function (line) {
    const bookMatch = line.match(BOOK_RE);
    if (bookMatch) currentBook = bookMatch[1].toUpperCase();
    const numbered = line.match(new RegExp(ENTRY_RE.source, 'g'));
    if (!numbered || numbered.length < 2) return;
    const stripped = line.replace(new RegExp(ENTRY_RE.source, 'g'), ' # ');
    const tokens = stripped.match(/\b[A-Za-z][A-Za-z'’-]{7,}\b/g) || [];
    tokens.forEach(function (tok) {
      if (looksLikeHeader(tok)) return;
      if (/^(challenge|extend|vocabulary|development|parentheses|edition)$/i.test(tok)) return;
      const key = normalizeKey(tok);
      if (byKey.has(key)) return;
      const gradeLevel = bookToGrade(currentBook) || 5;
      byKey.set(key, { word: tok, gradeLevel: gradeLevel, book: currentBook, orphan: true });
    });
  });
}

function argFlag(name) {
  return process.argv.indexOf('--' + name) >= 0;
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

async function main() {
  const fileArg = process.argv.find(function (a, i) {
    return i >= 2 && a.indexOf('--') !== 0;
  });
  if (!fileArg) {
    console.error('Usage: node scripts/upload-ww3k-wordlist.js <file.txt> [--dry-run]');
    process.exit(1);
  }
  const abs = path.resolve(fileArg);
  if (!fs.existsSync(abs)) {
    console.error('File not found:', abs);
    process.exit(1);
  }

  const raw = fs.readFileSync(abs, 'utf8');
  const parsed = parseWw3k(raw);
  const filtered = filterJunkWords(parsed);
  const words = filtered.keep;

  const byGrade = {};
  words.forEach(function (w) {
    const g = w.gradeLevel || '?';
    byGrade[g] = (byGrade[g] || 0) + 1;
  });

  console.log('Parsed unique vocab entries:', words.length);
  console.log('Junk filtered:', filtered.skipped.length);
  console.log('By grade:', byGrade);
  console.log('Sample:', words.slice(0, 12).map(function (w) {
    return w.word + ' (g' + w.gradeLevel + ')';
  }).join(', '));
  if (filtered.skipped.length) {
    console.log('Junk sample:', filtered.skipped.slice(0, 10));
  }

  if (argFlag('dry-run')) {
    console.log('Dry run — not uploading.');
    process.exit(0);
  }

  if (!isSupabaseEnabled()) {
    console.error('Supabase is not configured.');
    process.exit(1);
  }
  if (!isGeminiConfigured()) {
    console.error('GEMINI_API_KEY missing. Run via: npx @railway/cli run …');
    process.exit(1);
  }

  let existing = 0;
  try {
    const keys = await getExistingWordKeys(words.map(function (w) { return w.word; }));
    existing = words.filter(function (w) { return keys.has(normalizeKey(w.word)); }).length;
  } catch (err) {
    console.warn('existing lookup failed:', err.message || err);
  }
  console.log('Already in bank (will skip):', existing);
  console.log('New to generate:', words.length - existing);

  if (words.length - existing <= 0) {
    console.log('Nothing new to upload.');
    process.exit(0);
  }

  const started = await startGenerationJob(words, 'ww3k-upload');
  console.log('Job', started.jobId, '— total', started.total,
    'skippedExisting', started.skippedExisting || 0,
    'skippedJunk', started.skippedJunk || 0);

  let lastCompleted = -1;
  for (;;) {
    await sleep(8000);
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
        console.log('Sample failures:', JSON.stringify(failed.slice(0, 15), null, 2));
      }
      process.exit(job.status === 'done' ? 0 : 1);
    }
  }
}

main().catch(function (err) {
  console.error(err.message || err);
  process.exit(1);
});
