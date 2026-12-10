/**
 * Gemini Grammar Question Generator (K-12 spiral nodes).
 * Generates pools bound to curriculum_matrix.json node_id.
 */
const crypto = require('crypto');
const { isGeminiConfigured, askGemini } = require('./geminiService');
const { isSupabaseEnabled, getSupabase } = require('./supabaseClient');
const {
  getNode,
  listNodes,
  nodesForGrade,
  conceptCardFromNode,
  typesForStage,
  sessionMixForStage
} = require('./curriculumMatrix');

const GRADE_MIN = 1;
const GRADE_MAX = 12;
const DEFAULT_BATCH = 24;
const MAX_RETRIES = 2;

/** @deprecated Prefer curriculum matrix nodes. Kept for script compatibility. */
const SPIRAL_TOPICS = [
  'Parts of Speech',
  'Tenses',
  'Subject-Verb Agreement',
  'Pronouns',
  'Articles and Determiners',
  'Prepositions',
  'Sentence Structure and Punctuation',
  'Clauses and Conjunctions',
  'Verb Patterns (Modals, Infinitives, Gerunds, Passive)',
  'Modifiers, Parallelism, and Diction'
];

const GRADE_TOPICS = (function () {
  const map = {};
  for (let g = 1; g <= 12; g++) {
    map[g] = nodesForGrade(g).map(function (n) {
      return n.node_id;
    });
  }
  return map;
})();

function spiralStage(grade) {
  const g = Number(grade);
  if (g <= 3) return 'INTRO';
  if (g <= 6) return 'APP';
  if (g <= 9) return 'EXP';
  return 'SAT_MASTERY';
}

function typesForGrade(grade) {
  return typesForStage(spiralStage(grade));
}

function playModeForType(type) {
  const t = String(type || '').toUpperCase();
  if (
    t === 'CAPITAL_PUNCTUATION_OX' ||
    t === 'GRAMMAR_OX' ||
    t.includes('_OX')
  ) return 'OX';
  if (
    t === 'SPOT_THE_ERROR' ||
    t === 'WORD_CATEGORY_TOUCH' ||
    t === 'ERROR_CORRECTION_TEXT'
  ) return 'SPOT';
  if (
    t === 'SENTENCE_BUILDING' ||
    t === 'SENTENCE_BUILDING_EASY' ||
    t === 'SENTENCE_TRANSFORM_EASY' ||
    t === 'CLAUSE_LINK_DRAG' ||
    t === 'PARTICIPLE_CLAUSE_BUILD' ||
    t === 'SYNTAX_RESTRUCTURING'
  ) return 'BUILD';
  if (
    t === 'BLANK_CHOICE_MID' ||
    t === 'PARALLEL_INVERSION_CHOICE' ||
    t === 'PASSAGE_BASED_EDITING'
  ) return 'MCQ';
  return 'OX';
}

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('Grammar generation requires Supabase.');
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

function buildSystemPrompt(node) {
  const nodeId = (node && node.node_id) || 'UNKNOWN';
  return (
    'You are a K-12 English Grammar Assessment Developer.\n' +
    'Generate a question pool in STRICT JSON format for Node ID: ' + nodeId + '\n' +
    'ALL OUTPUT CONTENT MUST BE IN 100% ENGLISH.\n' +
    'Return ONLY raw JSON (no markdown fences, no commentary).'
  );
}

