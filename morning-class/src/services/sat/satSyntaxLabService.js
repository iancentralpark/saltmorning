'use strict';

/**
 * SAT Syntax Lab.
 * 1. Heuristic scan of unscanned Reading & Writing questions (no model call).
 * 2. Cheap-model batch tagging of pending sentences.
 * 3. Claude lesson + workbook JSON for sentences a teacher has selected.
 */

const crypto = require('crypto');
const { query, table, isOpsDbEnabled, withTransaction } = require('../../db/pool');
const {
  askGemini,
  hasGeminiKey,
  isClaudeConfigured,
  CURRENT_FLASH_MODEL,
  DEFAULT_CLAUDE_MODEL
} = require('../geminiService');
const heuristic = require('./satSyntaxHeuristic');

const Q = () => table('sat_questions');
const S = () => table('sat_syntax_sentences');
const J = () => table('sat_syntax_jobs');

const AI_KEEP_MIN = 6;
const TAG_BATCH = 20;
const LESSON_CHUNK = 3;
const LESSON_CAP = 20;
const runningKinds = new Set();
let swept = false;

function httpError(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

function requireDb() {
  if (!isOpsDbEnabled()) throw httpError(503, '데이터베이스가 연결되지 않아 Syntax Lab을 쓸 수 없습니다.');
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { /* continue */ }
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch (e2) { /* continue */ }
  }
  const startObj = raw.indexOf('{');
  const endObj = raw.lastIndexOf('}');
  if (startObj >= 0 && endObj > startObj) {
    try { return JSON.parse(raw.slice(startObj, endObj + 1)); } catch (e3) { /* continue */ }
  }
  const startArr = raw.indexOf('[');
  const endArr = raw.lastIndexOf(']');
  if (startArr >= 0 && endArr > startArr) {
    try { return JSON.parse(raw.slice(startArr, endArr + 1)); } catch (e4) { /* continue */ }
  }
  return null;
}

function asItems(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && Array.isArray(parsed.items)) return parsed.items;
  if (parsed && Array.isArray(parsed.sentences)) return parsed.sentences;
  return [];
}

function clip(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  return s.slice(0, max).trim();
}

function limitWords(text, max) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length <= max) return words.join(' ');
  return words.slice(0, max).join(' ');
}

function complexityOf(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(1, Math.min(10, Math.round(n)));
}

function categoryOf(value) {
  const raw = String(value || '').trim();
  if (heuristic.isCategory(raw)) return raw;
  const hit = heuristic.CATEGORIES.find((c) => c.toLowerCase() === raw.toLowerCase());
  return hit || '';
}

function tagList(value, primary) {
  const src = Array.isArray(value) ? value : [];
  const out = [];
  src.forEach((item) => {
    const cat = categoryOf(item);
    if (!cat || cat === primary || out.indexOf(cat) >= 0) return;
    out.push(cat);
  });
  return out.slice(0, 4);
}

async function sweepInterrupted() {
  if (swept || !isOpsDbEnabled()) return;
  swept = true;
  try {
    await query(
      'UPDATE ' + J() +
        " SET status = 'error', error = '서버가 재시작되어 작업이 중단되었습니다.', updated_at = now()" +
        " WHERE status = 'running'"
    );
  } catch (e) {
    swept = false;
  }
}

function newId(prefix) {
  return prefix + '_' + crypto.randomBytes(6).toString('hex');
}

function hashSentence(sentence) {
  return crypto.createHash('sha256').update(heuristic.normalizeForHash(sentence)).digest('hex');
}

