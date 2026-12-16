'use strict';

/**
 * Novel-Linked Cross-Curricular Project Workbook Generator
 *
 * Extends Oral Debrief Books (`debrief_books`) with a 2-stage AI pipeline:
 *  - Stage 1: Recommend 4 novel-connected cross-curricular project proposals.
 *  - Stage 2: Outline & Vocab -> Parallel Article/Activity calls + Real Photo search.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { askGemini, isClaudeConfigured, formatGeminiClientError } = require('../geminiService');
const { isOpsDbEnabled, query, table } = require('../../db/pool');
const debriefBooks = require('../debriefBookService');
const { searchPhotos } = require('./photoSearchService');

const LOCAL_STORE_PATH = process.env.NOVEL_PROJECT_STORE
  || path.join(__dirname, '..', '..', '..', '.data', 'novel-project-workbooks.json');

const ACCENT_THEMES = {
  navy: '#1E3A5F',
  sage: '#2D5A4C',
  terracotta: '#9A4A35',
  ochre: '#8C6226'
};

const GRADE_LEVELS = {
  g4_5: {
    label: 'Elementary (G4–5)',
    guidance: 'Grades 4–5 (Lexile 720–860L). Clear sentences, accessible academic vocabulary, concrete examples.'
  },
  g5_6: {
    label: 'Upper Elementary (G5–6)',
    guidance: 'Grades 5–6 (Lexile 840–980L). Rich informational prose, structured cause-and-effect, domain terms defined in context.'
  },
  g7_8: {
    label: 'Middle School (G7–8)',
    guidance: 'Grades 7–8 (Lexile 980–1150L). Analytical Scholastic/National Geographic tone, nuanced evidence, disciplinary vocabulary.'
  }
};

const DEPTH_CONFIG = {
  standard: { label: 'Standard (300–350 words)', minWords: 300, maxWords: 350, paragraphs: '4 paragraphs' },
  deep: { label: 'Deep Reading (450–550 words)', minWords: 450, maxWords: 550, paragraphs: '4–5 paragraphs' }
};

/** @type {Map<string, object>} */
const memoryJobs = new Map();
let askOverride = null;

function setAskForTests(fn) {
  askOverride = typeof fn === 'function' ? fn : null;
}

function newId(prefix) {
  return prefix + '_' + crypto.randomBytes(6).toString('hex');
}

function stripEmoji(value) {
  return String(value == null ? '' : value)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function cleanStr(value, max) {
  return stripEmoji(value).slice(0, max || 2000);
}

function cleanParagraph(value, max) {
  return String(value == null ? '' : value)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, max || 4000);
}

function claudeModel() {
  return String(
    process.env.TEACHER_CLAUDE_MODEL
    || process.env.CLAUDE_MODEL
    || process.env.ANTHROPIC_MODEL
    || 'claude-sonnet-5-5'
  ).trim() || 'claude-sonnet-5-5';
}

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { /* continue */ }
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch (e2) { /* continue */ }
  }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(raw.slice(start, end + 1)); } catch (e3) { /* continue */ }
  }
  return null;
}

async function askClaudeJson(stage, system, prompt, opts) {
  opts = opts || {};
  if (askOverride) return askOverride(stage, system, prompt, opts);
  if (!isClaudeConfigured()) {
    const err = new Error('Claude API is not configured (set ANTHROPIC_API_KEY).');
    err.statusCode = 503;
    throw err;
  }
  try {
    const result = await askGemini(prompt, {
      provider: 'claude',
      noGeminiFallback: true,
      systemInstruction: system,
      maxOutputTokens: opts.maxOutputTokens || 8000,
      responseMimeType: 'application/json',
      model: claudeModel()
    });
    const text = (result && (result.answer || result.text)) || result;
    const parsed = extractJson(text);
    if (!parsed) {
      const err = new Error('AI returned invalid JSON during ' + stage + '.');
      err.statusCode = 502;
      throw err;
    }
    return parsed;
  } catch (e) {
    if (e.statusCode) throw e;
    const err = new Error(formatGeminiClientError(e));
    err.statusCode = 502;
    throw err;
  }
}

/* ── Persistence (Postgres with local JSON fallback) ────────── */

