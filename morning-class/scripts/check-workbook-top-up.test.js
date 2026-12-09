'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
// This exercises the real generation stages and Chromium measurement entirely
// in memory, even when run by a developer with a configured database.
require('../src/db/pool').isOpsDbEnabled = () => false;
const { processJob, setAskForTests, renderPdf, renderWorkbookHtml } = require('../src/services/mathWorkbookService');
const { getChapter } = require('../src/services/mathCurriculum');
const pdfjs = require('pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js');

async function pages(part) {
  const html = renderWorkbookHtml({ parts: [part], layout: { note: 'new page per section' } });
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await renderPdf(html)), verbosity: 0 }).promise;
  try { return pdf.numPages; } finally { await pdf.destroy(); }
}

test('a later chapter can top up; an extra that would spill onto another sheet is not saved', async () => {
  const q = (n, section) => ({ id: 'item-' + n, section, prompt: `Evaluate $${n}+1$.`, expression: `${n}+1`, answer: String(n+1) });
  const chapter = getChapter('pa-c13'), prev = getChapter('pa-c12');
  const prior = { chapter: prev, questions: Array.from({ length: 76 }, (_, i) => q(i, 'basic')), stagesDone: ['outline','teach','practice','verify','figures'] };
  const current = { chapter, questions: Array.from({ length: 12 }, (_, i) => q(i, i === 11 ? 'mastery' : 'basic')), stagesDone: ['outline','teach'], sectionsDone: ['basic','mastery'] };
  const doc = { parts: [prior, current], layout: { note: 'new page per section' } };
  const job = { chapters: [prev, chapter], document: doc, options: { language: 'en', counts: { basic: 11, mastery: 1 } }, status: 'running' };
  const originals = current.questions.map(v => v.id);
  const before = await pages({ ...current, questions: current.questions.map(v => ({ ...v, verification: { status: 'verified' } })) });
  let batch = 0;
  setAskForTests(async prompt => {
    const m = prompt.match(/^Write (\d+) mastery/);
    assert.ok(m, 'only a measured top-up should ask for content');
    batch = Number(m[1]);
    return { questions: Array.from({ length: batch }, (_, i) => ({
      ...q(i+30, 'mastery'), prompt: i === 0 ? 'Evaluate $30+1$.' : 'Use the list:\n' + '1 + 1\n'.repeat(65) + `Evaluate $${i+30}+1$.`
    })) };
  });
  try {
    await processJob(job);
    assert.equal(job.status, 'done', job.error);
    assert.ok(batch >= 2 && batch <= 6);
    assert.deepEqual(current.questions.slice(0, 12).map(v => v.id), originals);
    assert.equal(current.questions.length, 13);
    assert.equal(current.questions[12].verification.status, 'verified');
    assert.equal(prior.questions.length, 76);
    assert.equal(await pages(current), before, 'extra questions must not buy another sheet');
  } finally { setAskForTests(null); }
});
