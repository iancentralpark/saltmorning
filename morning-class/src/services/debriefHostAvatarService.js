'use strict';

/**
 * Book host avatar:
 * Phase 1 — cute still (Higgsfield SOUL V2)
 * Phase 2 — talking loop from still (Hailuo I2V). Cost: still + 1 clip.
 * Listening / thinking / happy use the host still (Salty keeps full mood set).
 *
 * Student UI falls back to Salty until assets are ready.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { isOpsDbEnabled, query, table } = require('../db/pool');
const higgs = require('./higgsfieldClient');

/**
 * Keep SHORT. "Sticker", "thick outlines", and "big head / big eyes" make SOUL
 * draw a die-cut paper doll with a white halo and bead eyes.
 */
const STYLE_BIBLE =
  'Charming picture-book character, softly painted with gentle volume and the costume colors from the book. ' +
  'Storybook proportions: head about one fifth of the height, not a bobblehead. ' +
  'Lively eyes with small highlights, not huge solid black discs. ' +
  'Relaxed standing pose, weight on one leg, arms slightly away from the sides. ' +
  'Painted edges only. No sticker, no die-cut, no white halo, no thick marker outline, no paper-doll cutout. ' +
  'School-safe. Not anime, not photoreal, not plastic 3D.';

/** Must win over Claude appearance / Higgsfield prompt enhance. */
const BG_LOCK =
  'Solid pure white background only (#FFFFFF). No ground, sky, room, or scenery. ' +
  'The character colors meet the white directly — no white outline and no sticker border.';

const MOOD_BG_LOCK =
  'CRITICAL: keep or replace the backdrop with solid pure white only. ' +
  'Remove any desert, landscape, sky, ground, room, or scenery from the source image. ' +
  'White background every frame. Do not add a new environment. ' +
  'Keep the exact same Salt Morning elementary buddy art style as the source still.';

/** Moods we still serve if an older book already generated them. */
const LEGACY_MOODS = ['talking', 'listening', 'thinking', 'happy'];
/** Moods generated for new avatars (cost control). */
const MOODS = ['talking'];

const MOOD_PROMPTS = {
  talking:
    MOOD_BG_LOCK + ' Locked camera. The same picture-book character talks to the viewer: ' +
    'mouth opens and closes in a clear speaking loop, slight head bob, subtle hand gesture. ' +
    'Keep the exact same character design, proportions, and costume colors. ' +
    'Do not add a sticker border or white outline. No text. Loop-friendly motion.'
};

/** @deprecated alias kept for any older callers */
const STYLE_LOCK = STYLE_BIBLE;

/** @type {Set<string>} */
const running = new Set();

function httpError(status, msg) {
  const err = new Error(msg);
  err.statusCode = status;
  return err;
}

function isConfigured() {
  return higgs.isConfigured();
}

