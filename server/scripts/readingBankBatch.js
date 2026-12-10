#!/usr/bin/env node
/**
 * Reading Booster bank filler on the Anthropic Message Batches API (half price, async).
 *
 *   node scripts/readingBankBatch.js --short=400 --long=60                 fill every grade to the target
 *   node scripts/readingBankBatch.js --grades=3,7,11 --short=+10 --long=+2   pilot: N more per grade
 *   node scripts/readingBankBatch.js --resume                               continue after a crash
 *   --tag=name keeps separate state per run (default "main").
 *
 * Per round: generate (Sonnet, forced tool output) → local checks → revise near-misses (Haiku)
 * → solver checks with / without the passage (Haiku) → save approved + rejected → next round
 * until every grade reaches its target or --rounds is used up.
 * State: scripts/logs/reading-batch-state.json · log: scripts/logs/reading-batch.jsonl
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const { CLAUDE_MODEL, CLAUDE_FALLBACK_MODEL } = require('../src/claudeService');
const { isSupabaseEnabled, getSupabase } = require('../src/supabaseClient');
const { WORD_RANGES, QUESTION_TYPES, GENRES } = require('../src/readingLearningService');
const G = require('./readingBankGenService');

const API = 'https://api.anthropic.com/v1/messages/batches';
const GEN_MODEL = process.env.READING_GEN_MODEL || CLAUDE_MODEL;
const CHECK_MODEL = CLAUDE_FALLBACK_MODEL || 'claude-haiku-4-5';
/** USD per 1M tokens [input, output] at batch (50%) rates. */
const BATCH_PRICES = { sonnet: [1.5, 7.5], haiku: [0.5, 2.5] };
const POLL_MS = 60 * 1000;
const TAG = (process.argv.find(function (a) { return a.startsWith('--tag='); }) || '--tag=main').slice(6).replace(/[^a-z0-9_-]/gi, '');
const STATE_FILE = path.join(__dirname, 'logs', 'reading-batch-state-' + TAG + '.json');
const LOG_FILE = path.join(__dirname, 'logs', 'reading-batch.jsonl');
const SHORT_PER_CALL = 5;
const MAX_REQUESTS_PER_ROUND = 4000;

const TOPIC_AREAS = [
  'ocean animals', 'insects', 'birds', 'desert life', 'rainforests', 'volcanoes', 'weather and storms', 'the night sky',
  'planets', 'rockets and space travel', 'inventions', 'robots', 'bridges and buildings', 'trains', 'bicycles',
  'farming', 'bread and baking', 'fruits and vegetables', 'cooking around the world', 'festivals', 'traditional games',
  'team sports', 'the Olympics', 'music instruments', 'painting and drawing', 'museums', 'libraries', 'maps and explorers',
  'ancient Egypt', 'ancient Rome', 'the Silk Road', 'castles', 'early writing systems', 'money and trade', 'post and mail',
  'jobs in a hospital', 'firefighters', 'pilots', 'scientists at work', 'famous inventors', 'young changemakers',
  'recycling', 'clean energy', 'rivers', 'mountains', 'islands', 'polar regions', 'caves', 'dinosaurs and fossils',
  'the human body', 'sleep', 'healthy habits', 'friendship', 'family traditions', 'moving to a new town', 'school clubs',
  'a class project', 'pets', 'zoos and animal care', 'gardening', 'trees', 'seasons', 'light and shadows', 'magnets',
  'sound', 'simple machines', 'the water cycle', 'clocks and time', 'numbers in daily life', 'building a model',
  'how to make something', 'community helpers', 'city life', 'village life', 'rules and fairness', 'kindness',
  'solving a mystery', 'a camping trip', 'a lost item', 'a talent show', 'saving money', 'starting a small business'
];

function parseArgs(argv) {
  const out = { grades: [], short: null, long: null, rounds: 4, resume: false };
  argv.forEach(function (a) {
    if (a.startsWith('--grades=')) out.grades = a.slice(9).split(',').map(Number).filter(function (n) { return n >= 1 && n <= 12; });
    else if (a.startsWith('--short=')) out.short = a.slice(8);
    else if (a.startsWith('--long=')) out.long = a.slice(7);
    else if (a.startsWith('--rounds=')) out.rounds = Math.max(1, Number(a.slice(9)) || 4);
    else if (a === '--resume') out.resume = true;
  });
  if (!out.grades.length) out.grades = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  return out;
}

