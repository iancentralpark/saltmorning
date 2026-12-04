#!/usr/bin/env node
/**
 * Backfill reading_questions.evidence with a verbatim quote that proves the correct answer.
 * Uses the Anthropic Message Batches API (Haiku). Quotes not found in the passage are stored as ''.
 *
 *   node scripts/reading-evidence-batch.js --dry-run     # count + cost estimate only
 *   node scripts/reading-evidence-batch.js               # submit, wait, save
 *   node scripts/reading-evidence-batch.js --resume      # re-attach to batches in the state file
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const { CLAUDE_FALLBACK_MODEL } = require('../src/claudeService');
const { getSupabase } = require('../src/supabaseClient');

const API = 'https://api.anthropic.com/v1/messages/batches';
const MODEL = CLAUDE_FALLBACK_MODEL || 'claude-haiku-4-5';
const PRICE = [0.5, 2.5];
const MAX_PER_BATCH = 4000;
const POLL_MS = 60 * 1000;
const STATE_FILE = path.join(__dirname, 'logs', 'reading-evidence-state.json');
const DRY = process.argv.includes('--dry-run');
const RESUME = process.argv.includes('--resume');

const db = getSupabase();

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function headers() {
  const key = String(process.env.ANTHROPIC_API_KEY || '').trim();
  if (!key) throw new Error('ANTHROPIC_API_KEY is not set');
  return { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
}

async function api(url, opts) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, Object.assign({ headers: headers() }, opts || {}));
    if (res.ok) return res;
    const body = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 5) { await sleep(5000 * (attempt + 1)); continue; }
    throw new Error('Anthropic ' + res.status + ': ' + body.slice(0, 300));
  }
}

async function withRetry(fn, label) {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); } catch (e) {
      if (attempt >= 4) throw e;
      console.warn(label + ' retry ' + (attempt + 1) + ': ' + (e.message || e));
      await sleep(2000 * (attempt + 1));
    }
  }
}

async function allRows(table, cols, filter) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select(cols).order('id').range(from, from + 999);
    if (filter) q = filter(q);
    const { data, error } = await withRetry(function () { return q; }, table);
    if (error) throw new Error(error.message);
    out.push.apply(out, data || []);
    if (!data || data.length < 1000) return out;
  }
}

function norm(s) {
  return String(s || '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
}

const TOOL = {
  name: 'save_evidence',
  description: 'Save the evidence quote for each question.',
  input_schema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            n: { type: 'integer', description: 'Question number' },
            quote: { type: 'string', description: 'Exact words copied from the passage, or "" for whole-passage questions' }
          },
          required: ['n', 'quote']
        }
      }
    },
    required: ['items']
  }
};

const SYSTEM = 'You help children check reading answers. For each question, copy the shortest exact span from the passage ' +
  '(one sentence or part of one, max 30 words) that a child should reread to find the correct answer. Copy it character for ' +
  'character — do not paraphrase, fix, or join sentences. For questions about the whole text (main idea, best title, author\u2019s ' +
  'purpose, text structure) return "".';

function promptFor(p, qs) {
  return 'PASSAGE:\n"""\n' + p.content_text + '\n"""\n\nQUESTIONS:\n' + qs.map(function (q, i) {
    const opts = Array.isArray(q.options) ? q.options : [];
    return (i + 1) + '. [' + q.question_type + '] ' + q.prompt + '\n   Correct answer: ' + (opts[q.correct_index] || '');
  }).join('\n') + '\n\nCall save_evidence with one item per question.';
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (e) { return null; }
}
function saveState(s) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 1));
}

async function main() {
  const passages = await allRows('reading_passages', 'id, content_text', function (q) { return q.eq('status', 'approved'); });
  const questions = await allRows('reading_questions', 'id, passage_id, question_number, question_type, prompt, options, correct_index, evidence',
    function (q) { return q.is('evidence', null); });
  const byPassage = new Map();
  questions.forEach(function (q) {
    if (!byPassage.has(q.passage_id)) byPassage.set(q.passage_id, []);
    byPassage.get(q.passage_id).push(q);
  });
  byPassage.forEach(function (list) { list.sort(function (a, b) { return a.question_number - b.question_number; }); });
  const work = passages.filter(function (p) { return byPassage.has(p.id); });
  const chars = work.reduce(function (s, p) { return s + p.content_text.length + 400 + byPassage.get(p.id).length * 160; }, 0);
  const estIn = chars / 4 + work.length * 260;
  const estOut = questions.length * 45 + work.length * 60;
  console.log('Passages to process: ' + work.length + ', questions: ' + questions.length +
    ', est. cost $' + ((estIn * PRICE[0] + estOut * PRICE[1]) / 1e6).toFixed(2) + ' (' + MODEL + ')');
  if (DRY || !work.length) return;

  let state = RESUME ? loadState() : null;
  if (!state || !state.batchIds || !state.batchIds.length) {
    const requests = work.map(function (p) {
      return {
        custom_id: 'ev_' + p.id,
        params: {
          model: MODEL, max_tokens: 1200, system: SYSTEM,
          messages: [{ role: 'user', content: promptFor(p, byPassage.get(p.id)) }],
          tools: [TOOL], tool_choice: { type: 'tool', name: TOOL.name }
        }
      };
    });
    state = { batchIds: [], usage: { input: 0, output: 0 } };
    for (let i = 0; i < requests.length; i += MAX_PER_BATCH) {
      const res = await api(API, { method: 'POST', body: JSON.stringify({ requests: requests.slice(i, i + MAX_PER_BATCH) }) });
      state.batchIds.push((await res.json()).id);
      saveState(state);
    }
  }
  console.log('Batches: ' + state.batchIds.join(', '));

  const textById = new Map(work.map(function (p) { return [p.id, p.content_text]; }));
  const updates = [];
  let found = 0;
  let whole = 0;
  let missed = 0;
  const started = Date.now();
  for (const id of state.batchIds) {
    let info;
    for (;;) {
      info = await (await api(API + '/' + id)).json();
      if (info.processing_status === 'ended') break;
      const c = info.request_counts || {};
      console.log(id + ' ' + info.processing_status + ' — done ' + ((c.succeeded || 0) + (c.errored || 0)) +
        ', processing ' + (c.processing || 0) + ' (' + Math.round((Date.now() - started) / 60000) + ' min)');
      await sleep(POLL_MS);
    }
    const text = await (await api(info.results_url)).text();
    text.split('\n').filter(Boolean).forEach(function (line) {
      const row = JSON.parse(line);
      const r = row.result || {};
      if (r.type !== 'succeeded') return;
      const msg = r.message || {};
      state.usage.input += Number(msg.usage && msg.usage.input_tokens) || 0;
      state.usage.output += Number(msg.usage && msg.usage.output_tokens) || 0;
      const tool = (msg.content || []).find(function (c) { return c.type === 'tool_use'; });
      if (!tool) return;
      const passageId = row.custom_id.slice(3);
      const qs = byPassage.get(passageId) || [];
      const passageNorm = norm(textById.get(passageId));
      let items = tool.input && tool.input.items;
      if (typeof items === 'string') { try { items = JSON.parse(items); } catch (e) { items = []; } }
      (Array.isArray(items) ? items : []).forEach(function (it) {
        const q = qs[Number(it.n) - 1];
        if (!q) return;
        const quote = String(it.quote || '').trim().replace(/^["“]|["”]$/g, '');
        let evidence = '';
        if (!quote) whole++;
        else if (passageNorm.includes(norm(quote))) { evidence = quote; found++; }
        else missed++;
        updates.push({ id: q.id, evidence: evidence });
      });
    });
  }
  saveState(state);
  console.log('Quotes found ' + found + ', whole-passage ' + whole + ', not verbatim (stored empty) ' + missed +
    '. Cost $' + ((state.usage.input * PRICE[0] + state.usage.output * PRICE[1]) / 1e6).toFixed(2));

  let done = 0;
  const CONC = 16;
  for (let i = 0; i < updates.length; i += CONC) {
    await Promise.all(updates.slice(i, i + CONC).map(function (u) {
      return withRetry(async function () {
        const { error } = await db.from('reading_questions').update({ evidence: u.evidence }).eq('id', u.id);
        if (error) throw new Error(error.message);
      }, 'update ' + u.id);
    }));
    done += Math.min(CONC, updates.length - i);
    if (done % 2000 < CONC) console.log('Saved ' + done + ' / ' + updates.length);
  }
  console.log('Done. Saved ' + updates.length + ' evidence rows.');
}

main().catch(function (e) { console.error(e); process.exit(1); });
