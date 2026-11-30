'use strict';

/**
 * Vocab Test Sheets — printable 20-question sets for Class Tools.
 * Port of Mr. Park Online /tools/vocabtest (Vocab Test Generator).
 */

const crypto = require('crypto');
const path = require('path');
const VocabWorksheet = require('./vocabWorksheetLib');
const { askGemini, isGeminiConfigured, formatGeminiClientError } = require('./geminiService');
const { isOpsDbEnabled, query, table } = require('../db/pool');

const memorySheets = new Map();
let schemaReady = false;

function newId() {
  return 'vts_' + crypto.randomBytes(8).toString('hex');
}

function userKey(session) {
  const s = session || {};
  return String(s.teacherId || s.adminId || s.userId || s.email || 'anon');
}

function previewOf(worksheet) {
  const words = (worksheet && worksheet.words) || [];
  return words.slice(0, 4).join(', ') + (words.length > 4 ? '…' : '');
}

function summaryRow(row) {
  const ws = row.worksheet || {};
  return {
    id: row.id,
    title: ws.title || 'Vocab Test',
    mode: ws.mode || 'set',
    wordCount: Array.isArray(ws.words) ? ws.words.length : 0,
    className: ws.className || '',
    preview: previewOf(ws),
    createdAt: row.createdAt
  };
}

async function ensureSchema() {
  if (schemaReady || !isOpsDbEnabled()) return;
  await query(
    'CREATE TABLE IF NOT EXISTS ' + table('vocab_test_sheets') + ' (' +
      'id TEXT PRIMARY KEY,' +
      'owner_key TEXT NOT NULL,' +
      'class_id TEXT,' +
      'worksheet_json TEXT NOT NULL,' +
      'created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()' +
    ')'
  );
  await query(
    'CREATE INDEX IF NOT EXISTS vocab_test_sheets_owner_idx ON ' +
      table('vocab_test_sheets') + ' (owner_key, created_at DESC)'
  );
  schemaReady = true;
}

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (_) { /* continue */ }
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch (_) { /* continue */ }
  }
  const s = raw.indexOf('{');
  const e = raw.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try { return JSON.parse(raw.slice(s, e + 1)); } catch (_) { /* continue */ }
  }
  return null;
}

function buildAiPrompt(setWords, className) {
  const mc = setWords.slice(0, 10);
  const story = setWords.slice(10, 15);
  const sentences = setWords.slice(15, 20);
  return (
    'You write printable Grade 4–5 ESL vocabulary tests in English only (no Hangul).\n' +
    'Return ONLY valid JSON for a 20-question set with this exact shape:\n' +
    '{\n' +
    '  "source": "ai",\n' +
    '  "mode": "set",\n' +
    '  "title": string,\n' +
    '  "instructions": string,\n' +
    '  "className": ' + JSON.stringify(className || '') + ',\n' +
    '  "words": ' + JSON.stringify(setWords) + ',\n' +
    '  "questions": [ /* 10 items, n=1..10 */\n' +
    '    { "n":1, "passage":"… with exactly one ______ blank …",\n' +
    '      "choices":["A word","B word","C word","D word"],\n' +
    '      "answer":"A"|"B"|"C"|"D",\n' +
    '      "rationale":"short English reason" }\n' +
    '  ],\n' +
    '  "storyTitle": string,\n' +
    '  "wordBank": [5 shuffled story words + 1–3 distractors from the full list],\n' +
    '  "paragraphs": [strings with blanks labeled 11.) ______ through 15.) ______ ],\n' +
    '  "answers": ' + JSON.stringify(story) + ',\n' +
    '  "rationales": [5 short English reasons],\n' +
    '  "sentences": [\n' +
    '    { "n":16, "word":"…", "partOfSpeech":"noun|verb|adjective|adverb",\n' +
    '      "sample":"sentence containing the word",\n' +
    '      "rationale":"Accept any sentence that uses the word correctly as a …" }\n' +
    '  ]\n' +
    '}\n\n' +
    'Rules:\n' +
    '- words MUST stay exactly this order: ' + JSON.stringify(setWords) + '\n' +
    '- MC targets (questions 1–10) use these words in order, one each: ' + JSON.stringify(mc) + '\n' +
    '- Each MC passage has exactly one blank ______. Choices are 4 distinct words from the MC list; answer letter matches the correct target.\n' +
    '- Story blanks 11–15 use: ' + JSON.stringify(story) + ' as answers (same order as blanks).\n' +
    '- Sentence items 16–20 use: ' + JSON.stringify(sentences) + ' in order; sample must contain that word as a whole word.\n' +
    '- Kid-friendly US English. No Korean characters anywhere.\n' +
    '- wordBank must include all 5 story answers, shuffled, plus optional distractors from the 20-word list; do not leave wordBank in the same order as answers.\n'
  );
}