async function overview() {
  requireDb();
  const [rw, sentences, active] = await Promise.all([
    query(
      'SELECT count(*)::int AS total,' +
        ' count(*) FILTER (WHERE syntax_scanned)::int AS scanned,' +
        ' count(*) FILTER (WHERE NOT syntax_scanned)::int AS unscanned,' +
        " count(*) FILTER (WHERE NOT syntax_scanned AND lower(difficulty) = 'hard')::int AS unscanned_hard" +
        ' FROM ' + Q() + " WHERE section = 'rw'"
    ),
    query(
      'SELECT status, coalesce(primary_category, \'\') AS primary_category, count(*)::int AS n' +
        ' FROM ' + S() + ' GROUP BY status, primary_category'
    ),
    query(
      'SELECT id, kind, status, progress, error, updated_at FROM ' + J() +
        " WHERE status = 'running' ORDER BY created_at DESC LIMIT 1"
    )
  ]);
  const counts = { pending_ai: 0, analyzed: 0, selected: 0, rejected: 0 };
  const byCategory = {};
  heuristic.CATEGORIES.forEach((cat) => { byCategory[cat] = { analyzed: 0, selected: 0 }; });
  sentences.rows.forEach((row) => {
    if (counts[row.status] != null) counts[row.status] += row.n;
    if (byCategory[row.primary_category] && (row.status === 'analyzed' || row.status === 'selected')) {
      byCategory[row.primary_category][row.status] += row.n;
    }
  });
  const ready = await query(
    "SELECT count(*)::int AS n FROM " + S() + " WHERE status = 'selected' AND lesson IS NOT NULL"
  );
  const needsLesson = await query(
    "SELECT count(*)::int AS n FROM " + S() + " WHERE status = 'selected' AND lesson IS NULL"
  );
  const rwRow = rw.rows[0] || { total: 0, scanned: 0, unscanned: 0, unscanned_hard: 0 };
  return {
    rwTotal: rwRow.total,
    scanned: rwRow.scanned,
    unscanned: rwRow.unscanned,
    unscannedHard: rwRow.unscanned_hard,
    counts: counts,
    categories: heuristic.CATEGORIES.map((id) => ({
      id: id,
      analyzed: byCategory[id].analyzed,
      selected: byCategory[id].selected
    })),
    withLesson: ready.rows[0].n,
    needsLesson: needsLesson.rows[0].n,
    threshold: heuristic.THRESHOLD,
    aiKeepMin: AI_KEEP_MIN,
    tagModel: hasGeminiKey() ? CURRENT_FLASH_MODEL : (isClaudeConfigured() ? DEFAULT_CLAUDE_MODEL : ''),
    lessonModel: isClaudeConfigured() ? DEFAULT_CLAUDE_MODEL : (hasGeminiKey() ? CURRENT_FLASH_MODEL : ''),
    activeJob: active.rows[0] ? publicJob(active.rows[0]) : null
  };
}

function publicJob(row) {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    progress: row.progress || null,
    result: row.result || null,
    error: row.error || '',
    updatedAt: row.updated_at
  };
}

async function getJob(id) {
  requireDb();
  const r = await query('SELECT * FROM ' + J() + ' WHERE id = $1', [String(id || '')]);
  if (!r.rows[0]) return null;
  return publicJob(r.rows[0]);
}

async function insertJob(kind, ownerKey) {
  const id = newId('syn');
  await query(
    'INSERT INTO ' + J() + ' (id, owner_key, kind, status, progress) VALUES ($1, $2, $3, $4, $5::jsonb)',
    [id, String(ownerKey || ''), kind, 'running', JSON.stringify({ message: '시작' })]
  );
  return id;
}

async function patchJob(id, progress) {
  await query(
    'UPDATE ' + J() + ' SET progress = $2::jsonb, updated_at = now() WHERE id = $1',
    [id, JSON.stringify(progress || {})]
  );
}

async function finishJob(id, result) {
  await query(
    'UPDATE ' + J() + " SET status = 'done', result = $2::jsonb, progress = $3::jsonb, updated_at = now() WHERE id = $1",
    [id, JSON.stringify(result || {}), JSON.stringify({ message: '완료', ...(result || {}) })]
  );
}

async function failJob(id, message) {
  await query(
    'UPDATE ' + J() + " SET status = 'error', error = $2, updated_at = now() WHERE id = $1",
    [id, clip(message || '작업에 실패했습니다.', 500)]
  );
}

