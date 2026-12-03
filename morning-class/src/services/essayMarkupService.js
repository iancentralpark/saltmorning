'use strict';

const {
  askGemini,
  isClaudeConfigured,
  hasGeminiKey,
  isGeminiConfigured
} = require('./geminiService');
const { isVisionConfigured, runVisionOcr } = require('./visionOcrService');

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const GRADES = new Set([3, 4, 5, 6, 7, 8]);
const RUBRICS = new Set([
  'Grammar',
  'Spelling',
  'Punctuation',
  'Word Choice',
  'Sentence Structure',
  'PEEL Structure'
]);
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

function filterIndicesForPage(rawIdxs, wordCount) {
  return Array.from(new Set(
    (rawIdxs || [])
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 0 && n < wordCount)
  )).sort((x, y) => x - y);
}

/** Resolve Claude's page field: 0-based, 1-based, or infer from word indices. Never dump unknowns onto page 0. */
function resolveAnnotationPage(rawPage, rawIdxs, counts) {
  const pageCount = counts.length;
  let page = Number(rawPage);
  if (Number.isInteger(page) && page >= 0 && page < pageCount) {
    const idxs = filterIndicesForPage(rawIdxs, counts[page] || 0);
    if (idxs.length) return { page: page, idxs: idxs };
  }
  // 1-based page numbers (common model slip): page 1..N
  if (Number.isInteger(page) && page >= 1 && page <= pageCount) {
    const zero = page - 1;
    const idxs = filterIndicesForPage(rawIdxs, counts[zero] || 0);
    if (idxs.length) return { page: zero, idxs: idxs };
  }
  // Infer: exactly one page accepts all indices
  const fits = [];
  for (let p = 0; p < pageCount; p++) {
    const idxs = filterIndicesForPage(rawIdxs, counts[p] || 0);
    if (idxs.length && idxs.length === (rawIdxs || []).filter((n) => Number.isInteger(Number(n))).length) {
      fits.push({ page: p, idxs: idxs });
    }
  }
  if (fits.length === 1) return fits[0];
  // Partial fit: prefer the page that keeps the most indices, if unique max
  let best = null;
  let tie = false;
  for (let p = 0; p < pageCount; p++) {
    const idxs = filterIndicesForPage(rawIdxs, counts[p] || 0);
    if (!idxs.length) continue;
    if (!best || idxs.length > best.idxs.length) {
      best = { page: p, idxs: idxs };
      tie = false;
    } else if (idxs.length === best.idxs.length) {
      tie = true;
    }
  }
  if (best && !tie) return best;
  return null;
}

function normToken(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9']/g, '');
}

function tokenizePhrase(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\w']+/g, ' ')
    .trim()
    .split(/\s+/)
    .map(normToken)
    .filter(Boolean);
}

function tokensMatch(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  // Soft: allow one-char OCR slip on longer words
  if (a.length >= 5 && b.length >= 5 && Math.abs(a.length - b.length) <= 1) {
    let diff = 0;
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) diff += 1;
    diff += Math.abs(a.length - b.length);
    return diff <= 1;
  }
  return false;
}

/** Locate consecutive OCR words matching a phrase. Returns index array or null. */
function findPhraseIndices(pageWords, phrase) {
  const needle = tokenizePhrase(phrase);
  if (!needle.length || !Array.isArray(pageWords) || !pageWords.length) return null;
  const hay = pageWords.map((w) => normToken(w && w.text));
  for (let i = 0; i <= hay.length - needle.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) {
      if (!tokensMatch(hay[i + j], needle[j])) { ok = false; break; }
    }
    if (ok) {
      const idxs = [];
      for (let k = 0; k < needle.length; k++) idxs.push(i + k);
      return idxs;
    }
  }
  return null;
}

/**
 * Convert Claude original→revised edit pairs into on-page strike annotations
 * by locating the original phrase in OCR words (no word-index guessing by the model).
 */