function log(obj) {
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  fs.appendFileSync(LOG_FILE, JSON.stringify(Object.assign({ ts: new Date().toISOString() }, obj)) + '\n');
}

function saveState(state) {
  if (state.noSave) return;
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

/** Tool inputs occasionally arrive with nested arrays/objects serialized as JSON strings. */
function parseMaybe(v) {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch (e) { return null; }
}
function asArray(v) {
  const x = parseMaybe(v);
  return Array.isArray(x) ? x : [];
}
function asObject(v) {
  const x = parseMaybe(v);
  return x && typeof x === 'object' && !Array.isArray(x) ? x : {};
}
function asQuestion(v) {
  const q = asObject(v);
  q.options = asArray(q.options);
  q.correct_index = Number(q.correct_index);
  return q;
}

/* ---------------------------- Readability ---------------------------- */

/** FK on 40–140 word texts swings by ±2 grades, so SHORT gets a wider band than LONG. */
function fkBand(grade, type) {
  if (grade <= 2) return [-Infinity, type === 'SHORT' ? 4.5 : 3.5];
  const lo = grade - (type === 'SHORT' ? 3.5 : 2.5);
  const hi = grade >= 11 ? Infinity : grade + (type === 'SHORT' ? 2.5 : 1.5);
  return [lo, hi];
}

function fkInBand(fk, grade, type) {
  const b = fkBand(grade, type);
  return fk >= b[0] && fk <= b[1];
}

/* ---------------------------- Anthropic batch API ---------------------------- */

function apiHeaders() {
  const key = String(process.env.ANTHROPIC_API_KEY || '').trim();
  if (!key) throw new Error('ANTHROPIC_API_KEY is not set');
  return { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
}

async function apiFetch(url, opts) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, Object.assign({ headers: apiHeaders() }, opts || {}));
    if (res.ok) return res;
    const body = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      await new Promise(function (r) { setTimeout(r, 5000 * (attempt + 1)); });
      continue;
    }
    throw new Error('Anthropic ' + res.status + ': ' + body.slice(0, 300));
  }
}

function toolRequest(customId, model, prompt, tool, maxTokens, system) {
  return {
    custom_id: customId,
    params: {
      model: model,
      max_tokens: maxTokens,
      system: system,
      messages: [{ role: 'user', content: prompt }],
      tools: [tool],
      tool_choice: { type: 'tool', name: tool.name }
    }
  };
}

/** Submit requests (chunked), wait until every batch ends, return Map custom_id → { input, usage, model } | { error }. */
async function runBatch(label, requests, state) {
  const out = new Map();
  if (!requests.length) return out;
  const ids = state.pending && state.pending.label === label ? state.pending.batchIds : [];
  if (!ids.length) {
    for (let i = 0; i < requests.length; i += MAX_REQUESTS_PER_ROUND) {
      const res = await apiFetch(API, { method: 'POST', body: JSON.stringify({ requests: requests.slice(i, i + MAX_REQUESTS_PER_ROUND) }) });
      ids.push((await res.json()).id);
    }
    state.pending = { label: label, batchIds: ids };
    saveState(state);
  }
  console.log('[' + label + '] ' + requests.length + ' requests in ' + ids.length + ' batch(es): ' + ids.join(', '));
  const started = Date.now();
  for (const id of ids) {
    let info;
    for (;;) {
      info = await (await apiFetch(API + '/' + id)).json();
      if (info.processing_status === 'ended') break;
      const c = info.request_counts || {};
      console.log('[' + label + '] ' + id + ' ' + info.processing_status + ' — done ' + ((c.succeeded || 0) + (c.errored || 0)) +
        ', processing ' + (c.processing || 0) + ' (' + Math.round((Date.now() - started) / 60000) + ' min)');
      await new Promise(function (r) { setTimeout(r, POLL_MS); });
    }
    const text = await (await apiFetch(info.results_url)).text();
    text.split('\n').filter(Boolean).forEach(function (line) {
      const row = JSON.parse(line);
      const r = row.result || {};
      if (r.type !== 'succeeded') {
        out.set(row.custom_id, { error: r.type + (r.error ? ': ' + JSON.stringify(r.error).slice(0, 200) : '') });
        return;
      }
      const msg = r.message || {};
      trackUsage(state, msg.model, msg.usage);
      const tool = (msg.content || []).find(function (c) { return c.type === 'tool_use'; });
      out.set(row.custom_id, tool ? { input: tool.input } : { error: 'no tool output (stop ' + msg.stop_reason + ')' });
    });
  }
  state.pending = null;
  saveState(state);
  return out;
}

