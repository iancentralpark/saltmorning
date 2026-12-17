'use strict';

// Offline end-to-end: mock only the author/solver responses. Measure and print
// real A4 sheets; do not read/write a configured school store or call a model.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { fixtureAsk } = require('./textbook-fixture');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'textbook-publication-'));
process.env.GRAMMAR_TEXTBOOK_STORE = path.join(dir, 'units.json');
process.env.GRAMMAR_TEXTBOOK_LECTURE_STORE = path.join(dir, 'lectures.json');
delete process.env.OPS_DATABASE_URL;
delete process.env.DATABASE_URL;
delete process.env.ENABLE_TEXTBOOK_BOOT_UPGRADE;

const provider = require('../src/services/geminiService');
provider.isClaudeConfigured = provider.hasGeminiKey = () => true;
provider.askGemini = () => { throw new Error('Unexpected provider request'); };
const draft = require('../src/services/grammarTextbook/draft');
const store = require('../src/services/grammarTextbook/store');
const print = require('../src/services/grammarTextbook/printCheck');
const realVerify = print.verifyPdf;
const run = draft.runDraft;
const generated = [];
let failEdition;
const editions = [];
print.verifyPdf = async (pdf, sheets, edition) => {
  if (failEdition === edition) throw new Error('injected PDF failure');
  await realVerify(pdf, sheets, edition);
  editions.push([edition, sheets.length]);
};
draft.runDraft = async (ctx, ask, report) => {
  generated.push(ctx.unit.number);
  const stub = fixtureAsk();
  return run(ctx, (stage, payload) => stub(stage === 'review-summary' ? 'teach' : stage, payload), report);
};
const service = require('../src/services/grammarTextbook/service');
const lectures = require('../src/services/grammarTextbook/lectures');

async function finish({ jobId }) {
  const start = Date.now();
  for (;;) {
    const job = await service.getGenerateJob(jobId);
    if (!job || job.status !== 'running') return job;
    assert.ok(Date.now() - start < 180000, 'publication timeout');
    await delay(50);
  }
}