function annotationsFromEdits(edits, pages) {
  const out = [];
  const warnings = [];
  (Array.isArray(edits) ? edits : []).forEach((ed, i) => {
    if (!ed || typeof ed !== 'object') return;
    const original = String(ed.original || ed.from || ed.source || '').trim();
    const revised = String(ed.revised || ed.to || ed.correction || ed.above_text || '').trim();
    if (!original || !revised) return;
    if (normToken(original) === normToken(revised)) return;
    let page = ed.page != null ? Number(ed.page) : 0;
    if (!Number.isInteger(page) || page < 0 || page >= pages.length) page = 0;
    let idxs = findPhraseIndices((pages[page] && pages[page].words) || [], original);
    // If not on the declared page, search other pages once.
    if (!idxs) {
      for (let p = 0; p < pages.length; p++) {
        if (p === page) continue;
        const hit = findPhraseIndices((pages[p] && pages[p].words) || [], original);
        if (hit) { idxs = hit; page = p; break; }
      }
    }
    if (!idxs) {
      warnings.push('Could not locate edit on page: “' + original.slice(0, 40) + '”');
      return;
    }
    let errorType = String(ed.error_type || ed.errorType || 'word_choice').toLowerCase();
    let code = String(ed.code || 'awk').toLowerCase();
    if (errorType === 'awkward' || errorType === 'expression' || errorType === 'style') errorType = 'word_choice';
    if (code === 'awkward') code = 'awk';
    if (!ERROR_TYPES.has(errorType)) errorType = 'word_choice';
    if (!CODES.has(code)) code = 'awk';
    const ann = {
      id: 'ann' + out.length,
      page: page,
      target_word_indices: idxs,
      error_type: errorType,
      code: code,
      correction: revised.slice(0, 120),
      above_text: revised.slice(0, 120),
      explanation: String(ed.explanation || '').trim().slice(0, 500),
      strike: true,
      hidden: false,
      _from_edit: true
    };
    if (isLowValueMark(ann, (pages[page] && pages[page].words) || [])) return;
    out.push(ann);
  });
  return { annotations: out, warnings: warnings };
}

function targetPhrase(pageWords, idxs) {
  return (idxs || []).map((i) => {
    const w = pageWords && pageWords[i];
    return w && w.text != null ? String(w.text) : '';
  }).filter(Boolean).join(' ').trim();
}

/** Drop marks that waste a teacher's time (same-word "sp", book-title caps, empty fixes, etc.). */
function isLowValueMark(ann, pageWords) {
  const phrase = targetPhrase(pageWords, ann.target_word_indices);
  const phraseN = normToken(phrase);
  const corr = String(ann.correction || '').trim();
  const corrN = normToken(corr);
  const code = ann.code;

  if (!ann.target_word_indices.length) return true;
  if (code === 'del') return false;
  if (code !== '^' && !corr) return true;

  // Spelling that "corrects" to the same word (or empty change)
  if (code === 'sp' && phraseN && corrN && phraseN === corrN) return true;
  if (code === 'sp' && !corrN) return true;

  // Giant capitalization marks on titles / long spans
  if (code === 'cap' && ann.target_word_indices.length > 3) return true;
  if (code === 'cap' && phraseN.length > 28) return true;
  // AD / BC / am / pm / roman-ish era tags
  if (code === 'cap' && /^(ad|bc|bce|ce|am|pm)$/i.test(phraseN)) return true;

  // Grammar/tense that replaces a word with itself
  if ((code === 't' || code === 'wc') && phraseN && corrN && phraseN === corrN) return true;

  // awk/wc with a novel-length correction — keep but callers should truncate display;
  // drop only if correction is identical to phrase
  if ((code === 'awk' || code === 'wc') && phraseN && corrN && phraseN === corrN) return true;

  return false;
}