function trackUsage(state, model, usage) {
  const key = /haiku/i.test(String(model)) ? 'haiku' : 'sonnet';
  const u = state.usage[key] = state.usage[key] || { input: 0, output: 0, calls: 0 };
  u.calls += 1;
  u.input += Number(usage && usage.input_tokens) || 0;
  u.output += Number(usage && usage.output_tokens) || 0;
}

function costUsd(usage) {
  return Object.keys(usage).reduce(function (s, k) {
    const p = BATCH_PRICES[k];
    return s + (usage[k].input * p[0] + usage[k].output * p[1]) / 1e6;
  }, 0);
}

/* ---------------------------- Tools (forced JSON) ---------------------------- */

const QUESTION_SCHEMA = {
  type: 'object',
  properties: {
    question_type: { type: 'string' },
    prompt: { type: 'string' },
    options: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 4 },
    correct_index: { type: 'integer', minimum: 0, maximum: 3 },
    explanation_en: { type: 'string' },
    explanation_ko: { type: 'string' },
    target_word: { type: 'string' }
  },
  required: ['question_type', 'prompt', 'options', 'correct_index', 'explanation_en', 'explanation_ko']
};

const SPRINT_TOOL = {
  name: 'submit_passages',
  description: 'Submit the 5 short passages with one question each.',
  input_schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array', minItems: 5, maxItems: 5,
        items: {
          type: 'object',
          properties: {
            title: { type: 'string' }, genre: { type: 'string' }, passage_text: { type: 'string' },
            target_words_used: { type: 'array', items: { type: 'string' } }, question: QUESTION_SCHEMA
          },
          required: ['title', 'genre', 'passage_text', 'question']
        }
      }
    },
    required: ['items']
  }
};

const DEEP_TOOL = {
  name: 'submit_passage',
  description: 'Submit the long passage and its 5 questions.',
  input_schema: {
    type: 'object',
    properties: {
      passage: {
        type: 'object',
        properties: {
          title: { type: 'string' }, genre: { type: 'string' }, content_text: { type: 'string' },
          target_words_used: { type: 'array', items: { type: 'string' } }
        },
        required: ['title', 'content_text']
      },
      questions: { type: 'array', minItems: 5, maxItems: 5, items: QUESTION_SCHEMA }
    },
    required: ['passage', 'questions']
  }
};

const REVISE_TOOL = {
  name: 'submit_revision',
  description: 'Submit the revised passage and question.',
  input_schema: {
    type: 'object',
    properties: { passage_text: { type: 'string' }, questions: { type: 'array', items: QUESTION_SCHEMA } },
    required: ['passage_text', 'questions']
  }
};

const ANSWER_TOOL = {
  name: 'submit_answers',
  description: 'Submit one chosen option index per question, in order.',
  input_schema: {
    type: 'object',
    properties: { answers: { type: 'array', items: { type: 'integer' } } },
    required: ['answers']
  }
};

/* ---------------------------- Candidates ---------------------------- */

const wordCache = {};
async function targetWords(grade, n) {
  if (!wordCache[grade]) {
    const { data, error } = await getSupabase().from('vocab_words').select('word_id, word')
      .eq('grade_level', grade).eq('active', true).limit(3000);
    if (error) throw new Error(error.message);
    wordCache[grade] = (data || []).filter(function (w) { return /^[a-z][a-z-]+$/i.test(w.word || ''); });
  }
  return shuffle(wordCache[grade].slice()).slice(0, n);
}

