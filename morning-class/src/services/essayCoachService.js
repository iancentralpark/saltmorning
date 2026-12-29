'use strict';

const { askGemini, preferredProvider, formatGeminiClientError } = require('./geminiService');

const CATEGORIES = ['meaning', 'logic', 'naturalness', 'grammar'];
const LEVELS = {
  elementary_basic: 'Elementary Basic: use very short sentences and common words.',
  elementary_upper: 'Elementary Upper: use clear, short English a strong elementary writer can follow.',
  middle_high: 'Middle-High Advanced: you may use slightly richer vocabulary, still in plain English.'
};

function wordCount(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

function locateQuote(body, quote) {
  const source = String(body || '');
  const needle = String(quote || '').trim();
  if (!needle) return null;
  const start = source.indexOf(needle);
  if (start < 0) return null;
  return { start, end: start + needle.length };
}

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (_) { /* continue */ }
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch (_) { return null; }
}

function looksLikeRewrite(hint, quote) {
  const h = String(hint || '');
  if (/\b(correct(ed)? (sentence|version)|rewrite|change it to|write this instead)\b/i.test(h)) return true;
  const quoted = h.match(/"([^"]{24,})"/g) || [];
  return quoted.some((chunk) => {
    const inner = chunk.slice(1, -1);
    return inner && inner !== quote && wordCount(inner) >= 6;
  });
}

function sanitizeComment(raw, essayText) {
  const category = CATEGORIES.includes(String(raw && raw.category || ''))
    ? String(raw.category)
    : '';
  const quote = String(raw && raw.quote || '').trim().slice(0, 240);
  const hint = String(raw && raw.hint || '').trim().slice(0, 320);
  if (!category || !hint) return null;
  if (looksLikeRewrite(hint, quote)) return null;
  const loc = quote ? locateQuote(essayText, quote) : null;
  if (quote && !loc) return null;
  const errorCode = String(raw && (raw.errorCode || raw.error_code) || '')
    .toUpperCase()
    .replace(/[^A-Z/]/g, '')
    .slice(0, 6);
  return {
    category,
    quote,
    start: loc ? loc.start : null,
    end: loc ? loc.end : null,
    hint,
    teacherNote: String(raw && (raw.teacherNote || raw.teacher_note) || '').trim().slice(0, 280),
    errorCode: category === 'grammar' ? errorCode : ''
  };
}

function sanitizeComments(list, essayText) {
  const out = [];
  const seen = new Set();
  (Array.isArray(list) ? list : []).forEach((raw) => {
    const clean = sanitizeComment(raw, essayText);
    if (!clean) return;
    const key = clean.category + '|' + clean.quote + '|' + clean.hint;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  });
  return out.slice(0, 12);
}

function levelInstruction(level) {
  return LEVELS[level] || LEVELS.elementary_upper;
}

async function generateCoachingComments({ prompt, writingLevel, essayText }) {
  const essay = String(essayText || '').trim();
  if (wordCount(essay) < 20) {
    const err = new Error('The essay is too short for coaching comments.');
    err.statusCode = 400;
    throw err;
  }
  if (!preferredProvider()) {
    const err = new Error('AI is not configured.');
    err.statusCode = 503;
    throw err;
  }

  const systemInstruction =
    'You are an English writing coach for ESL students. ' +
    'Return JSON only. Coach the student; never rewrite the essay or give the corrected sentence. ' +
    'Student-facing hints must be in English. Do not mention Korean in the hint. ' +
    'A teacherNote may mention first-language transfer for the teacher only. ' +
    levelInstruction(writingLevel);

  const userPrompt =
    'Essay prompt:\n' + String(prompt || '').trim() + '\n\n' +
    'Student essay:\n' + essay + '\n\n' +
    'Return this JSON shape:\n' +
    '{"comments":[{"category":"meaning|logic|naturalness|grammar","quote":"exact words copied from the essay","hint":"student coaching hint or question","teacherNote":"optional teacher-only note","errorCode":"T|SV|A|P|"}]}\n' +
    'Rules:\n' +
    '- meaning: the intended idea is unclear. Ask a clarifying question.\n' +
    '- logic: off-topic or thin. Ask why or ask for one specific example.\n' +
    '- naturalness: understandable but unnatural. Give the nuance and 1-2 collocation hints, not a full replacement sentence.\n' +
    '- grammar: local grammar or punctuation. Use errorCode T, SV, A, or P and a short hint.\n' +
    '- quote must be copied exactly from the student essay.\n' +
    '- 6 to 12 comments. Prefer the most useful problems.\n' +
    '- Do not include a revised sentence, model paragraph, or full correction.';

  try {
    const result = await askGemini(userPrompt, {
      systemInstruction,
      temperature: 0.3,
      maxOutputTokens: 4000,
      timeoutMs: 90000,
      responseMimeType: 'application/json',
      jsonThinking: 'off'
    });
    const text = (result && (result.answer || result.text)) || result;
    const parsed = extractJson(text);
    const comments = sanitizeComments(parsed && parsed.comments, essay);
    if (!comments.length) {
      const err = new Error('AI did not return usable coaching comments.');
      err.statusCode = 502;
      throw err;
    }
    return comments;
  } catch (e) {
    if (e.statusCode) throw e;
    const err = new Error(formatGeminiClientError(e) || e.message || 'Could not draft coaching comments.');
    err.statusCode = 502;
    throw err;
  }
}

module.exports = {
  CATEGORIES,
  LEVELS,
  wordCount,
  locateQuote,
  sanitizeComment,
  sanitizeComments,
  generateCoachingComments
};
