/**
 * TNT Dice Challenge — novel PDF library + Claude question generation for Class Tools.
 */
const { getSupabase, isSupabaseEnabled } = require('./supabaseClient');
const { askClaude, isClaudeConfigured, teacherClaudeOptions } = require('./claudeService');

const MAX_SOURCE_CHARS = 700000;
const MAX_PROMPT_CHARS = 120000;
const VALID_FOCUS = [
  'Vocab',
  'Theme',
  'Conflict',
  'Character',
  'Figurative Language',
  'Custom'
];
const VALID_DIFFICULTY = ['Easy', 'Medium', 'Hard'];
const VALID_QTYPE = ['mc', 'short'];

function requireDb() {
  if (!isSupabaseEnabled()) throw new Error('TNT Dice requires Supabase.');
  return getSupabase();
}

function cleanStr(v, max) {
  const s = String(v == null ? '' : v).trim();
  return max ? s.slice(0, max) : s;
}

function newId(classId) {
  return 'TNT_' + String(classId || '').trim() + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

async function extractPdfText(buffer) {
  const pdfParse = require('pdf-parse');
  const data = await pdfParse(buffer);
  return String((data && data.text) || '').replace(/\r\n/g, '\n').trim();
}

function mapSourceRow(r, includeText) {
  const out = {
    id: r.id,
    classId: r.class_id,
    title: r.title || '',
    fileName: r.file_name || '',
    charCount: Number(r.char_count) || 0,
    createdAt: r.created_at || null
  };
  if (includeText) out.extractedText = r.extracted_text || '';
  return out;
}

async function uploadSource({ classId, title, fileName, buffer }) {
  const db = requireDb();
  classId = cleanStr(classId);
  if (!classId) throw new Error('classId is required.');
  if (!buffer || !buffer.length) throw new Error('Upload a PDF file.');

  let text = '';
  try {
    text = await extractPdfText(buffer);
  } catch (e) {
    throw new Error('Could not read that PDF. Is it a valid, non-encrypted PDF? (' + (e.message || e) + ')');
  }
  if (!text) throw new Error('No text could be extracted from that PDF (it may be scanned images only).');
  if (text.length > MAX_SOURCE_CHARS) text = text.slice(0, MAX_SOURCE_CHARS);

  const niceTitle = cleanStr(title, 120) ||
    cleanStr(fileName, 120).replace(/\.pdf$/i, '') ||
    'Novel';

  const row = {
    id: newId(classId),
    class_id: classId,
    title: niceTitle,
    file_name: cleanStr(fileName, 200) || 'upload.pdf',
    char_count: text.length,
    extracted_text: text
  };
  const { error } = await db.from('tnt_sources').insert(row);
  if (error) throw new Error(error.message || 'Could not save the uploaded file.');
  return mapSourceRow(row, false);
}

async function listSources(classId) {
  const db = requireDb();
  classId = cleanStr(classId);
  if (!classId) throw new Error('classId is required.');
  const { data, error } = await db
    .from('tnt_sources')
    .select('id, class_id, title, file_name, char_count, created_at')
    .eq('class_id', classId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message || 'Could not load novels.');
  return (data || []).map(function (r) { return mapSourceRow(r, false); });
}

async function getSource(sourceId, opts) {
  const db = requireDb();
  sourceId = cleanStr(sourceId);
  if (!sourceId) throw new Error('sourceId is required.');
  const { data, error } = await db
    .from('tnt_sources')
    .select('*')
    .eq('id', sourceId)
    .maybeSingle();
  if (error) throw new Error(error.message || 'Could not load novel.');
  if (!data) throw new Error('Novel not found.');
  return mapSourceRow(data, !!(opts && opts.includeText));
}

async function deleteSource(sourceId, classId) {
  const db = requireDb();
  sourceId = cleanStr(sourceId);
  classId = cleanStr(classId);
  if (!sourceId) throw new Error('sourceId is required.');
  let q = db.from('tnt_sources').delete().eq('id', sourceId);
  if (classId) q = q.eq('class_id', classId);
  const { error } = await q;
  if (error) throw new Error(error.message || 'Could not delete novel.');
  return { ok: true };
}

function sliceForChapters(text, chapters) {
  const raw = String(text || '');
  const hint = cleanStr(chapters, 120);
  if (!hint || !raw) return raw.slice(0, MAX_PROMPT_CHARS);

  // Prefer a window around chapter markers when the teacher names chapters.
  const lower = raw.toLowerCase();
  const nums = String(hint).match(/\d+/g) || [];
  let start = 0;
  if (nums.length) {
    const needle = 'chapter ' + nums[0];
    const idx = lower.indexOf(needle);
    if (idx >= 0) start = Math.max(0, idx - 200);
  }
  return raw.slice(start, start + MAX_PROMPT_CHARS);
}

function parseQuestionsJson(answer) {
  let text = String(answer || '').trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error('Claude did not return a question list.');
  return parsed;
}

function normalizeQuestion(q, i, meta) {
  const choices = Array.isArray(q.choices)
    ? q.choices.map(function (c) { return cleanStr(c, 200); }).filter(Boolean).slice(0, 6)
    : [];
  return {
    id: 'Q' + (i + 1) + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    focus: cleanStr(q.focus || meta.focus, 40),
    grade: meta.grade,
    difficulty: meta.difficulty,
    chapter: cleanStr(q.chapter || meta.chapters, 80),
    prompt: cleanStr(q.prompt || q.question, 600),
    choices: choices,
    answer: cleanStr(q.answer, 200),
    explanation: cleanStr(q.explanation, 400)
  };
}

async function generateQuestions(opts) {
  opts = opts || {};
  if (!isClaudeConfigured()) throw new Error('Claude is not configured on the server.');

  const source = await getSource(opts.sourceId, { includeText: true });
  if (opts.classId && source.classId !== cleanStr(opts.classId)) {
    throw new Error('That novel is not in this class library.');
  }

  const focus = VALID_FOCUS.indexOf(opts.focus) >= 0 ? opts.focus : 'Theme';
  const customFocus = cleanStr(opts.customFocus, 120);
  const focusLabel = focus === 'Custom' && customFocus ? customFocus : focus;
  const difficulty = VALID_DIFFICULTY.indexOf(opts.difficulty) >= 0 ? opts.difficulty : 'Medium';
  const grade = Math.min(12, Math.max(1, parseInt(opts.grade, 10) || 5));
  const count = Math.min(20, Math.max(1, parseInt(opts.count, 10) || 8));
  const questionType = VALID_QTYPE.indexOf(opts.questionType) >= 0 ? opts.questionType : 'mc';
  const chapters = cleanStr(opts.chapters, 120) || 'any relevant chapters';

  const excerpt = sliceForChapters(source.extractedText, chapters);
  if (!excerpt || excerpt.length < 80) {
    throw new Error('Not enough text in that novel to make questions.');
  }

  const formatHint = questionType === 'short'
    ? 'Use short-answer questions (no choices array, or empty choices). answer = expected key words.'
    : 'Use multiple-choice with exactly 4 choices. answer must match one choice exactly.';

  const prompt =
    'You are writing classroom quiz questions for an ESL novel-study game (grades ' + grade +
    ', difficulty ' + difficulty + ').\n' +
    'Novel title: ' + (source.title || source.fileName) + '\n' +
    'Chapter focus: ' + chapters + '\n' +
    'Literary focus: ' + focusLabel + '\n' +
    'Make exactly ' + count + ' questions.\n' +
    formatHint + '\n' +
    'Rules:\n' +
    '- Use ONLY the novel text below. Do not invent plot that is not supported.\n' +
    '- English suitable for ESL students at the given grade and difficulty.\n' +
    '- Each question needs: prompt, choices (if MC), answer, explanation, chapter (best guess), focus.\n' +
    '- Return ONLY a JSON array. No markdown outside JSON.\n\n' +
    'NOVEL TEXT:\n' + excerpt;

  const claudeOpts = Object.assign({}, teacherClaudeOptions(), {
    maxOutputTokens: 4500,
    temperature: 0.4,
    timeoutMs: 90000
  });
  const result = await askClaude(prompt, [], claudeOpts);
  if (!result.ok) throw new Error(result.error || 'Claude could not generate questions.');

  let raw;
  try {
    raw = parseQuestionsJson(result.answer);
  } catch (e) {
    throw new Error('Could not parse Claude questions. Try again.');
  }

  const meta = { focus: focusLabel, grade: grade, difficulty: difficulty, chapters: chapters };
  const questions = raw
    .map(function (q, i) { return normalizeQuestion(q, i, meta); })
    .filter(function (q) { return q.prompt && q.answer; })
    .slice(0, count);

  if (!questions.length) throw new Error('Claude returned no usable questions.');
  return {
    sourceId: source.id,
    title: source.title,
    focus: focusLabel,
    grade: grade,
    difficulty: difficulty,
    chapters: chapters,
    questions: questions
  };
}

function newDeckId(classId) {
  return 'TNTD_' + String(classId || '').trim() + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

function newBankId(classId) {
  return 'TNTB_' + String(classId || '').trim() + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

function newCatId(classId) {
  return 'TNTC_' + String(classId || '').trim() + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

function normalizeQuestionList(questions) {
  const list = Array.isArray(questions) ? questions : [];
  return list.map(function (q, i) {
    return {
      id: cleanStr(q.id, 80) || ('Q' + (i + 1)),
      focus: cleanStr(q.focus, 40),
      grade: q.grade == null ? null : Number(q.grade),
      difficulty: cleanStr(q.difficulty, 20),
      chapter: cleanStr(q.chapter, 80),
      prompt: cleanStr(q.prompt || q.question, 600),
      choices: Array.isArray(q.choices)
        ? q.choices.map(function (c) { return cleanStr(c, 200); }).filter(Boolean).slice(0, 6)
        : [],
      answer: cleanStr(q.answer, 200),
      explanation: cleanStr(q.explanation, 400)
    };
  }).filter(function (q) { return q.prompt; });
}

function mapDeckRow(r, includeQuestions) {
  const out = {
    id: r.id,
    classId: r.class_id,
    name: r.name || '',
    meta: r.meta && typeof r.meta === 'object' ? r.meta : {},
    questionCount: Array.isArray(r.questions) ? r.questions.length : 0,
    createdAt: r.created_at || null,
    updatedAt: r.updated_at || null
  };
  if (includeQuestions) out.questions = Array.isArray(r.questions) ? r.questions : [];
  return out;
}

async function listDecks(classId) {
  const db = requireDb();
  classId = cleanStr(classId);
  if (!classId) throw new Error('classId is required.');
  const { data, error } = await db
    .from('tnt_decks')
    .select('id, class_id, name, meta, questions, created_at, updated_at')
    .eq('class_id', classId)
    .order('updated_at', { ascending: false });
  if (error) throw new Error(error.message || 'Could not load decks.');
  return (data || []).map(function (r) { return mapDeckRow(r, false); });
}

async function getDeck(deckId, classId) {
  const db = requireDb();
  deckId = cleanStr(deckId);
  if (!deckId) throw new Error('deckId is required.');
  let q = db.from('tnt_decks').select('*').eq('id', deckId);
  if (classId) q = q.eq('class_id', cleanStr(classId));
  const { data, error } = await q.maybeSingle();
  if (error) throw new Error(error.message || 'Could not load deck.');
  if (!data) throw new Error('Deck not found.');
  return mapDeckRow(data, true);
}

async function saveDeck({ classId, name, meta, questions, deckId }) {
  const db = requireDb();
  classId = cleanStr(classId);
  name = cleanStr(name, 120);
  if (!classId) throw new Error('classId is required.');
  if (!name) throw new Error('Deck name is required.');
  const list = normalizeQuestionList(questions);
  if (!list.length) throw new Error('Add at least one question to the deck.');
  const now = new Date().toISOString();
  const id = cleanStr(deckId, 80) || newDeckId(classId);
  const row = {
    id: id,
    class_id: classId,
    name: name,
    meta: meta && typeof meta === 'object' ? meta : {},
    questions: list,
    updated_at: now
  };
  if (!deckId) row.created_at = now;
  const { error } = await db.from('tnt_decks').upsert(row, { onConflict: 'id' });
  if (error) throw new Error(error.message || 'Could not save deck.');
  return mapDeckRow(row, true);
}

async function deleteDeck(deckId, classId) {
  const db = requireDb();
  deckId = cleanStr(deckId);
  classId = cleanStr(classId);
  if (!deckId) throw new Error('deckId is required.');
  let q = db.from('tnt_decks').delete().eq('id', deckId);
  if (classId) q = q.eq('class_id', classId);
  const { error } = await q;
  if (error) throw new Error(error.message || 'Could not delete deck.');
  return { ok: true };
}

async function listCategories(classId) {
  const db = requireDb();
  classId = cleanStr(classId);
  if (!classId) throw new Error('classId is required.');
  const { data, error } = await db
    .from('tnt_bank_categories')
    .select('id, class_id, name, created_at')
    .eq('class_id', classId)
    .order('name');
  if (error) throw new Error(error.message || 'Could not load categories.');
  return (data || []).map(function (r) {
    return { id: r.id, classId: r.class_id, name: r.name, createdAt: r.created_at };
  });
}

async function ensureCategory(classId, name) {
  const db = requireDb();
  classId = cleanStr(classId);
  name = cleanStr(name, 80);
  if (!classId) throw new Error('classId is required.');
  if (!name) throw new Error('Category name is required.');
  const existing = await listCategories(classId);
  const hit = existing.find(function (c) {
    return String(c.name).toLowerCase() === name.toLowerCase();
  });
  if (hit) return hit;
  const row = { id: newCatId(classId), class_id: classId, name: name };
  const { error } = await db.from('tnt_bank_categories').insert(row);
  if (error) {
    // race: unique constraint — reload
    const again = await listCategories(classId);
    const found = again.find(function (c) {
      return String(c.name).toLowerCase() === name.toLowerCase();
    });
    if (found) return found;
    throw new Error(error.message || 'Could not create category.');
  }
  return { id: row.id, classId: classId, name: name };
}

async function createCategory(classId, name) {
  return ensureCategory(classId, name);
}

async function deleteCategory(categoryId, classId) {
  const db = requireDb();
  categoryId = cleanStr(categoryId);
  classId = cleanStr(classId);
  if (!categoryId) throw new Error('categoryId is required.');
  let q = db.from('tnt_bank_categories').delete().eq('id', categoryId);
  if (classId) q = q.eq('class_id', classId);
  const { error } = await q;
  if (error) throw new Error(error.message || 'Could not delete category.');
  return { ok: true };
}

function mapBankQuestion(r) {
  return {
    id: r.id,
    classId: r.class_id,
    categoryId: r.category_id || null,
    categoryName: r.category_name || '',
    prompt: r.prompt || '',
    choices: Array.isArray(r.choices) ? r.choices : [],
    answer: r.answer || '',
    explanation: r.explanation || '',
    focus: r.focus || '',
    grade: r.grade,
    difficulty: r.difficulty || '',
    chapter: r.chapter || '',
    sourceTitle: r.source_title || '',
    createdAt: r.created_at || null
  };
}

async function listBankQuestions(classId, categoryId) {
  const db = requireDb();
  classId = cleanStr(classId);
  if (!classId) throw new Error('classId is required.');
  let q = db
    .from('tnt_bank_questions')
    .select('*')
    .eq('class_id', classId)
    .order('created_at', { ascending: false });
  if (categoryId) q = q.eq('category_id', cleanStr(categoryId));
  const { data, error } = await q;
  if (error) throw new Error(error.message || 'Could not load question bank.');
  return (data || []).map(mapBankQuestion);
}

async function saveBankQuestions({ classId, categoryName, questions, sourceTitle }) {
  const db = requireDb();
  classId = cleanStr(classId);
  if (!classId) throw new Error('classId is required.');
  const cat = await ensureCategory(classId, categoryName || 'General');
  const list = normalizeQuestionList(questions);
  if (!list.length) throw new Error('No questions to save.');
  const rows = list.map(function (q) {
    return {
      id: newBankId(classId),
      class_id: classId,
      category_id: cat.id,
      category_name: cat.name,
      prompt: q.prompt,
      choices: q.choices,
      answer: q.answer,
      explanation: q.explanation,
      focus: q.focus,
      grade: q.grade,
      difficulty: q.difficulty,
      chapter: q.chapter,
      source_title: cleanStr(sourceTitle, 120)
    };
  });
  const { error } = await db.from('tnt_bank_questions').insert(rows);
  if (error) throw new Error(error.message || 'Could not save to question bank.');
  return { ok: true, saved: rows.length, category: cat };
}

async function deleteBankQuestion(questionId, classId) {
  const db = requireDb();
  questionId = cleanStr(questionId);
  classId = cleanStr(classId);
  if (!questionId) throw new Error('questionId is required.');
  let q = db.from('tnt_bank_questions').delete().eq('id', questionId);
  if (classId) q = q.eq('class_id', classId);
  const { error } = await q;
  if (error) throw new Error(error.message || 'Could not delete question.');
  return { ok: true };
}

async function buildDeckFromBank({ classId, name, questionIds, meta }) {
  const db = requireDb();
  classId = cleanStr(classId);
  name = cleanStr(name, 120);
  if (!classId) throw new Error('classId is required.');
  if (!name) throw new Error('Deck name is required.');
  const ids = Array.isArray(questionIds) ? questionIds.map(function (x) { return cleanStr(x, 80); }).filter(Boolean) : [];
  if (!ids.length) throw new Error('Pick at least one bank question.');
  const { data, error } = await db
    .from('tnt_bank_questions')
    .select('*')
    .eq('class_id', classId)
    .in('id', ids);
  if (error) throw new Error(error.message || 'Could not load bank questions.');
  const byId = {};
  (data || []).forEach(function (r) { byId[r.id] = mapBankQuestion(r); });
  const questions = ids.map(function (id) { return byId[id]; }).filter(Boolean).map(function (q) {
    return {
      id: q.id,
      focus: q.focus,
      grade: q.grade,
      difficulty: q.difficulty,
      chapter: q.chapter,
      prompt: q.prompt,
      choices: q.choices,
      answer: q.answer,
      explanation: q.explanation
    };
  });
  return saveDeck({
    classId: classId,
    name: name,
    meta: Object.assign({ fromBank: true }, meta || {}),
    questions: questions
  });
}

module.exports = {
  uploadSource,
  listSources,
  getSource,
  deleteSource,
  generateQuestions,
  listDecks,
  getDeck,
  saveDeck,
  deleteDeck,
  listCategories,
  createCategory,
  deleteCategory,
  listBankQuestions,
  saveBankQuestions,
  deleteBankQuestion,
  buildDeckFromBank
};
