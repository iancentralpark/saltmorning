/**
 * Grammar placement-test question generation via Gemini.
 * Anti-intuition traps: force formal rule knowledge over "sounds right".
 */
const crypto = require('crypto');
const { askGemini, isGeminiConfigured } = require('./geminiService');
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');

const GRADE_MIN = 1;
const GRADE_MAX = 12;
const DEFAULT_BATCH = 20;
const MAX_RETRIES = 2;

function clampGrade(g) {
  return Math.max(GRADE_MIN, Math.min(GRADE_MAX, Math.round(Number(g) || 1)));
}

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('Placement generation requires Supabase.');
  return getSupabase();
}

function extractJsonObject(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_) { /* fall through */ }
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try { return JSON.parse(fence[1].trim()); } catch (_) { /* ignore */ }
  }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch (_) { /* ignore */ }
  }
  return null;
}

function stripOptionPrefix(s) {
  return String(s || '').replace(/^[A-D][.)]\s*/i, '').trim();
}

function typesForPlacementGrade(grade) {
  const g = clampGrade(grade);
  if (g <= 9) {
    return ['ROLE_IDENTIFICATION', 'FORMAL_GRAMMAR_TRAP', 'ERROR_WITH_REASON'];
  }
  return ['SYNTAX_STRUCTURE_ANALYSIS', 'PARALLELISM_DICTION_CHECK'];
}

function buildSystemPrompt() {
  return (
    'You are an expert K-12 English Grammar Assessment Specialist and SAT Test Prep Developer. ' +
    'Generate a LARGE-SCALE, RIGOROUS Placement Test Question Pool in STRICT JSON format. ' +
    'CRITICAL: design INTUITION TRAPS that force explicit knowledge of grammar rules and syntax ' +
    '(not spoken-English guessing). ALL OUTPUT CONTENT MUST BE IN 100% ENGLISH. ' +
    'Return ONLY raw JSON (no markdown fences, no commentary).'
  );
}

function buildUserPrompt(gradeLevel, batchSize) {
  const grade = clampGrade(gradeLevel);
  const allowed = typesForPlacementGrade(grade).join(' | ');
  return (
    '==================================================\n' +
    '1. INPUT PARAMETERS\n' +
    '==================================================\n' +
    '- grade_level: ' + grade + ' (Integer 1-12)\n' +
    '- requested_batch_size: ' + batchSize + '\n\n' +
    '==================================================\n' +
    '2. PLACEMENT QUESTION TYPES (ANTI-GUESSING DESIGN)\n' +
    '==================================================\n' +
    'For Grade 1-9:\n' +
    '1. ROLE_IDENTIFICATION: Identify the grammatical function/term of a bold word/phrase ' +
    '(e.g., Gerund vs. Participle, Direct Object, Relative Adverb).\n' +
    '2. FORMAL_GRAMMAR_TRAP: Present sentences that sound natural in spoken English but violate ' +
    'formal grammar (e.g., "Between you and I", Dangling Modifiers, Subject-Verb Agreement across prepositions).\n' +
    '3. ERROR_WITH_REASON: Identify BOTH the error in the sentence AND the grammatical rule violated.\n\n' +
    'For Grade 10-12 (SAT / Academic Level):\n' +
    '1. SYNTAX_STRUCTURE_ANALYSIS: Identify structural agreement, inverted subjects, or faulty ' +
    'parallelism in 100-150 word academic passages.\n' +
    '2. PARALLELISM_DICTION_CHECK: Spot subtle diction/part of speech misuse and parallelism ' +
    'breaks in complex sentences.\n\n' +
    'Allowed question_type values for Grade ' + grade + ': ' + allowed + '\n' +
    'Mix the allowed types evenly across the batch.\n' +
    'Every question MUST be multiple-choice with exactly 4 options.\n' +
    'Mark the target word/phrase with **double asterisks** in the sentence when using ROLE_IDENTIFICATION.\n' +
    'MANDATORY: content.sentence must always be present (full English sentence). ' +
    'For Grade 10-12 also include passage when using SYNTAX_STRUCTURE_ANALYSIS. ' +
    'NEVER ask to complete a sentence without providing content.sentence with a blank (_____).\n' +
    'Wrong options must be plausible for fluent speakers who guess by ear.\n\n' +
    '==================================================\n' +
    '3. OUTPUT JSON SCHEMA\n' +
    '==================================================\n' +
    'Return ONLY a raw JSON object:\n' +
    '{\n' +
    '  "target_grade": ' + grade + ',\n' +
    '  "generated_count": ' + batchSize + ',\n' +
    '  "questions": [ /* EXACTLY ' + batchSize + ' objects */\n' +
    '    {\n' +
    '      "id": "place_q_g' + grade + '_001",\n' +
    '      "grade_level": ' + grade + ',\n' +
    '      "question_type": "' + allowed.split(' | ')[0] + '",\n' +
    '      "passage": ' + (grade >= 10 ? '"100-150 word academic passage"' : 'null') + ',\n' +
    '      "prompt": "Clear English instruction requiring grammatical analysis",\n' +
    '      "content": {\n' +
    '        "sentence": "Target sentence",\n' +
    '        "options": ["A. Option 1", "B. Option 2", "C. Option 3", "D. Option 4"]\n' +
    '      },\n' +
    '      "correct_answer": "Exact string of the correct option",\n' +
    '      "explanation": {\n' +
    '        "rule_tested": "Name of the grammar rule tested",\n' +
    '        "summary": "1-2 sentence formal-syntax explanation"\n' +
    '      }\n' +
    '    }\n' +
    '  ]\n' +
    '}\n\n' +
    'Generate exactly ' + batchSize + ' unique Grade ' + grade + ' placement questions now.'
  );
}

