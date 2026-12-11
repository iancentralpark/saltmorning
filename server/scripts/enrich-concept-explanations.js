#!/usr/bin/env node
/**
 * Writes kid-readable teaching copy for every curriculum node into
 * data/curriculum_explanations.json (sidecar, survives matrix rebuilds).
 *
 *   node scripts/enrich-concept-explanations.js
 *   node scripts/enrich-concept-explanations.js --grades=7,8 --force
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const { isGeminiConfigured, askGemini } = require('../src/geminiService');
const { listNodes, EXPLAIN_PATH } = require('../src/curriculumMatrix');

const BATCH_SIZE = 8;
const MAX_RETRIES = 2;

function parseArgs(argv) {
  const out = { grades: null, force: false, limit: null };
  argv.forEach(function (a) {
    if (a.startsWith('--grades=')) {
      out.grades = a.slice(9).split(',').map(Number).filter(function (n) {
        return n >= 1 && n <= 12;
      });
    } else if (a === '--force') {
      out.force = true;
    } else if (a.startsWith('--limit=')) {
      out.limit = Number(a.slice(8)) || null;
    }
  });
  return out;
}

function readSidecar() {
  try {
    const parsed = JSON.parse(fs.readFileSync(EXPLAIN_PATH, 'utf8'));
    return (parsed && parsed.nodes) ? parsed : { version: 1, nodes: parsed || {} };
  } catch (_) {
    return { version: 1, nodes: {} };
  }
}

function writeSidecar(doc) {
  fs.mkdirSync(path.dirname(EXPLAIN_PATH), { recursive: true });
  fs.writeFileSync(EXPLAIN_PATH, JSON.stringify(doc, null, 2) + '\n', 'utf8');
}

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (_) { /* continue */ }
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try { return JSON.parse(fence[1].trim()); } catch (_) { /* continue */ }
  }
  const s = raw.indexOf('{');
  const e = raw.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try { return JSON.parse(raw.slice(s, e + 1)); } catch (_) { /* continue */ }
  }
  return null;
}

function readingLevel(grade) {
  if (grade <= 3) return 'a 7-year-old';
  if (grade <= 6) return 'a 10-year-old';
  if (grade <= 9) return 'a 13-year-old';
  return 'a 16-year-old';
}

function buildPrompt(nodes) {
  const items = nodes.map(function (n) {
    const c = n.concept_card || {};
    return {
      node_id: n.node_id,
      grade: n.grade_level,
      topic: n.topic_name,
      sub_topic: n.sub_topic,
      current_formula: c.formula || c.rule_formula || '',
      wrong_example: c.bad_example || '',
      right_example: c.good_example || ''
    };
  });

  return (
    'You write the teaching card that a student reads BEFORE a grammar quiz.\n' +
    'The current cards fail because they show only a cryptic formula with no explanation.\n' +
    'Rewrite them so a student instantly understands the rule.\n\n' +
    'For EACH node return these fields:\n' +
    '- "kid_title": friendly rule name, 2-5 words, Title Case, no ALL CAPS, no emoji.\n' +
    '  Good: "Keep Tenses Matched", "Prep + Noun Rule". Bad: "UNWARRANTED TENSE SHIFT".\n' +
    '- "formula": the pattern in <=42 characters. Use real words and + arrows,\n' +
    '  e.g. "in spite of + noun (not a sentence)" or "both X and Y -> same form".\n' +
    '  It must describe the SAME rule as sub_topic. Never invent a different rule.\n' +
    '- "explain": 1-2 sentences, <=30 words TOTAL, that teach the rule to ' +
    readingLevel(nodes[0].grade_level) + '.\n' +
    '  Say what to DO and when. Plain words. No grammar jargon unless the topic IS that term,\n' +
    '  and if you use a term, define it in the same sentence.\n' +
    '- "why_bad": <=16 words explaining exactly why wrong_example is wrong.\n' +
    '  Quote the offending words. Example: "\'he was tired\' is a sentence, but we need a noun."\n\n' +
    'RULES:\n' +
    '- 100% English. No markdown, no emoji, no quotes around the whole value.\n' +
    '- Match the reading level given per node.\n' +
    '- explain must NOT simply repeat formula.\n' +
    '- Never contradict right_example.\n\n' +
    'NODES (each has its own reading level):\n' +
    items.map(function (it) {
      return JSON.stringify(Object.assign({}, it, {
        reading_level: readingLevel(it.grade)
      }));
    }).join('\n') +
    '\n\nReturn ONLY raw JSON:\n' +
    '{ "nodes": { "<node_id>": { "kid_title": "...", "formula": "...", "explain": "...", "why_bad": "..." } } }\n'
  );
}

