'use strict';

/**
 * Grammar textbook pipeline — measured A4 pagination and publication.
 *
 * Phase 1 takes a unit JSON document and packs it onto A4 sheets.
 * Student and teacher editions share page breaks. Block height is the
 * taller of the two editions. A bound book is cover, two blank leaves,
 * then the first chapter on page 4, so duplex keeps the cover on its
 * own sheet and every chapter opens on the left. Chapter length stays
 * even (4 or 6 sheets); only when no even split exists does a memo sheet
 * complete the spread.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SALT_EMBLEM = 'data:image/png;base64,' + fs.readFileSync(
  path.join(__dirname, 'salt-emblem.png')
).toString('base64');

const curriculum = require('./curriculum.json');
const draft = require('./draft');
const { isWriting, restoreBracketWord } = require('./verification');
const store = require('./store');
const publication = require('./publication');
const lectures = require('./lectures');
const {
  askGemini,
  isClaudeConfigured,
  hasGeminiKey,
  formatGeminiClientError
} = require('../geminiService');
const { isOpsDbEnabled, query, table } = require('../../db/pool');

const PHASES = [
  {
    id: 1,
    key: 'paginate',
    title: '조판',
    state: 'done',
    summary: '단원 JSON을 A4 높이에 맞춰 짝수 쪽으로 나눈다.'
  },
  {
    id: 2,
    key: 'draft',
    title: '개념 단원 생성',
    state: 'active',
    summary: '빠진 요소를 개요에서 채운 뒤 Claude가 본문과 문제를 쓰고, 틀린 문항만 고친다. Gemini는 정답 없이 다시 푼다.'
  },
  {
    id: 3,
    key: 'pilot',
    title: '시범 네 종류',
    state: 'planned',
    summary: '가벼운 개념 단원, 무거운 개념 단원, 누적복습 008강, 021강으로 쪽수 기준을 고정한다.'
  },
  {
    id: 4,
    key: 'volume',
    title: '월간 한 권',
    state: 'planned',
    summary: '1권(001–008강)을 학생용·교사용·정답 별책으로 묶는다. 표지, 빈 쪽, 빈 쪽, 그리고 4쪽 왼쪽에서 첫 단원이 시작한다.'
  },
  {
    id: 5,
    key: 'batch',
    title: '나머지 11권',
    state: 'planned',
    summary: '2권부터 12권까지 권 단위로 만든다. 032·066·082·100강은 범위가 넓은 진단 단원이다.'
  }
];

const CURRICULUM_VERSION = curriculum.meta.version;
const PIPELINE_VERSION = draft.PIPELINE_VERSION;
const SAMPLE_UNITS = {};
const jobs = new Map();
const buildCache = new Map();
const candidates = new Map();
const JOB_TTL_MS = 24 * 60 * 60 * 1000;

function applyStoredCurriculum(record, saved) {
  if (!saved || Number(saved.version) !== CURRICULUM_VERSION) return record;
  // Earlier forms stored the full default text even when it wasn't edited.
  // Do not feed the superseded adjective definition back to the author.
  const points = record.number === 6 && saved.points
    ? saved.points.replace('형용사가 명사·보어를 수식하고 부사가 동사·형용사·부사·문장 전체를 수식함을 이해한다.', record.objective)
    : saved.points;
  return Object.assign({}, record, {
    title: saved.title || record.title,
    points: points || record.points,
    prerequisite: saved.prerequisite || record.prerequisite
  });
}

async function listTextbook() {
  const saved = await store.listSaved();
  pruneJobs();
  const draftUnits = [];
  const recentJobs = await recentVolumes().catch((e) => {
    console.warn('textbook history unavailable', e.message);
    return {};
  });
  for (const job of jobs.values()) {
    const volume = job.volume || curriculumUnit(job.unitNumber)?.volume;
    if (volume && (job.kind === 'volume' || job.status === 'running')) recentJobs[volume] = jobInfo(job);
  }
  const drafts = await recentCandidates().catch((e) => {
    console.warn('textbook draft list unavailable', e.message);
    return null;
  });
  const stale = new Set(saved.staleUnits);
  const unboundVolumes = [];
  const lectureStatus = {};
  // A lecture store outage must not prevent teachers from opening the book.
  const decks = await lectures.list().catch((err) => {
    console.warn('[textbook] lecture catalog:', err.message);
    return [];
  });
  const byUnit = new Map(decks.map((d) => [d.unitNumber, d]));
  for (const volume of curriculum.volumes) {
    const units = volumeUnits(volume.volume);
    const contexts = volumeContexts(units, saved.metadata);
    const ids = new Set();
    for (const unit of units) {
      const meta = saved.metadata.get(unit.number);
      const draftRow = drafts?.get(unit.number);
      if (draftRow && draftRow.document?.generation_id !== meta?.generationId) draftUnits.push(unit.number);
      ids.add(meta?.publicationId);
      if (meta?.hasDocument && meta.curriculumHash !== publication.digest(contexts.get(unit.number))) stale.add(unit.number);
      if (saved.overrides[unit.number]) {
        saved.overrides[unit.number] = { ...meta.curriculum, points: contexts.get(unit.number).unit.points };
      }
    }
    const bound = ids.size === 1 && !![...ids][0];
    if (!bound) unboundVolumes.push(volume.volume);
    let offset = BOOK_FRONT_PAGES;
    for (const unit of units) {
      const meta = saved.metadata.get(unit.number);
      const deck = byUnit.get(unit.number);
      if (deck) {
        const hash = lectures.sourceHash(meta?.contentHash, bound ? offset : 0, meta?.pages?.blocks);
        lectureStatus[unit.number] = stale.has(unit.number) ? '이전 교재' : hash !== deck.sourceHash ? '동기화 필요'
          : deck.confirmed ? '강의 확정' : deck.edited ? '편집 중' : '생성 완료';
      }
      offset += Number(meta?.pages?.student) || 0;
    }
  }
  return {
    phase: 2,
    phases: PHASES,
    claudeConfigured: isClaudeConfigured(),
    geminiConfigured: hasGeminiKey(),
    sampleUnits: Object.keys(SAMPLE_UNITS).map(Number),
    generatedUnits: saved.savedUnits,
    savedUnits: saved.savedUnits,
    draftUnits, recentJobs, draftsUnavailable: !drafts,
    overrides: saved.overrides,
    staleUnits: [...stale],
    lectureStatus,
    unboundVolumes,
    volumes: curriculum.volumes,
    units: curriculum.units
  };
}

function curriculumUnit(n) {
  return curriculum.units.find((u) => u.number === Number(n)) || null;
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeUnit(doc) {
  const unit = JSON.parse(JSON.stringify(doc || {}));
  unit.unit_number = Number(unit.unit_number) || 0;
  const record = curriculumUnit(unit.unit_number);
  unit.preview = !!(unit.preview || (record && record.preview));
  unit.unit_kind = unit.unit_kind || (record && record.kind) || 'concept';
  unit.part_title = unit.part_title || '';
  unit.title = unit.title || '';
  unit.note_example = unit.note_example || { lines: [] };
  unit.concepts = Array.isArray(unit.concepts) ? unit.concepts : [];
  unit.concepts.forEach((concept) => { concept.examples = cardExamples(concept.examples); });
  unit.worked_examples = [];
  unit.common_mistakes = Array.isArray(unit.common_mistakes) ? unit.common_mistakes : [];
  unit.self_sentence_prompt = unit.self_sentence_prompt || { instruction: '', prompts: [] };
  unit.problems = unit.problems || {};
  ['concept_check', 'basic', 'advanced'].forEach((key) => {
    const items = unit.problems[key];
    unit.problems[key] = Array.isArray(items) ? items.filter((q) => q && String(q.question || '').trim()) : [];
    unit.problems[key].forEach((q, index) => {
      if (!q.id) q.id = key + '_' + (index + 1);
      if (unit.pipeline_version !== PIPELINE_VERSION) q.question = tidyWritingQuestion(q.question);
    });
  });
  const csat = unit.problems.csat_preview;
  if (csat && !csat.id) csat.id = 'csat_1';
  // Historical previews can contain a duplicated passage. Never shorten
  // or rewrite text that was already seen by the independent solver.
  if (csat && unit.pipeline_version !== PIPELINE_VERSION) {
    csat.passage = onePassage(csat.passage);
    csat.question = stripPassageFromQuestion(csat.passage, csat.question);
  }
  unit.problems.reserve = unit.problems.reserve || [];
  const rawTitle = unit.note_example.title || unit.note_example.summary_title || '';
  if (!rawTitle || /인강|강의 시청|Ch\.?\s*0|노트필기|뼈대잡기/.test(rawTitle)) {
    unit.note_example.display_title = String(unit.title).split(/[—–-]/)[0].trim() || '구조화 노트';
  } else {
    unit.note_example.display_title = rawTitle;
  }
  unit.step1_tables = resolveStepTables(unit);
  return unit;
}

const CHOICE_MARKS = ['①②③④⑤⑥⑦⑧⑨⑩', '❶❷❸❹❺❻❼❽❾❿', '➀➁➂➃➄➅➆➇➈➉', '⑴⑵⑶⑷⑸⑹⑺⑻⑼⑽'];

function choiceDigit(ch) {
  if (!ch) return 0;
  for (let i = 0; i < CHOICE_MARKS.length; i++) {
    const at = CHOICE_MARKS[i].indexOf(ch);
    if (at >= 0) return (at % 10) + 1;
  }
  return 0;
}

function plainMarks(text) {
  return String(text || '').replace(/[①②③④⑤⑥⑦⑧⑨⑩❶❷❸❹❺❻❼❽❾❿➀➁➂➃➄➅➆➇➈➉⑴⑵⑶⑷⑸⑹⑺⑻⑼⑽]/g, (ch) => {
    const n = choiceDigit(ch);
    return n ? String(n) : ch;
  });
}

function stampChoiceNums(html) {
  return String(html || '').replace(/[①②③④⑤⑥⑦⑧⑨⑩❶❷❸❹❺❻❼❽❾❿➀➁➂➃➄➅➆➇➈➉⑴⑵⑶⑷⑸⑹⑺⑻⑼⑽]/g, (ch) => {
    const n = choiceDigit(ch);
    return n ? '<span class="choice-num">' + n + '</span>' : ch;
  });
}

// {{target}} is retired. Complete tokens, fullwidth colons, and slices such
// as "{{target" all become an underline or disappear before escape.
function scrubTarget(text) {
  let s = String(text || '');
  s = s.replace(/\{\{\s*target\s*[:：]\s*([^{}]*?)\s*\}\}/g, '<u>$1</u>');
  s = s.replace(/\{\{\s*target\s*[:：]\s*([^<{}\n]{0,80})/g, '<u>$1</u>');
  s = s.replace(/\{\{\s*target\b(?:\s*\}\})?/g, '');
  return s;
}

const HTML_ENTITY_RE = /(&(?:[A-Za-z][A-Za-z0-9]{1,31}|#\d{1,7}|#x[0-9A-Fa-f]{1,6});)/g;

function bindTextChunk(chunk) {
  const placeholders = [];
  const stash = (html) => {
    const token = '\u0000NP' + placeholders.length + '\u0000';
    placeholders.push(html);
    return token;
  };
  let next = chunk.replace(
    /[A-Za-z]+(?:\s*\/\s*[A-Za-z]+)+/g,
    (match) => stash('<span class="nowrap">' + match + '</span>')
  );
  next = next.replace(
    /\([A-Za-z가-힣0-9]{1,8}\)(?:\s*(?:,|\/|-|–|—|·)\s*\([A-Za-z가-힣0-9]{1,8}\))+[.,?!:]?/g,
    (match) => (match.length <= 28 ? stash('<span class="nowrap">' + match + '</span>') : match)
  );
  next = next.replace(
    /\(([^)<\u0000]{1,14})\)([.,?!:]?)/g,
    (match) => stash('<span class="nowrap">' + match + '</span>')
  );
  next = next.replace(
    /(^|\s)([가-힣A-Za-z0-9'"”’)]{1,14}[.,?!:]+)(?=\s|$)/g,
    (all, lead, token) => lead + stash('<span class="nowrap">' + token + '</span>')
  );
  return next.replace(/\u0000NP(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)] || '');
}

function bindPhrases(html) {
  return String(html || '').replace(
    /<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<title[\s\S]*?<\/title>|<svg[\s\S]*?<\/svg>|>([^<]+)</g,
    (all, text) => {
      if (text == null || !text.trim()) return all;
      const parts = text.split(HTML_ENTITY_RE);
      const rebuilt = parts.map((part, idx) => (idx % 2 === 1 ? part : bindTextChunk(part))).join('');
      return '>' + rebuilt + '<';
    }
  );
}

function finishHtml(html) {
  return bindPhrases(stampChoiceNums(scrubTarget(html)));
}

function blankSpan(val, edition) {
  const word = String(val || '');
  if (edition !== 'student') return '<span class="blank-answer">' + inline(word, edition) + '</span>';
  // Pencil writing: a 3~5 character Hangul answer ("동사원형", "3인칭 단수")
  // needs about a centimetre more room than a one-word blank.
  const size = word.replace(/\s+/g, '').length;
  const size_class = size >= 6 ? ' long' : size >= 3 ? ' mid' : '';
  return '<span class="blank-line' + size_class + '"></span>';
}

// Keep the author's capitalization (including deliberate mistakes) and never
// infer new blanks from other words, highlights or parentheses at print time.
const BLANK_TOKEN = /\{\{\s*blank\s*[:：]\s*([^{}]*?)\s*\}\}/gi;

function inline(src, edition) {
  const text = scrubTarget(src);
  const re = /\{\{\s*(hl|blank|symbol)\s*[:：]\s*([^{}]*?)\s*\}\}|<u>([\s\S]*?)<\/u>/gi;
  let out = '';
  let last = 0;
  let match;
  while ((match = re.exec(text))) {
    out += escapeHtml(text.slice(last, match.index));
    const kind = match[1] ? String(match[1]).toLowerCase() : '';
    if (match[3] != null) {
      out += '<u>' + inline(match[3], edition) + '</u>';
    } else if (kind === 'hl') {
      out += '<mark class="hl">' + inline(match[2], edition) + '</mark>';
    } else if (kind === 'blank') {
      out += blankSpan(match[2], edition);
    } else if (kind === 'symbol') {
      const star = String(match[2]).indexOf('star') !== -1;
      out += '<span class="sym ' + (star ? 'sym-star' : 'sym-trap')
        + (edition === 'student' ? ' sym-hold' : '') + '">' + (star ? '★' : '⚡') + '</span>';
    }
    last = match.index + match[0].length;
  }
  out += escapeHtml(text.slice(last));
  return stampChoiceNums(out);
}

function normalizeChoiceMarks(question) {
  return String(question || '')
    .replace(/[❶❷❸❹❺➀➁➂➃➄⑴⑵⑶⑷⑸]/g, (mark) => CHOICE_MARKS[0][choiceDigit(mark) - 1])
    .replace(/^[ \t]*(?:\(([1-5])\)|([1-5])\.(?=\s))[ \t]*/gm,
      (_, a, b) => CHOICE_MARKS[0][Number(a || b) - 1] + ' ')
    .replace(/(^|\s)([1-5])\)[ \t]*/g, (_, lead, n) => lead + CHOICE_MARKS[0][Number(n) - 1] + ' ');
}

function separatorAt(line) {
  for (const match of line.matchAll(/\{\{[^{}]*\}\}|\d+[:：]\d+|[:：→]/g)) {
    if (match[0].length === 1) return match.index;
  }
  return -1;
}

function parseQuestion(question) {
  const raw = String(question || '').replace(/\r\n?/g, '\n').trim();
  const numbered = normalizeChoiceMarks(raw);
  const start = numbered.search(/①(?=[^①]*②)/);
  const options = start < 0 ? [] : numbered.slice(start).split(/(?=[①②③④⑤])/).map(collapseSpace);
  const head = start < 0 ? raw : numbered.slice(0, start).trim();
  // Only the Korean lead can be shared. Keep everything after its delimiter
  // (including a same-line English stem) and every subsequent line per item.
  const [first, ...lines] = head.split('\n');
  if (!/[가-힣]/.test(first)) return { instruction: '', prompt: head, options };
  const cut = separatorAt(first);
  const instruction = cut > 0 ? first.slice(0, cut).trim() : first;
  if (cut > 0) lines.unshift(first.slice(cut + 1).trim());
  return { instruction, prompt: lines.join('\n').trim(), options };
}