function buildUserPromptForNode(node, batchSize) {
  const allowed = typesForStage(node.spiral_stage).join(', ');
  const card = conceptCardFromNode(node) || {};
  const gradeLevel = node.grade_level;
  const antiGuess =
    gradeLevel >= 7
      ? '- Anti-Guessing Rules: For G7-G12, include formal grammar traps that sound natural in spoken English but violate written grammar rules.\n'
      : '- Keep language age-appropriate; short clear sentences.\n';

  return (
    '==================================================\n' +
    '1. BATCH GENERATION PARAMETERS\n' +
    '==================================================\n' +
    '- node_id: ' + node.node_id + '\n' +
    '- grade_level: Grade ' + gradeLevel + '\n' +
    '- domain: ' + node.domain + '\n' +
    '- topic: ' + node.topic_name + ' (' + node.sub_topic + ')\n' +
    '- spiral_stage: ' + node.spiral_stage + '\n' +
    '- requested_batch_size: ' + batchSize + '\n' +
    '- allowed question_type values: ' + allowed + '\n\n' +
    'CRITICAL REQUIREMENTS:\n' +
    '- All questions MUST strictly assess the grammar rules of "' + node.sub_topic +
    '" at Grade ' + gradeLevel + ' level.\n' +
    '- Do NOT mix unrelated topics.\n' +
    antiGuess +
    '- Mix allowed types roughly evenly. Every question must be unique.\n' +
    '- Teaching card for this node (already fixed — do NOT invent a different rule):\n' +
    '  keyword: ' + (card.target_keyword || node.topic_name) + '\n' +
    '  formula: ' + (card.rule_formula || '') + '\n' +
    '  bad_example: ' + (card.bad_example || '') + '\n' +
    '  good_example: ' + (card.good_example || '') + '\n\n' +
    'QUALITY RULES:\n' +
    '- Every BLANK_CHOICE / PARALLEL / PASSAGE_BASED MCQ MUST include content.sentence with _____ OR a passage.\n' +
    '- Options must be plausible distractors.\n\n' +
    'Return ONLY a JSON object:\n' +
    '{\n' +
    '  "node_id": "' + node.node_id + '",\n' +
    '  "grade_level": ' + gradeLevel + ',\n' +
    '  "generated_count": ' + batchSize + ',\n' +
    '  "questions": [ /* EXACTLY ' + batchSize + ' objects */\n' +
    '    {\n' +
    '      "id": "gen_q_001",\n' +
    '      "question_type": "ONE_OF_ALLOWED_TYPES",\n' +
    '      "passage": "Academic passage if G10-G12 else null",\n' +
    '      "prompt": "Instruction in clear English",\n' +
    '      "content": {\n' +
    '        "sentence": "Stem with _____ if MCQ",\n' +
    '        "options": ["A. ...", "B. ...", "C. ...", "D. ..."],\n' +
    '        "word_blocks": ["block1", "block2"],\n' +
    '        "sentence_tokens": ["word", "word"],\n' +
    '        "error_indices": [1],\n' +
    '        "is_correct": true\n' +
    '      },\n' +
    '      "correct_answer": "Exact correct answer string",\n' +
    '      "explanation": { "summary": "1-2 sentence why", "evidence": "rule trigger" }\n' +
    '    }\n' +
    '  ]\n' +
    '}\n\n' +
    'Content guidance:\n' +
    '- CAPITAL_PUNCTUATION_OX / GRAMMAR_OX: content.sentence + content.is_correct\n' +
    '- WORD_CATEGORY_TOUCH / SPOT_THE_ERROR / ERROR_CORRECTION_TEXT: sentence_tokens + error_indices\n' +
    '- SENTENCE_BUILDING_EASY / CLAUSE_LINK_DRAG / SYNTAX_RESTRUCTURING: word_blocks in correct order\n' +
    '- BLANK_CHOICE_MID / PARALLEL_INVERSION_CHOICE / PASSAGE_BASED_EDITING: sentence/passage + 4 options\n\n' +
    'Generate the JSON now with exactly ' + batchSize + ' questions.'
  );
}

