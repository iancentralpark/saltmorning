#!/usr/bin/env node
/**
 * Refill high-quality MCQ grammar questions (must include sentence with blank).
 * Usage: node scripts/refill-grammar-mcq.js --per-grade=40
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { askGemini, isGeminiConfigured } = require('../src/geminiService');
const { normalizeQuestion, upsertQuestions, spiralStage } = require('../src/grammarQuestionGenService');

function parseArgs(argv) {
  const out = { perGrade: 40, grades: null };
  argv.forEach(function (a) {
    if (a.startsWith('--per-grade=')) out.perGrade = Number(a.slice(12)) || 40;
    if (a.startsWith('--grades=')) {
      out.grades = a.slice(9).split(',').map(Number).filter(function (n) {
        return n >= 1 && n <= 12;
      });
    }
  });
  return out;
}

function extractJsonObject(text) {
  const raw = String(text || '').trim();
  try { return JSON.parse(raw); } catch (_) {}
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try { return JSON.parse(fence[1].trim()); } catch (_) {}
  }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch (_) {}
  }
  return null;
}

async function generateMcqBatch(grade, size) {
  const stage = spiralStage(grade);
  const prompt =
    'Generate EXACTLY ' + size + ' Grade ' + grade + ' (' + stage + ') English grammar MCQ items as JSON.\n' +
    'ALL content in English. Return ONLY JSON:\n' +
    '{ "questions": [ { "question_type":"BLANK_CHOICE_MID", "prompt":"...", "content": { "sentence":"Full sentence with _____ blank.", "options":["A.","B.","C.","D."] }, "correct_answer":"...", "explanation":{"summary":"...","evidence":"..."} } ] }\n' +
    'MANDATORY: every item MUST include content.sentence with a clear blank (_____). Never omit the sentence.\n' +
    'Mix topics: parts of speech, tenses, agreement, pronouns, articles, prepositions, parallelism, verb patterns.\n' +
    'Options must be 4 plausible choices. correct_answer must match one option.';

  let lastErr = 'Gemini failed';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const result = await askGemini(prompt, [], {
      model: process.env.GRAMMAR_GEN_MODEL || 'gemini-2.5-flash',
      fallbackModels: ['gemini-2.5-flash-lite'],
      systemInstruction: 'You write rigorous K-12 grammar MCQs. Always include the stem sentence. Return raw JSON only.',
      temperature: 0.35 + (attempt * 0.05),
      maxOutputTokens: Math.min(8192, size * 450 + 600),
      timeoutMs: 90000,
      overloadRetries: 2,
      audience: 'teacher'
    });
    if (!result || !result.ok) {
      lastErr = (result && result.error) || 'Gemini failed';
      continue;
    }
    const parsed = extractJsonObject(result.answer);
    if (!parsed || !Array.isArray(parsed.questions)) {
      lastErr = 'Bad JSON';
      continue;
    }
    const rows = [];
    parsed.questions.slice(0, size).forEach(function (q, i) {
      try {
        const nq = normalizeQuestion(
          Object.assign({}, q, { question_type: q.question_type || 'BLANK_CHOICE_MID' }),
          grade,
          'mcq_refill',
          i + 1
        );
        if (nq.play_mode === 'MCQ') rows.push(nq);
      } catch (e) {
        console.warn('  skip', e.message || e);
      }
    });
    if (rows.length) return rows;
    lastErr = 'No valid MCQ rows';
  }
  throw new Error(lastErr);
}

async function main() {
  if (!isGeminiConfigured()) throw new Error('GEMINI_API_KEY missing');
  const args = parseArgs(process.argv.slice(2));
  const grades = args.grades || [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  let total = 0;
  for (let gi = 0; gi < grades.length; gi++) {
    const grade = grades[gi];
    const need = args.perGrade;
    const chunks = need > 20 ? [Math.ceil(need / 2), Math.floor(need / 2)] : [need];
    let count = 0;
    console.log('→ MCQ refill Grade ' + grade);
    for (let c = 0; c < chunks.length; c++) {
      if (!chunks[c]) continue;
      const rows = await generateMcqBatch(grade, chunks[c]);
      await upsertQuestions(rows);
      count += rows.length;
      await new Promise(function (r) { setTimeout(r, 800); });
    }
    total += count;
    console.log('  ✓ ' + count);
  }
  console.log('done totalUpserted=' + total);
}

main().catch(function (e) {
  console.error(e);
  process.exit(1);
});
