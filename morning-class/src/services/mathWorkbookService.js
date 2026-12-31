'use strict';

const crypto = require('crypto');
const { askGemini, isClaudeConfigured } = require('./geminiService');
const { isOpsDbEnabled, query, table } = require('../db/pool');
const { listChapters, listCurricula, getChapter } = require('./mathCurriculum');
const { verifyQuestion, wordingProblem } = require('./mathVerify');
const { renderWorkbookHtml, repairStoredMath } = require('./mathWorkbookHtml');
const { isGeometryChapter, normalizeFigure, checkFigure, renderFigureSvg, figureGuide } = require('./mathFigures');
const visuals = require('./mathVisuals');
const figureReview = require('./mathFigureReview');

const jobs = new Map();
const removedJobs = new Set();
const MAX_JOBS = 40;
const BATCH = 8;
const SECTION_ORDER = ['guided', 'basic', 'intermediate', 'advanced', 'word', 'mastery'];
const DEFAULT_COUNTS = {
  guided: 8,
  basic: 16,
  intermediate: 16,
  advanced: 10,
  word: 8,
  mastery: 18
};
const MAX_SECTION = 20;
const MAX_TOTAL = 80;
const MAX_PROBLEM_SET_TOTAL = 150;
const MAX_PROBLEM_SET_SECTION = 60;
const PAGE_TOP_UP = 6;

const PROBLEM_TYPE_MAP = {
  drill: 'basic',
  conceptual: 'guided',
  multistep: 'intermediate',
  challenge: 'advanced',
  word: 'word',
  quiz: 'mastery',
  guided: 'guided',
  basic: 'basic',
  intermediate: 'intermediate',
  advanced: 'advanced',
  mastery: 'mastery'
};

const SYSTEM = [
  'You write Salt Academy Pre-Algebra workbook content.',
  'Return one JSON object only. No markdown.',
  'Student-facing math uses $...$ inline LaTeX.',
  'Use only the learning-objective ids that are provided.',
  'When a question has a numeric or linear answer, include "expression" that a calculator can check:',
  '- arithmetic: digits, parentheses, + - * / ^ only. Example: "(3+4)*2"',
  '- linear equation in x: exactly one "=". Example: "2*x+5=17"',
  'Answers are simplified integers, fractions like 3/4, a simplified expression in x such as 5x+3, or an ordered pair such as 3, -2. A perfect-square root is sqrt(25). No units and no words.',
  'If a question cannot be written that way, omit expression.',
  'A figure is included only when seeing it is how the student understands that item. Do not add a figure so that a problem has a picture. Harder practice is written in words.',
  'Do not repeat a question stem.',
  'Steps state why each operation happens.'
].join('\n');

let askOverride = null;
let schemaReady = null;

function newId(prefix) {
  return prefix + '_' + crypto.randomBytes(6).toString('hex');
}

function claudeModel() {
  return String(process.env.MATH_WORKBOOK_CLAUDE_MODEL || 'claude-sonnet-5-5').trim() || 'claude-sonnet-5-5';
}

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { /* continue */ }
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch (e2) { /* continue */ }
  }
  const s = raw.indexOf('{');
  const e = raw.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try { return JSON.parse(raw.slice(s, e + 1)); } catch (e3) { /* continue */ }
  }
  return null;
}

function clampCount(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v) || v < 0) return 0;
  return Math.min(MAX_SECTION, v);
}

function distributeCounts(total, keys) {
  const out = {};
  SECTION_ORDER.forEach((k) => { out[k] = 0; });
  if (!keys.length || total < 1) return out;
  const base = Math.floor(total / keys.length);
  let rem = total % keys.length;
  keys.forEach((k) => {
    out[k] = Math.min(MAX_PROBLEM_SET_SECTION, base + (rem > 0 ? 1 : 0));
    if (rem > 0) rem -= 1;
  });
  return out;
}

function normalizeOptions(body, chapter, chapters) {
  const src = body || {};
  const mode = src.mode === 'problem_set' ? 'problem_set' : 'workbook';
  const headerStyle = (src.headerStyle || src.layout) === 'book' ? 'book' : (mode === 'problem_set' ? 'worksheet' : 'book');
  const level = ['beginner', 'standard', 'advanced', 'mixed'].includes(src.level) ? src.level : 'standard';
  const language = src.language === 'ko' ? 'ko' : 'en';
  const theme = ['classic', 'playful', 'modern', 'editorial', 'salt'].includes(src.theme) ? src.theme : 'classic';
  const title = String(src.title || '').trim().slice(0, 120) ||
    ((chapter.title || (mode === 'problem_set' ? 'Problem Set' : 'Workbook')) + (mode === 'problem_set' ? ' Problem Set' : ' Workbook'));

  if (mode === 'problem_set') {
    const rawTypes = Array.isArray(src.problemTypes) && src.problemTypes.length
      ? src.problemTypes
      : ['basic', 'intermediate'];
    const mappedTypes = Array.from(new Set(
      rawTypes.map((t) => PROBLEM_TYPE_MAP[String(t || '').trim().toLowerCase()]).filter(Boolean)
    ));
    const types = mappedTypes.length ? mappedTypes : ['basic', 'intermediate'];
    const requestedTotal = Math.round(Number(src.totalCount || src.questionCount || 30));
    if (!Number.isFinite(requestedTotal) || requestedTotal < 1 || requestedTotal > MAX_PROBLEM_SET_TOTAL) {
      const err = new Error('문제집 총 문항 수는 1~' + MAX_PROBLEM_SET_TOTAL + '개 사이로 입력해 주세요.');
      err.statusCode = 400;
      throw err;
    }
    const list = Array.isArray(chapters) && chapters.length ? chapters : [chapter];
    const chapterCounts = {};
    const perChapterBase = Math.floor(requestedTotal / list.length);
    let chapterRem = requestedTotal % list.length;
    const sumCounts = {};
    SECTION_ORDER.forEach((k) => { sumCounts[k] = 0; });
    list.forEach((ch) => {
      const chTotal = perChapterBase + (chapterRem > 0 ? 1 : 0);
      if (chapterRem > 0) chapterRem -= 1;
      const dist = distributeCounts(chTotal, types);
      chapterCounts[ch.id] = dist;
      SECTION_ORDER.forEach((k) => { sumCounts[k] += dist[k]; });
    });
    const actualTotal = SECTION_ORDER.reduce((acc, k) => acc + sumCounts[k], 0);
    return {
      mode,
      headerStyle,
      title,
      level,
      language,
      theme,
      problemTypes: types,
      counts: sumCounts,
      chapterCounts,
      examples: 0,
      total: actualTotal
    };
  }

  const countsIn = src.counts || {};
  const includeIn = src.include || {};
  const counts = {};
  let total = 0;
  SECTION_ORDER.forEach((key) => {
    const fallback = DEFAULT_COUNTS[key];
    const n = countsIn[key] == null ? fallback : clampCount(countsIn[key]);
    const on = includeIn[key] !== false && includeIn[key] !== 0 && includeIn[key] !== '0';
    counts[key] = on ? n : 0;
    total += counts[key];
  });
  if (total > MAX_TOTAL) {
    const err = new Error('문항 수는 챕터마다 ' + MAX_TOTAL + '개까지입니다. 섹션 수를 줄여 주세요.');
    err.statusCode = 400;
    throw err;
  }
  if (total < 1) {
    const err = new Error('연습 문항을 1개 이상 켜 주세요.');
    err.statusCode = 400;
    throw err;
  }
  const examples = src.include && src.include.examples === false ? 0 : 4;
  return { mode, headerStyle, title, level, language, theme, counts, examples, total };
}

function levelNote(level, chapter) {
  let note;
  if (level === 'beginner') note = 'Use small whole numbers, usually 1 through 20, and one clear step beyond the definition.';
  else if (level === 'advanced') note = 'Use multi-step items, integers, and numbers into the hundreds when the chapter allows.';
  else if (level === 'mixed') note = 'Mix beginner, standard, and advanced items smoothly across the set, moving from straightforward drills to multi-step challenges.';
  else note = 'Use typical grade-appropriate numbers and a steady rise from basic to advanced.';
  if (chapter && chapter.id === 'pa-c03') {
    note += ' On the decimals chapter, number-line items use tenths such as 0.4 and 0.7, with step 0.1. Do not replace those items with whole-number arithmetic.';
  }
  if (visuals.need(chapter) === 'none') return note;
  return note + ' Where this chapter uses a figure, it appears on the explanation and on a problem only when the picture is how the student sees that idea. Harder problems leave the figure out.';
}

function languageNote(language) {
  if (language === 'ko') return 'Write explanations, prompts, steps, and mistakes in Korean. Keep mathematical notation in LaTeX.';
  return 'Write explanations, prompts, steps, and mistakes in English.';
}

async function realAsk(userPrompt, maxTokens) {
  if (!isClaudeConfigured()) {
    const err = new Error('Claude is not configured (set ANTHROPIC_API_KEY).');
    err.statusCode = 503;
    throw err;
  }
  const result = await askGemini(userPrompt, {
    provider: 'claude',
    noGeminiFallback: true,
    systemInstruction: SYSTEM,
    temperature: 0.4,
    maxOutputTokens: maxTokens || 8000,
    responseMimeType: 'application/json',
    jsonThinking: 'off',
    model: claudeModel()
  });
  const text = (result && (result.answer || result.text)) || result;
  const parsed = extractJson(text);
  if (!parsed || typeof parsed !== 'object') {
    const err = new Error('AI 응답이 깨졌습니다.');
    err.statusCode = 502;
    throw err;
  }
  return parsed;
}

async function askJson(userPrompt, maxTokens) {
  const fn = askOverride || realAsk;
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await fn(userPrompt, maxTokens);
    } catch (e) {
      last = e;
      if (e.statusCode === 503) throw e;
    }
  }
  throw last;
}

function setAskForTests(fn) { askOverride = fn; }

function touch(job, patch) {
  Object.assign(job, patch || {});
  job.updatedAt = new Date().toISOString();
}

