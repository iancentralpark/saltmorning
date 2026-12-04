'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

process.env.GRAMMAR_TEXTBOOK_STORE = path.join(os.tmpdir(), 'tb-store-' + Date.now() + '.json');
delete process.env.DATABASE_URL;
delete process.env.OPS_DATABASE_URL;

const store = require('../src/services/grammarTextbook/store');

(async function main() {
  store.resetForTests();
  await store.saveCurriculum(21, {
    title: '현재완료 경험',
    points: 'for와 since만',
    prerequisite: '05강'
  });
  await store.saveDocument(21, { unit_number: 21, title: '현재완료 경험' }, {
    warnings: [],
    pages: { student: 8, teacher: 8, answer: 6 }
  });
  store.resetForTests();
  const saved = await store.listSaved();
  if (saved.savedUnits.indexOf(21) < 0) throw new Error('saved unit missing');
  if (!saved.overrides[21] || saved.overrides[21].points !== 'for와 since만') {
    throw new Error('override missing');
  }
  const doc = await store.getDocument(21);
  if (!doc || doc.title !== '현재완료 경험') throw new Error('document missing');
  fs.unlinkSync(process.env.GRAMMAR_TEXTBOOK_STORE);
  console.log(JSON.stringify({ saved: saved.savedUnits, points: saved.overrides[21].points }));
}()).catch((err) => {
  console.error(err);
  process.exit(1);
});
