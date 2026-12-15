'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

delete process.env.DATABASE_URL;
delete process.env.OPS_DATABASE_URL;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'textbook-lecture-'));
const file = process.env.GRAMMAR_TEXTBOOK_LECTURE_STORE = path.join(dir, 'records.json');
const store = require('../src/services/grammarTextbook/lectureStore');
const { generate, changedIds, edit, version, isConfirmed } = store;

function slide(id, page) {
  return { id, page, sourceKey: 'key:' + id, heading: id, lines: [id],
    notes: '', locked: false, hidden: false };
}
const first = { title: 'First', unitNumber: 21, slides: [
  slide('a', 1), slide('b', 2), slide('c', 3), slide('d', 4), slide('e', 5)
] };
const next = { title: 'Next', unitNumber: 21, slides: [
  { ...slide('a', 20), lines: ['Updated'] }, slide('b', 21), slide('c', 3), slide('f', 22)
] };

function checkVersions() {
  const base = generate(null, first, 'v1', 'missing');
  assert.deepEqual(changedIds(null, first), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(generate(base, next, 'v2', 'auto').deck, next);
  assert.throws(() => version(base, 'restoreConfirmed'), { statusCode: 409 });
  assert.throws(() => version(base, 'restorePrevious'), { statusCode: 409 });
  const custom = { ...first, title: 'Manual', slides: [
    { ...slide('b', 2), locked: true }, slide('custom', null),
    { ...slide('a', 1), notes: 'Keep', hidden: true },
    { ...slide('d', 4), locked: true }
  ] };
  const edited = edit(base, custom);
  custom.slides[2].notes = 'Later mutation';
  assert.deepEqual(base.deck, first);
  assert.equal(edited.edited, true);
  assert.deepEqual(changedIds(edited, first), []);
  assert.deepEqual(changedIds(edited, next), ['a', 'b', 'f', 'd', 'e']);
  assert.deepEqual(generate(edited, next, 'v2', 'missing'), edited);
  assert.deepEqual(generate(edited, next, 'v2', 'auto'), edited);
  assert.deepEqual(generate(version(base, 'confirm'), next, 'v2', 'auto'), version(base, 'confirm'));

  const confirmed = version(edited, 'confirm');
  assert(isConfirmed(confirmed));
  const synced = generate(confirmed, next, 'v2', 'sync');
  assert(!isConfirmed(synced));
  assert.deepEqual(synced.original, next);
  assert.deepEqual(synced.deck, { title: 'Manual', unitNumber: 21, slides: [
    edited.deck.slides[0], slide('custom', null),
    { ...next.slides[0], notes: 'Keep', hidden: true }, edited.deck.slides[3], slide('f', 22)
  ] });
  assert.deepEqual(generate(synced, next, 'v2', 'sync'), synced);
  const restored = version(synced, 'restoreConfirmed');
  assert(isConfirmed(restored));
  assert.equal(restored.sourceHash, 'v1');
  assert.deepEqual(restored.original, first);
  assert.deepEqual(restored.deck, edited.deck);
  const reset = version(synced, 'restoreOriginal');
  assert.deepEqual(reset.deck, next);
  assert.equal(reset.edited, false);
  assert.equal(reset.sourceHash, 'v2');

  const renewed = generate(confirmed, next, 'v2', 'new');
  assert.deepEqual(renewed.deck.slides, [
    next.slides[0], edited.deck.slides[0], next.slides[2], next.slides[3], edited.deck.slides[3]
  ]);
  const previous = version(renewed, 'restorePrevious');
  assert.deepEqual(previous.original, first);
  assert.deepEqual(previous.deck, edited.deck);
  assert.equal(previous.sourceHash, 'v1');
  assert(isConfirmed(previous));
  assert.deepEqual(version(previous, 'restorePrevious'), renewed);
  assert.deepEqual(confirmed.deck, edited.deck);
}

async function checkPersistence() {
  const { update, read, list } = store;
  const create = row => generate(row, first, 'v1', 'missing');
  assert.equal(await read(21), null);
  assert.deepEqual(await list(), []);
  for (const bad of [null, undefined, 1]) {
    await assert.rejects(update(21, bad, create), { statusCode: 409 });
  }
  const one = await update(21, 0, create);
  assert.equal(one.revision, 1);
  assert.deepEqual(await read(21), one);
  await assert.rejects(update(21, 0, () => assert.fail()), { statusCode: 409 });
  await assert.rejects(update(21, 1, async row => row), TypeError);
  await assert.rejects(update(21, 1, row => {
    row.deck.title = 'Discard';
    throw new Error('Rollback');
  }), /Rollback/);
  assert.deepEqual(await read(21), one);
  const results = await Promise.allSettled([1, 2].map(() => update(21, 1, row => version(row, 'confirm'))));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.statusCode, 409);
  assert.deepEqual(await list(), [
    { unitNumber: 21, revision: 2, sourceHash: 'v1', confirmed: true, edited: false }
  ]);
  const saved = await update(21, 2, row => edit(row, { ...row.deck, title: 'Teacher' }));
  await update(1, 0, row => generate(row, { ...first, unitNumber: 1 }, 'other', 'missing'));
  assert.deepEqual(await list(), [
    { unitNumber: 1, revision: 1, sourceHash: 'other', confirmed: false, edited: false },
    { unitNumber: 21, revision: 3, sourceHash: 'v1', confirmed: false, edited: true }
  ]);
  assert.deepEqual(await read(21), saved);
  assert.deepEqual(saved.confirmed, first);
  fs.writeFileSync(file, '{');
  await assert.rejects(update(21, 0, create), SyntaxError);
  assert.equal(fs.readFileSync(file, 'utf8'), '{');
}

(async () => {
  checkVersions();
  await checkPersistence();
  console.log('Textbook lecture versions and local storage OK');
})().finally(() => fs.rmSync(dir, { recursive: true, force: true }))
  .catch(err => { console.error(err); process.exitCode = 1; });
