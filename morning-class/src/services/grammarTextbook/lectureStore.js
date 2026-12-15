'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual: equal } = require('node:util');
const { isOpsDbEnabled, query, table, withTransaction } = require('../../db/pool');

const FILE_PATH = process.env.GRAMMAR_TEXTBOOK_LECTURE_STORE
  || path.join(__dirname, '../../../.data/grammar-textbook-lectures.json');
const TABLE = table('grammar_textbook_lectures');

function conflict(message) {
  return Object.assign(new Error(message), { statusCode: 409 });
}

function byId(deck) {
  return new Map(deck.slides.map(slide => [slide.id, slide]));
}

// Compare generated sources only: a teacher's own edits aren't textbook changes.
function changedIds(record, freshDeck) {
  const before = byId(record?.original || { slides: [] });
  const after = byId(freshDeck);
  return [...new Set([...after.keys(), ...before.keys()])]
    .filter(id => !equal(before.get(id), after.get(id)));
}

// Insert new material beside its next surviving source slide without moving
// any of the teacher's slides relative to one another.
function insertMissing(slides, source, skip) {
  const present = new Set(slides.map(s => s.id));
  let at = slides.length;
  for (let i = source.length - 1; i >= 0; i--) {
    const slide = source[i];
    if (present.has(slide.id)) at = slides.findIndex(s => s.id === slide.id);
    else if (!skip.has(slide.id)) slides.splice(at, 0, slide);
  }
  return slides;
}

function sync(record, freshDeck) {
  const before = byId(record.original);
  const after = byId(freshDeck);
  const current = byId(record.deck);
  const removed = new Set(record.removedIds);
  for (const id of before.keys()) if (!current.has(id)) removed.add(id);
  for (const id of current.keys()) removed.delete(id);

  const slides = [];
  for (const slide of current.values()) {
    const base = before.get(slide.id);
    const fresh = after.get(slide.id);
    if (slide.locked || !base) {
      slides.push(slide);
    } else if (!fresh) {
      if (!equal(slide, base)) slides.push(slide);
    } else {
      // Merge per field so editing notes doesn't freeze page references,
      // examples or other generated content on the same slide.
      const merged = { ...fresh };
      for (const key of new Set([...Object.keys(base), ...Object.keys(slide)])) {
        if (equal(slide[key], base[key])) continue;
        if (Object.hasOwn(slide, key)) merged[key] = slide[key];
        else delete merged[key];
      }
      slides.push(merged);
    }
  }
  const deck = {
    ...freshDeck,
    title: record.deck.title === record.original.title ? freshDeck.title : record.deck.title,
    slides: insertMissing(slides, freshDeck.slides, removed)
  };
  return { deck, removedIds: [...removed] };
}

// History is bounded. Each snapshot carries its own baseline, not a pointer
// to the latest textbook or a recursive chain of older versions.
function snapshot({ deck, original, sourceHash, removedIds, edited }) {
  return { deck, original, sourceHash, removedIds, edited };
}

function isConfirmed(record) {
  return !!record?.confirmed && record.sourceHash === record.confirmedSourceHash
    && equal(record.deck, record.confirmed) && equal(record.original, record.confirmedOriginal);
}

function generate(record, freshDeck, sourceHash, mode) {
  if (!['missing', 'sync', 'new', 'auto'].includes(mode)) throw new TypeError('Invalid generation mode');
  if (record && (mode === 'missing' || (mode === 'auto' && (record.edited || record.confirmed)))) {
    return record;
  }
  let deck = freshDeck;
  let removedIds = [];
  if (record?.edited && mode === 'sync') {
    ({ deck, removedIds } = sync(record, freshDeck));
  } else if (record) {
    const keep = new Map(record.deck.slides.filter(s => s.locked).map(s => [s.id, s]));
    const slides = freshDeck.slides.map(s => keep.get(s.id) || s);
    deck = { ...freshDeck, slides: insertMissing(slides, record.deck.slides,
      new Set(record.deck.slides.filter(s => !s.locked).map(s => s.id))) };
  }
  const next = {
    revision: 0, confirmed: null, previous: null, ...record,
    unitNumber: freshDeck.unitNumber, sourceHash, original: structuredClone(freshDeck),
    deck: structuredClone(deck), removedIds, edited: removedIds.length > 0 || !equal(deck, freshDeck)
  };
  if (record && (mode === 'new' || !equal(snapshot(record), snapshot(next)))) {
    next.previous = structuredClone(snapshot(record));
  }
  return next;
}

function edit(record, deck) {
  const removed = new Set(record.removedIds);
  for (const slide of record.original.slides) removed.add(slide.id);
  for (const slide of deck.slides) removed.delete(slide.id);
  return { ...record, deck: structuredClone(deck), removedIds: [...removed],
    edited: removed.size > 0 || !equal(deck, record.original) };
}

