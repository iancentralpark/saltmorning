'use strict';

const {
  askGemini,
  isClaudeConfigured,
  hasGeminiKey,
  isGeminiConfigured
} = require('./geminiService');

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const GRADES = new Set([3, 4, 5, 6, 7, 8]);
const RUBRICS = new Set(['Grammar', 'Spelling', 'Punctuation', 'Word Choice', 'Sentence Structure']);
const ERROR_TYPES = new Set(['spelling', 'grammar', 'punctuation', 'word_choice', 'insertion', 'deletion']);
const CODES = new Set(['sp', 'cap', 'p', 't', 'wc', 'awk', '^', 'del']);

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { /* fall through */ }
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch (e2) { /* fall through */ }
  }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch (e3) { /* ignore */ }
  }
  return null;
}

function clamp01k(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1000, Math.round(v)));
}

function normalizeBox(raw) {
  let arr = raw;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    arr = [raw.ymin, raw.xmin, raw.ymax, raw.xmax];
  }
  if (!Array.isArray(arr) || arr.length < 4) return null;
  let ymin = clamp01k(arr[0]);
  let xmin = clamp01k(arr[1]);
  let ymax = clamp01k(arr[2]);
  let xmax = clamp01k(arr[3]);
  if (ymax < ymin) { const t = ymin; ymin = ymax; ymax = t; }
  if (xmax < xmin) { const t = xmin; xmin = xmax; xmax = t; }
  if (ymax - ymin < 2 || xmax - xmin < 2) return null;
  // Reject "whole line" boxes that are almost the page width — usually bad OCR.
  if ((xmax - xmin) > 780 && (ymax - ymin) < 80) return null;
  if ((xmax - xmin) * (ymax - ymin) > 220000) return null;
  return [ymin, xmin, ymax, xmax];
}

function readingKey(box) {
  const midY = (box[0] + box[2]) / 2;
  const line = Math.round(midY / 28);
  return line * 10000 + box[1];
}

function normalizeOcr(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('OCR returned no usable JSON.');
  }
  const fullText = String(parsed.full_text || parsed.fullText || parsed.text || '').trim();
  const rawWords = Array.isArray(parsed.words) ? parsed.words : [];
  const words = [];
  let skipped = 0;
  rawWords.forEach((w) => {
    const text = String((w && (w.text || w.word)) || '').trim();
    if (!text) { skipped += 1; return; }
    const box = normalizeBox(w.box_2d || w.box2d || w.bbox || w.box);
    if (!box) { skipped += 1; return; }
    words.push({ text: text.slice(0, 80), box_2d: box });
  });
  words.sort((a, b) => readingKey(a.box_2d) - readingKey(b.box_2d));
  const indexed = words.map((w, i) => ({ index: i, text: w.text, box_2d: w.box_2d }));
  if (!indexed.length) {
    throw new Error('No words with coordinates were detected. Try a clearer photo or adjust the crop.');
  }
  const warnings = [];
  if (skipped) warnings.push('Skipped ' + skipped + ' word(s) without usable boxes.');
  return {
    full_text: fullText || indexed.map((w) => w.text).join(' '),
    words: indexed,
    warnings: warnings
  };
}

function normalizeGrade(parsed, pageWordCounts) {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Grading returned no usable JSON.');
  }
  const counts = Array.isArray(pageWordCounts) ? pageWordCounts : [Number(pageWordCounts) || 0];
  const pageCount = Math.max(1, counts.length);
  const overall = String(parsed.overall_feedback || parsed.overallFeedback || '').trim().slice(0, 4000);
  const improved = String(parsed.improved_version || parsed.improvedVersion || '').trim().slice(0, 12000);
  const rawAnn = Array.isArray(parsed.annotations) ? parsed.annotations : [];
  const annotations = [];
  const dropped = [];
  rawAnn.forEach((a, i) => {
    if (!a || typeof a !== 'object') { dropped.push(i); return; }
    const errorType = String(a.error_type || a.errorType || '').trim().toLowerCase();
    const code = String(a.code || '').trim().toLowerCase();
    if (!ERROR_TYPES.has(errorType) || !CODES.has(code)) { dropped.push(i); return; }
    let page = Number(a.page != null ? a.page : (a.page_index != null ? a.page_index : 0));
    if (!Number.isInteger(page) || page < 0 || page >= pageCount) page = 0;
    const wordCount = counts[page] || 0;
    let idxs = Array.isArray(a.target_word_indices)
      ? a.target_word_indices
      : (Array.isArray(a.targetWordIndices) ? a.targetWordIndices : []);
    idxs = idxs
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 0 && n < wordCount);
    idxs = Array.from(new Set(idxs)).sort((x, y) => x - y);
    if (!idxs.length) { dropped.push(i); return; }
    annotations.push({
      id: 'ann' + annotations.length,
      page: page,
      target_word_indices: idxs,
      error_type: errorType,
      code: code,
      correction: String(a.correction || '').trim().slice(0, 200),
      explanation: String(a.explanation || '').trim().slice(0, 500),
      hidden: false
    });
  });
  return {
    overall_feedback: overall,
    improved_version: improved,
    annotations: annotations,
    warnings: dropped.length ? ['Dropped ' + dropped.length + ' invalid annotation(s).'] : []
  };
}