/** Legacy wrapper — resolves topic string to a matrix node when possible. */
function buildUserPrompt(gradeLevel, grammarTopic, batchSize) {
  const grade = Math.max(GRADE_MIN, Math.min(GRADE_MAX, Math.round(Number(gradeLevel) || 1)));
  const topic = String(grammarTopic || '').trim();
  let node = getNode(topic);
  if (!node) {
    node = nodesForGrade(grade).find(function (n) {
      return n.topic_name.toLowerCase() === topic.toLowerCase() ||
        n.node_id.toLowerCase() === topic.toLowerCase();
    });
  }
  if (!node) {
    node = {
      node_id: 'G' + String(grade).padStart(2, '0') + '_LEGACY_TOPIC',
      grade_level: grade,
      domain: 'General',
      topic_name: topic || 'General Grammar',
      sub_topic: topic || 'General Grammar',
      spiral_stage: spiralStage(grade),
      concept_card: {
        target_keyword: topic || 'GRAMMAR',
        nickname: topic || 'Grammar',
        formula: topic || 'Grammar rule',
        bad_example: 'Wrong form.',
        good_example: 'Right form.',
        warmup: {
          prompt: 'Pick the correct sentence:',
          option_a: 'Wrong form.',
          option_b: 'Right form.',
          correct_answer: 'Right form.'
        }
      }
    };
  }
  return buildUserPromptForNode(node, batchSize);
}

function stripOptionPrefix(s) {
  return String(s || '').replace(/^[A-D][.)]\s*/i, '').trim();
}

/** Model output often contains "her health ." / "cats , dogs" — normalize spacing. */
function tidySentence(s) {
  return String(s == null ? '' : s)
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+'/g, "'")
    .trim();
}

/** "No error" style answers mean the stem is already correct. */
function answerMeansNoError(s) {
  return /^(no error|none|correct|no mistake|no change|ok)\b/i.test(String(s || '').trim());
}

/**
 * Last gate before a generated item can reach a student.
 * Anything that would render as an unanswerable or self-contradictory
 * question is dropped rather than padded.
 */
function isUsableQuestion(row) {
  const c = (row && row.content) || {};
  const mode = String(row && row.play_mode || '').toUpperCase();

  if (mode === 'OX') {
    const stem = String(c.prompt || '').trim();
    if (stem.split(/\s+/).length < 3) return false;
    if (c.is_correct === false) {
      const fix = String(c.correct_sentence || '').trim();
      if (!fix || fix === stem || answerMeansNoError(fix)) return false;
    }
    return true;
  }

  if (mode === 'SPOT') {
    const tokens = Array.isArray(c.sentence_tokens) ? c.sentence_tokens : [];
    const idx = Array.isArray(c.error_indices) ? c.error_indices : [];
    if (tokens.length < 3 || !idx.length) return false;
    return idx.every(function (i) { return i >= 0 && i < tokens.length; });
  }

  if (mode === 'BUILD') {
    const blocks = Array.isArray(c.blocks) ? c.blocks : [];
    // Fewer than 4 blocks is a giveaway, not a build task.
    return blocks.length >= 4;
  }

  const options = Array.isArray(c.options) ? c.options : [];
  if (options.length < 3) return false;
  if (options.some(function (o) { return /^Option \d+$/i.test(String(o).trim()); })) return false;
  if (!String(c.sentence || c.passage || '').trim()) return false;
  return Number.isInteger(c.correct_index) && c.correct_index >= 0 && c.correct_index < options.length;
}

function tokenizeSentence(sentence) {
  const s = String(sentence || '').trim();
  if (!s) return [];
  return s.split(/\s+/).filter(Boolean);
}

function normalizeToken(t) {
  return String(t || '').toLowerCase().replace(/^[^\w']+|[^\w']+$/g, '');
}

function arraysEqualSorted(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  const aa = a.slice().sort(function (x, y) { return x - y; });
  const bb = b.slice().sort(function (x, y) { return x - y; });
  return aa.every(function (v, i) { return v === bb[i]; });
}

/**
 * Map correct_answer word(s) onto token indices.
 * Handles single words ("beautiful") and short multi-word answers ("will go").
 * Skips when correct_answer looks like a full rewritten sentence.
 */