function tidyWritingQuestion(raw) {
  const text = String(raw || '');
  if (!/<조건>|\[조건\]|조건\s*[0-9０-９]/.test(text)) return text;
  const quoted = text.match(/["“”'「]([^"“”'」]*[가-힣][^"“”'」]*)["“”'」]/);
  const ko = quoted ? quoted[1].trim() : '';
  if (!ko) return text;
  let focus = '';
  if (/be\s*동사|be동사/.test(text)) focus = '올바른 be 동사를 사용하여 ';
  else if (/현재완료/.test(text)) focus = '현재완료를 사용하여 ';
  else if (/과거완료/.test(text)) focus = '과거완료를 사용하여 ';
  else if (/과거/.test(text)) focus = '알맞은 과거 시제를 사용하여 ';
  else if (/수동/.test(text)) focus = '수동태로 ';
  else if (/관계대명사/.test(text)) focus = '관계대명사를 사용하여 ';
  else if (/to부정사|부정사/.test(text)) focus = 'to부정사를 사용하여 ';
  else if (/동명사/.test(text)) focus = '동명사를 사용하여 ';
  else if (/비교/.test(text)) focus = '비교 구문으로 ';
  else if (/가정/.test(text)) focus = '가정법으로 ';
  return "'" + ko + "'라는 문장을 " + focus + '영작하시오.';
}

function spanFor(q, parsed) {
  const raw = q.question;
  if (/<보기>/.test(raw) || raw.length > 520) return 'full';
  // Only choice, bracket-choice and short-answer items share a row. Anything
  // the student writes out (composition, ordering, correction, 서술형) is
  // full width with its own writing line.
  if (parsed.options.length) return 'half';
  if (isWriting(q, 0) || String(q.answer || '').length > 45) return 'full';
  return 'half';
}

function splitSentences(text) {
  const src = String(text || '').trim();
  if (!src) return [];
  const bits = src.split(/(?<=다\.)\s+/).map((s) => s.trim()).filter(Boolean);
  return bits.length ? bits : [src];
}

function groupParagraphs(text) {
  const bits = splitSentences(text);
  if (!bits.length) return [];
  if (bits.length <= 3) return [bits.join(' ')];
  const out = [];
  let i = 0;
  while (i < bits.length) {
    const remain = bits.length - i;
    const take = remain === 4 ? 2 : Math.min(3, remain);
    out.push(bits.slice(i, i + take).join(' '));
    i += take;
  }
  return out;
}

function cardExamples(examples) {
  // One representative example prints in full; up to two lecture examples
  // show only the Korean and a writing line. Older cards held two printed
  // sentences and one dictation, so the spare printed one becomes a lecture
  // example rather than being dropped.
  const items = (Array.isArray(examples) ? examples : []).filter((ex) => ex && String(ex.en || '').trim());
  const plain = (ex) => ({ ...ex, en: ex.en.replace(BLANK_TOKEN, '$1') });
  const main = items.find((ex) => ex.type !== 'lecture_only') || items[0];
  if (!main) return [];
  const lectures = items.filter((ex) => ex !== main).slice(0, 2)
    .map((ex) => ({ ...plain(ex), type: 'lecture_only' }));
  return [{ ...plain(main), type: 'printed' }].concat(lectures);
}

function cueHtml(cue, edition) {
  if (edition !== 'teacher') return '';
  return '<p class="teacher-cue">' + inline(cue, edition) + '</p>';
}

function exampleHtml(ex, edition) {
  const ko = '<p class="ex-ko">' + inline(ex.ko, edition) + '</p>';
  if (ex.type !== 'lecture_only') {
    return '<div class="ex ex-main"><p class="ex-en"><span class="ex-dot">•</span>' + inline(ex.en, edition) + '</p>' + ko + '</div>';
  }
  const badge = '<span class="ex-badge">함께 쓰는 예문</span>';
  if (edition === 'student') {
    return '<div class="ex ex-lecture"><p class="ex-ko">' + badge + inline(ex.ko, edition) + '</p><div class="ex-write"></div></div>';
  }
  return '<div class="ex ex-lecture"><p class="ex-ko">' + badge + inline(ex.ko, edition) + '</p>'
    + '<p class="ex-en">' + inline(ex.en, edition) + '</p></div>';
}

// One clean line per answer. Items whose answer cannot fit one line are
// rewritten upstream (see ONE_LINE_LIMIT in verification.js).
function writingLines() {
  return 1;
}

function responseLines(q, edition) {
  if (edition === 'teacher') return '<div class="q-key">' + inline(q.answer, edition) + '</div>';
  return '<div class="write-slot">' + '<div class="write-line"></div>'.repeat(writingLines(q)) + '</div>';
}

function scriptOf(text) {
  const hangul = (String(text || '').match(/[가-힣]/g) || []).length;
  const latin = (String(text || '').match(/[A-Za-z]/g) || []).length;
  return latin > hangul ? 'en' : 'ko';
}

function decorateBlanks(html) {
  return String(html || '')
    .replace(/[（(]\s*_+\s*[）)]/g, '<span class="gap"></span>')
    .replace(/[（(]\s*[）)]/g, '<span class="gap"></span>')
    .replace(/_{2,}/g, '<span class="gap"></span>');
}

// A "<보기>" line opens a bordered box that holds the rest of the stem.
function promptHtml(text, edition) {
  const lines = String(text || '').split('\n');
  const at = lines.findIndex((line) => /^\s*<보기>/.test(line));
  if (at < 0) return lineBlocks(text, edition);
  const first = lines[at].replace(/^\s*<보기>\s*[:：]?\s*/, '');
  const inside = (first ? [first] : []).concat(lines.slice(at + 1)).join('\n');
  return lineBlocks(lines.slice(0, at).join('\n'), edition)
    + '<div class="q-box"><span class="q-box-label">&lt;보기&gt;</span>' + lineBlocks(inside, edition) + '</div>';
}

function lineBlocks(text, edition) {
  return String(text || '').split('\n').filter((line) => line.trim()).map((line) => {
    const cls = scriptOf(line) === 'en' ? 'q-en' : 'q-ko';
    return '<div class="' + cls + '">' + decorateBlanks(inline(cls === 'q-ko' ? restoreBracketWord(line) : line, edition)) + '</div>';
  }).join('');
}

function choiceBody(option, edition) {
  const raw = String(option || '');
  const trimmed = raw.trim();
  let n = choiceDigit(trimmed.charAt(0));
  let rest = raw;
  if (n && n <= 5) {
    rest = trimmed.slice(1).replace(/^\s+/, '');
  } else {
    const digit = raw.match(/^\s*(?:\(([1-5])\)|([1-5])[.)])\s*/);
    n = digit ? Number(digit[1] || digit[2]) : 0;
    rest = digit ? raw.slice(digit[0].length) : raw;
  }
  const badge = n ? '<span class="choice-num">' + n + '</span>' : '';
  return badge + '<span class="mc-text">' + decorateBlanks(inline(rest, edition)) + '</span>';
}

function optionsHtml(options, answer, edition, forceStack) {
  const long = forceStack || options.some((o) => o.replace(/^[①②③④⑤]\s*/, '').length > 22);
  const cls = long ? 'mc-stack' : 'mc-inline';
  const value = String(answer || '').trim();
  const numeric = value.match(/^\(?([1-5])(?:[.)번]|\s|$)/);
  const correct = choiceDigit(value.charAt(0)) || (numeric && Number(numeric[1]));
  return '<div class="' + cls + '">' + options.map((o) => {
    const picked = edition === 'teacher' && (correct ? choiceDigit(o[0]) === correct : o.slice(1).trim() === value);
    const face = scriptOf(o) === 'ko' ? ' q-ko' : '';
    return '<div class="mc-opt' + face + (picked ? ' mc-key' : '') + '">' + choiceBody(o, edition) + '</div>';
  }).join('') + '</div>';
}

function questionHtml(q, parsed, edition, hideInstruction, wide) {
  const body = (!hideInstruction && parsed.instruction
    ? '<div class="q-inst">' + decorateBlanks(inline(restoreBracketWord(parsed.instruction), edition)) + '</div>' : '')
    + promptHtml(parsed.prompt, edition);
  const key = parsed.options.length
    ? optionsHtml(parsed.options, q.answer, edition, wide)
    : responseLines(q, edition);
  return '<article class="q-item' + (wide ? ' q-wide' : '') + '" data-qid="' + escapeHtml(q.id || '')
    + '"><div class="q-meta"><span class="q-num">{{QNUM}}</span></div><div class="q-body">'
    + body + key + '</div></article>';
}

function isRowHead(line) {
  return /^\d+\s*[.)]/.test(line) || /^\d{3}\b/.test(line);
}

function linesToTables(lines, title) {
  const src = (lines || []).map((line) => String(line || '').trim()).filter(Boolean);
  if (!src.length) return [];
  const piped = src.filter((line) => line.includes('|'));
  if (piped.length >= 2) {
    const matrix = piped.map((line) => line.split('|').map((cell) => cell.trim()).filter(Boolean));
    const headers = matrix[0];
    const rows = matrix.slice(1).filter((row) => row.length).map((row) => headers.map((_, index) => row[index] || ''));
    if (headers.length >= 2 && rows.length) {
      return [{ table_title: title || '핵심 문법 요약표', headers, rows }];
    }
  }
  const blocks = [];
  src.forEach((line) => {
    if (isRowHead(line) || !blocks.length) blocks.push([line]);
    else blocks[blocks.length - 1].push(line);
  });
  const rows = blocks.map((block) => {
    const head = block[0].replace(/^\d+\s*[.)]\s*/, '').replace(/^\d{3}\s*/, '');
    const cut = separatorAt(head);
    const label = (cut > 0 ? head.slice(0, cut) : head).replace(/^[\s•·→\-]+/, '').trim();
    const bits = [cut > 0 ? head.slice(cut + 1).trim() : ''].concat(block.slice(1).map((line) => line.replace(/^[\s•·→\-]+/, '').trim())).filter(Boolean);
    const formula = bits.find((bit) => /[A-Za-z]/.test(bit)) || bits[0] || '';
    const meaning = bits.filter((bit) => bit !== formula).join(' · ');
    return [label || '핵심', formula, meaning];
  }).filter((row) => row.some(Boolean));
  if (!rows.length) return [];
  return [{
    table_title: title || '핵심 문법 요약표',
    headers: ['구분', '형태·공식', '의미 및 쓰임'],
    rows
  }];
}

function resolveStepTables(unit) {
  const given = draft.sanitizeStepTables(unit.step1_tables);
  if (given.length) return given;
  const legacy = draft.sanitizeStepTables(unit.note_example.step1_tables);
  if (legacy.length) return legacy;
  return linesToTables(unit.note_example.lines, unit.note_example.display_title);
}

function stepCell(text, edition) {
  const body = inline(text, edition);
  return scriptOf(text) === 'en' ? '<span class="step-en">' + body + '</span>' : body;
}

function stepTableHtml(table, edition) {
  const title = table.table_title
    ? '<p class="table-kicker">' + inline(table.table_title, edition) + '</p>'
    : '';
  const head = '<thead><tr>' + table.headers.map((cell) => '<th>' + stepCell(cell, edition) + '</th>').join('') + '</tr></thead>';
  const body = '<tbody>' + table.rows.map((row) => (
    '<tr>' + table.headers.map((_, index) => {
      const tag = index === 0 ? 'th' : 'td';
      return '<' + tag + '>' + stepCell(row[index] || '', edition) + '</' + tag + '>';
    }).join('') + '</tr>'
  )).join('') + '</tbody>';
  return '<div class="step-block">' + title + '<table class="step-table">' + head + body + '</table></div>';
}

function clustersOf(items) {
  const out = [];
  items.forEach((q) => {
    const parsed = parseQuestion(q.question);
    const key = parsed.prompt || parsed.options.length ? collapseSpace(parsed.instruction) : '';
    const last = out[out.length - 1];
    if (last && key && last.key === key) last.items.push({ q, parsed });
    else out.push({ key, items: [{ q, parsed }] });
  });
  return out;
}

function pushQuestionGroup(specs, group) {
  const clusters = clustersOf(group.items || []);
  clusters.forEach((cluster, index) => {
    const shared = cluster.items.length >= 2 && cluster.key;
    if (shared) {
      const count = cluster.items.length;
      specs.push({
        id: 'lead-' + group.key + '-' + index,
        span: 'full',
        role: 'head',
        step: group.stepId,
        html: function (edition) {
          return '<div class="q-lead"><span class="q-range">{{LEAD:' + count + '}}</span><span>'
            + inline(restoreBracketWord(cluster.key), edition) + '</span></div>';
        }
      });
    }
    cluster.items.forEach(({ q, parsed }) => {
      const span = spanFor(q, parsed);
      specs.push({
        id: q.id,
        span,
        role: 'q',
        step: group.stepId,
        html: function (edition) { return questionHtml(q, parsed, edition, shared, span === 'full'); }
      });
    });
  });
}

function practiceSet(unit) {
  // This order drives the workbook, diagnostic numbers and answer booklet.
  // Reserve drafts are never numbered, even in a short preview.
  const problems = unit.problems;
  const gate1 = problems.concept_check.concat(problems.basic);
  const gate2 = problems.advanced;
  const item = problems.csat_preview;
  const csat = !unit.preview && item && (item.question || item.passage) ? item : null;
  return { gate1, gate2, csat, questions: gate1.concat(gate2, csat || []) };
}

function collapseSpace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function onePassage(text) {
  let t = String(text || '').trim();
  if (!t) return '';
  const blocks = t.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
  if (blocks.length > 1) {
    const rest = blocks.slice(1).join(' ');
    const en = (rest.match(/[A-Za-z]/g) || []).length;
    const ko = (rest.match(/[가-힣]/g) || []).length;
    if (en > 60 && en > ko) t = blocks[0];
  }
  const flat = collapseSpace(t);
  if (flat.length >= 80) {
    const head = flat.slice(0, 48);
    const again = flat.indexOf(head, 48);
    if (again > 0) return flat.slice(0, again).trim();
  }
  return flat;
}

function stripPassageFromQuestion(passage, question) {
  const p = collapseSpace(passage);
  const q = String(question || '');
  if (p.length < 40) return q;
  // Remove only a repeated passage, never a separate long English stem.
  const exact = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  return q.replace(new RegExp(exact, 'gi'), '\n').trim();
}

function csatHtml(csat, edition) {
  const { passage: text, question } = csat;
  const parsed = parseQuestion(question);
  const options = parsed.options.slice(0, 5);
  const mc = options.length > 0;
  let ask = '';
  if (mc) {
    ask = (parsed.instruction ? '<p class="csat-ask">' + inline(parsed.instruction, edition) + '</p>' : '')
      + promptHtml(parsed.prompt, edition)
      + optionsHtml(options, csat.answer, edition, true);
  } else if (question) {
    ask = '<div class="csat-ask">' + inline(question, edition) + '</div>';
  }
  const key = mc && edition === 'student' ? '' : responseLines(csat, edition);
  const passage = text
    ? '<div class="csat-passage">' + inline(text, edition) + '</div>'
    : '';
  return '<article class="csat" data-qid="' + escapeHtml(csat.id)
    + '"><div class="csat-top"><span class="csat-label">수능 유형 맛보기 {{QNUM}}</span><span class="csat-source">'
    + escapeHtml(csat.source_note || '') + '</span></div>'
    + passage + ask + key + '</article>';
}

function sectionHeading(tag, title) {
  return '<div class="sec-head"><span class="step-tag">' + tag + '</span><h2>' + escapeHtml(title) + '</h2></div>';
}

function conceptTitle(concept) {
  return String(concept.subtitle || '').replace(/^\s*\d+\s*[.)]\s*/, '');
}

function pushStudyGuides(specs, unit) {
  if (unit.preview) return;
  if (unit.common_mistakes.length) {
    specs.push({
      id: 'mistakes', span: 'full', role: 'body', step: 's2',
      html() {
        return '<article class="study-guide">' + sectionHeading('TIP', '자주 틀리는 표현')
          + unit.common_mistakes.map((item) =>
            '<div class="mistake"><span class="mistake-wrong">× ' + inline(item.wrong, 'answer')
            + '</span> → <strong>○ ' + inline(item.correct, 'answer') + '</strong>'
            + '<div class="mistake-reason">' + inline(item.reason, 'answer') + '</div></div>'
          ).join('') + '</article>';
      }
    });
  }
}

function selfCheckHtml(unit, edition) {
  const instruction = unit.preview
    ? '예문에서 다음 표현을 알아볼 수 있으면 표시하시오.'
    : '노트를 덮고 예문을 들어 설명할 수 있는 개념에 표시하시오.';
  const checks = unit.concepts.map((concept, index) =>
    '<li><i class="clinic-box"></i>' + String(index + 1).padStart(2, '0') + ' · '
    + inline(conceptTitle(concept) || unit.title, edition) + '</li>'
  );
  return '<section class="study-guide self-check">' + sectionHeading('CHECK', '개념 자기 점검')
    + instruction + '<ul>' + checks.join('') + '</ul></section>';
}

function pushDiagnostics(specs, unit, questions) {
  if (unit.unit_kind !== 'review') return;
  const grouped = new Map();
  questions.forEach((q, index) => {
    // The author declares which earlier unit an item tests; the number printed
    // here is that declaration, never a position in the plan.
    const n = Number(q.source_unit != null ? q.source_unit : q.review_unit);
    if (!Number.isInteger(n) || n < 1 || n >= unit.unit_number) return;
    if (!grouped.has(n)) grouped.set(n, []);
    grouped.get(n).push(String(index + 1).padStart(2, '0'));
  });
  // Bound the height of each block for cumulative reviews spanning many units.
  const units = [...grouped.keys()].sort((a, b) => a - b);
  for (let offset = 0; offset < units.length; offset += 8) {
    const chunk = units.slice(offset, offset + 8);
    specs.push({
      id: 'diagnosis-' + offset, span: 'full', role: 'body', step: 's4',
      html() {
        const rows = chunk.map((n) => {
          const record = curriculumUnit(n);
          return '<li><strong>' + grouped.get(n).join(', ') + '번 → UNIT ' + String(n).padStart(3, '0')
            + '</strong> ' + escapeHtml(record && record.title) + '</li>';
        });
        const heading = offset ? '' : sectionHeading('REVIEW', '오답 진단 · 복습 가이드')
          + '한 묶음에서 2문항 이상 틀리면 해당 단원의 STEP 01과 STEP 02를 복습하시오. 한 문항뿐이면 틀린 즉시 복습하시오.';
        return '<section class="study-guide diagnosis">' + heading + '<ul>' + rows.join('') + '</ul></section>';
      }
    });
  }
}

