'use strict';

/**
 * Grammar textbook pipeline — Phase 1: measured A4 pagination.
 *
 * Later phases (not in this file yet):
 *   2 Claude drafts a concept unit, then repairs only flagged items
 *   3 light / heavy / cumulative-review pilots
 *   4 one monthly volume (student, teacher, answer booklet)
 *   5 the other 11 volumes
 *
 * Phase 1 takes a unit JSON document and packs it onto A4 sheets.
 * Student and teacher editions share page breaks. Block height is the
 * taller of the two editions. A bound book is cover, two blank leaves,
 * then the first chapter on page 4, so duplex keeps the cover on its
 * own sheet and every chapter opens on the left. Chapter length stays
 * even. When the larger type will not reflow cleanly, the chapter ends
 * on one blank leaf.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SALT_EMBLEM = 'data:image/png;base64,' + fs.readFileSync(
  path.join(__dirname, 'salt-emblem.png')
).toString('base64');

const curriculum = require('./curriculum.json');
const draft = require('./draft');
const store = require('./store');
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

const CURRICULUM_VERSION = 4;
const PIPELINE_VERSION = draft.PIPELINE_VERSION || 2;
const SAMPLE_UNITS = {};
const generatedUnits = new Map();
const jobs = new Map();
const buildCache = new Map();
const JOB_TTL_MS = 24 * 60 * 60 * 1000;

async function applyStoredCurriculum(record) {
  const saved = await store.getCurriculum(record.number);
  if (!saved || Number(saved.version) !== CURRICULUM_VERSION) return record;
  return Object.assign({}, record, {
    title: saved.title || record.title,
    points: saved.points || record.points,
    prerequisite: saved.prerequisite || record.prerequisite
  });
}

async function listTextbook() {
  const saved = await store.listSaved();
  return {
    phase: 2,
    phases: PHASES,
    claudeConfigured: isClaudeConfigured(),
    geminiConfigured: hasGeminiKey(),
    sampleUnits: Object.keys(SAMPLE_UNITS).map(Number),
    generatedUnits: Array.from(generatedUnits.keys()),
    savedUnits: saved.savedUnits,
    overrides: saved.overrides,
    staleUnits: saved.staleUnits || [],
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
  unit.part_title = unit.part_title || '';
  unit.title = unit.title || '';
  unit.note_example = unit.note_example || { lines: [] };
  unit.concepts = Array.isArray(unit.concepts) ? unit.concepts : [];
  unit.self_sentence_prompt = unit.self_sentence_prompt || { instruction: '', prompts: [] };
  unit.problems = unit.problems || {};
  unit.problems.concept_check = unit.problems.concept_check || [];
  unit.problems.basic = unit.problems.basic || [];
  unit.problems.advanced = unit.problems.advanced || [];
  unit.problems.reserve = unit.problems.reserve || [];
  const rawTitle = unit.note_example.title || unit.note_example.summary_title || '';
  if (!rawTitle || /인강|강의 시청|Ch\.?\s*0|노트필기|뼈대잡기/.test(rawTitle)) {
    unit.note_example.display_title = String(unit.title).split(/[—–-]/)[0].trim() || '구조화 노트';
  } else {
    unit.note_example.display_title = rawTitle;
  }
  return unit;
}

function tidySurface(text) {
  return String(text || '')
    .replace(/\b[Pp]\s*\.\s*[Pp]\s*\./g, 'p.p.')
    .replace(/\bi\b/g, 'I')
    .replace(/(^|[.!?]\s+|\n\s*)(she|he|it)\b/g, function (all, pre, word) {
      return pre + word.charAt(0).toUpperCase() + word.slice(1);
    });
}

const CHOICE_MARKS = ['①②③④⑤⑥⑦⑧⑨⑩', '❶❷❸❹❺❻❼❽❾❿', '➀➁➂➃➄➅➆➇➈➉', '⑴⑵⑶⑷⑸⑹⑺⑻⑼⑽'];

function choiceDigit(ch) {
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
  s = s.replace(/\{\{\s*target\s*[:：]\s*([\s\S]*?)\s*\}\}/g, '<u>$1</u>');
  s = s.replace(/\{\{\s*target\s*[:：]\s*([^<{}\n]{0,80})/g, '<u>$1</u>');
  s = s.replace(/\{\{\s*target\b[^}<]{0,48}/g, '');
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
  if (edition === 'teacher') return '<span class="blank-answer">' + escapeHtml(word) + '</span>';
  const wide = word.trim().length >= 6 || /\s/.test(word);
  return '<span class="blank-line' + (wide ? ' long' : '') + '"><span class="ghost">' + escapeHtml(word) + '</span></span>';
}

function inline(src, edition) {
  const text = tidySurface(scrubTarget(src));
  const re = /\{\{\s*(hl|blank|symbol)\s*[:：]\s*([\s\S]*?)\s*\}\}|<u>([\s\S]*?)<\/u>/gi;
  let out = '';
  let last = 0;
  let match;
  while ((match = re.exec(text))) {
    out += escapeHtml(text.slice(last, match.index));
    const kind = match[1] ? String(match[1]).toLowerCase() : '';
    if (match[3] != null) {
      out += '<u>' + escapeHtml(match[3]) + '</u>';
    } else if (kind === 'hl') {
      out += '<mark class="hl">' + escapeHtml(match[2]) + '</mark>';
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
  return String(question || '').replace(/(^|\n)\s*(?:\(([1-9]|10)\)|([1-9]|10)[.)])\s+/g, (all, lead, a, b) => {
    const n = Number(a || b);
    const mark = '①②③④⑤⑥⑦⑧⑨⑩'[n - 1];
    return mark ? ((lead || '') + mark + ' ') : all;
  });
}

function parseQuestion(question) {
  const raw = normalizeChoiceMarks(String(question || '').replace(/\r\n/g, '\n')).trim();
  if (!/[①②③④⑤]/.test(raw)) return { instruction: '', prompt: raw, options: [] };
  const parts = raw.split(/(?=[①②③④⑤])/);
  const head = parts[0].trim();
  const options = parts.slice(1).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const inst = [];
  const prompt = [];
  head.split('\n').map((s) => s.trim()).filter(Boolean).forEach((line) => {
    if (/^[A-Z“"‘']/.test(line) || /^["“]/.test(line)) {
      prompt.push(line.replace(/^["“]|["”]$/g, ''));
    } else {
      inst.push(line.replace(/:\s*$/, ''));
    }
  });
  return { instruction: inst.join('\n'), prompt: prompt.join('\n'), options };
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

function spanFor(q) {
  const raw = tidyWritingQuestion(q.question);
  if (/<보기>/.test(raw) || raw.length > 520) return 'full';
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

function insideToken(str, offset) {
  const before = String(str || '').slice(0, offset);
  return before.lastIndexOf('{{') > before.lastIndexOf('}}');
}

function blankCount(text) {
  return (String(text || '').match(/\{\{\s*blank\s*:/g) || []).length;
}

const GLUE_WORD = /^(이다|한다|있다|없다|그리고|그러나|또한|또는|경우|이것|그것|문장|학생|다음|이번|위해|통해|따라|대한|있는|없는|같은|다른|이런|그런|하며|이면|이며|이고|에서|으로|부터|까지|때문|하지|하는|되는)$/;

// Student notes and concept explanations are a lecture handout. Each
// paragraph keeps three to five terms for the student to copy. The teacher
// page keeps the highlights and the filled words.
function studyBlanks(text) {
  const src = String(text || '').replace(/\{\{\s*hl\s*[:：]\s*([\s\S]*?)\s*\}\}/g, '{{blank:$1}}');
  if (blankCount(src) >= 3) return src;
  return punchUntil(punchBareLine(src), 3, 5);
}

function punchBareLine(text) {
  let out = text;
  const paren = out.match(/[（(]([^)）]{2,40})[)）]/);
  if (paren && !/\{\{/.test(paren[1])) {
    out = out.replace(paren[0], '({{blank:' + paren[1].trim() + '}})');
  }
  out = out.replace(/([가-힣A-Za-z]{2,16})\s*\(\{\{blank:/, '{{blank:$1}} ({{blank:');
  if (/\{\{\s*blank\s*:/.test(out)) return out;
  const en = out.match(/[A-Za-z][A-Za-z0-9'’./+\-]{2,}/);
  if (en) return out.replace(en[0], '{{blank:' + en[0] + '}}');
  const ko = out.match(/[가-힣]{2,12}/);
  if (ko) return out.replace(ko[0], '{{blank:' + ko[0] + '}}');
  return out;
}

function punchUntil(text, min, max) {
  let out = String(text || '');
  let n = blankCount(out);
  const cap = Math.min(max, 4);
  if (n >= min) return out;
  out = out.replace(/[（(]([^)）]{2,30})[)）]/g, (all, inner) => {
    if (n >= cap || /\{\{/.test(inner)) return all;
    n += 1;
    return '({{blank:' + inner.trim() + '}})';
  });
  if (n >= min) return out;
  out = out.replace(/[가-힣]{2,8}/g, (word, offset, str) => {
    if (n >= cap || GLUE_WORD.test(word) || insideToken(str, offset)) return word;
    n += 1;
    return '{{blank:' + word + '}}';
  });
  if (n >= min) return out;
  out = out.replace(/[A-Za-z][A-Za-z'’/\-]{2,}/g, (word, offset, str) => {
    if (n >= cap || insideToken(str, offset)) return word;
    if (/^(the|and|for|with|that|this|from|are|was|were)$/i.test(word)) return word;
    n += 1;
    return '{{blank:' + word + '}}';
  });
  return out;
}

function punchCellTerms(text) {
  const src = String(text || '');
  if (!src.trim() || /\{\{\s*blank\s*:/.test(src)) return src;
  if (src.length > 56 && /[.!?]/.test(src)) return src;
  let n = 0;
  const max = 2;
  let out = src.replace(/[（(]([^)）]{1,24})[)）]/g, (all, inner) => {
    if (n >= max || /\{\{/.test(inner)) return all;
    n += 1;
    return '({{blank:' + inner.trim() + '}})';
  });
  out = out.replace(/[가-힣]{2,10}/g, (word, offset, str) => {
    if (n >= max || insideToken(str, offset)) return word;
    n += 1;
    return '{{blank:' + word + '}}';
  });
  out = out.replace(/[A-Za-z][A-Za-z'’+\-]{1,18}/g, (word, offset, str) => {
    if (n >= max || insideToken(str, offset)) return word;
    if (/^(a|an|the|of|to|and|or|vs|be)$/i.test(word)) return word;
    n += 1;
    return '{{blank:' + word + '}}';
  });
  return out;
}

function isExampleHeader(header) {
  return /예문|example|sentence/i.test(String(header || ''));
}

function cueHtml(cue, edition) {
  if (edition !== 'teacher') return '';
  return '<p class="teacher-cue">' + escapeHtml(cue) + '</p>';
}

function exampleHtml(ex, edition) {
  const ko = '<p class="ex-ko">' + escapeHtml(ex.ko || '') + '</p>';
  const en = ex.type === 'lecture_only' && edition === 'student'
    ? '<p class="ex-en"><span class="gap wide"></span></p>'
    : '<p class="ex-en">' + inline(ex.en || '', edition) + '</p>';
  return '<div class="ex">' + en + ko + '</div>';
}

function wantsWriteLine(q) {
  const raw = tidyWritingQuestion(q.question);
  if (parseQuestion(raw).options.length) return false;
  const blob = raw + '\n' + String(q.type || '');
  return /영작|고치|고쳐|배열|전환|바꾸어|바꿔|설명하시오|이유를|다시\s*쓰|문장으로\s*쓰/.test(blob);
}

function responseLines(q, edition) {
  if (edition === 'teacher') return keyHtml(q.answer, edition);
  if (!wantsWriteLine(q)) return keyHtml(q.answer, edition);
  return '<div class="write-slot"><div class="write-line"></div></div>';
}

function keyHtml(answer, edition) {
  const text = stampChoiceNums(escapeHtml(answer || ''));
  if (edition === 'teacher') return '<div class="q-key">' + text + '</div>';
  return '<div class="q-key q-key-blank"><span class="ghost">' + text + '</span></div>';
}

function scriptOf(text) {
  const hangul = (String(text || '').match(/[가-힣]/g) || []).length;
  const latin = (String(text || '').match(/[A-Za-z]/g) || []).length;
  return latin > hangul ? 'en' : 'ko';
}

function decorateBlanks(html) {
  return String(html || '')
    .replace(/_{2,}/g, '<span class="gap"></span>')
    .replace(/\(\s*\)/g, '<span class="gap"></span>');
}

function lineBlocks(text, edition) {
  return String(text || '').split('\n').filter((line) => line.trim()).map((line) => {
    const cls = scriptOf(line) === 'en' ? 'q-en' : 'q-ko';
    return '<div class="' + cls + '">' + decorateBlanks(inline(line, edition)) + '</div>';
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
  return '<div class="' + cls + '">' + options.map((o) => {
    const picked = edition === 'teacher' && answer && o.indexOf(String(answer).trim()) === 0;
    const face = scriptOf(o) === 'ko' ? ' q-ko' : '';
    return '<div class="mc-opt' + face + (picked ? ' mc-key' : '') + '">' + choiceBody(o, edition) + '</div>';
  }).join('') + '</div>';
}

function questionHtml(q, edition, hideInstruction) {
  const question = tidyWritingQuestion(q.question);
  const parsed = parseQuestion(question);
  let body;
  const wide = spanFor(q) === 'full';
  if (parsed.options.length) {
    body = (!hideInstruction && parsed.instruction ? '<div class="q-inst">' + inline(parsed.instruction, edition) + '</div>' : '')
      + (parsed.prompt ? lineBlocks(parsed.prompt, edition) : '')
      + optionsHtml(parsed.options, q.answer, edition, wide);
  } else {
    let rest = question.split('\n');
    if (hideInstruction) {
      const key = groupKey(q);
      rest = rest.map((line, index) => {
        if (index) return line;
        return line.replace(key, '').replace(/^[\s:：→.\-]+/, '');
      }).filter((line) => line.trim());
      if (!rest.length) rest = question.split('\n').slice(1);
    }
    body = '<div class="q-raw">' + lineBlocks(rest.join('\n'), edition) + '</div>';
  }
  const key = parsed.options.length ? '' : responseLines(q, edition);
  return '<article class="q-item' + (wide ? ' q-wide' : '') + '" data-qid="' + escapeHtml(q.id || '')
    + '"><div class="q-meta"><span class="q-num">{{QNUM}}</span></div><div class="q-body">'
    + body + key + '</div></article>';
}

function beFormulaUnit(unit) {
  const title = String(unit.title || '');
  return /be\s*동사|be동사/.test(title) && /긍정|부정|의문/.test(title);
}

function beVerbTables() {
  return [
    {
      table_title: '주어별 be동사 짝 & 줄임형',
      headers: ['구분', 'I', '3인칭 단수', '복수'],
      rows: [
        ['be동사', 'am', 'is', 'are'],
        ['줄임', "I'm", "he's / she's", "we're / they're"],
        ['부정 줄임', "I'm not", "isn't", "aren't"]
      ]
    },
    {
      table_title: '문장 구조 공식',
      headers: ['긍정문', '부정문', '의문문', '대답'],
      rows: [[
        '주어 + be + 보어',
        '주어 + be + not + 보어',
        'Be + 주어 + 보어?',
        'Yes, 주어 + be. / No, 주어 + be + not.'
      ]]
    }
  ];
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
    const cut = head.search(/[:：]/);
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
  const raw = (unit && unit.step1_tables) || (unit && unit.note_example && unit.note_example.step1_tables);
  const given = draft.sanitizeStepTables(raw);
  if (given.length) return given;
  if (beFormulaUnit(unit)) return beVerbTables();
  const title = unit && unit.note_example && unit.note_example.display_title;
  return linesToTables(unit && unit.note_example && unit.note_example.lines, title);
}

function stepCell(text, edition, punch) {
  const src = punch ? punchCellTerms(text) : text;
  const body = inline(src, edition);
  const latin = (String(src || '').match(/[A-Za-z]/g) || []).length;
  const hangul = (String(src || '').match(/[가-힣]/g) || []).length;
  return latin > hangul ? '<span class="step-en">' + body + '</span>' : body;
}

function stepTablesHtml(tables, edition) {
  return tables.map((table) => {
    const title = table.table_title
      ? '<p class="table-kicker">' + escapeHtml(table.table_title) + '</p>'
      : '';
    const head = '<thead><tr>' + table.headers.map((cell) => '<th>' + stepCell(cell, edition) + '</th>').join('') + '</tr></thead>';
    const body = '<tbody>' + table.rows.map((row) => (
      '<tr>' + table.headers.map((header, index) => {
        const tag = index === 0 ? 'th' : 'td';
        const punch = edition === 'student' && index > 0 && !isExampleHeader(header);
        return '<' + tag + '>' + stepCell(row[index] || '', edition, punch) + '</' + tag + '>';
      }).join('') + '</tr>'
    )).join('') + '</tbody>';
    return title + '<table class="step-table">' + head + body + '</table>';
  }).join('');
}

function groupKey(q) {
  const text = tidyWritingQuestion(q.question);
  const parsed = parseQuestion(text);
  let inst = String(parsed.instruction || '').trim();
  if (!inst) inst = String(text.split('\n').find((line) => /[가-힣]/.test(line)) || '').trim();
  inst = inst.replace(/\s+/g, ' ');
  const cut = inst.search(/[:：]|→/);
  if (cut > 8) inst = inst.slice(0, cut).trim();
  return inst;
}

function clustersOf(items) {
  const out = [];
  items.forEach((q) => {
    const key = groupKey(q);
    const last = out[out.length - 1];
    if (last && key && last.key === key) last.items.push(q);
    else out.push({ key: key, items: [q] });
  });
  return out;
}

function pushQuestionGroup(specs, group) {
  const clusters = clustersOf(group.items || []);
  let upcoming = 0;
  clusters.forEach((cluster, index) => {
    const shared = cluster.items.length >= 2 && cluster.key;
    if (shared) {
      const count = cluster.items.length;
      specs.push({
        id: 'lead-' + group.key + '-' + index,
        span: 'full',
        role: 'head',
        step: group.stepId,
        html: function () {
          return '<div class="q-lead"><span class="q-range">{{LEAD:' + count + '}}</span><span>'
            + escapeHtml(cluster.key) + '</span></div>';
        }
      });
    }
    cluster.items.forEach((q) => {
      const hide = shared;
      specs.push({
        id: q.id || (group.key + '-' + upcoming),
        span: spanFor(q),
        role: 'q',
        step: group.stepId,
        html: function (edition) { return questionHtml(q, edition, hide); }
      });
      upcoming += 1;
    });
  });
}

function practiceSet(unit) {
  const gate1 = [].concat(unit.problems.concept_check || []).concat(unit.problems.basic || []);
  const advanced = [].concat(unit.problems.advanced || []);
  const have = gate1.length + advanced.length;
  const extra = have >= 26 ? [] : (unit.problems.reserve || []).slice(0, 26 - have);
  return { gate1: gate1, gate2: advanced.concat(extra) };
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
  const sentences = flat.split(/(?<=[.?!])\s+(?=[A-Z“"'])/);
  if (sentences.length > 8) return sentences.slice(0, 8).join(' ');
  return flat;
}

function stripPassageFromQuestion(passage, question) {
  const p = collapseSpace(passage);
  const q = String(question || '');
  if (p.length < 40) return q;
  const head = p.slice(0, 42);
  const flat = collapseSpace(q);
  const at = flat.toLowerCase().indexOf(head.toLowerCase());
  if (at < 0) return q;
  let start = 0;
  let seen = 0;
  let prevSpace = false;
  while (start < q.length && seen < at) {
    const space = /\s/.test(q[start]);
    if (space) {
      if (!prevSpace && seen) seen += 1;
      prevSpace = true;
    } else {
      seen += 1;
      prevSpace = false;
    }
    start += 1;
  }
  let end = start;
  let taken = 0;
  prevSpace = false;
  while (end < q.length && taken < p.length) {
    const space = /\s/.test(q[end]);
    if (space) {
      if (!prevSpace && taken) taken += 1;
      prevSpace = true;
    } else {
      taken += 1;
      prevSpace = false;
    }
    end += 1;
  }
  return (q.slice(0, start) + '\n' + q.slice(end)).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function dropExtraEnglish(question) {
  return String(question || '').split('\n').filter((line) => {
    const t = line.trim();
    if (!t) return false;
    if (/^[①②③④⑤❶❷❸❹❺]/.test(t) || /^\(?[1-5][.)]\s/.test(t)) return true;
    const en = (t.match(/[A-Za-z]/g) || []).length;
    const ko = (t.match(/[가-힣]/g) || []).length;
    return !(en > 55 && ko < 8);
  }).join('\n').trim();
}

function normalizeCsat(csat) {
  const passage = onePassage(csat && csat.passage);
  let question = stripPassageFromQuestion(passage, csat && csat.question);
  if (passage) question = dropExtraEnglish(question);
  return {
    id: csat && csat.id,
    source_note: (csat && csat.source_note) || '',
    passage: passage,
    question: question,
    answer: (csat && csat.answer) || ''
  };
}

function csatHtml(csat, edition) {
  const box = normalizeCsat(csat || {});
  const parsed = parseQuestion(box.question || '');
  const options = parsed.options.slice(0, 5);
  const mc = options.length > 0;
  const prompt = box.passage ? dropExtraEnglish(parsed.prompt || '') : (parsed.prompt || '');
  let ask = '';
  if (mc) {
    ask = (parsed.instruction ? '<p class="csat-ask">' + inline(parsed.instruction, edition) + '</p>' : '')
      + (prompt ? lineBlocks(prompt, edition) : '')
      + optionsHtml(options, box.answer, edition, true);
  } else if (box.question) {
    ask = '<div class="csat-ask">' + inline(box.question, edition) + '</div>';
  }
  const key = edition === 'teacher'
    ? '<div class="q-key">' + stampChoiceNums(escapeHtml(box.answer || '')) + '</div>'
    : (mc ? '' : '<div class="write-slot"><div class="write-line"></div></div>');
  const passage = box.passage
    ? '<div class="csat-passage">' + inline(box.passage, edition) + '</div>'
    : '';
  return '<article class="csat" data-qid="' + escapeHtml(box.id || 'csat_1')
    + '"><div class="csat-top"><span class="csat-label">수능 유형 맛보기 {{QNUM}}</span><span class="csat-source">'
    + escapeHtml(box.source_note || '') + '</span></div>'
    + passage + ask + key + '</article>';
}

function bookSpecs(unit) {
  const specs = [];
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
  specs.push({
    id: 'note',
    span: 'full',
    role: 'body',
    step: 's1',
    html: function (edition) {
      const review = unit.unit_kind === 'review';
      const notes = stepTablesHtml(resolveStepTables(unit), edition);
      return '<div class="sec-head"><span class="step-tag">STEP 1</span><h2>'
        + (review ? '이달의 핵심 정리' : '한눈에 보는 구조화 노트') + '</h2></div>'
        + '<section class="note-block note-plain">' + notes + '</section>';
    }
  });
  specs.push({
    id: 'step2',
    span: 'full',
    role: 'head',
    step: 's2',
    html: function () {
      const title = unit.unit_kind === 'review' ? '이번 달 단원 정리' : '핵심 개념 &amp; 대표 예문';
      return '<div class="sec-head"><span class="step-tag">STEP 2</span><h2>' + title + '</h2></div>';
    }
  });
  unit.concepts.forEach((concept, index) => {
    specs.push({
      id: 'concept-' + index,
      span: 'full',
      role: 'body',
      step: 's2',
      html: function (edition) {
        const sentences = groupParagraphs(concept.explanation).map((s) => {
          const body = edition === 'student' ? studyBlanks(s) : s;
          return '<p class="concept-sentence">' + inline(body, edition) + '</p>';
        }).join('');
        const examples = (concept.examples || []).map((ex) => exampleHtml(ex, edition)).join('');
        const no = String(index + 1).padStart(2, '0');
        const title = String(concept.subtitle || '').replace(/^\s*\d+\s*[.)]\s*/, '');
        return '<article class="concept"><h3 class="concept-heading"><span class="concept-no">' + no
          + '</span>' + stampChoiceNums(escapeHtml(title)) + '</h3>'
          + '<div class="concept-desc">' + sentences + '</div>'
          + (concept.teacher_cue ? cueHtml(concept.teacher_cue, edition) : '')
          + examples + '</article>';
      }
    });
  });
  specs.push({
    id: 'writing',
    span: 'full',
    role: 'body',
    step: 's2',
    html: function (edition) {
      const box = unit.self_sentence_prompt || {};
      const prompts = (box.prompts || []).map((p) =>
        '<div class="write-prompt"><div>' + inline(p, edition) + '</div><div class="write-line"></div></div>'
      ).join('');
      const criteria = box.grading_criteria && edition === 'teacher'
        ? '<p class="criteria"><strong>채점</strong> ' + escapeHtml(box.grading_criteria) + '</p>'
        : '';
      const review = unit.unit_kind === 'review';
      return '<div class="sec-head"><span class="step-tag write-mark">'
        + (review ? 'FIX' : 'WRITE') + '</span><h2 class="write-title">'
        + (review ? '틀린 문장 다시 쓰기' : '나만의 예문 만들기') + '</h2>'
        + '<span class="write-check">선생님 확인</span></div>'
        + '<section class="write-block"><p class="self-inst">' + inline(box.instruction || '', edition) + '</p>'
        + prompts + criteria + '</section>';
    }
  });

  const review = unit.unit_kind === 'review';
  const practice = practiceSet(unit);
  const gate1 = practice.gate1;
  const gate2 = practice.gate2;
  const csat = unit.problems.csat_preview;
  const groups = [
    {
      key: 'gate1',
      step: 'STEP 3',
      stepId: 's3',
      title: review ? '이번 달 확인' : '1차 관문: 기초 & 유형 훈련',
      items: gate1
    },
    {
      key: 'gate2',
      step: 'STEP 4',
      stepId: 's4',
      title: review ? '혼합 실전' : '2차 관문: 서술형 & 수능 맛보기',
      items: gate2
    }
  ];
  groups.forEach((group) => {
    if (!group.items.length) return;
    specs.push({
      id: 'head-' + group.key,
      span: 'full',
      role: 'break',
      step: group.stepId,
      html: function () {
        const badge = String(group.step).replace(/STEP\s+(\d)/, function (_, n) { return 'STEP 0' + n; });
        return '<div class="sec-head gate-head"><span class="step-badge">' + badge
          + '</span><h2>' + escapeHtml(group.title) + '</h2></div>';
      }
    });
    pushQuestionGroup(specs, group);
  });
  if (csat && (csat.question || csat.passage)) {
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
  return specs;
}