function deriveTokenIndices(tokens, correctAnswer) {
  const answerTokens = tokenizeSentence(correctAnswer).map(normalizeToken).filter(Boolean);
  if (!tokens.length || !answerTokens.length) return [];
  // Full-sentence corrections: more than half the sentence length → skip derivation
  if (answerTokens.length >= Math.max(4, Math.ceil(tokens.length * 0.6))) return [];

  const normTokens = tokens.map(normalizeToken);
  for (let start = 0; start <= normTokens.length - answerTokens.length; start++) {
    let ok = true;
    for (let j = 0; j < answerTokens.length; j++) {
      if (normTokens[start + j] !== answerTokens[j]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      const indices = [];
      for (let j = 0; j < answerTokens.length; j++) indices.push(start + j);
      return indices;
    }
  }
  // Fallback: match each answer token independently (unordered set of hits)
  const hits = [];
  answerTokens.forEach(function (at) {
    const i = normTokens.findIndex(function (nt, idx) {
      return nt === at && hits.indexOf(idx) < 0;
    });
    if (i >= 0) hits.push(i);
  });
  return hits.length === answerTokens.length ? hits.sort(function (a, b) { return a - b; }) : [];
}

function normalizeQuestion(raw, gradeLevel, topic, index, node) {
  const type = String(raw.question_type || raw.type || 'GRAMMAR_OX').toUpperCase();
  const playMode = playModeForType(type);
  const contentIn = raw.content && typeof raw.content === 'object' ? raw.content : {};
  const expl = raw.explanation && typeof raw.explanation === 'object'
    ? raw.explanation
    : { summary: String(raw.explanation || ''), evidence: '' };
  const prompt = String(raw.prompt || '').trim();
  const passage = raw.passage != null ? String(raw.passage) : null;
  const correctAnswer = String(raw.correct_answer || raw.correctAnswer || '').trim();
  const nodeId = node && node.node_id
    ? String(node.node_id)
    : (String(topic || '').match(/^G\d{2}_/) ? String(topic) : null);

  let content = {
    prompt: prompt,
    passage: passage,
    source_type: type,
    topic: topic,
    node_id: nodeId,
    correct_answer: correctAnswer,
    evidence: expl.evidence || ''
  };
  let explanation = String(expl.summary || '').trim() || 'Check the grammar rule for this topic.';

  if (playMode === 'OX') {
    const sentence = tidySentence(contentIn.sentence || prompt || correctAnswer);
    let isCorrect = contentIn.is_correct;
    if (typeof isCorrect !== 'boolean') {
      const ca = correctAnswer.toLowerCase();
      if (ca === 'o' || ca === 'true' || ca === 'correct' || ca === 'yes') isCorrect = true;
      else if (ca === 'x' || ca === 'false' || ca === 'incorrect' || ca === 'no') isCorrect = false;
      else isCorrect = true;
    }
    const fix = tidySentence(correctAnswer);
    // A "No error" answer contradicts is_correct=false; trust the answer text,
    // otherwise the student is marked wrong for saying a valid sentence is valid.
    if (!isCorrect && (answerMeansNoError(fix) || !fix || fix === sentence)) {
      isCorrect = true;
    }
    content = Object.assign(content, {
      prompt: sentence,
      is_correct: !!isCorrect,
      correct_sentence: isCorrect ? sentence : fix,
      time_limit_sec: 5
    });
  } else if (playMode === 'SPOT') {
    let tokens = Array.isArray(contentIn.sentence_tokens) ? contentIn.sentence_tokens.map(String) : [];
    if (!tokens.length) tokens = tokenizeSentence(contentIn.sentence || prompt);
    let errorIndices = Array.isArray(contentIn.error_indices)
      ? contentIn.error_indices.map(Number).filter(function (n) {
        return Number.isFinite(n) && n >= 0 && n < tokens.length;
      })
      : [];
    const derived = deriveTokenIndices(tokens, correctAnswer);
    if (derived.length) {
      const givenMatch = errorIndices.length && arraysEqualSorted(errorIndices, derived);
      if (!errorIndices.length || !givenMatch) errorIndices = derived;
    }
    content = Object.assign(content, {
      sentence_tokens: tokens,
      error_indices: errorIndices,
      correct_sentence: tidySentence(correctAnswer || tokens.join(' ')),
      correct_tokens: tokenizeSentence(correctAnswer).length
        ? tokenizeSentence(correctAnswer)
        : tokens
    });
  } else if (playMode === 'BUILD') {
    let blocks = Array.isArray(contentIn.word_blocks)
      ? contentIn.word_blocks.map(String).filter(Boolean)
      : [];
    if (!blocks.length && correctAnswer) blocks = tokenizeSentence(correctAnswer);
    if (!blocks.length && contentIn.sentence) blocks = tokenizeSentence(contentIn.sentence);
    const correctOrder = blocks.map(function (_, i) { return i; });
    content = Object.assign(content, {
      blocks: blocks,
      correct_order: correctOrder,
      fixed_first: true,
      audio_url: null,
      correct_sentence: correctAnswer || blocks.join(' ')
    });
  } else {
    let options = Array.isArray(contentIn.options) ? contentIn.options.map(String) : [];
    options = options.map(function (o) { return tidySentence(stripOptionPrefix(o)); }).filter(Boolean);
    // Drop case-insensitive duplicates so no two choices are secretly the same.
    const seenOpt = Object.create(null);
    options = options.filter(function (o) {
      const k = o.toLowerCase();
      if (seenOpt[k]) return false;
      seenOpt[k] = true;
      return true;
    });
    options = options.slice(0, 4);
    let correctIndex = options.findIndex(function (o) {
      return o === correctAnswer || o === stripOptionPrefix(correctAnswer) ||
        correctAnswer.indexOf(o) >= 0 || o.indexOf(stripOptionPrefix(correctAnswer)) >= 0;
    });
    if (correctIndex < 0) correctIndex = 0;
    const sentence = tidySentence(contentIn.sentence);
    content = Object.assign(content, {
      prompt: tidySentence(prompt || contentIn.sentence),
      passage: passage,
      sentence: sentence,
      options: options,
      correct_index: correctIndex,
      correct_answer: options[correctIndex],
      correct_sentence: options[correctIndex]
    });
  }

  const idBase = nodeId || (
    'gq_ai_g' + gradeLevel + '_' +
    String(topic || 'topic').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24)
  );
  const id = String(idBase).slice(0, 48) + '_' + String(index).padStart(3, '0') + '_' +
    crypto.randomBytes(3).toString('hex');

  const cat = node
    ? String(node.domain_code || node.topic_name || 'general').toLowerCase().replace(/\s+/g, '_').slice(0, 64)
    : String(topic || 'general').toLowerCase().replace(/\s+/g, '_').slice(0, 64);
  const lessonId = nodeId || (
    'gp_ai_g' + gradeLevel + '_' +
    String(topic || 'topic').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40)
  );

  const row = {
    id: id,
    grade_level: gradeLevel,
    grammar_category: cat,
    lesson_id: lessonId,
    node_id: nodeId || lessonId,
    question_order: Number(index) || null,
    question_type: type,
    play_mode: playMode,
    content: content,
    explanation: explanation,
    source: 'gemini',
    active: true,
    updated_at: new Date().toISOString()
  };

  if (playMode === 'MCQ') {
    const hasContext = !!(String(content.sentence || '').trim() || String(content.passage || '').trim());
    if (!hasContext) {
      const err = new Error('MCQ missing sentence/passage context');
      err.code = 'MCQ_NO_CONTEXT';
      throw err;
    }
  }

  return row;
}