function pruneJobs() {
  if (jobs.size <= MAX_JOBS) return;
  const list = Array.from(jobs.values()).sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)));
  while (jobs.size > MAX_JOBS && list.length) {
    const old = list.shift();
    if (old && old.status !== 'running') jobs.delete(old.id);
  }
}

async function ensureSchema() {
  if (!isOpsDbEnabled()) return;
  if (!schemaReady) {
    schemaReady = (async () => {
      await query(
        'CREATE TABLE IF NOT EXISTS ' + table('math_chapters') + ' (' +
        'id TEXT PRIMARY KEY, curriculum_id TEXT NOT NULL, sort_order INT NOT NULL DEFAULT 0, payload JSONB NOT NULL)'
      );
      await query(
        'CREATE TABLE IF NOT EXISTS ' + table('math_workbooks') + ' (' +
        'id TEXT PRIMARY KEY, teacher_id TEXT NOT NULL DEFAULT \'\', chapter_id TEXT NOT NULL DEFAULT \'\',' +
        'title TEXT NOT NULL DEFAULT \'\', status TEXT NOT NULL DEFAULT \'running\',' +
        'progress JSONB, options JSONB, document JSONB, error TEXT,' +
        'created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now())'
      );
      await query(
        'CREATE INDEX IF NOT EXISTS sm_math_workbooks_teacher_idx ON ' +
        table('math_workbooks') + ' (teacher_id, updated_at DESC)'
      );
      for (const chapter of listChapters()) {
        await query(
          'INSERT INTO ' + table('math_chapters') + ' (id, curriculum_id, sort_order, payload) VALUES ($1,$2,$3,$4::jsonb) ' +
          'ON CONFLICT (id) DO UPDATE SET curriculum_id = EXCLUDED.curriculum_id, sort_order = EXCLUDED.sort_order, payload = EXCLUDED.payload',
          [chapter.id, chapter.curriculumId, chapter.number, JSON.stringify(chapter)]
        );
      }
    })().catch((e) => {
      schemaReady = null;
      console.warn('math workbook schema', e.message);
    });
  }
  await schemaReady;
}

async function persistJob(job) {
  if (!job || removedJobs.has(job.id) || !isOpsDbEnabled()) return;
  try {
    await ensureSchema();
    if (removedJobs.has(job.id)) return;
    await query(
      'INSERT INTO ' + table('math_workbooks') +
      ' (id, teacher_id, chapter_id, title, status, progress, options, document, error, created_at, updated_at) ' +
      'VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10::timestamptz,$11::timestamptz) ' +
      'ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, progress = EXCLUDED.progress, ' +
      'options = EXCLUDED.options, document = EXCLUDED.document, error = EXCLUDED.error, title = EXCLUDED.title, ' +
      'updated_at = EXCLUDED.updated_at',
      [
        job.id,
        job.ownerKey || '',
        (job.chapter && job.chapter.id) || '',
        job.title || '',
        job.status || 'running',
        JSON.stringify(job.progress || null),
        JSON.stringify(job.options || null),
        JSON.stringify(job.document || null),
        job.error || null,
        job.createdAt,
        job.updatedAt
      ]
    );
    if (removedJobs.has(job.id)) {
      await query('DELETE FROM ' + table('math_workbooks') + ' WHERE id = $1', [job.id]);
    }
  } catch (e) {
    console.warn('math workbook persist', job.id, e.message);
  }
}

function bucket(job) {
  return job.part || job.document;
}

function allQuestions(doc) {
  if (doc && Array.isArray(doc.parts) && doc.parts.length) {
    return doc.parts.reduce(function (acc, part) { return acc.concat(part.questions || []); }, []);
  }
  return (doc && doc.questions) || [];
}

function collectWarnings(doc) {
  const out = ((doc && doc.warnings) || []).slice();
  ((doc && doc.parts) || []).forEach(function (part) {
    const name = part.chapter && part.chapter.title;
    (part.warnings || []).forEach(function (w) { out.push(name ? name + ': ' + w : w); });
  });
  return out;
}

function statsOf(doc) {
  const questions = allQuestions(doc);
  const stats = { verified: 0, needsReview: 0, failed: 0, included: 0, total: questions.length };
  questions.forEach((q) => {
    const st = q.verification && q.verification.status;
    if (st === 'verified') stats.verified += 1;
    else if (st === 'failed') stats.failed += 1;
    else stats.needsReview += 1;
    if (st !== 'failed') stats.included += 1;
  });
  return stats;
}

function renderAnyFigure(figure, contextText) {
  return renderFigureSvg(figure) || visuals.renderVisualSvg(figure, contextText);
}

function withFigureSvg(item) {
  if (!item || !item.figure) return item;
  const svg = renderAnyFigure(item.figure, item.prompt);
  if (!svg) return item;
  return Object.assign({}, item, { figureSvg: svg });
}

function publicJob(job) {
  if (!job) return null;
  const doc = job.document || {};
  return {
    id: job.id,
    status: job.status,
    progress: job.progress || null,
    error: job.error || null,
    title: job.title,
    mode: doc.mode || (job.options && job.options.mode) || 'workbook',
    headerStyle: doc.headerStyle || (job.options && job.options.headerStyle) || 'book',
    chapter: job.chapter || null,
    chapters: job.chapters || (job.chapter ? [job.chapter] : []),
    options: job.options || null,
    warnings: collectWarnings(doc),
    stagesDone: doc.stagesDone || [],
    introduction: doc.introduction || '',
    objectives: doc.objectives || [],
    concepts: doc.concepts || [],
    definitions: doc.definitions || [],
    rules: doc.rules || [],
    examples: (doc.examples || []).map(withFigureSvg),
    questions: allQuestions(doc).map(withFigureSvg),
    parts: (doc.parts || []).map((part) => ({
      chapter: part.chapter || null,
      introduction: part.introduction || '',
      concepts: part.concepts || []
    })),
    stats: statsOf(doc),
    layout: doc.layout || { note: '', flow: [], summary: '각 섹션이 새 페이지에서 시작합니다.' },
    createdAt: job.createdAt,
    updatedAt: job.updatedAt
  };
}

function summaryJob(job) {
  const pub = publicJob(job);
  return {
    id: pub.id,
    status: pub.status,
    title: pub.title,
    chapter: pub.chapter,
    stats: pub.stats,
    progress: pub.progress,
    error: pub.error,
    createdAt: pub.createdAt,
    updatedAt: pub.updatedAt
  };
}

function strList(value, limit) {
  if (!Array.isArray(value)) return [];
  return value.map((x) => String(x || '').trim()).filter(Boolean).slice(0, limit || 8);
}

function cleanTeach(parsed, chapter) {
  const concepts = Array.isArray(parsed.concepts) ? parsed.concepts : [];
  const definitions = Array.isArray(parsed.definitions) ? parsed.definitions : [];
  const rules = Array.isArray(parsed.rules) ? parsed.rules : [];
  const examples = Array.isArray(parsed.examples) ? parsed.examples : [];
  return {
    introduction: String(parsed.introduction || '').trim().slice(0, 2000),
    concepts: concepts.slice(0, 6).map((c) => ({
      title: String(c.title || '').trim().slice(0, 160),
      body: String(c.body || c.explanation || '').trim().slice(0, 1200),
      figure: c.figure || null
    })).filter((c) => c.title && c.body),
    definitions: definitions.slice(0, 10).map((d) => ({
      term: String(d.term || '').trim().slice(0, 120),
      meaning: String(d.meaning || d.definition || '').trim().slice(0, 500)
    })).filter((d) => d.term && d.meaning),
    rules: rules.slice(0, 8).map((r) => ({
      name: String(r.name || '').trim().slice(0, 160),
      formula: String(r.formula || '').trim().slice(0, 400),
      note: String(r.note || '').trim().slice(0, 400)
    })).filter((r) => r.name && r.formula),
    examples: examples.slice(0, 6).map((ex) => ({
      prompt: String(ex.prompt || '').trim().slice(0, 800),
      steps: strList(ex.steps, 8),
      answer: String(ex.answer || '').trim().slice(0, 200),
      expression: String(ex.expression || '').trim().slice(0, 200),
      figure: ex.figure || null
    })).filter((ex) => ex.prompt && ex.answer),
    objectiveIds: (chapter.objectives || []).map((o) => o.id)
  };
}

function cleanQuestion(raw, section, chapter) {
  const ids = new Set((chapter.objectives || []).map((o) => o.id));
  const objectiveId = ids.has(raw.objectiveId) ? raw.objectiveId : (chapter.objectives[0] && chapter.objectives[0].id) || '';
  const prompt = String(raw.prompt || raw.question || '').trim().slice(0, 900);
  const answer = String(raw.answer || '').trim().slice(0, 200);
  if (!prompt || !answer) return null;
  return {
    id: newId('mq'),
    section: section,
    chapterId: chapter.id,
    chapterNumber: chapter.number,
    chapterTitle: chapter.title,
    objectiveId: objectiveId,
    type: String(raw.type || 'computation').slice(0, 40),
    prompt: prompt,
    hint: String(raw.hint || '').trim().slice(0, 300),
    expression: String(raw.expression || raw.equation || '').trim().slice(0, 240),
    figure: raw.figure || null,
    answer: answer,
    steps: strList(raw.steps, 8),
    mistakes: strList(raw.mistakes || raw.commonMistakes, 4)
  };
}

function chapterBrief(chapter) {
  return {
    id: chapter.id,
    number: chapter.number,
    title: chapter.title,
    unitTitle: chapter.unitTitle,
    description: chapter.description,
    checkMode: chapter.checkMode,
    prerequisites: chapter.prerequisites,
    objectives: chapter.objectives
  };
}

