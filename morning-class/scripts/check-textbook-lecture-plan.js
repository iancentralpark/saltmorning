'use strict';

const assert = require('node:assert/strict');
const { buildDeck, questionSlides } = require('../src/services/grammarTextbook/lecturePlan');
const { PIPELINE_VERSION, normalizeUnit } = require('../src/services/grammarTextbook/service');
const sample = require('../src/services/grammarTextbook/sample-unit-021.json');

function visible({ heading, lines, examples, wrongRight, quiz, table }) {
  return JSON.stringify({ heading, lines, examples, wrongRight, quiz, table });
}

const original = structuredClone(sample);
const pages = { hero: 4, 'note-0': 4, 'concept-0': 5, 'worked-0': 6, mistakes: 6,
  writing: 7, bs_1: 8, csat: 12, 'self-check': 12 };
const deck = buildDeck(sample, pages);
assert.deepEqual(deck, buildDeck(sample, pages));
assert.deepEqual(sample, original);
assert.equal(deck.unitNumber, 21);
assert.equal(deck.title, sample.title);
const { slides } = deck;
assert.ok(slides.length >= 25 && slides.length <= 35, `${slides.length} slides`);
assert.equal(new Set(slides.map(s => s.id)).size, slides.length);
assert.equal(slides[0].kind, 'title');
assert.equal(slides[1].blockType, 'HOOK');
assert.equal(slides.at(-1).sourceKey, 'self-check');
for (const s of slides) {
  assert.equal(s.page, pages[s.sourceKey] ?? null);
  assert.match(s.step, /^STEP 0[1-4]$/);
  assert.match(s.script, /[가-힣]/);
  assert.equal(s.locked, false);
  assert.equal(s.hidden, false);
  assert.doesNotMatch(JSON.stringify(s), /\{\{|<\/?(?:u|b|span|mark)>/);
  if (s.blockType === 'FORMULA') assert.match(s.lines.join(''), /[가-힣]/);
  if (s.blockType === 'DICTATION') {
    assert.equal(s.reveals.length, 1);
    assert.ok(!visible(s).includes(s.reveals[0]));
    assert.ok(s.script.includes(s.reveals[0]));
  }
}
const lectureExamples = normalizeUnit(sample).concepts.flatMap(c => c.examples).filter(ex => ex.type === 'lecture_only');
assert.equal(slides.filter(s => s.blockType === 'DICTATION').length, lectureExamples.length);
assert.equal(slides.flatMap(s => s.examples).length, sample.concepts.length);
assert.ok(!slides.some(s => s.blockType === 'WORKED'));
assert.ok(slides.some(s => s.sourceKey === 'writing'));
const picker = questionSlides(sample, pages);
const p = normalizeUnit(sample).problems;
const printed = [...p.concept_check, ...p.basic, ...p.advanced, p.csat_preview];
assert.equal(picker.length, printed.length);
picker.forEach((s, i) => {
  const q = printed[i];
  assert.equal(s.questionNumber, i + 1);
  assert.equal(s.sourceKey, q === p.csat_preview ? 'csat' : q.id);
  assert.ok(s.heading.includes(`${i + 1}번`));
  assert.ok(s.reveals.includes(q.answer.replace(/<\/?u>/g, '')));
  assert.ok(s.script.includes(`${i + 1}번`));
});
assert.equal(picker.at(-1).lines[0], p.csat_preview.passage);
assert.equal(picker.at(-1).page, 12);
for (const step of ['STEP 03', 'STEP 04']) {
  const chosen = slides.filter(s => s.questionNumber && s.step === step && s.sourceKey !== 'csat');
  assert.ok(chosen.length >= 2 && chosen.length <= 3);
  for (const s of chosen) assert.deepEqual(s, picker[s.questionNumber - 1]);
}
assert.ok(slides.some(s => s.sourceKey === 'csat'));

const doc = {
  pipeline_version: PIPELINE_VERSION, unit_number: 21, title: '점검',
  step1_tables: [{ table_title: '형태', headers: ['구분', '표현'],
    rows: Array.from({ length: 8 }, (_, i) => [`행 ${i}`, `{{blank:정답${i}}}`]) }],
  concepts: [{ subtitle: '규칙', explanation: '먼저 {{blank：첫 단서}} 다음 {{blank:둘째}}. ' + '형태를 대조한다. '.repeat(40),
    teacher_cue: '교사용 지시', examples: [
      { type: 'printed', en: '<u>She</u> runs.', ko: '그녀가 달린다.' },
      { type: 'lecture_only', en: 'I run.', ko: '나는 달린다.' },
      { type: 'lecture_only', en: 'We {{blank:run}}.', ko: '우리가 달린다.' }
    ] }],
  worked_examples: [{ question: '빈칸을 채우세요.', steps: ['주어를 찾는다.', '수를 본다.'], answer: 'runs' }],
  common_mistakes: [{ wrong: 'She run.', correct: 'She runs.', reason: '주어가 3인칭 단수이다.' }],
  self_sentence_prompt: { instruction: '문장을 쓰세요.', prompts: ['그는 달린다.'], model_answers: ['He runs.'] },
  problems: {
    basic: [{ id: 'b', question: '고르시오.\nI ____.\n① run\n② runs', answer: '①', explanation: '주어는 I이다.' }],
    reserve: [{ id: 'reserve', question: '제외' }],
    csat_preview: { id: 'c', passage: ' A sentence. ', question: '발문', answer: '답' }
  }
};
const custom = buildDeck(doc, pages).slides;
const tables = custom.filter(s => s.table);
assert.equal(tables.length, 2);
assert.deepEqual(tables.flatMap(s => s.reveals), Array.from({ length: 8 }, (_, i) => `정답${i}`));
assert.ok(tables.every(s => s.table.rows.every(row => row[1] === '____')));
const rules = custom.filter(s => s.blockType === 'FORMULA');
assert.ok(rules.length > 1);
assert.deepEqual(rules.flatMap(s => s.reveals), ['첫 단서', '둘째']);
assert.equal(rules[0].notes, '교사용 지시');
assert.doesNotMatch(visible(rules[0]), /첫 단서|둘째|교사용/);
assert.deepEqual(custom.filter(s => s.blockType === 'DICTATION').map(s => s.reveals[0]), ['I run.', 'We run.']);
assert.deepEqual(custom.filter(s => s.blockType === 'DICTATION').map(s => s.heading), ['강의 예문 1', '강의 예문 2']);
assert.ok(!custom.some(s => s.sourceKey === 'worked-0'), 'HOW 풀이 시범 slides are retired');
const trap = custom.find(s => s.sourceKey === 'mistakes');
assert.doesNotMatch(visible(trap), /She runs/);
assert.equal(trap.reveals[0], 'She runs.');
const writing = custom.find(s => s.sourceKey === 'writing');
assert.doesNotMatch(visible(writing), /He runs/);
assert.deepEqual(writing.reveals, ['He runs.']);
const all = questionSlides(doc);
assert.equal(all.length, 2);
assert.deepEqual(all[0].quiz, { prompt: '고르시오.\nI ____.', choices: ['① run', '② runs'] });
assert.deepEqual(all[0].reveals, ['①', '주어는 I이다.']);
assert.equal(custom.find(s => s.examples.length).examples[0].en, '【She】 runs.');
assert.equal(questionSlides({ ...doc, problems: { basic: [
  { id: 'u', question: '밑줄 친 표현은?\nA <u>cat</u> and a cat.' }
] } })[0].quiz.prompt, '밑줄 친 표현은?\nA 【cat】 and a cat.');
const preview = { ...doc, preview: true };
assert.equal(questionSlides(preview).length, 1);
assert.ok(!buildDeck(preview).slides.some(s => ['WORKED', 'TRAP'].includes(s.blockType)));
assert.match(buildDeck(preview).slides.at(-1).heading, /미리 보기/);
assert.match(buildDeck({ ...doc, unit_kind: 'review' }).slides.at(-1).heading, /복습/);
assert.ok(buildDeck({ note_example: { lines: ['1. 형태: have + p.p.'] } }).slides.some(s => s.table));
assert.deepEqual(questionSlides({}), []);
console.log(`Lecture plan OK: ${slides.length} slides, ${picker.length} printed questions`);
