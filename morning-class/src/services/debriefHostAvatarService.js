'use strict';

/**
 * Phase 1: generate a cute host still via Higgsfield SOUL V2 and store on the book.
 * Student UI falls back to Salty until host_assets.status === 'ready'.
 */

const { isOpsDbEnabled, query, table } = require('../db/pool');
const higgs = require('./higgsfieldClient');

const STYLE_LOCK =
  'Cute vintage rubber-hose storybook cartoon mascot character, single figure, ' +
  'centered portrait, plain white background, locked camera, soft friendly expression, ' +
  'school-safe, no realistic human, no 3d render, no text, no watermark, no logo, no slogan.';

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

function buildStillPrompt(book) {
  const host = book && book.debriefProfile && book.debriefProfile.host;
  if (!host || !host.name) return '';
  const appearance = String(host.appearancePrompt || '').trim()
    || (host.name + ', a ' + (host.ageBand || 'teen').replace(/_/g, ' ')
      + ' ' + (host.gender === 'ambiguous' ? 'character' : host.gender)
      + ' from a children\'s novel');
  return [
    STYLE_LOCK,
    'Character name vibe: ' + host.name + '.',
    'Kind: ' + (host.kind || 'main') + '.',
    'Look: ' + appearance + '.',
    'Keep an original stylized design inspired by the role — not a film-accurate copyrighted likeness.'
  ].join(' ');
}

function publicAssets(book) {
  const a = (book && book.hostAssets) || {};
  const status = a.status || (book && book.hostStill ? 'ready' : '');
  if (!status) return null;
  const out = {
    status,
    error: a.error || '',
    updatedAt: a.updatedAt || null,
    hasStill: !!(book && book.hostStill && book.hostStill.length),
    stillUrl: null
  };
  if (out.hasStill && book.id) {
    out.stillUrl = '/api/debrief/books/' + encodeURIComponent(book.id) + '/host-still';
  }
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
  // Keep in-memory map in sync when called from avatar service after load.
  try {
    const books = require('./debriefBookService')._booksMap
      || null;
    void books;
  } catch (_) { /* ignore */ }
  await persistAssets(book);
}

async function loadBook(id) {
  const { getBook } = require('./debriefBookService');
  return getBook(id, null);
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

  const prompt = buildStillPrompt(book);
  running.add(id);
  await setAssets(book, {
    status: 'generating',
    error: '',
    prompt: prompt.slice(0, 500)
  });

  try {
    const result = await higgs.generateSoulStill(prompt, {
      enhancePrompt: true,
      aspectRatio: '1:1',
      resolution: '720p'
    });
    // Reload in case profile changed; keep latest host_assets write.
    const fresh = (await loadBook(id)) || book;
    await setAssets(fresh, {
      status: 'ready',
      error: '',
      requestId: result.requestId || '',
      prompt: prompt.slice(0, 500),
      sourceUrl: result.imageUrl || ''
    }, { buffer: result.buffer, mimeType: result.mimeType });
    // Mirror into in-memory cache used by debriefBookService
    try {
      const debriefBooks = require('./debriefBookService');
      if (typeof debriefBooks.touchHostAssets === 'function') {
        debriefBooks.touchHostAssets(id, fresh.hostAssets, fresh.hostStill, fresh.hostStillMime);
      }
    } catch (_) { /* ignore */ }
    return { ok: true, status: 'ready', id };
  } catch (e) {
    const fresh = (await loadBook(id)) || book;
    await setAssets(fresh, {
      status: 'failed',
      error: e.message || 'Avatar generation failed'
    });
    try {
      const debriefBooks = require('./debriefBookService');
      if (typeof debriefBooks.touchHostAssets === 'function') {
        debriefBooks.touchHostAssets(id, fresh.hostAssets, fresh.hostStill, fresh.hostStillMime);
      }
    } catch (_) { /* ignore */ }
    return { ok: false, status: 'failed', id, error: e.message };
  } finally {
    running.delete(id);
  }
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

module.exports = {
  isConfigured,
  buildStillPrompt,
  publicAssets,
  generateForBook,
  queueGenerate,
  getStill,
  persistAssets
};