function checkModeNote(mode) {
  if (mode === 'equation') return 'Every practice item is a one-variable linear equation. expression must contain = and the variable x.';
  if (mode === 'expression') {
    return 'Evaluate items use a fully numeric expression after the value is substituted, and a numeric answer. Simplify items use x in the expression, and the answer is the simplified form such as 5x+3, 2x, or 7.';
  }
  if (mode === 'pair') return 'Every item is an ordered pair. expression is two numeric parts separated by a comma, such as "2+1, 5-2". The answer is "3, 3".';
  if (mode === 'quadratic') {
    return 'Every item is one polynomial identity of degree at most 2 in x. expression and answer are two forms of the same polynomial, such as "(x+2)(x+3)" and "x^2+5x+6". Use ^ for powers. No y, and no degree higher than 2.';
  }
  if (mode === 'quad') {
    return 'Every item is one quadratic equation in x with rational roots. expression contains =. List both roots in the answer, separated by a comma, such as "2, 5". A double root is a single number, such as "3".';
  }
  if (mode === 'radical') {
    return 'Every item simplifies square roots. expression uses sqrt(n), a product, a quotient, or a sum of like radicals. The answer is simplified, such as 2*sqrt(3), 3*sqrt(2), or 5. Do not use variables.';
  }
  if (mode === 'system') {
    return 'Every item is a system of two linear equations in x and y. Join the equations with a semicolon, such as "2x+y=7; x-y=2". The answer is the pair x, y, such as "3, 1".';
  }
  if (mode === 'vertex') {
    return 'Vertex items are an ordered pair. expression has two numeric parts separated by a comma, such as "-(-4)/(2*1), 1-(-4)^2/(4*1)", and the answer is "2, -3". Evaluation items substitute the number first and use a numeric expression with no variables.';
  }
  if (mode === 'mixed') return 'Use a comma pair for a point, sqrt(n) for a perfect-square root, or a numeric or linear expression. Omit expression only for a diagram-only item.';
  if (mode === 'roots') return 'Every item is a polynomial equation in x of degree 3 or 4 with rational roots. expression contains =0. List every root, repeating a repeated root, such as "1, 2, 2".';
  if (mode === 'rational') return 'Simplify items use a rational expression that cancels to a polynomial, such as "(x^2-1)/(x-1)" with answer "x+1". Hole items start with hole: and the answer is the excluded value, such as "hole:(x^2-1)/(x-1)" with answer "1". Asymptote items start with asymp: and the answer is the horizontal asymptote, such as "asymp:(2*x+1)/(x-3)" with answer "2".';
  if (mode === 'exponential') return 'Evaluate items are numeric powers such as "100*2^3". Solve items are "2^x=32" with a rational answer. The base is a positive integer.';
  if (mode === 'log') return 'Use log(base, argument). Evaluate "log(2,8)" as 3. Solve "log(2,x)=5" as 32. Bases are positive integers other than 1, and the value is an exact small rational.';
  if (mode === 'trig_right') return 'Right-triangle trig items use exact ratios or special triangles (30-60-90, 45-45-90, Pythagorean triples). For side ratios use simplified fractions like "3/5" or "sqrt(3)/2" with matching expression (e.g. "3/5", "6*sqrt(2)", "sin(30deg)"). No decimal approximations.';
  if (mode === 'radian') return 'Degree-to-radian items use "rad:150" with answer "5*pi/6". Radian-to-degree items use "deg:5*pi/6" with answer "150". Coterminal items in [0, 360) use "coterm:-60" with answer "300". Reference angle items use "ref:210" with answer "30".';
  if (mode === 'trig') return 'Every item is sin, cos, or tan of a special angle. Use radians with pi, such as "sin(pi/6)", or degrees with deg, such as "sin(30deg)". The answer is an exact value such as 1/2, sqrt(2)/2, or sqrt(3).';
  if (mode === 'wave') return 'Amplitude items are "amp:3*sin(2*x)" with answer "3". Period items are "period:sin(2*x)" with answer "pi". Shift items are "shift:sin(x-pi/6)" with answer "pi/6". Midline items are "midline:3*sin(2*x)+4" with answer "4". Triangle-law items use special angles with exact numeric or radical expression and answer.';
  if (mode === 'trigeq') return 'Every item is sin(x), cos(x), or tan(x) equal to an exact special value. List every solution on [0, 2pi), such as "sin(x)=1/2" with answer "pi/6, 5*pi/6".';
  if (mode === 'conic') return 'Equation items are two forms of the same circle, ellipse, or hyperbola, such as "(x-1)^2+(y+2)^2=9" with answer "x^2+y^2-2*x+4*y-4=0". Radius items are "radius:(x-1)^2+(y+2)^2=9" with answer "3". Center items are "center:(x-1)^2+(y+2)^2=9" with answer "1, -2".';
  if (mode === 'limit') return 'Use lim(target, expression). A finite target is "lim(2,(x^2-4)/(x-2))" with answer "4". Infinity is "lim(inf,(2*x+1)/(x-3))" with answer "2". One-sided infinite limits use "lim(1+,(1)/(x-1))" with answer "inf" or "-inf". The expression is a rational function.';
  if (mode === 'deriv') return 'Derivative items are "deriv(x^3-2*x+1)" with answer "3*x^2-2". Also allowed: products and powers of linear polynomials, sin, cos, exp, and ln of a linear argument, such as "deriv(sin(2*x))" with answer "2*cos(2*x)". Slope at a point is "derivAt(2,x^2)" with answer "4". A tangent line is "tangent(2,x^2)" with answer "4*x-4".';
  if (mode === 'crit') return 'Critical points are "crit(x^2-4*x)" with answer "2". A maximum value on a closed interval is "maxOn(0,3,4*x-x^2)" with answer "4". The expression is a polynomial.';
  if (mode === 'integral') return 'Antiderivatives are "int(3*x^2)" with answer "x^3" and no constant added. Definite integrals are "defint(0,2,3*x^2)" with answer "8". The integrand is a polynomial and the bounds are rational numbers.';
  return 'Every practice item needs a numeric expression with no variables. A perfect-square root is sqrt(25). For a circle, write 3.14 for pi.';
}

async function stageOutline(job) {
  const doc = bucket(job);
  const chapter = job.chapter;
  const parsed = await askJson([
    'Design the teaching sequence for this chapter. Do not write the practice set yet.',
    languageNote(job.options.language),
    levelNote(job.options.level),
    JSON.stringify(chapterBrief(chapter)),
    'Return JSON: {"introduction":"","lessons":[{"title":"","objectiveIds":[],"beats":[]}]}',
    'introduction is 2 to 4 sentences. lessons has 3 to 5 items. beats are short teaching moves.'
  ].join('\n\n'), 2500);
  const lessons = Array.isArray(parsed.lessons) ? parsed.lessons.slice(0, 6) : [];
  doc.introduction = String(parsed.introduction || '').trim().slice(0, 2000);
  doc.lessons = lessons.map((lesson) => ({
    title: String(lesson.title || '').trim().slice(0, 160),
    objectiveIds: strList(lesson.objectiveIds, 6),
    beats: strList(lesson.beats, 6)
  })).filter((lesson) => lesson.title);
  doc.stagesDone = ['outline'];
  clearRetries(job);
}

function figureFirstExamples(job) {
  return visuals.requiresFigure(job.chapter, 'example') && !isGeometryChapter(job.chapter) && !isChecked(job.chapter);
}

async function askFigureSpecs(job, role, count, avoid) {
  const parsed = await askJson([
    'Choose ' + count + ' different figures for ' + role + ' items in this chapter.',
    'Return figure specs only. Do not write a prompt, steps, answer, or expression.',
    languageNote(job.options.language),
    levelNote(job.options.level, job.chapter),
    'Chapter: ' + JSON.stringify(chapterBrief(job.chapter)),
    visuals.guide(job.chapter),
    visuals.requirement(job.chapter, role),
    'Do not use ask "show". Do not use proportion or change.',
    avoid.length ? ('Do not repeat these figures: ' + JSON.stringify(avoid.slice(-8))) : '',
    'Return {"figures":[{}]} with exactly ' + count + ' figures.'
  ].filter(Boolean).join('\n\n'), 2500);
  return Array.isArray(parsed.figures) ? parsed.figures : [];
}

function itemFromFigure(spec, job, role) {
  const figure = visuals.normalize(spec, job.chapter, role);
  if (!figure || figure.ask === 'show') return null;
  const built = visuals.questionFromFigure(figure, job.options.language);
  if (!built) return null;
  const item = {
    prompt: built.prompt,
    steps: built.steps,
    answer: built.answer,
    expression: built.expression,
    figure: figure,
    section: role,
    hint: role === 'guided' ? String((built.steps || [])[0] || '') : '',
    type: 'computation',
    objectiveId: (job.chapter.objectives && job.chapter.objectives[0] && job.chapter.objectives[0].id) || ''
  };
  const fitted = fitVisual(item, job.chapter, role);
  if (!fitted) return null;
  const verification = fitted.expression ? verifyQuestion(fitted) : { status: 'needs_review', reason: role };
  if (verification.status === 'failed') return null;
  return Object.assign({}, item, fitted, { verification: verification });
}

