'use strict';

/**
 * Code-side filter for SAT Reading & Writing sentences.
 * A sentence is kept for the AI pass only when its structural score is at least THRESHOLD.
 * Vocabulary is ignored on purpose.
 */

const THRESHOLD = 5;

const CATEGORIES = [
  'Appositive_Insertion',
  'Nested_Clauses',
  'Inversion',
  'Ellipsis_Proverb',
  'Zero_Relative_Clash',
  'Double_Negative',
  'Concession_Contrast',
  'Counterfactual',
  'Participial_Phrase',
  'Nominalization',
  'New_Pattern'
];

const RELATIVE_RE = /\b(which|that|who|whom|whose)\b/gi;
const SUBORD_RE = /\b(although|though|whereas|notwithstanding|because|unless|despite|while)\b/gi;
const INVERSION_RE = /^(Not|Seldom|Rarely|Little|Nor|Hardly|Scarcely|Only|Never|Nowhere|Barely|No sooner|Under no|At no|On no|In no)\b/i;

function cleanText(text) {
  return String(text || '')
    .replace(/\[\[fig[^\]]*\]\]/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\\[()[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function maskAbbreviations(text) {
  return String(text || '').replace(
    /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|U\.S|U\.K|Ph\.D|No)\./gi,
    (m) => m.replace(/\./g, '∯')
  );
}

function unmask(text) {
  return String(text || '').replace(/∯/g, '.');
}

/** Split prose into sentences. Semicolons stay inside the sentence; they are a complexity signal. */
function splitSentences(text) {
  const clean = cleanText(text);
  if (!clean) return [];
  const masked = maskAbbreviations(clean);
  const parts = masked.split(/(?<=[.!?])\s+(?=["“‘']?[A-Z])/);
  const out = [];
  parts.forEach((part) => {
    const sentence = unmask(part).trim();
    if (!sentence) return;
    const words = sentence.split(/\s+/).filter(Boolean);
    if (words.length < 8) return;
    out.push(sentence);
  });
  return out;
}

function scoreSentence(sentence) {
  const text = String(sentence || '').trim();
  const words = text.split(/\s+/).filter(Boolean);
  const signals = [];
  let score = 0;
  if (words.length >= 28) {
    score += 2;
    signals.push('long_28');
  }
  if (words.length >= 38) {
    score += 2;
    signals.push('long_38');
  }
  const commas = (text.match(/,/g) || []).length;
  if (commas >= 3) {
    score += 2;
    signals.push('commas');
  }
  if (/[—–;:]/.test(text) || /\s-\s/.test(text)) {
    score += 2;
    signals.push('punct');
  }
  const rel = (text.match(RELATIVE_RE) || []).length;
  const sub = (text.match(SUBORD_RE) || []).length;
  if (rel + sub >= 2) {
    score += 3;
    signals.push('nested');
  }
  if (INVERSION_RE.test(text)) {
    score += 3;
    signals.push('inversion');
  }
  return { score: score, signals: signals, wordCount: words.length };
}

function extractCandidates(passage, stem) {
  const seen = new Set();
  const found = [];
  splitSentences(passage).concat(splitSentences(stem)).forEach((sentence) => {
    const key = sentence.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const scored = scoreSentence(sentence);
    if (scored.score < THRESHOLD) return;
    found.push({
      sentence: sentence,
      score: scored.score,
      signals: scored.signals,
      wordCount: scored.wordCount
    });
  });
  return found;
}

function normalizeForHash(sentence) {
  return String(sentence || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function isCategory(value) {
  return CATEGORIES.indexOf(String(value || '')) >= 0;
}

module.exports = {
  THRESHOLD: THRESHOLD,
  CATEGORIES: CATEGORIES,
  cleanText: cleanText,
  splitSentences: splitSentences,
  scoreSentence: scoreSentence,
  extractCandidates: extractCandidates,
  normalizeForHash: normalizeForHash,
  isCategory: isCategory
};