function bookSpecs(unit) {
  const specs = [];
  const review = unit.unit_kind === 'review';
  specs.push({
    id: 'hero',
    span: 'full',
    role: 'hero',
    step: 's1',
    html: function () {
      const code = String(unit.unit_number).padStart(3, '0');
      return heroHtml('UNIT', code, unit.part_title, unit.title);
    }
  });
  unit.step1_tables.forEach((table, index) => {
    specs.push({
      id: 'note-' + index, span: 'full', role: 'body', step: 's1',
      html(edition) {
        const title = review ? '이달의 핵심 정리' : '한눈에 보는 구조화 노트';
        return (index ? '' : sectionHeading('STEP 01', title))
          + '<section class="note-block note-plain">' + stepTableHtml(table, edition) + '</section>';
      }
    });
  });
  specs.push({
    id: 'step2',
    span: 'full',
    role: 'head',
    step: 's2',
    html: function () {
      return sectionHeading('STEP 02', review ? '이번 달 단원 정리' : '핵심 개념 & 대표 예문');
    }
  });
  unit.concepts.forEach((concept, index) => {
    specs.push({
      id: 'concept-' + index,
      span: 'full',
      role: 'body',
      step: 's2',
      html: function (edition) {
        const sentences = groupParagraphs(concept.explanation).map((s) =>
          '<p class="concept-sentence">' + inline(s, edition) + '</p>'
        ).join('');
        const examples = concept.examples.map((ex) => exampleHtml(ex, edition)).join('');
        const no = String(index + 1).padStart(2, '0');
        return '<article class="concept"><h3 class="concept-heading"><span class="concept-no">' + no
          + '</span>' + inline(conceptTitle(concept), edition) + '</h3>'
          + '<div class="concept-desc">' + sentences + '</div>'
          + (concept.teacher_cue ? cueHtml(concept.teacher_cue, edition) : '')
          + examples + '</article>';
      }
    });
  });
  pushStudyGuides(specs, unit);
  const box = unit.self_sentence_prompt;
  if (box.instruction || (box.prompts && box.prompts.length)) specs.push({
    id: 'writing',
    span: 'full',
    role: 'body',
    step: 's2',
    html: function (edition) {
      const prompts = (box.prompts || []).map((p) =>
        '<div class="write-prompt"><div>' + inline(p, edition) + '</div><div class="write-line"></div></div>'
      ).join('');
      const criteria = !unit.preview && box.grading_criteria && edition === 'teacher'
        ? '<p class="criteria"><strong>채점 기준</strong> ' + inline(box.grading_criteria, edition) + '</p>'
        : '';
      return '<div class="sec-head"><span class="step-tag write-mark">'
        + (review ? 'FIX' : 'WRITE') + '</span><h2 class="write-title">'
        + (unit.preview ? '눈에 띄는 표현 기록하기' : review ? '틀린 문장 다시 쓰기' : '나만의 예문 만들기') + '</h2>'
        + '<span class="write-check">선생님 확인</span></div>'
        + '<section class="write-block"><p class="self-inst">' + inline(box.instruction || '', edition) + '</p>'
        + prompts + criteria + '</section>';
    }
  });

  const { gate1, gate2, csat, questions } = practiceSet(unit);
  const groups = [
    {
      key: 'gate1',
      step: 'STEP 03',
      stepId: 's3',
      title: unit.preview ? '문장 속 표현 찾아보기' : review ? '이번 달 확인' : '기초 & 유형 훈련',
      items: gate1
    },
    {
      key: 'gate2',
      step: 'STEP 04',
      stepId: 's4',
      title: unit.preview ? '새로운 문장에서 알아보기' : review ? '혼합 실전' : (csat ? '서술형 & 수능 맛보기' : '서술형 & 응용'),
      items: gate2
    }
  ];
  groups.forEach((group) => {
    if (!group.items.length && !(group.stepId === 's4' && csat)) return;
    specs.push({
      id: 'head-' + group.key,
      span: 'full',
      role: 'break',
      step: group.stepId,
      html: function () {
        return '<div class="sec-head gate-head"><span class="step-badge">' + group.step
          + '</span><h2>' + escapeHtml(group.title) + '</h2></div>';
      }
    });
    pushQuestionGroup(specs, group);
  });
  if (csat) {
    specs.push({
      id: 'csat',
      span: 'full',
      role: 'body',
      step: 's4',
      html: function (edition) {
        return csatHtml(csat, edition);
      }
    });
  }
  if (unit.concepts.length) specs.push({
    id: 'self-check', span: 'full', role: 'body', step: 's4',
    html: (edition) => selfCheckHtml(unit, edition)
  });
  pushDiagnostics(specs, unit, questions);
  return specs;
}

function answerRow(q, preview) {
  const alternatives = [...new Set(q.accepted_answers || [])].filter((s) => s && s !== q.answer);
  return '<article class="ans-row" data-qid="' + escapeHtml(q.id || '') + '"><div class="ans-badge">{{QNUM}}</div><div><div class="ans-key">'
    + (preview ? '관찰 예시 ' : '정답 ')
    + inline(q.answer, 'answer') + '</div>'
    + (alternatives.length ? '<div class="ans-exp"><strong>인정 답안</strong> '
      + alternatives.map((s) => inline(s, 'answer')).join(' / ') + '</div>' : '')
    + (!preview && q.grading_criteria ? '<div class="ans-exp"><strong>채점 기준</strong> '
      + inline(q.grading_criteria, 'answer') + '</div>' : '')
    + '<div class="ans-exp">' + inline(q.explanation, 'answer') + '</div>'
    + (q.high_school_bridge ? '<div class="wrong-note"><strong>고등 어법 연결</strong> ' + inline(q.high_school_bridge, 'answer') + '</div>' : '')
    + (q.wrong_note_guide ? '<div class="wrong-note">' + inline(q.wrong_note_guide, 'answer') + '</div>' : '')
    + '</div></article>';
}

function answerSpecs(unit) {
  const code = String(unit.unit_number).padStart(3, '0');
  const specs = [];
  const title = unit.preview ? '관찰 예시와 참고 표현' : '정답 및 해설';
  function add(id, role, html) {
    specs.push({ id: 'ans-' + id, span: 'full', role, step: 'a', html });
  }
  add('hero', 'hero', () => heroHtml('UNIT', code, title, unit.title));
  unit.step1_tables.forEach((table, index) => {
    add('table-' + index, 'body', () => '<section class="answer-notes">'
      + (index ? '' : sectionHeading('STEP 01', unit.preview ? '구조화 노트 확인' : '구조화 노트 빈칸 정답'))
      + stepTableHtml(table, 'answer') + '</section>');
  });
  let firstCard = true;
  unit.concepts.forEach((concept, index) => {
    const blanks = Array.from(String(concept.explanation || '').matchAll(BLANK_TOKEN), (m) => inline(m[1], 'answer'));
    const lectures = concept.examples.filter((ex) => ex.type === 'lecture_only');
    if (!lectures.length && !blanks.length) return;
    const heading = firstCard ? sectionHeading('STEP 02', '개념 빈칸과 강의 예문') : '';
    firstCard = false;
    add('card-' + index, 'body', () => heading + '<article class="answer-card"><strong>'
      + String(index + 1).padStart(2, '0') + ' · ' + inline(conceptTitle(concept), 'answer') + '</strong>'
      + (blanks.length ? '<div><strong>빈칸</strong> ' + blanks.join(' / ') + '</div>' : '')
      + (lectures.length ? '<div><strong>강의 예문</strong> ' + lectures.map((ex) => '<span class="step-en">'
        + inline(ex.en, 'answer') + '</span>').join(' / ') + '</div>' : '') + '</article>');
  });
  const box = unit.self_sentence_prompt;
  const models = box.model_answers || [];
  const criteria = box.grading_criteria;
  const criteriaLabel = unit.preview ? '확인할 점' : '채점 기준';
  const modelLabel = unit.preview ? '기록 예시' : '모범 답안';
  if (models.length || criteria) {
    add('writing', 'body', () => '<section class="answer-card">'
      + sectionHeading(unit.unit_kind === 'review' ? 'FIX' : 'WRITE', models.length ? modelLabel : criteriaLabel)
      + (models.length ? '<ol>' + models.map((s) => '<li>' + inline(s, 'answer') + '</li>').join('') + '</ol>' : '')
      + (criteria ? '<div>' + (models.length ? '<strong>' + criteriaLabel + '</strong> ' : '') + inline(criteria, 'answer') + '</div>' : '')
      + '</section>');
  }
  const { gate1, gate2, csat, questions } = practiceSet(unit);
  if (questions.length) {
    const tags = [gate1.length && 'STEP 03', (gate2.length || csat) && 'STEP 04'].filter(Boolean);
    add('head-all', 'head', () => sectionHeading(tags.join(' · '), title));
    questions.forEach((q) => add(q.id, 'q', () => answerRow(q, unit.preview)));
  }
  return specs;
}

function heroHtml(tag, code, kicker, title) {
  return '<header class="unit-hero"><div class="hero-num">' + stampChoiceNums(escapeHtml(code)) + '</div>'
    + '<div class="hero-split"></div><div class="hero-copy"><div class="hero-part">'
    + stampChoiceNums(escapeHtml(kicker)) + '</div><h1 class="hero-title">'
    + stampChoiceNums(escapeHtml(title)) + '</h1></div><div class="hero-brand">'
    + escapeHtml(tag === 'VOL' ? 'VOLUME' : 'SALT ACADEMY') + '</div></header>';
}