async function stageTeach(job) {
  const doc = bucket(job);
  const fromFigure = figureFirstExamples(job);
  const parsed = await askJson([
    'Write the instructional pages for this chapter.',
    languageNote(job.options.language),
    levelNote(job.options.level, job.chapter),
    'Chapter: ' + JSON.stringify(chapterBrief(job.chapter)),
    'Sequence: ' + JSON.stringify(doc.lessons || []),
    fromFigure
      ? 'Return JSON with introduction, concepts (3 to 5), definitions (4 to 8), rules (3 to 6). Do not write examples.'
      : 'Return JSON with introduction, concepts (3 to 5), definitions (4 to 8), rules (3 to 6), examples (' + job.options.examples + ').',
    figureGuide(job.chapter),
    fromFigure ? '' : visuals.guide(job.chapter),
    fromFigure ? '' : visuals.requirement(job.chapter, 'example'),
    'Each concept has title, body, and figure when the figure rules ask for one.',
    fromFigure ? '' : 'Each example has prompt, steps (array of why-this-step strings), answer, expression, and figure when the figure rules ask for one.',
    fromFigure
      ? 'Schema: {"introduction":"","concepts":[{"title":"","body":"","figure":{}}],"definitions":[{"term":"","meaning":""}],"rules":[{"name":"","formula":"","note":""}]}'
      : 'Schema: {"introduction":"","concepts":[{"title":"","body":"","figure":{}}],"definitions":[{"term":"","meaning":""}],"rules":[{"name":"","formula":"","note":""}],"examples":[{"prompt":"","steps":[],"answer":"","expression":"","figure":{}}]}'
  ].filter(Boolean).join('\n\n'), 9000);
  const teach = cleanTeach(parsed, job.chapter);
  if (!teach.concepts.length || (!fromFigure && !teach.examples.length)) {
    const err = new Error('수업 본문이 비어 있습니다. 다시 생성해 주세요.');
    err.statusCode = 502;
    throw err;
  }
  doc.introduction = teach.introduction || doc.introduction;
  doc.lessonFigures = visuals.lessonFigures(job.chapter, job.options.language);
  doc.concepts = teach.concepts.map((c) => ({
    title: c.title,
    body: c.body,
    figure: visuals.conceptFigure(c.figure, job.chapter, c.body, job.options.language)
  }));
  doc.definitions = teach.definitions;
  doc.rules = teach.rules;
  function takeExamples(rawList) {
    return rawList.map((ex) => {
      if (isGeometryChapter(job.chapter) || isChecked(job.chapter)) {
        const verification = ex.expression ? verifyQuestion(ex) : { status: 'needs_review', reason: 'example' };
        if (verification.status !== 'verified') return null;
        const figure = isGeometryChapter(job.chapter) ? figureForExample(ex, job.chapter) : null;
        if (figure === false) return null;
        return {
          prompt: ex.prompt,
          steps: ex.steps,
          answer: ex.answer,
          expression: ex.expression || '',
          figure: figure,
          verification: verification
        };
      }
      const fitted = fitVisual(ex, job.chapter, 'example');
      if (!fitted) return null;
      const verification = fitted.expression ? verifyQuestion(fitted) : { status: 'needs_review', reason: 'example' };
      if (verification.status === 'failed') return null;
      return {
        prompt: fitted.prompt,
        steps: fitted.steps,
        answer: fitted.answer,
        expression: fitted.expression || '',
        figure: fitted.figure,
        verification: verification
      };
    }).filter(Boolean);
  }
  const wanted = job.options.examples || 0;
  let pool = fromFigure ? [] : takeExamples(teach.examples);
  let exampleTries = 0;
  while (pool.length < wanted && exampleTries < 3) {
    exampleTries += 1;
    const need = wanted - pool.length;
    if (fromFigure) {
      const specs = await askFigureSpecs(job, 'example', need, pool.map((ex) => ex.figure));
      specs.forEach((spec) => {
        if (pool.length >= wanted) return;
        const item = itemFromFigure(spec, job, 'example');
        if (!item) return;
        if (pool.some((have) => have.prompt === item.prompt)) return;
        pool.push({
          prompt: item.prompt,
          steps: item.steps,
          answer: item.answer,
          expression: item.expression || '',
          figure: item.figure,
          verification: item.verification
        });
      });
      continue;
    }
    const more = await askJson([
      'Write ' + need + ' more worked examples for this chapter.',
      languageNote(job.options.language),
      levelNote(job.options.level, job.chapter),
      'Chapter: ' + JSON.stringify(chapterBrief(job.chapter)),
      figureGuide(job.chapter),
      visuals.guide(job.chapter),
      visuals.requirement(job.chapter, 'example'),
      pool.length ? ('Do not repeat these prompts: ' + JSON.stringify(pool.map((ex) => ex.prompt).slice(-6))) : '',
      'Each example has prompt, steps (array), answer, expression, and figure.',
      'Return {"examples":[{"prompt":"","steps":[],"answer":"","expression":"","figure":{}}]} with exactly ' + need + ' examples.'
    ].filter(Boolean).join('\n\n'), 5000);
    const extra = takeExamples(Array.isArray(more.examples) ? more.examples : []);
    extra.forEach((ex) => {
      if (pool.length >= wanted) return;
      if (pool.some((have) => have.prompt === ex.prompt)) return;
      pool.push(ex);
    });
  }
  doc.examples = fillDecimalItems(job, 'example', fillPieItems(job, 'example', pool, wanted), wanted);
  if (!doc.examples.length && wanted > 0) {
    const err = new Error('예제 검산을 통과한 항목이 없습니다. 다시 생성해 주세요.');
    err.statusCode = 502;
    throw err;
  }
  if (wanted >= 3 && doc.examples.length < 3) {
    doc.warnings = doc.warnings || [];
    doc.warnings.push('예제가 ' + doc.examples.length + '/' + wanted + '개입니다. 그림이 문제와 맞는 예제를 더 만들지 못했습니다.');
  }
  doc.stagesDone = ['outline', 'teach'];
  clearRetries(job);
}

async function fetchBatch(job, section, need, already) {
  if (section === 'guided' && figureFirstExamples(job)) {
    const specs = await askFigureSpecs(job, 'guided', need, []);
    return specs.map((spec) => {
      const item = itemFromFigure(spec, job, 'guided');
      if (!item) return null;
      if (already.some((stem) => String(stem).toLowerCase() === item.prompt.toLowerCase())) return null;
      return cleanQuestion(item, section, job.chapter);
    }).filter(Boolean);
  }
  const slot = visuals.figureSlot(job.chapter, section);
  const parsed = await askJson([
    'Write ' + need + ' ' + section + ' practice questions for this chapter.',
    languageNote(job.options.language),
    levelNote(job.options.level, job.chapter),
    checkModeNote(job.chapter.checkMode),
    isGeometryChapter(job.chapter) ? figureGuide(job.chapter) : '',
    slot === 'teach' ? visuals.guide(job.chapter) : '',
    visuals.requirement(job.chapter, section),
    'Chapter: ' + JSON.stringify(chapterBrief(job.chapter)),
    'Rules already taught: ' + JSON.stringify((bucket(job).rules || []).map((r) => r.name)),
    already.length ? ('Do not repeat these stems: ' + JSON.stringify(already.slice(-12))) : '',
    'Each question: section "' + section + '", objectiveId, type, prompt, expression, answer, figure, steps (2 or more), mistakes (1 or 2).',
    section === 'guided' ? 'Include a short hint.' : 'Leave hint empty.',
    'Return {"questions":[...]} with exactly ' + need + ' questions.'
  ].filter(Boolean).join('\n\n'), 9000);
  const rows = Array.isArray(parsed.questions) ? parsed.questions : [];
  return rows.map((row) => {
    // Optional ratio pictures in basic practice use the same authoring path as
    // examples and guided items. Do this at generation, never on a saved edit.
    if (slot === 'teach' && job.chapter.id === 'pa-c04' && row.figure) {
      const figure = visuals.normalize(row.figure, job.chapter, section, row.prompt);
      if (figure && figure.kind === 'ratio') {
        const check = visuals.audit({ ...row, figure });
        // Use the nouns and artwork of one renderable spec, even if the draft
        // used unsupported objects. Never substitute shapes in saved prose.
        if (check.ok || check.reason === 'ratio_nouns') {
          const item = itemFromFigure(figure, job, section);
          if (item) return cleanQuestion({ ...item, objectiveId: row.objectiveId }, section, job.chapter);
        }
      }
    }
    return cleanQuestion(row, section, job.chapter);
  }).filter(Boolean);
}

async function stagePractice(job) {
  const doc = bucket(job);
  const done = new Set(doc.sectionsDone || []);
  const seen = new Set((doc.questions || []).map((q) => q.prompt.toLowerCase()));
  const chapterCounts = (job.options.chapterCounts && job.options.chapterCounts[job.chapter.id]) || job.options.counts;
  for (const section of SECTION_ORDER) {
    if (job.status === 'cancelled') return;
    const need = chapterCounts[section] || 0;
    if (!need || done.has(section)) continue;
    touch(job, {
      progress: {
        message: (job.chapter.title || '') + ' · ' + section + ' 문항 생성 중… (' + need + '문항)',
        pct: Math.min(96, (job._pctBase || 30) + done.size * 4),
        section: section
      }
    });
    await persistJob(job);
    let got = [];
    let guard = 0;
    const baseTries = (isGeometryChapter(job.chapter) || isChecked(job.chapter)) ? 6 : 4;
    const tries = Math.max(baseTries, Math.ceil(need / BATCH) + 3);
    while (got.length < need && guard < tries) {
      guard += 1;
      const batchNeed = Math.min(BATCH, need - got.length);
      const rows = await fetchBatch(job, section, batchNeed, Array.from(seen));
      if (job.status === 'cancelled') return;
      rows.forEach((row) => {
        const key = row.prompt.toLowerCase();
        if (seen.has(key) || got.length >= need) return;
        if (!keepQuestion(row, job.chapter, job.options.language)) return;
        seen.add(key);
        got.push(row);
      });
    }
    if (section === 'guided') {
      const filled = fillDecimalItems(job, 'guided', fillPieItems(job, 'guided', got, need), need);
      filled.slice(got.length).forEach((row) => seen.add(String(row.prompt || '').toLowerCase()));
      got = filled;
    }
    if (got.length < need) {
      doc.warnings = doc.warnings || [];
      doc.warnings.push(section + ' 문항이 ' + got.length + '/' + need + '개입니다.');
    }
    doc.questions = (doc.questions || []).concat(got);
    doc.sectionsDone = (doc.sectionsDone || []).concat([section]);
    done.add(section);
    clearRetries(job);
    await persistJob(job);
  }
  if (job.options.mode !== 'problem_set') {
    await topUpShortPage(job);
  }
  doc.stagesDone = ['outline', 'teach', 'practice'];
}

function extraProblemsForPage(page, limits) {
  const lim = limits || {};
  const cap = Math.max(0, Math.min(
    lim.maxAdd == null ? PAGE_TOP_UP : lim.maxAdd,
    lim.sectionRoom == null ? PAGE_TOP_UP : lim.sectionRoom,
    lim.totalRoom == null ? PAGE_TOP_UP : lim.totalRoom
  ));
  if (!page || cap < 1) return 0;
  const space = page.topUp || page;
  const fill = Number(space.fill) || 0;
  const problems = Number(page.problems) || 0;
  const room = Number(space.room) || 0;
  const avg = Number(space.avg) || 0;
  const perRow = page.perRow === 2 ? 2 : 1;
  if (fill >= 0.78 || problems >= 6) return 0;
  if (!(avg >= 40) || room < avg * 1.15) return 0;
  return Math.min(cap, Math.floor(room / (avg * 1.15)) * perRow);
}