function startJob(kind, ownerKey, work) {
  requireDb();
  if (runningKinds.has(kind)) {
    throw httpError(409, '같은 종류의 작업이 이미 진행 중입니다.');
  }
  if (!isOpsDbEnabled()) throw httpError(503, '데이터베이스가 연결되지 않았습니다.');
  runningKinds.add(kind);
  const pending = insertJob(kind, ownerKey).then((id) => {
    setImmediate(() => {
      Promise.resolve()
        .then(() => work((progress) => patchJob(id, progress)))
        .then((result) => finishJob(id, result))
        .catch((e) => {
          console.warn('[syntax-lab]', kind, e && e.message);
          return failJob(id, e && e.message);
        })
        .finally(() => runningKinds.delete(kind));
    });
    return { jobId: id, status: 'running', kind: kind };
  }).catch((e) => {
    runningKinds.delete(kind);
    throw e;
  });
  return pending;
}

async function scanBatch(options, onProgress) {
  requireDb();
  const limit = clampInt(options && options.limit, 1, 200, 100);
  const hardOnly = !!(options && (options.hardOnly === true || options.hardOnly === 'true' || options.hardOnly === 1));
  if (onProgress) await onProgress({ message: '문항을 고르는 중', limit: limit, hardOnly: hardOnly });
  return withTransaction(async (client) => {
    const params = [limit];
    let sql = 'SELECT id, source_id, passage, stem FROM ' + Q() +
      " WHERE section = 'rw' AND syntax_scanned = false";
    if (hardOnly) sql += " AND lower(difficulty) = 'hard'";
    sql += ' ORDER BY created_at, id LIMIT $1 FOR UPDATE SKIP LOCKED';
    const rows = await client.query(sql, params);
    let candidates = 0;
    let duplicates = 0;
    for (let i = 0; i < rows.rows.length; i++) {
      const row = rows.rows[i];
      const found = heuristic.extractCandidates(row.passage, row.stem);
      for (let j = 0; j < found.length; j++) {
        const item = found[j];
        const inserted = await client.query(
          'INSERT INTO ' + S() +
            ' (id, question_id, source_id, sentence, sentence_hash, word_count, heuristic_score, signals, status)' +
            ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)' +
            ' ON CONFLICT (sentence_hash) DO NOTHING RETURNING id',
          [
            newId('stx'),
            row.id,
            row.source_id || '',
            item.sentence,
            hashSentence(item.sentence),
            item.wordCount,
            item.score,
            JSON.stringify(item.signals),
            'pending_ai'
          ]
        );
        if (inserted.rows[0]) candidates += 1;
        else duplicates += 1;
      }
      await client.query(
        'UPDATE ' + Q() + ' SET syntax_scanned = true, syntax_scanned_at = now(), updated_at = now() WHERE id = $1',
        [row.id]
      );
    }
    return {
      scanned: rows.rows.length,
      candidates: candidates,
      duplicates: duplicates,
      hardOnly: hardOnly,
      limit: limit
    };
  });
}

const TAG_CATEGORIES = heuristic.CATEGORIES.join(', ');

function tagPrompt(rows) {
  const payload = rows.map((row) => ({ id: row.id, sentence: row.sentence }));
  return [
    'You tag SAT Reading and Writing sentences for SYNTACTIC difficulty only.',
    'Ignore rare vocabulary. A long but simple sentence is not hard.',
    'Return JSON only: {"items":[{"id":"","complexity":1,"primary_category":"","tags":[],"core_skeleton_en":"","trap_summary_kr":"","keep":true}]}',
    'complexity is an integer 1-10 for sentence structure, not word difficulty.',
    'primary_category must be exactly one of: ' + TAG_CATEGORIES + '.',
    'tags is zero to three extra categories from that same list.',
    'core_skeleton_en is the grammatical spine with modifiers removed, 25 words or fewer.',
    'trap_summary_kr is one or two Korean sentences on how a Korean high-school reader misparses this structure.',
    'Set keep to false when complexity is below 6 or the sentence is not structurally hard.',
    'Return one item per input id. Do not drop ids.',
    JSON.stringify(payload)
  ].join('\n');
}