function normalizePlacementQuestion(raw, gradeLevel, index) {
  const grade = clampGrade(gradeLevel);
  const type = String(raw.question_type || raw.type || typesForPlacementGrade(grade)[0]).toUpperCase();
  const contentIn = raw.content && typeof raw.content === 'object' ? raw.content : {};
  const expl = raw.explanation && typeof raw.explanation === 'object'
    ? raw.explanation
    : { summary: String(raw.explanation || ''), rule_tested: '' };
  const prompt = String(raw.prompt || '').trim();
  const passage = raw.passage != null ? String(raw.passage) : null;
  const sentence = String(contentIn.sentence || '').trim();
  const correctAnswer = String(raw.correct_answer || raw.correctAnswer || '').trim();

  let options = Array.isArray(contentIn.options) ? contentIn.options.map(String) : [];
  options = options.map(stripOptionPrefix).filter(Boolean);
  while (options.length < 4) options.push('Option ' + (options.length + 1));
  options = options.slice(0, 4);

  let correctIndex = options.findIndex(function (o) {
    return o === correctAnswer ||
      o === stripOptionPrefix(correctAnswer) ||
      correctAnswer.indexOf(o) >= 0 ||
      o.indexOf(stripOptionPrefix(correctAnswer)) >= 0;
  });
  if (correctIndex < 0) correctIndex = 0;

  const id = 'gq_place_g' + grade + '_' +
    String(index).padStart(3, '0') + '_' +
    crypto.randomBytes(3).toString('hex');

  const summary = String(expl.summary || '').trim() || 'Apply the formal grammar rule.';
  const rule = String(expl.rule_tested || '').trim();

  if (!sentence && !passage) {
    const err = new Error('Placement MCQ missing sentence/passage');
    err.code = 'MCQ_NO_CONTEXT';
    throw err;
  }

  return {
    id: id,
    grade_level: grade,
    grammar_category: 'placement',
    question_type: type,
    play_mode: 'MCQ',
    content: {
      prompt: prompt,
      passage: passage,
      sentence: sentence,
      options: options,
      correct_index: correctIndex,
      correct_answer: options[correctIndex],
      correct_sentence: options[correctIndex],
      rule_tested: rule,
      source_type: type,
      topic: 'placement'
    },
    explanation: rule ? (rule + ' — ' + summary) : summary,
    source: 'placement',
    active: true,
    updated_at: new Date().toISOString()
  };
}

