'use strict';

/**
 * Oral Novel Debrief — Book Debrief Profile (Phase 1)
 *
 * Teacher uploads/pastes book text (or PDF) → Claude builds a structured
 * interview/grading profile → teacher verifies before student assignments.
 * Full book text is not persisted long-term (short excerpt only).
 */

const crypto = require('crypto');
const pdfParse = require('pdf-parse');
const JSZip = require('jszip');
const { askGemini, isClaudeConfigured, formatGeminiClientError } = require('./geminiService');
const { isOpsDbEnabled, query, table } = require('../db/pool');
const { HOST_SCHEMA, coerceHost } = require('./debriefHostService');

const MAX_TEXT_CHARS = 90000;
const MAX_PDF_BYTES = 100 * 1024 * 1024;
const EXCERPT_CHARS = 1200;
const JOB_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** @type {Map<string, object>} */
const books = new Map();
const AUTO_RETRY_LIMIT = 4;
let askOverride = null;

function setAskForTests(fn) {
  askOverride = typeof fn === 'function' ? fn : null;
}

const GRADE_BANDS = {
  elementary: 'Upper elementary (grades 3–5). Simple vocabulary in questions.',
  middle: 'Middle school (grades 6–8). Clear academic language.',
  high: 'High school. More analytical prompts, still accessible.'
};

function newId(prefix) {
  return prefix + '_' + crypto.randomBytes(6).toString('hex');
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
  const s = raw.indexOf('{');
  const e = raw.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try { return JSON.parse(raw.slice(s, e + 1)); } catch (e3) { /* continue */ }
  }
  return null;
}