async function askTagger(prompt) {
  if (hasGeminiKey()) {
    return askGemini(prompt, {
      provider: 'gemini',
      model: CURRENT_FLASH_MODEL,
      responseMimeType: 'application/json',
      temperature: 0.2,
      maxOutputTokens: 8192,
      timeoutMs: 120000
    });
  }
  if (!isClaudeConfigured()) throw httpError(503, 'AI가 설정되지 않았습니다. GEMINI_API_KEY 또는 ANTHROPIC_API_KEY가 필요합니다.');
  return askGemini(prompt, {
    provider: 'claude',
    model: DEFAULT_CLAUDE_MODEL,
    responseMimeType: 'application/json',
    jsonThinking: 'off',
    maxOutputTokens: 8192,
    timeoutMs: 150000,
    noGeminiFallback: true
  });
}

async function askLesson(prompt) {
  if (isClaudeConfigured()) {
    return askGemini(prompt, {
      provider: 'claude',
      model: DEFAULT_CLAUDE_MODEL,
      responseMimeType: 'application/json',
      jsonThinking: 'off',
      maxOutputTokens: 12000,
      timeoutMs: 150000,
      noGeminiFallback: true
    });
  }
  if (!hasGeminiKey()) throw httpError(503, 'AI가 설정되지 않았습니다. ANTHROPIC_API_KEY 또는 GEMINI_API_KEY가 필요합니다.');
  return askGemini(prompt, {
    provider: 'gemini',
    model: CURRENT_FLASH_MODEL,
    responseMimeType: 'application/json',
    temperature: 0.3,
    maxOutputTokens: 12000,
    timeoutMs: 150000
  });
}

async function tagBatch(options, onProgress) {
  requireDb();
  const limit = clampInt(options && options.limit, 1, 40, TAG_BATCH);
  const rows = await query(
    'SELECT id, sentence, heuristic_score FROM ' + S() +
      " WHERE status = 'pending_ai' ORDER BY heuristic_score DESC, created_at LIMIT $1",
    [limit]
  );
  if (!rows.rows.length) {
    return { tagged: 0, kept: 0, rejected: 0, pendingLeft: 0 };
  }
  if (onProgress) await onProgress({ message: rows.rows.length + '문장 태깅 중', total: rows.rows.length });
  const reply = await askTagger(tagPrompt(rows.rows));
  const parsed = extractJson(reply && reply.text);
  const items = asItems(parsed);
  if (!items.length) throw httpError(502, 'AI가 구문 태그를 반환하지 않았습니다. 같은 배치를 다시 실행해 주세요.');
  const byId = {};
  items.forEach((item) => {
    if (item && item.id) byId[String(item.id)] = item;
  });
  let kept = 0;
  let rejected = 0;
  let missed = 0;
  const model = (reply && reply.model) || '';
  for (let i = 0; i < rows.rows.length; i++) {
    const row = rows.rows[i];
    const item = byId[row.id];
    if (!item) {
      missed += 1;
      continue;
    }
    const complexity = complexityOf(item.complexity);
    const category = categoryOf(item.primary_category) || (complexity >= AI_KEEP_MIN ? 'New_Pattern' : '');
    const skeleton = clip(item.core_skeleton_en || item.coreSkeletonEn || '', 400);
    const trap = clip(item.trap_summary_kr || item.trapSummaryKr || '', 600);
    const keep = item.keep !== false && complexity >= AI_KEEP_MIN && skeleton && category;
    await query(
      'UPDATE ' + S() +
        ' SET status = $2, complexity = $3, primary_category = $4, tags = $5::jsonb,' +
        ' core_skeleton_en = $6, trap_summary_kr = $7, updated_at = now()' +
        ' WHERE id = $1 AND status = $8',
      [
        row.id,
        keep ? 'analyzed' : 'rejected',
        complexity || null,
        category,
        JSON.stringify(tagList(item.tags, category)),
        skeleton,
        trap,
        'pending_ai'
      ]
    );
    if (keep) kept += 1;
    else rejected += 1;
  }
  const left = await query("SELECT count(*)::int AS n FROM " + S() + " WHERE status = 'pending_ai'");
  return {
    tagged: kept + rejected,
    kept: kept,
    rejected: rejected,
    missed: missed,
    pendingLeft: left.rows[0].n,
    model: model
  };
}

