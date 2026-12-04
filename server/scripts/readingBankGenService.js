#!/usr/bin/env node
/**
 * Reading Booster bank generator (resume-safe, run offline).
 *
 *   node scripts/readingBankGenService.js --grades=3,4 --type=SHORT --count=20
 *   node scripts/readingBankGenService.js --grades=7 --type=LONG --count=5
 *   node scripts/readingBankGenService.js --grades=5 --type=SHORT --count=5 --dry   (print, don't save)
 *
 * SHORT: count = passages (generated 5 per call). LONG: count = passages (1 per call).
 * Every item is validated; passing items are stored as 'approved', others as 'rejected' with a reason.
 * Logs: scripts/logs/reading-gen.jsonl
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const { askClaude, CLAUDE_MODEL, CLAUDE_FALLBACK_MODEL } = require('../src/claudeService');
const { isSupabaseEnabled, getSupabase } = require('../src/supabaseClient');
const { WORD_RANGES, QUESTION_TYPES, GENRES } = require('../src/readingLearningService');

const LOG_FILE = path.join(__dirname, 'logs', 'reading-gen.jsonl');
const SPRINT_TYPES = ['MAIN_IDEA', 'DETAIL', 'INFERENCE', 'VOCAB_IN_CONTEXT', 'AUTHOR_PURPOSE', 'CHARACTER', 'SEQUENCE'];
const WORD_SLACK = 0.1;
const FK_TOLERANCE = 1.5;
const SOLVER_MODEL = CLAUDE_FALLBACK_MODEL || 'claude-haiku-4-5';
const GEN_MODEL = process.env.READING_GEN_MODEL || CLAUDE_MODEL;

const SYSTEM = [
  'You are an expert K-12 English reading assessment writer for Korean students learning English (EFL).',
  'Write ORIGINAL passages and questions in the style of standardized reading tests (Star Reading, MAP Growth).',
  'Never copy or paraphrase real test items or copyrighted texts.',
  'Content must be age-appropriate, culturally neutral, factually accurate, and free of violence, romance, politics, and religion.',
  'Output JSON only — no markdown fences, no commentary.'
].join(' ');

/** USD per 1M tokens [input, output]; override with READING_GEN_PRICES='{"model":[in,out]}'. */
const PRICES = Object.assign({
  sonnet: [3, 15],
  haiku: [1, 5]
}, (function () { try { return JSON.parse(process.env.READING_GEN_PRICES || '{}'); } catch (e) { return {}; } })());
const usageByModel = {};

function track(res) {
  if (!res || !res.ok) return;
  const u = res.usage || {};
  const m = String(res.model || 'unknown');
  const row = usageByModel[m] = usageByModel[m] || { calls: 0, input: 0, output: 0 };
  row.calls += 1;
  row.input += Number(u.inputTokens != null ? u.inputTokens : u.promptTokens) || 0;
  row.output += Number(u.outputTokens != null ? u.outputTokens : u.completionTokens) || 0;
}

function priceFor(model) {
  if (PRICES[model]) return PRICES[model];
  return /haiku/i.test(model) ? PRICES.haiku : PRICES.sonnet;
}

function costReport() {
  let total = 0;
  const lines = Object.keys(usageByModel).map(function (m) {
    const u = usageByModel[m];
    const p = priceFor(m);
    const usd = (u.input * p[0] + u.output * p[1]) / 1e6;
    total += usd;
    return '  ' + m + ': ' + u.calls + ' calls, ' + u.input + ' in / ' + u.output + ' out tokens ≈ $' + usd.toFixed(3);
  });
  return { total: total, text: lines.join('\n') };
}

function parseArgs(argv) {
  const out = { grades: [], type: 'SHORT', count: 5, target: 0, dry: false };
  argv.forEach(function (a) {
    if (a.startsWith('--grades=')) out.grades = a.slice(9).split(',').map(Number).filter(function (n) { return n >= 1 && n <= 12; });
    else if (a.startsWith('--grade=')) out.grades = [Number(a.slice(8))].filter(function (n) { return n >= 1 && n <= 12; });
    else if (a.startsWith('--type=')) out.type = a.slice(7).toUpperCase() === 'LONG' ? 'LONG' : 'SHORT';
    else if (a.startsWith('--count=')) out.count = Math.max(1, Number(a.slice(8)) || 5);
    else if (a.startsWith('--target=')) out.target = Math.max(1, Number(a.slice(9)) || 0);
    else if (a === '--dry') out.dry = true;
  });
  return out;
}