async function askClaudeJson(system, prompt, opts) {
  opts = opts || {};
  if (askOverride) return askOverride(system, prompt, opts);
  if (!isClaudeConfigured()) {
    const err = new Error('Claude is not configured (set ANTHROPIC_API_KEY).');
    err.statusCode = 503;
    throw err;
  }
  try {
    const result = await askGemini(prompt, {
      provider: 'claude',
      noGeminiFallback: true,
      systemInstruction: system,
      temperature: opts.temperature != null ? opts.temperature : 0.35,
      maxOutputTokens: opts.maxOutputTokens || 12000,
      responseMimeType: 'application/json',
      model: claudeModel()
    });
    const text = (result && (result.answer || result.text)) || result;
    const parsed = extractJson(text);
    if (!parsed) {
      const err = new Error('AI returned invalid JSON for book profile.');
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

const SYSTEM_PROFILE = `You are an expert middle-school English literature coach designing an AI oral debrief interviewer.
Given book text, produce a Book Debrief Profile JSON used later for Socratic spoken interviews and rubric grading.
Do NOT invent major plot events that contradict the text. Prefer evidence-grounded questions.
Also pick one interview HOST character (main, symbolic, or iconic) with a TTS voice recipe.
Output JSON only.`;

function buildProfilePrompt({ title, author, gradeBand, text }) {
  const band = GRADE_BANDS[gradeBand] || GRADE_BANDS.middle;
  return [
    'Build a Book Debrief Profile for oral 1:1 AI interviews with Korean academy students learning English.',
    'title: ' + title,
    'author: ' + (author || '(unknown)'),
    'audience: ' + band,
    '',
    'JSON schema:',
    JSON.stringify({
      title: 'string',
      author: 'string',
      oneSentenceHook: 'string',
      summary: '2–4 paragraph plot summary',
      themes: ['theme'],
      characters: [{ name: '', role: '', traits: [], arc: '' }],
      host: HOST_SCHEMA,
      plotBeats: [{ label: 'Ch.1 / Part', summary: '', keyEvents: [''] }],
      vocabulary: [{ word: '', context: '', glossKo: '' }],
      properNouns: ['names places for STT hints'],
      questionBank: {
        comprehension: [{ q: '', expectedPoints: [''] }],
        evidence: [{ q: '', expectedPoints: [''] }],
        criticalThinking: [{ q: '', expectedPoints: [''] }],
        socraticFollowups: ['Follow-up when answer is short']
      },
      rubricAnchors: {
        comprehension: { '4': '', '3': '', '2': '', '1': '' },
        evidence: { '4': '', '3': '', '2': '', '1': '' },
        criticalThinking: { '4': '', '3': '', '2': '', '1': '' },
        oralFluency: { '4': '', '3': '', '2': '', '1': '' }
      },
      interviewOpening: 'First spoken prompt AS the host character',
      interviewClosing: 'How the host wraps up the session'
    }, null, 2),
    '',
    'Requirements:',
    '- At least 8 comprehension, 6 evidence, 6 criticalThinking questions.',
    '- At least 8 socraticFollowups.',
    '- properNouns: character/place names that Whisper should hear correctly.',
    '- Rubric anchors must be book-specific, not generic.',
    '- Keep questions speakable aloud (short stems).',
    '- host: pick ONE character students will love hearing from (main protagonist OR a symbolic/iconic figure). Prefer distinctive personality over a bland narrator.',
    '- host.appearancePrompt: ONE short ask a child would recognize, e.g. "baby dragon from My Father\'s Dragon" or "boy with freckles and a red baseball cap from Wonder". Must match characters[] for that name. Max ~20 words. No trait dump, no setting/room, and do not say sticker, paper doll, chibi, or bobblehead. The avatar is a painted picture-book character on white (not a film likeness).',
    '- host.voice: match gender/age; pick OpenAI + Gemini voice ids from the allowed lists only.',
    '- interviewOpening / interviewClosing: written in the host\'s first-person voice.',
    '',
    'BOOK TEXT (may be truncated):',
    String(text || '').slice(0, MAX_TEXT_CHARS)
  ].join('\n');
}

function coerceProfile(raw, fallback) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const arr = (v) => (Array.isArray(v) ? v : []);
  const questions = (list) => arr(list).slice(0, 20).map((q) => ({
    q: String((q && (q.q || q.question)) || '').trim(),
    expectedPoints: arr(q && q.expectedPoints).map((x) => String(x || '').trim()).filter(Boolean).slice(0, 6)
  })).filter((q) => q.q);
  const bandScore = (obj) => {
    const o = obj && typeof obj === 'object' ? obj : {};
    const out = {};
    ['4', '3', '2', '1'].forEach((k) => {
      out[k] = String(o[k] || '').trim();
    });
    return out;
  };
  const out = {
    title: String(p.title || fallback.title || '').trim(),
    author: String(p.author || fallback.author || '').trim(),
    oneSentenceHook: String(p.oneSentenceHook || '').trim(),
    summary: String(p.summary || '').trim(),
    themes: arr(p.themes).map((t) => String(t || '').trim()).filter(Boolean).slice(0, 12),
    characters: arr(p.characters).slice(0, 20).map((c) => ({
      name: String((c && c.name) || '').trim(),
      role: String((c && c.role) || '').trim(),
      traits: arr(c && c.traits).map((t) => String(t || '').trim()).filter(Boolean).slice(0, 8),
      arc: String((c && c.arc) || '').trim()
    })).filter((c) => c.name),
    plotBeats: arr(p.plotBeats).slice(0, 30).map((b) => ({
      label: String((b && b.label) || '').trim(),
      summary: String((b && b.summary) || '').trim(),
      keyEvents: arr(b && b.keyEvents).map((e) => String(e || '').trim()).filter(Boolean).slice(0, 8)
    })).filter((b) => b.label || b.summary),
    vocabulary: arr(p.vocabulary).slice(0, 40).map((v) => ({
      word: String((v && v.word) || '').trim(),
      context: String((v && v.context) || '').trim(),
      glossKo: String((v && (v.glossKo || v.gloss)) || '').trim()
    })).filter((v) => v.word),
    properNouns: arr(p.properNouns).map((n) => String(n || '').trim()).filter(Boolean).slice(0, 80),
    questionBank: {
      comprehension: questions(p.questionBank && p.questionBank.comprehension),
      evidence: questions(p.questionBank && p.questionBank.evidence),
      criticalThinking: questions(p.questionBank && p.questionBank.criticalThinking),
      socraticFollowups: arr(p.questionBank && p.questionBank.socraticFollowups)
        .map((x) => String(x || '').trim()).filter(Boolean).slice(0, 20)
    },
    rubricAnchors: {
      comprehension: bandScore(p.rubricAnchors && p.rubricAnchors.comprehension),
      evidence: bandScore(p.rubricAnchors && p.rubricAnchors.evidence),
      criticalThinking: bandScore(p.rubricAnchors && p.rubricAnchors.criticalThinking),
      oralFluency: bandScore(p.rubricAnchors && p.rubricAnchors.oralFluency)
    },
    interviewOpening: String(p.interviewOpening || '').trim(),
    interviewClosing: String(p.interviewClosing || '').trim()
  };
  out.host = coerceHost(p.host || p.interviewHost || p.avatarCharacter, out);
  return out;
}

function touch(book, patch) {
  Object.assign(book, patch || {});
  book.updatedAt = Date.now();
}

function publicBook(book, opts) {
  opts = opts || {};
  const hostAvatar = require('./debriefHostAvatarService');
  const out = {
    id: book.id,
    title: book.title,
    author: book.author,
    gradeBand: book.gradeBand,
    lexileLevel: book.lexileLevel || null,
    sourceType: book.sourceType,
    sourceExcerpt: book.sourceExcerpt || '',
    novelStudyJobId: book.novelStudyJobId || null,
    isVerified: !!book.isVerified,
    status: book.status,
    progress: book.progress,
    message: book.message || '',
    error: book.error || undefined,
    canResume: book.status === 'error' && !!(book._sourceText || book.sourceText),
    createdBy: book.createdBy,
    createdAt: book.createdAt,
    updatedAt: book.updatedAt,
    hostAssets: hostAvatar.publicAssets(book)
  };
  if (opts.includeProfile !== false && book.debriefProfile) {
    out.debriefProfile = book.debriefProfile;
  }
  return out;
}

async function persistBook(book) {
  if (!book || book._cancelled || !books.has(book.id)) return;
  if (!isOpsDbEnabled()) return;
  await query(
    'INSERT INTO ' + table('debrief_books') + ' (' +
      'id, title, author, grade_band, lexile_level, source_type, source_excerpt, novel_study_job_id, ' +
      'debrief_profile, is_verified, status, progress, message, error, created_by, created_at, updated_at, ' +
      'source_text, auto_retries, host_assets, host_still, host_still_mime' +
    ') VALUES (' +
      '$1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,to_timestamp($16/1000.0),to_timestamp($17/1000.0),$18,$19,$20::jsonb,$21,$22' +
    ') ON CONFLICT (id) DO UPDATE SET ' +
      'title = EXCLUDED.title, author = EXCLUDED.author, grade_band = EXCLUDED.grade_band, ' +
      'lexile_level = EXCLUDED.lexile_level, source_type = EXCLUDED.source_type, ' +
      'source_excerpt = EXCLUDED.source_excerpt, novel_study_job_id = EXCLUDED.novel_study_job_id, ' +
      'debrief_profile = EXCLUDED.debrief_profile, is_verified = EXCLUDED.is_verified, ' +
      'status = EXCLUDED.status, progress = EXCLUDED.progress, message = EXCLUDED.message, ' +
      'error = EXCLUDED.error, updated_at = EXCLUDED.updated_at, ' +
      'source_text = EXCLUDED.source_text, auto_retries = EXCLUDED.auto_retries, ' +
      'host_assets = EXCLUDED.host_assets, host_still = EXCLUDED.host_still, ' +
      'host_still_mime = EXCLUDED.host_still_mime',
    [
      book.id,
      book.title,
      book.author || '',
      book.gradeBand || 'middle',
      book.lexileLevel || null,
      book.sourceType || 'text',
      book.sourceExcerpt || '',
      book.novelStudyJobId || null,
      JSON.stringify(book.debriefProfile || {}),
      !!book.isVerified,
      book.status || 'ready',
      Number(book.progress) || 0,
      book.message || '',
      book.error || null,
      book.createdBy || '',
      book.createdAt || Date.now(),
      book.updatedAt || Date.now(),
      book._cancelled ? '' : String(book._sourceText || book.sourceText || ''),
      Number(book.autoRetries) || 0,
      JSON.stringify(book.hostAssets || {}),
      book.hostStill || null,
      book.hostStillMime || null
    ]
  );
}

function rowToBook(row) {
  return {
    id: row.id,
    title: row.title,
    author: row.author || '',
    gradeBand: row.grade_band || 'middle',
    lexileLevel: row.lexile_level || null,
    sourceType: row.source_type || 'text',
    sourceExcerpt: row.source_excerpt || '',
    novelStudyJobId: row.novel_study_job_id || null,
    debriefProfile: row.debrief_profile || {},
    isVerified: !!row.is_verified,
    status: row.status || 'ready',
    progress: Number(row.progress) || 0,
    message: row.message || '',
    error: row.error || null,
    sourceText: row.source_text || '',
    _sourceText: row.source_text || '',
    autoRetries: Number(row.auto_retries) || 0,
    hostAssets: row.host_assets || {},
    hostStill: row.host_still || null,
    hostStillMime: row.host_still_mime || null,
    createdBy: row.created_by || '',
    createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
    updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now()
  };
}

function touchHostAssets(id, hostAssets, hostStill, hostStillMime) {
  const book = books.get(String(id));
  if (!book) return;
  book.hostAssets = hostAssets || {};
  if (hostStill != null) book.hostStill = hostStill;
  if (hostStillMime != null) book.hostStillMime = hostStillMime;
  book.updatedAt = Date.now();
}

async function loadBookFromDb(id) {
  if (!isOpsDbEnabled()) return null;
  const r = await query(
    'SELECT * FROM ' + table('debrief_books') + ' WHERE id = $1 LIMIT 1',
    [String(id)]
  );
  return r.rows[0] ? rowToBook(r.rows[0]) : null;
}

function pruneMemory() {
  const now = Date.now();
  for (const [id, book] of books.entries()) {
    if (book.status === 'generating') continue;
    if (now - (book.updatedAt || book.createdAt || 0) > JOB_TTL_MS) books.delete(id);
  }
}

function retryCount(book) {
  const n = Number(book && book.autoRetries);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function sourceOf(book) {
  return String((book && (book._sourceText || book.sourceText)) || '');
}

function friendlyFail(err) {
  const msg = String(err && err.message || '');
  if (/invalid JSON/i.test(msg)) return 'AI 응답이 깨졌습니다.';
  return msg || '프로필 생성에 실패했습니다.';
}

function canAutoRetry(book, err) {
  if (!book || book._cancelled || book.status === 'cancelled') return false;
  if (!sourceOf(book)) return false;
  if (err && (err.statusCode === 400 || err.statusCode === 503)) return false;
  return retryCount(book) < AUTO_RETRY_LIMIT;
}

function keptProgress(book) {
  const n = Number(book && book.progress);
  if (Number.isFinite(n) && n > 0 && n < 100) return n;
  return 25;
}

async function runGenerate(book) {
  if (!book || book._cancelled || book._running || !books.has(book.id)) return;
  book._running = true;
  book._resumeScheduled = false;
  let again = false;
  try {
    const text = sourceOf(book);
    book._sourceText = text;
    if (text.length < 200) {
      const err = new Error('본문이 없어 이어서 만들 수 없습니다. 삭제 후 다시 만들어 주세요.');
      err.statusCode = 400;
      throw err;
    }
    touch(book, {
      status: 'generating',
      progress: Math.max(25, keptProgress(book)),
      message: retryCount(book)
        ? ('끝난 지점부터 다시 시도합니다 (' + retryCount(book) + '/' + AUTO_RETRY_LIMIT + ').')
        : '줄거리·인물·질문 은행 생성 중…',
      error: null
    });
    await persistBook(book);
    const raw = await askClaudeJson(
      SYSTEM_PROFILE,
      buildProfilePrompt({
        title: book.title,
        author: book.author,
        gradeBand: book.gradeBand,
        text: book._sourceText
      }),
      { maxOutputTokens: 12000 }
    );
    if (book._cancelled || !books.has(book.id)) return;
    touch(book, { progress: 80, message: '프로필 정리 중…' });
    const profile = coerceProfile(raw, { title: book.title, author: book.author });
    if (!profile.summary || profile.questionBank.comprehension.length < 4) {
      const err = new Error('프로필이 너무 빈약합니다. 본문을 더 넣거나 다시 시도해 주세요.');
      err.statusCode = 502;
      throw err;
    }
    book._sourceText = '';
    book.sourceText = '';
    book.autoRetries = 0;
    touch(book, {
      status: 'ready',
      progress: 100,
      message: '초안 완료 — 검수 후 Verified로 표시하세요.',
      debriefProfile: profile,
      error: null
    });
    await persistBook(book);
    try {
      require('./debriefHostAvatarService').queueGenerate(book.id);
    } catch (avatarErr) {
      console.warn('[debrief] host avatar queue failed', avatarErr.message);
    }
  } catch (e) {
    if (book._cancelled || !books.has(book.id)) return;
    if (canAutoRetry(book, e)) {
      const n = retryCount(book) + 1;
      book.autoRetries = n;
      touch(book, {
        status: 'generating',
        progress: keptProgress(book),
        error: null,
        message: friendlyFail(e) + ' 끝난 지점부터 다시 시도합니다 (' + n + '/' + AUTO_RETRY_LIMIT + ').'
      });
      await persistBook(book);
      again = true;
      const wait = askOverride ? 0 : 1200 * n;
      setTimeout(() => {
        book._running = false;
        void runGenerate(book);
      }, wait);
      return;
    }
    const stuck = !sourceOf(book);
    touch(book, {
      status: 'error',
      progress: keptProgress(book),
      error: stuck
        ? '생성이 중간에 멈췄습니다. 삭제 후 다시 만들어 주세요.'
        : (friendlyFail(e) + ' 이어서 만들기를 누르면 다시 시도합니다.'),
      message: stuck
        ? '생성이 중간에 멈췄습니다. 삭제 후 다시 만들어 주세요.'
        : '이어서 만들 수 있습니다'
    });
    await persistBook(book);
    console.error('debrief book job', book.id, e);
  } finally {
    if (!again) book._running = false;
  }
}

async function reconcile(book) {
  if (!book || book.status !== 'generating' || book._running || book._cancelled) return book;
  const text = sourceOf(book);
  if (text && retryCount(book) < AUTO_RETRY_LIMIT) {
    book._sourceText = text;
    if (!book._resumeScheduled) {
      book._resumeScheduled = true;
      setImmediate(() => { void runGenerate(book); });
    }
    return book;
  }
  touch(book, {
    status: 'error',
    progress: keptProgress(book),
    error: text
      ? '여러 번 실패했습니다. 이어서 만들기를 누르면 다시 시도합니다.'
      : '생성이 중간에 멈췄습니다. 삭제 후 다시 만들어 주세요.',
    message: text
      ? '이어서 만들 수 있습니다'
      : '생성이 중간에 멈췄습니다. 삭제 후 다시 만들어 주세요.'
  });
  await persistBook(book);
  return book;
}

async function getBook(id, ownerKey) {
  pruneMemory();
  const key = String(id || '');
  const live = books.get(key);
  if (live && live._running) return live;
  let book = live || await loadBookFromDb(id);
  if (!book) return null;
  if (ownerKey && book.createdBy && book.createdBy !== String(ownerKey) && book.status === 'generating') {
    return null;
  }
  if (live && live._sourceText) book._sourceText = live._sourceText;
  books.set(book.id, book);
  await reconcile(book);
  return book;
}

async function listBooks(opts) {
  opts = opts || {};
  const limit = Math.min(100, Math.max(1, Number(opts.limit) || 50));
  const verifiedOnly = !!opts.verifiedOnly;
  if (isOpsDbEnabled()) {
    const r = await query(
      'SELECT * FROM ' + table('debrief_books') +
        (verifiedOnly ? ' WHERE is_verified = true' : '') +
        ' ORDER BY updated_at DESC LIMIT $1',
      [limit]
    );
    const out = [];
    for (const row of r.rows) {
      const fresh = rowToBook(row);
      const live = books.get(fresh.id);
      if (live && live._running) {
        out.push(publicBook(live, { includeProfile: !!opts.includeProfile }));
        continue;
      }
      if (live && live._sourceText) fresh._sourceText = live._sourceText;
      books.set(fresh.id, fresh);
      await reconcile(fresh);
      out.push(publicBook(fresh, { includeProfile: !!opts.includeProfile }));
    }
    return out;
  }
  pruneMemory();
  const rows = Array.from(books.values())
    .filter((b) => (verifiedOnly ? b.isVerified : true))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, limit);
  const out = [];
  for (const book of rows) {
    if (!book._running) await reconcile(book);
    out.push(publicBook(book, { includeProfile: !!opts.includeProfile }));
  }
  return out;
}

function bookFileError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

function assertBookFileSize(buf, label) {
  if (!buf || !buf.length) throw bookFileError(label + ' 파일이 비어 있습니다.');
  if (buf.length > MAX_PDF_BYTES) {
    throw bookFileError(label + '는 ' + Math.round(MAX_PDF_BYTES / (1024 * 1024)) + 'MB 이하로 올려 주세요.');
  }
}

async function extractPdfText(buf) {
  assertBookFileSize(buf, 'PDF');
  const parsed = await pdfParse(buf);
  const text = String((parsed && parsed.text) || '').replace(/\s+\n/g, '\n').trim();
  if (text.length < 200) {
    throw bookFileError('PDF에서 텍스트를 거의 읽지 못했습니다. 스캔본이 아닌 텍스트 PDF를 올려 주세요.');
  }
  return text;
}

function decodeXmlText(text) {
  return String(text || '')
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, hex) {
      const code = parseInt(hex, 16);
      return code ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, function (_, num) {
      const code = parseInt(num, 10);
      return code ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function htmlToText(html) {
  const stripped = String(html || '')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|section)>/gi, '\n');
  return decodeXmlText(stripped.replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function findZipEntry(zip, path) {
  if (!path) return null;
  const direct = zip.file(path);
  if (direct && !direct.dir) return direct;
  const want = String(path).replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  const hit = Object.keys(zip.files).find((name) => {
    if (zip.files[name].dir) return false;
    return name.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase() === want;
  });
  return hit ? zip.file(hit) : null;
}

function zipJoin(baseDir, href) {
  let clean = String(href || '').split('#')[0].split('?')[0];
  try { clean = decodeURIComponent(clean); } catch (e) { /* keep raw */ }
  const parts = (baseDir ? baseDir + '/' + clean : clean).split('/');
  const out = [];
  parts.forEach((part) => {
    if (!part || part === '.') return;
    if (part === '..') out.pop();
    else out.push(part);
  });
  return out.join('/');
}

function isChapterHref(href, media) {
  return /html|xml/i.test(media || '') || /\.x?html?$/i.test(href || '');
}

async function extractEpubText(buf) {
  assertBookFileSize(buf, 'EPUB');
  let zip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch (e) {
    throw bookFileError('EPUB 파일을 열 수 없습니다.');
  }
  const names = Object.keys(zip.files);
  if (names.some((name) => /encryption\.xml$/i.test(name))) {
    throw bookFileError('잠긴 EPUB은 읽을 수 없습니다. DRM이 없는 파일을 올려 주세요.');
  }
  const container = findZipEntry(zip, 'META-INF/container.xml');
  let opfPath = '';
  if (container) {
    const xml = await container.async('string');
    const root = xml.match(/full-path\s*=\s*["']([^"']+)["']/i);
    if (root) opfPath = root[1];
  }
  if (!opfPath) {
    opfPath = names.find((name) => /\.opf$/i.test(name) && !zip.files[name].dir) || '';
  }
  const opfEntry = findZipEntry(zip, opfPath);
  const baseDir = opfPath.includes('/') ? opfPath.replace(/\/[^/]+$/, '') : '';
  const chapters = [];
  if (opfEntry) {
    const opf = await opfEntry.async('string');
    const manifest = {};
    const itemRe = /<item\b[^>]*>/gi;
    let match;
    while ((match = itemRe.exec(opf))) {
      const tag = match[0];
      const id = (tag.match(/\bid\s*=\s*["']([^"']+)["']/i) || [])[1];
      const href = (tag.match(/\bhref\s*=\s*["']([^"']+)["']/i) || [])[1];
      const media = (tag.match(/\bmedia-type\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
      const props = (tag.match(/\bproperties\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
      if (id && href) manifest[id] = { href, media, props };
    }
    const refRe = /<itemref\b[^>]*>/gi;
    while ((match = refRe.exec(opf))) {
      const tag = match[0];
      const idref = (tag.match(/\bidref\s*=\s*["']([^"']+)["']/i) || [])[1];
      const linear = (tag.match(/\blinear\s*=\s*["']([^"']+)["']/i) || [])[1];
      const item = idref && manifest[idref];
      if (!item || (linear && linear.toLowerCase() === 'no')) continue;
      if (/nav/i.test(item.props)) continue;
      if (/(^|\/)(nav|toc)\.x?html?$/i.test(item.href)) continue;
      if (!isChapterHref(item.href, item.media)) continue;
      chapters.push(item.href);
    }
  }
  const hrefs = chapters.length ? chapters : names.filter((name) => {
    return /\.x?html?$/i.test(name) && !zip.files[name].dir && !/(^|\/)(nav|toc|cover)\b/i.test(name);
  });
  const chunks = [];
  for (const href of hrefs) {
    const path = hrefs === chapters ? zipJoin(baseDir, href) : href;
    const entry = findZipEntry(zip, path) || findZipEntry(zip, href);
    if (!entry) continue;
    const text = htmlToText(await entry.async('string'));
    if (text) chunks.push(text);
  }
  const text = chunks.join('\n\n').replace(/\s+\n/g, '\n').trim();
  if (text.length < 200) {
    throw bookFileError('EPUB에서 본문을 거의 읽지 못했습니다. 잠기지 않은 텍스트 EPUB을 올려 주세요.');
  }
  return text;
}

function isEpubUpload(file) {
  const name = String((file && file.originalname) || '').toLowerCase();
  const mime = String((file && file.mimetype) || '').toLowerCase();
  return name.endsWith('.epub') || mime === 'application/epub+zip';
}

function normalizeGradeBand(v) {
  const s = String(v || 'middle').toLowerCase();
  if (s === 'elementary' || s === 'elem' || s === 'e') return 'elementary';
  if (s === 'high' || s === 'hs' || s === 'h') return 'high';
  return 'middle';
}

function startGenerateJob(opts, ownerKey) {
  pruneMemory();
  const title = String((opts && opts.title) || '').trim();
  const author = String((opts && opts.author) || '').trim();
  const gradeBand = normalizeGradeBand(opts && opts.gradeBand);
  let text = String((opts && opts.text) || '').trim();
  if (!title) {
    const err = new Error('책 제목을 입력하세요.');
    err.statusCode = 400;
    throw err;
  }
  if (text.length < 200) {
    const err = new Error('책 본문이 너무 짧습니다. 텍스트를 더 붙여넣거나 PDF·EPUB을 올려 주세요.');
    err.statusCode = 400;
    throw err;
  }
  if (text.length > MAX_TEXT_CHARS + 20000) {
    text = text.slice(0, MAX_TEXT_CHARS);
  }

  const id = newId('dbk');
  const now = Date.now();
  const book = {
    id,
    title,
    author,
    gradeBand,
    lexileLevel: String((opts && opts.lexileLevel) || '').trim() || null,
    sourceType: (opts && opts.sourceType) || 'text',
    sourceExcerpt: text.slice(0, EXCERPT_CHARS),
    novelStudyJobId: (opts && opts.novelStudyJobId) || null,
    debriefProfile: null,
    isVerified: false,
    status: 'generating',
    progress: 8,
    message: 'Claude가 Book Debrief Profile을 만드는 중…',
    error: null,
    createdBy: String(ownerKey || ''),
    createdAt: now,
    updatedAt: now,
    sourceText: text,
    _sourceText: text,
    autoRetries: 0
  };
  books.set(id, book);
  persistBook(book).catch((e) => console.warn('[debrief] persist start', e.message));
  setImmediate(() => { void runGenerate(book); });
  return publicBook(book);
}

async function resumeBook(id) {
  const book = await getBook(id, null);
  if (!book) {
    const err = new Error('책을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  if (book.status === 'ready' && book.debriefProfile) return publicBook(book);
  if (book._running) return publicBook(book);
  const text = sourceOf(book);
  if (text.length < 200) {
    const err = new Error('본문이 없어 이어서 만들 수 없습니다. 삭제 후 다시 만들어 주세요.');
    err.statusCode = 400;
    throw err;
  }
  book._cancelled = false;
  book._sourceText = text;
  book.autoRetries = 0;
  book.status = 'generating';
  books.set(book.id, book);
  setImmediate(() => { void runGenerate(book); });
  return publicBook(book);
}

async function startGenerateFromPdf(opts, ownerKey, file) {
  if (!file || !file.buffer) {
    const err = new Error('PDF 또는 EPUB 파일이 필요합니다.');
    err.statusCode = 400;
    throw err;
  }
  const epub = isEpubUpload(file);
  const text = epub ? await extractEpubText(file.buffer) : await extractPdfText(file.buffer);
  return startGenerateJob({
    title: (opts && opts.title) || (file.originalname || '').replace(/\.(pdf|epub)$/i, '') || 'Untitled',
    author: opts && opts.author,
    gradeBand: opts && opts.gradeBand,
    lexileLevel: opts && opts.lexileLevel,
    novelStudyJobId: opts && opts.novelStudyJobId,
    text,
    sourceType: epub ? 'epub' : 'pdf'
  }, ownerKey);
}

async function setVerified(id, verified, ownerKey) {
  const book = await getBook(id, null);
  if (!book) {
    const err = new Error('책을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  if (book.status !== 'ready' || !book.debriefProfile) {
    const err = new Error('생성이 끝난 초안만 검수할 수 있습니다.');
    err.statusCode = 400;
    throw err;
  }
  touch(book, {
    isVerified: !!verified,
    message: verified ? 'Verified — 과제 부여에 사용 가능' : '초안 (미검수)'
  });
  books.set(book.id, book);
  await persistBook(book);
  return publicBook(book);
}

async function updateProfile(id, profilePatch, ownerKey) {
  const book = await getBook(id, null);
  if (!book) {
    const err = new Error('책을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  const prevHost = book.debriefProfile && book.debriefProfile.host;
  const next = coerceProfile(
    Object.assign({}, book.debriefProfile || {}, profilePatch || {}),
    { title: book.title, author: book.author }
  );
  touch(book, {
    debriefProfile: next,
    isVerified: false,
    message: '프로필 수정됨 — 다시 검수해 주세요.',
    status: 'ready'
  });
  if (profilePatch && profilePatch.title) book.title = String(profilePatch.title).trim() || book.title;
  if (profilePatch && profilePatch.author != null) book.author = String(profilePatch.author).trim();
  books.set(book.id, book);
  await persistBook(book);
  // Only requeue avatar when visual identity fields change (or host newly appears).
  if (next.host && next.host.name && hostVisualChanged(prevHost, next.host)) {
    try {
      require('./debriefHostAvatarService').queueGenerate(book.id, { force: true });
    } catch (avatarErr) {
      console.warn('[debrief] host avatar requeue failed', avatarErr.message);
    }
  }
  return publicBook(book);
}

function hostVisualChanged(a, b) {
  if (!b || !b.name) return false;
  if (!a || !a.name) return true;
  return a.name !== b.name
    || a.gender !== b.gender
    || a.ageBand !== b.ageBand
    || String(a.appearancePrompt || '') !== String(b.appearancePrompt || '');
}

function queueHostAvatar(bookId, force) {
  try {
    require('./debriefHostAvatarService').queueGenerate(bookId, { force: !!force });
  } catch (avatarErr) {
    console.warn('[debrief] host avatar requeue failed', avatarErr.message);
  }
}

/**
 * Teacher override: edit host fields, force Salty, optionally regenerate avatar.
 * Body: { useSalty?, host?, interviewOpening?, interviewClosing?, regenAvatar? }
 */
async function updateHost(id, body, ownerKey) {
  body = body || {};
  const book = await getBook(id, null);
  if (!book) {
    const err = new Error('책을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  if (book.status !== 'ready' || !book.debriefProfile) {
    const err = new Error('생성이 끝난 초안만 호스트를 수정할 수 있습니다.');
    err.statusCode = 400;
    throw err;
  }
  const profile = Object.assign({}, book.debriefProfile);
  const prevHost = profile.host || null;
  const useSalty = body.useSalty === true || body.clear === true || body.host === null;

  if (useSalty) {
    profile.host = null;
    if (body.interviewOpening != null) {
      profile.interviewOpening = String(body.interviewOpening || '').trim().slice(0, 600);
    }
    if (body.interviewClosing != null) {
      profile.interviewClosing = String(body.interviewClosing || '').trim().slice(0, 600);
    }
    touch(book, {
      debriefProfile: profile,
      isVerified: false,
      message: '호스트: Salty (기본) — 다시 검수해 주세요.',
      status: 'ready'
    });
    books.set(book.id, book);
    await persistBook(book);
    return publicBook(book);
  }

  const incoming = body.host && typeof body.host === 'object' ? body.host : body;
  const host = coerceHost(Object.assign({}, prevHost || {}, incoming || {}), profile);
  if (!host || !host.name) {
    const err = new Error('호스트 이름이 필요합니다. characters[]에서 고르거나 직접 입력하세요.');
    err.statusCode = 400;
    throw err;
  }
  profile.host = host;
  if (body.interviewOpening != null) {
    profile.interviewOpening = String(body.interviewOpening || '').trim().slice(0, 600);
  }
  if (body.interviewClosing != null) {
    profile.interviewClosing = String(body.interviewClosing || '').trim().slice(0, 600);
  }

  touch(book, {
    debriefProfile: profile,
    isVerified: false,
    message: '호스트 수정됨 — 다시 검수해 주세요.',
    status: 'ready'
  });
  books.set(book.id, book);
  await persistBook(book);

  // Default: regen avatar when look/name changed; skip if teacher set regenAvatar:false.
  const shouldRegenAvatar = body.regenAvatar === true
    || (body.regenAvatar !== false && hostVisualChanged(prevHost, host));
  if (shouldRegenAvatar) queueHostAvatar(book.id, true);
  return publicBook(book);
}

const SYSTEM_HOST_REGEN = `You pick one interview HOST character for a middle-school oral debrief about a novel.
Stay school-safe. Prefer a distinctive main, symbolic, or iconic character students will enjoy.
Output JSON only with host + first-person interviewOpening + interviewClosing.`;

function buildHostRegenPrompt(book, preferredName) {
  const p = book.debriefProfile || {};
  return [
    'Book: ' + (book.title || p.title || ''),
    'Author: ' + (book.author || p.author || ''),
    'Hook: ' + (p.oneSentenceHook || ''),
    'Themes: ' + ((p.themes || []).join(', ')),
    'Characters JSON: ' + JSON.stringify(p.characters || []),
    preferredName
      ? ('Teacher prefers this character as host: ' + preferredName + '. Use them unless impossible.')
      : 'Pick the best host (may differ from the current one).',
    'Current host (may replace): ' + JSON.stringify(p.host || null),
    '',
    'Return JSON:',
    JSON.stringify({
      host: HOST_SCHEMA,
      interviewOpening: 'First spoken greeting AS the host (no question mark preferred)',
      interviewClosing: 'How the host wraps up warmly'
    }, null, 2),
    'Requirements:',
    '- host.appearancePrompt: ONE short ask a child would recognize (e.g. "baby dragon from My Father\'s Dragon"). Must match the chosen characters[] entry. Max ~20 words. No trait dump, no landscape/room, and do not say sticker, paper doll, chibi, or bobblehead.',
    '- host.voice: OpenAI + Gemini ids from the schema allowlists only.',
    '- interviewOpening / interviewClosing in the host\'s first-person voice.'
  ].join('\n');
}

/** Claude regenerates host (+ opening/closing). Optionally force a preferred character name. */
async function regenerateHost(id, opts, ownerKey) {
  opts = opts || {};
  const book = await getBook(id, null);
  if (!book) {
    const err = new Error('책을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }
  if (book.status !== 'ready' || !book.debriefProfile) {
    const err = new Error('생성이 끝난 초안만 호스트를 다시 고를 수 있습니다.');
    err.statusCode = 400;
    throw err;
  }
  const preferred = String(opts.preferredName || opts.name || '').trim();
  const raw = await askClaudeJson(
    SYSTEM_HOST_REGEN,
    buildHostRegenPrompt(book, preferred),
    { temperature: 0.55, maxOutputTokens: 1800 }
  );
  const profile = Object.assign({}, book.debriefProfile);
  const prevHost = profile.host || null;
  const host = coerceHost(raw && (raw.host || raw), profile);
  if (!host || !host.name) {
    const err = new Error('AI가 유효한 호스트를 만들지 못했습니다.');
    err.statusCode = 502;
    throw err;
  }
  profile.host = host;
  if (raw && raw.interviewOpening) {
    profile.interviewOpening = String(raw.interviewOpening).trim().slice(0, 600);
  }
  if (raw && raw.interviewClosing) {
    profile.interviewClosing = String(raw.interviewClosing).trim().slice(0, 600);
  }
  touch(book, {
    debriefProfile: profile,
    isVerified: false,
    message: '호스트 AI 재선정됨 — 다시 검수해 주세요.',
    status: 'ready'
  });
  books.set(book.id, book);
  await persistBook(book);
  if (opts.regenAvatar !== false) {
    queueHostAvatar(book.id, true);
  }
  return {
    book: publicBook(book),
    changed: hostVisualChanged(prevHost, host) || (prevHost && prevHost.name) !== host.name,
    host
  };
}

function bookNeedsHost(book) {
  if (!book || book.status !== 'ready' || !book.debriefProfile) return false;
  const host = book.debriefProfile.host;
  return !(host && String(host.name || '').trim());
}

/** Ready profiles with no interview host (pre–Phase 0 books, or Salty-forced). */
async function listBooksNeedingHost(opts) {
  opts = opts || {};
  const limit = Math.min(200, Math.max(1, Number(opts.limit) || 100));
  const out = [];
  if (isOpsDbEnabled()) {
    const r = await query(
      'SELECT id, title, author, status, is_verified, debrief_profile, updated_at FROM ' +
        table('debrief_books') +
        " WHERE status = 'ready'" +
        ' AND debrief_profile IS NOT NULL' +
        " AND (" +
        "  debrief_profile->'host' IS NULL" +
        "  OR COALESCE(NULLIF(trim(debrief_profile->'host'->>'name'), ''), '') = ''" +
        ' )' +
        ' ORDER BY updated_at DESC LIMIT $1',
      [limit]
    );
    for (const row of r.rows) {
      out.push({
        id: row.id,
        title: row.title || '',
        author: row.author || '',
        isVerified: !!row.is_verified,
        updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null
      });
    }
    return out;
  }
  pruneMemory();
  return Array.from(books.values())
    .filter(bookNeedsHost)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, limit)
    .map((b) => ({
      id: b.id,
      title: b.title || '',
      author: b.author || '',
      isVerified: !!b.isVerified,
      updatedAt: b.updatedAt || null
    }));
}

/** @type {Map<string, object>} */
const hostBackfillJobs = new Map();

function publicHostBackfillJob(job) {
  if (!job) return null;
  return {
    id: job.id,
    status: job.status,
    total: job.total,
    done: job.done,
    failed: job.failed.length,
    errors: job.failed.slice(0, 20),
    currentId: job.currentId || null,
    currentTitle: job.currentTitle || '',
    regenAvatar: !!job.regenAvatar,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt || null
  };
}

function getHostBackfillJob(id) {
  return publicHostBackfillJob(hostBackfillJobs.get(String(id || '')));
}

/**
 * Sequentially create hosts for books missing one.
 * Avatar regen is optional (default true) — can be slow / costly.
 */
function startHostBackfill(opts, ownerKey) {
  opts = opts || {};
  if (!isClaudeConfigured()) {
    const err = new Error('Claude is not configured (set ANTHROPIC_API_KEY).');
    err.statusCode = 503;
    throw err;
  }
  for (const job of hostBackfillJobs.values()) {
    if (job.status === 'running') {
      const err = new Error('이미 호스트 일괄 생성이 진행 중입니다.');
      err.statusCode = 409;
      err.job = publicHostBackfillJob(job);
      throw err;
    }
  }

  const jobId = crypto.randomBytes(8).toString('hex');
  const regenAvatar = opts.regenAvatar !== false && opts.regenAvatar !== '0';
  const job = {
    id: jobId,
    status: 'running',
    total: 0,
    done: 0,
    failed: [],
    currentId: null,
    currentTitle: '',
    regenAvatar,
    createdBy: ownerKey || '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    finishedAt: null,
    bookIds: Array.isArray(opts.bookIds)
      ? opts.bookIds.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 100)
      : null
  };
  hostBackfillJobs.set(jobId, job);

  setImmediate(async () => {
    try {
      let targets;
      if (job.bookIds && job.bookIds.length) {
        targets = [];
        for (const id of job.bookIds) {
          const book = await getBook(id, null);
          if (bookNeedsHost(book)) {
            targets.push({ id: book.id, title: book.title || '' });
          }
        }
      } else {
        const missing = await listBooksNeedingHost({ limit: Number(opts.limit) || 100 });
        targets = missing.map((b) => ({ id: b.id, title: b.title || '' }));
      }
      job.total = targets.length;
      job.updatedAt = Date.now();
      if (!targets.length) {
        job.status = 'done';
        job.finishedAt = Date.now();
        return;
      }
      for (const t of targets) {
        job.currentId = t.id;
        job.currentTitle = t.title;
        job.updatedAt = Date.now();
        try {
          await regenerateHost(t.id, { regenAvatar }, ownerKey);
          job.done += 1;
        } catch (e) {
          job.failed.push({
            id: t.id,
            title: t.title,
            error: e.message || 'failed'
          });
        }
      }
      job.status = 'done';
      job.currentId = null;
      job.currentTitle = '';
      job.finishedAt = Date.now();
      job.updatedAt = Date.now();
    } catch (e) {
      job.status = 'error';
      job.failed.push({ id: '', title: '', error: e.message || 'backfill failed' });
      job.finishedAt = Date.now();
      job.updatedAt = Date.now();
    }
  });

  return publicHostBackfillJob(job);
}

async function deleteBook(id, ownerKey) {
  const book = await getBook(id, null);
  if (!book) {
    const err = new Error('책을 찾을 수 없습니다.');
    err.statusCode = 404;
    throw err;
  }

  // Assignments reference debrief_books with ON DELETE RESTRICT, so remove them
  // first (sessions + targeted students cascade from assignments).
  let removedAssignments = 0;
  try {
    const { listByBook, deleteAssignment } = require('./debriefAssignmentService');
    const linked = await listByBook(id);
    for (const a of linked) {
      await deleteAssignment(a.id);
      removedAssignments += 1;
    }
  } catch (e) {
    if (e && e.statusCode && e.statusCode !== 404) throw e;
    if (!(e && e.statusCode === 404)) {
      console.warn('[debrief] deleteBook assignment cleanup:', e && e.message ? e.message : e);
    }
  }

  book._cancelled = true;
  book.status = 'cancelled';
  books.delete(String(id));
  if (isOpsDbEnabled()) {
    // Defense in depth if assignment cleanup missed a row.
    await query('DELETE FROM ' + table('debrief_assignments') + ' WHERE book_id = $1', [String(id)]);
    await query('DELETE FROM ' + table('debrief_books') + ' WHERE id = $1', [String(id)]);
  }
  return { ok: true, id: String(id), removedAssignments };
}

function seedBookForTests(book) {
  if (!book || !book.id) throw new Error('seedBookForTests requires book.id');
  books.set(String(book.id), book);
  return book;
}

module.exports = {
  MAX_PDF_BYTES,
  GRADE_BANDS,
  isClaudeConfigured,
  startGenerateJob,
  startGenerateFromPdf,
  resumeBook,
  listBooks,
  getBook,
  publicBook,
  setVerified,
  updateProfile,
  updateHost,
  regenerateHost,
  listBooksNeedingHost,
  startHostBackfill,
  getHostBackfillJob,
  deleteBook,
  seedBookForTests,
  setAskForTests,
  extractPdfText,
  extractEpubText,
  isEpubUpload,
  askClaudeJson,
  touchHostAssets
};