function lastPracticeSection(part) {
  const have = new Set((part.questions || []).map((q) => q.section));
  for (let i = SECTION_ORDER.length - 1; i >= 0; i -= 1) {
    if (have.has(SECTION_ORDER[i])) return SECTION_ORDER[i];
  }
  return '';
}

async function prepareWorkbookPrint(page, html) {
  await page.emulateMediaType('print');
  await page.setContent(html, { waitUntil: 'load', timeout: 90000 });
  await page.evaluate(async () => {
    if (window.packWorkbookPages) await window.packWorkbookPages();
  });
}

async function measurePracticePages(html) {
  const { launchChromium } = require('./chromiumLaunch');
  const browser = await launchChromium({
    defaultViewport: { width: 794, height: 1123 }
  });
  try {
    const page = await browser.newPage();
    await prepareWorkbookPrint(page, html);
    const report = await page.evaluate(function () {
      return window.workbookPageReport ? window.workbookPageReport() : [];
    });
    return Array.isArray(report) ? report : [];
  } finally {
    await browser.close().catch(function () {});
  }
}

async function topUpShortPage(job) {
  const part = bucket(job);
  const questions = part.questions || [];
  if (questions.length < 12) return;
  const section = lastPracticeSection(part);
  if (!section) return;
  const sectionHave = questions.filter((q) => q.section === section).length;
  const limits = {
    maxAdd: PAGE_TOP_UP,
    sectionRoom: Math.max(0, MAX_SECTION - sectionHave),
    totalRoom: Math.max(0, MAX_TOTAL - questions.length)
  };
  if (limits.sectionRoom < 1 || limits.totalRoom < 1) return;
  // Some curricula defer verification until the next generation stage. Measure
  // exactly what would print, without changing or filtering the saved questions.
  const printable = questions.map(q => q.verification ? q : settleQuestion(q, job.chapter, job.options.language));
  const measure = (extra = []) => measurePracticePages(renderWorkbookHtml({
    title: job.title, language: job.options.language, theme: job.options.theme,
    layout: (job.document && job.document.layout) || {},
    parts: [{ ...part, questions: printable.concat(extra) }]
  }));
  let pages = [];
  try {
    pages = await measure();
  } catch (e) {
    return;
  }
  const need = extraProblemsForPage(pages[pages.length - 1], limits);
  if (!need) return;
  const seen = new Set(questions.map((q) => String(q.prompt || '').toLowerCase()));
  let rows = [];
  try {
    rows = await fetchBatch(job, section, need, Array.from(seen));
  } catch (e) {
    part.warnings = part.warnings || [];
    part.warnings.push('마지막 페이지를 채울 문항을 더 만들지 못했습니다.');
    return;
  }
  const candidates = [];
  rows.forEach((row) => {
    const key = String(row.prompt || '').toLowerCase();
    if (!key || seen.has(key) || candidates.length >= need) return;
    const checked = settleQuestion(row, job.chapter, job.options.language);
    if (checked.verification.status === 'failed') return;
    seen.add(key);
    candidates.push(checked);
  });
  if (!candidates.length) {
    part.warnings = part.warnings || [];
    part.warnings.push('마지막 페이지가 짧아서 ' + section + ' 문항을 더 요청했지만 통과한 문항이 없습니다.');
    return;
  }
  // The estimate cannot know the generated stem length or drawing area. Only
  // append extras that actually fit the existing page budget; never remove a
  // requested question. Check prefixes (pairing can change at an odd count).
  try {
    while (candidates.length && job.status !== 'cancelled') {
      const trial = await measure(candidates);
      if (job.status === 'cancelled') return;
      if (trial.length && trial.length <= pages.length) {
        questions.push(...candidates);
        return;
      }
      candidates.pop();
    }
  } catch (e) {
    // Page top-up is optional; a renderer failure leaves the chapter intact.
  }
}

function isChecked(chapter) {
  const id = chapter && chapter.curriculumId;
  return id === 'algebra-2' || id === 'precalculus' || id === 'calculus';
}

function figureForExample(ex, chapter) {
  if (isGeometryChapter(chapter)) {
    const figure = normalizeFigure(ex.figure, chapter);
    const fig = figure && checkFigure({ answer: ex.answer, figure: figure });
    if (!figure || !fig || !fig.ok) return false;
    return figure;
  }
  const mode = visuals.need(chapter);
  if (mode === 'none') return null;
  const figure = visuals.normalize(ex.figure, chapter, 'example');
  if (figure && visuals.pieRestates(figure, ex.prompt)) return null;
  const fig = figure && visuals.check({ answer: ex.answer, figure: figure });
  return figure && fig && fig.ok ? figure : null;
}

function keepQuestion(row, chapter, language) {
  if (!isGeometryChapter(chapter) && !isChecked(chapter) && visuals.need(chapter) === 'none') {
    row.figure = null;
    return true;
  }
  const settled = settleQuestion(row, chapter, language);
  row.prompt = settled.prompt;
  row.steps = settled.steps;
  row.answer = settled.answer;
  row.expression = settled.expression;
  row.figure = settled.figure;
  row.verification = settled.verification;
  return settled.verification.status !== 'failed';
}

function fitVisual(item, chapter, role) {
  const slot = visuals.figureSlot(chapter, role);
  const plain = {
    prompt: item.prompt,
    steps: item.steps,
    answer: item.answer,
    expression: item.expression,
    figure: null
  };
  if (slot === 'off') return plain;
  if (slot === 'plain') {
    if (item.figure && !visuals.standsAlone(item)) return null;
    return plain;
  }
  const figure = visuals.normalize(item.figure, chapter, role === 'example' ? 'example' : 'question', item.prompt);
  const verdict = figure && visuals.audit(Object.assign({}, item, { figure: figure }));
  if (figure && verdict && verdict.ok) {
    return {
      prompt: item.prompt,
      steps: item.steps,
      answer: item.answer,
      expression: item.expression,
      figure: figure
    };
  }
  if (verdict && verdict.reason === 'figure_restates') return plain;
  if (visuals.requiresFigure(chapter, role) && item.figure) return null;
  if (!item.figure || visuals.standsAlone(item)) return plain;
  return null;
}

function settleQuestion(row, chapter, language) {
  const copy = Object.assign({}, row);
  let verification = verifyQuestion(copy);
  if (isChecked(chapter)) {
    copy.figure = null;
    if (verification.status !== 'verified') {
      verification = { status: 'failed', reason: verification.reason || 'unverified', computed: verification.computed || '' };
    }
    copy.verification = verification;
    return copy;
  }
  if (isGeometryChapter(chapter)) {
    const figure = normalizeFigure(copy.figure, chapter);
    copy.figure = figure;
    const fig = figure && checkFigure(copy);
    if (!figure || !fig || !fig.ok || verification.status !== 'verified') {
      verification = {
        status: 'failed',
        reason: (fig && fig.reason) || verification.reason || 'figure',
        computed: (fig && fig.computed) || verification.computed || ''
      };
    }
    copy.verification = verification;
    return copy;
  }
  const mode = visuals.need(chapter);
  if (mode === 'none') {
    copy.figure = null;
    copy.verification = verification;
    return copy;
  }
  const fitted = fitVisual(copy, chapter, copy.section || 'basic');
  if (!fitted) {
    copy.figure = null;
    copy.verification = { status: 'failed', reason: 'figure', computed: '' };
    return copy;
  }
  copy.prompt = fitted.prompt;
  copy.steps = fitted.steps;
  copy.answer = fitted.answer;
  copy.expression = fitted.expression;
  copy.figure = fitted.figure;
  verification = fitted.expression ? verifyQuestion(copy) : { status: 'needs_review', reason: 'example' };
  if (fitted.figure && verification.status === 'failed') {
    verification = { status: 'failed', reason: 'figure', computed: verification.computed || '' };
  }
  copy.verification = verification;
  return copy;
}

function stageVerify(job) {
  const doc = bucket(job);
  const objectives = new Set();
  doc.warnings = (doc.warnings || []).filter((w) => !String(w).startsWith('학습목표'));
  doc.questions = (doc.questions || []).map((q) => {
    const settled = settleQuestion(q, job.chapter, job.options && job.options.language);
    if (q.objectiveId) objectives.add(q.objectiveId);
    return settled;
  });
  (job.chapter.objectives || []).forEach((o) => {
    if (!objectives.has(o.id)) {
      doc.warnings = doc.warnings || [];
      doc.warnings.push('학습목표에 문항이 없습니다: ' + o.text);
    }
  });
  doc.stagesDone = ['outline', 'teach', 'practice', 'verify'];
  clearRetries(job);
}

async function stageFigureReview(job) {
  const doc = bucket(job);
  const notes = await figureReview.reviewPart(doc, job.chapter, job.options && job.options.language, askJson);
  if (job.status === 'cancelled') return;
  if (notes.length) doc.warnings = (doc.warnings || []).concat(notes);
  const done = doc.stagesDone || [];
  if (done.indexOf('figures') < 0) doc.stagesDone = done.concat(['figures']);
}

const AUTO_RETRY_LIMIT = 4;

function clearRetries(job) {
  job.autoRetries = 0;
  if (job.document) job.document.autoRetries = 0;
}