function clean(s) {
  let out = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  // Only unwrap when the whole value is quoted; inner quotes are meaningful
  // because why_bad cites the offending words.
  const m = out.match(/^(["'`])([\s\S]*)\1$/);
  if (m && m[2].indexOf(m[1]) < 0) out = m[2].trim();
  return out;
}

function wordCount(s) {
  return clean(s).split(/\s+/).filter(Boolean).length;
}

function validate(entry, node) {
  const kidTitle = clean(entry.kid_title);
  const formula = clean(entry.formula);
  const explain = clean(entry.explain);
  const whyBad = clean(entry.why_bad);

  if (!kidTitle || !formula || !explain) return null;
  if (kidTitle === kidTitle.toUpperCase() && kidTitle.length > 4) return null;
  if (wordCount(kidTitle) > 6) return null;
  if (formula.length > 60) return null;
  if (wordCount(explain) > 38 || wordCount(explain) < 4) return null;
  if (whyBad && wordCount(whyBad) > 24) return null;
  // Reject copy that just restates the formula.
  if (explain.toLowerCase() === formula.toLowerCase()) return null;

  return {
    kid_title: kidTitle,
    formula: formula,
    explain: explain,
    why_bad: whyBad,
    grade_level: node.grade_level,
    topic_name: node.topic_name,
    source: 'gemini',
    updated_at: new Date().toISOString()
  };
}

async function enrichBatch(nodes) {
  const prompt = buildPrompt(nodes);
  let lastErr = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await askGemini(prompt, [], { temperature: 0.4 });
      const text = (res && (res.text || res.answer || res.reply)) || '';
      if (res && res.ok === false) throw new Error(res.error || 'Gemini refused');
      const parsed = extractJson(text);
      const map = (parsed && parsed.nodes) || parsed;
      if (!map || typeof map !== 'object') throw new Error('No JSON object in reply');

      const out = {};
      nodes.forEach(function (n) {
        const raw = map[n.node_id];
        if (!raw || typeof raw !== 'object') return;
        const ok = validate(raw, n);
        if (ok) out[n.node_id] = ok;
      });
      if (!Object.keys(out).length) throw new Error('No valid entries returned');
      return out;
    } catch (e) {
      lastErr = e;
      await new Promise(function (r) { setTimeout(r, 1200 * (attempt + 1)); });
    }
  }
  throw lastErr || new Error('enrich failed');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!isGeminiConfigured()) {
    console.error('GEMINI_API_KEY is not set — cannot generate explanations.');
    process.exit(1);
  }

  const doc = readSidecar();
  let nodes = listNodes();
  if (args.grades && args.grades.length) {
    nodes = nodes.filter(function (n) { return args.grades.indexOf(n.grade_level) >= 0; });
  }
  if (!args.force) {
    nodes = nodes.filter(function (n) { return !doc.nodes[n.node_id]; });
  }
  if (args.limit) nodes = nodes.slice(0, args.limit);

  if (!nodes.length) {
    console.log('Nothing to do — all requested nodes already have explanations.');
    return;
  }

  // Group by grade so one batch shares a reading level.
  const byGrade = {};
  nodes.forEach(function (n) {
    (byGrade[n.grade_level] = byGrade[n.grade_level] || []).push(n);
  });

  const batches = [];
  Object.keys(byGrade).forEach(function (g) {
    const list = byGrade[g];
    for (let i = 0; i < list.length; i += BATCH_SIZE) {
      batches.push(list.slice(i, i + BATCH_SIZE));
    }
  });

  console.log('Enriching ' + nodes.length + ' nodes in ' + batches.length + ' batches...');
  let done = 0;
  let failed = 0;

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    try {
      const out = await enrichBatch(batch);
      Object.keys(out).forEach(function (k) { doc.nodes[k] = out[k]; });
      done += Object.keys(out).length;
      writeSidecar(doc);
      console.log(
        '[' + (i + 1) + '/' + batches.length + '] G' + batch[0].grade_level +
        ' +' + Object.keys(out).length + ' (total ' + done + ')'
      );
    } catch (e) {
      failed += batch.length;
      console.warn(
        '[' + (i + 1) + '/' + batches.length + '] FAILED G' + batch[0].grade_level +
        ': ' + (e.message || e)
      );
    }
  }

  writeSidecar(doc);
  console.log('Done. wrote=' + done + ' failed=' + failed + ' file=' + EXPLAIN_PATH);
}

main().catch(function (e) {
  console.error(e);
  process.exit(1);
});
