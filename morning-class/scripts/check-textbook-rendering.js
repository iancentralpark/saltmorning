'use strict';

// Offline fixture: exercise the same measured blocks as the classroom books.
const assert = require('node:assert/strict');
const service = require('../src/services/grammarTextbook/service');
const legacy = require('../src/services/grammarTextbook/sample-unit-021.json');

const fixture = {
  unit_number: 1,
  title: 'be동사 문장: 긍정·부정·의문',
  step1_tables: [{
    table_title: '주어와 형태 연결',
    headers: ['구분', '동사', '의미', '예문'],
    rows: [['복수', '{{blank:are}}', '여럿 (복수)', 'They are ready.']]
  }],
  concepts: [{
    subtitle: '주어에 따른 변화',
    explanation: '{{hl:주어}}가 하나이면 {{blank：단수}}이다. (문장 성분을 확인한다.)',
    examples: [
      { type: 'printed', en: 'You are happy.', ko: '너는 행복하다.' },
      { type: 'printed', en: 'I am here.', ko: '나는 여기 있다.' },
      { type: 'lecture_only', en: 'They are friends.', ko: '그들은 친구다.' }
    ]
  }],
  worked_examples: [{ question: 'She ___ happy.', steps: ['주어를 찾는다.', '단수형을 쓴다.'], answer: 'is' }],
  common_mistakes: [{ wrong: 'We is here.', correct: 'We are here.', reason: '주어가 복수다.' }],
  self_sentence_prompt: {
    instruction: '자신을 소개하시오.', prompts: ['이름'], model_answers: ['I am Mina.'], grading_criteria: '이름과 am을 확인한다.'
  },
  problems: {
    concept_check: [2, '2)', '②'].map((answer, i) => ({
      id: 'mc' + i, type: '객관식', answer, review_unit: i % 2 + 1,
      question: '빈칸에 들어갈 말을 고르시오' + (i === 1 ? '：' : ': ') + ['Paul', 'Jin', 'Jane'][i]
        + ' ___ early.' + (i === 2 ? '\n① am ② is ③ are' : '\n1) am\n2) is\n3) are')
    })),
    basic: [
      { id: 'short', review_unit: 2, type: '단답', question: '형태를 쓰시오: He ___ here.', answer: '<u>is</u>' },
      { id: 'order', review_unit: 1, type: '문장 배열', question: '배열하시오: [ happy / I / am ]', answer: 'I am happy.' }
    ],
    advanced: [
      {
        id: 'compose', review_unit: 3, type: '영작', question: '의문문 어순에 맞게 영작하시오.', answer: 'Are you ready?',
        accepted_answers: ['Are you <u>prepared</u>?'], grading_criteria: '의문문 어순을 확인한다.',
        explanation: '<u>Are</u> & <u>you</u>', wrong_note_guide: '{{target:Are}}를 앞으로 옮긴다.'
      },
      { id: 'error', review_unit: 8, type: '오류 분석', question: '다음 오류의 이유를 구체적으로 설명하시오: I is happy.', answer: 'I am happy.' }
    ],
    reserve: [{ id: 'spare', review_unit: 7, question: 'Spare prompt', answer: 'Spare answer' }],
    csat_preview: { id: 'csat_1', passage: 'Passage only.', question: '어법상 맞는 것은?\n1) is\n2) are\n3) am', answer: '2)' }
  }
};

const text = (s) => s.replace(/<[^>]*>/g, '');
const ids = (s) => [...s.matchAll(/data-qid="([^"]+)"/g)].map((m) => m[1]);
const item = (s, id) => s.split('data-qid="' + id + '"')[1].split('</article>')[0];

(async () => {
  const normalized = service.normalizeUnit(legacy);
  for (const card of normalized.concepts) {
    assert.deepEqual(card.examples.map((e) => e.type), ['printed', 'printed', 'lecture_only']);
    assert.ok(card.examples.every((e) => !e.en.includes('{{blank')));
  }
  const { editions } = await service.buildUnit(fixture);
  const { student: { html: student }, teacher: { html: teacher }, answer: { html: key } } = editions;
  const order = ['mc0', 'mc1', 'mc2', 'short', 'order', 'compose', 'error', 'csat_1'];
  for (const html of [student, teacher, key]) {
    assert.deepEqual(ids(html), order);
    assert.doesNotMatch(html, /Spare |&lt;\/?u&gt;|\{\{|STEP [1-4]\b/);
    assert.match(html, /주어와 형태 연결/);
    for (const step of ['01', '02', '03', '04']) assert.ok(html.includes('STEP ' + step));
  }
  assert.equal((student.match(/class="blank-line/g) || []).length, 2);
  assert.equal((teacher.match(/class="blank-answer"/g) || []).length, 2);
  assert.equal((student.match(/class="ex-en"/g) || []).length, 2);
  assert.match(student, /class="hl">주어/);
  assert.doesNotMatch(text(student), /They are friends|I am Mina/);
  assert.match(text(teacher), /They are friends/);
  assert.match(text(student), /풀이 시범[\s\S]*자주 틀리는 표현[\s\S]*개념 자기 점검[\s\S]*주어에 따른 변화/);
  assert.match(text(key), /단수[\s\S]*They are friends[\s\S]*I am Mina[\s\S]*이름과 am/);
  assert.match(key, /class="blank-answer">are/);
  assert.match(item(key, 'compose'), /<u>prepared<\/u>[\s\S]*의문문 어순[\s\S]*<u>Are<\/u> &amp; <u>you<\/u>/);
  assert.ok(item(teacher, 'short').includes('<u>is</u>'));
  for (const [i, name] of ['Paul', 'Jin', 'Jane'].entries()) {
    assert.ok(item(student, 'mc' + i).includes(name));
    assert.match(item(teacher, 'mc' + i), /mc-key"><span class="choice-num">2<\/span>/);
  }
  for (const [id, lines] of Object.entries({ short: 1, order: 1, compose: 2, error: 3 })) {
    assert.equal((item(student, id).match(/class="write-line"/g) || []).length, lines, id);
    if (lines > 1) assert.ok(student.includes('class="q-item q-wide" data-qid="' + id + '"'));
  }
  const review = await service.buildUnit({ ...fixture, unit_number: 8, unit_kind: 'review' });
  for (const { html } of [review.editions.student, review.editions.teacher]) {
    const guide = text(html.split('class="study-guide diagnosis"')[1].split('</section>')[0]);
    assert.match(guide, /2문항 이상.*01, 03, 05번 → UNIT 001.*02, 04번 → UNIT 002.*06번 → UNIT 003/);
    assert.doesNotMatch(guide, /UNIT 00[78]/);
  }
  const preview = await service.buildUnit({ ...fixture, unit_number: 30, preview: true });
  for (const { html } of Object.values(preview.editions)) {
    assert.deepEqual(ids(html), order.slice(0, -1));
    assert.doesNotMatch(html, /수능|관문|실전|채점 기준|Spare |Passage only/);
  }
  console.log('Textbook rendering: classroom, answer booklet, review, preview and legacy examples passed.');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