function normalizeGrade(parsed, pagesOrCounts) {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Grading returned no usable JSON.');
  }
  let pages = [];
  let counts = [];
  if (Array.isArray(pagesOrCounts) && pagesOrCounts.length && typeof pagesOrCounts[0] === 'object' && pagesOrCounts[0] && Array.isArray(pagesOrCounts[0].words)) {
    pages = pagesOrCounts;
    counts = pages.map((p) => (p.words || []).length);
  } else {
    counts = Array.isArray(pagesOrCounts) ? pagesOrCounts : [Number(pagesOrCounts) || 0];
    pages = counts.map((n) => ({ words: Array.from({ length: n }, () => ({ text: '' })) }));
  }
  const pageCount = Math.max(1, counts.length);
  const overall = String(parsed.overall_feedback || parsed.overallFeedback || '').trim().slice(0, 4000);
  const structure = String(
    parsed.structure_feedback
    || parsed.structureFeedback
    || parsed.peel_feedback
    || parsed.peelFeedback
    || ''
  ).trim().slice(0, 4000);
  const improved = String(parsed.improved_version || parsed.improvedVersion || parsed.revised || '').trim().slice(0, 12000);
  const originalClean = String(parsed.original_clean || parsed.originalClean || parsed.original || '').trim().slice(0, 12000);
  let keyCorrections = parsed.key_corrections || parsed.keyCorrections || parsed.key_correction_points || [];
  if (!Array.isArray(keyCorrections) && typeof keyCorrections === 'string') {
    keyCorrections = keyCorrections.split(/\n+/).map((s) => s.replace(/^[-*•]\s*/, '').trim()).filter(Boolean);
  }
  keyCorrections = (Array.isArray(keyCorrections) ? keyCorrections : [])
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .slice(0, 8);
  // Preferred path: original→revised phrase edits (located against OCR text).
  const edits = parsed.edits || parsed.corrections || parsed.phrase_edits || [];
  const fromEdits = annotationsFromEdits(edits, pages);
  let annotations = fromEdits.annotations.slice();

  const rawAnn = Array.isArray(parsed.annotations) ? parsed.annotations : [];
  const dropped = [];
  const junked = [];
  const pageWarn = [];
  // Legacy index-based annotations only if edits produced nothing.
  if (!annotations.length) {
    rawAnn.forEach((a, i) => {
      if (!a || typeof a !== 'object') { dropped.push(i); return; }
      let errorType = String(a.error_type || a.errorType || '').trim().toLowerCase();
      let code = String(a.code || '').trim().toLowerCase();
      if (errorType === 'awkward' || errorType === 'expression' || errorType === 'style') errorType = 'word_choice';
      if (errorType === 'capitalization') { errorType = 'grammar'; if (!code) code = 'cap'; }
      if (code === 'awkward') code = 'awk';
      if (code === 'insert') code = '^';
      if (code === 'delete' || code === 'strike') code = 'del';
      if (!ERROR_TYPES.has(errorType) || !CODES.has(code)) { dropped.push(i); return; }
      const rawIdxs = Array.isArray(a.target_word_indices)
        ? a.target_word_indices
        : (Array.isArray(a.targetWordIndices) ? a.targetWordIndices : []);
      const rawPage = a.page != null ? a.page : (a.page_index != null ? a.page_index : (a.pageIndex != null ? a.pageIndex : null));
      const resolved = resolveAnnotationPage(rawPage, rawIdxs, counts);
      if (!resolved) { dropped.push(i); return; }
      if (pageCount > 1 && Number(rawPage) !== resolved.page && Number(rawPage) !== resolved.page + 1) {
        pageWarn.push(i);
      }
      const correction = String(a.correction || a.above_text || a.aboveText || '').trim().slice(0, 200);
      const ann = {
        id: 'ann' + annotations.length,
        page: resolved.page,
        target_word_indices: resolved.idxs,
        error_type: errorType,
        code: code,
        correction: correction,
        above_text: correction,
        explanation: String(a.explanation || '').trim().slice(0, 500),
        strike: a.strike !== false,
        hidden: false
      };
      if (isLowValueMark(ann, (pages[resolved.page] && pages[resolved.page].words) || [])) {
        junked.push(i);
        return;
      }
      annotations.push(ann);
    });
  }

  // Dedupe overlapping strikes on the same page (keep first).
  const seen = new Set();
  annotations = annotations.filter((a) => {
    const key = a.page + ':' + (a.target_word_indices || []).join(',');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  annotations.forEach((a, i) => { a.id = 'ann' + i; });

  const warnings = fromEdits.warnings.slice();
  if (dropped.length) warnings.push('Dropped ' + dropped.length + ' invalid annotation(s).');
  if (junked.length) warnings.push('Removed ' + junked.length + ' low-value mark(s) (same-word spelling, title caps, etc.).');
  if (pageWarn.length) warnings.push('Remapped ' + pageWarn.length + ' annotation(s) to the matching page.');
  const byPage = counts.map((_, p) => annotations.filter((a) => a.page === p).length);
  if (pageCount > 1 && byPage.some((n) => n === 0) && annotations.length) {
    warnings.push(
      'Marks per page: '
      + byPage.map((n, p) => 'p' + (p + 1) + '=' + n).join(', ')
      + '.'
    );
  }
  // Coverage hint when marks cluster only in the first third of a long page
  pages.forEach((p, pi) => {
    const n = (p.words || []).length;
    if (n < 40) return;
    const pageAnns = annotations.filter((a) => a.page === pi);
    if (pageAnns.length < 2) return;
    const cut = Math.floor(n * 0.45);
    const later = pageAnns.filter((a) => Math.min.apply(null, a.target_word_indices) >= cut);
    if (!later.length) {
      warnings.push('Page ' + (pi + 1) + ': marks clustered near the top — Body/lower lines may need a second pass.');
    }
  });
  return {
    overall_feedback: overall,
    structure_feedback: structure,
    improved_version: improved,
    original_clean: originalClean,
    key_corrections: keyCorrections,
    annotations: annotations,
    warnings: warnings,
    marks_per_page: byPage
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
  const wantsPeel = rubrics.some((r) => /peel|structure/i.test(r));
  const lines = [
    'You are an experienced elementary school ELA teacher specializing in grading novel-study / 5-paragraph essays written by Grade '
      + grade + ' ESL students (often Korean L1).',
    'Revise while PRESERVING the student\'s original voice, sentence rhythm, and creative ideas. Do NOT rewrite into advanced adult prose.',
    'Rubrics: ' + rubrics.join(', ') + '.',
    pageCount > 1
      ? ('MULTI-PAGE: ' + pageCount + ' pages. Each edit needs 0-based "page". Cover every page that needs fixes.')
      : 'Single page; set "page": 0 on every edit.',
    '',
    'EDITING RULES (be thorough — sparse feedback is a failure):',
    '1) Spelling & punctuation: phonetic spelling, capitalization, basic punctuation.',
    '2) Tense & mood consistency (past for novel events; consistent would in “If I were…”).',
    '3) Grammar & agreement: S-V, articles, prepositions.',
    '4) Natural phrasing (Korean→English interference) — CRITICAL:',
    '   ride a ship→take a ship; got rejections→faced rejection; Everyone did not→No one;',
    '   ram into the crowd→push through the crowd. Prefer natural collocations a Grade '
      + grade + ' student can copy.',
    '5) Logical flow & parallelism; short bridges when a detail is disconnected.',
    wantsPeel
      ? '6) PEEL notes in structure_feedback (Korean), specific to THIS essay.'
      : '6) Mention obvious structure issues in structure_feedback.',
    '',
    'ON-PAGE MARKS = "edits" array ONLY (do NOT invent OCR word indices):',
    'Each edit: { "page": 0, "original": "exact student phrase from OCR text", "revised": "short natural replacement", "code": "awk|wc|sp|t|p|cap", "explanation": "짧은 한국어 메모" }',
    '- "original" MUST be a contiguous phrase copied from the page Full text (same spelling as OCR).',
    '- "revised" = what appears ABOVE the red strike (≤ ~8 words). No codes in revised.',
    '- Prefer many short phrase edits over rewriting whole paragraphs as one edit.',
    '- Cover Intro AND Body AND Conclusion.',
    'HARD NO: same-word spelling; inventing errors; giant title capitalization spam.',
    '',
    'SIDEBAR (substantive, Korean preferred):',
    '- overall_feedback: 4–7 sentences',
    '- key_corrections: 3–5 Korean bullets with examples from THIS essay',
    '- structure_feedback: PEEL / organization',
    '- original_clean: Title / Introduction / Body / Conclusion transcription',
    '- improved_version: full revised essay; wrap changed bits in **double asterisks**',
    '',
    'JSON only:',
    '{',
    '  "overall_feedback": "...",',
    '  "structure_feedback": "...",',
    '  "key_corrections": ["...", "...", "..."],',
    '  "original_clean": "...",',
    '  "improved_version": "...",',
    '  "edits": [',
    '    { "page": 0, "original": "ride a ship", "revised": "take a ship", "code": "awk", "explanation": "배 탈 때는 take a ship" }',
    '  ]',
    '}'
  ];
  return lines.join('\n');
}

function gradeUserPayload(pages, grade, rubrics) {
  const blocks = pages.map((p, i) => {
    return [
      '--- Page ' + (i + 1) + ' (page index ' + i + ') ---',
      'Full text (use these exact words in "original" fields):',
      p.full_text || p.fullText || '',
      '',
      'Word stream (for reference only — do NOT return word indices):',
      (p.words || []).map((w) => w.text).join(' ')
    ].join('\n');
  });
  return [
    'Student essay across ' + pages.length + ' page(s):',
    '',
    blocks.join('\n\n'),
    '',
    'Grade: ' + grade + ' ESL elementary.',
    'Rubrics: ' + rubrics.join(', '),
    'Return many original→revised edits + Korean key_corrections + PEEL notes. JSON only.'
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

async function runOcrGeminiFallback(buffer, mimeType) {
  if (!hasGeminiKey()) {
    throw new Error('OCR failed: Vision unavailable and GEMINI_API_KEY is not set.');
  }
  const b64 = buffer.toString('base64');
  const parts = [
    { inlineData: { mimeType: mimeType, data: b64 } },
    { text: ocrPrompt() }
  ];
  const ai = await askGemini(parts, {
    provider: 'gemini',
    temperature: 0.1,
    maxOutputTokens: 16384,
    responseMimeType: 'application/json',
    systemInstruction: 'You extract handwritten essay text with tight per-word bounding boxes. Respond with a single JSON object only. Never invent text.',
    timeoutMs: 180000
  });
  const parsed = extractJson(ai.text || ai.answer);
  if (!parsed) throw new Error('Gemini OCR returned no usable JSON.');
  const out = normalizeOcr(parsed);
  out.model = ai.model || null;
  out.engine = 'gemini-fallback';
  out.warnings = (out.warnings || []).concat(['Used Gemini OCR fallback (Vision unavailable or empty).']);
  return out;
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

  // Preferred: Google Cloud Vision real word boxes (stable coordinates).
  if (isVisionConfigured()) {
    try {
      const visionOut = await runVisionOcr(buffer, mimeType);
      return visionOut;
    } catch (visionErr) {
      // Fall through to Gemini if Vision is enabled but fails (billing, handwriting edge cases).
      if (!hasGeminiKey()) throw visionErr;
      const fb = await runOcrGeminiFallback(buffer, mimeType);
      fb.warnings = (fb.warnings || []).concat([
        'Vision OCR failed: ' + String(visionErr.message || visionErr).slice(0, 140)
      ]);
      return fb;
    }
  }

  return runOcrGeminiFallback(buffer, mimeType);
}

async function runGrade(opts) {
  opts = opts || {};
  const grade = Number(opts.grade);
  let rubrics = Array.isArray(opts.rubrics) ? opts.rubrics.map(String) : [];
  rubrics = rubrics.filter((r) => RUBRICS.has(r));
  if (!GRADES.has(grade)) throw new Error('Choose a grade from 3 to 8.');
  if (!rubrics.length) {
    rubrics = ['Grammar', 'Spelling', 'Punctuation', 'Word Choice', 'Sentence Structure', 'PEEL Structure'];
  }
  if (!isClaudeConfigured()) {
    throw new Error('Claude is required for essay marking. Ask an admin to set ANTHROPIC_API_KEY.');
  }

  const pages = coercePages(opts);
  if (!pages.length) throw new Error('OCR words are required.');

  const ai = await askGemini(gradeUserPayload(pages, grade, rubrics), {
    provider: 'claude',
    noGeminiFallback: true,
    temperature: 0.35,
    maxOutputTokens: 16000,
    responseMimeType: 'application/json',
    systemInstruction: gradeSystem(grade, rubrics, pages.length),
    timeoutMs: 180000
  });
  const parsed = extractJson(ai.text || ai.answer);
  const out = normalizeGrade(parsed, pages);
  out.model = ai.model || null;
  out.grade = grade;
  out.rubrics = rubrics;
  out.page_count = pages.length;
  return out;
}

/** @deprecated Gemini image redraw — kept only so old clients get a clear error. */
async function runRedPenRender() {
  const err = new Error('AI image red-pen render is disabled. Marks are drawn by the browser over Vision OCR boxes.');
  err.statusCode = 410;
  throw err;
}

/** @deprecated Gemini placement pass — phrase matching replaces this. */
async function runMarkupAssist(opts) {
  opts = opts || {};
  const proposals = Array.isArray(opts.annotations) ? opts.annotations : [];
  return {
    marks: proposals.map((a, i) => ({
      id: a.id || ('ann' + i),
      target_word_indices: a.target_word_indices || [],
      above_text: String(a.correction || a.above_text || '').trim(),
      correction: String(a.correction || a.above_text || '').trim(),
      strike: true,
      error_type: a.error_type || 'word_choice',
      code: a.code || 'wc',
      explanation: a.explanation || ''
    })),
    model: null,
    warnings: ['Markup assist retired — using phrase-located edits.'],
    fallback: true,
    retired: true
  };
}

function status() {
  return {
    gemini: hasGeminiKey(),
    claude: isClaudeConfigured(),
    aiConfigured: isGeminiConfigured(),
    visionOcr: isVisionConfigured(),
    grades: [3, 4, 5, 6, 7, 8],
    rubrics: Array.from(RUBRICS),
    errorTypes: Array.from(ERROR_TYPES),
    codes: Array.from(CODES),
    multipage: true,
    markupAssist: false,
    redPenRender: false,
    redPenStyle: 'canvas_strike_above',
    ocrEngine: isVisionConfigured() ? 'google-vision' : 'gemini-fallback'
  };
}

module.exports = {
  runOcr,
  runGrade,
  runMarkupAssist,
  runRedPenRender,
  status,
  MAX_IMAGE_BYTES,
  ALLOWED_MIME,
  RUBRICS,
  GRADES,
  findPhraseIndices,
  annotationsFromEdits
};