/** Local checks. Returns null (ok), or { fix: 'reason' } when a rewrite could rescue it, or { reject: 'reason' }. */
function localCheck(c, titles) {
  const r = WORD_RANGES[c.grade];
  const short = c.type === 'SHORT';
  for (const q of c.questions) {
    const bad = G.validQuestion(q, short ? G.SPRINT_TYPES : QUESTION_TYPES);
    if (bad === 'answer is the longest option') return { fix: bad };
    if (bad) return { reject: bad };
  }
  if (short && GENRES.indexOf(c.genre) < 0) return { reject: 'bad genre ' + c.genre };
  if (!short) {
    const fifth = c.genre === 'Fiction' ? 'CHARACTER' : 'TEXT_STRUCTURE';
    const need = ['MAIN_IDEA', 'DETAIL', 'INFERENCE', 'VOCAB_IN_CONTEXT', fifth].sort().join(',');
    if (c.questions.length !== 5) return { reject: 'need 5 questions' };
    const types = c.questions.map(function (q) { return q.question_type; }).sort().join(',');
    if (types !== need) return { reject: 'wrong type mix ' + types };
  }
  if (!c.title || titles.has(c.title.toLowerCase())) return { reject: 'duplicate title' };
  const wc = G.words(c.text).length;
  const fk = G.fkGrade(c.text);
  c.wordCount = wc;
  c.fk = fk;
  if (!G.wordCountOk(wc, short ? r[0] : r[2], short ? r[1] : r[3])) return { fix: 'word count ' + wc };
  if (!fkInBand(fk, c.grade, c.type)) return { fix: 'readability FK ' + fk };
  return null;
}

function revisePrompt(c, reason) {
  const r = WORD_RANGES[c.grade];
  const short = c.type === 'SHORT';
  const lo = short ? r[0] : r[2];
  const hi = short ? r[1] : r[3];
  const band = fkBand(c.grade, c.type);
  return [
    '<passage>' + c.text + '</passage>',
    '<questions>' + JSON.stringify(c.questions) + '</questions>',
    '<problem>' + reason + '</problem>',
    '<task>Revise this US Grade ' + c.grade + ' reading item so it meets every requirement:',
    '- Passage length ' + lo + '–' + hi + ' words.',
    '- Flesch-Kincaid grade level between ' + (band[0] === -Infinity ? 'any' : band[0].toFixed(1)) + ' and ' + (band[1] === Infinity ? 'any' : band[1].toFixed(1)) +
      ' (shorter sentences and simpler words lower it; longer sentences and richer vocabulary raise it).',
    '- Keep the same topic, title, genre and facts. Keep every question answerable from the passage, each with exactly one correct option.',
    '- Options must be similar in length; the correct option must not stand out as the longest.',
    '- Keep question_type, explanation_en and explanation_ko (update them if the passage wording changed).',
    'Return the full revised passage and all questions in the same order.</task>'
  ].join('\n');
}

function solverPrompt(c, withPassage) {
  const body = c.questions.map(function (q, i) {
    return '<item n="' + (i + 1) + '">' + (withPassage ? '<passage>' + c.text + '</passage>' : '') +
      '<question>' + q.prompt + '</question>' +
      q.options.map(function (o, k) { return '<option index="' + k + '">' + o + '</option>'; }).join('') + '</item>';
  }).join('\n');
  const rule = withPassage
    ? 'Answer each question using its passage. Choose the single best option index (0-3).'
    : 'You are NOT shown the passages. Answer only if the question is answerable from general knowledge alone; otherwise answer -1.';
  return '<task>' + rule + '</task>\n' + body;
}

/* ---------------------------- Round ---------------------------- */

async function deficits(args, state) {
  const out = [];
  for (const grade of args.grades) {
    for (const type of ['SHORT', 'LONG']) {
      const spec = type === 'SHORT' ? args.short : args.long;
      if (spec == null) continue;
      if (type === 'LONG' && !WORD_RANGES[grade][2]) continue;
      const have = await G.approvedCount(grade, type);
      const key = grade + type;
      if (state.goal[key] == null) {
        state.goal[key] = String(spec).startsWith('+') ? have + Number(spec.slice(1)) : Number(spec);
      }
      const need = Math.max(0, state.goal[key] - have);
      if (need) out.push({ grade: grade, type: type, need: need });
    }
  }
  return out;
}

/** Expected approvals per request, learned from earlier rounds (pessimistic start). */
function yieldPerCall(state, type) {
  const y = state.yield[type];
  const fallback = type === 'SHORT' ? 2.5 : 0.6;
  if (!y || y.calls < 5) return fallback;
  return Math.max(type === 'SHORT' ? 0.5 : 0.2, y.approved / y.calls);
}