function publicBase() {
  const env = String(process.env.PUBLIC_BASE_URL || process.env.APP_URL || '').trim().replace(/\/$/, '');
  if (env) return env;
  const domain = String(process.env.RAILWAY_PUBLIC_DOMAIN || 'www.saltmorning.study').trim();
  return 'https://' + domain.replace(/^https?:\/\//, '');
}

/** Drop scene/setting words so Claude appearance cannot force a desert/room backdrop. */
function sanitizeAppearance(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s
    .replace(/\b(in|on|at|against|before|under|over)\s+(a|an|the)\s+[^,.!;]{0,80}/gi, '')
    .replace(/\b(desert|dirt|hole|holes|camp|yard|forest|jungle|ocean|beach|sky|clouds?|mountain|room|classroom|stage|street|city|sunset|sunrise|landscape|background|backdrop|scenery|environment)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+,/g, ',')
    .trim();
  // Keep short — SOUL does better with a clear subject than a trait dump.
  return s.slice(0, 160);
}

function findCharacterCard(book, hostName) {
  const chars = (book && book.debriefProfile && book.debriefProfile.characters) || [];
  const want = String(hostName || '').trim().toLowerCase();
  if (!want) return null;
  let hit = chars.find((c) => String(c.name || '').trim().toLowerCase() === want);
  if (hit) return hit;
  // "August (Auggie) Pullman" ↔ "Auggie"
  hit = chars.find((c) => {
    const n = String(c.name || '').trim().toLowerCase();
    return n && (want.indexOf(n) >= 0 || n.indexOf(want) >= 0);
  });
  return hit || null;
}

/**
 * Prefer a short book-character ask, e.g.
 * "cute baby dragon from My Father's Dragon" — not a trait laundry list.
 */
function buildStillPrompt(book) {
  const host = book && book.debriefProfile && book.debriefProfile.host;
  if (!host || !host.name) return '';
  const title = String(
    (book && book.title)
    || (book && book.debriefProfile && book.debriefProfile.title)
    || 'the book'
  ).trim();
  const card = findCharacterCard(book, host.name);
  const shortAsk = sanitizeAppearance(host.appearancePrompt)
    || sanitizeAppearance(
      'cute ' + host.name
      + (card && card.role ? (' (' + String(card.role).trim() + ')') : '')
      + ' from ' + title
    );

  return [
    'Draw ' + shortAsk + '.',
    'Make them warm and instantly recognizable to a child who read "' + title + '".',
    STYLE_BIBLE,
    BG_LOCK,
    'Original stylization only — not a movie or TV likeness.'
  ].join(' ');
}

function ensurePublicToken(book) {
  book.hostAssets = book.hostAssets || {};
  if (!book.hostAssets.publicToken) {
    book.hostAssets.publicToken = crypto.randomBytes(16).toString('hex');
  }
  return book.hostAssets.publicToken;
}

function openStillUrl(book) {
  if (!book || !book.id) return '';
  const token = ensurePublicToken(book);
  return publicBase() + '/api/debrief/host-still-open/' +
    encodeURIComponent(book.id) + '/' + encodeURIComponent(token);
}

function publicAssets(book) {
  const a = (book && book.hostAssets) || {};
  const status = a.status || (book && book.hostStill ? 'ready' : '');
  if (!status) return null;
  const loopsMeta = a.loops || {};
  const moods = loopsMeta.moods || {};
  const out = {
    status,
    error: a.error || '',
    updatedAt: a.updatedAt || null,
    hasStill: !!(book && book.hostStill && book.hostStill.length),
    stillUrl: null,
    loops: {
      status: loopsMeta.status || (Object.keys(moods).length ? 'ready' : 'none'),
      error: loopsMeta.error || '',
      moods: {},
      urls: {}
    }
  };
  if (out.hasStill && book.id) {
    out.stillUrl = '/api/debrief/books/' + encodeURIComponent(book.id) + '/host-still';
  }
  LEGACY_MOODS.forEach((mood) => {
    if (moods[mood]) {
      out.loops.moods[mood] = true;
      out.loops.urls[mood] = '/api/debrief/books/' + encodeURIComponent(book.id) +
        '/host-loop/' + encodeURIComponent(mood);
    }
  });
  return out;
}

async function persistAssets(book) {
  if (!book || !isOpsDbEnabled()) return;
  await query(
    'UPDATE ' + table('debrief_books') +
      ' SET host_assets = $2::jsonb, host_still = $3, host_still_mime = $4, updated_at = now()' +
      ' WHERE id = $1',
    [
      book.id,
      JSON.stringify(book.hostAssets || {}),
      book.hostStill || null,
      book.hostStillMime || null
    ]
  );
}

async function persistLoop(bookId, mood, buffer, mime) {
  if (!isOpsDbEnabled()) return;
  await query(
    'INSERT INTO ' + table('debrief_host_loops') +
      ' (book_id, mood, mime, data, updated_at) VALUES ($1,$2,$3,$4,now())' +
      ' ON CONFLICT (book_id, mood) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now()',
    [String(bookId), String(mood), mime || 'video/mp4', buffer]
  );
}

async function loadLoop(bookId, mood) {
  if (!isOpsDbEnabled()) return null;
  const r = await query(
    'SELECT mime, data FROM ' + table('debrief_host_loops') +
      ' WHERE book_id = $1 AND mood = $2 LIMIT 1',
    [String(bookId), String(mood)]
  );
  const row = r.rows[0];
  if (!row || !row.data) return null;
  return {
    buffer: Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data),
    mimeType: row.mime || 'video/mp4'
  };
}

async function listLoopMoods(bookId) {
  if (!isOpsDbEnabled()) return [];
  const r = await query(
    'SELECT mood FROM ' + table('debrief_host_loops') + ' WHERE book_id = $1',
    [String(bookId)]
  );
  return r.rows.map((row) => row.mood);
}

function touchBookCache(id, book) {
  try {
    const debriefBooks = require('./debriefBookService');
    if (typeof debriefBooks.touchHostAssets === 'function') {
      debriefBooks.touchHostAssets(id, book.hostAssets, book.hostStill, book.hostStillMime);
    }
  } catch (_) { /* ignore */ }
}

async function setAssets(book, patch, still) {
  book.hostAssets = Object.assign({}, book.hostAssets || {}, patch || {}, {
    updatedAt: Date.now()
  });
  if (still) {
    book.hostStill = still.buffer;
    book.hostStillMime = still.mimeType || 'image/png';
    book.hostAssets.hasStill = true;
  }
  book.updatedAt = Date.now();
  await persistAssets(book);
  touchBookCache(book.id, book);
}