async function generateWithAi(setWords, className) {
  const prompt = buildAiPrompt(setWords, className);
  const res = await askGemini(prompt, {
    temperature: 0.4,
    maxOutputTokens: 8192,
    systemInstruction: 'You are an expert ESL worksheet writer for elementary grades. Output pure JSON only.',
    responseMimeType: 'application/json'
  });
  const text = (res && (res.text || res.answer || res.content || res.output)) || '';
  const parsed = extractJson(text);
  if (!parsed) {
    const err = new Error('AI returned an unreadable worksheet.');
    err.statusCode = 502;
    throw err;
  }
  parsed.source = 'ai';
  parsed.mode = 'set';
  parsed.words = setWords.slice();
  if (className) parsed.className = className;
  const check = VocabWorksheet.validateWorksheet(parsed, setWords);
  if (!check.ok) {
    const err = new Error('AI worksheet failed checks: ' + (check.errors || []).slice(0, 4).join(', '));
    err.statusCode = 502;
    throw err;
  }
  return parsed;
}

function generateOffline(setWords, className) {
  return VocabWorksheet.generateMock({
    mode: 'set',
    words: setWords,
    count: 20,
    className: className || ''
  });
}

async function saveSheet(owner, worksheet, classId) {
  const id = newId();
  const createdAt = new Date().toISOString();
  const row = { id, ownerKey: owner, classId: classId || '', worksheet, createdAt };
  memorySheets.set(id, row);
  try {
    await ensureSchema();
    if (isOpsDbEnabled()) {
      await query(
        'INSERT INTO ' + table('vocab_test_sheets') +
          ' (id, owner_key, class_id, worksheet_json, created_at) VALUES ($1,$2,$3,$4,$5)',
        [id, owner, classId || null, JSON.stringify(worksheet), createdAt]
      );
    }
  } catch (e) {
    console.warn('[vocab-test] persist failed:', e.message || e);
  }
  return { id, createdAt };
}

async function generate(body, session) {
  const rawWords = body && body.words;
  const parsed = VocabWorksheet.parseWords(
    Array.isArray(rawWords) ? rawWords.join('\n') : String(rawWords || '')
  );
  if (parsed.length < 5) {
    const err = new Error('Paste at least 5 English words.');
    err.statusCode = 400;
    throw err;
  }
  const className = String((body && body.className) || '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  const safeClass = /[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(className) ? '' : className;
  const setWords = VocabWorksheet.expandSetWords(parsed).slice(0, 20);

  let worksheet = null;
  let usedAi = false;
  if (isGeminiConfigured()) {
    try {
      worksheet = await generateWithAi(setWords, safeClass);
      usedAi = true;
    } catch (e) {
      console.warn('[vocab-test] AI generate failed, using offline writer:', e.message || e);
    }
  }
  if (!worksheet) {
    worksheet = generateOffline(setWords, safeClass);
    if (!usedAi && isGeminiConfigured()) {
      worksheet.notice = (worksheet.notice ? worksheet.notice + ' ' : '') +
        'Connected writer was busy, so this sheet used the offline bank. Check any draft clues before printing.';
    }
  }

  const saved = await saveSheet(userKey(session), worksheet, body && body.classId);
  return { worksheet, saved };
}

async function listSheets(session) {
  const owner = userKey(session);
  const out = [];
  try {
    await ensureSchema();
    if (isOpsDbEnabled()) {
      const { rows } = await query(
        'SELECT id, class_id, worksheet_json, created_at FROM ' + table('vocab_test_sheets') +
          ' WHERE owner_key = $1 ORDER BY created_at DESC LIMIT 40',
        [owner]
      );
      for (const r of rows || []) {
        let worksheet = {};
        try { worksheet = JSON.parse(r.worksheet_json); } catch (_) { worksheet = {}; }
        out.push(summaryRow({
          id: r.id,
          worksheet,
          createdAt: r.created_at
        }));
      }
      return { sheets: out };
    }
  } catch (e) {
    console.warn('[vocab-test] list failed:', e.message || e);
  }
  for (const row of memorySheets.values()) {
    if (row.ownerKey === owner) out.push(summaryRow(row));
  }
  out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return { sheets: out.slice(0, 40) };
}

async function getSheet(id, session) {
  const owner = userKey(session);
  const mem = memorySheets.get(String(id || ''));
  if (mem && mem.ownerKey === owner) return { worksheet: mem.worksheet };
  try {
    await ensureSchema();
    if (isOpsDbEnabled()) {
      const { rows } = await query(
        'SELECT worksheet_json FROM ' + table('vocab_test_sheets') +
          ' WHERE id = $1 AND owner_key = $2 LIMIT 1',
        [String(id || ''), owner]
      );
      if (rows && rows[0]) {
        return { worksheet: JSON.parse(rows[0].worksheet_json) };
      }
    }
  } catch (e) {
    console.warn('[vocab-test] get failed:', e.message || e);
  }
  const err = new Error('Sheet not found.');
  err.statusCode = 404;
  throw err;
}

async function deleteSheet(id, session) {
  const owner = userKey(session);
  const key = String(id || '');
  const mem = memorySheets.get(key);
  if (mem && mem.ownerKey === owner) memorySheets.delete(key);
  try {
    await ensureSchema();
    if (isOpsDbEnabled()) {
      await query(
        'DELETE FROM ' + table('vocab_test_sheets') + ' WHERE id = $1 AND owner_key = $2',
        [key, owner]
      );
    }
  } catch (e) {
    console.warn('[vocab-test] delete failed:', e.message || e);
  }
  return { ok: true };
}

module.exports = {
  generate,
  listSheets,
  getSheet,
  deleteSheet,
  formatGeminiClientError,
  isConfigured: isGeminiConfigured
};