function retryCount(job) {
  const n = Number(job.autoRetries != null ? job.autoRetries : (job.document && job.document.autoRetries));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function noteRetry(job, n) {
  job.autoRetries = n;
  if (job.document) job.document.autoRetries = n;
}

function friendlyFail(err) {
  const msg = String(err && err.message || '');
  if (/invalid JSON/i.test(msg)) return 'AI 응답이 깨졌습니다.';
  return msg || '워크북 생성에 실패했습니다.';
}

function canAutoRetry(job, err) {
  if (!err || job.status === 'cancelled') return false;
  if (err.statusCode === 400 || err.statusCode === 503) return false;
  if (/검산을 통과한 문항이 없습니다/.test(String(err.message || ''))) return false;
  return retryCount(job) < AUTO_RETRY_LIMIT;
}

function heldPct(job) {
  const pct = job.progress && Number(job.progress.pct);
  if (Number.isFinite(pct) && pct > 0 && pct < 100) return pct;
  return job._pctBase || 8;
}

const PIE_WHOLES = [80, 64, 120, 200, 90, 40, 48, 36, 160, 72];

function chapterUsesPie(chapter) {
  return visuals.lessonFigures(chapter, 'en').some((figure) => figure && figure.kind === 'pie');
}

function storedExample(item) {
  return {
    prompt: item.prompt,
    steps: item.steps,
    answer: item.answer,
    expression: item.expression || '',
    figure: item.figure || null,
    verification: item.verification
  };
}

function percentWord(percent, whole, ko) {
  const part = whole * percent / 100;
  if (!Number.isInteger(part)) return null;
  return {
    prompt: ko
      ? '$' + whole + '$의 $' + percent + '\\%$는 얼마인가?'
      : 'What is $' + percent + '\\%$ of $' + whole + '$?',
    steps: ko
      ? ['백분율을 $100$으로 나눈다.', '전체에 그 분수를 곱한다.']
      : ['Write the percent as a fraction of $100$.', 'Multiply the whole by that fraction.'],
    answer: String(part),
    expression: whole + '*' + percent + '/100',
    figure: null,
    hint: ko ? '백분율을 분수로 바꾼다.' : 'Write the percent as a fraction of $100$.',
    type: 'computation'
  };
}

const DECIMAL_LINES = [
  { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.4], ask: 'read' },
  { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.3, 0.8], ask: 'greater' },
  { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.2, 0.9], ask: 'distance' },
  { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.1, 0.7], ask: 'greater' },
  { kind: 'numberline', min: 0, max: 1, step: 0.1, jump: { from: 0.2, by: 0.3, times: 2 }, ask: 'land' },
  { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.4, 1], ask: 'distance' },
  { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.5, 0.2], ask: 'greater' },
  { kind: 'numberline', min: -1, max: 1, step: 0.1, points: [-0.4, 0.3], ask: 'greater' },
  { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.1, 0.6], ask: 'distance' },
  { kind: 'numberline', min: 0, max: 1, step: 0.1, jump: { from: 0.8, by: -0.3, times: 2 }, ask: 'land' },
  { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.6, 0.9], ask: 'greater' },
  { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.2, 0.8], ask: 'distance' }
];

function fillDecimalItems(job, role, have, wanted) {
  const items = (have || []).slice();
  if (!job.chapter || job.chapter.id !== 'pa-c03' || items.length >= wanted) return items;
  const doc = bucket(job);
  const seen = new Set(items.map((item) => String(item.prompt || '')));
  const elsewhere = role === 'guided' ? (doc.examples || []) : ((doc.questions || []).filter((q) => q.section === 'guided'));
  elsewhere.forEach((item) => seen.add(String(item.prompt || '')));
  DECIMAL_LINES.forEach((spec) => {
    if (items.length >= wanted) return;
    const raw = itemFromFigure(spec, job, role === 'example' ? 'example' : 'guided');
    if (!raw || seen.has(raw.prompt)) return;
    let stored = null;
    if (role === 'example') {
      if (!raw.verification || raw.verification.status === 'failed') return;
      stored = storedExample(raw);
    } else {
      const row = cleanQuestion(raw, 'guided', job.chapter);
      if (!row || !keepQuestion(row, job.chapter, job.options && job.options.language)) return;
      stored = row;
    }
    seen.add(stored.prompt);
    items.push(stored);
  });
  return items;
}

function fillPieItems(job, role, have, wanted) {
  const items = (have || []).slice();
  if (!chapterUsesPie(job.chapter) || items.length >= wanted) return items;
  const ko = job.options && job.options.language === 'ko';
  const seen = new Set(items.map((item) => String(item.prompt || '')));
  function push(raw) {
    if (!raw || items.length >= wanted || seen.has(raw.prompt)) return;
    let stored = null;
    if (role === 'example') {
      const verification = raw.verification || (raw.expression ? verifyQuestion(raw) : null);
      if (!verification || verification.status === 'failed') return;
      stored = storedExample(Object.assign({}, raw, { verification: verification }));
    } else {
      const row = cleanQuestion(raw, 'guided', job.chapter);
      if (!row || !keepQuestion(row, job.chapter, job.options && job.options.language)) return;
      stored = row;
    }
    seen.add(stored.prompt);
    items.push(stored);
  }
  [25, 50, 75].forEach((percent) => {
    push(itemFromFigure({ kind: 'pie', percent: percent, whole: 100, part: percent, ask: 'percent' }, job, role === 'example' ? 'example' : 'guided'));
  });
  PIE_WHOLES.forEach((whole) => {
    [25, 50, 75].forEach((percent) => push(percentWord(percent, whole, ko)));
  });
  return items;
}

function repairPartText(part) {
  if (!part) return;
  part.introduction = repairStoredMath(part.introduction);
  (part.concepts || []).forEach((concept) => {
    concept.title = repairStoredMath(concept.title);
    concept.body = repairStoredMath(concept.body);
  });
  (part.definitions || []).forEach((row) => {
    row.term = repairStoredMath(row.term);
    row.meaning = repairStoredMath(row.meaning);
  });
  (part.rules || []).forEach((rule) => {
    rule.name = repairStoredMath(rule.name);
    rule.formula = repairStoredMath(rule.formula);
    rule.note = repairStoredMath(rule.note);
  });
}

function passesSecondCheck(item) {
  const word = wordingProblem([item.prompt].concat(item.steps || []).join('\n'));
  if (word) return false;
  if (item.expression) {
    const verification = verifyQuestion(item);
    if (verification.status === 'failed') return false;
    item.verification = item.verification || verification;
  }
  if (item.figure && item.figure.kind === 'pie' && item.figure.ask === 'percent') {
    const svg = visuals.renderVisualSvg(item.figure) || '';
    const lines = (svg.match(/<line /g) || []).length;
    const slices = visuals.equalParts(item.figure.percent);
    if (!slices || lines < slices.parts) {
      if (visuals.standsAlone(item)) item.figure = null;
      else return false;
    }
  }
  return true;
}

async function refillShort(job, role) {
  const doc = bucket(job);
  if (role === 'example') {
    const wanted = job.options.examples || 0;
    let pool = doc.examples || [];
    if (pool.length >= wanted) return;
    const need = wanted - pool.length;
    if (figureFirstExamples(job)) {
      const specs = await askFigureSpecs(job, 'example', need, pool.map((ex) => ex.figure));
      specs.forEach((spec) => {
        if (pool.length >= wanted) return;
        const item = itemFromFigure(spec, job, 'example');
        if (!item || pool.some((have) => have.prompt === item.prompt)) return;
        pool.push(storedExample(item));
      });
    } else {
      const more = await askJson([
        'Write ' + need + ' more worked examples for this chapter.',
        languageNote(job.options.language),
        'Chapter: ' + JSON.stringify(chapterBrief(job.chapter)),
        pool.length ? ('Do not repeat these prompts: ' + JSON.stringify(pool.map((ex) => ex.prompt).slice(-6))) : '',
        'Return {"examples":[{"prompt":"","steps":[],"answer":"","expression":"","figure":{}}]} with exactly ' + need + ' examples.'
      ].filter(Boolean).join('\n\n'), 5000);
      (Array.isArray(more.examples) ? more.examples : []).forEach((ex) => {
        if (pool.length >= wanted || pool.some((have) => have.prompt === ex.prompt)) return;
        const verification = ex.expression ? verifyQuestion(ex) : { status: 'needs_review', reason: 'example' };
        if (verification.status === 'failed') return;
        pool.push(storedExample(Object.assign({}, ex, { verification: verification, figure: null })));
      });
    }
    doc.examples = fillDecimalItems(job, 'example', fillPieItems(job, 'example', pool, wanted), wanted);
    return;
  }
  const wanted = (job.options.counts && job.options.counts.guided) || 0;
  const guided = (doc.questions || []).filter((q) => q.section === 'guided');
  if (guided.length >= wanted) return;
  const more = await fetchBatch(job, 'guided', wanted - guided.length, guided.map((q) => q.prompt));
  const accepted = [];
  more.forEach((row) => {
    if (accepted.length + guided.length >= wanted) return;
    if (guided.concat(accepted).some((have) => have.prompt === row.prompt)) return;
    if (!keepQuestion(row, job.chapter, job.options && job.options.language)) return;
    accepted.push(row);
  });
  doc.questions = (doc.questions || []).concat(accepted);
  const now = (doc.questions || []).filter((q) => q.section === 'guided');
  const filled = fillDecimalItems(job, 'guided', fillPieItems(job, 'guided', now, wanted), wanted);
  doc.questions = (doc.questions || []).filter((q) => q.section !== 'guided').concat(filled);
}

async function stageSecondPass(job) {
  const doc = bucket(job);
  repairPartText(doc);
  doc.examples = (doc.examples || []).filter(passesSecondCheck);
  doc.questions = (doc.questions || []).filter(passesSecondCheck);
  await refillShort(job, 'example');
  await refillShort(job, 'guided');
  doc.examples = (doc.examples || []).filter(passesSecondCheck);
  doc.questions = (doc.questions || []).filter(passesSecondCheck);
  const done = doc.stagesDone || [];
  if (done.indexOf('second') < 0) doc.stagesDone = done.concat(['second']);
  clearRetries(job);
}