function styles() {
  return `
  :root {
    --navy:#1B365D; --gold:#D99B26; --ink:#1E293B; --muted:#64748B; --line:#E2E8F0; --rule:#CBD5E1;
    --tint:#F8FAFC; --teacher:#C85A32;
    --theme-primary:#1B365D; --theme-accent:#D99B26; --theme-bg:#F8FAFC;
    --font-ko:"IBM Plex Sans", "Noto Sans KR", sans-serif;
    --font-en:"IBM Plex Sans", "Noto Sans", sans-serif;
    --question-gap:28px; --writing-line-gap:28px; --section-gap:8px;
    --font-label:Montserrat, "IBM Plex Sans", "Noto Sans KR", sans-serif;
    --q-pad:0px; --q-gap:28px;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: var(--font-ko); color: var(--ink); font-size: 10.5pt; font-weight: 400; line-height: 1.65; letter-spacing: -0.03em; background: #EEF2F6; word-break: keep-all; overflow-wrap: break-word; }
  .nowrap { white-space: nowrap; }
  u { text-decoration: underline; text-underline-offset: 2px; }
  .a4-sheet { width: 210mm; height: 297mm; padding: 12mm 13mm 11mm 13mm; background: #fff; display: flex; flex-direction: column; overflow: hidden; }
  .a4-sheet.sheet-open { padding-top: 0; }
  .running-header, .sheet-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; color: var(--muted); font-family: var(--font-label); font-size: 8pt; letter-spacing: 0.04em; flex: 0 0 auto; }
  .running-header { border-bottom: 1.5px solid var(--navy); padding-bottom: 5px; margin-bottom: 0; position: relative; z-index: 2; background: #fff; }
  .run-left { display: flex; align-items: center; gap: 6px; min-width: 0; color: var(--navy); }
  .run-emblem { width: 14px; height: 14px; object-fit: cover; flex: 0 0 auto; }
  .run-brand { font-weight: 700; }
  .run-sep { color: var(--line); }
  .run-series { font-family: var(--font-ko); font-weight: 400; letter-spacing: -0.03em; font-size: 8pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .run-badge { font-size: 7.5pt; font-weight: 700; letter-spacing: 0.08em; color: var(--navy); }
  .run-badge.teacher, .run-badge.answer { color: var(--teacher); }
  .sheet-foot { border-top: 1px solid var(--line); padding-top: 4px; margin-top: 8px; font-family: var(--font-ko); letter-spacing: -0.02em; }
  .blank-sheet .sheet-foot { border-top-color: transparent; }
  .blank-sheet .sheet-foot div { visibility: hidden; }
  .page-pill { color: var(--navy); font-family: var(--font-label); font-weight: 700; letter-spacing: 0.06em; }
  .sheet-body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; padding-top: 5mm; overflow: hidden; position: relative; }
  .sheet-open .sheet-body { padding-top: 0; }
  .flow-row + .flow-row, .flow-row + .q-row, .q-row + .flow-row { margin-top: var(--section-gap, var(--flow-gap, 8px)); }
  .q-row + .q-row { margin-top: var(--question-gap, var(--q-gap, 28px)); }
  .flow-row + .flow-lead, .q-row + .flow-lead { margin-top: var(--lead-gap, 22px); }
  .q-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 28px; align-items: stretch; position: relative; min-width: 0; }
  .q-row::before { content: ""; position: absolute; left: 50%; top: 0; bottom: 0; width: 1px; background: var(--line); }
  .q-row:has(> :only-child)::before { display: none; }
  .q-row > .q-item:only-child { grid-column: 1 / -1; }
  .sheet-fit { display: flex; flex-direction: column; min-width: 0; }
  .unit-hero { display: flex; align-items: center; gap: 14px; margin: 0 0 12px; padding: 14px 16px 16px; background: #1B365D; color: #fff; }
  .sheet-open .unit-hero { margin: 0 -13mm 12px; padding: 16px 13mm 18px; }
  .hero-num { font-family: var(--font-label); font-weight: 800; font-size: 44pt; line-height: 0.9; letter-spacing: -0.03em; color: #F59E0B; flex: 0 0 auto; }
  .hero-split { width: 1px; align-self: stretch; background: rgba(255,255,255,.35); flex: 0 0 auto; }
  .hero-copy { min-width: 0; flex: 1 1 auto; }
  .hero-part { font-family: var(--font-ko); font-size: 9pt; line-height: 1.4; letter-spacing: -0.02em; color: rgba(255,255,255,.78); }
  .hero-title, h1.hero-title { font-family: var(--font-ko); font-size: 22pt; line-height: 1.25; margin: 2px 0 0; letter-spacing: -0.03em; font-weight: 700; color: #fff; }
  .hero-brand { margin-left: auto; align-self: flex-start; font-family: var(--font-label); font-weight: 700; font-size: 8pt; letter-spacing: 0.14em; color: rgba(255,255,255,.72); }
  .sec-head { display: flex; align-items: baseline; gap: 8px; margin: 0 0 8px; }
  .gate-head { align-items: center; border-bottom: 2px solid #1B365D; padding-bottom: 4px; margin-bottom: 8px; }
  .step-tag { font-family: var(--font-label); font-size: 8pt; font-weight: 700; letter-spacing: 0.08em; color: #D97706; }
  .step-badge { display: inline-flex; align-items: center; justify-content: center; background: #1B365D; color: #fff; border-radius: 999px; padding: 2px 8px; font-family: var(--font-label); font-weight: 800; font-size: 8pt; letter-spacing: 0.06em; line-height: 1.2; }
  .sec-head h2 { font-family: var(--font-ko); font-size: 11.5pt; margin: 0; color: var(--navy); font-weight: 700; letter-spacing: -0.03em; }
  .write-mark, .write-title { color: #D97706; }
  .note-block { background: var(--tint); padding: 8px 10px 4px; margin-bottom: 12px; }
  .note-plain { background: transparent; padding: 0; }
  .note-line { margin: 0 0 3px; font-size: 10.5pt; line-height: 1.65; }
  table.rule { width: 100%; border-collapse: collapse; margin: 4px 0 8px; font-size: 10pt; letter-spacing: -0.02em; border-top: 1.5px solid var(--navy); border-bottom: 1.5px solid var(--navy); }
  table.rule td { border-top: 1px solid var(--line); padding: 5px 8px; vertical-align: top; line-height: 1.65; }
  table.rule thead td { font-weight: 700; color: #fff; border-top: 0; background: #1B365D; text-align: left; }
  table.rule tbody tr:first-child td { border-top: 0; }
  .step-block { break-inside: avoid; page-break-inside: avoid; }
  .table-kicker { margin: 2px 0 4px; font-family: var(--font-ko); font-weight: 700; font-size: 10pt; letter-spacing: -0.02em; color: #1B365D; break-after: avoid; page-break-after: avoid; }
  .step-table { width: 100%; border-collapse: collapse; margin: 0 0 8px; font-size: 10pt; letter-spacing: -0.02em; }
  .step-table th, .step-table td { border: 1px solid #E2E8F0; padding: 5px 6px; vertical-align: top; line-height: 1.65; }
  .step-table thead th { background: #1B365D; color: #fff; font-weight: 700; text-align: left; }
  .step-table tbody th { background: #E2E8F0; color: #1B365D; font-weight: 700; text-align: left; width: 16%; }
  .step-en { font-family: var(--font-en); letter-spacing: 0; }
  mark.hl { background: none; color: inherit; font-weight: 700; box-shadow: inset 0 -2px 0 var(--gold); }
  .blank-line { display: inline-block; border-bottom: 1.5px solid #1B365D; min-width: 75px; margin: 0 2px; height: 1em; vertical-align: baseline; }
  .blank-line.mid { min-width: 104px; }
  .blank-line.long { min-width: 132px; }
  .blank-answer { border-bottom: 1px solid var(--teacher); color: var(--teacher); font-weight: 700; }
  .target { font-weight: 700; color: var(--navy); }
  .sym { font-size: 9pt; }
  .sym-star { color: var(--gold); }
  .sym-trap { color: var(--teacher); }
  .sym-hold { visibility: hidden; }
  .concept { margin: 0 0 18px; padding-bottom: 6px; border-bottom: 1px solid var(--line); break-inside: avoid; }
  .concept-heading { display: flex; align-items: baseline; gap: 8px; margin: 0 0 6px; padding-bottom: 3px; border-bottom: 1.5px solid var(--navy); font-family: var(--font-ko); font-size: 11pt; font-weight: 700; color: var(--navy); letter-spacing: -0.03em; }
  .concept-no { font-family: var(--font-label); font-weight: 700; color: #D97706; letter-spacing: 0; }
  .concept-sentence { margin: 0; font-size: 10.5pt; line-height: 1.65; }
  .concept-sentence + .concept-sentence { margin-top: 3px; }
  .teacher-cue { margin: 4px 0 0; font-size: 9pt; line-height: 1.5; color: var(--teacher); }
  .ex { margin-top: 6px; break-inside: avoid; }
  .ex-dot { display: inline-block; width: 12px; color: var(--gold); font-weight: 700; }
  .ex-main { margin-top: 8px; }
  .ex-badge { display: inline-block; margin-right: 6px; padding: 0 5px; border: 1px solid #94A3B8; border-radius: 3px; background: #F1F5F9; font-size: 7.5pt; font-weight: 700; color: #475569; letter-spacing: -0.02em; vertical-align: 1px; }
  .ex-write { height: var(--writing-line-gap, 28px); margin-top: 2px; border-bottom: 1px solid #64748B; }
  .ex-lecture { margin-top: 8px; }
  .ex-en { margin: 0; font-family: var(--font-en); font-size: 11pt; font-weight: 400; letter-spacing: 0; line-height: 1.65; color: var(--ink); }
  .ex-ko { margin: 1px 0 0; font-family: var(--font-ko); font-size: 9.5pt; line-height: 1.5; letter-spacing: -0.02em; color: #475569; }
  .ex + .ex { margin-top: 5px; }
  .study-guide strong, .answer-card strong, .ans-exp strong { color: var(--navy); }
  .study-guide, .answer-card { font-size: 9.5pt; line-height: 1.5; padding: 7px 10px; border-left: 3px solid var(--gold); background: var(--tint); }
  .study-guide .sec-head, .answer-card .sec-head { margin-bottom: 3px; }
  .study-guide h2, .answer-card h2 { font-size: 10.5pt; }
  .study-guide ol, .answer-card ol { margin: 3px 0; padding-left: 20px; }
  .study-guide ul { list-style: none; margin: 4px 0 0; padding: 0; }
  .self-check ul { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 12px; }
  .diagnosis li + li, .mistake + .mistake { margin-top: 3px; padding-top: 3px; border-top: 1px solid var(--line); }
  .q-key, .ans-key, .ans-exp, .wrong-note { white-space: pre-line; }
  .mistake { font-size: 10pt; }
  .mistake-wrong { color: #9A3412; }
  .mistake-reason { font-size: 9.5pt; color: #475569; }
  .answer-notes .step-table { font-size: 9.5pt; }
  .answer-notes .step-table th, .answer-notes .step-table td { padding: 3px 5px; line-height: 1.5; }
  .answer-card { border-left-color: var(--navy); }
  .write-block { margin-top: 4px; break-inside: avoid; }
  .write-check { margin-left: auto; font-family: var(--font-ko); font-size: 8pt; color: var(--muted); letter-spacing: -0.02em; }
  .self-inst { margin: 0 0 6px; font-size: 10.5pt; line-height: 1.65; }
  .write-prompt { margin-top: 8px; font-size: 10.5pt; line-height: 1.65; }
  .write-line { height: var(--writing-line-gap, 28px); border-bottom: 1px solid #64748B; }
  .write-slot { margin-top: 2px; }
  .q-box { margin: 4px 0 2px; padding: 6px 10px; border: 1px solid #64748B; border-radius: 2px; }
  .q-box-label { display: block; margin-bottom: 2px; font-family: var(--font-ko); font-size: 9pt; font-weight: 700; color: var(--navy); }
  .criteria { margin: 6px 0 0; font-size: 9.5pt; color: #475569; }
  .q-lead { display: flex; gap: 8px; align-items: baseline; margin: 0; padding: 6px 8px; background: #F1F5F9; border-left: 3.5px solid #1B365D; color: var(--navy); font-weight: 700; font-size: 10.5pt; line-height: 1.65; break-after: avoid; page-break-after: avoid; }
  .q-row, .flow-row, .concept, .step-table, .write-block { break-inside: avoid; page-break-inside: avoid; }
  .q-range { font-family: var(--font-label); letter-spacing: 0.02em; color: #D97706; flex: 0 0 auto; }
  .q-item { display: grid; grid-template-columns: 24px minmax(0, 1fr); column-gap: 4px; break-inside: avoid; page-break-inside: avoid; background: transparent; border: 0; padding: 0 0 6px; min-width: 0; max-width: 100%; overflow-wrap: break-word; word-break: keep-all; }
  .q-body, .q-raw, .q-inst, .q-ko, .q-en, .mc-inline, .mc-stack, .mc-opt, .mc-text { min-width: 0; max-width: 100%; overflow-wrap: break-word; word-break: keep-all; }
  .q-item .gap, .q-item .blank-line { max-width: 100%; }
  .q-num { font-family: var(--font-label); font-weight: 700; color: #1B365D; font-size: 10pt; letter-spacing: 0; }
  .q-inst, .q-ko { font-family: var(--font-ko); font-size: 10.5pt; font-weight: 400; line-height: 1.65; letter-spacing: -0.03em; color: var(--ink); }
  .q-en, .mc-opt, .csat-passage { font-family: var(--font-en); font-size: 11pt; font-weight: 400; line-height: 1.65; letter-spacing: 0; color: var(--ink); }
  .q-en { margin-top: 1px; }
  .mc-inline, .mc-stack { margin-top: 3px; }
  .mc-inline { display: flex; flex-wrap: wrap; gap: 2px 12px; }
  .mc-stack { display: flex; flex-direction: column; gap: 2px; }
  .choice-num { display: inline-flex; align-items: center; justify-content: center; width: 15px; height: 15px; margin-right: 4px; border: 1px solid #475569; border-radius: 50%; font-family: "Noto Sans KR", sans-serif; font-size: 8.5pt; font-weight: 600; line-height: 1; color: #1E293B; vertical-align: -2px; flex: 0 0 15px; }
  .mc-key { color: var(--teacher); font-weight: 700; }
  .mc-key .choice-num { border-color: var(--teacher); color: var(--teacher); }
  .unit-hero .choice-num { color: inherit; border-color: currentColor; font-size: .7em; width: 1.3em; height: 1.3em; vertical-align: .08em; }
  .gap { display: inline-block; min-width: 64px; max-width: 100%; border-bottom: 1.5px solid #1B365D; height: 0.9em; vertical-align: baseline; }
  .q-key { margin-top: 2px; font-size: 9.5pt; line-height: 1.5; color: var(--teacher); font-weight: 700; }
  .csat { margin: 0; padding-top: 10px; break-inside: avoid; page-break-inside: avoid; }
  .csat-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; }
  .csat-label { display: inline-block; background: #1B365D; color: #fff; font-family: var(--font-label); font-size: 8pt; font-weight: 700; letter-spacing: 0.04em; padding: 3px 8px; }
  .csat-source { font-size: 8pt; color: var(--muted); font-family: var(--font-ko); letter-spacing: -0.02em; }
  .csat-passage { margin: 0 0 6px; padding: 8px 10px; background: #F8FAFC; border-top: 1px solid #94A3B8; border-bottom: 1px solid #94A3B8; }
  .csat-ask { margin: 8px 0 2px; font-size: 11pt; line-height: 1.65; font-weight: 700; }
  .csat .mc-stack { margin-top: 6px; gap: 5px; }
  .csat .mc-opt { display: grid; grid-template-columns: 18px minmax(0, 1fr); column-gap: 4px; align-items: start; }
  .csat .choice-num { margin-right: 0; margin-top: 4px; }
  .ans-row { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 6px; padding: 3px 0; border-bottom: 1px solid var(--line); break-inside: avoid; }
  .ans-badge { font-family: var(--font-label); font-weight: 700; color: var(--navy); }
  .ans-key { font-weight: 700; font-size: 9.5pt; }
  .ans-exp, .wrong-note { font-size: 9.5pt; color: #475569; line-height: 1.5; }
  .wrong-note { color: var(--teacher); }
  .toc-row { display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; border-bottom: 1px solid var(--line); font-size: 9.5pt; }
  .toc-missing { margin-top: 8px; color: var(--teacher); font-size: 9pt; font-weight: 700; }
  .clinic-sheet .sheet-body { min-height: 0; display: flex; flex-direction: column; }
  .clinic-top { display: flex; justify-content: space-between; align-items: flex-end; gap: 10px; margin: 0 0 6px; flex: 0 0 auto; }
  .clinic-top .sec-head { margin: 0; flex: 0 0 auto; }
  .clinic-checks { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px 12px; font-size: 8pt; font-weight: 700; color: var(--navy); letter-spacing: -0.03em; }
  .clinic-box { display: inline-block; width: 11px; height: 11px; border: 1.25px solid #1B365D; margin-right: 4px; vertical-align: -1px; }
  .clinic-sign { display: inline-block; width: 68px; border-bottom: 1px solid #1B365D; height: 0.9em; vertical-align: -2px; }
  .clinic-table { width: 100%; flex: 1 1 auto; height: 100%; border-collapse: collapse; table-layout: fixed; border-top: 2px solid #1B365D; empty-cells: show; }
  .clinic-table th, .clinic-table td { border-bottom: 1px solid #94A3B8; vertical-align: middle; }
  .clinic-table th:not(:last-child), .clinic-table td:not(:last-child) { border-right: 1px solid #CBD5E1; }
  .clinic-table th { height: 9mm; padding: 0 7px; font-size: 8pt; font-weight: 700; color: #fff; background: #1B365D; text-align: left; letter-spacing: -0.02em; }
  .clinic-table td { height: calc((100% - 9mm) / var(--clinic-rows, 9)); min-height: 66px; padding: 4px 7px; }
  .clinic-table th.clinic-meta, .clinic-table td.clinic-meta { width: 14%; }
  .clinic-table th.clinic-sentence, .clinic-table td.clinic-sentence { width: 48%; }
  .clinic-table th.clinic-reason, .clinic-table td.clinic-reason { width: 38%; }
  .clinic-table tr.zebra td { background: #F8FAFC; }
  .clinic-en { font-family: var(--font-en); font-weight: 600; letter-spacing: 0; margin-left: 3px; color: rgba(255,255,255,.88); }
  .clinic-meta-cell { display: flex; flex-direction: column; justify-content: center; gap: 5px; height: 100%; min-height: 54px; }
  .clinic-meta-line { display: flex; align-items: baseline; gap: 4px; }
  .clinic-meta-lab { flex: 0 0 auto; font-family: var(--font-label); font-size: 6.5pt; font-weight: 700; letter-spacing: 0.06em; color: #94A3B8; }
  .clinic-meta-blank { flex: 1 1 auto; border-bottom: 1px solid #CBD5E1; min-width: 0; height: 0.85em; }
  .clinic-sentence { position: relative; }
  .clinic-guide { position: absolute; left: 7px; right: 7px; top: 50%; border-bottom: 1px dashed #E2E8F0; pointer-events: none; }
  .clinic-reason { vertical-align: top; }
  .cornell-sheet { word-break: keep-all; overflow-wrap: break-word; }
  .cornell-sheet .sheet-body { min-height: 0; display: flex; flex-direction: column; height: 100%; padding-bottom: 1.2mm; }
  .cornell-frame { flex: 1 1 auto; min-height: 0; height: 100%; display: flex; flex-direction: column; }
  .cornell-top { flex: 0 0 24mm; height: 24mm; display: flex; flex-direction: column; justify-content: space-between; }
  .cornell-title-row { display: flex; justify-content: space-between; align-items: flex-end; gap: 10px; }
  .cornell-kicker { display: block; font-family: var(--font-label); font-weight: 700; font-size: 7.5pt; letter-spacing: 0.12em; color: #D97706; }
  .cornell-title { margin: 1px 0 0; font-family: var(--font-ko); font-size: 16pt; line-height: 1.15; font-weight: 700; color: #1B365D; letter-spacing: -0.03em; }
  .cornell-checks { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 4px 10px; font-size: 8pt; font-weight: 700; color: #1B365D; letter-spacing: -0.03em; }
  .cornell-box { display: inline-block; width: 11px; height: 11px; border: 1.25px solid #1B365D; margin-right: 4px; vertical-align: -1px; background: #fff; }
  .cornell-sign { display: inline-block; width: 72px; border-bottom: 1px solid #1B365D; height: 0.85em; vertical-align: -2px; }
  .cornell-meta { display: flex; height: 9mm; border: 1px solid #CBD5E1; border-radius: 4px; background: #fff; overflow: hidden; }
  .cornell-meta-cell { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 0 8px; font-size: 8pt; color: #1E293B; }
  .cornell-meta-cell + .cornell-meta-cell { border-left: 1px solid #CBD5E1; }
  .cornell-meta-unit { width: 16%; }
  .cornell-meta-topic { width: 58%; }
  .cornell-meta-date { width: 26%; }
  .cornell-meta-lab { font-family: var(--font-label); font-weight: 700; font-size: 7pt; letter-spacing: 0.06em; color: #1B365D; flex: 0 0 auto; }
  .cornell-meta-write { flex: 1 1 auto; min-width: 0; color: #64748B; letter-spacing: 0.04em; }
  .cornell-guide { flex: 0 0 auto; margin: 1.4mm 0 1.6mm; font-size: 8pt; line-height: 1.35; color: #64748B; letter-spacing: -0.02em; }
  .cornell-guide .choice-num { width: auto; height: auto; margin: 0 1px 0 0; border: 0; border-radius: 0; font-size: 8pt; vertical-align: baseline; flex: 0 0 auto; color: #64748B; }
  .cornell-main { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: 30% 70%; border-top: 1.5px solid #1B365D; border-bottom: 1.5px solid #1B365D; }
  .cornell-col { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  .cornell-cue { background: #F8FAFC; border-right: 1.5px solid #1B365D; }
  .cornell-notes { background: #fff; }
  .cornell-colhead { flex: 0 0 9.5mm; height: 9.5mm; display: flex; align-items: center; gap: 6px; padding: 0 10px; background: #EEF2F7; border-bottom: 1px solid #94A3B8; font-size: 8pt; color: #1B365D; letter-spacing: -0.02em; }
  .cornell-col-en { font-family: var(--font-label); font-weight: 700; font-size: 8pt; letter-spacing: 0.08em; color: #1B365D; }
  .cornell-col-ko { color: #64748B; font-weight: 600; }
  .cornell-lines { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; padding: 0 10px; }
  .cornell-line { flex: 1 1 0; min-height: 0; }
  .cornell-cue .cornell-line { border-bottom: 1px dashed #E2E8F0; }
  .cornell-notes .cornell-line { border-bottom: 1px solid #CBD5E1; }
  .cornell-line.is-last { border-bottom: none; }
  .cornell-summary { flex: 0 0 48mm; height: 48mm; display: flex; flex-direction: column; }
  .cornell-sumhead { flex: 0 0 8.5mm; height: 8.5mm; display: flex; align-items: center; gap: 6px; padding: 0 10px 0 8px; background: #fff; border-left: 3px solid #D97706; font-size: 8pt; color: #1B365D; }
  .cornell-sumlines { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; padding: 0 10px; }
  .summary-line { flex: 1 1 0; min-height: 0; border-bottom: 1px solid #CBD5E1; }
  .review-table { width: 100%; border-collapse: collapse; table-layout: fixed; border-top: 1.5px solid #1B365D; empty-cells: show; }
  .review-table th, .review-table td { border-bottom: 1px solid #CBD5E1; }
  .review-table th:not(:last-child), .review-table td:not(:last-child) { border-right: 1px solid #CBD5E1; }
  .review-table th { height: 28px; padding: 0 6px; font-size: 8pt; font-weight: 700; color: #1B365D; background: #F8FAFC; text-align: left; }
  .review-table td { height: 44px; padding: 0 6px; }
  .review-table tr.zebra td { background: #F8FAFC; }
  .cover-sheet { padding: 0; background: var(--theme-bg); color: var(--theme-ink); }
  .cover-sheet.theme-light { --theme-bg:#F8FAFC; --theme-primary:#1B365D; --theme-accent:#D99B26; --theme-ink:#1B365D; --theme-muted:#64748B; --theme-foot:#1B365D; --theme-foot-ink:#F8FAFC; --theme-line:rgba(27,54,93,.2); }
  .cover-sheet.theme-navy { --theme-bg:#1B365D; --theme-primary:#FFFFFF; --theme-accent:#D99B26; --theme-ink:#FFFFFF; --theme-muted:rgba(255,255,255,.72); --theme-foot:#12243F; --theme-foot-ink:#F8FAFC; --theme-line:rgba(255,255,255,.24); }
  .cover { height: 100%; display: grid; grid-template-rows: 15% 45% 25% 15%; background: var(--theme-bg); color: var(--theme-ink); }
  .cover-top { display: flex; justify-content: space-between; align-items: flex-start; padding: 14mm 16mm 0; }
  .cover-brand { font-family: var(--font-label); font-weight: 800; letter-spacing: 0.18em; font-size: 13pt; }
  .cover-series { margin-top: 4px; font-family: var(--font-label); font-weight: 700; letter-spacing: 0.12em; font-size: 7pt; color: var(--theme-muted); }
  .cover-edition { margin-top: 6px; font-family: var(--font-label); font-weight: 700; letter-spacing: 0.14em; font-size: 7.5pt; color: var(--theme-accent); }
  .cover-pill { border: 1px solid var(--theme-ink); border-radius: 999px; padding: 4px 10px; font-family: var(--font-label); font-weight: 700; font-size: 7.5pt; letter-spacing: 0.14em; }
  .cover-hero { display: grid; grid-template-columns: 38% 1fr; align-items: center; padding: 0 16mm; gap: 6mm; min-height: 0; }
  .cover-vol-label { font-family: var(--font-label); font-weight: 700; letter-spacing: 0.22em; font-size: 9pt; color: var(--theme-accent); }
  .cover-num { font-family: var(--font-label); font-weight: 900; font-size: 110pt; line-height: 0.8; letter-spacing: -0.045em; color: var(--theme-accent); }
  .cover-kicker { font-family: var(--font-ko); font-weight: 700; font-size: 11pt; letter-spacing: -0.03em; color: var(--theme-muted); }
  .cover-title { margin: 4px 0 0; font-family: var(--font-ko); font-weight: 900; font-size: 34pt; line-height: 1.25; letter-spacing: -0.04em; color: var(--theme-ink); }
  .cover-accent { width: 60px; height: 4px; background: var(--theme-accent); margin-top: 12px; }
  .cover-goal { margin: 8px 0 0; font-size: 10pt; line-height: 1.45; color: var(--theme-muted); }
  .cover-index { padding: 0 14mm 0 16mm; min-height: 0; display: flex; flex-direction: column; }
  .cover-index-label { font-family: var(--font-label); font-weight: 800; letter-spacing: 0.16em; font-size: 8pt; color: var(--theme-accent); margin-bottom: 4px; }
  .cover-index-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 28px; align-content: start; }
  .cover-unit { display: grid; grid-template-columns: 30px minmax(0, 1fr) 24px; gap: 4px; align-items: start; border-top: 1px solid var(--theme-line); padding: 4px 0; font-size: 9pt; line-height: 1.35; min-width: 0; }
  .cover-code { font-family: var(--font-label); font-weight: 800; letter-spacing: 0.02em; color: var(--theme-accent); }
  .cover-name { display: block; min-width: 0; overflow: hidden; word-break: keep-all; overflow-wrap: break-word; }
  .cover-page { font-family: var(--font-label); font-weight: 700; font-size: 8.5pt; color: var(--theme-muted); text-align: right; white-space: nowrap; }
  .cover-unit.is-waiting .cover-name { color: var(--theme-muted); }
  .cover-bottom { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; padding: 7mm 16mm 11mm; background: var(--theme-foot); color: var(--theme-foot-ink); }
  .cover-write { display: flex; flex-direction: column; gap: 6px; }
  .cover-field { display: flex; align-items: center; gap: 8px; background: #FFFFFF; color: #1B365D; border-radius: 6px; padding: 6px 10px; min-width: 64mm; font-family: var(--font-label); font-weight: 700; letter-spacing: 0.12em; font-size: 8pt; }
  .cover-field i { display: block; flex: 1 1 auto; border-bottom: 1px solid #1B365D; height: 0.9em; }
  .cover-pub { text-align: right; }
  .cover-barcode { width: 38mm; height: 12mm; display: block; margin-left: auto; fill: currentColor; }
  .cover-pub-line { margin-top: 3px; font-family: var(--font-label); font-weight: 700; letter-spacing: 0.08em; font-size: 6.5pt; }
  .cover-page-quiet { margin-top: 2px; font-family: var(--font-label); font-size: 7pt; letter-spacing: 0.08em; opacity: 0.72; }
  .probe-full { width: 184mm; }
  .probe-half { width: calc((184mm - 28px) / 2); }
  .probe-full [data-bid], .probe-half [data-bid] { margin: 0; }
  @media screen {
    body { padding: 16px 0 32px; }
    .a4-sheet { margin: 0 auto 16px; }
  }
  @media print {
    body { background: #fff; padding: 0; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .a4-sheet { margin: 0; break-after: page; page-break-after: always; }
    .a4-sheet:last-child { break-after: auto; page-break-after: auto; }
    .q-item, .q-row, .flow-row, .concept, .ex, .write-block, .csat, .ans-row, .step-table { break-inside: avoid; page-break-inside: avoid; }
    .q-lead, .sec-head { break-after: avoid; page-break-after: avoid; }
  }
  @page { size: A4 portrait; margin: 0; }
  `;
}