function readLocalFile() {
  try {
    const raw = fs.readFileSync(LOCAL_STORE_PATH, 'utf8');
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function writeLocalFile(rows) {
  fs.mkdirSync(path.dirname(LOCAL_STORE_PATH), { recursive: true });
  const tmp = LOCAL_STORE_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(rows, null, 2));
  fs.renameSync(tmp, LOCAL_STORE_PATH);
}

function rowToRecord(row) {
  if (!row) return null;
  return {
    id: row.id,
    bookId: row.book_id || row.bookId,
    title: row.title || '',
    subjectTag: row.subject_tag || row.subjectTag || '',
    accentColor: row.accent_color || row.accentColor || ACCENT_THEMES.navy,
    config: row.config || {},
    proposal: row.proposal || {},
    workbook: row.workbook || null,
    status: row.status || 'ready',
    progress: Number(row.progress) || 0,
    stepLabel: row.step_label || row.stepLabel || '',
    error: row.error || null,
    createdBy: row.created_by || row.createdBy || '',
    createdAt: row.created_at ? new Date(row.created_at).getTime() : (row.createdAt || Date.now()),
    updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : (row.updatedAt || Date.now())
  };
}

async function persistRecord(rec) {
  memoryJobs.set(rec.id, rec);
  if (!isOpsDbEnabled()) {
    const rows = readLocalFile().filter((r) => r.id !== rec.id);
    rows.unshift(rec);
    writeLocalFile(rows.slice(0, 200));
    return rec;
  }
  await query(
    'INSERT INTO ' + table('novel_project_workbooks') + ' (' +
      'id, book_id, title, subject_tag, accent_color, config, proposal, workbook, ' +
      'status, progress, step_label, error, created_by, created_at, updated_at' +
    ') VALUES (' +
      '$1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13,' +
      'to_timestamp($14/1000.0),to_timestamp($15/1000.0)' +
    ') ON CONFLICT (id) DO UPDATE SET ' +
      'title = EXCLUDED.title, subject_tag = EXCLUDED.subject_tag, accent_color = EXCLUDED.accent_color, ' +
      'config = EXCLUDED.config, proposal = EXCLUDED.proposal, workbook = EXCLUDED.workbook, ' +
      'status = EXCLUDED.status, progress = EXCLUDED.progress, step_label = EXCLUDED.step_label, ' +
      'error = EXCLUDED.error, updated_at = EXCLUDED.updated_at',
    [
      rec.id,
      rec.bookId,
      rec.title,
      rec.subjectTag,
      rec.accentColor,
      JSON.stringify(rec.config || {}),
      JSON.stringify(rec.proposal || {}),
      JSON.stringify(rec.workbook || {}),
      rec.status,
      rec.progress,
      rec.stepLabel,
      rec.error,
      rec.createdBy || '',
      rec.createdAt || Date.now(),
      rec.updatedAt || Date.now()
    ]
  );
  return rec;
}

async function getProject(projectId) {
  const id = String(projectId || '').trim();
  if (!id) return null;
  const cached = memoryJobs.get(id);
  if (cached && cached.status === 'running') return cached;
  if (!isOpsDbEnabled()) {
    return readLocalFile().find((r) => r.id === id) || cached || null;
  }
  const r = await query(
    'SELECT * FROM ' + table('novel_project_workbooks') + ' WHERE id = $1 LIMIT 1',
    [id]
  );
  if (!r.rows[0]) return cached || null;
  const rec = rowToRecord(r.rows[0]);
  memoryJobs.set(rec.id, rec);
  return rec;
}

async function listByBook(bookId) {
  const id = String(bookId || '').trim();
  if (!id) return [];
  if (!isOpsDbEnabled()) {
    return readLocalFile()
      .filter((r) => r.bookId === id)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map(summaryRecord);
  }
  const r = await query(
    'SELECT id, book_id, title, subject_tag, accent_color, config, status, progress, step_label, error, created_by, created_at, updated_at ' +
    'FROM ' + table('novel_project_workbooks') + ' WHERE book_id = $1 ORDER BY updated_at DESC LIMIT 50',
    [id]
  );
  return r.rows.map((row) => summaryRecord(rowToRecord(row)));
}

function summaryRecord(rec) {
  return {
    id: rec.id,
    bookId: rec.bookId,
    title: rec.title,
    subjectTag: rec.subjectTag,
    accentColor: rec.accentColor,
    config: rec.config,
    status: rec.status,
    progress: rec.progress,
    stepLabel: rec.stepLabel,
    error: rec.error,
    createdBy: rec.createdBy,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt
  };
}

async function deleteProject(projectId) {
  const id = String(projectId || '').trim();
  memoryJobs.delete(id);
  if (!isOpsDbEnabled()) {
    const rows = readLocalFile().filter((r) => r.id !== id);
    writeLocalFile(rows);
    return { deleted: true, id };
  }
  await query('DELETE FROM ' + table('novel_project_workbooks') + ' WHERE id = $1', [id]);
  return { deleted: true, id };
}

/* ── Helpers for Book Context & Config ──────────────────────── */

function novelContextFromBook(book) {
  const profile = (book && book.debriefProfile) || {};
  const beats = Array.isArray(profile.plotBeats)
    ? profile.plotBeats.slice(0, 8).map((b) => (b.label ? b.label + ': ' : '') + (b.summary || '')).filter(Boolean)
    : [];
  const characters = Array.isArray(profile.characters)
    ? profile.characters.slice(0, 6).map((c) => c.name + (c.role ? ' (' + c.role + ')' : '')).filter(Boolean)
    : [];
  return {
    id: book.id,
    title: book.title || profile.title || 'Untitled Novel',
    author: book.author || profile.author || '',
    gradeBand: book.gradeBand || 'middle',
    oneSentenceHook: profile.oneSentenceHook || '',
    summary: String(profile.summary || book.sourceExcerpt || '').slice(0, 2400),
    themes: Array.isArray(profile.themes) ? profile.themes.slice(0, 8) : [],
    characters,
    plotBeats: beats
  };
}

function normalizeConfig(raw) {
  const src = raw || {};
  const gradeLevel = GRADE_LEVELS[src.gradeLevel] ? src.gradeLevel : 'g5_6';
  const articleDepth = DEPTH_CONFIG[src.articleDepth] ? src.articleDepth : 'deep';
  const articleCount = Number(src.articleCount) === 2 ? 2 : 3;
  const m = src.modules || {};
  return {
    gradeLevel,
    articleDepth,
    articleCount,
    modules: {
      reading: m.reading !== false,
      vocabulary: m.vocabulary !== false,
      handsOnLab: m.handsOnLab !== false,
      presentation: m.presentation !== false,
      teacherKey: m.teacherKey !== false
    }
  };
}

function resolveAccent(theme) {
  if (typeof theme === 'string' && /^#[0-9a-f]{6}$/i.test(theme.trim())) return theme.trim();
  return ACCENT_THEMES[theme] || ACCENT_THEMES.navy;
}

function normalizeProposal(raw, index) {
  const r = raw || {};
  const themeKey = ACCENT_THEMES[r.accentTheme] ? r.accentTheme : ['navy', 'sage', 'terracotta', 'ochre'][index % 4];
  return {
    id: cleanStr(r.id || ('prop_' + (index + 1)), 40),
    title: cleanStr(r.title || 'Cross-Curricular Investigation', 120),
    subjectTag: cleanStr(r.subjectTag || 'Interdisciplinary Studies', 60),
    novelConnection: cleanStr(r.novelConnection || '', 360),
    handsOnActivity: cleanStr(r.handsOnActivity || '', 320),
    estimatedSessions: cleanStr(r.estimatedSessions || '4–5 Sessions', 40),
    accentTheme: themeKey,
    accentColor: resolveAccent(themeKey)
  };
}

/* ── Stage 1: Project Proposals ─────────────────────────────── */

const SYSTEM_EDITORIAL = `You are a senior curriculum editor at an elite academic publisher (Scholastic, National Geographic Education, Oxford University Press).
Write rigorous, natural, engaging English instructional materials for students.
STRICT STYLE RULES:
- NEVER use emojis or decorative unicode symbols anywhere.
- Ground every topic in authentic real-world science, history, social studies, economics, math, or design connected to specific scenes in the novel.
- Output strictly valid JSON matching the requested schema. No markdown commentary outside JSON.`;

async function proposeProjects(bookId) {
  const book = await debriefBooks.getBook(bookId, null);
  if (!book) {
    const err = new Error('Novel not found.');
    err.statusCode = 404;
    throw err;
  }
  const ctx = novelContextFromBook(book);
  const prompt = [
    'Design 4 distinct cross-curricular project workbook proposals directly inspired by concrete scenes, events, or dilemmas in this novel.',
    'Do NOT restrict to STEM only — choose the 4 most natural disciplines across Science/Engineering, World or Local History, Social Studies, Economics, Mathematics, or Design.',
    'Each proposal must be realistic for a classroom project and clearly linked to a real moment in the novel.',
    'Choose an accentTheme from: "navy", "sage", "terracotta", "ochre" (one per proposal).',
    '',
    'Novel context:',
    JSON.stringify(ctx, null, 2),
    '',
    'Return JSON:',
    JSON.stringify({
      proposals: [{
        id: 'prop_1',
        title: 'Concise editorial project title',
        subjectTag: 'e.g. Environmental Science',
        novelConnection: '1–2 sentences naming the specific scene/character in the novel and how it launches this inquiry.',
        handsOnActivity: '1–2 sentences describing the concrete lab, model, survey, or investigation students will execute.',
        estimatedSessions: '4–5 Sessions',
        accentTheme: 'sage'
      }]
    })
  ].join('\n');

  const raw = await askClaudeJson('proposals', SYSTEM_EDITORIAL, prompt, { maxOutputTokens: 3200 });
  const list = Array.isArray(raw && raw.proposals) ? raw.proposals.slice(0, 4) : [];
  if (!list.length) {
    const err = new Error('AI did not return project proposals.');
    err.statusCode = 502;
    throw err;
  }
  return {
    book: { id: ctx.id, title: ctx.title, author: ctx.author, gradeBand: ctx.gradeBand },
    proposals: list.map(normalizeProposal)
  };
}

/* ── Stage 2: Multi-Step Parallel Workbook Pipeline ─────────── */

function buildOutlinePrompt(ctx, proposal, config) {
  const grade = GRADE_LEVELS[config.gradeLevel];
  const n = config.articleCount;
  const arc = n === 2
    ? 'Article 1: Background & Real-World Issue; Article 2: Core Scientific/Historical/Social Principle & Real-World Solution.'
    : 'Article 1: Background & Real-World Issue; Article 2: Real-World Case Study / Historical Context / Human Effort; Article 3: Core Scientific, Historical, or Social Principle in Depth.';
  return [
    'Plan a publication-grade cross-curricular student project workbook linked to the novel below.',
    'Target level: ' + grade.guidance,
    'Article count: ' + n + ' (' + arc + ')',
    'Provide exactly 5 distinct academic key vocabulary words per article (' + (n * 5) + ' total) — no duplicates across articles.',
    'For photoQuery fields, provide crisp 2–4 word English search terms for real documentary/editorial photography (e.g. "coral reef ecosystem", "printing press museum", "solar desalination plant"). Avoid fictional character names in photoQuery.',
    '',
    'Novel: ' + ctx.title + (ctx.author ? ' by ' + ctx.author : ''),
    'Summary: ' + ctx.summary.slice(0, 1200),
    'Selected Project: ' + JSON.stringify(proposal),
    '',
    'Return JSON:',
    JSON.stringify({
      projectTitle: proposal.title,
      subjectTag: proposal.subjectTag,
      coverSubtitle: 'Editorial subtitle (8–14 words)',
      coverOverview: '2–3 crisp sentences connecting the novel to this real-world investigation.',
      essentialQuestion: 'One open-ended inquiry question students will answer by the end of the project.',
      coverPhotoQuery: '2–4 word landscape documentary photo query',
      articles: [{
        index: 1,
        categoryLabel: 'ARTICLE 01 / BACKGROUND',
        title: 'Article headline',
        subtitle: '1-sentence deck',
        angle: '2–3 sentences describing what this article covers and how it bridges the novel to the real world.',
        photoQuery: '2–4 word documentary photo query',
        photoCaptionHint: '1-sentence editorial caption tying the photograph to the article topic',
        vocabWords: ['word1', 'word2', 'word3', 'word4', 'word5']
      }],
      handsOnConcept: 'Short description of the hands-on lab/build/investigation students will complete',
      presentationTopic: 'What students will synthesize and present in the final showcase'
    })
  ].join('\n');
}

function buildArticlePrompt(ctx, proposal, config, outline, articlePlan) {
  const grade = GRADE_LEVELS[config.gradeLevel];
  const depth = DEPTH_CONFIG[config.articleDepth];
  return [
    'Write Article ' + articlePlan.index + ' and its full reading comprehension set for the workbook "' + outline.projectTitle + '".',
    'Target reading level: ' + grade.guidance,
    'Article length: ' + depth.minWords + '–' + depth.maxWords + ' words across ' + depth.paragraphs + '. Each paragraph should be substantial and flow like National Geographic Education or Scholastic.',
    'Naturally weave all 5 target vocabulary words into the article prose: ' + JSON.stringify(articlePlan.vocabWords),
    'Include 5 rigorous 4-choice MCQs (choices A–D, no letter prefixes inside choice strings), 1 brief Think & Connect prompt linking the article back to a moment in "' + ctx.title + '", 2 Short Answer questions, and 1 Critical Thinking question requiring a 3-sentence CER (Claim–Evidence–Reasoning) response with a model CER answer.',
    'No emojis anywhere.',
    '',
    'Novel: ' + ctx.title + (ctx.author ? ' by ' + ctx.author : ''),
    'Novel connection: ' + proposal.novelConnection,
    'Essential Question: ' + outline.essentialQuestion,
    'Article plan: ' + JSON.stringify(articlePlan),
    '',
    'Return JSON:',
    JSON.stringify({
      index: articlePlan.index,
      categoryLabel: articlePlan.categoryLabel,
      title: articlePlan.title,
      subtitle: articlePlan.subtitle,
      paragraphs: ['Paragraph 1...', 'Paragraph 2...', 'Paragraph 3...', 'Paragraph 4...'],
      keyVocabulary: [{ word: 'term', partOfSpeech: 'n.', definition: 'concise student-friendly definition (8–16 words)' }],
      photoCaption: '1-sentence editorial caption for the article photograph',
      mcqs: [{
        number: 1,
        stem: 'Clear question stem',
        choices: ['Option A text', 'Option B text', 'Option C text', 'Option D text'],
        answer: 'B',
        rationale: '1-sentence explanation citing the article'
      }],
      connectPrompt: '1–2 sentence reflection connecting this article to a specific event or character in the novel.',
      shortAnswers: [{
        number: 1,
        prompt: 'Text-dependent short answer question',
        lines: 4,
        sampleAnswer: '2–3 sentence model answer'
      }],
      criticalThinking: {
        prompt: 'Higher-order analytical question asking students to argue using Claim, Evidence, and Reasoning.',
        lines: 6,
        cerSample: {
          claim: 'One clear claim sentence.',
          evidence: 'One specific evidence sentence from the article or novel.',
          reasoning: 'One reasoning sentence explaining how the evidence supports the claim.'
        }
      }
    })
  ].join('\n');
}

function buildCompanionPrompt(ctx, proposal, config, outline) {
  const grade = GRADE_LEVELS[config.gradeLevel];
  const allVocab = (outline.articles || []).flatMap((a) => Array.isArray(a.vocabWords) ? a.vocabWords : []);
  return [
    'Create the integrated workbook modules for "' + outline.projectTitle + '" linked to "' + ctx.title + '".',
    'Target reading level: ' + grade.guidance,
    'All target vocabulary words (' + allVocab.length + ' terms): ' + JSON.stringify(allVocab),
    'No emojis anywhere. Keep instructions crisp, practical, and classroom-ready.',
    '',
    'Project overview: ' + outline.coverOverview,
    'Essential Question: ' + outline.essentialQuestion,
    'Hands-on concept: ' + (outline.handsOnConcept || proposal.handsOnActivity),
    'Presentation topic: ' + (outline.presentationTopic || ''),
    '',
    'Return JSON:',
    JSON.stringify({
      vocabularyReview: {
        terms: [{ word: 'term', partOfSpeech: 'n.', definition: 'concise definition' }],
        fillInBlank: [{ sentence: 'Use _____ to mark the single blank for one of the key terms.', answer: 'term' }],
        sentenceWritingPrompts: [{ word: 'term', prompt: 'Context prompt for an original student sentence', lines: 2 }]
      },
      handsOnProject: {
        title: 'Concrete Lab / Investigation Title',
        objective: '1–2 sentences stating what students will test, build, or investigate.',
        materials: ['Classroom-accessible item 1', 'Item 2'],
        procedure: ['Step 1...', 'Step 2...', 'Step 3...', 'Step 4...', 'Step 5...'],
        hypothesisPrompt: 'Prompt asking students to state a prediction or design goal before starting.',
        dataTableHeaders: ['Trial / Observation', 'Measurement / Evidence', 'Notes'],
        dataTableRows: 5,
        reflectionPrompts: [
          { prompt: 'Analysis question connecting observations to the core concept.', lines: 4 },
          { prompt: 'Connection question tying findings back to ' + ctx.title + '.', lines: 4 }
        ]
      },
      presentationPlanner: {
        brief: '2-sentence assignment overview for a 3–5 minute student presentation or poster showcase.',
        outlineSections: [
          { label: '01 / Hook & Novel Connection', guide: 'How does the novel introduce this real-world question?', lines: 3 },
          { label: '02 / Evidence from Research', guide: 'Cite two key facts or concepts from the articles.', lines: 4 },
          { label: '03 / Investigation Findings', guide: 'Summarize what your hands-on activity demonstrated.', lines: 4 },
          { label: '04 / Conclusion & Takeaway', guide: 'Answer the Essential Question clearly.', lines: 3 }
        ],
        rubric: [
          { criterion: 'Content & Accuracy', exemplary: 'Thorough, accurate concepts with specific evidence.', proficient: 'Accurate main ideas with adequate support.', developing: 'Partial or unclear concept explanation.' },
          { criterion: 'Novel Connection', exemplary: 'Insightful link to concrete scenes and themes.', proficient: 'Clear link to the novel.', developing: 'Surface-level mention of the novel.' },
          { criterion: 'Vocabulary & CER', exemplary: 'Integrates key terms and complete CER logic.', proficient: 'Uses several key terms with logical reasoning.', developing: 'Limited academic terms or incomplete reasoning.' },
          { criterion: 'Delivery & Visuals', exemplary: 'Clear voice, organized slides/visuals, strong pacing.', proficient: 'Understandable delivery and neat visuals.', developing: 'Needs clearer organization or pacing.' }
        ]
      },
      teacherGuide: {
        prepChecklist: ['Material prep item 1', 'Prep item 2', 'Prep item 3', 'Prep item 4'],
        pacingPlan: [
          { session: 'Session 1', focus: 'Launch & Article 1', notes: 'Connect novel scene, preview vocabulary, read and discuss.' },
          { session: 'Session 2', focus: 'Article 2 & CER Writing', notes: 'Guided evidence highlighting and CER paragraph drafting.' },
          { session: 'Session 3', focus: 'Article 3 & Vocab Review', notes: 'Deepen core principle and consolidate key terms.' },
          { session: 'Session 4', focus: 'Hands-on Investigation', notes: 'Run lab/activity and record observations.' },
          { session: 'Session 5', focus: 'Presentations & Debrief', notes: 'Student showcase using rubric and final reflection.' }
        ],
        discussionPrompts: ['Open-ended classroom discussion question 1', 'Question 2', 'Question 3'],
        differentiationNotes: '2–3 sentences with scaffolding for developing readers and extension ideas for advanced students.'
      }
    })
  ].join('\n');
}

function sanitizeArticle(raw, plan, photos, index) {
  const r = raw || {};
  const paragraphs = (Array.isArray(r.paragraphs) ? r.paragraphs : [])
    .map((p) => cleanParagraph(p, 2000))
    .filter(Boolean)
    .slice(0, 6);
  const keyVocabulary = (Array.isArray(r.keyVocabulary) ? r.keyVocabulary : [])
    .slice(0, 6)
    .map((v) => ({
      word: cleanStr(v && v.word, 60),
      partOfSpeech: cleanStr(v && v.partOfSpeech, 20) || 'n.',
      definition: cleanStr(v && v.definition, 240)
    }))
    .filter((v) => v.word);
  const mcqs = (Array.isArray(r.mcqs) ? r.mcqs : []).slice(0, 5).map((q, i) => {
    const rawChoices = Array.isArray(q && q.choices) ? q.choices.slice(0, 4) : [];
    while (rawChoices.length < 4) rawChoices.push('');
    const ans = String(q && q.answer || 'A').trim().toUpperCase().replace(/[^A-D]/g, '').slice(0, 1) || 'A';
    return {
      number: i + 1,
      stem: cleanStr(q && q.stem, 400),
      choices: rawChoices.map((c) => cleanStr(String(c || '').replace(/^[A-D][.)]\s*/i, ''), 260)),
      answer: ans,
      rationale: cleanStr(q && q.rationale, 320)
    };
  });
  const shortAnswers = (Array.isArray(r.shortAnswers) ? r.shortAnswers : []).slice(0, 2).map((q, i) => ({
    number: i + 1,
    prompt: cleanStr(q && q.prompt, 400),
    lines: Math.min(6, Math.max(3, Number(q && q.lines) || 4)),
    sampleAnswer: cleanStr(q && q.sampleAnswer, 500)
  }));
  const ct = r.criticalThinking || {};
  const cer = ct.cerSample || {};
  const caption = cleanStr(r.photoCaption || plan.photoCaptionHint || plan.title, 220);
  const candidates = (Array.isArray(photos) ? photos : []).map((p) => ({
    ...p,
    caption: caption || p.caption
  }));
  return {
    index,
    categoryLabel: cleanStr(r.categoryLabel || plan.categoryLabel || ('ARTICLE 0' + index), 80).toUpperCase(),
    title: cleanStr(r.title || plan.title, 180),
    subtitle: cleanStr(r.subtitle || plan.subtitle, 260),
    paragraphs,
    keyVocabulary,
    photo: candidates[0] || null,
    photoCandidates: candidates,
    photoQuery: cleanStr(plan.photoQuery, 120),
    mcqs,
    connectPrompt: cleanStr(r.connectPrompt, 360),
    shortAnswers,
    criticalThinking: {
      prompt: cleanStr(ct.prompt, 500),
      lines: Math.min(8, Math.max(4, Number(ct.lines) || 6)),
      cerSample: {
        claim: cleanStr(cer.claim, 300),
        evidence: cleanStr(cer.evidence, 360),
        reasoning: cleanStr(cer.reasoning, 360)
      }
    }
  };
}

function deterministicShuffleOrder(length) {
  const arr = Array.from({ length }, (_, i) => i);
  // Deterministic non-identity permutation for vocabulary matching
  for (let i = arr.length - 1; i > 0; i--) {
    const j = (i * 7 + 3) % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function sanitizeCompanion(raw, articles, config) {
  const r = raw || {};
  const articleVocab = articles.flatMap((a) => a.keyVocabulary || []);
  const vr = r.vocabularyReview || {};
  const rawTerms = Array.isArray(vr.terms) && vr.terms.length >= articleVocab.length ? vr.terms : articleVocab;
  const terms = rawTerms.slice(0, 15).map((t) => ({
    word: cleanStr(t && t.word, 60),
    partOfSpeech: cleanStr(t && t.partOfSpeech, 20) || 'n.',
    definition: cleanStr(t && t.definition, 240)
  })).filter((t) => t.word);

  const vocabularyReview = config.modules.vocabulary ? {
    terms,
    matchingOrder: deterministicShuffleOrder(terms.length),
    fillInBlank: (Array.isArray(vr.fillInBlank) ? vr.fillInBlank : []).slice(0, 8).map((item) => ({
      sentence: cleanStr(item && item.sentence, 280),
      answer: cleanStr(item && item.answer, 60)
    })).filter((item) => item.sentence),
    sentenceWritingPrompts: (Array.isArray(vr.sentenceWritingPrompts) ? vr.sentenceWritingPrompts : []).slice(0, 4).map((item) => ({
      word: cleanStr(item && item.word, 60),
      prompt: cleanStr(item && item.prompt, 260),
      lines: Math.min(4, Math.max(2, Number(item && item.lines) || 2))
    })).filter((item) => item.word || item.prompt)
  } : null;

  const hp = r.handsOnProject || {};
  const handsOnProject = config.modules.handsOnLab ? {
    title: cleanStr(hp.title || 'Hands-On Investigation', 160),
    objective: cleanStr(hp.objective, 400),
    materials: (Array.isArray(hp.materials) ? hp.materials : []).map((m) => cleanStr(m, 140)).filter(Boolean).slice(0, 12),
    procedure: (Array.isArray(hp.procedure) ? hp.procedure : []).map((s) => cleanStr(s, 280)).filter(Boolean).slice(0, 8),
    hypothesisPrompt: cleanStr(hp.hypothesisPrompt, 320),
    dataTableHeaders: (Array.isArray(hp.dataTableHeaders) && hp.dataTableHeaders.length ? hp.dataTableHeaders : ['Trial / Stage', 'Observation / Measurement', 'Notes'])
      .map((h) => cleanStr(h, 60)).slice(0, 5),
    dataTableRows: Math.min(7, Math.max(3, Number(hp.dataTableRows) || 5)),
    reflectionPrompts: (Array.isArray(hp.reflectionPrompts) ? hp.reflectionPrompts : []).slice(0, 3).map((p) => ({
      prompt: cleanStr(p && p.prompt, 320),
      lines: Math.min(6, Math.max(3, Number(p && p.lines) || 4))
    })).filter((p) => p.prompt)
  } : null;

  const pp = r.presentationPlanner || {};
  const presentationPlanner = config.modules.presentation ? {
    brief: cleanStr(pp.brief, 420),
    outlineSections: (Array.isArray(pp.outlineSections) ? pp.outlineSections : []).slice(0, 5).map((s) => ({
      label: cleanStr(s && s.label, 80),
      guide: cleanStr(s && s.guide, 240),
      lines: Math.min(5, Math.max(2, Number(s && s.lines) || 3))
    })).filter((s) => s.label),
    rubric: (Array.isArray(pp.rubric) ? pp.rubric : []).slice(0, 5).map((row) => ({
      criterion: cleanStr(row && row.criterion, 80),
      exemplary: cleanStr(row && row.exemplary, 220),
      proficient: cleanStr(row && row.proficient, 220),
      developing: cleanStr(row && row.developing, 220)
    })).filter((row) => row.criterion)
  } : null;

  const tg = r.teacherGuide || {};
  const teacherGuide = config.modules.teacherKey ? {
    prepChecklist: (Array.isArray(tg.prepChecklist) ? tg.prepChecklist : []).map((x) => cleanStr(x, 220)).filter(Boolean).slice(0, 10),
    pacingPlan: (Array.isArray(tg.pacingPlan) ? tg.pacingPlan : []).slice(0, 6).map((p) => ({
      session: cleanStr(p && p.session, 40),
      focus: cleanStr(p && p.focus, 120),
      notes: cleanStr(p && p.notes, 280)
    })).filter((p) => p.session || p.focus),
    discussionPrompts: (Array.isArray(tg.discussionPrompts) ? tg.discussionPrompts : []).map((x) => cleanStr(x, 260)).filter(Boolean).slice(0, 5),
    differentiationNotes: cleanStr(tg.differentiationNotes, 500)
  } : null;

  return { vocabularyReview, handsOnProject, presentationPlanner, teacherGuide };
}

async function runGenerationPipeline(rec, ctx) {
  const update = async (progress, stepLabel) => {
    rec.progress = progress;
    rec.stepLabel = stepLabel;
    rec.updatedAt = Date.now();
    await persistRecord(rec);
  };

  try {
    await update(12, 'Planning workbook outline & key vocabulary...');
    const outline = await askClaudeJson(
      'outline',
      SYSTEM_EDITORIAL,
      buildOutlinePrompt(ctx, rec.proposal, rec.config),
      { maxOutputTokens: 4500 }
    );
    const articlePlans = (Array.isArray(outline.articles) ? outline.articles : [])
      .slice(0, rec.config.articleCount)
      .map((a, idx) => ({ ...a, index: idx + 1 }));
    if (!articlePlans.length) {
      throw new Error('Outline did not include article plans.');
    }

    await update(32, 'Drafting articles, assessments & finding editorial photography...');

    const articlePromises = rec.config.modules.reading
      ? articlePlans.map((plan) =>
        askClaudeJson(
          'article_' + plan.index,
          SYSTEM_EDITORIAL,
          buildArticlePrompt(ctx, rec.proposal, rec.config, outline, plan),
          { maxOutputTokens: 7000 }
        )
      )
      : [];

    const companionPromise = askClaudeJson(
      'companion',
      SYSTEM_EDITORIAL,
      buildCompanionPrompt(ctx, rec.proposal, rec.config, outline),
      { maxOutputTokens: 7000 }
    );

    const coverPhotoPromise = searchPhotos(outline.coverPhotoQuery || rec.proposal.title, 5);
    const articlePhotoPromises = articlePlans.map((plan) =>
      searchPhotos(plan.photoQuery || plan.title, 5)
    );

    const [articleResults, companionRaw, coverPhotos, articlePhotoSets] = await Promise.all([
      Promise.all(articlePromises),
      companionPromise,
      coverPhotoPromise,
      Promise.all(articlePhotoPromises)
    ]);

    await update(86, 'Formatting editorial A4 print layout...');

    const articles = rec.config.modules.reading
      ? articlePlans.map((plan, idx) => sanitizeArticle(articleResults[idx], plan, articlePhotoSets[idx], idx + 1))
      : [];
    const companion = sanitizeCompanion(companionRaw, articles, rec.config);

    const workbook = {
      id: rec.id,
      bookId: ctx.id,
      novelTitle: ctx.title,
      novelAuthor: ctx.author,
      projectTitle: cleanStr(outline.projectTitle || rec.proposal.title, 160),
      subjectTag: cleanStr(outline.subjectTag || rec.proposal.subjectTag, 80),
      accentColor: rec.accentColor,
      gradeLabel: GRADE_LEVELS[rec.config.gradeLevel].label,
      cover: {
        subtitle: cleanStr(outline.coverSubtitle, 240),
        overview: cleanStr(outline.coverOverview || rec.proposal.novelConnection, 600),
        essentialQuestion: cleanStr(outline.essentialQuestion, 300),
        photo: coverPhotos[0] || null,
        photoCandidates: coverPhotos,
        photoQuery: cleanStr(outline.coverPhotoQuery || rec.proposal.title, 120)
      },
      articles,
      vocabularyReview: companion.vocabularyReview,
      handsOnProject: companion.handsOnProject,
      presentationPlanner: companion.presentationPlanner,
      teacherGuide: companion.teacherGuide
    };

    rec.title = workbook.projectTitle;
    rec.subjectTag = workbook.subjectTag;
    rec.workbook = workbook;
    rec.status = 'ready';
    rec.progress = 100;
    rec.stepLabel = 'Workbook ready';
    rec.error = null;
    rec.updatedAt = Date.now();
    await persistRecord(rec);
  } catch (e) {
    console.error('[novel-project] generation failed:', rec.id, e);
    rec.status = 'error';
    rec.error = e.message || 'Workbook generation failed.';
    rec.stepLabel = 'Generation failed';
    rec.updatedAt = Date.now();
    await persistRecord(rec);
  }
}

async function startGenerateProject(bookId, input, createdBy) {
  const book = await debriefBooks.getBook(bookId, null);
  if (!book) {
    const err = new Error('Novel not found.');
    err.statusCode = 404;
    throw err;
  }
  const ctx = novelContextFromBook(book);
  const config = normalizeConfig(input && input.config);
  const proposal = normalizeProposal(input && input.proposal, 0);
  if (!proposal.title) {
    const err = new Error('Project title is required.');
    err.statusCode = 400;
    throw err;
  }
  const now = Date.now();
  const rec = {
    id: newId('npw'),
    bookId: ctx.id,
    title: proposal.title,
    subjectTag: proposal.subjectTag,
    accentColor: proposal.accentColor,
    config,
    proposal,
    workbook: null,
    status: 'running',
    progress: 5,
    stepLabel: 'Initializing project workbook...',
    error: null,
    createdBy: String(createdBy || ''),
    createdAt: now,
    updatedAt: now
  };
  await persistRecord(rec);

  // Run pipeline asynchronously so the client can poll progress cleanly.
  const promise = runGenerationPipeline(rec, ctx);
  if (input && input.awaitCompletion) {
    await promise;
    return getProject(rec.id);
  }
  promise.catch((e) => console.warn('[novel-project] async error:', e.message));
  return summaryRecord(rec);
}

async function updateProject(projectId, body) {
  const existing = await getProject(projectId);
  if (!existing) {
    const err = new Error('Project workbook not found.');
    err.statusCode = 404;
    throw err;
  }
  const patch = body || {};
  if (patch.workbook && typeof patch.workbook === 'object') {
    const bytes = Buffer.byteLength(JSON.stringify(patch.workbook));
    if (bytes > 2 * 1024 * 1024) {
      const err = new Error('Workbook payload is too large.');
      err.statusCode = 413;
      throw err;
    }
    existing.workbook = patch.workbook;
    if (patch.workbook.projectTitle) existing.title = cleanStr(patch.workbook.projectTitle, 160);
    if (patch.workbook.subjectTag) existing.subjectTag = cleanStr(patch.workbook.subjectTag, 80);
    if (patch.workbook.accentColor) existing.accentColor = resolveAccent(patch.workbook.accentColor);
  }
  if (typeof patch.title === 'string' && patch.title.trim()) {
    existing.title = cleanStr(patch.title, 160);
    if (existing.workbook) existing.workbook.projectTitle = existing.title;
  }
  existing.updatedAt = Date.now();
  await persistRecord(existing);
  return existing;
}

module.exports = {
  ACCENT_THEMES,
  GRADE_LEVELS,
  DEPTH_CONFIG,
  proposeProjects,
  startGenerateProject,
  getProject,
  listByBook,
  updateProject,
  deleteProject,
  setAskForTests
};