async function processJob(job) {
  if (job._running) return;
  job._running = true;
  try {
    const chapters = job.chapters && job.chapters.length ? job.chapters : [job.chapter];
    for (let i = 0; i < chapters.length; i++) {
      if (job.status === 'cancelled') return;
      const chapter = chapters[i];
      job.chapter = chapter;
      job.part = ensurePart(job, chapter);
      job._pctBase = Math.round((i / chapters.length) * 90);
      const done = new Set(job.part.stagesDone || []);
      const label = '챕터 ' + (i + 1) + '/' + chapters.length + ' · ' + chapter.title;
      const isProblemSet = job.options && job.options.mode === 'problem_set';
      if (!isProblemSet && !done.has('outline')) {
        touch(job, { status: 'running', progress: { message: label + ' · 구성 요청…', pct: job._pctBase + 4, chapterIndex: i + 1, chapterCount: chapters.length } });
        await persistJob(job);
        await stageOutline(job);
        if (job.status === 'cancelled') return;
        await persistJob(job);
      }
      if (!isProblemSet && !(job.part.stagesDone || []).includes('teach')) {
        touch(job, { progress: { message: label + ' 설명과 예제…', pct: job._pctBase + 12 } });
        await persistJob(job);
        await stageTeach(job);
        if (job.status === 'cancelled') return;
        await persistJob(job);
      }
      if (!(job.part.stagesDone || []).includes('practice')) {
        await stagePractice(job);
        if (job.status === 'cancelled') return;
      }
      if (!(job.part.stagesDone || []).includes('verify')) {
        touch(job, { progress: { message: label + ' 검산 중…', pct: job._pctBase + 20 } });
        stageVerify(job);
        await persistJob(job);
      }
      if (job.status === 'cancelled') return;
      if (!(job.part.stagesDone || []).includes('figures')) {
        touch(job, { progress: { message: label + ' 그림이 설명에 맞는지 검수 중…', pct: job._pctBase + 24 } });
        await stageFigureReview(job);
        if (job.status === 'cancelled') return;
        await persistJob(job);
      }
      if (!(job.part.stagesDone || []).includes('second')) {
        touch(job, { progress: { message: label + ' 검산을 한 번 더…', pct: job._pctBase + 28 } });
        await stageSecondPass(job);
        if (job.status === 'cancelled') return;
        await persistJob(job);
      }
    }
    job.part = null;
    const included = statsOf(job.document).included;
    if (!included) {
      const err = new Error('검산을 통과한 문항이 없습니다. 다시 생성해 주세요.');
      err.statusCode = 502;
      throw err;
    }
    touch(job, { status: 'done', error: null, progress: { message: '완료', pct: 100 } });
    await persistJob(job);
  } catch (e) {
    if (job.status === 'cancelled') return;
    if (canAutoRetry(job, e)) {
      const n = retryCount(job) + 1;
      noteRetry(job, n);
      touch(job, {
        status: 'running',
        error: null,
        progress: {
          message: friendlyFail(e) + ' 끝난 지점부터 다시 시도합니다 (' + n + '/' + AUTO_RETRY_LIMIT + ').',
          pct: heldPct(job)
        }
      });
      await persistJob(job);
      const wait = askOverride ? 0 : 1200 * n;
      setTimeout(() => { void processJob(job); }, wait);
      return;
    }
    touch(job, {
      status: 'error',
      error: friendlyFail(e) + ' 이어서 만들기를 누르면 끝난 지점부터 다시 시도합니다.',
      progress: { message: '이어서 만들 수 있습니다', pct: heldPct(job) }
    });
    await persistJob(job);
  } finally {
    job._running = false;
    job.part = null;
  }
}

function chapterSummary(chapter) {
  return {
    id: chapter.id,
    number: chapter.number,
    title: chapter.title,
    unitTitle: chapter.unitTitle,
    curriculumTitle: chapter.curriculumTitle
  };
}

function ensurePart(job, chapter) {
  if (!Array.isArray(job.document.parts)) job.document.parts = [];
  let part = job.document.parts.find((p) => p.chapter && p.chapter.id === chapter.id);
  if (!part) {
    part = {
      chapter: chapterSummary(chapter),
      objectives: chapter.objectives || [],
      introduction: '',
      lessons: [],
      concepts: [],
      definitions: [],
      rules: [],
      examples: [],
      questions: [],
      warnings: [],
      sectionsDone: [],
      stagesDone: []
    };
    job.document.parts.push(part);
  }
  return part;
}

function blankDocument(chapters, options) {
  const first = chapters[0];
  return {
    mode: options.mode || 'workbook',
    headerStyle: options.headerStyle || (options.mode === 'problem_set' ? 'worksheet' : 'book'),
    title: options.title,
    language: options.language,
    level: options.level,
    theme: options.theme || 'classic',
    problemTypes: options.problemTypes || null,
    chapter: chapterSummary(first),
    chapters: chapters.map(chapterSummary),
    parts: [],
    warnings: []
  };
}

function defaultTitle(chapters, mode) {
  const suffix = mode === 'problem_set' ? ' Problem Set' : ' Workbook';
  const series = (chapters[0] && chapters[0].curriculumTitle) || 'Workbook';
  if (chapters.length === 1) return chapters[0].title + suffix;
  const all = listChapters().filter((c) => c.curriculumId === chapters[0].curriculumId);
  if (chapters.length === all.length) return series + suffix;
  const nums = chapters.map((c) => c.number);
  const contiguous = nums.every((n, i) => i === 0 || n === nums[i - 1] + 1);
  if (contiguous) return series + ' Chapters ' + nums[0] + '–' + nums[nums.length - 1] + (mode === 'problem_set' ? ' Problem Set' : '');
  return series + ' Chapters ' + nums.join(', ') + (mode === 'problem_set' ? ' Problem Set' : '');
}

function resolveChapters(body) {
  const src = body || {};
  let ids = [];
  if (Array.isArray(src.chapterIds) && src.chapterIds.length) ids = src.chapterIds.map(String);
  else if (src.chapterId) ids = [String(src.chapterId)];
  ids = Array.from(new Set(ids.filter(Boolean)));
  if (!ids.length) {
    const err = new Error('챕터를 하나 이상 선택해 주세요.');
    err.statusCode = 400;
    throw err;
  }
  const chapters = ids.map(getChapter).filter(Boolean);
  if (chapters.length !== ids.length) {
    const err = new Error('고른 챕터를 찾지 못했습니다.');
    err.statusCode = 400;
    throw err;
  }
  const levelId = chapters[0].curriculumId;
  if (chapters.some((c) => c.curriculumId !== levelId)) {
    const err = new Error('한 권에는 같은 수학 레벨의 챕터만 넣을 수 있습니다.');
    err.statusCode = 400;
    throw err;
  }
  chapters.sort((a, b) => a.number - b.number);
  return chapters;
}

function runningMatch(ownerKey, chapterKey) {
  for (const job of jobs.values()) {
    if (job.ownerKey === ownerKey && job.chapterKey === chapterKey && job.status === 'running') return job;
  }
  return null;
}

function startGenerateJob(body, ownerKey) {
  const chapters = resolveChapters(body);
  const mode = body && body.mode === 'problem_set' ? 'problem_set' : 'workbook';
  const titled = Object.assign({}, body || {}, {
    mode,
    title: String((body && body.title) || '').trim() || defaultTitle(chapters, mode)
  });
  const options = normalizeOptions(titled, chapters[0], chapters);
  options.chapterIds = chapters.map((c) => c.id);
  const chapterKey = mode + ':' + options.chapterIds.join(',');
  const existing = runningMatch(String(ownerKey || ''), chapterKey);
  if (existing) {
    return { jobId: existing.id, status: existing.status, progress: existing.progress, reused: true };
  }
  pruneJobs();
  const now = new Date().toISOString();
  const job = {
    id: newId('mw'),
    ownerKey: String(ownerKey || ''),
    status: 'running',
    createdAt: now,
    updatedAt: now,
    title: options.title,
    chapter: chapters[0],
    chapters: chapters,
    chapterKey: chapterKey,
    options: options,
    progress: { message: '준비 중…', pct: 4 },
    error: null,
    document: blankDocument(chapters, options)
  };
  jobs.set(job.id, job);
  void persistJob(job);
  setImmediate(() => { void processJob(job); });
  return { jobId: job.id, status: job.status, progress: job.progress };
}

function jobFromRow(row) {
  if (!row) return null;
  const doc = row.document || {};
  const ids = (row.options && row.options.chapterIds) ||
    (doc.chapters || []).map((c) => c.id).filter(Boolean);
  const chapters = (ids.length ? ids : [row.chapter_id]).map(getChapter).filter(Boolean);
  const chapter = chapters[0] || getChapter(row.chapter_id) ||
    (doc.chapter ? Object.assign({ objectives: doc.objectives || [] }, doc.chapter) : null);
  return {
    id: row.id,
    ownerKey: row.teacher_id || '',
    status: row.status,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
    title: row.title || doc.title || '',
    chapter: chapter,
    chapters: chapters.length ? chapters : (chapter ? [chapter] : []),
    chapterKey: (chapters.length ? chapters : (chapter ? [chapter] : [])).map((c) => c.id).join(','),
    options: row.options || null,
    progress: row.progress || null,
    error: row.error || null,
    document: doc
  };
}

async function loadJob(id) {
  if (jobs.has(id)) return jobs.get(id);
  if (!isOpsDbEnabled()) return null;
  try {
    await ensureSchema();
    const r = await query('SELECT * FROM ' + table('math_workbooks') + ' WHERE id = $1', [id]);
    const job = jobFromRow(r.rows[0]);
    if (!job) return null;
    if (job.status === 'running') {
      jobs.set(job.id, job);
      if (retryCount(job) < AUTO_RETRY_LIMIT) {
        noteRetry(job, retryCount(job) + 1);
        job.status = 'running';
        job.error = null;
        job.progress = {
          message: '멈춘 지점부터 다시 시작합니다 (' + retryCount(job) + '/' + AUTO_RETRY_LIMIT + ').',
          pct: heldPct(job)
        };
        await persistJob(job);
        setImmediate(() => { void processJob(job); });
      } else {
        job.status = 'interrupted';
        job.error = '생성이 중간에 멈췄습니다. 이어서 만들기를 누르면 끝난 지점부터 다시 시도합니다.';
        await persistJob(job);
      }
    } else {
      jobs.set(job.id, job);
    }
    return job;
  } catch (e) {
    console.warn('math workbook load', e.message);
    return null;
  }
}

async function getJob(id, ownerKey) {
  const job = await loadJob(String(id || ''));
  if (!job) return null;
  if (ownerKey && job.ownerKey && job.ownerKey !== ownerKey) return null;
  return job;
}