function chromeHeader(unit, edition) {
  const badge = edition === 'teacher'
    ? 'TEACHER EDITION'
    : (edition === 'answer' ? 'ANSWER KEY' : 'STUDENT WORKBOOK');
  const cls = edition === 'teacher' ? 'teacher' : (edition === 'answer' ? 'answer' : '');
  const code = String(unit.unit_number).padStart(3, '0');
  return '<div class="running-header"><div class="run-left"><img class="run-emblem" alt="" src="' + SALT_EMBLEM
    + '"><span class="run-brand">SALT ACADEMY</span><span class="run-sep">|</span><span class="run-series">UNIT '
    + code + ' · ' + stampChoiceNums(escapeHtml(unit.title)) + '</span></div><span class="run-badge ' + cls + '">' + badge + '</span></div>';
}

function chromeFooter(unit, page, total) {
  const code = String(unit.unit_number).padStart(3, '0');
  return '<div class="sheet-foot"><div>UNIT ' + code + ' · ' + stampChoiceNums(escapeHtml(unit.title)) + '</div><span class="page-pill">PAGE '
    + page + ' / ' + total + '</span></div>';
}

const CLINIC_ROWS = 9;

function clinicRunning(edition, series) {
  const badge = edition === 'teacher' ? 'TEACHER EDITION' : (edition === 'answer' ? 'ANSWER KEY' : 'STUDENT WORKBOOK');
  const cls = edition === 'teacher' ? 'teacher' : (edition === 'answer' ? 'answer' : '');
  return '<div class="running-header"><div class="run-left"><img class="run-emblem" alt="" src="' + SALT_EMBLEM
    + '"><span class="run-brand">SALT ACADEMY</span><span class="run-sep">|</span><span class="run-series">'
    + stampChoiceNums(escapeHtml(series)) + ' · 오답노트</span></div><span class="run-badge ' + cls + '">'
    + badge + '</span></div>';
}

function clinicBody(label) {
  const title = label ? ('오답노트 ' + label) : '오답노트';
  const rows = [];
  for (let row = 1; row <= CLINIC_ROWS; row++) {
    const zebra = row % 2 === 0 ? ' class="zebra"' : '';
    rows.push('<tr' + zebra + '>'
      + '<td class="clinic-meta"><div class="clinic-meta-cell">'
      + '<div class="clinic-meta-line"><span class="clinic-meta-lab">UNIT</span><span class="clinic-meta-blank"></span></div>'
      + '<div class="clinic-meta-line"><span class="clinic-meta-lab">NO.</span><span class="clinic-meta-blank"></span></div>'
      + '</div></td>'
      + '<td class="clinic-sentence"><div class="clinic-guide" aria-hidden="true"></div></td>'
      + '<td class="clinic-reason"></td></tr>');
  }
  return '<div class="clinic-top"><div class="sec-head"><span class="step-tag">NOTE</span><h2>' + title
    + '</h2></div><div class="clinic-checks"><span><i class="clinic-box"></i>1차 오답 완료</span>'
    + '<span><i class="clinic-box"></i>2차 재확인</span><span>선생님 확인: <i class="clinic-sign"></i></span></div></div>'
    + '<table class="clinic-table"><thead><tr>'
    + '<th class="clinic-meta">단원 · 번호</th>'
    + '<th class="clinic-sentence">바른 문장 <span class="clinic-en">(Correct Sentence)</span></th>'
    + '<th class="clinic-reason">문법 규칙 및 오답 이유</th></tr></thead><tbody>'
    + rows.join('') + '</tbody></table>';
}

// Last resort when no even split of the content exists: a plain note page so
// the chapter still ends on a left-hand sheet. Normal units never use it.
function memoSheet(unit, edition, page, total) {
  const rows = [];
  for (let row = 1; row <= 14; row++) rows.push('<tr' + (row % 2 === 0 ? ' class="zebra"' : '') + '><td></td></tr>');
  return '<section class="a4-sheet review-sheet">' + chromeHeader(unit, edition)
    + '<div class="sheet-body">' + sectionHeading('MEMO', '필기 공간')
    + '<table class="review-table"><thead><tr><th>메모</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>'
    + chromeFooter(unit, page, total) + '</section>';
}

function sheetHtml(unit, edition, sheet, page, total, printedIds) {
  if (sheet.memo) return memoSheet(unit, edition, page, total);
  const { rows, squeeze, extra } = sheet;
  const inner = rows.map((row, index) => {
    const html = row.blocks.map((b) => b[edition]).join('');
    const cls = row.half ? 'q-row' : (row.lead ? 'flow-row flow-lead' : 'flow-row');
    // Wide questions use the same vertical rhythm as the two-column grid.
    const margin = index && row.question && rows[index - 1].question
      ? ' style="margin-top:var(--question-gap)"' : '';
    return '<div class="' + cls + '"' + margin + '>' + html + '</div>';
  }).join('');
  // Zoom applies to margins and writing lines too. Keep their *printed*
  // dimensions above the same floors used for the unscaled probes.
  const vars = [
    '--question-gap:' + (Math.ceil(28 / squeeze) + extra) + 'px',
    '--section-gap:' + (Math.ceil(8 / squeeze) + extra) + 'px',
    '--lead-gap:' + (Math.ceil(22 / squeeze) + extra) + 'px',
    '--writing-line-gap:' + Math.ceil(28 / squeeze) + 'px'
  ];
  const opener = rows[0].role === 'hero';
  const manifest = opener ? ' data-printed-ids="' + escapeHtml(JSON.stringify(printedIds)) + '"' : '';
  return '<section class="a4-sheet' + (opener ? ' sheet-open' : '') + '" style="' + vars.join(';') + '"' + manifest + '>'
    + (opener ? '' : chromeHeader(unit, edition))
    + '<div class="sheet-body"><div class="sheet-fit" style="flex:none;zoom:' + squeeze + '">' + inner + '</div></div>'
    + chromeFooter(unit, page, total) + '</section>';
}

function extractSheets(html) {
  const src = String(html || '');
  const starts = [];
  const re = /<section class="a4-sheet[\s"]/g;
  let match;
  while ((match = re.exec(src))) starts.push(match.index);
  return starts.map((from, index) => {
    const to = index + 1 < starts.length ? starts[index + 1] : src.length;
    const chunk = src.slice(from, to);
    const close = chunk.lastIndexOf('</section>');
    return close >= 0 ? chunk.slice(0, close + '</section>'.length) : chunk;
  });
}

function fontLinks() {
  return '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;600&family=Montserrat:wght@700;800;900&family=Noto+Sans:wght@400;600&family=Noto+Sans+KR:wght@400;600;700;900&display=swap">';
}

function renumberSheet(sheet, page, total) {
  return String(sheet).replace(/(<span class="page-pill">)PAGE\s+\d+\s*\/\s*\d+/, '$1PAGE ' + page + ' / ' + total);
}

function blankLeaf() {
  return '<section class="a4-sheet blank-sheet"><div class="sheet-body"></div></section>';
}

function coverTheme(theme) {
  return theme === 'navy' ? 'navy' : 'light';
}

function coverTitle(title) {
  const clean = plainMarks(title);
  const bits = clean.split('·').map((part) => part.trim()).filter(Boolean);
  if (bits.length < 3) return escapeHtml(clean);
  const mid = Math.ceil(bits.length / 2);
  return escapeHtml(bits.slice(0, mid).join('·')) + '<br>' + escapeHtml(bits.slice(mid).join('·'));
}

function barcodeSvg() {
  const widths = [2, 1, 3, 1, 2, 2, 1, 4, 1, 2, 1, 3, 2, 1, 1, 2, 3, 1, 2, 1, 4, 1, 2, 1];
  let x = 0;
  const rects = widths.map((w, i) => {
    const h = i % 4 === 0 ? 34 : 42;
    const y = 42 - h;
    const rect = '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"/>';
    x += w + 1.4;
    return rect;
  }).join('');
  return '<svg class="cover-barcode" viewBox="0 0 ' + x.toFixed(1) + ' 42" aria-hidden="true">' + rects + '</svg>';
}

function coverEntries(parts, missing) {
  return parts.map((part) => ({
    code: part.code,
    title: part.title,
    page: part.page || part.start || null
  })).concat((missing || []).map((unit) => ({
    code: unit.code,
    title: unit.title,
    page: null
  }))).sort((a, b) => String(a.code).localeCompare(String(b.code)));
}

function coverSheet(volume, edition, toc, missing, total, theme) {
  const name = coverTheme(theme);
  const part = String(volume.part || volume.volume).padStart(2, '0');
  const vol = String(volume.volume).padStart(2, '0');
  const editionLine = edition === 'teacher'
    ? 'TEACHER EDITION'
    : (edition === 'answer' ? 'ANSWER KEY' : 'STUDENT WORKBOOK');
  const items = coverEntries(toc, missing).map((item) => {
    const pageNo = Number(item.page);
    const page = pageNo > 0 ? String(pageNo) : '';
    return '<div class="cover-unit' + (page ? '' : ' is-waiting') + '"><span class="cover-code">'
      + escapeHtml(item.code) + '</span><span class="cover-name">' + escapeHtml(plainMarks(item.title))
      + '</span><span class="cover-page">' + page + '</span></div>';
  }).join('');
  return '<section class="a4-sheet cover-sheet theme-' + name + '"><div class="cover">'
    + '<header class="cover-top"><div><div class="cover-brand">SALT ACADEMY</div>'
    + '<div class="cover-series">MIDDLE SCHOOL ENGLISH GRAMMAR SERIES</div>'
    + '<div class="cover-edition">' + editionLine + '</div></div>'
    + '<div class="cover-pill">MONTHLY EDITION</div></header>'
    + '<div class="cover-hero"><div class="cover-numblock"><div class="cover-vol-label">VOLUME</div>'
    + '<div class="cover-num">' + vol + '</div></div><div class="cover-titleblock">'
    + '<div class="cover-kicker">중등 영문법 마스터 · Part ' + part + '</div>'
    + '<h1 class="cover-title">' + coverTitle(volume.title) + '</h1>'
    + '<div class="cover-accent"></div>'
    + (volume.goal ? '<p class="cover-goal">' + escapeHtml(volume.goal) + '</p>' : '')
    + '</div></div>'
    + '<div class="cover-index"><div class="cover-index-label">CONTENTS</div><div class="cover-index-grid">'
    + items + '</div></div>'
    + '<footer class="cover-bottom"><div class="cover-write"><div class="cover-field"><span>NAME</span><i></i></div>'
    + '<div class="cover-field"><span>CLASS</span><i></i></div></div><div class="cover-pub">'
    + barcodeSvg() + '<div class="cover-pub-line">SALT ACADEMY PUBLISHING · SONGDO</div>'
    + '</div></footer></div></section>';
}

function bookClinicSheet(volume, edition, page, total, index, count) {
  const label = count > 1 ? String(index) : '';
  return '<section class="a4-sheet clinic-sheet" style="--clinic-rows:' + CLINIC_ROWS + '">'
    + clinicRunning(edition, volume.title)
    + '<div class="sheet-body">' + clinicBody(label) + '</div>'
    + '<div class="sheet-foot"><div>' + escapeHtml(plainMarks(volume.title)) + ' · 오답노트 ' + index + ' / ' + count
    + '</div><span class="page-pill">PAGE ' + page + ' / ' + total + '</span></div></section>';
}

const CORNELL_LINES = 21;

function appendixPages(value) {
  return Math.max(0, Math.min(12, Math.floor(Number(value) || 0)));
}

function cornellRunning(edition, series) {
  const badge = edition === 'teacher' ? 'TEACHER EDITION' : (edition === 'answer' ? 'ANSWER KEY' : 'STUDENT WORKBOOK');
  const cls = edition === 'teacher' ? 'teacher' : (edition === 'answer' ? 'answer' : '');
  return '<div class="running-header"><div class="run-left"><img class="run-emblem" alt="" src="' + SALT_EMBLEM
    + '"><span class="run-brand">SALT ACADEMY</span><span class="run-sep">|</span><span class="run-series">'
    + stampChoiceNums(escapeHtml(series)) + ' · 코넬노트</span></div><span class="run-badge ' + cls + '">'
    + badge + '</span></div>';
}

function cornellLines(kind) {
  const rows = [];
  for (let i = 0; i < CORNELL_LINES; i++) {
    rows.push('<div class="cornell-line' + (i === CORNELL_LINES - 1 ? ' is-last' : '') + '"></div>');
  }
  return '<div class="cornell-lines cornell-lines-' + kind + '">' + rows.join('') + '</div>';
}