async function upsertNodeConceptCard(node) {
  if (!node) return null;
  const { normalizeConceptCard } = require('./grammarConceptCard');
  const db = requireDb();
  const concept = normalizeConceptCard(node.concept_card, {
    id: node.node_id,
    node_id: node.node_id,
    title: node.topic_name,
    grammar_category: node.domain_code
  });
  const summary = [
    concept.rule_formula,
    concept.good_example ? ('Example: ' + concept.good_example) : '',
    node.sub_topic ? ('Focus: ' + node.sub_topic) : ''
  ].filter(Boolean).join(' ');
  const row = {
    id: node.node_id,
    node_id: node.node_id,
    grade_level: node.grade_level,
    grammar_category: String(node.domain_code || node.domain || 'general')
      .toLowerCase()
      .replace(/\s+/g, '_')
      .slice(0, 64),
    domain: node.domain,
    spiral_stage: node.spiral_stage,
    sub_topic: node.sub_topic,
    title: concept.catchy_title || node.topic_name,
    summary: summary || node.sub_topic || node.topic_name,
    display_seconds: 3,
    active: true,
    concept_card: Object.assign({}, concept, {
      node_id: node.node_id,
      domain: node.domain,
      topic_name: node.topic_name,
      sub_topic: node.sub_topic,
      spiral_stage: node.spiral_stage
    })
  };
  const { error } = await db.from('grammar_points').upsert(row, { onConflict: 'id' });
  if (error) console.warn('[grammarGen] node concept upsert', error.message || error);
  return row;
}

