#!/usr/bin/env node
'use strict';

/**
 * Offline check: deleting a debrief book also removes linked class assignments
 * (previously blocked with HTTP 409, so the Delete button looked broken).
 */
process.env.DISABLE_POSTGRES = '1';
delete process.env.DATABASE_URL;
delete process.env.OPS_DATABASE_URL;

const assert = require('assert');
const books = require('../src/services/debriefBookService');
const assigns = require('../src/services/debriefAssignmentService');

(async () => {
  const bookId = 'dbk_test_delete_' + Date.now().toString(36);
  const now = Date.now();
  books.seedBookForTests({
    id: bookId,
    title: 'Delete Me',
    author: 'Test',
    gradeBand: 'middle',
    status: 'ready',
    progress: 100,
    message: '',
    isVerified: true,
    debriefProfile: { oneSentenceHook: 'hook', characters: [], themes: [], plotBeats: [] },
    createdBy: 'test',
    createdAt: now,
    updatedAt: now
  });

  const a = await assigns.createAssignment({
    classId: 'C999',
    bookId,
    title: 'Oral Debrief: Delete Me'
  }, 'test');
  assert.ok(a && a.id, 'assignment created');
  assert.strictEqual(await assigns.countByBook(bookId), 1);

  const out = await books.deleteBook(bookId, 'test');
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.removedAssignments, 1);
  assert.strictEqual(await assigns.countByBook(bookId), 0);
  assert.strictEqual(await books.getBook(bookId, null), null);

  console.log('[OK] debrief book delete cascades assignments');
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