function contextSnippet(text, max) {
  const clean = String(text || '')
    .replace(/\[\[fig[^\]]*\]\]/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max).trim() + '…';
}

function lessonPrompt(rows) {
  const payload = rows.map((row) => ({
    id: row.id,
    category: row.primary_category,
    complexity: row.complexity,
    sentence: row.sentence,
    skeleton: row.core_skeleton_en,
    trap: row.trap_summary_kr,
    passage: contextSnippet(row.passage, 1600),
    question: contextSnippet(row.stem, 500)
  }));
  return [
    'You write a syntax lesson a Korean SAT teacher can read aloud while filming.',
    'The class is high school. Some students learned English only in Korea. Some already speak everyday English.',
    'Use the passage and the question so the explanation says what this sentence is doing in the item, not just how the grammar is named.',
    'Write Korean the way a teacher talks. Short sentences. Concrete. Quote the actual English words you are pointing at.',
    'If you use a grammar term (동격, 도치, 관계절, 분사), say in the next sentence which English words it is and what to do with them.',
    'Return JSON only: {"items":[{"id":"","formula":"","board_sentence":"","gist_kr":"","steps":["","",""],"efl_note_kr":"","heritage_note_kr":"","takeaway_en":"","takeaway_kr":""}]}',
    'formula is a board formula such as S + [ , Appositive , ] + V, using this sentence\'s real pattern.',
    'board_sentence keeps the original words. Wrap modifiers in [ ]. Put «S» immediately before the core subject and «V» immediately before the core verb.',
    'gist_kr is 4 to 6 spoken Korean sentences. Order: (1) what the sentence means in this passage, (2) the real subject and verb, quoted, (3) which chunk to skip or restore and why a student misreads it.',
    'steps has exactly 3 Korean strings, each 3 to 5 sentences, not a slogan:',
    '(1) separate the extra chunks and say which words they hang on,',
    '(2) read only the skeleton straight through and give the plain Korean,',
    '(3) put ellipsis or inversion back into ordinary order, quoting the words that moved.',
    'efl_note_kr is at least 3 sentences for students who studied English only from textbooks. Name the exact phrase they will treat as the main verb or the main point.',
    'heritage_note_kr is at least 3 sentences for students who speak everyday English. Name the written pattern that does not show up in speech.',
    'takeaway_en is one English sentence of at most 15 words, modifiers removed.',
    'takeaway_kr is one natural Korean sentence for the whole highlighted sentence.',
    'One item per input id. No text outside the JSON.',
    JSON.stringify(payload)
  ].join('\n');
}

function lessonFromItem(item) {
  if (!item) return null;
  const steps = Array.isArray(item.steps) ? item.steps.map((s) => clip(s, 900)).filter(Boolean) : [];
  const formula = clip(item.formula, 240);
  const board = clip(item.board_sentence || item.boardSentence || '', 1400);
  const gist = clip(item.gist_kr || item.gistKr || '', 1600);
  const efl = clip(item.efl_note_kr || item.eflNoteKr || '', 900);
  const heritage = clip(item.heritage_note_kr || item.heritageNoteKr || '', 900);
  const takeawayEn = limitWords(item.takeaway_en || item.takeawayEn || '', 15);
  const takeawayKr = clip(item.takeaway_kr || item.takeawayKr || '', 400);
  if (!formula || !board || !gist || steps.length < 3 || !efl || !heritage || !takeawayEn || !takeawayKr) return null;
  return {
    formula: formula,
    boardSentence: board,
    gistKr: gist,
    steps: steps.slice(0, 3),
    eflNoteKr: efl,
    heritageNoteKr: heritage,
    takeawayEn: takeawayEn,
    takeawayKr: takeawayKr
  };
}