async function round(args, state, n) {
  const gaps = await deficits(args, state);
  saveState(state);
  if (!gaps.length) return false;
  console.log('\n=== Round ' + n + ': ' + gaps.map(function (g) { return 'G' + g.grade + ' ' + g.type + ' +' + g.need; }).join(', '));

  const titlesByGrade = {};
  const genReq = [];
  const meta = {};
  for (const g of gaps) {
    if (!titlesByGrade[g.grade]) titlesByGrade[g.grade] = await G.existingTitles(g.grade);
    const avoid = Array.from(titlesByGrade[g.grade]);
    const calls = Math.max(1, Math.ceil((g.need * 1.15) / yieldPerCall(state, g.type)));
    for (let i = 0; i < calls; i++) {
      const id = TAG.slice(0, 20) + '_r' + n + '_g' + g.grade + '_' + g.type[0] + '_' + i;
      if (g.type === 'SHORT') {
        const targets = await targetWords(g.grade, 5);
        const areas = shuffle(TOPIC_AREAS.slice()).slice(0, 5);
        const genres = shuffle(GENRES.slice()).slice(0, 5);
        const prompt = G.sprintPrompt(g.grade, targets, shuffle(avoid.slice()).slice(0, 80)) +
          '\n<assignment>Passage genres in order: ' + genres.join(', ') + '. Topic areas in order (pick a specific, less common angle within each): ' + areas.join('; ') + '.</assignment>';
        genReq.push(toolRequest(id, GEN_MODEL, prompt, SPRINT_TOOL, 6000, G.SYSTEM));
        meta[id] = { grade: g.grade, type: 'SHORT', targets: targets };
      } else {
        const targets = await targetWords(g.grade, 4);
        const genre = GENRES[i % GENRES.length];
        const area = TOPIC_AREAS[Math.floor(Math.random() * TOPIC_AREAS.length)];
        const prompt = G.deepPrompt(g.grade, genre, targets, shuffle(avoid.slice()).slice(0, 80)) +
          '\n<assignment>Topic area: ' + area + ' (pick a specific, less common angle).</assignment>';
        genReq.push(toolRequest(id, GEN_MODEL, prompt, DEEP_TOOL, 6000, G.SYSTEM));
        meta[id] = { grade: g.grade, type: 'LONG', genre: genre, targets: targets };
      }
    }
  }

  const gen = await runBatch('r' + n + '-generate', genReq, state);
  let cands = [];
  const genErrors = [];
  gen.forEach(function (res, id) {
    const m = meta[id];
    if (!m) return;
    state.yield[m.type] = state.yield[m.type] || { calls: 0, approved: 0 };
    state.yield[m.type].calls += 1;
    if (res.error) { genErrors.push(res.error); return; }
    if (m.type === 'SHORT') {
      asArray(res.input.items).forEach(function (raw, k) {
        const it = asObject(raw);
        const q = asQuestion(it.question);
        if (!q.prompt) return;
        cands.push({ id: id + '_' + k, grade: m.grade, type: 'SHORT', genre: String(it.genre || ''), title: String(it.title || '').trim(),
          text: String(it.passage_text || '').trim(), questions: [q], targets: m.targets });
      });
    } else {
      const p = asObject(res.input.passage);
      cands.push({ id: id, grade: m.grade, type: 'LONG', genre: m.genre, title: String(p.title || '').trim(),
        text: String(p.content_text || '').trim(), questions: asArray(res.input.questions).map(asQuestion), targets: m.targets });
    }
  });
  if (genErrors.length) console.log('generation errors: ' + genErrors.length + ' (e.g. ' + genErrors[0] + ')');

  const seenTitle = {};
  const toSolve = [];
  const toFix = [];
  for (const c of cands) {
    const titles = titlesByGrade[c.grade];
    const dupKey = c.grade + ':' + c.title.toLowerCase();
    const res = seenTitle[dupKey] ? { reject: 'duplicate title' } : localCheck(c, titles);
    seenTitle[dupKey] = true;
    if (!res) toSolve.push(c);
    else if (res.fix) { c.fixReason = res.fix; toFix.push(c); }
    else c.reason = res.reject;
  }

  const fixReq = toFix.map(function (c) { return toolRequest('fix_' + c.id, CHECK_MODEL, revisePrompt(c, c.fixReason), REVISE_TOOL, 4000, G.SYSTEM); });
  const fixed = await runBatch('r' + n + '-revise', fixReq, state);
  for (const c of toFix) {
    const res = fixed.get('fix_' + c.id);
    const revisedQs = res && !res.error && res.input ? asArray(res.input.questions).map(asQuestion) : [];
    if (revisedQs.length !== c.questions.length) {
      c.reason = c.fixReason;
      continue;
    }
    c.text = String(res.input.passage_text || '').trim();
    c.questions = revisedQs;
    c.revised = true;
    const again = localCheck(c, titlesByGrade[c.grade]);
    if (again) c.reason = (again.fix || again.reject) + ' (after revise)';
    else toSolve.push(c);
  }

  const solveReq = [];
  toSolve.forEach(function (c) {
    solveReq.push(toolRequest('sw_' + c.id, CHECK_MODEL, solverPrompt(c, true), ANSWER_TOOL, 400, 'You are a careful test taker.'));
    solveReq.push(toolRequest('sb_' + c.id, CHECK_MODEL, solverPrompt(c, false), ANSWER_TOOL, 400, 'You are a careful test taker.'));
  });
  const solved = await runBatch('r' + n + '-solve', solveReq, state);
  for (const c of toSolve) {
    const withP = solved.get('sw_' + c.id);
    const blind = solved.get('sb_' + c.id);
    if (!withP || withP.error || !blind || blind.error) { c.reason = 'solver error'; continue; }
    const a = asArray(withP.input.answers).map(Number);
    const b = asArray(blind.input.answers).map(Number);
    const wrong = c.questions.filter(function (q, i) { return a[i] !== q.correct_index; }).length;
    const free = c.questions.filter(function (q, i) { return b[i] === q.correct_index; }).length;
    if (wrong) c.reason = 'blind solve missed ' + wrong;
    else if (c.type === 'SHORT' ? free > 0 : free > 1) c.reason = (c.type === 'SHORT' ? '' : free + ' ') + 'answerable without passage';
  }

  const counts = { approved: 0, rejected: 0 };
  const reasons = {};
  for (const c of cands) {
    const status = c.reason ? 'rejected' : 'approved';
    counts[status] += 1;
    if (c.reason) {
      const k = c.reason.replace(/[-0-9.]+/g, '#');
      reasons[k] = (reasons[k] || 0) + 1;
    } else {
      titlesByGrade[c.grade].add(c.title.toLowerCase());
      state.yield[c.type].approved += 1;
    }
    c.questions.forEach(function (q) {
      q.target_word_id = q.question_type === 'VOCAB_IN_CONTEXT' ? G.targetIdFor(c.targets, q.target_word) : null;
    });
    const used = c.targets.filter(function (t) { return G.containsWord(c.text, t.word); });
    const row = { grade: c.grade, type: c.type, genre: c.genre, title: c.title, text: c.text,
      wordCount: c.wordCount || G.words(c.text).length, fk: c.fk != null ? c.fk : G.fkGrade(c.text),
      targetWordIds: used.map(function (t) { return t.word_id; }) };
    try {
      await withRetry(function () {
        return G.savePassage(row, c.questions.map(function (q, i) { return Object.assign({}, q, { question_number: i + 1 }); }),
          status, c.reason || null, GEN_MODEL + (c.revised ? '+' + CHECK_MODEL : '') + ' (batch)');
      }, c.title);
    } catch (e) {
      console.warn('save failed', c.title, e.message || e);
    }
    log({ round: n, grade: c.grade, type: c.type, title: c.title, status: status, reason: c.reason || null, revised: !!c.revised, wc: row.wordCount, fk: row.fk });
  }
  state.totals.approved += counts.approved;
  state.totals.rejected += counts.rejected;
  saveState(state);
  console.log('Round ' + n + ': approved ' + counts.approved + ', rejected ' + counts.rejected + ' · reasons ' + JSON.stringify(reasons));
  console.log('Spent so far ≈ $' + costUsd(state.usage).toFixed(2) + ' (' + state.totals.approved + ' approved → $' +
    (state.totals.approved ? (costUsd(state.usage) / state.totals.approved).toFixed(4) : '—') + ' each)');
  return true;
}