function resumeJob(id, ownerKey) {
  const job = jobs.get(String(id || ''));
  if (!job || (ownerKey && job.ownerKey && job.ownerKey !== ownerKey)) return null;
  if (job.status === 'running') return { jobId: job.id, status: job.status, progress: job.progress };
  if (job.status !== 'interrupted' && job.status !== 'error') {
    const err = new Error('이 워크북은 이어할 상태가 아닙니다.');
    err.statusCode = 400;
    throw err;
  }
  clearRetries(job);
  touch(job, { status: 'running', error: null, progress: { message: '이어서 생성 중…', pct: job.progress && job.progress.pct || 20 } });
  setImmediate(() => { void processJob(job); });
  return { jobId: job.id, status: job.status, progress: job.progress };
}

function cancelJob(id, ownerKey) {
  const job = jobs.get(String(id || ''));
  if (!job || (ownerKey && job.ownerKey && job.ownerKey !== ownerKey)) return null;
  if (job.status === 'running') {
    touch(job, { status: 'cancelled', progress: { message: '취소됨', pct: job.progress && job.progress.pct || 0 } });
    void persistJob(job);
  }
  return publicJob(job);
}

const LAYOUT_ORDER = ['contents', 'teach', 'examples', 'guided', 'basic', 'intermediate', 'advanced', 'word', 'mastery'];
const LAYOUT_PRACTICE = ['guided', 'basic', 'intermediate', 'advanced', 'word', 'mastery'];
const LAYOUT_LABELS = {
  contents: '목차',
  teach: '개념',
  examples: '예제',
  guided: '안내',
  basic: '기본',
  intermediate: '중간',
  advanced: '심화',
  word: '문장제',
  mastery: '단원평가'
};
const LAYOUT_ALIASES = [
  ['contents', /목차|contents|table of contents|\btoc\b/],
  ['teach', /개념|도입|설명|학습 ?목표|teach|concepts?|introduction|intro/],
  ['examples', /예제|examples?/],
  ['guided', /안내|가이드|guided/],
  ['basic', /기본|basic/],
  ['intermediate', /중간|중급|intermediate/],
  ['advanced', /심화|고급|advanced/],
  ['word', /문장제|word problems?/],
  ['mastery', /단원 ?평가|마스터|mastery|chapter test/],
  ['practice', /연습|practice/]
];

function layoutSummary() {
  return '각 섹션이 새 페이지에서 시작합니다.';
}

function layoutKindsIn(text) {
  const found = [];
  LAYOUT_ALIASES.forEach(([name, re]) => {
    if (re.test(text)) found.push(name);
  });
  const specific = found.filter((name) => LAYOUT_PRACTICE.includes(name));
  if (specific.length && found.includes('practice')) return found.filter((name) => name !== 'practice');
  return found;
}

function expandLayout(name) {
  return name === 'practice' ? LAYOUT_PRACTICE.slice() : [name];
}

function interpretLayoutNote(note) {
  const text = String(note || '').trim().slice(0, 400);
  if (!text) return { note: '', flow: [], summary: layoutSummary([]) };
  const clauses = text.split(/\s*(?:그리고|그리고요|\.|\;|\n)\s*/).filter(Boolean);
  const flow = new Set();
  let matched = false;
  let splitSections = false;
  clauses.forEach((clause) => {
    const low = clause.toLowerCase();
    if (/각 섹션|섹션마다|섹션별|원래대로|every section|reset/.test(low)) {
      flow.clear();
      splitSections = true;
      matched = true;
      return;
    }
    const names = [];
    layoutKindsIn(low).forEach((name) => {
      expandLayout(name).forEach((kind) => { if (!names.includes(kind)) names.push(kind); });
    });
    if (!names.length) return;
    const join = /붙여|이어|같은 페이지|한 페이지|바로 뒤|함께|붙|together|same page|keep with|follow/.test(low);
    const split = /새 페이지|나눠|나누|따로|page break|new page|separate/.test(low);
    const only = /만/.test(low) && split;
    if (only) {
      LAYOUT_PRACTICE.forEach((kind) => flow.add(kind));
      names.forEach((kind) => flow.delete(kind));
      matched = true;
      return;
    }
    if (join) {
      const idx = names.map((kind) => LAYOUT_ORDER.indexOf(kind)).filter((n) => n >= 0).sort((a, b) => a - b);
      if (!idx.length) return;
      const from = idx.length === 1 ? idx[0] : idx[0] + 1;
      const to = idx[idx.length - 1];
      for (let i = from; i <= to; i++) flow.add(LAYOUT_ORDER[i]);
      matched = true;
      return;
    }
    if (split) {
      names.forEach((kind) => flow.delete(kind));
      matched = true;
    }
  });
  if (!matched) return null;
  return { note: text, flow: [], summary: layoutSummary() };
}

function layoutFromModel(parsed, note) {
  const flow = Array.isArray(parsed && parsed.flow) ? parsed.flow : [];
  const list = [];
  flow.forEach((kind) => {
    const key = String(kind || '').trim();
    if (LAYOUT_ORDER.includes(key) && key !== 'contents' && !list.includes(key)) list.push(key);
  });
  if (parsed && parsed.unclear) return null;
  if (!list.length && parsed && parsed.unclear !== false) return null;
  const summary = String(parsed.summary || '').trim().slice(0, 180) || layoutSummary();
  return { note: note, flow: [], summary: summary };
}

async function resolveLayout(note) {
  const text = String(note || '').trim().slice(0, 400);
  const local = interpretLayoutNote(text);
  if (local) return local;
  const hint = '페이지 배치로 읽지 못했습니다. 예: "기본 연습을 예제 뒤에 붙여 줘" 또는 "각 섹션은 새 페이지".';
  let parsed = null;
  if (askOverride) {
    parsed = await askOverride('layout:' + text, 500);
  } else if (isClaudeConfigured()) {
    const result = await askGemini([
      'A teacher is adjusting page breaks in a printed math workbook.',
      'Sections in order: teach, examples, guided, basic, intermediate, advanced, word, mastery.',
      'Return one JSON object. flow is the list of sections that should continue on the previous section page instead of starting a new A4 page.',
      'Never include contents. If the note is not about page breaks, return {"unclear":true,"flow":[]}.',
      'summary is one short Korean sentence saying what changed.',
      'Note: ' + text
    ].join('\n'), {
      provider: 'claude',
      noGeminiFallback: true,
      temperature: 0,
      maxOutputTokens: 400,
      responseMimeType: 'application/json',
      model: claudeModel()
    });
    parsed = extractJson((result && (result.answer || result.text)) || result);
  }
  const layout = parsed ? layoutFromModel(parsed, text) : null;
  if (!layout) {
    const err = new Error(hint);
    err.statusCode = 400;
    throw err;
  }
  return layout;
}

async function updateJob(id, ownerKey, body) {
  const job = jobs.get(String(id || ''));
  if (!job || (ownerKey && job.ownerKey && job.ownerKey !== ownerKey)) return null;
  if (job.status === 'running') {
    const err = new Error('생성이 끝난 뒤에 고칠 수 있습니다.');
    err.statusCode = 409;
    throw err;
  }
  if (Object.prototype.hasOwnProperty.call(body || {}, 'layoutNote')) {
    job.document.layout = await resolveLayout(body.layoutNote);
  }
  const remove = new Set(Array.isArray(body.removeQuestionIds) ? body.removeQuestionIds.map(String) : []);
  const edits = {};
  (Array.isArray(body.edits) ? body.edits : []).forEach((edit) => {
    if (edit && edit.id) edits[String(edit.id)] = String(edit.prompt || '').trim().slice(0, 900);
  });
  const mapQuestions = (list) => (list || []).filter((q) => !remove.has(q.id)).map((q) => {
    if (!edits[q.id]) return q;
    return Object.assign({}, q, { prompt: edits[q.id] || q.prompt });
  });
  if (job.document.parts && job.document.parts.length) {
    job.document.parts.forEach((part) => { part.questions = mapQuestions(part.questions); });
  } else {
    job.document.questions = mapQuestions(job.document.questions);
  }
  touch(job, { updatedAt: new Date().toISOString() });
  void persistJob(job);
  return publicJob(job);
}

async function deleteWorkbook(id, ownerKey) {
  const job = await getJob(id, ownerKey);
  if (!job) {
    const err = new Error('워크북을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  job.status = 'cancelled';
  removedJobs.add(job.id);
  jobs.delete(job.id);
  if (isOpsDbEnabled()) {
    await ensureSchema();
    await query(
      'DELETE FROM ' + table('math_workbooks') + ' WHERE id = $1 AND teacher_id = $2',
      [job.id, job.ownerKey || '']
    );
  }
  return { ok: true, id: job.id };
}

async function listWorkbooks(ownerKey) {
  const mine = [];
  jobs.forEach((job) => {
    if (!ownerKey || job.ownerKey === ownerKey) mine.push(summaryJob(job));
  });
  if (isOpsDbEnabled()) {
    try {
      await ensureSchema();
      const r = await query(
        'SELECT * FROM ' + table('math_workbooks') + ' WHERE teacher_id = $1 ORDER BY updated_at DESC LIMIT 30',
        [ownerKey || '']
      );
      r.rows.forEach((row) => {
        if (mine.some((item) => item.id === row.id)) return;
        const job = jobFromRow(row);
        if (job) mine.push(summaryJob(job));
      });
    } catch (e) {
      console.warn('math workbook list', e.message);
    }
  }
  mine.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return mine.slice(0, 30);
}

async function renderPdf(html) {
  const { launchChromium } = require('./chromiumLaunch');
  const browser = await launchChromium({
    defaultViewport: { width: 794, height: 1123 }
  });
  try {
    const page = await browser.newPage();
    await prepareWorkbookPrint(page, html);
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => {});
  }
}

module.exports = {
  listChapters,
  listCurricula,
  normalizeOptions,
  startGenerateJob,
  getJob,
  publicJob,
  resumeJob,
  cancelJob,
  updateJob,
  interpretLayoutNote,
  resolveLayout,
  listWorkbooks,
  deleteWorkbook,
  renderWorkbookHtml,
  renderPdf,
  processJob,
  setAskForTests,
  verifyQuestion,
  extraProblemsForPage,
  DEFAULT_COUNTS
};