function cornellBody(index) {
  const guide = index === 1
    ? '<p class="cornell-guide">작성 순서: ① 수업 중 NOTES 정리  →  ② 복습하며 CUE에 질문·키워드·함정 적기  →  ③ SUMMARY에 핵심 2~3줄 요약</p>'
    : '';
  const summaryLines = [];
  for (let i = 0; i < 4; i++) summaryLines.push('<div class="summary-line"></div>');
  return '<div class="cornell-frame">'
    + '<div class="cornell-top"><div class="cornell-title-row"><div>'
    + '<span class="cornell-kicker">CORNELL</span><h2 class="cornell-title">코넬노트 ' + index + '</h2></div>'
    + '<div class="cornell-checks"><span>복습:</span>'
    + '<span><i class="cornell-box" aria-hidden="true"></i>1차</span>'
    + '<span><i class="cornell-box" aria-hidden="true"></i>2차</span>'
    + '<span><i class="cornell-box" aria-hidden="true"></i>3차</span>'
    + '<span>선생님 확인: <i class="cornell-sign" aria-hidden="true"></i></span></div></div>'
    + '<div class="cornell-meta">'
    + '<div class="cornell-meta-cell cornell-meta-unit"><span class="cornell-meta-lab">UNIT</span><span class="cornell-meta-write">_____</span></div>'
    + '<div class="cornell-meta-cell cornell-meta-topic"><span class="cornell-meta-lab">TOPIC / 단원 제목</span></div>'
    + '<div class="cornell-meta-cell cornell-meta-date"><span class="cornell-meta-lab">DATE</span><span class="cornell-meta-write">____ / ____ / ____</span></div>'
    + '</div></div>'
    + guide
    + '<div class="cornell-main">'
    + '<div class="cornell-col cornell-cue"><div class="cornell-colhead"><span class="cornell-col-en">CUE</span><span class="cornell-col-ko">· 질문 · 키워드 · 함정</span></div>'
    + cornellLines('cue') + '</div>'
    + '<div class="cornell-col cornell-notes"><div class="cornell-colhead"><span class="cornell-col-en">NOTES</span><span class="cornell-col-ko">· 수업 정리 · 공식 · 예문</span></div>'
    + cornellLines('notes') + '</div></div>'
    + '<div class="cornell-summary"><div class="cornell-sumhead"><span class="cornell-col-en">SUMMARY</span><span class="cornell-col-ko">· 한눈에 요약 (핵심 규칙 2~3줄)</span></div>'
    + '<div class="cornell-sumlines">' + summaryLines.join('') + '</div></div></div>';
}

function bookCornellSheet(volume, edition, page, total, index, count) {
  return '<section class="a4-sheet cornell-sheet">'
    + cornellRunning(edition, volume.title)
    + '<div class="sheet-body">' + cornellBody(index) + '</div>'
    + '<div class="sheet-foot"><div>' + escapeHtml(plainMarks(volume.title)) + ' · 코넬노트 ' + index + ' / ' + count
    + '</div><span class="page-pill">PAGE ' + page + ' / ' + total + '</span></div></section>';
}

function logBookPages(pageCount, clinicPages, cornellPages) {
  const pages = Number(pageCount) || 0;
  const even = pages > 0 && pages % 2 === 0;
  const line = '합본 ' + pages + '쪽 (' + (even ? '짝수' : '홀수') + ')'
    + ' · 오답노트 ' + appendixPages(clinicPages) + '쪽 · 코넬노트 ' + appendixPages(cornellPages) + '쪽';
  console.log(line);
  return line;
}

const BOOK_FRONT_PAGES = 3; // Cover and two blank leaves.
function stitchBook(volume, edition, parts, missing, clinicPages, theme, cornellPages) {
  const extra = appendixPages(clinicPages);
  const cornell = appendixPages(cornellPages);
  const front = BOOK_FRONT_PAGES - 1;
  let next = BOOK_FRONT_PAGES + 1;
  const placed = parts.map((part) => {
    const sheets = (part.sheets || []).slice();
    const start = next;
    next += sheets.length;
    return { code: part.code, title: part.title, start, sheets };
  });
  const total = next - 1 + extra + cornell;
  // Chapter sheets already have bound phrases. Applying finishHtml twice can
  // change line breaks after the chapter has been measured.
  const sheets = [finishHtml(coverSheet(volume, edition, placed, missing, total, theme))];
  for (let n = 0; n < front; n++) sheets.push(blankLeaf());
  placed.forEach((part) => {
    part.sheets.forEach((sheet, index) => {
      sheets.push(renumberSheet(sheet, part.start + index, total));
    });
  });
  for (let i = 0; i < extra; i++) {
    sheets.push(finishHtml(bookClinicSheet(volume, edition, next + i, total, i + 1, extra)));
  }
  for (let i = 0; i < cornell; i++) {
    // Keep the circled step numbers in the first-page guide. stampChoiceNums
    // would turn ①②③ into exam-choice badges.
    sheets.push(bindPhrases(bookCornellSheet(volume, edition, next + extra + i, total, i + 1, cornell)));
  }
  const label = edition === 'teacher' ? '교사용' : (edition === 'answer' ? '정답' : '학생용');
  const html = '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>'
    + escapeHtml(volume.volume + '권 ' + plainMarks(scrubTarget(volume.title)) + ' ' + label)
    + '</title>' + fontLinks()
    + '<style>' + styles() + '</style></head><body>' + sheets.join('') + '</body></html>';
  return {
    html,
    pageCount: total,
    even: total > 0 && total % 2 === 0,
    clinicPages: extra,
    cornellPages: cornell,
    toc: placed.map((p) => ({ code: p.code, title: p.title, page: p.start }))
  };
}

function wrapHtml(unit, edition, sheets) {
  const code = String(unit.unit_number).padStart(3, '0');
  const label = edition === 'teacher' ? '교사용' : (edition === 'answer' ? '정답' : '학생용');
  return finishHtml('<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>UNIT ' + code + ' ' + label
    + '</title>' + fontLinks()
    + '<style>' + styles() + '</style></head><body>' + sheets + '</body></html>');
}

const MIN_PRINT_ZOOM = 0.94;

function rowsFrom(blocks, editions, heights) {
  const rows = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const next = blocks[i + 1];
    const half = block.span === 'half';
    const pair = half && next && next.span === 'half' && block.step === next.step;
    const group = pair ? [block, next] : [block];
    if (pair) i++;
    const lead = block[editions[0]].includes('class="q-lead"');
    rows.push({
      blocks: group,
      role: block.role,
      half,
      lead,
      question: editions[0] !== 'answer' && block.role === 'q',
      keepNext: lead || ['hero', 'head', 'break'].includes(block.role),
      heights: editions.map((edition) => Math.max(...group.map((b) => heights[edition + ':' + b.index])))
    });
  }
  return rows;
}

// Keep the best even and odd partition of each prefix. No later pass moves
// rows, so a chain of STEP → shared instruction → first questions stays
// together, and a review leaf never loses an earlier sheet's zoom or gaps.
function fitEvenPages(rows, measured) {
  const best = Array.from({ length: rows.length + 1 }, () => []);
  best[0][0] = { cost: 0, pages: [] };
  for (let start = 0; start < rows.length; start++) {
    if (!best[start].length) continue;
    const cap = (start ? measured.budget : measured.opening) - 8;
    const used = rows[start].heights.map(() => 0);
    for (let end = start; end < rows.length; end++) {
      const row = rows[end];
      const gap = start === end ? 0 : row.lead ? 22 : row.question && rows[end - 1].question ? 28 : 8;
      used.forEach((height, i) => { used[i] = height + gap + row.heights[i]; });
      const tallest = Math.max(...used);
      if (tallest > cap / MIN_PRINT_ZOOM) break;
      if (row.keepNext) continue;
      const shortest = Math.min(...used);
      const gaps = end - start;
      const slack = Math.min(cap - tallest, 0.88 * cap - shortest);
      const extra = gaps ? Math.max(0, Math.min(40, Math.floor(slack / gaps))) : 0;
      const squeeze = Math.min(1, Math.floor(cap / tallest * 1000) / 1000);
      const fill = (shortest + extra * gaps) * squeeze / cap;
      // Prefer a balanced spread with normal-size type. A little extra white
      // space is cheaper than a forced reduction or a nearly empty last page.
      const cost = 1 + (1 - shortest / cap) ** 2 + 100 * Math.max(0, 0.73 - fill) ** 2
        + 20 * (1 - squeeze);
      best[start].forEach((prior, parity) => {
        const target = best[end + 1];
        const score = prior.cost + cost;
        if (target[1 - parity] && target[1 - parity].cost <= score) return;
        const sheet = { rows: rows.slice(start, end + 1), extra, squeeze };
        target[1 - parity] = { cost: score, pages: prior.pages.concat(sheet) };
      });
    }
  }
  const [even, odd] = best[rows.length];
  if (even && (!odd || even.pages.length <= odd.pages.length + 1 || even.cost <= odd.cost + 1)) return even.pages;
  if (odd) return odd.pages.concat({ memo: true });
  const at = best.findLastIndex((entry) => entry.length);
  throw new Error('A4 한 쪽에 제목과 본문을 함께 배치할 수 없습니다: ' + rows[at].blocks[0].id);
}

async function launchBrowser() {
  const { launchChromium } = require('../chromiumLaunch');
  return launchChromium({
    defaultViewport: { width: 1200, height: 1600 },
    args: ['--font-render-hinting=none']
  });
}

async function preparePage(page, html) {
  await page.setViewport({ width: 1200, height: 1600, deviceScaleFactor: 1 });
  await page.emulateMediaType('print');
  // Wait for stylesheet loading before querying fonts. A late font swap
  // between the geometry check and printToPDF can move an entire row.
  await page.setContent(html, { waitUntil: 'load', timeout: 45000 });
  await page.evaluate(() => Promise.race([
    document.fonts.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error('인쇄용 글꼴 로딩 지연')), 15000))
  ]));
}

async function withBrowserRetry(work) {
  const { isTargetClosed } = require('../chromiumLaunch');
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const browser = await launchBrowser();
    try {
      return await work(browser);
    } catch (err) {
      lastErr = err;
      if (!isTargetClosed(err) || attempt === 2) throw err;
    } finally {
      await browser.close().catch(() => {});
    }
  }
  throw lastErr;
}

function measureHtml(blocks, unit) {
  // Contain child margins just like a flex item on the final sheet.
  const probe = (b) => '<div style="display:flow-root" data-bid="' + escapeHtml(b.measureId) + '">'
    + b.html + '</div>';
  const full = blocks.filter((b) => b.span !== 'half' && b.role !== 'hero').map(probe).join('');
  const half = blocks.filter((b) => b.span === 'half').map(probe).join('');
  const heroes = blocks.filter((b) => b.role === 'hero').map(probe).join('');
  const budgetSheet = '<section class="a4-sheet" id="budget-sheet">' + chromeHeader(unit, 'student')
    + '<div class="sheet-body" id="budget-body"></div>' + chromeFooter(unit, 1, 1) + '</section>'
    + '<section class="a4-sheet sheet-open"><div class="sheet-body" id="opening-body"></div>'
    + chromeFooter(unit, 1, 1) + '</section>';
  return wrapHtml(unit, 'student', budgetSheet
    + '<div class="probe-full sheet-open">' + heroes + '</div>'
    + '<div class="probe-full">' + full + '</div><div class="probe-half">' + half + '</div>');
}

async function measureBlocks(page, blocks, unit) {
  await preparePage(page, measureHtml(blocks, unit));
  return page.evaluate(() => {
    const heights = {};
    document.querySelectorAll('[data-bid]').forEach((el) => {
      heights[el.getAttribute('data-bid')] = el.getBoundingClientRect().height;
    });
    function capacity(id) {
      const body = document.getElementById(id);
      const cs = getComputedStyle(body);
      return body.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    }
    return { heights, budget: capacity('budget-body'), opening: capacity('opening-body') };
  });
}

const { inspectPrint, assertFits, verifyPdf, MAX_OVERFLOW } = require('./printCheck');

async function checkedPdf(rendered) {
  const { pdf, sheets } = await withBrowserRetry(async (browser) => {
    const page = await browser.newPage();
    await preparePage(page, rendered.html);
    const check = await inspectPrint(page, rendered);
    assertFits(check.fit, rendered.edition);
    const bytes = await page.pdf({ printBackground: true, preferCSSPageSize: true });
    return { pdf: Buffer.from(bytes), sheets: check.sheets };
  });
  await verifyPdf(pdf, sheets, rendered.edition);
  return pdf;
}

function expectedIds(unit) {
  const { questions, csat } = practiceSet(unit);
  if (!unit.preview && unit.problems.csat_preview && !csat) throw new Error('수능 맛보기 문항 누락');
  const ids = questions.map((q) => {
    if (!String(q.question || '').trim() || !String(q.answer || '').trim()) {
      throw new Error('문항 또는 정답 누락: ' + q.id);
    }
    return String(q.id);
  });
  if (!ids.length || ids.some((id) => !id.trim()) || new Set(ids).size !== ids.length) {
    throw new Error('인쇄 문항 ID 누락 또는 중복: UNIT ' + unit.unit_number);
  }
  return ids;
}

// Column pairing and pagination preserve source order. Stamp *before*
// measuring so the probes contain real numbers and ranges, not longer tokens.
function numberedBlocks(specs, editions, measureList) {
  const pad = (n) => String(n).padStart(2, '0');
  let numbered = 0;
  return specs.map(({ id, span, role, step, html }, index) => {
    const block = { id, index, span, role, step };
    for (const edition of editions) {
      let content = html(edition);
      if (content.includes('data-qid="')) content = content.replace('{{QNUM}}', pad(numbered + 1));
      if (content.includes('class="q-lead"')) {
        content = content.replace(/\{\{LEAD:(\d+)\}\}/, (_, count) => pad(numbered + 1) + '–' + pad(numbered + Number(count)));
      }
      block[edition] = content;
      measureList.push({ measureId: edition + ':' + index, role, span, html: block[edition] });
    }
    if (block[editions[0]].includes('data-qid="')) numbered++;
    return block;
  });
}

async function buildUnit(doc) {
  const unit = normalizeUnit(doc);
  for (const key of ['concept_check', 'basic', 'advanced']) {
    if (doc.problems?.[key]?.length > unit.problems[key].length) throw new Error('빈 문항 누락: ' + key);
  }
  // Binding, sealing and database key ordering do not change the layout.
  // Keep the run's own generation timestamp so force runs always measure anew.
  const { curriculum_hash, curriculum_version, publication_id, generation_id, content_hash, pipeline_qa, ...copy } = unit;
  const cacheKey = publication.digest([copy, pipeline_qa?.generated_at]);
  if (buildCache.has(cacheKey)) return buildCache.get(cacheKey);

  const printedIds = expectedIds(unit);
  const measureList = [];
  const paired = ['student', 'teacher'];
  const book = numberedBlocks(bookSpecs(unit), paired, measureList);
  const answers = numberedBlocks(answerSpecs(unit), ['answer'], measureList);

  const built = await withBrowserRetry(async (browser) => {
    const page = await browser.newPage();
    const measured = await measureBlocks(page, measureList, unit);
    const editions = {};
    const blockPages = {};
    async function paginate(blocks, names) {
      const rows = rowsFrom(blocks, names, measured.heights);
      const pages = fitEvenPages(rows, measured);
      if (names.includes('student')) {
        pages.forEach((sheet, i) => {
          for (const row of sheet.rows || []) {
            for (const block of row.blocks) blockPages[block.id] = i + 1;
          }
        });
      }
      for (let attempt = 0; attempt <= 3; attempt++) {
        for (const edition of names) {
          const sheets = pages.map((sheet, i) => sheetHtml(unit, edition, sheet, i + 1, pages.length, printedIds));
          const html = wrapHtml(unit, edition, sheets.join(''));
          await preparePage(page, html);
          const { fit } = await inspectPrint(page, { edition, pageCount: pages.length, printedIds });
          editions[edition] = { html, fit };
        }
        if (names.every((name) => editions[name].fit.max <= MAX_OVERFLOW)) return;
        if (attempt === 3) break;
        // Tighten once per shared sheet, not once per edition. Remove only
        // discretionary spacing before attempting a small type adjustment.
        pages.forEach((sheet, index) => {
          const over = Math.max(...names.map((name) => editions[name].fit.pages[index].overflow));
          if (sheet.memo || over <= MAX_OVERFLOW) return;
          if (sheet.extra) sheet.extra = 0;
          else {
            const cap = index ? measured.budget : measured.opening;
            sheet.squeeze = Math.max(MIN_PRINT_ZOOM, Math.floor(sheet.squeeze * cap / (cap + over + 6) * 1000) / 1000);
          }
        });
      }
      for (const name of names) assertFits(editions[name].fit, name);
    }

    await paginate(book, paired);
    await paginate(answers, ['answer']);
    return {
      unitNumber: unit.unit_number,
      title: unit.title,
      phase: 1,
      budget: measured.budget,
      blockPages,
      printedIds,
      editions
    };
  });
  if (buildCache.size >= 32) buildCache.delete(buildCache.keys().next().value);
  buildCache.set(cacheKey, built);
  return built;
}

// The lecture follows the measured student edition, not an AI estimate or
// the separately paginated answer key. A standalone UNIT starts at page 1.
async function lectureSource(unitNumber, rows) {
  const unit = curriculumUnit(unitNumber);
  if (!unit) throw Object.assign(new Error('단원을 찾을 수 없습니다.'), { statusCode: 404 });
  const units = volumeUnits(unit.volume);
  const snapshot = rows || await store.snapshot(units.map((u) => u.number));
  const doc = snapshot.get(unit.number)?.document;
  if (!doc) throw Object.assign(new Error('교재 단원을 먼저 생성하세요.'), { statusCode: 409 });
  const bound = !!doc.publication_id && units.every((u) => {
    const row = snapshot.get(u.number);
    return row?.document?.publication_id === doc.publication_id && row.pages?.student > 0;
  });
  const offset = bound ? units.filter((u) => u.number < unit.number)
    .reduce((sum, u) => sum + snapshot.get(u.number).pages.student, BOOK_FRONT_PAGES) : 0;
  // Retain the approved layout, including on a new server with different
  // fonts. Older manuscripts have no map; measure them on first access.
  const blocks = snapshot.get(unit.number).pages?.blocks || (await buildUnit(doc)).blockPages;
  const pages = Object.fromEntries(Object.entries(blocks).map(([id, page]) => [id, page + offset]));
  const ctx = volumeContexts(units, snapshot).get(unit.number);
  const current = publication.isCurrent(doc, ctx);
  return {
    doc: current ? doc : normalizeUnit(doc), pages, bound, current,
    hash: lectures.sourceHash(current ? doc.content_hash : publication.digest(doc), offset, snapshot.get(unit.number).pages?.blocks)
  };
}