function log(obj) {
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  fs.appendFileSync(LOG_FILE, JSON.stringify(Object.assign({ ts: new Date().toISOString() }, obj)) + '\n');
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}

/* ---------------------------- Text metrics ---------------------------- */

function words(text) {
  return String(text || '').match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) || [];
}

function syllables(word) {
  let w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (w.length <= 3) return 1;
  w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const m = w.match(/[aeiouy]{1,2}/g);
  return Math.max(1, m ? m.length : 1);
}

/** Flesch-Kincaid grade level. */
function fkGrade(text) {
  const ws = words(text);
  const sentences = Math.max(1, (String(text).match(/[.!?]+(\s|$)/g) || []).length);
  if (!ws.length) return 0;
  const syl = ws.reduce(function (s, w) { return s + syllables(w); }, 0);
  return Math.round((0.39 * (ws.length / sentences) + 11.8 * (syl / ws.length) - 15.59) * 10) / 10;
}

/** Asymmetric: slightly easier prose is fine for EFL readers; too hard is not. */
function fkOk(fk, grade) {
  if (grade <= 2) return fk <= 3.5;
  if (grade >= 11) return fk >= grade - FK_TOLERANCE - 2;
  return fk >= grade - FK_TOLERANCE - 1 && fk <= grade + FK_TOLERANCE;
}

function wordCountOk(n, lo, hi) {
  return n >= Math.floor(lo * (1 - WORD_SLACK)) && n <= Math.ceil(hi * (1 + WORD_SLACK));
}