function answerRow(q) {
  return '<article class="ans-row" data-qid="' + escapeHtml(q.id || '') + '"><div class="ans-badge">{{QNUM}}</div><div><div class="ans-key">정답 '
    + stampChoiceNums(escapeHtml(q.answer || '')) + '</div><div class="ans-exp">' + escapeHtml(q.explanation || '') + '</div>'
    + (q.wrong_note_guide ? '<div class="wrong-note">' + escapeHtml(q.wrong_note_guide) + '</div>' : '')
    + '</div></article>';
}

function answerSpecs(unit) {
  const specs = [];
  const code = String(unit.unit_number).padStart(3, '0');
  specs.push({
    id: 'ans-hero',
    span: 'full',
    role: 'hero',
    step: 'a',
    html: function () {
      return heroHtml('UNIT', code, '정답 및 해설', unit.title);
    }
  });
  specs.push({
    id: 'ans-head-all',
    span: 'full',
    role: 'head',
    step: 'a',
    html: function () {
      return '<div class="sec-head"><span class="step-tag">KEY</span><h2>정답 및 해설</h2></div>';
    }
  });
  const practice = practiceSet(unit);
  practice.gate1.concat(practice.gate2).forEach((q, index) => {
      specs.push({
        id: 'ans-' + (q.id || index),
        span: 'full',
        role: 'q',
        step: 'a',
        html: function () { return answerRow(q); }
      });
    });
  if (unit.problems.csat_preview) {
    const csat = unit.problems.csat_preview;
    specs.push({
      id: 'ans-csat',
      span: 'full',
      role: 'body',
      step: 'a',
      html: function () { return answerRow(csat); }
    });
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
    --font-ko:"Noto Sans KR", sans-serif;
    --font-en:"IBM Plex Sans", "Noto Sans", sans-serif;
    --question-gap:28px; --writing-line-gap:26px; --section-gap:8px;
    --font-label:Montserrat, "Noto Sans KR", sans-serif;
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
  .table-kicker { margin: 2px 0 4px; font-family: var(--font-ko); font-weight: 700; font-size: 10pt; letter-spacing: -0.02em; color: #1B365D; }
  .step-table { width: 100%; border-collapse: collapse; margin: 0 0 8px; font-size: 10pt; letter-spacing: -0.02em; }
  .step-table th, .step-table td { border: 1px solid #E2E8F0; padding: 5px 6px; vertical-align: top; line-height: 1.65; }
  .step-table thead th { background: #1B365D; color: #fff; font-weight: 700; text-align: left; }
  .step-table tbody th { background: #E2E8F0; color: #1B365D; font-weight: 700; text-align: left; width: 16%; }
  .step-en { font-family: var(--font-en); letter-spacing: 0; }
  mark.hl { background: none; color: inherit; font-weight: 700; box-shadow: inset 0 -2px 0 var(--gold); }
  .blank-line { display: inline-block; border-bottom: 1.5px solid #1B365D; min-width: 75px; margin: 0 2px; line-height: 1; vertical-align: baseline; }
  .blank-line.long { min-width: 110px; }
  .note-line .blank-line, .concept-sentence .blank-line, .step-table .blank-line, table.rule .blank-line { min-width: 75px; }
  .note-line .blank-line.long, .concept-sentence .blank-line.long, .step-table .blank-line.long, table.rule .blank-line.long { min-width: 110px; }
  .blank-answer { border-bottom: 1px solid var(--teacher); color: var(--teacher); font-weight: 700; }
  .target { font-weight: 700; color: var(--navy); }
  .sym { font-size: 9pt; }
  .sym-star { color: var(--gold); }
  .sym-trap { color: var(--teacher); }
  .sym-hold, .ghost, .cue-quiet { visibility: hidden; }
  .concept { margin: 0 0 18px; padding-bottom: 6px; border-bottom: 1px solid var(--line); break-inside: avoid; }
  .concept-heading { display: flex; align-items: baseline; gap: 8px; margin: 0 0 6px; padding-bottom: 3px; border-bottom: 1.5px solid var(--navy); font-family: var(--font-ko); font-size: 11pt; font-weight: 700; color: var(--navy); letter-spacing: -0.03em; }
  .concept-no { font-family: var(--font-label); font-weight: 700; color: #D97706; letter-spacing: 0; }
  .concept-sentence { margin: 0; font-size: 10.5pt; line-height: 1.65; }
  .concept-sentence + .concept-sentence { margin-top: 3px; }
  .teacher-cue { margin: 4px 0 0; font-size: 8.5pt; line-height: 1.45; color: var(--teacher); }
  .ex { margin-top: 6px; break-inside: avoid; }
  .ex-en { margin: 0; font-family: var(--font-en); font-size: 11pt; font-weight: 400; letter-spacing: 0; line-height: 1.65; color: var(--ink); }
  .ex-ko { margin: 1px 0 0; font-family: var(--font-ko); font-size: 8.5pt; line-height: 1.45; letter-spacing: -0.02em; color: var(--muted); }
  .ex + .ex { margin-top: 5px; }
  .dictation, .gap.wide { border-bottom: 1px dotted #CBD5E1; }
  .write-block { margin-top: 4px; break-inside: avoid; }
  .write-check { margin-left: auto; font-family: var(--font-ko); font-size: 8pt; color: var(--muted); letter-spacing: -0.02em; }
  .self-inst { margin: 0 0 6px; font-size: 10.5pt; line-height: 1.65; }
  .write-prompt { margin-top: 8px; font-size: 10.5pt; line-height: 1.65; }
  .write-slot { margin-top: var(--writing-line-gap, 26px); }
  .write-prompt .write-line, .write-slot .write-line { margin-top: var(--writing-line-gap, 26px); }
  .write-line { height: 0; border: 0; border-bottom: 1px solid #64748B; }
  .write-line + .write-line { display: none; }
  .criteria { margin: 6px 0 0; font-size: 8.5pt; color: var(--muted); }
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
  .gap { display: inline-block; min-width: 75px; border-bottom: 1.5px solid #1B365D; height: 0.9em; vertical-align: baseline; }
  .gap.wide { display: block; width: 100%; height: 0; margin-top: var(--writing-line-gap, 26px); border-bottom: 1px solid #64748B; }
  .q-key { margin-top: 2px; font-size: 8.5pt; line-height: 1.4; color: var(--teacher); font-weight: 700; }
  .q-key-blank { border-bottom: 1px solid #E2E8F0; color: transparent; min-height: 14px; }
  .csat { margin: 0; padding-top: 10px; break-inside: avoid; page-break-inside: avoid; }
  .csat-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; }
  .csat-label { display: inline-block; background: #1B365D; color: #fff; font-family: var(--font-label); font-size: 8pt; font-weight: 700; letter-spacing: 0.04em; padding: 3px 8px; }
  .csat-source { font-size: 8pt; color: var(--muted); font-family: var(--font-ko); letter-spacing: -0.02em; }
  .csat-passage { margin: 0 0 6px; padding: 8px 10px; background: #F8FAFC; border-top: 1px solid #94A3B8; border-bottom: 1px solid #94A3B8; }
  .csat-ask { margin: 8px 0 2px; font-size: 11pt; line-height: 1.65; font-weight: 700; }
  .csat .mc-stack { margin-top: 6px; gap: 5px; }
  .csat .mc-opt { display: grid; grid-template-columns: 18px minmax(0, 1fr); column-gap: 4px; align-items: start; }
  .csat .choice-num { margin-right: 0; margin-top: 4px; }
  .ans-row { display: grid; grid-template-columns: 28px 1fr; gap: 6px; padding: 3px 0; border-bottom: 1px solid var(--line); break-inside: avoid; }
  .ans-badge { font-family: var(--font-label); font-weight: 700; color: var(--navy); }
  .ans-key { font-weight: 700; font-size: 9.5pt; }
  .ans-exp, .wrong-note { font-size: 8.5pt; color: var(--muted); line-height: 1.45; }
  .wrong-note { color: var(--teacher); }
  .toc-row { display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; border-bottom: 1px solid var(--line); font-size: 9.5pt; }
  .toc-missing { margin-top: 8px; color: var(--teacher); font-size: 9pt; font-weight: 700; }
  .clinic-sheet .sheet-body { min-height: 0; }
  .clinic-top { display: flex; justify-content: space-between; align-items: flex-end; gap: 10px; margin: 0 0 8px; }
  .clinic-top .sec-head { margin: 0; flex: 0 0 auto; }
  .clinic-checks { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px 12px; font-size: 8pt; font-weight: 700; color: var(--navy); letter-spacing: -0.03em; }
  .clinic-box { display: inline-block; width: 11px; height: 11px; border: 1.25px solid #1B365D; margin-right: 4px; vertical-align: -1px; }
  .clinic-sign { display: inline-block; width: 68px; border-bottom: 1px solid #1B365D; height: 0.9em; vertical-align: -2px; }
  .clinic-table { width: 100%; border-collapse: collapse; table-layout: fixed; border-top: 1.5px solid #1B365D; empty-cells: show; }
  .clinic-table th, .clinic-table td { border-bottom: 1px solid #94A3B8; }
  .clinic-table th:not(:last-child), .clinic-table td:not(:last-child) { border-right: 1px solid #CBD5E1; }
  .clinic-table th { height: 28px; padding: 0 6px; font-size: 8pt; font-weight: 700; color: #1B365D; background: #F8FAFC; text-align: left; letter-spacing: -0.03em; }
  .clinic-table td { height: 46px; padding: 0 6px; }
  .clinic-table th.clinic-num, .clinic-table td.clinic-num { width: 11%; text-align: center; }
  .clinic-table th:nth-child(2), .clinic-table td:nth-child(2) { width: 52%; }
  .clinic-table th:nth-child(3), .clinic-table td:nth-child(3) { width: 37%; }
  .clinic-table tr.zebra td { background: #F8FAFC; }
  .clinic-en { font-family: var(--font-en); font-weight: 600; letter-spacing: 0; margin-left: 3px; }
  .review-unit { margin: 0 0 12px; font-size: 10.5pt; font-weight: 700; color: #1B365D; }
  .review-check { margin: 0 0 18px; padding: 12px 14px; list-style: none; background: #F8FAFC; border: 1px solid var(--line); border-radius: 6px; }
  .review-check li { margin: 0 0 8px; font-size: 10.5pt; line-height: 1.65; }
  .review-check li:last-child { margin-bottom: 0; }
  .review-check i { display: inline-block; width: 11px; height: 11px; margin-right: 6px; border: 1.2px solid #1B365D; vertical-align: -1px; }
  .review-table { width: 100%; border-collapse: collapse; table-layout: fixed; border-top: 1.5px solid #1B365D; empty-cells: show; }
  .review-table th, .review-table td { border-bottom: 1px solid #CBD5E1; }
  .review-table th:not(:last-child), .review-table td:not(:last-child) { border-right: 1px solid #CBD5E1; }
  .review-table th { height: 28px; padding: 0 6px; font-size: 8pt; font-weight: 700; color: #1B365D; background: #F8FAFC; text-align: left; }
  .review-table td { height: 44px; padding: 0 6px; }
  .review-table .review-num { width: 18%; text-align: center; }
  .review-table tr.zebra td { background: #F8FAFC; }
  .review-sign { margin: 24px 0 0; padding-top: 12px; border-top: 1px solid var(--line); font-size: 10.5pt; }
  .review-sign i { display: inline-block; width: 46mm; border-bottom: 1px solid #64748B; }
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
  .cover-name { min-width: 0; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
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

const CLINIC_ROWS = 13;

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
    rows.push('<tr' + zebra + '><td class="clinic-num"></td><td></td><td></td></tr>');
  }
  return '<div class="clinic-top"><div class="sec-head"><span class="step-tag">NOTE</span><h2>' + title
    + '</h2></div><div class="clinic-checks"><span><i class="clinic-box"></i>1차 오답 완료</span>'
    + '<span><i class="clinic-box"></i>2차 재확인</span><span>선생님 확인: <i class="clinic-sign"></i></span></div></div>'
    + '<table class="clinic-table"><thead><tr><th class="clinic-num">문항 번호</th>'
    + '<th>바른 문장 <span class="clinic-en">(Correct Sentence)</span></th>'
    + '<th>문법 규칙 및 오답 이유</th></tr></thead><tbody>' + rows.join('') + '</tbody></table>';
}

function clinicSheet(unit, edition, page, total) {
  const code = String(unit.unit_number).padStart(3, '0');
  return '<section class="a4-sheet clinic-sheet" style="--clinic-rows:' + CLINIC_ROWS + '">'
    + clinicRunning(edition, 'UNIT ' + code)
    + '<div class="sheet-body">' + clinicBody('') + '</div>'
    + chromeFooter(unit, page, total) + '</section>';
}

function reviewSheet(unit, edition, page, total) {
  const code = String(unit.unit_number).padStart(3, '0');
  const rows = [];
  for (let row = 1; row <= 10; row++) {
    rows.push('<tr' + (row % 2 === 0 ? ' class="zebra"' : '') + '><td class="review-num"></td><td></td><td></td></tr>');
  }
  const checks = [
    '이번 단원의 핵심 형태를 보고 규칙을 말할 수 있다.',
    '대표 예문을 보고 왜 그 형태인지 설명할 수 있다.',
    '틀린 문항의 이유를 한 줄로 적을 수 있다.'
  ].map((line) => '<li><i></i>' + line + '</li>').join('');
  return '<section class="a4-sheet review-sheet">' + chromeHeader(unit, edition)
    + '<div class="sheet-body"><div class="sec-head"><span class="step-tag">REVIEW</span><h2>UNIT REVIEW &amp; 미니 오답 정리</h2></div>'
    + '<p class="review-unit">UNIT ' + code + ' · ' + stampChoiceNums(escapeHtml(unit.title)) + '</p>'
    + '<ul class="review-check">' + checks + '</ul>'
    + '<table class="review-table"><thead><tr><th class="review-num">문항 번호</th><th>바른 문장</th><th>틀린 이유</th></tr></thead><tbody>'
    + rows.join('') + '</tbody></table>'
    + '<p class="review-sign">선생님 확인: <i></i></p></div>'
    + chromeFooter(unit, page, total) + '</section>';
}

function sheetHtml(unit, edition, rows, page, total) {
  if (rows.length === 1 && rows[0].role === 'clinic') return clinicSheet(unit, edition, page, total);
  if (rows.length === 1 && rows[0].role === 'review') return reviewSheet(unit, edition, page, total);
  if (rows.length === 1 && rows[0].role === 'pad') return blankLeaf(page, total);
  const anchor = rows.some((row) => row.role === 'anchor');
  const pad = rows.reduce((max, row) => Math.max(max, row.qPad || 0), 0);
  const gap = rows.reduce((max, row) => Math.max(max, row.qGap || 28), 28);
  const flow = rows.reduce((max, row) => Math.max(max, row.flowGap || 8), 8);
  const lead = rows.reduce((max, row) => Math.max(max, row.leadGap || 22), 22);
  const inner = rows.map((row) => {
    const html = row.blocks.map((b) => b.html).join('');
    if (row.blocks.length === 2 || row.singleHalf) return '<div class="q-row">' + html + '</div>';
    const lead = row.blocks.some((block) => String(block.html || '').indexOf('q-lead') >= 0);
    const cls = (row.role === 'anchor' ? 'flow-row anchor' : 'flow-row') + (lead ? ' flow-lead' : '');
    return '<div class="' + cls + '">' + html + '</div>';
  }).join('');
  const write = rows.reduce((max, row) => Math.max(max, row.writeGap || 26), 26);
  const vars = [
    '--q-gap:' + gap + 'px',
    '--question-gap:' + gap + 'px',
    '--flow-gap:' + flow + 'px',
    '--section-gap:' + flow + 'px',
    '--lead-gap:' + lead + 'px',
    '--writing-line-gap:' + write + 'px'
  ];
  if (pad) vars.push('--q-pad:' + pad + 'px');
  const style = vars.length ? ' style="' + vars.join(';') + '"' : '';
  const zoom = rows.squeeze && rows.squeeze < 0.995 ? ' style="zoom:' + rows.squeeze + '"' : '';
  const opener = rows.some((row) => row.role === 'hero');
  return '<section class="a4-sheet' + (opener ? ' sheet-open' : '') + '"' + style + '>'
    + (opener ? '' : chromeHeader(unit, edition))
    + '<div class="sheet-body' + (anchor ? ' has-anchor' : '') + '"><div class="sheet-fit"' + zoom + '>' + inner + '</div></div>'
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
  return String(sheet).replace(/PAGE\s+\d+\s*\/\s*\d+/, 'PAGE ' + page + ' / ' + total);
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

function stitchBook(volume, edition, parts, missing, clinicPages, theme) {
  const extra = Math.max(0, Math.min(12, Number(clinicPages) || 0));
  const front = 2;
  let next = 2 + front;
  const placed = parts.map((part) => {
    const sheets = (part.sheets || []).slice();
    const start = next;
    next += sheets.length;
    return { code: part.code, title: part.title, start, sheets };
  });
  const total = next - 1 + extra;
  const sheets = [coverSheet(volume, edition, placed, missing, total, theme)];
  for (let n = 0; n < front; n++) sheets.push(blankLeaf());
  placed.forEach((part) => {
    part.sheets.forEach((sheet, index) => {
      sheets.push(renumberSheet(sheet, part.start + index, total));
    });
  });
  for (let i = 0; i < extra; i++) {
    sheets.push(bookClinicSheet(volume, edition, next + i, total, i + 1, extra));
  }
  const label = edition === 'teacher' ? '교사용' : (edition === 'answer' ? '정답' : '학생용');
  const html = finishHtml('<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>'
    + escapeHtml(volume.volume + '권 ' + volume.title + ' ' + label)
    + '</title>' + fontLinks()
    + '<style>' + styles() + '</style></head><body>' + sheets.join('') + '</body></html>');
  return { html, pageCount: total, toc: placed.map((p) => ({ code: p.code, title: p.title, page: p.start })) };
}

function wrapHtml(unit, edition, sheets) {
  const code = String(unit.unit_number).padStart(3, '0');
  const label = edition === 'teacher' ? '교사용' : (edition === 'answer' ? '정답' : '학생용');
  return finishHtml('<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>UNIT ' + code + ' ' + label
    + '</title>' + fontLinks()
    + '<style>' + styles() + '</style></head><body>' + sheets + '</body></html>');
}

function blockHtml(block) {
  return String((block && (block.html || block.studentHtml || block.teacherHtml)) || '');
}

function rowHasLead(row) {
  return !!(row && row.blocks && row.blocks.some((block) => blockHtml(block).indexOf('q-lead') >= 0));
}

function usedOf(rows) {
  return rows.reduce((sum, row, idx) => {
    let gap = 0;
    if (idx) {
      const prev = rows[idx - 1];
      if (row.role === 'q' && prev.role === 'q') gap = Math.max(28, row.qGap || 0, prev.qGap || 0);
      else if (rowHasLead(row)) gap = Math.max(22, row.leadGap || 0, prev.leadGap || 0);
      else gap = Math.max(8, row.flowGap || 0, prev.flowGap || 0);
    }
    return sum + row.h + gap;
  }, 0);
}

function rowsFrom(blocks) {
  const rows = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const next = blocks[i + 1];
    const sameStep = next && (block.step || '') === (next.step || '');
    if (block.span === 'half' && next && next.span === 'half' && sameStep) {
      rows.push({
        blocks: [block, next],
        h: Math.max(block.h, next.h),
        role: 'q',
        step: block.step || ''
      });
      i += 1;
    } else {
      rows.push({
        blocks: [block],
        h: block.h,
        role: block.role,
        step: block.step || ''
      });
    }
  }
  return rows;
}

function packRows(rows, budget) {
  const pages = [];
  let cur = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const next = rows[i + 1];
    if (cur.length) {
      const withRow = usedOf(cur.concat([row]));
      const headNeedsNext = (row.role === 'head' || row.role === 'break') && next;
      const withNext = headNeedsNext ? usedOf(cur.concat([row, next])) : withRow;
      if ((headNeedsNext ? withNext : withRow) > budget) {
        pages.push(cur);
        cur = [];
      }
    }
    cur.push(row);
  }
  if (cur.length) pages.push(cur);
  return pages;
}

function stickHeads(pages, budget) {
  const out = pages.map((p) => p.slice());
  for (let i = 0; i < out.length - 1; i++) {
    const page = out[i];
    if (!page.length || (page[page.length - 1].role !== 'head' && page[page.length - 1].role !== 'break')) continue;
    const head = page[page.length - 1];
    const next = out[i + 1];
    if (head.step && next[0] && next[0].step && head.step !== next[0].step) continue;
    if (usedOf([head].concat(next)) > budget) continue;
    next.unshift(page.pop());
    if (!page.length) {
      out.splice(i, 1);
      i -= 1;
    }
  }
  return out.filter((p) => p.length);
}

function pullForward(pages, budget) {
  const out = pages.map((page) => page.slice());
  for (let i = 0; i < out.length - 1; i++) {
    while (out[i + 1] && out[i + 1].length) {
      const next = out[i + 1];
      const row = next[0];
      const here = out[i].length ? out[i][out[i].length - 1].step : '';
      if (isSectionOpener(row) && row.step && here && row.step !== here) break;
      const follow = (row.role === 'head' || row.role === 'break') && next[1] ? next[1] : null;
      const count = follow ? 2 : 1;
      if (usedOf(out[i].concat(next.slice(0, count))) > budget) break;
      out[i].push.apply(out[i], next.splice(0, count));
      if (!next.length) out.splice(i + 1, 1);
    }
  }
  return out.filter((page) => page.length);
}

function balanceShortPages(pages, budget) {
  for (let i = 1; i < pages.length; i++) {
    const page = pages[i];
    const prev = pages[i - 1];
    if (!page.length || !prev || prev.length < 2) continue;
    while (usedOf(page) / budget < 0.7 && prev.length > 1) {
      const kept = prev.slice(0, -1);
      const tail = kept[kept.length - 1];
      if (!tail || tail.role === 'head' || tail.role === 'break' || tail.role === 'hero') break;
      const moving = prev[prev.length - 1];
      if (moving.role === 'hero' || moving.role === 'head' || moving.role === 'break') break;
      if (usedOf(kept) / budget < 0.72) break;
      if (usedOf([moving].concat(page)) > budget) break;
      page.unshift(prev.pop());
    }
  }
  return pages.filter((page) => page.length);
}

function absorbReserve(pages, poolBlocks, budget) {
  const pool = poolBlocks.slice();
  function targets() {
    const found = [];
    ['s3', 's4', 's5'].forEach((step) => {
      let idx = -1;
      pages.forEach((page, i) => {
        if (page.some((row) => row.step === step)) idx = i;
      });
      if (idx >= 0) found.push({ step, idx });
    });
    return found.sort((a, b) => usedOf(pages[a.idx]) - usedOf(pages[b.idx]));
  }
  function place(page, step, blocks) {
    const row = {
      blocks,
      h: blocks.reduce((max, block) => Math.max(max, block.h), 0),
      role: 'q',
      step,
      qPad: 0
    };
    if (usedOf(page.concat([row])) > budget) return false;
    const csatAt = page.findIndex((existing) => existing.blocks.some((block) => block.id === 'csat'));
    if (csatAt < 0) page.push(row);
    else page.splice(csatAt, 0, row);
    return true;
  }
  while (pool.length) {
    let placed = false;
    const order = targets();
    for (let i = 0; i < order.length; i++) {
      const page = pages[order[i].idx];
      if (budget - usedOf(page) < budget * 0.16) continue;
      const first = pool[0];
      const second = pool[1];
      if (second && first.span === 'half' && second.span === 'half'
        && place(page, order[i].step, [first, second])) {
        pool.splice(0, 2);
        placed = true;
        break;
      }
      if (place(page, order[i].step, [first])) {
        pool.splice(0, 1);
        placed = true;
        break;
      }
    }
    if (!placed) break;
  }
  return pages;
}

function isSectionOpener(row) {
  return !!(row && (row.role === 'head' || row.role === 'break'));
}

function splitAtSectionHeads(pages, budget) {
  const out = [];
  pages.forEach((page) => {
    let cur = [];
    page.forEach((row) => {
      const before = cur.length ? cur[cur.length - 1] : null;
      const opener = before && isSectionOpener(row) && row.step && before.step && before.step !== row.step;
      const gate = opener && /^s[3-9]$/.test(row.step);
      const filled = gate && budget && usedOf(cur) / budget >= 0.72;
      if (gate && filled) {
        out.push(cur);
        cur = [];
      }
      cur.push(row);
    });
    if (cur.length) out.push(cur);
  });
  return out;
}

function reclaimSectionTails(pages, budget) {
  const minZoom = 1;
  for (let i = 1; i < pages.length; i++) {
    const page = pages[i];
    const prev = pages[i - 1];
    if (!page.length || !prev.length) continue;
    const prevStep = prev[prev.length - 1].step;
    if (!prevStep) continue;
    const tail = [];
    while (page[0] && page[0].step === prevStep && page[0].role !== 'break' && page[0].role !== 'hero') {
      tail.push(page.shift());
    }
    if (!tail.length) continue;
    const combined = usedOf(prev.concat(tail));
    const zoom = combined <= budget ? 1 : budget / combined;
    if (zoom + 1e-6 >= minZoom) {
      prev.push.apply(prev, tail);
      if (zoom < 0.995) prev.squeeze = Math.round(zoom * 1000) / 1000;
      if (!page.length) {
        pages.splice(i, 1);
        i -= 1;
      }
    } else {
      for (let k = tail.length - 1; k >= 0; k--) page.unshift(tail[k]);
    }
  }
  return pages.filter((page) => page.length);
}

function applySqueeze(pages, budget) {
  pages.forEach((page) => {
    const used = usedOf(page);
    // Measured rows run a few pixels shorter than the printed sheet, so a
    // page packed to the budget still clips. Shrink any page within 12px of
    // full so that slack survives into print.
    if (!budget || used <= budget - 12) {
      delete page.squeeze;
      return;
    }
    const zoom = (budget - 8) / Math.max(used, 1);
    if (zoom >= 0.96) page.squeeze = Math.round(Math.min(zoom, 0.992) * 1000) / 1000;
  });
  return pages;
}

function easeQuestionGaps(pages) {
  pages.forEach((page) => {
    page.forEach((row) => {
      if (!row.qGap || row.qGap < 28) row.qGap = 28;
    });
  });
  return pages;
}

function rowIsCsat(row) {
  return !!(row && row.blocks && row.blocks.some((block) => block.id === 'csat'));
}

function parkCsat(pages, budget) {
  const out = pages.map((page) => page.slice());
  for (let i = 0; i < out.length; i++) {
    const page = out[i];
    const at = page.findIndex(rowIsCsat);
    if (at < 0 || page.length === 1) continue;
    if (budget && usedOf(page) <= budget) continue;
    const row = page.splice(at, 1)[0];
    if (!page.length) {
      page.push(row);
      continue;
    }
    out.splice(i + 1, 0, [row]);
  }
  return out.filter((page) => page.length);
}

function usedIds(pages) {
  const ids = [];
  pages.forEach((page) => page.forEach((row) => row.blocks.forEach((block) => {
    const html = block.studentHtml || block.html || '';
    const match = html.match(/data-qid="([^"]+)"/);
    if (match && html.indexOf('{{QNUM}}') >= 0) ids.push(match[1]);
  })));
  return ids;
}

function stampQuestions(pages) {
  let n = 0;
  const pad = (value) => String(value).padStart(2, '0');
  pages.forEach((page) => page.forEach((row) => row.blocks.forEach((block) => {
    ['studentHtml', 'teacherHtml', 'html'].forEach((key) => {
      if (!block[key] || block[key].indexOf('{{LEAD:') < 0) return;
      block[key] = block[key].replace(/\{\{LEAD:(\d+)\}\}/g, (_, count) => {
        const from = n + 1;
        const to = n + Number(count);
        return pad(from) + '–' + pad(to);
      });
    });
    const html = block.studentHtml || block.html || '';
    if (html.indexOf('{{QNUM}}') < 0) return;
    n += 1;
    const label = pad(n);
    ['studentHtml', 'teacherHtml', 'html'].forEach((key) => {
      if (block[key]) block[key] = block[key].replaceAll('{{QNUM}}', label);
    });
  })));
}

function answerBlocksFor(all, ids) {
  const keep = all.filter((block) => block.role === 'hero' || block.id === 'ans-head-all');
  const byId = new Map();
  all.forEach((block) => {
    const match = (block.html || '').match(/data-qid="([^"]+)"/);
    if (match) byId.set(match[1], block);
  });
  const rows = [];
  ids.forEach((id) => {
    if (byId.has(id)) rows.push(byId.get(id));
  });
  return keep.concat(rows);
}

function fitAt(fit, index) {
  return (fit && fit.pages[index] && fit.pages[index].fill) || 0;
}

function shorterFill(studentFit, teacherFit, index) {
  const student = fitAt(studentFit, index);
  const teacher = fitAt(teacherFit, index);
  if (!student) return teacher;
  if (!teacher) return student;
  return Math.min(student, teacher);
}

function rowShare(row, budget) {
  return budget ? (row.h || 0) / budget : 0;
}

function minContentFill(page, budget) {
  const gaps = Math.max(0, (page ? page.length : 0) - 1);
  const room = budget ? Math.min(0.22, (gaps * 28) / budget) : 0;
  return Math.max(0.48, 0.70 - room);
}

function takeBack(page) {
  if (page.length < 2) return [];
  const row = page[page.length - 1];
  if (row.role === 'hero' || row.role === 'break') return [];
  const prev = page[page.length - 2];
  if ((prev.role === 'head' || prev.role === 'break') && prev.step === row.step && page.length > 2) {
    return page.slice(-2);
  }
  if (row.role === 'head') return [];
  return [row];
}

function fillEstimates(pages, studentFit, teacherFit) {
  return pages.map((_, index) => shorterFill(studentFit, teacherFit, index));
}

// A short page borrows rows from the previous page. If that page cannot
// spare a whole row without falling under 70%, the spare is pulled forward
// from earlier pages first. One or two rows is enough for a 30% hole; a
// deeper hole keeps borrowing until the page clears 70%.
function topUpShortPages(pages, studentFit, teacherFit, budget) {
  const est = fillEstimates(pages, studentFit, teacherFit);
  let moved = false;

  function giveOne(target, guard) {
    if (target <= 0 || guard > 24) return false;
    const chunk = takeBack(pages[target - 1]);
    if (!chunk.length) return false;
    const delta = chunk.reduce((sum, row) => sum + rowShare(row, budget), 0);
    if (delta <= 0 || est[target] + delta > 0.96) return false;
    if (est[target - 1] - delta < minContentFill(pages[target - 1], budget)) {
      if (!giveOne(target - 1, guard + 1)) return false;
      return giveOne(target, guard + 1);
    }
    pages[target - 1].splice(pages[target - 1].length - chunk.length, chunk.length);
    for (let k = chunk.length - 1; k >= 0; k--) pages[target].unshift(chunk[k]);
    est[target] += delta;
    est[target - 1] -= delta;
    moved = true;
    return true;
  }

  for (let i = pages.length - 1; i >= 1; i--) {
    let borrowed = 0;
    while (est[i] < minContentFill(pages[i], budget) + 0.04 && borrowed < 14) {
      if (!giveOne(i, 0)) break;
      borrowed += 1;
    }
  }
  return moved;
}

function contentFill(page, budget) {
  if (!budget || !page) return 0;
  return usedOf(page) / budget;
}

function projectedFill(page, budget) {
  return contentFill(page, budget);
}

// Even page count keeps the next chapter on the left. Rows only move
// forward or the last page joins the one before it, so question order
// stays put. A blank leaf is the fallback when that reflow would clip
// or leave a page under 70% full.
function makeEvenFilled(pages, studentFit, teacherFit, budget) {
  if (pages.length % 2 === 0 || pages.length < 2) return false;
  const est = fillEstimates(pages, studentFit, teacherFit);
  const last = pages.length - 1;
  if (est[last] > 0 && est[last - 1] + est[last] <= 0.92) {
    pages[last - 1].push.apply(pages[last - 1], pages[last]);
    pages.pop();
    return true;
  }
  const snap = pages.map((page) => page.slice());
  pages.push([]);
  topUpShortPages(pages, studentFit, teacherFit, budget);
  const reachable = pages.length % 2 === 0 && pages.every((page) => (
    page.length > 0 && projectedFill(page, budget) >= 0.70
  ));
  if (!reachable) {
    pages.splice(0, pages.length, ...snap);
    return false;
  }
  return true;
}

function flatRows(pages) {
  return pages.reduce((all, page) => all.concat(page), []);
}

function setGaps(rows, gaps) {
  rows.forEach((row) => {
    row.qGap = gaps.q;
    row.flowGap = gaps.flow;
    row.leadGap = gaps.lead;
    row.writeGap = gaps.write;
  });
}

function repackRows(rows, budget) {
  return parkCsat(pullForward(stickHeads(packRows(rows, budget), budget), budget), budget);
}

async function fitEvenPages(pages, budget, fitOne, paired) {
  let student = paired ? await fitOne('student', pages) : await fitOne('answer', pages);
  let teacher = paired ? await fitOne('teacher', pages) : student;
  if (pages.length % 2 === 0) return { pages, student, teacher };

  const last = pages.length - 1;
  const lastFill = Math.max(fitAt(student, last), fitAt(teacher, last));
  if (lastFill <= 0.35 && pages.length >= 2) {
    const scales = [0.96, 0.92, 0.88];
    for (let i = 0; i < scales.length; i++) {
      const scale = scales[i];
      const trial = pages.map((page) => page.map((row) => Object.assign({}, row, {
        qGap: Math.max(1, Math.round((row.qGap || 28) * scale)),
        flowGap: Math.max(1, Math.round((row.flowGap || 8) * scale)),
        leadGap: Math.max(1, Math.round((row.leadGap || 22) * scale)),
        writeGap: Math.max(1, Math.round((row.writeGap || 26) * scale))
      })));
      const merged = trial.slice(0, -1);
      merged[merged.length - 1] = merged[merged.length - 1].concat(trial[trial.length - 1]);
      const s = paired ? await fitOne('student', merged) : await fitOne('answer', merged);
      const t = paired ? await fitOne('teacher', merged) : s;
      if (Math.max(s.max, t.max) <= 1.5) {
        pages.splice(0, pages.length, ...merged);
        return { pages, student: s, teacher: t };
      }
    }
  }

  const closed = pages.map((page) => page.slice());
  closed.push([{ role: 'review', h: 0, blocks: [] }]);
  const s = paired ? await fitOne('student', closed) : await fitOne('answer', closed);
  const t = paired ? await fitOne('teacher', closed) : s;
  pages.splice(0, pages.length, ...closed);
  return { pages, student: s, teacher: t };
}

function spreadSlack(pages, studentFit, teacherFit, budget) {
  const est = fillEstimates(pages, studentFit, teacherFit);
  pages.forEach((page, index) => {
    const fill = est[index];
    const gaps = page.length - 1;
    let extra = 0;
    if (budget && gaps >= 1 && fill >= 0.4 && fill < 0.88) {
      extra = Math.round(Math.min(40, ((0.88 - fill) * budget) / gaps));
      if (extra < 2) extra = 0;
    }
    page.forEach((row) => {
      row.qGap = 28 + extra;
      row.flowGap = 8 + extra;
      row.leadGap = 22 + extra;
    });
  });
}

function finalizeBook(blocks, pool, budget) {
  let pages = stickHeads(packRows(rowsFrom(blocks), budget), budget);
  pages = pullForward(pages, budget);
  pages = balanceShortPages(pages, budget);
  pages = splitAtSectionHeads(pages, budget);
  pages = reclaimSectionTails(pages, budget);
  pages = absorbReserve(pages, pool, budget);
  pages = pullForward(pages, budget);
  pages = reclaimSectionTails(pages, budget);
  pages = easeQuestionGaps(pages, budget);
  pages = parkCsat(pages, budget);
  return applySqueeze(pages, budget);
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
  await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.evaluate(() => Promise.race([
    document.fonts.ready,
    new Promise((resolve) => setTimeout(resolve, 8000))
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
  const full = blocks.filter((b) => b.span !== 'half').map((b) =>
    '<div data-bid="' + escapeHtml(b.measureId) + '">' + b.html + '</div>'
  ).join('');
  const half = blocks.filter((b) => b.span === 'half').map((b) =>
    '<div data-bid="' + escapeHtml(b.measureId) + '">' + b.html + '</div>'
  ).join('');
  const budgetSheet = '<section class="a4-sheet" id="budget-sheet">' + chromeHeader(unit, 'student')
    + '<div class="sheet-body" id="budget-body"></div>' + chromeFooter(unit, 1, 1) + '</section>';
  return wrapHtml(unit, 'student', budgetSheet
    + '<div class="probe-full">' + full + '</div><div class="probe-half">' + half + '</div>');
}

async function measureBlocks(page, blocks, unit) {
  await preparePage(page, measureHtml(blocks, unit));
  return page.evaluate(() => {
    const heights = {};
    document.querySelectorAll('[data-bid]').forEach((el) => {
      heights[el.getAttribute('data-bid')] = el.getBoundingClientRect().height;
    });
    const body = document.getElementById('budget-body');
    const cs = body ? getComputedStyle(body) : null;
    const padY = cs ? ((parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)) : 0;
    return { heights, budget: body ? Math.max(0, body.clientHeight - padY) : 0 };
  });
}

async function readFit(page, html) {
  await preparePage(page, html);
  return page.evaluate(() => {
    const pages = [...document.querySelectorAll('.a4-sheet')].map((sheet, index) => {
    const body = sheet.querySelector('.sheet-body');
    const cs = body ? getComputedStyle(body) : null;
    const padY = cs ? ((parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)) : 0;
    const cap = body ? Math.max(0, body.clientHeight - padY) : 0;
    const fit = body && body.querySelector('.sheet-fit');
    const used = fit
      ? fit.getBoundingClientRect().height
      : (body ? [...body.children].reduce((sum, el) => {
        return sum + el.getBoundingClientRect().height + (parseFloat(getComputedStyle(el).marginTop) || 0);
      }, 0) : 0);
    const scrollOver = body ? Math.max(0, body.scrollHeight - body.clientHeight) : 0;
    const overflow = Math.max(scrollOver, Math.max(0, used - cap));
    return {
      page: index + 1,
      overflow: Math.round(overflow * 10) / 10,
      fill: cap ? Math.round((used / cap) * 1000) / 1000 : 0
    };
    });
    return {
      pages,
      max: pages.reduce((m, p) => Math.max(m, p.overflow), 0)
    };
  });
}

function renderPages(unit, edition, pages) {
  const sheets = pages.map((rows, index) => sheetHtml(unit, edition, rows, index + 1, pages.length)).join('');
  return wrapHtml(unit, edition, sheets);
}

function materialize(specs, edition) {
  return specs.map((spec) => ({
    id: spec.id,
    span: spec.span,
    role: spec.role,
    step: spec.step || '',
    optional: !!spec.optional,
    html: spec.html(edition)
  }));
}

function resolveDocument(unitNumber, source) {
  const n = Number(unitNumber);
  if (source === 'sample') return SAMPLE_UNITS[n] || null;
  if (source === 'generated') return generatedUnits.get(n) || null;
  return generatedUnits.get(n) || SAMPLE_UNITS[n] || null;
}

async function buildUnit(doc) {
  const unit = normalizeUnit(doc);
  const cacheKey = crypto.createHash('sha1').update(JSON.stringify(unit)).digest('hex');
  if (buildCache.has(cacheKey)) return buildCache.get(cacheKey);

  const specs = bookSpecs(unit);
  const answers = answerSpecs(unit);
  const student = materialize(specs, 'student');
  const teacher = materialize(specs, 'teacher');
  const answer = materialize(answers, 'answer');
  const measureList = []
    .concat(student.map((b) => Object.assign({ measureId: 's:' + b.id }, b)))
    .concat(teacher.map((b) => Object.assign({ measureId: 't:' + b.id }, b)))
    .concat(answer.map((b) => Object.assign({ measureId: 'a:' + b.id }, b)));

  const built = await withBrowserRetry(async (browser) => {
    const page = await browser.newPage();
    const measured = await measureBlocks(page, measureList, unit);
    const budget = Math.max(200, measured.budget - 4);
    const bookBlocks = student.map((block, index) => ({
      id: block.id,
      span: block.span,
      role: block.role,
      step: block.step,
      optional: block.optional,
      h: Math.max(measured.heights['s:' + block.id] || 0, measured.heights['t:' + block.id] || 0),
      studentHtml: block.html,
      teacherHtml: teacher[index].html
    }));
    const mainBlocks = bookBlocks.filter((block) => !block.optional);
    const poolBlocks = bookBlocks.filter((block) => block.optional);
    const answerBlocks = answer.map((block) => Object.assign({}, block, {
      h: measured.heights['a:' + block.id] || 0
    }));

    function shapePages(pages, edition) {
      return pages.map((page) => {
        const shaped = page.map((row) => ({
          role: row.role,
          qPad: row.qPad || 0,
          qGap: row.qGap || 0,
          flowGap: row.flowGap || 0,
          leadGap: row.leadGap || 0,
          writeGap: row.writeGap || 0,
          h: row.h,
          singleHalf: row.blocks.length === 1 && row.blocks[0].span === 'half',
          blocks: row.blocks.map((b) => ({
            html: edition === 'teacher' ? b.teacherHtml : (edition === 'answer' ? b.html : b.studentHtml)
          }))
        }));
        if (page.squeeze) shaped.squeeze = page.squeeze;
        return shaped;
      });
    }

    async function fitEdition(edition, pages) {
      return readFit(page, renderPages(unit, edition, shapePages(pages, edition)));
    }

    let bookPages = finalizeBook(mainBlocks, poolBlocks, budget);
    let studentFit = await fitEdition('student', bookPages);
    let teacherFit = await fitEdition('teacher', bookPages);
    for (let round = 0; round < 5; round++) {
      const short = bookPages.some((_, index) => shorterFill(studentFit, teacherFit, index) < 0.72);
      if (short && topUpShortPages(bookPages, studentFit, teacherFit, budget)) {
        studentFit = await fitEdition('student', bookPages);
        teacherFit = await fitEdition('teacher', bookPages);
        continue;
      }
      if (bookPages.length % 2 === 1 && makeEvenFilled(bookPages, studentFit, teacherFit, budget)) {
        studentFit = await fitEdition('student', bookPages);
        teacherFit = await fitEdition('teacher', bookPages);
        continue;
      }
      break;
    }
    spreadSlack(bookPages, studentFit, teacherFit, budget);
    studentFit = await fitEdition('student', bookPages);
    teacherFit = await fitEdition('teacher', bookPages);
    if (Math.max(studentFit.max, teacherFit.max) > 1.5) {
      bookPages.forEach((page, index) => {
        const over = Math.max(
          (studentFit.pages[index] && studentFit.pages[index].overflow) || 0,
          (teacherFit.pages[index] && teacherFit.pages[index].overflow) || 0
        );
        if (over > 1.5) page.forEach((row) => {
          row.qGap = Math.max(28, Math.floor((row.qGap || 28) * 0.85));
          row.flowGap = Math.max(8, Math.floor((row.flowGap || 8) * 0.85));
          row.leadGap = Math.max(22, Math.floor((row.leadGap || 22) * 0.85));
        });
      });
      studentFit = await fitEdition('student', bookPages);
      teacherFit = await fitEdition('teacher', bookPages);
    }
    // A page that still clips is tightened in place. Repacking onto a shorter
    // budget strands a section tail on its own page, so the type only shrinks
    // enough to clear the measured overflow.
    for (let attempt = 1; attempt <= 3; attempt++) {
      const overflow = Math.max(studentFit.max, teacherFit.max);
      if (overflow <= 1.5) break;
      [studentFit, teacherFit].forEach((fit) => {
        fit.pages.forEach((info, index) => {
          if (info.overflow <= 1.5 || !bookPages[index]) return;
          const current = bookPages[index].squeeze || 1;
          const next = current * budget / (budget + info.overflow + 6);
          bookPages[index].squeeze = Math.round(Math.max(0.92, next) * 1000) / 1000;
        });
      });
      studentFit = await fitEdition('student', bookPages);
      teacherFit = await fitEdition('teacher', bookPages);
    }
    const evenBook = await fitEvenPages(bookPages, budget, fitEdition, true);
    bookPages = evenBook.pages;
    studentFit = evenBook.student;
    teacherFit = evenBook.teacher;
    const placedIds = usedIds(bookPages);
    stampQuestions(bookPages);

    function layAnswers(limit) {
      return applySqueeze(easeQuestionGaps(
        pullForward(stickHeads(packRows(rowsFrom(answerBlocksFor(answerBlocks, placedIds)), limit), limit), limit),
        limit
      ), limit);
    }

    let answerPages = layAnswers(budget);
    let answerFit = await fitEdition('answer', answerPages);
    for (let round = 0; round < 4; round++) {
      const short = answerPages.some((_, index) => fitAt(answerFit, index) < 0.72);
      if (short && topUpShortPages(answerPages, answerFit, answerFit, budget)) {
        answerFit = await fitEdition('answer', answerPages);
        continue;
      }
      if (answerPages.length % 2 === 1 && makeEvenFilled(answerPages, answerFit, answerFit, budget)) {
        answerFit = await fitEdition('answer', answerPages);
        continue;
      }
      break;
    }
    spreadSlack(answerPages, answerFit, answerFit, budget);
    answerFit = await fitEdition('answer', answerPages);
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (answerFit.max <= 1.5) break;
      answerFit.pages.forEach((info, index) => {
        if (info.overflow <= 1.5 || !answerPages[index]) return;
        const current = answerPages[index].squeeze || 1;
        const next = current * budget / (budget + info.overflow + 6);
        answerPages[index].squeeze = Math.round(Math.max(0.9, next) * 1000) / 1000;
      });
      answerFit = await fitEdition('answer', answerPages);
    }
    const evenAnswer = await fitEvenPages(answerPages, budget, fitEdition, false);
    answerPages = evenAnswer.pages;
    answerFit = evenAnswer.student;
    stampQuestions(answerPages);

    function htmlFor(edition, pages) {
      return renderPages(unit, edition, shapePages(pages, edition));
    }

    return {
      unitNumber: unit.unit_number,
      title: unit.title,
      phase: 1,
      budget,
      editions: {
        student: { html: htmlFor('student', bookPages), fit: studentFit },
        teacher: { html: htmlFor('teacher', bookPages), fit: teacherFit },
        answer: { html: htmlFor('answer', answerPages), fit: answerFit }
      }
    };
  });
  buildCache.set(cacheKey, built);
  return built;
}

async function renderUnit(unitNumber, edition, source) {
  const record = curriculumUnit(unitNumber);
  if (!record) {
    const err = new Error('단원을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  if (!generatedUnits.has(Number(unitNumber))) {
    const stored = await store.getDocument(unitNumber);
    if (stored) generatedUnits.set(Number(unitNumber), stored);
  }
  const doc = resolveDocument(unitNumber, source);
  if (!doc) {
    const err = new Error(record.code + '강 본문은 아직 없습니다. 개념 단원이면 이 단원 생성으로 만듭니다.');
    err.statusCode = 409;
    err.unit = record;
    throw err;
  }
  const editionName = edition === 'teacher' || edition === 'answer' ? edition : 'student';
  const built = await buildUnit(doc);
  const picked = built.editions[editionName];
  const usedGenerated = generatedUnits.has(Number(unitNumber)) && source !== 'sample';
  return {
    ready: true,
    phase: usedGenerated ? 2 : 1,
    source: usedGenerated ? 'generated' : 'sample',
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

function summarizeUnitDoc(unitRecord, doc, pageCount) {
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
    : (draft.ruleQa(doc || {}).length === 0);
  const geminiSkipped = !!qa.gemini_skipped;
  const geminiIssues = qa.gemini_issues != null ? Number(qa.gemini_issues) : null;
  const pages = Number(pageCount) || 0;
  return {
    code,
    pipelineVersion: Number(doc && doc.pipeline_version) || 0,
    totalQuestions,
    step2Examples,
    step2ConceptExamples: conceptExamples,
    ruleQaPassed,
    geminiIssues,
    geminiSkipped,
    pageCount: pages,
    even: pages > 0 && pages % 2 === 0
  };
}

function formatVolumeSummaryTable(volumeNumber, rows) {
  const lines = [
    '=== [VOLUME ' + volumeNumber + ' 파이프라인 QA 요약표] ===',
    '| 단원 | 총 문항 수 | STEP 2 예문 개수 | 5단계 코드 QA 통과 | 6단계 제미나이 issues | 최종 페이지 수(짝수 여부) |',
    '|---|---|---|---|---|---|'
  ];
  (rows || []).forEach((row) => {
    const exDetail = (row.step2ConceptExamples && row.step2ConceptExamples.length)
      ? (row.step2Examples + ' (' + row.step2ConceptExamples.join('/') + ')')
      : String(row.step2Examples);
    const qaLabel = row.ruleQaPassed ? 'PASS' : 'FAIL';
    const gemLabel = row.geminiSkipped
      ? 'SKIP (키 없음)'
      : (row.geminiIssues == null ? 'N/A (구버전)' : (row.geminiIssues + '건'));
    const pageLabel = row.pageCount + '쪽 (' + (row.even ? '짝수 OK' : '홀수 FAIL') + ')';
    lines.push('| UNIT ' + row.code + ' | ' + row.totalQuestions + '문항 | ' + exDetail
      + ' | ' + qaLabel + ' | ' + gemLabel + ' | ' + pageLabel + ' |');
  });
  return lines.join('\n');
}

function logVolumeSummary(volumeNumber, rows) {
  const report = formatVolumeSummaryTable(volumeNumber, rows);
  console.log(report);
  return report;
}

async function renderVolume(volumeNumber, edition, clinicPages, theme) {
  const volume = curriculum.volumes.find((item) => item.volume === Number(volumeNumber));
  if (!volume) {
    const err = new Error('권을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  const editionName = edition === 'teacher' || edition === 'answer' ? edition : 'student';
  const units = curriculum.units
    .filter((unit) => unit.volume === volume.volume)
    .slice()
    .sort((a, b) => a.number - b.number);
  const parts = [];
  const missing = [];
  const summary = [];
  for (const unit of units) {
    const stored = generatedUnits.get(unit.number) || await store.getDocument(unit.number);
    if (!stored) {
      missing.push({ code: unit.code, title: unit.title });
      continue;
    }
    generatedUnits.set(unit.number, stored);
    const built = await buildUnit(stored);
    const sheets = extractSheets(built.editions[editionName].html);
    summary.push(summarizeUnitDoc(unit, stored, sheets.length));
    parts.push({
      code: unit.code,
      title: (stored && stored.title) || unit.title,
      sheets
    });
  }
  if (missing.length || !parts.length) {
    const names = missing.map((unit) => unit.code).join(', ');
    const err = new Error(names
      ? (names + '강을 아직 만들지 못했습니다. 이 달 책 만들기가 그 단원을 다시 만들고, 모두 생긴 뒤에 책을 묶습니다.')
      : (volume.volume + '권에 저장된 단원이 없습니다. 단원을 먼저 만드세요.'));
    err.statusCode = 409;
    throw err;
  }
  logVolumeSummary(volume.volume, summary);
  const book = stitchBook(volume, editionName, parts, [], clinicPages, theme);
  return {
    volume: volume.volume,
    title: volume.title,
    theme: coverTheme(theme),
    edition: editionName,
    html: book.html,
    pageCount: book.pageCount,
    toc: book.toc,
    summary,
    missing: missing.map((unit) => unit.code)
  };
}

async function renderVolumePdf(volumeNumber, edition, clinicPages, theme) {
  const rendered = await renderVolume(volumeNumber, edition, clinicPages, theme);
  const pdf = await withBrowserRetry(async (browser) => {
    const page = await browser.newPage();
    await preparePage(page, rendered.html);
    return Buffer.from(await page.pdf({ printBackground: true, preferCSSPageSize: true }));
  });
  return { pdf, rendered };
}

async function renderUnitPdf(unitNumber, edition, source) {
  const rendered = await renderUnit(unitNumber, edition, source);
  const pdf = await withBrowserRetry(async (browser) => {
    const page = await browser.newPage();
    await preparePage(page, rendered.html);
    return Buffer.from(await page.pdf({ printBackground: true, preferCSSPageSize: true }));
  });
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
  if (provider === 'gemini' && !hasGeminiKey()) {
    const err = new Error('Gemini 키가 없어 정답 가리고 다시 풀기를 건너뜁니다.');
    err.code = 'SKIP_BLIND';
    throw err;
  }
  if (provider === 'claude' && !isClaudeConfigured()) {
    const err = new Error('Claude is not configured (set ANTHROPIC_API_KEY).');
    err.statusCode = 503;
    throw err;
  }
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
      if (e && e.code === 'SKIP_BLIND') throw e;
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

function contextFor(record) {
  const volume = curriculum.volumes.find((v) => v.volume === record.volume) || null;
  const ctx = draft.buildContext(record, volume);
  draft.attachNeighbors(ctx, curriculum.units);
  ctx.monthUnits = curriculum.units
    .filter((u) => u.part === record.part && u.kind === 'concept' && u.number < record.number)
    .map((u) => ({ code: u.code, title: u.title, objective: u.objective || '' }));
  return ctx;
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
        JSON.stringify({
          kind: 'textbook',
          unitNumber: job.unitNumber,
          warnings: job.warnings || [],
          pages: job.pages || null,
          document: job.document || null
        }),
        job.error || null,
        job.createdAt,
        job.updatedAt
      ]
    );
  } catch (e) {
    console.warn('textbook job persist failed', job.id, e.message);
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
  return {
    id: job.id,
    status: job.status,
    progress: job.progress || {},
    error: job.error || null,
    unitNumber: job.unitNumber,
    warnings: job.warnings || [],
    ready: job.status === 'done',
    pages: job.pages || null,
    pageCount: ed ? ed.pageCount : null,
    html: job.status === 'done' && ed ? ed.html : null
  };
}

async function startGenerateJob(unitNumber, ownerKey, input) {
  const base = curriculumUnit(unitNumber);
  if (!base) {
    const err = new Error('단원을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  if (input && (input.title != null || input.points != null || input.prerequisite != null)) {
    await store.saveCurriculum(base.number, input);
  }
  const record = await applyStoredCurriculum(base);
  if (!isClaudeConfigured()) {
    const err = new Error('Claude is not configured (set ANTHROPIC_API_KEY).');
    err.statusCode = 503;
    throw err;
  }
  for (const existing of jobs.values()) {
    if (existing.status === 'running' && existing.unitNumber === record.number) {
      return { jobId: existing.id, already: true };
    }
  }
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
    runGenerateJob(job, record).catch((e) => {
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

async function runGenerateJob(job, record, onProgress) {
  const ctx = contextFor(record);
  const run = record.kind === 'review' ? draft.runReviewDraft : draft.runDraft;
  const report = (progress) => {
    touchJob(job, { progress });
    persistJob(job);
    if (typeof onProgress === 'function') onProgress(progress);
  };
  const drafted = await run(ctx, liveAsk, report);
  report({ pct: 98, message: record.code + '강 조판 중…' });
  generatedUnits.set(record.number, drafted.doc);
  const built = await buildUnit(drafted.doc);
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
    answer: editions.answer.pageCount
  };
  drafted.doc.curriculum_version = CURRICULUM_VERSION;
  drafted.doc.pipeline_version = PIPELINE_VERSION;
  if (drafted.qa) drafted.doc.pipeline_qa = drafted.qa;
  await store.saveDocument(record.number, drafted.doc, {
    warnings: drafted.warnings,
    pages
  });
  const unitSummary = summarizeUnitDoc(record, drafted.doc, editions.student.pageCount);
  touchJob(job, {
    status: 'done',
    document: drafted.doc,
    warnings: drafted.warnings,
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
  const buildPdfAfter = !!options.buildPdfAfter;
  const volume = curriculum.volumes.find((item) => item.volume === Number(volumeNumber));
  if (!volume) {
    const err = new Error('권을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  if (!isClaudeConfigured()) {
    const err = new Error('Claude is not configured (set ANTHROPIC_API_KEY).');
    err.statusCode = 503;
    throw err;
  }
  for (const existing of jobs.values()) {
    if (existing.kind === 'volume' && existing.status === 'running' && existing.volume === volume.volume) {
      return { jobId: existing.id, already: true };
    }
  }
  const units = curriculum.units
    .filter((unit) => unit.volume === volume.volume)
    .slice()
    .sort((a, b) => a.number - b.number);
  if (force) {
    units.forEach((unit) => generatedUnits.delete(unit.number));
    buildCache.clear();
  }
  const job = {
    id: crypto.randomBytes(8).toString('hex'),
    kind: 'volume',
    ownerKey: ownerKey || '',
    status: 'running',
    volume: volume.volume,
    force,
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
  setImmediate(() => {
    runVolumeJob(job, units, { force, buildPdfAfter }).catch((e) => {
      touchJob(job, {
        status: 'error',
        error: e.message || '권 생성에 실패했습니다.',
        progress: { pct: 100, message: e.message || '권 생성에 실패했습니다.' }
      });
    });
  });
  return { jobId: job.id, already: false };
}

async function runVolumeJob(job, units, options) {
  options = options || {};
  const force = !!(options.force || job.force);
  const buildPdfAfter = !!options.buildPdfAfter;
  const summaries = new Map();
  const result = await runVolumeSequence(units, {
    hasDocument: async (unit) => {
      if (force) return false;
      const cached = generatedUnits.get(unit.number);
      if (cached && (Number(cached.pipeline_version) || 0) >= PIPELINE_VERSION) {
        const built = await buildUnit(cached);
        summaries.set(unit.code, summarizeUnitDoc(unit, cached, built.editions.student.fit.pages.length));
        return true;
      }
      const stored = await store.getDocument(unit.number);
      if (!stored || (Number(stored.pipeline_version) || 0) < PIPELINE_VERSION) return false;
      generatedUnits.set(unit.number, stored);
      const built = await buildUnit(stored);
      summaries.set(unit.code, summarizeUnitDoc(unit, stored, built.editions.student.fit.pages.length));
      return true;
    },
    generate: async (unit) => {
      generatedUnits.delete(unit.number);
      const record = await applyStoredCurriculum(unit);
      const child = {
        id: job.id + '-' + unit.code,
        ownerKey: job.ownerKey,
        status: 'running',
        progress: {},
        warnings: [],
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      const cursor = job._cursor || { index: 0, total: units.length, code: unit.code };
      const unitSummary = await runGenerateJob(child, record, (progress) => {
        const span = 100 / Math.max(1, cursor.total);
        const inner = Number(progress && progress.pct) || 0;
        const pct = Math.min(99, Math.round(cursor.index * span + (inner / 100) * span));
        const detail = progress && progress.message ? progress.message : '생성 중';
        touchJob(job, {
          progress: {
            pct,
            message: cursor.code + '강 · ' + detail + ' (' + (cursor.index + 1) + '/' + cursor.total + ')'
          }
        });
      });
      if (unitSummary) {
        summaries.set(unit.code, unitSummary);
        console.log('[textbook] UNIT ' + unit.code + ' done:', JSON.stringify(unitSummary));
      }
    },
    onProgress: (info) => {
      job._cursor = info;
      const pct = Math.max(1, Math.round((info.index / info.total) * 100));
      const again = info.attempt > 1 ? (' 다시 시도 ' + info.attempt + '/' + info.attempts) : '';
      const why = info.error ? (' · 이전 시도: ' + info.error) : '';
      const message = info.phase === 'skip'
        ? info.code + '강은 최신 파이프라인 본문이 있어 건너뜁니다. (' + (info.index + 1) + '/' + info.total + ')'
        : info.code + '강 생성 중' + again + ' (' + (info.index + 1) + '/' + info.total + ')' + why;
      touchJob(job, { progress: { pct, message } });
    }
  });
  const orderedSummary = units.map((unit) => summaries.get(unit.code)).filter(Boolean);
  if (orderedSummary.length) logVolumeSummary(job.volume, orderedSummary);
  if (result.failed.length) {
    const detail = result.failed.map((item) => item.code + '강 ' + item.error).join(' / ');
    touchJob(job, {
      status: 'error',
      error: detail + ' 이 달 책 만들기를 다시 누르면 없는 단원만 이어서 만듭니다.',
      made: result.made,
      skipped: result.skipped,
      failed: result.failed,
      summary: orderedSummary,
      progress: {
        pct: 100,
        message: result.failed.map((item) => item.code).join(', ') + '강을 아직 만들지 못했습니다.'
      }
    });
    return;
  }
  if (buildPdfAfter) {
    try {
      const builtPdf = await renderVolumePdf(job.volume, 'student', 0, 'light');
      const html = builtPdf.rendered.html;
      const hasBrokenAmp = html.indexOf('&;') >= 0;
      const hasEmptySemicolon = /<td[^>]*>\s*;\s*<\/td>/i.test(html);
      console.log('[textbook] Volume ' + job.volume + ' PDF verified:', JSON.stringify({
        pageCount: builtPdf.rendered.pageCount,
        bytes: builtPdf.pdf.length,
        hasBrokenAmp,
        hasEmptySemicolon,
        toc: builtPdf.rendered.toc
      }));
    } catch (e) {
      console.error('[textbook] Volume ' + job.volume + ' PDF build failed:', e && e.message ? e.message : e);
    }
  }
  touchJob(job, {
    status: 'done',
    made: result.made,
    skipped: result.skipped,
    failed: [],
    summary: orderedSummary,
    progress: {
      pct: 100,
      message: job.volume + '권 끝 · 만듦 ' + result.made.length
        + ' · 건너뜀 ' + result.skipped.length
    }
  });
}

async function upgradeVolumeOnBoot(volumeNumber) {
  if (process.env.DISABLE_TEXTBOOK_BOOT_UPGRADE === '1') return { skipped: 'disabled' };
  if (!isOpsDbEnabled() || !isClaudeConfigured()) return { skipped: 'unconfigured' };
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
    force: false,
    buildPdfAfter: true
  });
}

function getGenerateJob(jobId, edition) {
  pruneJobs();
  const job = jobs.get(String(jobId || ''));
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
  renderUnit,
  renderVolume,
  renderVolumePdf,
  renderUnitPdf,
  stitchBook,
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
  saveCurriculum,
  generatedUnits
};