// Run only after the book transaction commits. A slide error is recoverable
// from the saved manuscript and must never trigger paid manuscript retries.
async function autoLectures(job, rows, numbers = rows.keys()) {
  job.lectures = [];
  for (const n of numbers) {
    const code = String(n).padStart(3, '0');
    touchJob(job, { progress: { pct: 99, message: code + '강 인강 슬라이드와 대본을 준비합니다.' } });
    try {
      const source = await lectureSource(n, rows);
      job.lectures.push(await lectures.auto(source));
    } catch (err) {
      console.warn('[textbook] lecture', code, briefError(err));
      job.lectures.push({ unitNumber: n, status: 'error', error: briefError(err) });
    }
  }
}

async function renderUnit(unitNumber, edition, source) {
  const record = curriculumUnit(unitNumber);
  if (!record) {
    const err = new Error('단원을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  const units = volumeUnits(record.volume);
  const snapshot = await store.snapshot(units.map((u) => u.number));
  const doc = source === 'sample' ? SAMPLE_UNITS[record.number]
    : source === 'draft' ? (await recentCandidates(record.number)).get(record.number)?.document
    : snapshot.get(record.number).document;
  if (!doc) {
    const err = new Error(record.code + '강 본문은 아직 없습니다. 개념 단원이면 이 단원 생성으로 만듭니다.');
    err.statusCode = 409;
    err.unit = record;
    throw err;
  }
  const editionName = edition === 'teacher' || edition === 'answer' ? edition : 'student';
  const built = await buildUnit(doc);
  const picked = built.editions[editionName];
  const usedGenerated = source !== 'sample';
  const stale = source === 'draft' || (usedGenerated && !publication.isCurrent(doc, volumeContexts(units, snapshot).get(record.number)));
  return {
    ready: true,
    stale,
    revision: doc.generation_id,
    summary: summarizeUnitDoc(record, doc, picked.fit.pages.length, built.printedIds),
    printedIds: built.printedIds,
    phase: usedGenerated ? 2 : 1,
    source: source === 'draft' ? 'draft' : usedGenerated ? 'generated' : 'sample',
    unit: record,
    edition: editionName,
    html: picked.html,
    pageCount: picked.fit.pages.length,
    even: picked.fit.pages.length % 2 === 0,
    overflowPx: picked.fit.max,
    pages: {
      student: built.editions.student.fit.pages.length,
      teacher: built.editions.teacher.fit.pages.length,
      answer: built.editions.answer.fit.pages.length
    }
  };
}

function summarizeUnitDoc(unitRecord, doc, pageCount, printedIds) {
  const code = String((unitRecord && unitRecord.code) || (doc && doc.unit_number) || '').padStart(3, '0');
  const qa = (doc && doc.pipeline_qa) || {};
  const totalQuestions = qa.total_questions != null
    ? Number(qa.total_questions)
    : draft.listProblems(doc || {}).length;
  const conceptExamples = Array.isArray(qa.step2_concept_examples)
    ? qa.step2_concept_examples
    : ((doc && Array.isArray(doc.concepts) ? doc.concepts : []).map((c) => (
      Array.isArray(c && c.examples) ? c.examples.length : 0
    )));
  const step2Examples = qa.step2_examples != null
    ? Number(qa.step2_examples)
    : conceptExamples.reduce((sum, n) => sum + n, 0);
  const ruleQaPassed = qa.rule_qa_passed != null
    ? !!qa.rule_qa_passed
    : false;
  const geminiSkipped = !!qa.gemini_skipped;
  const geminiIssues = qa.gemini_issues != null ? Number(qa.gemini_issues) : null;
  const pages = Number(pageCount) || 0;
  return {
    code,
    pipelineVersion: Number(doc && doc.pipeline_version) || 0,
    generationId: doc?.generation_id,
    totalQuestions,
    printedQuestions: printedIds ? printedIds.length : qa.printed_questions,
    reserveQuestions: qa.reserve_questions,
    step2Examples,
    step2Printed: qa.step2_representative != null ? qa.step2_representative : qa.step2_printed,
    step2Dictation: qa.step2_lecture != null ? qa.step2_lecture : qa.step2_dictation,
    sourceUnitChecked: qa.source_unit_checked,
    sourceUnitReclassified: qa.source_unit_reclassified,
    step2ConceptExamples: conceptExamples,
    ruleQaPassed,
    geminiIssues,
    geminiAnswered: qa.gemini_answered,
    geminiMismatches: qa.gemini_mismatches,
    replaced: qa.replaced_ids?.length,
    rechecked: qa.rechecked_ids?.length,
    unresolved: qa.unresolved_ids?.length,
    geminiSkipped,
    pageCount: pages,
    even: pages > 0 && pages % 2 === 0
  };
}

function formatVolumeSummaryTable(volumeNumber, rows) {
  const lines = [
    '=== [VOLUME ' + volumeNumber + ' 파이프라인 QA 요약표] ===',
    '| 단원 | 생성 / 예비 / 인쇄 | STEP 2 예문 개수 (대표+강의) | 5단계 코드 QA 통과 | 6단계 제미나이 issues | 응답 / 불일치 | 교체 / 재검수 / 미해결 | 최종 페이지 수(짝수 여부) | 생성 ID |',
    '|---|---|---|---|---|---|---|---|---|'
  ];
  (rows || []).forEach((row) => {
    const exDetail = row.step2Printed != null
      ? (row.step2Examples + ' (' + row.step2Printed + '+' + row.step2Dictation + ')')
      : String(row.step2Examples);
    const qaLabel = row.ruleQaPassed ? 'PASS' : 'FAIL';
    const gemLabel = row.geminiSkipped
      ? 'SKIP (키 없음)'
      : (row.geminiIssues == null ? 'N/A (구버전)' : (row.geminiIssues + '건'));
    const pageLabel = row.pageCount + '쪽 (' + (row.even ? '짝수 OK' : '홀수 FAIL') + ')';
    const fields = (values) => values.map((v) => v ?? '—').join(' / ');
    lines.push('| UNIT ' + row.code + ' | ' + fields([row.totalQuestions, row.reserveQuestions, row.printedQuestions]) + ' | ' + exDetail
      + ' | ' + qaLabel + ' | ' + gemLabel + ' | ' + fields([row.geminiAnswered, row.geminiMismatches])
      + ' | ' + fields([row.replaced, row.rechecked, row.unresolved]) + ' | ' + pageLabel + ' | ' + (row.generationId || '—') + ' |');
  });
  return lines.join('\n');
}

function logVolumeSummary(volumeNumber, rows) {
  const report = formatVolumeSummaryTable(volumeNumber, rows);
  console.log(report);
  return report;
}

async function renderVolume(volumeNumber, edition, clinicPages, theme, cornellPages) {
  const volume = curriculum.volumes.find((item) => item.volume === Number(volumeNumber));
  if (!volume) {
    const err = new Error('권을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  const units = volumeUnits(volume.volume);
  const snapshot = await store.snapshot(units.map((u) => u.number));
  const contexts = volumeContexts(units, snapshot);
  publication.assertVolume(units, contexts, snapshot);
  return bindVolume(volume, units, snapshot, edition, clinicPages, theme, cornellPages);
}

async function bindVolume(volume, units, snapshot, edition, clinicPages, theme, cornellPages) {
  const editionName = edition === 'teacher' || edition === 'answer' ? edition : 'student';
  const parts = [];
  const summary = [];
  for (const unit of units) {
    const stored = snapshot.get(unit.number).document;
    const built = await buildUnit(stored);
    if (stored.pipeline_qa.printed_questions !== built.printedIds.length) {
      throw new Error(unit.code + '강의 인쇄 문항 수가 검수 기록과 다릅니다.');
    }
    const sheets = extractSheets(built.editions[editionName].html);
    summary.push(summarizeUnitDoc(unit, stored, sheets.length, built.printedIds));
    parts.push({
      code: unit.code,
      title: (stored && stored.title) || unit.title,
      sheets
    });
  }
  const book = stitchBook(volume, editionName, parts, [], clinicPages, theme, cornellPages);
  logBookPages(book.pageCount, book.clinicPages, book.cornellPages);
  return {
    volume: volume.volume,
    revision: snapshot.get(units[0].number).document.publication_id,
    title: volume.title,
    theme: coverTheme(theme),
    edition: editionName,
    html: book.html,
    pageCount: book.pageCount,
    even: book.even,
    clinicPages: book.clinicPages,
    cornellPages: book.cornellPages,
    toc: book.toc,
    summary,
    missing: []
  };
}

function checkPreviewRevision(rendered, revision) {
  if (revision && revision !== rendered.revision) {
    throw Object.assign(new Error('미리보기 이후 원고가 변경됐습니다. 새 미리보기를 열고 인쇄하세요.'), { statusCode: 409 });
  }
}

async function renderVolumePdf(volumeNumber, edition, clinicPages, theme, revision, cornellPages) {
  const rendered = await renderVolume(volumeNumber, edition, clinicPages, theme, cornellPages);
  checkPreviewRevision(rendered, revision);
  logVolumeSummary(rendered.volume, rendered.summary);
  const pdf = await checkedPdf(rendered);
  return { pdf, rendered };
}

async function renderUnitPdf(unitNumber, edition, source, revision) {
  const rendered = await renderUnit(unitNumber, edition, source);
  // Drafts finished unit QA but not a volume bind; teachers still download them
  // to review. Saved manuscripts may also be stale after a rule change.
  checkPreviewRevision(rendered, revision);
  const pdf = await checkedPdf(rendered);
  return { pdf, rendered };
}

function claudeModel() {
  return String(process.env.GRAMMAR_TEXTBOOK_CLAUDE_MODEL || process.env.GRAMMAR_CLINIC_CLAUDE_MODEL || 'claude-sonnet-5-5').trim() || 'claude-sonnet-5-5';
}

function geminiModel() {
  return String(process.env.GRAMMAR_TEXTBOOK_GEMINI_MODEL || process.env.GEMINI_MODEL || 'gemini-3.6-flash').trim() || 'gemini-3.6-flash';
}

async function liveAsk(stage, payload) {
  const provider = stage === 'blind' ? 'gemini' : 'claude';
  requireModels();
  let prompt = payload.prompt;
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const result = await askGemini(prompt, {
        provider,
        noGeminiFallback: true,
        systemInstruction: payload.system,
        maxOutputTokens: stage === 'outline' ? 8000 : 32000,
        timeoutMs: stage === 'outline' ? 90000 : 180000,
        responseMimeType: 'application/json',
        jsonThinking: provider === 'claude' ? 'off' : undefined,
        model: provider === 'gemini' ? geminiModel() : claudeModel()
      });
      const text = (result && (result.answer || result.text)) || '';
      const parsed = draft.extractJson(text);
      const truncated = !!(result && result.stopReason === 'max_tokens');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && !truncated) return parsed;
      lastErr = new Error(truncated
        ? provider + ' 응답이 길어 중간에 잘렸습니다.'
        : provider + '가 JSON을 반환하지 않았습니다.');
      lastErr.statusCode = 502;
      console.warn('[textbook]', stage, 'json fail', {
        attempt,
        truncated,
        stop: result && result.stopReason,
        len: String(text).length
      });
    } catch (e) {
      const status = e && Number(e.statusCode);
      if (status && status !== 408 && status !== 429 && status < 500) throw e;
      lastErr = status ? e : new Error(formatGeminiClientError(e));
      if (!lastErr.statusCode) lastErr.statusCode = 502;
      console.warn('[textbook]', stage, 'ask fail', lastErr.message);
    }
    prompt = payload.prompt + '\n이전 응답이 잘렸거나 JSON이 아니었다. 문장은 짧게 쓰고, 완전한 JSON 객체 하나만 반환하라.';
  }
  throw lastErr;
}

function requireModels() {
  if (!isClaudeConfigured() || !hasGeminiKey()) {
    throw Object.assign(new Error('교재 생성에는 Claude와 Gemini 검수 설정이 모두 필요합니다.'), { statusCode: 503 });
  }
}

function volumeUnits(volume) {
  return curriculum.units.filter((u) => u.volume === volume).sort((a, b) => a.number - b.number);
}

function volumeContexts(units, snapshot) {
  const records = units.map((u) => applyStoredCurriculum(u, snapshot.get(u.number)?.curriculum));
  return new Map(records.map((record) => {
    const volume = curriculum.volumes.find((v) => v.volume === record.volume);
    const ctx = draft.attachNeighbors(draft.buildContext(record, volume), records);
    if (record.kind === 'review') {
      ctx.monthUnits = records.filter((u) => u.kind === 'concept' && !u.preview && u.number < record.number)
        .map(({ code, title, objective, mastery }) => ({ code, title, objective, mastery }));
    }
    return [record.number, ctx];
  }));
}

async function saveCurriculum(unitNumber, input) {
  const record = curriculumUnit(unitNumber);
  if (!record) {
    const err = new Error('단원을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  const curriculumText = await store.saveCurriculum(record.number, input || {});
  return { unitNumber: record.number, curriculum: curriculumText };
}

function touchJob(job, patch) {
  Object.assign(job, patch || {});
  job.updatedAt = Date.now();
}

function jobResultPayload(job) {
  if (job.kind === 'volume') {
    return Object.assign({}, jobInfo(job), {
      kind: 'textbook-volume',
      force: !!job.force,
      resume: !!job.resume,
      made: job.made || [],
      skipped: job.skipped || [],
      failed: job.failed || [],
      summary: job.summary || [],
      lectures: job.lectures || []
    });
  }
  if (job.kind === 'candidate') {
    return {
      kind: 'textbook-candidate',
      baseGeneration: job.baseGeneration,
      forced: job.forced,
      unitNumber: job.unitNumber,
      warnings: job.warnings || [],
      pages: job.pages || null,
      document: job.document || null
    };
  }
  const pageCounts = {};
  if (job.editions) {
    ['student', 'teacher', 'answer'].forEach((name) => {
      if (job.editions[name] && job.editions[name].pageCount != null) {
        pageCounts[name] = job.editions[name].pageCount;
      }
    });
  }
  return {
    kind: 'textbook',
    baseGeneration: job.baseGeneration,
    forced: job.forced,
    unitNumber: job.unitNumber,
    warnings: job.warnings || [],
    pages: job.pages || null,
    document: job.document || null,
    summary: job.summary || null,
    lectures: job.lectures || [],
    pageCounts
  };
}

async function persistJob(job) {
  if (!job || !isOpsDbEnabled()) return;
  try {
    await query(
      'INSERT INTO ' + table('grammar_clinic_jobs') +
        ' (id, owner_key, status, progress, result, error, created_at, updated_at) VALUES (' +
        '$1,$2,$3,$4::jsonb,$5::jsonb,$6,to_timestamp($7/1000.0),to_timestamp($8/1000.0)' +
      ') ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, progress = EXCLUDED.progress, ' +
        'result = EXCLUDED.result, error = EXCLUDED.error, updated_at = EXCLUDED.updated_at',
      [
        job.id,
        job.ownerKey || '',
        job.status,
        JSON.stringify(job.progress || {}),
        JSON.stringify(jobResultPayload(job)),
        job.error || null,
        job.createdAt,
        job.updatedAt
      ]
    );
  } catch (e) {
    console.warn('textbook job persist failed', job.id, e.message);
  }
}

function schedulePersist(job) {
  if (!job || !isOpsDbEnabled()) return;
  const now = Date.now();
  if (job._lastPersistAt && now - job._lastPersistAt < 2500 && job.status === 'running') return;
  job._lastPersistAt = now;
  persistJob(job);
}

async function loadJobFromDb(jobId) {
  if (!isOpsDbEnabled()) return null;
  try {
    const r = await query(
      'SELECT * FROM ' + table('grammar_clinic_jobs') + ' WHERE id = $1 LIMIT 1',
      [String(jobId || '')]
    );
    const row = r.rows[0];
    if (!row) return null;
    const result = row.result || {};
    const kindRaw = String(result.kind || '');
    let kind = 'unit';
    if (kindRaw === 'textbook-volume') kind = 'volume';
    else if (kindRaw === 'textbook-candidate') kind = 'candidate';
    else if (kindRaw === 'textbook' || result.unitNumber != null) kind = 'unit';
    else return null; // exam/worksheet jobs share this table

    const job = {
      id: row.id,
      ownerKey: row.owner_key || '',
      status: row.status,
      createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
      updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now(),
      progress: row.progress || {},
      error: row.error || null,
      kind,
      fromDb: true,
      volume: result.volume,
      force: !!result.force,
      resume: !!result.resume,
      made: result.made || [],
      skipped: result.skipped || [],
      failed: result.failed || [],
      summary: result.summary || (kind === 'volume' ? [] : null),
      lectures: result.lectures || [],
      unitNumber: result.unitNumber,
      warnings: result.warnings || [],
      pages: result.pages || null,
      document: result.document || null,
      baseGeneration: result.baseGeneration,
      forced: result.forced,
      pageCounts: result.pageCounts || null
    };

    // Process restart: a "running" row with no live worker is orphaned.
    if (job.status === 'running' && !jobs.has(job.id)) {
      job.status = 'error';
      job.error = '서버가 재시작되어 교재 생성이 중단되었습니다. 같은 권/단원에서 다시 만들어 주세요.';
      job.progress = Object.assign({}, job.progress, { pct: 100, message: job.error });
      job.updatedAt = Date.now();
      await persistJob(job);
    }

    jobs.set(job.id, job);
    return job;
  } catch (e) {
    console.warn('textbook job load failed', jobId, e.message);
    return null;
  }
}

function briefError(err) {
  return String((err && err.message) || '생성에 실패했습니다.').replace(/\s+/g, ' ').slice(0, 180);
}

async function runVolumeSequence(units, hooks) {
  const made = [];
  const skipped = [];
  const failed = [];
  const attempts = Math.max(1, Math.min(8, Number(hooks && hooks.attempts) || 4));
  for (let i = 0; i < units.length; i++) {
    const unit = units[i];
    const info = { index: i, total: units.length, code: unit.code };
    if (await hooks.hasDocument(unit)) {
      skipped.push(unit.code);
      if (hooks.onProgress) hooks.onProgress(Object.assign({ phase: 'skip', attempt: 1, attempts }, info));
      continue;
    }
    let lastErr = null;
    let ok = false;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (hooks.onProgress) {
        hooks.onProgress(Object.assign({
          phase: 'run',
          attempt,
          attempts,
          error: lastErr ? briefError(lastErr) : ''
        }, info));
      }
      try {
        await hooks.generate(unit, attempt);
        made.push(unit.code);
        ok = true;
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!ok) {
      failed.push({
        code: unit.code,
        error: attempts + '번 시도 후 ' + briefError(lastErr)
      });
    }
  }
  return { made, skipped, failed };
}

function publicJob(job, edition) {
  if (job.kind === 'volume') {
    return {
      id: job.id,
      kind: 'volume',
      lectures: job.lectures || [],
      status: job.status,
      progress: job.progress || {},
      error: job.error || null,
      volume: job.volume,
      force: !!job.force,
      made: job.made || [],
      skipped: job.skipped || [],
      failed: job.failed || [],
      summary: job.summary || [],
      ready: job.status === 'done'
    };
  }
  const name = edition === 'teacher' || edition === 'answer' ? edition : 'student';
  const ed = job.editions && job.editions[name];
  const pageCount = ed
    ? ed.pageCount
    : (job.pageCounts && job.pageCounts[name] != null ? job.pageCounts[name] : null);
  return {
    id: job.id,
    kind: 'unit',
    status: job.status,
    progress: job.progress || {},
    error: job.error || null,
    unitNumber: job.unitNumber,
    lectures: job.lectures || [],
    summary: job.summary || null,
    warnings: job.warnings || [],
    ready: job.status === 'done',
    pages: job.pages || null,
    pageCount,
    // Full HTML is only in the live worker; after reload the UI reopens via /preview.
    html: job.status === 'done' && ed ? ed.html : null,
    fromDb: !!job.fromDb
  };
}

async function startGenerateJob(unitNumber, ownerKey, input) {
  const base = curriculumUnit(unitNumber);
  if (!base) {
    const err = new Error('단원을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  requireModels();
  for (const existing of jobs.values()) {
    if (existing.status === 'running' && existing.volume === base.volume) {
      throw Object.assign(new Error('이 권을 생성 중입니다. 완료한 뒤 다시 시도하세요.'), { statusCode: 409 });
    }
    if (existing.status === 'running' && existing.unitNumber === base.number) {
      return { jobId: existing.id, already: true };
    }
  }
  if (input && (input.title != null || input.points != null || input.prerequisite != null)) {
    await store.saveCurriculum(base.number, input);
  }
  const units = volumeUnits(base.volume);
  const before = await store.snapshot(units.map((u) => u.number));
  const ctx = volumeContexts(units, before).get(base.number);
  const record = ctx.unit;
  const job = {
    id: crypto.randomBytes(8).toString('hex'),
    ownerKey: ownerKey || '',
    status: 'running',
    unitNumber: record.number,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    progress: { pct: 1, message: record.code + '강 생성을 시작합니다.' },
    warnings: [],
    error: null
  };
  jobs.set(job.id, job);
  persistJob(job);
  setImmediate(() => {
    runGenerateJob(job, ctx, before).catch((e) => {
      touchJob(job, {
        status: 'error',
        error: e.message || '생성에 실패했습니다.',
        progress: { pct: 100, message: e.message || '생성에 실패했습니다.' }
      });
      persistJob(job);
    });
  });
  return { jobId: job.id, already: false };
}

async function generateCandidate(ctx, generationId, report) {
  const { doc, warnings } = await draft.runDraft(ctx, liveAsk, report);
  report({ pct: 98, message: ctx.unit.code + '강 조판 중…' });
  const built = await buildUnit(doc);
  publication.seal(doc, ctx, generationId, built.printedIds);
  const editions = {};
  ['student', 'teacher', 'answer'].forEach((name) => {
    const fit = built.editions[name].fit;
    editions[name] = {
      html: built.editions[name].html,
      pageCount: fit.pages.length,
      overflowPx: fit.max
    };
  });
  const pages = {
    student: editions.student.pageCount,
    teacher: editions.teacher.pageCount,
    answer: editions.answer.pageCount,
    blocks: built.blockPages
  };
  return { unitNumber: ctx.unit.number, document: doc, warnings, pages, editions };
}

async function runGenerateJob(job, ctx, before) {
  const candidate = await generateCandidate(ctx, job.id, (progress) => {
    touchJob(job, { progress });
    persistJob(job);
  });
  const { document, pages, editions, warnings } = candidate;
  const record = ctx.unit;
  const unitSummary = summarizeUnitDoc(record, document, pages.student);
  for (const [edition, rendered] of Object.entries(editions)) await checkedPdf({ ...rendered, edition });
  const saved = await store.saveDocuments([candidate], before);
  await autoLectures(job, new Map([...before, ...saved]), [record.number]);
  touchJob(job, {
    status: 'done',
    document,
    warnings,
    editions,
    pages,
    summary: unitSummary,
    progress: {
      pct: 100,
      message: record.code + '강 저장 완료 · 학생용 ' + editions.student.pageCount + '쪽'
    }
  });
  await persistJob(job);
  return unitSummary;
}

async function startVolumeJob(volumeNumber, ownerKey, options) {
  options = options || {};
  const force = !!options.force;
  const volume = curriculum.volumes.find((item) => item.volume === Number(volumeNumber));
  if (!volume) {
    const err = new Error('권을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  requireModels();
  for (const existing of jobs.values()) {
    if (existing.status === 'running' && curriculumUnit(existing.unitNumber)?.volume === volume.volume) {
      throw Object.assign(new Error('이 권의 단원을 생성 중입니다. 완료한 뒤 다시 시도하세요.'), { statusCode: 409 });
    }
    if (existing.kind === 'volume' && existing.status === 'running' && existing.volume === volume.volume) {
      if (force && !existing.force) {
        throw Object.assign(new Error('이미 일반 생성 중입니다. 완료한 뒤 강제 재생성을 실행하세요.'), { statusCode: 409 });
      }
      return { jobId: existing.id, already: true };
    }
  }
  const units = volumeUnits(volume.volume);
  const job = {
    id: crypto.randomBytes(8).toString('hex'),
    kind: 'volume',
    ownerKey: ownerKey || '',
    status: 'running',
    volume: volume.volume,
    force,
    resume: !force && !!options.resume,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    made: [],
    skipped: [],
    failed: [],
    summary: [],
    progress: {
      pct: 1,
      message: force
        ? (volume.volume + '권 전체를 기존 캐시 없이 새 1~7단계 파이프라인으로 강제 재생성합니다.')
        : (volume.volume + '권에서 없거나 구버전인 단원을 찾습니다.')
    }
  };
  jobs.set(job.id, job);
  persistJob(job);
  setImmediate(() => {
    runVolumeJob(job, units).catch((e) => {
      touchJob(job, {
        status: 'error',
        error: e.message || '권 생성에 실패했습니다.',
        progress: { pct: 100, message: e.message || '권 생성에 실패했습니다.' }
      });
    }).finally(() => persistJob(job));
  });
  return { jobId: job.id, already: false };
}

function jobInfo(job) {
  return {
    id: job.id, kind: job.kind || 'unit', volume: job.volume, status: job.status,
    unitNumber: job.unitNumber, message: job.progress?.message, failed: job.failed || []
  };
}

async function recentVolumes() {
  if (!isOpsDbEnabled()) return {};
  const { rows } = await query(
    "SELECT DISTINCT ON (result->>'volume') result FROM " + table('grammar_clinic_jobs') +
    " WHERE result->>'kind'='textbook-volume' AND updated_at > now() - interval '24 hours'" +
    " ORDER BY result->>'volume', updated_at DESC"
  );
  return Object.fromEntries(rows.map(({ result }) => [result.volume, { ...result, kind: 'volume' }]));
}

// List only lightweight metadata for the catalog; load the manuscript on demand.
async function recentCandidates(number) {
  const recent = new Map();
  for (const [n, row] of candidates) {
    if (Date.now() - row.updatedAt > JOB_TTL_MS) candidates.delete(n);
    else if (!number || n === number) recent.set(n, row);
  }
  if (!isOpsDbEnabled() || recent.has(number)) return recent;
  const fields = number ? 'result' : `jsonb_build_object('unitNumber', result->'unitNumber',
    'document', jsonb_build_object('generation_id',result->'document'->'generation_id')) AS result`;
  const { rows } = await query(
    "SELECT DISTINCT ON (result->>'unitNumber') " + fields + ' FROM ' + table('grammar_clinic_jobs') +
    " WHERE result->>'kind'='textbook-candidate' AND status='done' " +
    (number ? "AND result->>'unitNumber'=$1 " : '') +
    "AND updated_at > now() - interval '24 hours' ORDER BY result->>'unitNumber', updated_at DESC",
    number ? [String(number)] : []
  );
  for (const { result } of rows) if (!recent.has(result.unitNumber)) recent.set(result.unitNumber, result);
  return recent;
}

async function runVolumeJob(job, units) {
  const force = job.force;
  const previous = job.resume && ([...jobs.values()].reverse().find((j) =>
    j !== job && j.kind === 'volume' && j.volume === job.volume) || (await recentVolumes())[job.volume]);
  const retry = new Map((previous?.failed || []).map((f) => [f.code, f.baseGeneration]));
  const before = await store.snapshot(units.map((u) => u.number));
  const contexts = volumeContexts(units, before);
  const staged = new Map();
  const summaries = new Map();
  function stage(unit, row) {
    const document = { ...row.document, publication_id: job.id };
    staged.set(unit.number, { unitNumber: unit.number, document, pages: { ...row.pages }, warnings: row.warnings });
    summaries.set(unit.code, summarizeUnitDoc(unit, document, row.pages.student));
  }
  const result = await runVolumeSequence(units, {
    attempts: force ? 5 : 4,
    hasDocument: async (unit) => {
      if (force) return false;
      const ctx = contexts.get(unit.number);
      let row = before.get(unit.number);
      if (retry.get(unit.code) === (row.document?.generation_id || null)) return false;
      const current = publication.isCurrent(row.document, ctx);
      if (!current || job.resume) {
        const draftRow = (await recentCandidates(unit.number)).get(unit.number);
        if (draftRow?.pages && (!draftRow.forced || job.resume) &&
            (draftRow.baseGeneration === undefined ? !current : draftRow.baseGeneration === (row.document?.generation_id || null)) &&
            publication.isCurrent(draftRow.document, ctx)) row = draftRow;
      }
      if (!row?.pages || !publication.isCurrent(row.document, ctx)) return false;
      stage(unit, row);
      return true;
    },
    generate: async (unit) => {
      const cursor = job._cursor || { index: 0, total: units.length, code: unit.code };
      const candidate = await generateCandidate(contexts.get(unit.number), job.id, (progress) => {
        const span = 90 / Math.max(1, cursor.total);
        const inner = Number(progress && progress.pct) || 0;
        const pct = Math.min(99, Math.round(cursor.index * span + (inner / 100) * span));
        const detail = progress && progress.message ? progress.message : '생성 중';
        touchJob(job, {
          progress: {
            pct,
            message: cursor.code + '강 · ' + detail + ' (' + (cursor.index + 1) + '/' + cursor.total + ')'
          }
        });
        schedulePersist(job);
      });
      stage(unit, candidate);
      const { unitNumber, document, warnings, pages } = candidate;
      const partial = { unitNumber, document, warnings, pages, forced: force, updatedAt: Date.now(),
        baseGeneration: before.get(unitNumber).document?.generation_id || null };
      candidates.set(unitNumber, partial);
      await persistJob({ ...partial, id: job.id + '-' + unit.code, kind: 'candidate', status: 'done',
        ownerKey: job.ownerKey, createdAt: job.createdAt });
    },
    onProgress: (info) => {
      job._cursor = info;
      const pct = Math.max(1, Math.round((info.index / info.total) * 90));
      const again = info.attempt > 1 ? (' 다시 시도 ' + info.attempt + '/' + info.attempts) : '';
      const why = info.error ? (' · 이전 시도: ' + info.error) : '';
      const message = info.phase === 'skip'
        ? info.code + '강은 최신 파이프라인 본문이 있어 건너뜁니다. (' + (info.index + 1) + '/' + info.total + ')'
        : info.code + '강 생성 중' + again + ' (' + (info.index + 1) + '/' + info.total + ')' + why;
      touchJob(job, { progress: { pct, message } });
      schedulePersist(job);
    }
  });
  const orderedSummary = units.map((unit) => summaries.get(unit.code)).filter(Boolean);
  if (result.failed.length) {
    const detail = result.failed.map((item) => item.code).join(', ') + '강 검수 실패. ' +
      (orderedSummary.length ? '통과한 ' + orderedSummary.length + '개 단원은 작업본 또는 저장본에서 확인하세요.' : result.failed[0].error);
    touchJob(job, {
      status: 'error',
      error: detail + ' 기존 완성본은 바뀌지 않았습니다.',
      made: result.made,
      skipped: result.skipped,
      failed: result.failed.map((f) => ({
        ...f, baseGeneration: before.get(Number(f.code))?.document?.generation_id || null
      })),
      summary: orderedSummary,
      progress: {
        pct: 100,
        message: result.failed.map((item) => item.code).join(', ') + '강을 아직 만들지 못했습니다.'
      }
    });
    return;
  }
  publication.assertVolume(units, contexts, staged, force && job.id);
  const volume = curriculum.volumes.find((v) => v.volume === job.volume);
  const editions = { student: '학생용', teacher: '교사용', answer: '정답 별책' };
  for (const [index, [edition, label]] of Object.entries(editions).entries()) {
    touchJob(job, { progress: { pct: 91 + index * 3, message: label + ' 합본 PDF 검수 중…' } });
    const rendered = await bindVolume(volume, units, staged, edition, 0, 'light');
    if (edition === 'student') {
      job.summary = rendered.summary;
      logVolumeSummary(job.volume, rendered.summary);
    }
    await checkedPdf(rendered);
    for (const row of rendered.summary) {
      const entry = staged.get(Number(row.code));
      entry.pages[edition] = row.pageCount;
      if (edition === 'student') entry.pages.blocks = (await buildUnit(entry.document)).blockPages;
    }
  }
  const saved = await store.saveDocuments([...staged.values()], before);
  for (const n of staged.keys()) candidates.delete(n);
  await autoLectures(job, saved);
  touchJob(job, {
    status: 'done',
    made: result.made,
    skipped: result.skipped,
    failed: [],
    progress: {
      pct: 100,
      message: job.volume + '권 끝 · 만듦 ' + result.made.length
        + ' · 건너뜀 ' + result.skipped.length
    }
  });
}

async function upgradeVolumeOnBoot(volumeNumber) {
  if (process.env.ENABLE_TEXTBOOK_BOOT_UPGRADE !== '1' || process.env.DISABLE_TEXTBOOK_BOOT_UPGRADE === '1') return { skipped: 'disabled' };
  if (!isOpsDbEnabled() || !isClaudeConfigured() || !hasGeminiKey()) return { skipped: 'unconfigured' };
  const volume = curriculum.volumes.find((item) => item.volume === Number(volumeNumber));
  if (!volume) return { skipped: 'missing-volume' };
  const units = curriculum.units
    .filter((unit) => unit.volume === volume.volume)
    .slice()
    .sort((a, b) => a.number - b.number);
  const outdated = [];
  for (const unit of units) {
    const stored = await store.getDocument(unit.number);
    if (!stored || (Number(stored.pipeline_version) || 0) < PIPELINE_VERSION) {
      outdated.push(unit.code);
    }
  }
  if (!outdated.length) {
    console.log('[textbook] Volume ' + volume.volume + ' already at pipeline v' + PIPELINE_VERSION + ' ('
      + units.map((u) => u.code).join(',') + '); skipping boot upgrade.');
    return { skipped: 'up-to-date' };
  }
  console.log('[textbook] Volume ' + volume.volume + ' starting pipeline v' + PIPELINE_VERSION
    + ' regeneration for outdated units:', outdated.join(', '));
  return startVolumeJob(volume.volume, 'system:pipeline-v' + PIPELINE_VERSION, {
    force: false
  });
}

async function getGenerateJob(jobId, edition) {
  pruneJobs();
  const id = String(jobId || '');
  let job = jobs.get(id);
  if (!job) job = await loadJobFromDb(id);
  if (!job) return null;
  return publicJob(job, edition);
}

function pruneJobs() {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    if (now - (job.updatedAt || job.createdAt) > JOB_TTL_MS) jobs.delete(id);
  }
}

module.exports = {
  PHASES,
  PIPELINE_VERSION,
  listTextbook,
  curriculumUnit,
  lectureSource,
  renderUnit,
  renderVolume,
  renderVolumePdf,
  renderUnitPdf,
  stitchBook,
  logBookPages,
  extractSheets,
  buildUnit,
  normalizeUnit,
  bindPhrases,
  summarizeUnitDoc,
  formatVolumeSummaryTable,
  startGenerateJob,
  startVolumeJob,
  runVolumeSequence,
  upgradeVolumeOnBoot,
  getGenerateJob,
  saveCurriculum
};