function containsWord(text, word) {
  const w = String(word || '').toLowerCase().trim();
  if (!w) return false;
  const stem = w.length > 4 ? w.replace(/(e|y)$/, '') : w;
  const re = new RegExp('\\b' + stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  return re.test(String(text || ''));
}

function parseJson(answer) {
  let t = String(answer || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('No JSON object in response');
  return JSON.parse(t.slice(start, end + 1));
}

function validQuestion(q, allowedTypes) {
  if (!q || typeof q !== 'object') return 'question missing';
  if (allowedTypes.indexOf(String(q.question_type)) < 0) return 'bad question_type ' + q.question_type;
  if (!String(q.prompt || '').trim()) return 'empty prompt';
  if (!Array.isArray(q.options) || q.options.length !== 4 || q.options.some(function (o) { return !String(o || '').trim(); })) return 'need 4 options';
  if (new Set(q.options.map(function (o) { return String(o).trim().toLowerCase(); })).size !== 4) return 'duplicate options';
  if (!Number.isInteger(q.correct_index) || q.correct_index < 0 || q.correct_index > 3) return 'bad correct_index';
  if (q.options.some(function (o) { return /all of the above|none of the above/i.test(String(o)); })) return 'all/none of the above';
  const lens = q.options.map(function (o) { return String(o).trim().length; });
  const correctLen = lens[q.correct_index];
  const others = lens.filter(function (_, i) { return i !== q.correct_index; });
  const avgOther = others.reduce(function (a, b) { return a + b; }, 0) / others.length;
  if (correctLen > Math.max.apply(null, others) && correctLen > avgOther * 1.5 && correctLen - avgOther > 20) return 'answer is the longest option';
  return null;
}

/* ---------------------------- Data helpers ---------------------------- */

async function targetWordsFor(grade, n) {
  const db = getSupabase();
  const { data, error } = await db.from('vocab_words')
    .select('word_id, word')
    .eq('grade_level', grade)
    .eq('active', true)
    .limit(1500);
  if (error) throw new Error(error.message);
  return shuffle((data || []).filter(function (w) { return /^[a-z][a-z-]+$/i.test(w.word || ''); })).slice(0, n);
}

async function existingTitles(grade) {
  const { data } = await getSupabase().from('reading_passages').select('title').eq('grade_level', grade).limit(10000);
  return new Set((data || []).map(function (r) { return String(r.title || '').trim().toLowerCase(); }).filter(Boolean));
}

async function savePassage(p, questions, status, reason, model) {
  const db = getSupabase();
  const { data, error } = await db.from('reading_passages').insert({
    grade_level: p.grade,
    genre: p.genre,
    passage_type: p.type,
    title: p.title,
    content_text: p.text,
    word_count: p.wordCount,
    readability_fk: p.fk,
    target_word_ids: p.targetWordIds,
    status: status,
    reject_reason: reason || null,
    model: model || CLAUDE_MODEL
  }).select('id').single();
  if (error) throw new Error(error.message);
  const rows = questions.map(function (q, i) {
    return {
      passage_id: data.id,
      question_number: q.question_number || i + 1,
      question_type: q.question_type,
      prompt: String(q.prompt).trim(),
      options: q.options.map(function (o) { return String(o).trim(); }),
      correct_index: q.correct_index,
      explanation_en: String(q.explanation_en || '').trim(),
      explanation_ko: String(q.explanation_ko || '').trim(),
      target_word_id: q.target_word_id || null
    };
  });
  const { error: qErr } = await db.from('reading_questions').insert(rows);
  if (qErr) throw new Error(qErr.message);
  return data.id;
}

/* ---------------------------- Claude calls ---------------------------- */

async function ask(prompt, opts) {
  const res = await askClaude(prompt, [], Object.assign({
    model: GEN_MODEL,
    systemInstruction: SYSTEM,
    maxOutputTokens: 6000,
    timeoutMs: 180000,
    overloadRetries: 2,
    fallbackModels: [CLAUDE_FALLBACK_MODEL]
  }, opts || {}));
  track(res);
  if (!res.ok) throw new Error(res.error || 'Claude error');
  return parseJson(res.answer);
}

/**
 * Independent solver. items: [{ passage (or null), prompt, options }].
 * Returns chosen indices; -1 = "cannot tell" (only allowed when passage is hidden).
 */
async function solve(items, withPassage) {
  const body = items.map(function (it, i) {
    return '<item n="' + (i + 1) + '">' +
      (withPassage && it.passage ? '<passage>' + it.passage + '</passage>' : '') +
      '<question>' + it.prompt + '</question>' +
      it.options.map(function (o, k) { return '<option index="' + k + '">' + o + '</option>'; }).join('') +
      '</item>';
  }).join('\n');
  const rule = withPassage
    ? 'Answer each question using its passage. Choose the single best option index (0-3).'
    : 'You are NOT shown the passages. Answer only if the question is answerable from general knowledge alone; otherwise answer -1.';
  const res = await askClaude(
    '<task>' + rule + '</task>\n' + body + '\n<output>{"answers":[index per item, in order]}</output>',
    [],
    { model: SOLVER_MODEL, systemInstruction: 'You are a careful test taker. Output JSON only.', maxOutputTokens: 400, overloadRetries: 2, timeoutMs: 90000 }
  );
  track(res);
  if (!res.ok) throw new Error(res.error || 'solver error');
  const parsed = parseJson(res.answer);
  return Array.isArray(parsed.answers) ? parsed.answers.map(Number) : [];
}

/* ---------------------------- Prompts ---------------------------- */

function readabilityRule(grade) {
  const asl = grade <= 2 ? 7 : Math.min(22, grade + 7);
  return '- Readability: Flesch-Kincaid grade about ' + (grade <= 2 ? '2' : grade) + '. Average about ' + asl +
    ' words per sentence; mostly common 1–2 syllable words. Harder words only where needed (e.g. the target words).';
}

function avoidRule(avoid) {
  const list = (avoid || []).slice(-80);
  return list.length
    ? '- Pick fresh, less common topics. Do NOT write about these already-used topics or close variants: ' + list.join('; ') + '.'
    : '- Pick fresh, less common topics (avoid the most famous textbook examples).';
}

const ANSWER_LENGTH_RULE = '- Options must be similar in length; the correct answer must NOT be the longest option in most questions. No "all/none of the above".';

function sprintPrompt(grade, targets, avoid) {
  const r = WORD_RANGES[grade];
  return [
    '<task>Write 5 separate SHORT reading passages for US Grade ' + grade + '.</task>',
    '<rules>',
    '- Each passage: ' + r[0] + '–' + r[1] + ' words (aim for about ' + Math.round((r[0] + r[1]) / 2) + '; NEVER fewer than ' + r[0] + ' — count the words), with a short title.',
    '- Use 5 different genres from: ' + GENRES.join(', ') + '. Use 5 different topics.',
    avoidRule(avoid),
    '- Each passage has EXACTLY ONE multiple-choice question with 4 options and exactly one correct answer.',
    '- Question types: choose from ' + SPRINT_TYPES.join(', ') + ' (CHARACTER and SEQUENCE only for Fiction); use at least 4 different types across the 5 items.',
    '- Embed these target words naturally (each in at least one passage): ' + targets.map(function (t) { return t.word; }).join(', ') + '. At least one item must be VOCAB_IN_CONTEXT on a target word.',
    readabilityRule(grade),
    '- Distractors must be plausible.',
    ANSWER_LENGTH_RULE,
    '- The question must be impossible to answer without reading the passage.',
    '- Vary the position of the correct answer.',
    '- explanation_en: 1–2 simple sentences citing the passage. explanation_ko: the same in natural Korean.',
    '</rules>',
    '<output_schema>',
    '{ "items": [ { "title": "", "genre": "", "passage_text": "", "target_words_used": [""],',
    '  "question": { "question_type": "", "prompt": "", "options": ["","","",""], "correct_index": 0,',
    '  "explanation_en": "", "explanation_ko": "", "target_word": "" } } ] }',
    '</output_schema>'
  ].join('\n');
}

function deepPrompt(grade, genre, targets, avoid) {
  const r = WORD_RANGES[grade];
  const fifth = genre === 'Fiction' ? 'CHARACTER' : 'TEXT_STRUCTURE';
  return [
    '<task>Write 1 LONG reading passage for US Grade ' + grade + ' in the ' + genre + ' genre.</task>',
    '<rules>',
    '- Length ' + r[2] + '–' + r[3] + ' words (aim for about ' + r[3] + '; NEVER fewer than ' + r[2] + ' — count the words), with a title and clear paragraphs (separate paragraphs with a blank line).',
    avoidRule(avoid),
    '- Embed these target words naturally: ' + targets.map(function (t) { return t.word; }).join(', ') + '.',
    '- Write EXACTLY 5 multiple-choice questions (4 options, one correct answer each), one of each type: MAIN_IDEA, DETAIL, INFERENCE, VOCAB_IN_CONTEXT (on a target word), and ' + fifth + '.',
    '- Questions must not depend on each other or give away each other\'s answers.',
    readabilityRule(grade),
    '- Distractors must be plausible. Vary the correct position.',
    ANSWER_LENGTH_RULE,
    '- Every question must require reading the passage.',
    '- explanation_en: 1–2 simple sentences citing the passage. explanation_ko: the same in natural Korean.',
    '</rules>',
    '<output_schema>',
    '{ "passage": { "title": "", "genre": "", "content_text": "", "target_words_used": [""] },',
    '  "questions": [ { "question_number": 1, "question_type": "", "prompt": "", "options": ["","","",""],',
    '  "correct_index": 0, "explanation_en": "", "explanation_ko": "", "target_word": "" } ] }',
    '</output_schema>'
  ].join('\n');
}

function targetIdFor(targets, word) {
  const w = String(word || '').toLowerCase().trim();
  const hit = targets.find(function (t) { return t.word.toLowerCase() === w; });
  return hit ? hit.word_id : null;
}

/* ---------------------------- Runs ---------------------------- */

/** Rewrites options in place when the correct answer stands out as the longest; keeps the item otherwise. */
async function repairLongAnswer(q, passageText) {
  if (validQuestion(q, QUESTION_TYPES) !== 'answer is the longest option') return;
  const prompt = [
    '<passage>' + passageText + '</passage>',
    '<question>' + q.prompt + '</question>',
    '<options>' + JSON.stringify(q.options) + '</options>',
    '<correct_index>' + q.correct_index + '</correct_index>',
    '<task>The correct option is much longer than the others, which gives it away. Rewrite the 4 options so all are similar in length',
    '(shorten the correct one and/or lengthen the distractors with plausible detail). Keep the same meaning for the correct answer and keep exactly one correct answer.',
    'Return JSON: { "options": ["","","",""], "correct_index": 0 }</task>'
  ].join('\n');
  try {
    const out = await ask(prompt, { maxOutputTokens: 800 });
    const fixed = { question_type: q.question_type, prompt: q.prompt, options: out.options, correct_index: Number(out.correct_index) };
    if (!validQuestion(fixed, QUESTION_TYPES)) {
      q.options = fixed.options.map(function (o) { return String(o).trim(); });
      q.correct_index = fixed.correct_index;
    }
  } catch (_) { /* keep original; validation will reject */ }
}

async function runSprintBatch(grade, titles, dry, stats) {
  const r = WORD_RANGES[grade];
  const targets = await targetWordsFor(grade, 5);
  const out = await ask(sprintPrompt(grade, targets, Array.from(titles)));
  const items = Array.isArray(out.items) ? out.items : [];
  await Promise.all(items.map(function (it) { return it && it.question ? repairLongAnswer(it.question, String(it.passage_text || '')) : null; }));
  const checked = items.map(function (it) {
    const text = String(it.passage_text || '').trim();
    const q = it.question || {};
    const wc = words(text).length;
    const fk = fkGrade(text);
    const used = targets.filter(function (t) { return containsWord(text, t.word); });
    let reason = validQuestion(q, SPRINT_TYPES);
    if (!reason && GENRES.indexOf(String(it.genre)) < 0) reason = 'bad genre ' + it.genre;
    if (!reason && !wordCountOk(wc, r[0], r[1])) reason = 'word count ' + wc;
    if (!reason && !fkOk(fk, grade)) reason = 'readability FK ' + fk;
    const title = String(it.title || '').trim();
    if (!reason && titles.has(title.toLowerCase())) reason = 'duplicate title';
    q.target_word_id = q.question_type === 'VOCAB_IN_CONTEXT' ? targetIdFor(targets, q.target_word) : null;
    return {
      p: { grade: grade, type: 'SHORT', genre: String(it.genre || ''), title: title, text: text, wordCount: wc, fk: fk, targetWordIds: used.map(function (t) { return t.word_id; }) },
      q: q,
      reason: reason
    };
  });
  const live = checked.filter(function (c) { return !c.reason; });
  if (live.length) {
    const blind = await solve(live.map(function (c) { return { passage: c.p.text, prompt: c.q.prompt, options: c.q.options }; }), true);
    const noPassage = await solve(live.map(function (c) { return { prompt: c.q.prompt, options: c.q.options }; }), false);
    live.forEach(function (c, i) {
      if (blind[i] !== c.q.correct_index) c.reason = 'blind solve chose ' + blind[i];
      else if (noPassage[i] === c.q.correct_index) c.reason = 'answerable without passage';
    });
  }
  for (const c of checked) {
    const status = c.reason ? 'rejected' : 'approved';
    stats[status] += 1;
    if (!c.reason) titles.add(c.p.title.toLowerCase());
    log({ grade: grade, type: 'SHORT', title: c.p.title, status: status, reason: c.reason || null, wc: c.p.wordCount, fk: c.p.fk });
    if (dry) {
      console.log('\n[' + status + (c.reason ? ': ' + c.reason : '') + '] ' + c.p.title + ' (' + c.p.genre + ', ' + c.p.wordCount + 'w, FK ' + c.p.fk + ')\n' + c.p.text + '\nQ: ' + c.q.prompt + ' ' + JSON.stringify(c.q.options) + ' ✓' + c.q.correct_index);
    } else {
      await savePassage(c.p, [Object.assign({ question_number: 1 }, c.q)], status, c.reason);
    }
  }
}

async function runDeep(grade, titles, dry, stats) {
  const r = WORD_RANGES[grade];
  if (!r[2]) throw new Error('No LONG passages for grade ' + grade);
  const genre = GENRES[Math.floor(Math.random() * GENRES.length)];
  const targets = await targetWordsFor(grade, 4);
  const out = await ask(deepPrompt(grade, genre, targets, Array.from(titles)));
  const p = out.passage || {};
  const qs = Array.isArray(out.questions) ? out.questions : [];
  const text = String(p.content_text || '').trim();
  const wc = words(text).length;
  const fk = fkGrade(text);
  const title = String(p.title || '').trim();
  const fifth = genre === 'Fiction' ? 'CHARACTER' : 'TEXT_STRUCTURE';
  const need = ['MAIN_IDEA', 'DETAIL', 'INFERENCE', 'VOCAB_IN_CONTEXT', fifth];
  let reason = qs.length !== 5 ? 'need 5 questions' : null;
  if (!reason) {
    await Promise.all(qs.map(function (q) { return repairLongAnswer(q, text); }));
    for (const q of qs) {
      reason = validQuestion(q, QUESTION_TYPES);
      if (reason) break;
    }
  }
  if (!reason) {
    const types = qs.map(function (q) { return q.question_type; }).sort().join(',');
    if (types !== need.slice().sort().join(',')) reason = 'wrong type mix ' + types;
  }
  if (!reason && !wordCountOk(wc, r[2], r[3])) reason = 'word count ' + wc;
  if (!reason && !fkOk(fk, grade)) reason = 'readability FK ' + fk;
  if (!reason && titles.has(title.toLowerCase())) reason = 'duplicate title';
  qs.forEach(function (q) { q.target_word_id = q.question_type === 'VOCAB_IN_CONTEXT' ? targetIdFor(targets, q.target_word) : null; });
  if (!reason) {
    const blind = await solve(qs.map(function (q) { return { passage: text, prompt: q.prompt, options: q.options }; }), true);
    const noPassage = await solve(qs.map(function (q) { return { prompt: q.prompt, options: q.options }; }), false);
    const wrong = qs.filter(function (q, i) { return blind[i] !== q.correct_index; }).length;
    const free = qs.filter(function (q, i) { return noPassage[i] === q.correct_index; }).length;
    if (wrong) reason = 'blind solve missed ' + wrong;
    else if (free > 1) reason = free + ' answerable without passage';
  }
  const used = targets.filter(function (t) { return containsWord(text, t.word); });
  const status = reason ? 'rejected' : 'approved';
  stats[status] += 1;
  if (!reason) titles.add(title.toLowerCase());
  log({ grade: grade, type: 'LONG', title: title, status: status, reason: reason, wc: wc, fk: fk });
  const row = { grade: grade, type: 'LONG', genre: genre, title: title, text: text, wordCount: wc, fk: fk, targetWordIds: used.map(function (t) { return t.word_id; }) };
  if (dry) {
    console.log('\n[' + status + (reason ? ': ' + reason : '') + '] ' + title + ' (' + genre + ', ' + wc + 'w, FK ' + fk + ')\n' + text);
    qs.forEach(function (q) { console.log('Q ' + q.question_type + ': ' + q.prompt + ' ' + JSON.stringify(q.options) + ' ✓' + q.correct_index); });
  } else if (qs.length) {
    await savePassage(row, qs.map(function (q, i) { return Object.assign({}, q, { question_number: i + 1 }); }), status, reason);
  }
}

async function approvedCount(grade, type) {
  const { count, error } = await getSupabase().from('reading_passages')
    .select('id', { count: 'exact', head: true })
    .eq('grade_level', grade).eq('passage_type', type).eq('status', 'approved');
  if (error) throw new Error(error.message);
  return count || 0;
}

/**
 * --count=N  → generate N passages (approved or not).
 * --target=N → keep going until the grade has N approved passages of this type (cap: 4× the gap).
 */
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.grades.length) throw new Error('Pass --grades=1,2,… (1–12)');
  if (!isSupabaseEnabled()) throw new Error('Supabase not configured');
  const perCall = args.type === 'LONG' ? 1 : 5;
  const totals = { approved: 0, rejected: 0, errors: 0 };
  for (const grade of args.grades) {
    if (args.type === 'LONG' && !WORD_RANGES[grade][2]) continue;
    const titles = await existingTitles(grade);
    const stats = { approved: 0, rejected: 0, errors: 0 };
    const need = args.target ? Math.max(0, args.target - (await approvedCount(grade, args.type))) : null;
    const cap = need != null ? need * 4 : args.count;
    let made = 0;
    while (need != null ? (stats.approved < need && made < cap) : made < args.count) {
      try {
        if (args.type === 'LONG') await runDeep(grade, titles, args.dry, stats);
        else await runSprintBatch(grade, titles, args.dry, stats);
      } catch (e) {
        stats.errors += 1;
        log({ grade: grade, type: args.type, error: e.message || String(e) });
        console.error('G' + grade + ' error:', e.message || e);
        if (stats.errors > 5 && stats.approved === 0) break;
      }
      made += perCall;
      console.log('G' + grade + ' ' + args.type + ' — approved ' + stats.approved + (need != null ? '/' + need : '') +
        ', rejected ' + stats.rejected + ', errors ' + stats.errors);
    }
    totals.approved += stats.approved;
    totals.rejected += stats.rejected;
    totals.errors += stats.errors;
  }
  const cost = costReport();
  const per = totals.approved ? cost.total / totals.approved : 0;
  console.log('\nTOTAL approved ' + totals.approved + ', rejected ' + totals.rejected + ', errors ' + totals.errors);
  console.log(cost.text);
  console.log('COST ≈ $' + cost.total.toFixed(3) + (totals.approved ? ' · $' + per.toFixed(4) + ' per approved ' + args.type + ' passage' : ''));
  log({ type: args.type, summary: true, totals: totals, usage: usageByModel, costUsd: Math.round(cost.total * 1000) / 1000 });
}

if (require.main === module) {
  main().then(function () { process.exit(0); }).catch(function (e) {
    console.error(e.message || e);
    process.exit(1);
  });
}

module.exports = {
  fkGrade, words, containsWord, validQuestion, wordCountOk, fkOk,
  SYSTEM, SPRINT_TYPES, sprintPrompt, deepPrompt, targetIdFor, savePassage, existingTitles, approvedCount
};