function ocrPrompt() {
  return [
    'You are reading a student\'s handwritten English essay photo (already cropped to the page).',
    'Extract every readable word in reading order (left-to-right, top-to-bottom).',
    'Return JSON only with this shape:',
    '{',
    '  "full_text": "entire essay as plain text with spaces and newlines",',
    '  "words": [',
    '    { "index": 0, "text": "Once", "box_2d": [ymin, xmin, ymax, xmax] }',
    '  ]',
    '}',
    'Rules:',
    '- box_2d uses normalized coordinates on a 0–1000 scale: [ymin, xmin, ymax, xmax].',
    '- Boxes must be TIGHT around each individual word (ink only). Never return a box for a whole line or paragraph.',
    '- index must be sequential starting at 0.',
    '- One entry per word token. Keep punctuation glued to the nearest word when it is attached in the handwriting.',
    '- Skip drawings, page numbers, holes, and empty margins.',
    '- If a word is illegible, use "?" as the text but still include a tight box.',
    '- Do not invent words that are not on the page.',
    '- Prefer missing a faint word over inventing text or oversized boxes.'
  ].join('\n');
}

function gradeSystem(grade, rubrics, pageCount) {
  return [
    'You are an experienced Anglophone ELA teacher marking a handwritten student essay.',
    'Grade level: Grade ' + grade + '.',
    'Focus rubrics: ' + rubrics.join(', ') + '.',
    pageCount > 1 ? ('The essay has ' + pageCount + ' page image(s). Each annotation MUST include a 0-based "page" field.') : 'Single page essay; set "page": 0 on every annotation.',
    'Be encouraging but specific. Prefer fewer high-value corrections over flooding the page.',
    'For Grade 3–5 keep language simple and mark only clear errors.',
    'For Grade 6–8 you may also mark awkward phrasing and word choice.',
    'Do not mark style preferences that are already acceptable for the grade.',
    'Respond with JSON only — no markdown fences, no commentary.',
    'Schema:',
    '{',
    '  "overall_feedback": "string",',
    '  "improved_version": "fully corrected essay (all pages, in order)",',
    '  "annotations": [',
    '    {',
    '      "page": 0,',
    '      "target_word_indices": [12],',
    '      "error_type": "spelling|grammar|punctuation|word_choice|insertion|deletion",',
    '      "code": "sp|cap|p|t|wc|awk|^|del",',
    '      "correction": "replacement or inserted text",',
    '      "explanation": "brief teacher note"',
    '    }',
    '  ]',
    '}',
    'Codes: sp=spelling, cap=capitalization, p=punctuation, t=tense/agreement, wc=word choice, awk=awkward, ^=insert, del=delete.',
    'target_word_indices are local to that page\'s word list (start at 0 on every page).',
    'For insertion, point at the word AFTER which (or nearest to where) the caret should go.',
    'For deletion, target the word(s) to strike through.'
  ].join('\n');
}

function gradeUserPayload(pages, grade, rubrics) {
  const blocks = pages.map((p, i) => {
    const list = (p.words || []).map((w) => w.index + '\t' + w.text).join('\n');
    return [
      '--- Page ' + (i + 1) + ' (page index ' + i + ') ---',
      'Full text:',
      p.full_text || p.fullText || '',
      '',
      'Word index list (index \\t word):',
      list || '(empty)'
    ].join('\n');
  });
  return [
    'Student essay across ' + pages.length + ' page(s):',
    '',
    blocks.join('\n\n'),
    '',
    'Grade: ' + grade,
    'Rubrics: ' + rubrics.join(', '),
    'Return the JSON object now. Every annotation needs a correct "page" index.'
  ].join('\n');
}