function version(record, action) {
  switch (action) {
    case 'confirm':
      return { ...record, confirmed: structuredClone(record.deck),
        confirmedOriginal: structuredClone(record.original), confirmedSourceHash: record.sourceHash,
        confirmedRemovedIds: [...record.removedIds] };
    case 'restoreOriginal':
      return { ...record, deck: structuredClone(record.original), edited: false, removedIds: [] };
    case 'restoreConfirmed':
      if (!record.confirmed) throw conflict('No confirmed lecture');
      return edit({ ...record, original: structuredClone(record.confirmedOriginal),
        sourceHash: record.confirmedSourceHash, removedIds: record.confirmedRemovedIds }, record.confirmed);
    case 'restorePrevious':
      if (!record.previous) throw conflict('No previous lecture');
      return { ...record, ...structuredClone(record.previous), previous: structuredClone(snapshot(record)) };
    default:
      throw new TypeError('Invalid version action');
  }
}

let schema;
function ensureSchema() {
  if (!schema) {
    schema = query(`CREATE TABLE IF NOT EXISTS ${TABLE} (
      unit_number INTEGER PRIMARY KEY, data JSONB NOT NULL
    )`).catch(err => { schema = null; throw err; });
  }
  return schema;
}

function localRows() {
  try {
    const rows = JSON.parse(fs.readFileSync(FILE_PATH, 'utf8'));
    return new Map(rows.map(row => [row.unitNumber, row]));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return new Map();
  }
}

async function read(n) {
  n = Number(n);
  if (!isOpsDbEnabled()) return localRows().get(n) || null;
  await ensureSchema();
  const result = await query(`SELECT data FROM ${TABLE} WHERE unit_number=$1`, [n]);
  return result.rows[0]?.data || null;
}

async function list() {
  if (!isOpsDbEnabled()) {
    return [...localRows().values()].sort((a, b) => a.unitNumber - b.unitNumber)
      .map(row => ({ unitNumber: row.unitNumber, revision: row.revision,
        sourceHash: row.sourceHash, confirmed: isConfirmed(row), edited: row.edited }));
  }
  await ensureSchema();
  return (await query(`SELECT unit_number AS "unitNumber", (data->>'revision')::int AS revision,
    data->>'sourceHash' AS "sourceHash", (data->>'edited')::boolean AS edited,
    COALESCE(data->'deck' = data->'confirmed' AND data->'sourceHash' = data->'confirmedSourceHash'
      AND data->'original' = data->'confirmedOriginal', false) AS confirmed
    FROM ${TABLE} ORDER BY unit_number`)).rows;
}

async function update(n, expectedRevision, fn) {
  n = Number(n);
  function apply(current) {
    const revision = current ? current.revision : 0;
    if (expectedRevision !== revision) throw conflict('Lecture revision changed; reload and retry');
    const next = fn(current);
    if (!next || typeof next !== 'object' || typeof next.then === 'function') {
      throw new TypeError('Lecture update must return a record synchronously');
    }
    return { ...next, unitNumber: n, revision: revision + 1, updatedAt: Date.now() };
  }
  if (isOpsDbEnabled()) {
    await ensureSchema();
    return withTransaction(async client => {
      // Also serialize competing first writes, where SELECT FOR UPDATE alone
      // would not have a row to lock.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['sm_textbook_lecture:' + n]);
      const result = await client.query(`SELECT data FROM ${TABLE} WHERE unit_number=$1 FOR UPDATE`, [n]);
      const saved = apply(result.rows[0]?.data || null);
      await client.query(`INSERT INTO ${TABLE} (unit_number, data) VALUES ($1,$2::jsonb)
        ON CONFLICT (unit_number) DO UPDATE SET data=EXCLUDED.data`, [n, JSON.stringify(saved)]);
      return saved;
    });
  }

  // The exclusive temporary file doubles as a writer lock for the entire
  // local collection. Readers see either the old or the new complete file.
  fs.mkdirSync(path.dirname(FILE_PATH), { recursive: true });
  const tmp = FILE_PATH + '.tmp';
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx');
  } catch (err) {
    if (err.code === 'EEXIST') throw conflict('Lecture store busy; retry');
    throw err;
  }
  try {
    const rows = localRows();
    const saved = apply(rows.get(n) || null);
    rows.set(n, saved);
    fs.writeFileSync(fd, JSON.stringify([...rows.values()]));
    fs.renameSync(tmp, FILE_PATH);
    return saved;
  } catch (err) {
    fs.unlinkSync(tmp);
    throw err;
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { read, list, update, generate, changedIds, edit, version, isConfirmed };