async function main() {
  assert.deepEqual(await service.upgradeVolumeOnBoot(1), { skipped: 'disabled' });
  const numbers = [1, 2, 3, 4, 5, 6, 7, 8];
  await store.saveDocuments(numbers.map((n) => ({
    unitNumber: n, document: { unit_number: n, pipeline_version: 2 }
  })));
  await assert.rejects(service.renderVolume(1), { statusCode: 409 });

  const forced = await finish(await service.startVolumeJob(1, 'test', { force: true }));
  assert.equal(forced.status, 'done', forced.error);
  assert.deepEqual(generated, numbers);
  assert.deepEqual(editions.map(([name]) => name), ['student', 'teacher', 'answer']);
  assert.equal(editions[0][1], editions[1][1]);
  assert.equal(forced.summary.length, 8);
  assert.deepEqual(forced.lectures.map((d) => d.unitNumber), numbers);
  assert.ok(forced.lectures.every((d) => d.count > 0), JSON.stringify(forced.lectures));
  for (const row of forced.summary) {
    assert.equal(row.generationId, forced.id);
    assert.equal(row.totalQuestions, row.printedQuestions + row.reserveQuestions);
    assert.ok(row.printedQuestions >= 26 && row.printedQuestions <= 30 && row.even);
    assert.equal(row.rechecked, 1);
    assert.equal(row.unresolved, 0);
  }
  store.resetForTests();
  const catalog = await service.listTextbook();
  assert.ok(!catalog.unboundVolumes.includes(1) && !catalog.staleUnits.length);
  const book = await service.renderVolume(1, 'student');
  assert.equal(book.revision, forced.id);
  const single = await service.renderUnit(2, 'teacher');
  assert.equal(single.revision, forced.id);
  assert.equal(single.summary.printedQuestions, forced.summary[1].printedQuestions);
  await assert.rejects(service.renderUnitPdf(2, 'teacher', undefined, 'previous'), { statusCode: 409 });
  const boundPdf = await service.renderUnitPdf(2, 'teacher', undefined, single.revision);
  assert.ok(boundPdf.pdf && boundPdf.pdf.length > 100);
  assert.equal(book.toc.length, 8);
  assert.ok(book.toc.every((unit) => unit.page % 2 === 0));
  const lessonRevisions = [];
  for (const n of numbers) {
    const source = await service.lectureSource(n);
    assert.ok(source.bound && source.current);
    const start = book.toc[n - 1].page;
    assert.equal(source.pages.hero, start);
    const lesson = await lectures.get(source);
    assert.equal(lesson.status, catalog.lectureStatus[n]);
    assert.equal(lesson.stale, false);
    lessonRevisions.push(lesson.revision);
    assert.ok(lesson.deck.slides.every((slide) => slide.script && (!slide.page || slide.page >= start)));
    // Compare the lecture references with the actual bound PDF input, not
    // just a second call to the same page mapping function.
    const sheets = service.extractSheets(book.html).slice(start - 1, start - 1 + forced.summary[n - 1].pageCount);
    const ids = [...sheets.join('').matchAll(/data-qid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(ids.length, forced.summary[n - 1].printedQuestions);
    for (const q of lesson.questions) {
      assert.ok(sheets[q.page - start]?.includes('data-qid="' + ids[q.questionNumber - 1] + '"'), `${n}: ${q.id} p.${q.page}`);
    }
  }
  const before = await store.snapshot(numbers);

  // Force skips even a fully valid cache. A last-edition failure cannot
  // publish just the first few units or report success.
  failEdition = 'answer';
  const failed = await finish(await service.startVolumeJob(1, 'test', { force: true }));
  assert.equal(failed.status, 'error');
  assert.match(failed.error, /injected PDF failure/);
  assert.deepEqual(generated.slice(8), numbers);
  assert.deepEqual(await store.snapshot(numbers), before);
  for (const n of numbers) assert.equal((await lectures.get(await service.lectureSource(n))).revision, lessonRevisions[n - 1]);
  assert.equal((await service.renderVolume(1, 'teacher')).pageCount, book.pageCount);
  const recovery = await service.listTextbook();
  assert.deepEqual(recovery.draftUnits, numbers);
  assert.equal(recovery.recentJobs[1].status, 'error');
  assert.equal((await service.renderUnit(1, 'student', 'draft')).revision, failed.id);
  assert.equal((await service.renderUnit(1)).revision, forced.id);
  const draftPdf = await service.renderUnitPdf(1, 'student', 'draft', failed.id);
  assert.ok(draftPdf.pdf && draftPdf.pdf.length > 100);
  failEdition = null;

  const resumed = await finish(await service.startVolumeJob(1, 'test', { resume: true }));
  assert.equal(resumed.status, 'done', resumed.error);
  assert.equal(resumed.summary.length, 8);
  assert.ok(resumed.summary.every((row) => row.generationId === failed.id));
  assert.deepEqual((await service.listTextbook()).draftUnits, []);
  assert.equal(generated.length, 16);

  const fourth = before.get(4);
  await store.saveDocument(4, { ...fourth.document, publication_id: 'other-run' }, { pages: fourth.pages });
  await assert.rejects(service.renderVolume(1), { statusCode: 409 });
  const rebound = await finish(await service.startVolumeJob(1, 'test'));
  assert.equal(rebound.status, 'done', rebound.error);
  assert.equal(rebound.skipped.length, 8);
  assert.equal(generated.length, 16);
  await assert.rejects(service.renderVolumePdf(1, 'student', 0, 'light', book.revision), { statusCode: 409 });
  const current = await store.snapshot(numbers);
  await service.saveCurriculum(4, { title: '변경한 단원' });
  assert.ok((await service.listTextbook()).staleUnits.includes(4));
  assert.equal((await service.renderUnit(4)).stale, true);
  // A saved manuscript stays downloadable even after the curriculum hash moves;
  // only draft candidates and volume binds stay blocked until regenerated.
  // Editing one unit's curriculum hash also marks siblings stale (shared volume digest).
  const staleRendered = await service.renderUnit(2, 'teacher');
  assert.equal(staleRendered.stale, true);
  assert.equal(staleRendered.source, 'generated');
  const stalePdf = await service.renderUnitPdf(2, 'teacher', undefined, staleRendered.revision);
  assert.ok(stalePdf.pdf && stalePdf.pdf.length > 100);
  await assert.rejects(service.renderVolume(1), { statusCode: 409 });
  await assert.rejects(store.saveDocuments([...current.values()], current), { statusCode: 409 });
  assert.equal((await store.getCurriculum(4)).title, '변경한 단원');
  const auto = lectures.auto;
  lectures.auto = async () => { throw new Error('simulated lecture failure'); };
  const preview = await finish(await service.startGenerateJob(30, 'test'));
  lectures.auto = auto;
  assert.equal(preview.status, 'done', preview.error);
  assert.equal(preview.lectures[0].status, 'error');
  const observed = await service.lectureSource(30);
  assert.ok(!observed.bound && observed.current);
  assert.equal(observed.pages.hero, 1);
  const retried = await lectures.make(observed, { mode: 'missing' });
  assert.ok(retried.deck.slides.length);
  assert.equal(generated.length, 17, 'lecture retry must not regenerate the manuscript');
  assert.ok(!preview.html.includes('수능 맛보기'));
  assert.equal(preview.summary.printedQuestions, 14);
  const normalDraft = draft.runDraft;
  draft.runDraft = async (ctx, ...args) => {
    if (ctx.unit.number === 3) throw new Error('simulated review mismatch');
    return normalDraft(ctx, ...args);
  };
  const partial = await finish(await service.startVolumeJob(1, 'test', { force: true }));
  assert.equal(partial.status, 'error');
  assert.deepEqual(partial.failed.map((f) => f.code), ['003']);
  assert.deepEqual((await service.listTextbook()).draftUnits, [1, 2, 4, 5, 6, 7, 8]);
  draft.runDraft = normalDraft;
  const count = generated.length;
  const retry = await finish(await service.startVolumeJob(1, 'test', { resume: true }));
  assert.equal(retry.status, 'done', retry.error);
  assert.deepEqual(generated.slice(count), [3]);
  console.log(JSON.stringify({ generated, editions, toc: book.toc.map((part) => part.page), rollback: true }));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