function coercePages(opts) {
  if (Array.isArray(opts.pages) && opts.pages.length) {
    return opts.pages.map((p, i) => {
      const wordsIn = Array.isArray(p.words) ? p.words : [];
      const words = wordsIn.map((w, j) => ({
        index: Number.isInteger(Number(w.index)) ? Number(w.index) : j,
        text: String(w.text || '').trim().slice(0, 80)
      })).filter((w) => w.text);
      return {
        full_text: String(p.full_text || p.fullText || '').trim() || words.map((w) => w.text).join(' '),
        words: words
      };
    }).filter((p) => p.words.length);
  }
  const fullText = String(opts.fullText || opts.full_text || '').trim();
  const wordsIn = Array.isArray(opts.words) ? opts.words : [];
  const words = wordsIn.map((w, i) => ({
    index: Number.isInteger(Number(w.index)) ? Number(w.index) : i,
    text: String(w.text || '').trim().slice(0, 80)
  })).filter((w) => w.text);
  if (!fullText && !words.length) return [];
  return [{ full_text: fullText || words.map((w) => w.text).join(' '), words: words }];
}

async function runOcr(opts) {
  opts = opts || {};
  const buffer = opts.buffer;
  const mimeType = String(opts.mimeType || '').toLowerCase();
  if (!buffer || !Buffer.isBuffer(buffer) || !buffer.length) {
    throw new Error('Upload a cropped essay image.');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Image is too large (max 10MB).');
  }
  if (!ALLOWED_MIME.has(mimeType)) {
    throw new Error('Image must be JPEG, PNG, or WebP.');
  }
  if (!hasGeminiKey()) {
    throw new Error('Gemini is required for handwriting OCR. Ask an admin to set GEMINI_API_KEY.');
  }

  const parts = [
    { inlineData: { mimeType: mimeType, data: buffer.toString('base64') } },
    { text: ocrPrompt() }
  ];
  const ai = await askGemini(parts, {
    provider: 'gemini',
    temperature: 0.05,
    maxOutputTokens: 8192,
    responseMimeType: 'application/json',
    systemInstruction: 'You extract handwritten essay text with tight per-word bounding boxes. JSON only. Never invent text.',
    timeoutMs: 180000
  });
  const parsed = extractJson(ai.text || ai.answer);
  const out = normalizeOcr(parsed);
  out.model = ai.model || null;
  return out;
}

async function runGrade(opts) {
  opts = opts || {};
  const grade = Number(opts.grade);
  let rubrics = Array.isArray(opts.rubrics) ? opts.rubrics.map(String) : [];
  rubrics = rubrics.filter((r) => RUBRICS.has(r));
  if (!GRADES.has(grade)) throw new Error('Choose a grade from 3 to 8.');
  if (!rubrics.length) rubrics = ['Grammar', 'Spelling', 'Punctuation', 'Word Choice', 'Sentence Structure'];
  if (!isClaudeConfigured()) {
    throw new Error('Claude is required for essay marking. Ask an admin to set ANTHROPIC_API_KEY.');
  }

  const pages = coercePages(opts);
  if (!pages.length) throw new Error('OCR words are required.');
  const counts = pages.map((p) => p.words.length);

  const ai = await askGemini(gradeUserPayload(pages, grade, rubrics), {
    provider: 'claude',
    noGeminiFallback: true,
    temperature: 0.25,
    maxOutputTokens: 8000,
    responseMimeType: 'application/json',
    systemInstruction: gradeSystem(grade, rubrics, pages.length),
    timeoutMs: 180000
  });
  const parsed = extractJson(ai.text || ai.answer);
  const out = normalizeGrade(parsed, counts);
  out.model = ai.model || null;
  out.grade = grade;
  out.rubrics = rubrics;
  out.page_count = pages.length;
  return out;
}

function status() {
  return {
    gemini: hasGeminiKey(),
    claude: isClaudeConfigured(),
    aiConfigured: isGeminiConfigured(),
    grades: [3, 4, 5, 6, 7, 8],
    rubrics: Array.from(RUBRICS),
    errorTypes: Array.from(ERROR_TYPES),
    codes: Array.from(CODES),
    multipage: true
  };
}

module.exports = {
  runOcr,
  runGrade,
  status,
  MAX_IMAGE_BYTES,
  ALLOWED_MIME,
  RUBRICS,
  GRADES
};
