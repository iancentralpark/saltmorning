'use strict';

// No provider or production storage: exercise real draft -> layout -> decks
// -> optimistic edits -> sync -> re-open/export using a temporary directory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grammar-studio-'));
delete process.env.DATABASE_URL;
delete process.env.OPS_DATABASE_URL;
process.env.GRAMMAR_TEXTBOOK_STORE = path.join(dir, 'units.json');
process.env.GRAMMAR_TEXTBOOK_LECTURE_STORE = path.join(dir, 'lectures.json');
const { fixtureAsk } = require('./textbook-fixture');
const draft = require('../src/services/grammarTextbook/draft');
const curriculum = require('../src/services/grammarTextbook/curriculum.json');
const service = require('../src/services/grammarTextbook/service');
const publication = require('../src/services/grammarTextbook/publication');
const store = require('../src/services/grammarTextbook/store');
const lectures = require('../src/services/grammarTextbook/lectures');
const ai = require('../src/services/grammarLectureSlidesService');

async function main() {
  const n = 41;
  const unit = service.curriculumUnit(n);
  const volume = curriculum.volumes.find((v) => v.volume === unit.volume);
  const ctx = draft.attachNeighbors(draft.buildContext(unit, volume), curriculum.units.filter((u) => u.volume === unit.volume));
  const { doc } = await draft.runDraft(ctx, fixtureAsk());
  const built = await service.buildUnit(doc);
  publication.seal(doc, ctx, 'first', built.printedIds);
  await store.saveDocument(n, doc, { pages: { student: built.editions.student.fit.pages.length } });
  const source = await service.lectureSource(n);
  assert.ok(source.current && !source.bound);
  assert.equal((await lectures.get(source)).deck, null);
  ai.askClaudeJson = () => assert.fail('Unexpected AI call');
  const initial = await lectures.make(source, { mode: 'missing' });
  assert.equal(initial.revision, 1);
  assert.equal((await lectures.make(source, { mode: 'missing' })).revision, 1);
  assert.ok(initial.deck.slides.length > 10);
  const deck = structuredClone(initial.deck);
  const selected = deck.slides[1];
  selected.heading = '직접 고친 설명';
  selected.locked = true;
  const manual = { ...selected, id: 'manual', sourceKey: '', heading: '수업에서 추가한 판서', script: '추가 설명입니다.' };
  deck.slides.splice(2, 0, manual);
  const saved = await lectures.save(source, { revision: 1, deck });
  assert.equal(saved.revision, 2);
  assert.deepEqual((await lectures.get(source)).deck, deck);
  await assert.rejects(lectures.save(source, { revision: 1, deck }), { statusCode: 409 });
  await assert.rejects(lectures.save(source, { revision: 2, deck: { ...deck, slides: [manual, manual] } }), { statusCode: 400 });
  await assert.rejects(lectures.download(n, 'json', 1), { statusCode: 409 });
  const backup = await lectures.download(n, 'json', 2);
  assert.deepEqual(JSON.parse(backup.buffer.toString()), deck);
  const confirmed = await lectures.version(source, { action: 'confirm', revision: 2 });
  assert.ok(confirmed.hasConfirmed && confirmed.confirmed);
  const request = { slideId: manual.id, revision: confirmed.revision, instruction: '설명 한 장을 추가해 줘' };
  const exact = await lectures.patch(source, { ...request, instruction: '교재 15번과 18번 문제 풀이 슬라이드 추가해줘' });
  assert.deepEqual(exact.slides.map(s => s.questionNumber), [15, 18]);
  for (const s of exact.slides) {
    const q = initial.questions[s.questionNumber - 1];
    assert.deepEqual(s, { ...q, id: s.id, locked: true });
  }
  ai.askClaudeJson = async (_, prompt) => {
    assert.ok(prompt.includes(manual.heading));
    return { operation: 'insertAfter', slides: [{ ...manual, heading: '제안된 설명' }] };
  };
  const proposal = await lectures.patch(source, request);
  assert.equal(proposal.operation, 'insertAfter');
  assert.notEqual(proposal.slides[0].id, manual.id);
  assert.deepEqual((await lectures.get(source)).deck, deck, 'a proposal must not change the draft');
  ai.askClaudeJson = async () => ({ operation: 'delete', slides: [] });
  await assert.rejects(lectures.patch(source, request), { statusCode: 502 });
  const changed = structuredClone(source);
  changed.doc.title = '개정 단원';
  changed.doc.concepts[0].subtitle = '새 개념 제목';
  changed.hash = 'second';
  await lectures.auto(changed);
  const stale = await lectures.get(changed);
  assert.equal(stale.stale, true);
  assert.ok(stale.changedIds.length > 0);
  assert.deepEqual(stale.deck, deck);
  await assert.rejects(lectures.version(changed, { action: 'confirm', revision: stale.revision }), { statusCode: 409 });
  const synced = await lectures.make(changed, { mode: 'sync', revision: stale.revision });
  assert.ok(!synced.stale && synced.hasConfirmed);
  assert.equal(synced.deck.slides.find((s) => s.id === selected.id).heading, selected.heading);
  assert.ok(synced.deck.slides.some((s) => s.id === manual.id));
  const restored = await lectures.version(changed, { action: 'restoreConfirmed', revision: synced.revision });
  assert.deepEqual(restored.deck, deck);
  assert.equal(restored.stale, true);
  // Older saved units can also get lectures without rerunning the author.
  const legacy = require('../src/services/grammarTextbook/sample-unit-021.json');
  await store.saveDocument(21, legacy);
  const old = await service.lectureSource(21);
  assert.ok(!old.current);
  const legacyDeck = await lectures.make(old, { mode: 'missing' });
  assert.ok(legacyDeck.deck.slides.length > 0);
  console.log({ slides: deck.slides.length, legacy: legacyDeck.deck.slides.length, versions: restored.revision });
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
}).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