/* ---------------------------- Recovery (no new API spend) ---------------------------- */

async function withRetry(fn, label) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= 5) throw e;
      console.warn('retry ' + (i + 1) + ' ' + label + ': ' + (e.message || e));
      await new Promise(function (r) { setTimeout(r, 2000 * (i + 1)); });
    }
  }
}

async function allRows(table, cols, filter) {
  const db = getSupabase();
  let out = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select(cols).range(from, from + 999);
    if (filter) q = filter(q);
    const { data, error } = await withRetry(function () { return q; }, table);
    if (error) throw new Error(error.message);
    out = out.concat(data || []);
    if (!data || data.length < 1000) return out;
  }
}

/** Passages whose question insert failed: no questions → would break sets. */
async function deleteOrphanPassages() {
  const db = getSupabase();
  const ids = (await allRows('reading_passages', 'id')).map(function (r) { return r.id; });
  const have = new Set();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await withRetry(function () {
      return db.from('reading_questions').select('passage_id').in('passage_id', ids.slice(i, i + 200));
    }, 'questions');
    if (error) throw new Error(error.message);
    (data || []).forEach(function (r) { have.add(r.passage_id); });
  }
  const orphans = ids.filter(function (id) { return !have.has(id); });
  for (let i = 0; i < orphans.length; i += 100) {
    const { error } = await db.from('reading_passages').delete().in('id', orphans.slice(i, i + 100));
    if (error) throw new Error(error.message);
  }
  console.log('Deleted ' + orphans.length + ' passages without questions');
}