async function upsertConceptCard(gradeLevel, topic, card) {
  const node = getNode(topic) || nodesForGrade(gradeLevel).find(function (n) {
    return n.topic_name === topic;
  });
  if (node) return upsertNodeConceptCard(node);
  if (!card) return null;
  const { normalizeConceptCard } = require('./grammarConceptCard');
  const db = requireDb();
  const id = 'gp_ai_g' + gradeLevel + '_' +
    String(topic || 'topic').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40);
  const concept = normalizeConceptCard(card, {
    title: card.catchy_title || card.title || topic,
    summary: card.rule_formula || card.rule_summary || ''
  });
  const row = {
    id: id,
    grade_level: gradeLevel,
    grammar_category: String(topic || 'general').toLowerCase().replace(/\s+/g, '_').slice(0, 64),
    title: concept.catchy_title || String(topic || 'Grammar point').trim(),
    summary: concept.rule_formula || String(topic || 'Grammar rule'),
    display_seconds: 3,
    active: true,
    concept_card: concept
  };
  const { error } = await db.from('grammar_points').upsert(row, { onConflict: 'id' });
  if (error) console.warn('[grammarGen] concept upsert', error.message || error);
  return row;
}

async function upsertQuestions(rows) {
  if (!rows.length) return { upserted: 0 };
  const db = requireDb();
  const { error } = await db.from('grammar_questions').upsert(rows, { onConflict: 'id' });
  if (error) throw new Error(error.message);
  return { upserted: rows.length };
}

/**
 * Generate questions for one curriculum matrix node.
 */