async function generatePlacementBatch(gradeLevel, batchSize) {
  const grade = clampGrade(gradeLevel);
  const size = Math.max(8, Math.min(40, Math.round(Number(batchSize) || DEFAULT_BATCH)));

  if (!isGeminiConfigured()) {
    return { ok: false, error: 'GEMINI_API_KEY is not configured.', questions: [] };
  }

  let lastErr = 'no response';
  let parsed = null;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const result = await askGemini(
      buildUserPrompt(grade, size),
      [],
      {
        model: process.env.GRAMMAR_GEN_MODEL || process.env.VOCAB_GEN_MODEL || 'gemini-2.5-flash',
        fallbackModels: ['gemini-2.5-flash-lite'],
        systemInstruction: buildSystemPrompt(),
        temperature: 0.4,
        maxOutputTokens: Math.min(8192, size * 500 + 800),
        timeoutMs: 90000,
        overloadRetries: 2,
        overloadRetryDelayMs: 3000,
        audience: 'teacher'
      }
    );
    if (!result || !result.ok) {
      lastErr = (result && result.error) || 'Gemini call failed';
      continue;
    }
    parsed = extractJsonObject(result.answer);
    if (!parsed || !Array.isArray(parsed.questions)) {
      lastErr = 'Could not parse placement JSON from AI response';
      parsed = null;
      continue;
    }
    break;
  }

  if (!parsed) {
    return { ok: false, error: lastErr, questions: [] };
  }

  const questions = [];
  (parsed.questions || []).slice(0, size).forEach(function (q, i) {
    try {
      questions.push(normalizePlacementQuestion(q, grade, i + 1));
    } catch (e) {
      console.warn('[grammarPlacementGen] normalize skip', e.message || e);
    }
  });

  return {
    ok: questions.length > 0,
    error: questions.length ? null : 'No valid placement questions after normalize',
    questions: questions,
    gradeLevel: grade
  };
}

async function upsertQuestions(rows) {
  if (!rows.length) return { upserted: 0 };
  const db = requireDb();
  const { error } = await db.from('grammar_questions').upsert(rows, { onConflict: 'id' });
  if (error) throw new Error(error.message);
  return { upserted: rows.length };
}

async function generateAndPersistPlacement(gradeLevel, batchSize) {
  const result = await generatePlacementBatch(gradeLevel, batchSize);
  if (!result.ok) return result;
  await upsertQuestions(result.questions);
  return {
    ok: true,
    gradeLevel: result.gradeLevel,
    count: result.questions.length
  };
}

async function generateFullPlacementBank(options) {
  const opts = options || {};
  const perGrade = Math.max(8, Math.min(40, Number(opts.perGrade) || 40));
  const grades = Array.isArray(opts.grades) && opts.grades.length
    ? opts.grades.map(clampGrade)
    : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  const results = [];
  let total = 0;
  for (let gi = 0; gi < grades.length; gi++) {
    const grade = grades[gi];
    if (typeof opts.onProgress === 'function') {
      opts.onProgress({ phase: 'start', grade: grade });
    }
    try {
      // Two half-batches if perGrade > 20 (token safety)
      const chunks = perGrade > 20
        ? [Math.ceil(perGrade / 2), Math.floor(perGrade / 2)]
        : [perGrade];
      let count = 0;
      for (let c = 0; c < chunks.length; c++) {
        if (!chunks[c]) continue;
        const r = await generateAndPersistPlacement(grade, chunks[c]);
        if (!r.ok) throw new Error(r.error || 'batch failed');
        count += r.count;
        await new Promise(function (resolve) { setTimeout(resolve, 800); });
      }
      total += count;
      const ok = { ok: true, gradeLevel: grade, count: count };
      results.push(ok);
      if (typeof opts.onProgress === 'function') {
        opts.onProgress({ phase: 'done', grade: grade, result: ok });
      }
    } catch (e) {
      const fail = { ok: false, gradeLevel: grade, error: e.message || String(e) };
      results.push(fail);
      if (typeof opts.onProgress === 'function') {
        opts.onProgress({ phase: 'error', grade: grade, result: fail });
      }
    }
  }
  return { ok: true, totalUpserted: total, batches: results };
}

module.exports = {
  typesForPlacementGrade,
  generatePlacementBatch,
  generateAndPersistPlacement,
  generateFullPlacementBank,
  normalizePlacementQuestion
};
