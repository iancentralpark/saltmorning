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
  let raw = String(text || '').trim();
  if (!raw) return null;
  // Strip UTF-8 BOM / weird wrappers models occasionally add.
  raw = raw.replace(/^\uFEFF/, '').replace(/^[\s`]*json\s*/i, '');
  const attempts = [];
  attempts.push(raw);
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) attempts.push(fenced[1].trim());
  const startObj = raw.indexOf('{');
  const endObj = raw.lastIndexOf('}');
  if (startObj >= 0 && endObj > startObj) attempts.push(raw.slice(startObj, endObj + 1));
  const startArr = raw.indexOf('[');
  const endArr = raw.lastIndexOf(']');
  if (startArr >= 0 && endArr > startArr) attempts.push(raw.slice(startArr, endArr + 1));

  for (let i = 0; i < attempts.length; i++) {
    let candidate = attempts[i];
    if (!candidate) continue;
    try { return JSON.parse(candidate); } catch (e) { /* try repairs */ }
    // Trailing commas, smart quotes
    candidate = candidate
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/,\s*([}\]])/g, '$1');
    try { return JSON.parse(candidate); } catch (e2) { /* next */ }
    // Truncated JSON (MAX_TOKENS): close open braces/brackets and retry once.
    const repaired = repairTruncatedJson(candidate);
    if (repaired && repaired !== candidate) {
      try { return JSON.parse(repaired); } catch (e3) { /* next */ }
    }
  }
  return null;
}

function repairTruncatedJson(raw) {
  let s = String(raw || '').trim();
  if (!s || (s[0] !== '{' && s[0] !== '[')) return null;
  // Drop a trailing incomplete string/value fragment after the last safe comma or colon.
  s = s.replace(/,\s*"[^"]*$/, '');
  s = s.replace(/:\s*"[^"]*$/, ': ""');
  s = s.replace(/,\s*[^,\]}]*$/, '');
  let inStr = false;
  let esc = false;
  const stack = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if (ch === '}' || ch === ']') {
      if (stack.length && stack[stack.length - 1] === ch) stack.pop();
    }
  }
  if (inStr) s += '"';
  // Remove dangling comma before we close.
  s = s.replace(/,\s*$/, '');
  while (stack.length) s += stack.pop();
  return s;
}

function clamp01k(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  // Gemini sometimes returns 0–1 floats instead of 0–1000.
  if (v >= 0 && v <= 1) return Math.max(0, Math.min(1000, Math.round(v * 1000)));
  return Math.max(0, Math.min(1000, Math.round(v)));
}

function normalizeBox(raw) {
  let arr = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw); } catch (e) {
      arr = String(raw).split(/[\s,]+/).map(Number);
    }
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    if (raw.box_2d != null) return normalizeBox(raw.box_2d);
    arr = [
      raw.ymin != null ? raw.ymin : raw.y0,
      raw.xmin != null ? raw.xmin : raw.x0,
      raw.ymax != null ? raw.ymax : raw.y1,
      raw.xmax != null ? raw.xmax : raw.x1
    ];
    // xyxy object form
    if (raw.x != null && raw.y != null && raw.width != null && raw.height != null) {
      arr = [raw.y, raw.x, Number(raw.y) + Number(raw.height), Number(raw.x) + Number(raw.width)];
    }
  }
  if (!Array.isArray(arr) || arr.length < 4) return null;
  let a0 = Number(arr[0]);
  let a1 = Number(arr[1]);
  let a2 = Number(arr[2]);
  let a3 = Number(arr[3]);
  if (![a0, a1, a2, a3].every(Number.isFinite)) return null;

  // Gemini grounding boxes are [ymin, xmin, ymax, xmax] on a 0–1000 scale.
  let ymin = clamp01k(a0);
  let xmin = clamp01k(a1);
  let ymax = clamp01k(a2);
  let xmax = clamp01k(a3);
  if (ymax < ymin) { const t = ymin; ymin = ymax; ymax = t; }
  if (xmax < xmin) { const t = xmin; xmin = xmax; xmax = t; }
  if (ymax - ymin < 1 || xmax - xmin < 1) return null;
  // Soft-clamp absurdly large "line" boxes instead of dropping the word entirely.
  if ((xmax - xmin) > 900) {
    const mid = (xmin + xmax) / 2;
    xmin = Math.max(0, mid - 60);
    xmax = Math.min(1000, mid + 60);
  }
  if ((ymax - ymin) > 200) {
    const mid = (ymin + ymax) / 2;
    ymin = Math.max(0, mid - 40);
    ymax = Math.min(1000, mid + 40);
  }
  return [ymin, xmin, ymax, xmax];
}

function coerceOcrPayload(parsed) {
  if (!parsed) return null;
  if (Array.isArray(parsed)) {
    return { full_text: '', words: parsed };
  }
  if (typeof parsed !== 'object') return null;
  if (parsed.words || parsed.full_text || parsed.fullText || parsed.text) return parsed;
  // Common wrappers
  if (parsed.result && typeof parsed.result === 'object') return coerceOcrPayload(parsed.result);
  if (parsed.data && typeof parsed.data === 'object') return coerceOcrPayload(parsed.data);
  if (parsed.ocr && typeof parsed.ocr === 'object') return coerceOcrPayload(parsed.ocr);
  if (Array.isArray(parsed.items)) return { full_text: parsed.full_text || '', words: parsed.items };
  if (Array.isArray(parsed.tokens)) return { full_text: parsed.full_text || '', words: parsed.tokens };
  return parsed;
}

function readingKey(box) {
  const midY = (box[0] + box[2]) / 2;
  const line = Math.round(midY / 28);
  return line * 10000 + box[1];
}

function normalizeOcr(parsed) {
  const payload = coerceOcrPayload(parsed);
  if (!payload || typeof payload !== 'object') {
    throw new Error('OCR returned no usable JSON.');
  }
  const fullText = String(payload.full_text || payload.fullText || payload.text || '').trim();
  const rawWords = Array.isArray(payload.words)
    ? payload.words
    : (Array.isArray(payload.tokens) ? payload.tokens : []);
  const words = [];
  let skipped = 0;
  rawWords.forEach((w) => {
    if (typeof w === 'string') {
      skipped += 1;
      return;
    }
    const text = String((w && (w.text || w.word || w.token || w.value)) || '').trim();
    if (!text) { skipped += 1; return; }
    const box = normalizeBox(w.box_2d || w.box2d || w.bbox || w.bounding_box || w.boundingBox || w.box || w);
    if (!box) { skipped += 1; return; }
    words.push({ text: text.slice(0, 80), box_2d: box });
  });
  words.sort((a, b) => readingKey(a.box_2d) - readingKey(b.box_2d));
  const indexed = words.map((w, i) => ({ index: i, text: w.text, box_2d: w.box_2d }));
  if (!indexed.length) {
    if (fullText) {
      // Last resort: keep text so grading can still run; boxes will be empty / synthetic.
      throw new Error(
        'Read the essay text but could not place word boxes. Try Re-crop so the page fills the frame, then run again.'
      );
    }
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

  const b64 = buffer.toString('base64');
  const parts = [
    { inlineData: { mimeType: mimeType, data: b64 } },
    { text: ocrPrompt() }
  ];

  async function callOnce(extra) {
    extra = extra || {};
    return askGemini(parts, Object.assign({
      provider: 'gemini',
      temperature: 0.1,
      maxOutputTokens: 16384,
      responseMimeType: 'application/json',
      systemInstruction: 'You extract handwritten essay text with tight per-word bounding boxes. Respond with a single JSON object only. Never invent text.',
      timeoutMs: 180000
    }, extra));
  }

  let ai = null;
  let raw = '';
  let parsed = null;
  let lastCallErr = null;

  try {
    ai = await callOnce();
    raw = ai.text || ai.answer || '';
    parsed = extractJson(raw);
  } catch (e) {
    lastCallErr = e;
  }

  if (!parsed) {
    // Retry without forcing MIME type — some model revisions return prose-wrapped JSON then.
    try {
      ai = await callOnce({
        responseMimeType: '',
        temperature: 0.2,
        maxOutputTokens: 16384
      });
      raw = ai.text || ai.answer || '';
      parsed = extractJson(raw);
      lastCallErr = null;
    } catch (e2) {
      lastCallErr = e2;
    }
  }

  if (!parsed) {
    const snip = String(raw || '').replace(/\s+/g, ' ').slice(0, 180);
    const detail = lastCallErr && lastCallErr.message
      ? String(lastCallErr.message).slice(0, 160)
      : '';
    throw new Error(
      'OCR returned no usable JSON.'
      + (snip ? ' Model said: “' + snip + (raw.length > 180 ? '…' : '') + '”'
        : (detail ? ' ' + detail : ' Empty or blocked model response — try again or re-crop.'))
    );
  }

  try {
    const out = normalizeOcr(parsed);
    out.model = (ai && ai.model) || null;
    return out;
  } catch (normErr) {
    // One more attempt with a simpler prompt if boxes were unusable.
    const simpleParts = [
      { inlineData: { mimeType: mimeType, data: b64 } },
      {
        text: 'Transcribe this handwritten English essay. Return JSON: '
          + '{"full_text":"...","words":[{"index":0,"text":"word","box_2d":[ymin,xmin,ymax,xmax]}]} '
          + 'with 0-1000 box_2d per word. JSON only.'
      }
    ];
    try {
      ai = await askGemini(simpleParts, {
        provider: 'gemini',
        temperature: 0.2,
        maxOutputTokens: 16384,
        responseMimeType: 'application/json',
        timeoutMs: 180000
      });
    } catch (e3) {
      throw normErr;
    }
    parsed = extractJson(ai.text || ai.answer);
    if (!parsed) throw normErr;
    const out = normalizeOcr(parsed);
    out.model = ai.model || null;
    out.warnings = (out.warnings || []).concat(['Used simplified OCR retry.']);
    return out;
  }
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