/** Re-download a finished run's batch results (free for 29 days) and save approved passages that never reached the DB. */
async function recoverRun(consoleLog, n) {
  const text = fs.readFileSync(consoleLog, 'utf8');
  const ids = {};
  ['generate', 'revise', 'solve'].forEach(function (k) {
    const m = text.match(new RegExp('\\[r' + n + '-' + k + '\\] \\d+ requests in \\d+ batch\\(es\\): ([^\\n]+)'));
    ids[k] = m ? m[1].split(',').map(function (s) { return s.trim(); }).filter(Boolean) : [];
  });
  if (!ids.generate.length) throw new Error('No r' + n + '-generate batch ids in ' + consoleLog);
  const fake = { noSave: true, usage: {}, pending: null };
  async function fetchAll(label, batchIds) {
    if (!batchIds.length) return new Map();
    fake.pending = { label: label, batchIds: batchIds };
    return runBatch(label, [null], fake);
  }
  const gen = await fetchAll('r' + n + '-generate', ids.generate);
  const fixed = await fetchAll('r' + n + '-revise', ids.revise);
  const solved = await fetchAll('r' + n + '-solve', ids.solve);

  await deleteOrphanPassages();
  const titles = {};
  (await allRows('reading_passages', 'grade_level, title')).forEach(function (r) {
    (titles[r.grade_level] = titles[r.grade_level] || new Set()).add(String(r.title || '').trim().toLowerCase());
  });

  const cands = [];
  gen.forEach(function (res, id) {
    const m = String(id).match(/_r\d+_g(\d+)_([SL])_(\d+)$/);
    if (!m || res.error || !res.input) return;
    const grade = Number(m[1]);
    if (m[2] === 'S') {
      asArray(res.input.items).forEach(function (raw, k) {
        const it = asObject(raw);
        const q = asQuestion(it.question);
        if (!q.prompt) return;
        cands.push({ id: id + '_' + k, grade: grade, type: 'SHORT', genre: String(it.genre || ''), title: String(it.title || '').trim(),
          text: String(it.passage_text || '').trim(), questions: [q], used: asArray(it.target_words_used) });
      });
    } else {
      const p = asObject(res.input.passage);
      cands.push({ id: id, grade: grade, type: 'LONG', genre: GENRES[Number(m[3]) % GENRES.length], title: String(p.title || '').trim(),
        text: String(p.content_text || '').trim(), questions: asArray(res.input.questions).map(asQuestion), used: asArray(p.target_words_used) });
    }
  });

  const counts = { approved: 0, alreadySaved: 0, saved: 0, failed: 0 };
  const empty = new Set();
  for (const c of cands) {
    const fix = fixed.get('fix_' + c.id);
    if (fix) {
      const qs = !fix.error && fix.input ? asArray(fix.input.questions).map(asQuestion) : [];
      if (qs.length !== c.questions.length) continue;
      c.text = String(fix.input.passage_text || '').trim();
      c.questions = qs;
      c.revised = true;
    }
    if (localCheck(c, empty)) continue;
    const withP = solved.get('sw_' + c.id);
    const blind = solved.get('sb_' + c.id);
    if (!withP || withP.error || !blind || blind.error) continue;
    const a = asArray(withP.input.answers).map(Number);
    const b = asArray(blind.input.answers).map(Number);
    if (c.questions.some(function (q, i) { return a[i] !== q.correct_index; })) continue;
    const free = c.questions.filter(function (q, i) { return b[i] === q.correct_index; }).length;
    if (c.type === 'SHORT' ? free > 0 : free > 1) continue;
    counts.approved += 1;

    const key = c.title.toLowerCase();
    const seen = titles[c.grade] = titles[c.grade] || new Set();
    if (seen.has(key)) { counts.alreadySaved += 1; continue; }
    seen.add(key);

    const words = await targetWords(c.grade, 0).then(function () { return wordCache[c.grade]; });
    const usedWords = c.used.map(function (w) { return String(w || '').toLowerCase(); });
    const targets = words.filter(function (w) { return usedWords.indexOf(w.word.toLowerCase()) >= 0 && G.containsWord(c.text, w.word); });
    c.questions.forEach(function (q) {
      q.target_word_id = q.question_type === 'VOCAB_IN_CONTEXT'
        ? G.targetIdFor(words.filter(function (w) { return w.word.toLowerCase() === String(q.target_word || '').toLowerCase(); }), q.target_word)
        : null;
    });
    const row = { grade: c.grade, type: c.type, genre: c.genre, title: c.title, text: c.text,
      wordCount: c.wordCount || G.words(c.text).length, fk: c.fk != null ? c.fk : G.fkGrade(c.text),
      targetWordIds: targets.map(function (t) { return t.word_id; }) };
    try {
      await withRetry(function () {
        return G.savePassage(row, c.questions.map(function (q, i) { return Object.assign({}, q, { question_number: i + 1 }); }),
          'approved', null, GEN_MODEL + (c.revised ? '+' + CHECK_MODEL : '') + ' (batch)');
      }, c.title);
      counts.saved += 1;
      if (counts.saved % 200 === 0) console.log('saved ' + counts.saved);
    } catch (e) {
      counts.failed += 1;
      console.warn('save failed', c.title, e.message || e);
    }
  }
  console.log('RECOVER DONE ' + JSON.stringify(counts));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!isSupabaseEnabled()) throw new Error('Supabase not configured');
  const rec = process.argv.find(function (a) { return a.startsWith('--recover='); });
  if (rec) return recoverRun(path.resolve(rec.slice(10)), 1);
  let state;
  if (args.resume && fs.existsSync(STATE_FILE)) {
    state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    Object.assign(args, state.args);
    console.log('Resuming from round ' + state.round);
  } else {
    if (args.short == null && args.long == null) throw new Error('Pass --short=N and/or --long=N (N = target per grade, +N = N more)');
    state = { args: args, round: 1, goal: {}, yield: {}, usage: {}, totals: { approved: 0, rejected: 0 }, pending: null };
  }
  for (; state.round <= args.rounds; state.round++) {
    saveState(state);
    const more = await round(args, state, state.round);
    if (!more) break;
  }
  const left = await deficits(args, state);
  const cost = costUsd(state.usage);
  console.log('\nDONE · approved ' + state.totals.approved + ', rejected ' + state.totals.rejected + ' · cost ≈ $' + cost.toFixed(2) +
    (state.totals.approved ? ' · $' + (cost / state.totals.approved).toFixed(4) + ' per approved passage' : ''));
  if (left.length) console.log('Still short: ' + left.map(function (g) { return 'G' + g.grade + ' ' + g.type + ' ' + g.need; }).join(', '));
  console.log('usage ' + JSON.stringify(state.usage));
  log({ summary: true, totals: state.totals, usage: state.usage, costUsd: Math.round(cost * 1000) / 1000, left: left });
}

if (require.main === module) {
  main().then(function () { process.exit(0); }).catch(function (e) {
    console.error(e.message || e);
    process.exit(1);
  });
}