async function generateLessons(options, onProgress) {
  requireDb();
  const force = !!(options && (options.force === true || options.force === 'true' || options.force === 1));
  const ids = Array.isArray(options && options.ids)
    ? options.ids.map((id) => String(id || '')).filter(Boolean).slice(0, LESSON_CAP)
    : [];
  const params = [];
  let sql = 'SELECT s.id, s.sentence, s.primary_category, s.complexity, s.core_skeleton_en, s.trap_summary_kr,' +
    ' q.passage, q.stem FROM ' + S() + ' s JOIN ' + Q() + ' q ON q.id = s.question_id' +
    " WHERE s.status = 'selected'";
  if (!force) sql += ' AND s.lesson IS NULL';
  if (ids.length) {
    params.push(ids);
    sql += ' AND s.id = ANY($' + params.length + '::text[])';
  }
  sql += ' ORDER BY s.complexity DESC NULLS LAST, s.heuristic_score DESC';
  if (!ids.length) {
    params.push(LESSON_CAP);
    sql += ' LIMIT $' + params.length;
  }
  const rows = await query(sql, params);
  const list = rows.rows;
  if (!list.length) return { generated: 0, failed: 0, remaining: 0 };
  let generated = 0;
  let failed = 0;
  let model = '';
  for (let offset = 0; offset < list.length; offset += LESSON_CHUNK) {
    const chunk = list.slice(offset, offset + LESSON_CHUNK);
    if (onProgress) {
      await onProgress({
        message: (offset + 1) + '–' + (offset + chunk.length) + ' / ' + list.length + ' 강의안 작성 중',
        done: offset,
        total: list.length
      });
    }
    const reply = await askLesson(lessonPrompt(chunk));
    model = (reply && reply.model) || model;
    const parsed = extractJson(reply && reply.text);
    const items = asItems(parsed);
    const byId = {};
    items.forEach((item) => {
      if (item && item.id) byId[String(item.id)] = item;
    });
    for (let i = 0; i < chunk.length; i++) {
      const lesson = lessonFromItem(byId[chunk[i].id]);
      if (!lesson) {
        failed += 1;
        continue;
      }
      const updated = await query(
        'UPDATE ' + S() +
          ' SET lesson = $2::jsonb, lesson_model = $3, updated_at = now()' +
          ' WHERE id = $1 AND status = $4 AND ($5::boolean OR lesson IS NULL) RETURNING id',
        [chunk[i].id, JSON.stringify(lesson), model, 'selected', force]
      );
      if (updated.rows[0]) generated += 1;
      else failed += 1;
    }
  }
  const left = await query(
    "SELECT count(*)::int AS n FROM " + S() + " WHERE status = 'selected' AND lesson IS NULL"
  );
  return { generated: generated, failed: failed, remaining: left.rows[0].n, model: model };
}

const STATUS_NEXT = {
  analyzed: ['selected', 'rejected'],
  selected: ['analyzed', 'rejected'],
  rejected: ['analyzed']
};

async function setStatus(id, status) {
  requireDb();
  const next = String(status || '');
  const row = await query('SELECT id, status FROM ' + S() + ' WHERE id = $1', [String(id || '')]);
  if (!row.rows[0]) throw httpError(404, '문장을 찾을 수 없습니다.');
  const allowed = STATUS_NEXT[row.rows[0].status] || [];
  if (allowed.indexOf(next) < 0) {
    throw httpError(400, '이 상태에서는 그렇게 바꿀 수 없습니다.');
  }
  await query(
    'UPDATE ' + S() + ' SET status = $2, updated_at = now() WHERE id = $1',
    [row.rows[0].id, next]
  );
  return { id: row.rows[0].id, status: next };
}