async function loadBook(id) {
  const { getBook } = require('./debriefBookService');
  return getBook(id, null);
}

function hasFfmpeg() {
  try {
    fs.accessSync('/usr/bin/ffmpeg', fs.constants.X_OK);
    return true;
  } catch (_) {
    return false;
  }
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error('ffmpeg exit ' + code + (err ? ': ' + err.slice(-400) : '')));
    });
  });
}

/** Square muted H.264 loop when ffmpeg is present; otherwise return original. */
async function encodeLoopMp4(inputBuf) {
  if (!hasFfmpeg() || !inputBuf || !inputBuf.length) return inputBuf;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'debrief-host-'));
  const inPath = path.join(dir, 'in.mp4');
  const outPath = path.join(dir, 'out.mp4');
  try {
    fs.writeFileSync(inPath, inputBuf);
    await runFfmpeg([
      '-y', '-i', inPath, '-an',
      '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:white',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      outPath
    ]);
    return fs.readFileSync(outPath);
  } catch (e) {
    console.warn('[debrief-host-avatar] ffmpeg encode skipped:', e.message);
    return inputBuf;
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
}

async function imageUrlForI2v(book) {
  const source = book.hostAssets && book.hostAssets.sourceUrl;
  if (source && /^https?:\/\//i.test(source)) return source;
  // Tokenized open URL so Higgsfield can fetch our stored still.
  ensurePublicToken(book);
  await persistAssets(book);
  touchBookCache(book.id, book);
  return openStillUrl(book);
}

async function generateLoopsForBook(bookId, opts) {
  opts = opts || {};
  const id = String(bookId || '');
  const book = await loadBook(id);
  if (!book) throw httpError(404, '책을 찾을 수 없습니다.');
  if (!book.hostStill || !book.hostStill.length) {
    throw httpError(409, '호스트 스틸이 없습니다. 먼저 아바타 스틸을 만들어 주세요.');
  }
  if (!isConfigured()) {
    await setAssets(book, {
      loops: { status: 'skipped', error: 'Higgsfield not configured', moods: {} }
    });
    return { ok: false, status: 'skipped', id };
  }

  await setAssets(book, {
    loops: Object.assign({}, (book.hostAssets && book.hostAssets.loops) || {}, {
      status: 'generating',
      error: '',
      moods: (book.hostAssets && book.hostAssets.loops && book.hostAssets.loops.moods) || {}
    })
  });

  const imageUrl = await imageUrlForI2v(book);
  const done = {};
  const errors = [];

  for (const mood of MOODS) {
    try {
      const prompt = MOOD_PROMPTS[mood];
      const clip = await higgs.generateImageToVideo(prompt, imageUrl, {
        duration: Number(process.env.HF_DURATION || 6) || 6
      });
      const encoded = await encodeLoopMp4(clip.buffer);
      await persistLoop(id, mood, encoded, 'video/mp4');
      done[mood] = true;
      const fresh = (await loadBook(id)) || book;
      await setAssets(fresh, {
        status: fresh.hostAssets.status || 'ready',
        loops: {
          status: 'generating',
          error: '',
          moods: Object.assign({}, done),
          lastRequestId: clip.requestId || ''
        }
      });
    } catch (e) {
      errors.push(mood + ': ' + (e.message || 'failed'));
      console.warn('[debrief-host-avatar] loop', id, mood, e.message);
    }
  }

  const fresh = (await loadBook(id)) || book;
  const moods = await listLoopMoods(id);
  const moodMap = {};
  moods.forEach((m) => { moodMap[m] = true; });
  const okCount = moods.length;
  await setAssets(fresh, {
    status: 'ready',
    loops: {
      status: okCount ? (okCount === MOODS.length ? 'ready' : 'partial') : 'failed',
      error: errors.length ? errors.join('; ').slice(0, 500) : '',
      moods: moodMap
    }
  });
  return {
    ok: okCount > 0,
    status: okCount === MOODS.length ? 'ready' : (okCount ? 'partial' : 'failed'),
    id,
    moods: moodMap,
    errors
  };
}

async function generateForBook(bookId, opts) {
  opts = opts || {};
  const id = String(bookId || '');
  if (!id) throw httpError(400, 'book id required');
  if (running.has(id) && !opts.force) {
    return { ok: true, status: 'generating', id };
  }
  const book = await loadBook(id);
  if (!book) throw httpError(404, '책을 찾을 수 없습니다.');
  const host = book.debriefProfile && book.debriefProfile.host;
  if (!host || !host.name) {
    await setAssets(book, { status: 'skipped', error: 'No interview host on profile.' });
    return { ok: true, status: 'skipped', id };
  }
  if (!isConfigured()) {
    await setAssets(book, {
      status: 'skipped',
      error: 'Higgsfield not configured (set HF_API_KEY_ID + HF_API_KEY_SECRET).'
    });
    return { ok: false, status: 'skipped', id, error: book.hostAssets.error };
  }

  const loopsOnly = !!opts.loopsOnly && book.hostStill && book.hostStill.length;
  running.add(id);

  try {
    if (!loopsOnly) {
      const prompt = buildStillPrompt(book);
      await setAssets(book, {
        status: 'generating',
        error: '',
        prompt: prompt.slice(0, 500),
        loops: { status: 'pending', moods: {}, error: '' }
      });
      // enhance_prompt often invents scenery (desert/room) from the book role — keep off by default.
      const enhance = String(process.env.HF_ENHANCE_PROMPT || '').trim() === '1';
      const result = await higgs.generateSoulStill(prompt, {
        enhancePrompt: enhance,
        aspectRatio: '1:1',
        resolution: '720p'
      });
      const fresh = (await loadBook(id)) || book;
      ensurePublicToken(fresh);
      await setAssets(fresh, {
        status: 'ready',
        error: '',
        requestId: result.requestId || '',
        prompt: prompt.slice(0, 500),
        sourceUrl: result.imageUrl || '',
        loops: { status: 'pending', moods: {}, error: '' }
      }, { buffer: result.buffer, mimeType: result.mimeType });
    }

    if (opts.skipLoops) {
      return { ok: true, status: 'ready', id, loops: 'skipped' };
    }
    // I2V for 4 moods can take several minutes — await only when asked.
    if (opts.awaitLoops) {
      const loops = await generateLoopsForBook(id, opts);
      return { ok: true, status: 'ready', id, loops };
    }
    queueLoops(id);
    return { ok: true, status: 'ready', id, loops: 'queued' };
  } catch (e) {
    const fresh = (await loadBook(id)) || book;
    await setAssets(fresh, {
      status: 'failed',
      error: e.message || 'Avatar generation failed'
    });
    return { ok: false, status: 'failed', id, error: e.message };
  } finally {
    running.delete(id);
  }
}

function queueLoops(bookId) {
  const id = String(bookId || '');
  if (!id) return;
  setImmediate(async () => {
    try {
      const book = await loadBook(id);
      if (book) {
        await setAssets(book, {
          loops: Object.assign({}, (book.hostAssets && book.hostAssets.loops) || {}, {
            status: 'generating',
            error: ''
          })
        });
      }
      await generateLoopsForBook(id);
    } catch (e) {
      console.warn('[debrief-host-avatar] loops', id, e.message);
      try {
        const book = await loadBook(id);
        if (book) {
          await setAssets(book, {
            loops: Object.assign({}, (book.hostAssets && book.hostAssets.loops) || {}, {
              status: 'failed',
              error: e.message || 'Loop generation failed'
            })
          });
        }
      } catch (_) { /* ignore */ }
    }
  });
}

function queueGenerate(bookId, opts) {
  const id = String(bookId || '');
  if (!id) return;
  setImmediate(() => {
    generateForBook(id, opts).catch((e) => {
      console.warn('[debrief-host-avatar]', id, e.message);
    });
  });
}

async function getStill(bookId) {
  const book = await loadBook(bookId);
  if (!book || !book.hostStill || !book.hostStill.length) return null;
  return {
    buffer: Buffer.isBuffer(book.hostStill) ? book.hostStill : Buffer.from(book.hostStill),
    mimeType: book.hostStillMime || 'image/png'
  };
}

async function getStillIfToken(bookId, token) {
  const book = await loadBook(bookId);
  if (!book || !book.hostStill || !book.hostStill.length) return null;
  const expected = book.hostAssets && book.hostAssets.publicToken;
  if (!expected || String(token || '') !== String(expected)) return null;
  return {
    buffer: Buffer.isBuffer(book.hostStill) ? book.hostStill : Buffer.from(book.hostStill),
    mimeType: book.hostStillMime || 'image/png'
  };
}

async function getLoop(bookId, mood) {
  const m = String(mood || '').toLowerCase();
  if (LEGACY_MOODS.indexOf(m) < 0) return null;
  return loadLoop(bookId, m);
}

module.exports = {
  MOODS,
  LEGACY_MOODS,
  STYLE_BIBLE,
  STYLE_LOCK,
  isConfigured,
  buildStillPrompt,
  sanitizeAppearance,
  findCharacterCard,
  publicAssets,
  generateForBook,
  generateLoopsForBook,
  queueGenerate,
  queueLoops,
  getStill,
  getStillIfToken,
  getLoop,
  persistAssets,
  openStillUrl
};