async function generateBatchForNode(nodeId, batchSize) {
  const node = getNode(nodeId);
  if (!node) {
    return { ok: false, error: 'Unknown node_id: ' + nodeId, questions: [], concept: null };
  }
  const size = Math.max(10, Math.min(40, Math.round(Number(batchSize) || DEFAULT_BATCH)));
  if (!isGeminiConfigured()) {
    return { ok: false, error: 'GEMINI_API_KEY is not configured.', questions: [], concept: null };
  }

  let lastErr = 'no response';
  let parsed = null;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const result = await askGemini(
      buildUserPromptForNode(node, size),
      [],
      {
        model: process.env.GRAMMAR_GEN_MODEL || process.env.VOCAB_GEN_MODEL || 'gemini-2.5-flash',
        fallbackModels: ['gemini-2.5-flash-lite'],
        systemInstruction: buildSystemPrompt(node),
        temperature: 0.45,
        maxOutputTokens: Math.min(8192, size * 450 + 800),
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
    if (!parsed) {
      // allow bare array
      try {
        const arr = JSON.parse(String(result.answer || '').trim());
        if (Array.isArray(arr)) parsed = { questions: arr };
      } catch (_) { /* ignore */ }
    }
    if (!parsed || !Array.isArray(parsed.questions)) {
      lastErr = 'Could not parse grammar JSON from AI response';
      parsed = null;
      continue;
    }
    break;
  }

  if (!parsed) {
    return { ok: false, error: lastErr, questions: [], concept: null, node: node };
  }

  const questions = [];
  (parsed.questions || []).slice(0, size).forEach(function (q, i) {
    try {
      let nq = normalizeQuestion(q, node.grade_level, node.node_id, i + 1, node);
      if (
        nq.play_mode === 'SPOT' &&
        (!Array.isArray(nq.content.error_indices) || !nq.content.error_indices.length)
      ) {
        // Keep the item as OX instead of dropping (protects 10+ quota).
        const sentence = tidySentence(
          (nq.content.sentence_tokens || []).join(' ') ||
          (q.content && q.content.sentence) || q.prompt || nq.content.correct_sentence
        );
        const fix = tidySentence(nq.content.correct_sentence);
        // Without a located error we cannot claim the sentence is wrong.
        const isCorrect = answerMeansNoError(fix) || !fix || fix === sentence;
        nq.question_type = 'GRAMMAR_OX';
        nq.play_mode = 'OX';
        nq.content = {
          prompt: sentence,
          is_correct: isCorrect,
          correct_sentence: isCorrect ? sentence : fix,
          time_limit_sec: 5,
          topic: node.node_id,
          node_id: node.node_id,
          source_type: 'GRAMMAR_OX',
          correct_answer: isCorrect ? 'No error' : fix
        };
      }
      if (!isUsableQuestion(nq)) {
        console.warn('[grammarGen] dropped low-quality item for ' + node.node_id);
        return;
      }
      questions.push(nq);
    } catch (e) {
      console.warn('[grammarGen] normalize skip', e.message || e);
    }
  });

  return {
    ok: questions.length > 0,
    error: questions.length ? null : 'No valid questions after normalize',
    concept: conceptCardFromNode(node),
    questions: questions,
    gradeLevel: node.grade_level,
    topic: node.topic_name,
    nodeId: node.node_id,
    node: node
  };
}

async function generateBatch(gradeLevel, grammarTopic, batchSize) {
  const topic = String(grammarTopic || '').trim();
  if (getNode(topic)) return generateBatchForNode(topic, batchSize);
  const grade = Math.max(GRADE_MIN, Math.min(GRADE_MAX, Math.round(Number(gradeLevel) || 1)));
  const byName = nodesForGrade(grade).find(function (n) {
    return n.topic_name.toLowerCase() === topic.toLowerCase();
  });
  if (byName) return generateBatchForNode(byName.node_id, batchSize);
  // Legacy path without matrix node
  return generateBatchForNode(
    (nodesForGrade(grade)[0] && nodesForGrade(grade)[0].node_id) || topic,
    batchSize
  );
}

async function generateAndPersistNode(nodeId, batchSize) {
  const result = await generateBatchForNode(nodeId, batchSize);
  if (!result.ok) return result;
  await upsertNodeConceptCard(result.node);
  await upsertQuestions(result.questions);
  return {
    ok: true,
    nodeId: result.nodeId,
    gradeLevel: result.gradeLevel,
    topic: result.topic,
    count: result.questions.length,
    playModes: result.questions.reduce(function (acc, q) {
      acc[q.play_mode] = (acc[q.play_mode] || 0) + 1;
      return acc;
    }, {})
  };
}

async function generateAndPersist(gradeLevel, grammarTopic, batchSize) {
  const topic = String(grammarTopic || '').trim();
  if (getNode(topic)) return generateAndPersistNode(topic, batchSize);
  const grade = Math.max(GRADE_MIN, Math.min(GRADE_MAX, Math.round(Number(gradeLevel) || 1)));
  const byName = nodesForGrade(grade).find(function (n) {
    return n.topic_name.toLowerCase() === topic.toLowerCase();
  });
  if (byName) return generateAndPersistNode(byName.node_id, batchSize);
  const result = await generateBatch(gradeLevel, grammarTopic, batchSize);
  if (!result.ok) return result;
  if (result.node) await upsertNodeConceptCard(result.node);
  else await upsertConceptCard(result.gradeLevel, result.topic, result.concept);
  await upsertQuestions(result.questions);
  return {
    ok: true,
    gradeLevel: result.gradeLevel,
    topic: result.topic,
    nodeId: result.nodeId || null,
    count: result.questions.length,
    playModes: result.questions.reduce(function (acc, q) {
      acc[q.play_mode] = (acc[q.play_mode] || 0) + 1;
      return acc;
    }, {})
  };
}

/**
 * Full bank: every matrix node (optionally filtered by grade).
 * Skips nodes that already have >= minExisting active questions (resume-safe).
 */
async function generateFullBank(opts) {
  const options = opts || {};
  const perNode = Math.max(10, Math.min(30, Number(options.perTopic || options.perNode) || DEFAULT_BATCH));
  const minExisting = Math.max(0, Number(options.minExisting != null ? options.minExisting : 10));
  const grades = Array.isArray(options.grades) && options.grades.length
    ? options.grades.map(Number)
    : null;
  let nodes = listNodes().filter(function (n) {
    if (!grades) return true;
    return grades.indexOf(Number(n.grade_level)) >= 0;
  });

  if (minExisting > 0 && isSupabaseEnabled()) {
    const db = requireDb();
    // One page scan beats 384 round-trips for resume checks.
    const have = Object.create(null);
    let from = 0;
    const page = 1000;
    for (;;) {
      const { data, error } = await db
        .from('grammar_questions')
        .select('node_id')
        .eq('active', true)
        .like('node_id', 'G%')
        .range(from, from + page - 1);
      if (error) throw new Error(error.message);
      const rows = data || [];
      rows.forEach(function (r) {
        if (!r.node_id) return;
        have[r.node_id] = (have[r.node_id] || 0) + 1;
      });
      if (rows.length < page) break;
      from += page;
    }
    const filtered = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const count = have[node.node_id] || 0;
      if (count >= minExisting) {
        if (typeof options.onProgress === 'function') {
          options.onProgress({
            phase: 'skip',
            grade: node.grade_level,
            topic: node.node_id,
            count: count,
            index: i + 1,
            total: nodes.length
          });
        }
        continue;
      }
      filtered.push(node);
    }
    nodes = filtered;
  }

  const results = [];
  let total = 0;

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (typeof options.onProgress === 'function') {
      options.onProgress({
        phase: 'start',
        grade: node.grade_level,
        topic: node.node_id,
        index: i + 1,
        total: nodes.length
      });
    }
    try {
      const r = await generateAndPersistNode(node.node_id, perNode);
      results.push(r);
      if (r.ok) total += r.count;
      if (typeof options.onProgress === 'function') {
        options.onProgress({
          phase: 'done',
          grade: node.grade_level,
          topic: node.node_id,
          result: r
        });
      }
    } catch (e) {
      const fail = {
        ok: false,
        gradeLevel: node.grade_level,
        topic: node.node_id,
        error: e.message || String(e)
      };
      results.push(fail);
      if (typeof options.onProgress === 'function') {
        options.onProgress({
          phase: 'error',
          grade: node.grade_level,
          topic: node.node_id,
          result: fail
        });
      }
    }
    await new Promise(function (resolve) { setTimeout(resolve, 600); });
  }

  return { ok: true, totalUpserted: total, batches: results, nodeCount: nodes.length };
}

module.exports = {
  SPIRAL_TOPICS,
  GRADE_TOPICS,
  spiralStage,
  typesForGrade,
  typesForStage,
  sessionMixForStage,
  playModeForType,
  generateBatch,
  generateBatchForNode,
  generateAndPersist,
  generateAndPersistNode,
  generateFullBank,
  normalizeQuestion,
  deriveTokenIndices,
  upsertConceptCard,
  upsertNodeConceptCard,
  upsertQuestions,
  getNode,
  listNodes
};