function mapSentence(row, withLesson) {
  const out = {
    id: row.id,
    questionId: row.question_id,
    sourceId: row.source_id,
    sentence: row.sentence,
    wordCount: row.word_count,
    heuristicScore: row.heuristic_score,
    signals: row.signals || [],
    status: row.status,
    complexity: row.complexity,
    primaryCategory: row.primary_category,
    tags: row.tags || [],
    coreSkeletonEn: row.core_skeleton_en,
    trapSummaryKr: row.trap_summary_kr,
    hasLesson: !!row.has_lesson || !!row.lesson,
    difficulty: row.difficulty || '',
    domain: row.domain || '',
    updatedAt: row.updated_at
  };
  if (withLesson) {
    out.lesson = row.lesson || null;
    out.passage = row.passage || '';
    out.stem = row.stem || '';
    out.choices = row.choices || [];
  }
  return out;
}

async function listSentences(filters) {
  requireDb();
  const f = filters || {};
  const where = [];
  const params = [];
  const statuses = ['pending_ai', 'analyzed', 'selected', 'rejected'];
  if (statuses.indexOf(f.status) >= 0) {
    params.push(f.status);
    where.push('s.status = $' + params.length);
  }
  if (f.category && heuristic.isCategory(f.category)) {
    params.push(f.category);
    where.push('s.primary_category = $' + params.length);
  }
  if (f.needsLesson === true || f.needsLesson === 'true' || f.needsLesson === '1') {
    where.push('s.lesson IS NULL');
    where.push("s.status = 'selected'");
  }
  const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const limit = clampInt(f.limit, 1, 100, 40);
  const offset = Math.max(0, Number(f.offset) || 0);
  params.push(limit);
  const limitRef = '$' + params.length;
  params.push(offset);
  const offsetRef = '$' + params.length;
  const [rows, total] = await Promise.all([
    query(
      'SELECT s.*, q.difficulty, q.domain, (s.lesson IS NOT NULL) AS has_lesson' +
        ' FROM ' + S() + ' s JOIN ' + Q() + ' q ON q.id = s.question_id' +
        clause +
        ' ORDER BY s.complexity DESC NULLS LAST, s.heuristic_score DESC, s.created_at' +
        ' LIMIT ' + limitRef + ' OFFSET ' + offsetRef,
      params
    ),
    query(
      'SELECT count(*)::int AS n FROM ' + S() + ' s' + clause,
      params.slice(0, params.length - 2)
    )
  ]);
  return {
    total: total.rows[0].n,
    offset: offset,
    sentences: rows.rows.map((row) => mapSentence(row, false))
  };
}

async function workbook(filters) {
  requireDb();
  const f = filters || {};
  const params = [];
  let sql = 'SELECT s.*, q.difficulty, q.domain, q.passage, q.stem, q.choices, true AS has_lesson FROM ' + S() +
    ' s JOIN ' + Q() + ' q ON q.id = s.question_id' +
    " WHERE s.status = 'selected' AND s.lesson IS NOT NULL";
  const ids = Array.isArray(f.ids) ? f.ids.map((id) => String(id || '')).filter(Boolean).slice(0, 200) : [];
  if (ids.length) {
    params.push(ids);
    sql += ' AND s.id = ANY($1::text[])';
  }
  if (f.category && heuristic.isCategory(f.category)) {
    params.push(f.category);
    sql += ' AND s.primary_category = $' + params.length;
  }
  sql += ' ORDER BY s.primary_category, s.complexity DESC NULLS LAST, s.created_at LIMIT 200';
  const rows = await query(sql, params);
  return {
    sentences: rows.rows.map((row) => mapSentence(row, true))
  };
}

module.exports = {
  CATEGORIES: heuristic.CATEGORIES,
  sweepInterrupted: sweepInterrupted,
  overview: overview,
  getJob: getJob,
  startJob: startJob,
  scanBatch: scanBatch,
  tagBatch: tagBatch,
  generateLessons: generateLessons,
  setStatus: setStatus,
  listSentences: listSentences,
  workbook: workbook,
  lessonFromItem: lessonFromItem,
  extractJson: extractJson
};
