'use strict';

const path = require('path');
const assert = require('node:assert/strict');
const draft = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'draft'));
const service = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'service'));
const curriculum = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'curriculum.json'));

const { fixtureAsk, items, teach } = require('./textbook-fixture');

async function main() {
  if (!curriculum.meta || curriculum.meta.version !== 4) throw new Error('curriculum version');
  if (curriculum.units.length !== 100) throw new Error('expected 100 units');
  if (curriculum.volumes.length !== 12) throw new Error('expected 12 volumes');
  const reviews = curriculum.units.filter((u) => u.kind === 'review').map((u) => u.number);
  if (reviews.join(',') !== '8,16,24,32,40,48,57,66,74,82,91,100') throw new Error('review units ' + reviews);
  if (curriculum.units.filter((u) => u.kind === 'concept').length !== 88) throw new Error('concept count');
  if (curriculum.units[0].title.indexOf('be동사') !== 0) throw new Error('unit 1 title');
  const be = curriculum.units[0];
  if (draft.chapterFocus(be) !== 'form') throw new Error('unit 1 focus ' + draft.chapterFocus(be));
  const beCheck = draft.formatPlan(be, 'concept_check');
  const beBasic = draft.formatPlan(be, 'basic');
  const beAdv = draft.formatPlan(be, 'advanced');
  if (beCheck.indexOf('객관식') < 0 || beCheck.indexOf('빈칸') < 0) throw new Error('unit 1 check plan');
  if (/한 가지만/.test(beCheck + beBasic + beAdv)) throw new Error('plan collapsed to one format');
  const teachPrompt = draft.teachPrompt(draft.buildContext(be, curriculum.volumes[0]), [], {});
  if (!teachPrompt.includes('step1_tables') || !teachPrompt.includes('줄글')) throw new Error('teach prompt has no step1 tables');
  if (!teachPrompt.includes('<u>단어</u>') || !teachPrompt.includes('{{target}}는 쓰지 마라')) throw new Error('teach prompt still uses target tokens');
  assert.match(teachPrompt, /printed" 대표 예문 1개/);
  assert.match(teachPrompt, /lecture_only" 강의 예문 2개/);
  assert.match(teachPrompt, /worked_examples\)은 만들지 마라/);
  assert.match(teachPrompt, /첫 열.*함께 뚫지 마라/);
  assert.match(teachPrompt, /형태·공식/);
  const blanks = '{{blank:주어}}가 {{blank:단수}}이면 {{blank:단수동사}}를 쓴다.';
  const plain = (s) => s.replace(/\{\{blank:([^{}]+)\}\}/g, '$1');
  assert.equal(plain(draft.fitBlankRatio(blanks)), plain(blanks));
  assert.equal(draft.fitBlankRatio('{{blank:주어가}} 될 수 있는 {{blank:명사를}} 먼저 찾아 표시한다.'),
    '{{blank:주어}}가 될 수 있는 {{blank:명사}}를 먼저 찾아 표시한다.');
  assert.equal(draft.fitBlankRatio('형용사는 {{blank:명사}}를 꾸미거나 {{blank:보어}}로 쓰인다.'), '형용사는 {{blank:명사}}를 꾸미거나 {{blank:보어}}로 쓰인다.');
  const duplicate = teach();
  duplicate.concepts[0].examples[1].en = '<u>She</u> has lived here since 2015.';
  assert.match(draft.teachProblems(duplicate).join(' '), /예문이 중복/);
  const malformed = teach();
  malformed.concepts[0].explanation = '주어}}가 {{blank:단수}}이면 {{{{blank:blank}}:단수동사를 쓴다.';
  malformed.concepts[1].examples.forEach((ex) => { delete ex.type; });
  assert.match(draft.teachProblems(malformed).join(' '), /깨진/);
  assert.match(draft.teachProblems(malformed).join(' '), /printed/);
  // STEP 01 rows: 1~2 blanks, and the first column stays a clue.
  const rows = teach();
  rows.step1_tables[0].rows[0] = ['{{blank:경험}}', 'have / has + {{blank:과거분사}}', '한 일이 {{blank:경험}}으로 남는다', 'I have visited Jeju.'];
  const rowFaults = draft.teachProblems(rows).join(' ');
  assert.match(rowFaults, /1행 빈칸이 3개다/);
  assert.match(rowFaults, /1행은 첫 열과 다른 칸을 함께 뚫었다/);
  draft.repairTeachBlanks(rows);
  const fixedRow = rows.step1_tables[0].rows[0];
  assert.equal(fixedRow[0], '경험');
  assert.equal(fixedRow.join('').match(/\{\{blank:/g).length, 2);
  assert.doesNotMatch(draft.teachProblems(rows).join(' '), /빈칸이 \d개다|첫 열과 다른 칸/);
  // Lecture examples are short enough for a 5th grader to copy on one line.
  const longLecture = teach();
  longLecture.concepts[0].examples[1].en = 'They have tried ice skating together in the winter.';
  assert.match(draft.teachProblems(longLecture).join(' '), /4~7단어/);
  const shortLecture = teach();
  shortLecture.concepts[1].examples[2].en = 'We lived.';
  assert.match(draft.teachProblems(shortLecture).join(' '), /4~7단어/);
  const brief = teach();
  brief.concepts[1].examples[2].en = 'We have lived.';
  assert.match(draft.teachProblems(brief).join(' '), /\(권장\)/);
  assert.ok(!draft.blockingTeachFaults(brief).some((line) => /강의 예문/.test(line)));
  const retired = draft.assembleDoc(draft.buildContext(be, curriculum.volumes[0]), { ...teach(), worked_examples: [{ question: 'x', steps: ['a', 'b'], answer: 'c' }] }, {}, {});
  assert.deepEqual(retired.worked_examples, []);
  // Unit guards reach the prompts.
  const five = curriculum.units.find((u) => u.number === 5);
  const fiveCtx = draft.buildContext(five, curriculum.volumes[0]);
  assert.match(draft.teachPrompt(fiveCtx, [], {}), /절대 규칙[\s\S]*문장 형식 이름/);
  assert.match(draft.problemsPrompt(fiveCtx, 'advanced', 9, []), /보어\(C\)인 것은/);
  const eight = curriculum.units.find((u) => u.number === 8);
  const eightCtx = draft.attachNeighbors(draft.buildContext(eight, curriculum.volumes[0]), curriculum.units);
  eightCtx.monthUnits = curriculum.units.filter((u) => u.volume === 1 && u.kind === 'concept');
  const reviewPrompt8 = draft.problemsPrompt(eightCtx, 'basic', 10, []);
  assert.match(reviewPrompt8, /source_unit/);
  assert.match(reviewPrompt8, /현재시제/);
  assert.match(draft.problemsPrompt(eightCtx, 'advanced', 9, []), /"source_unit":0/);
  const csatPrompt = draft.problemsPrompt(draft.buildContext(be, curriculum.volumes[0]), 'advanced', 8, [], { csat: true });
  if (!csatPrompt.includes('지문 1개') || !csatPrompt.includes('선지 5개') || !csatPrompt.includes('두 번째 지문을 붙이지 마라')) {
    throw new Error('csat prompt still allows a second passage');
  }
  if (!csatPrompt.includes('1) 2) 3) 4) 5)')) throw new Error('csat prompt still asks for circled digits');
  const longLead = '다음 글의 (A), (B), (C)에 들어갈 말로 어법상 옳은 것을 고르시오. ' + '설명'.repeat(200);
  const longCsat = draft.assembleDoc(draft.buildContext(be, curriculum.volumes[0]), teach(), {
    concept_check: { items: items(1, 'a') },
    basic: { items: items(1, 'b') },
    advanced: {
      items: items(1, 'c'),
      csat_preview: {
        passage: 'My family lives near a park. The park (A) [is / are] quiet. A small pond (B) [has / have] clear water. Many ducks (C) [is / are] on the pond. I watch them every day.',
        question: longLead + '\n1) is – has – are\n2) is – have – are\n3) are – have – is\n4) are – has – are\n5) is – has – is',
        answer: '1', explanation: 'park와 pond는 단수이고 ducks는 복수다.',
        source_note: '수능 유형 연습 지문'
      }
    }
  }, { concept_check: 1, basic: 1, advanced: 1, reserve: 0 });
  assert.equal(draft.csatReady(longCsat.problems.csat_preview), true);
  assert.match(longCsat.problems.csat_preview.question, /\n5\) is – has – is$/);
  const clipped = draft.assembleDoc(draft.buildContext(be, curriculum.volumes[0]), {
    concepts: [{
      subtitle: '잘린 토큰',
      explanation: '밑줄 {{target:comes}} 그리고 잘린 {{target',
      examples: [{ type: 'printed', en: 'She {{target:comes}} home.', ko: '그녀는 집에 온다.' }]
    }, {
      subtitle: '둘째',
      explanation: '설명 {{blank:하나}} {{blank:둘}} {{blank:셋}}이다.',
      examples: []
    }, {
      subtitle: '셋째',
      explanation: '설명 {{blank:넷}} {{blank:다섯}} {{blank:여섯}}이다.',
      examples: []
    }]
  }, {
    concept_check: { items: items(1, 'a') },
    basic: { items: items(1, 'b') },
    advanced: { items: items(1, 'c') }
  }, { concept_check: 1, basic: 1, advanced: 1 });
  const saved = JSON.stringify(clipped);
  if (saved.includes('{{target')) throw new Error('assemble kept a target token');
  if (!saved.includes('<u>comes</u>')) throw new Error('assemble did not turn the target into an underline');
  const reviewPrompt = draft.reviewSummaryPrompt(draft.buildContext(curriculum.units.find((u) => u.number === 8), curriculum.volumes[0]));
  if (!reviewPrompt.includes('step1_tables')) throw new Error('review prompt has no step1 tables');
  const stored = draft.assembleDoc(draft.buildContext(be, curriculum.volumes[0]), {
    step1_tables: [{
      table_title: 'to부정사의 3가지 용법',
      headers: ['구분', '형태·공식', '의미 및 쓰임', '대표 예문'],
      rows: [
        ['명사적 용법', 'to + 동사원형', '~하는 것', 'To study English is fun.'],
        ['형용사적 용법', '명사 + to + 동사원형', '~할', 'I have a book to read.']
      ]
    }]
  }, {}, {});
  if (!stored.step1_tables || stored.step1_tables[0].headers.length !== 4 || stored.step1_tables[0].rows.length !== 2) {
    throw new Error('step1_tables were dropped');
  }
  if (beBasic.indexOf('배열') < 0 || beBasic.indexOf('문장 전환') < 0) throw new Error('unit 1 basic plan');
  if (beAdv.indexOf('영작') < 0 || beAdv.indexOf('오류 수정') < 0 || beAdv.indexOf('단순 객관식') < 0) throw new Error('unit 1 writing plan');
  const bePrompt = draft.problemsPrompt(draft.buildContext(be, curriculum.volumes[0]), 'concept_check', 8, []);
  if (bePrompt.indexOf('한 형식으로만 채우지 마라') < 0) throw new Error('prompt still locks one format');
  if (bePrompt.indexOf(beCheck) < 0) throw new Error('format plan missing from prompt');
  const passive = curriculum.units.find((u) => u.number === 37);
  if (!passive || draft.chapterFocus(passive) !== 'transform') throw new Error('passive chapter focus');
  const passiveBasic = draft.formatPlan(passive, 'basic');
  if (passiveBasic.indexOf('문장 전환') < 0 || passiveBasic.indexOf('배열') < 0) throw new Error('passive basic plan');
  if (/한 가지만/.test(passiveBasic)) throw new Error('passive plan collapsed');
  if (!curriculum.units[29].preview) throw new Error('unit 30 should be a preview');
  const preview = draft.problemsPrompt(draft.buildContext(curriculum.units[29]), 'advanced', 4, []);
  assert.match(preview, /csat_preview는 null/);
  assert.doesNotMatch(preview, /null이 아니라|csat_preview 1개/);
  const record = curriculum.units.find((u) => u.number === 21);
  if (record.title.indexOf('빈도부사') < 0) throw new Error('unit 21 title ' + record.title);
  const volume = curriculum.volumes.find((v) => v.volume === record.volume);
  const ctx = draft.attachNeighbors(draft.buildContext(record, volume), curriculum.units);
  if (!ctx.later.some((u) => u.code === '022')) throw new Error('later units missing 022');
  const counts = draft.targetCounts(record);
  if (counts.total < 26 || counts.total > 29) throw new Error('unexpected total ' + counts.total);
  if (counts.concept_check !== 8 || counts.basic !== 10) throw new Error('concept split ' + JSON.stringify(counts));

  const stages = [];
  const drafted = await draft.runDraft(ctx, fixtureAsk(stages));
  const mock = fixtureAsk();
  let repairedTable = false;
  let repairedCsat = false;
  await draft.runDraft(ctx, async (stage, payload) => {
    const response = await mock(stage, payload);
    if (stage === 'teach') {
      if (payload.prompt.includes('원래 글자·순서')) {
        repairedTable = true;
        return { step1_tables: response.step1_tables };
      }
      response.step1_tables[0].rows[2][1] = 'have / has + not + p.p.';
    }
    if (response.csat_preview) {
      if (payload.count === 1) {
        assert.match(payload.prompt, /직전 초안:/);
        repairedCsat = true;
        return { csatPreview: response.csat_preview };
      }
      delete response.csat_preview;
    }
    return response;
  });
  assert.ok(repairedTable && repairedCsat);

  if (stages.indexOf('fact') >= 0) throw new Error('full-draft fact pass ran');
  if (stages.indexOf('blind') < 0) throw new Error('blind solve did not run');
  if (stages.indexOf('rewrite') < 0) throw new Error('blind mismatch did not rewrite');
  // Blind solve is chunked (≈8 items), so a full unit needs several calls plus the recheck.
  assert.ok(stages.filter((s) => s === 'blind').length >= 2);
  assert.deepEqual(drafted.qa.rechecked_ids, ['cc_1']);
  assert.equal(drafted.qa.step2_representative, 3);
  assert.equal(drafted.qa.step2_lecture, 6);
  const sourceNote = drafted.doc.problems.csat_preview && drafted.doc.problems.csat_preview.source_note;
  if (!sourceNote || /유형 연계/.test(sourceNote)) throw new Error('csat source missing');
  if (!/변형|원문|수능|모의고사|학력평가/.test(sourceNote)) throw new Error('csat source is not specific');
  const lint = draft.lintUnit(drafted.doc, counts);
  if (lint.hard.length) throw new Error('lint hard: ' + lint.hard.join(' | '));
  const monotone = structuredClone(drafted.doc);
  monotone.problems.concept_check.forEach((q) => { q.type = '단답형'; });
  assert.match(draft.lintUnit(monotone, counts).hard.join(' '), /유형 "단답형"이 8개다/);
  const stray = structuredClone(drafted.doc);
  stray.unit_number = 8;
  stray.problems.basic[0].question = '‘나는 어제 학교에 갔다.’를 영작하시오.\nI went to school yesterday.';
  assert.match(draft.lintUnit(stray, counts).hard.join(' '), /학습 범위 위반.*과거시제/);
  const reasoned = structuredClone(drafted.doc);
  reasoned.unit_number = 8;
  reasoned.problems.basic[1].question = '두 문장의 차이를 서술하시오.\nHe is here.\nHe is tall.';
  assert.match(draft.lintUnit(reasoned, counts).hard.join(' '), /이유·차이를 서술시키는 문항/);
  const incomplete = structuredClone(drafted.doc);
  incomplete.problems.reserve.pop();
  assert.match(draft.lintUnit(incomplete, counts).hard.join(' '), /reserve 문항 수/);

  const banned = draft.lintUnit({
    concepts: [{}, {}, {}],
    problems: {
      concept_check: [{ id: 'x', question: '인강 필기를 쓰시오', answer: 'a', explanation: 'ok' }],
      basic: [{ id: 'y', question: 'q', answer: 'a', explanation: 'ok' }],
      advanced: [{ id: 'z', question: 'q', answer: 'a', explanation: 'ok' }]
    }
  }, { concept_check: 1, basic: 1, advanced: 1 });
  if (!banned.hard.some((line) => /금지/.test(line))) throw new Error('banned phrase was not caught');

  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.GEMINI_API_KEY;
  let reviewStatus = 0;
  try { await service.startGenerateJob(8); } catch (e) { reviewStatus = e.statusCode; }
  if (reviewStatus !== 503) throw new Error('review unit without a key should be 503, got ' + reviewStatus);
  let keyStatus = 0;
  try { await service.startGenerateJob(21); } catch (e) { keyStatus = e.statusCode; }
  if (keyStatus !== 503) throw new Error('missing Claude key should be 503, got ' + keyStatus);

  const built = await service.buildUnit(drafted.doc);
  assert.equal(built.printedIds.length, counts.total + 1);
  assert.equal(built.printedIds.length + drafted.qa.reserve_questions, drafted.qa.total_questions);
  assert.ok(!built.printedIds.some((id) => id.startsWith('rsv_')));
  const answerText = built.editions.answer.html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');
  for (const s of ['I have tried skiing.', 'He has never seen snow.', '과거분사']) assert.ok(answerText.includes(s), s);
  assert.ok(!built.editions.student.html.includes('I have tried skiing.'));
  const student = built.editions.student.fit;
  const teacher = built.editions.teacher.fit;
  if (student.pages.length !== teacher.pages.length) {
    throw new Error('page parity ' + student.pages.length + '/' + teacher.pages.length);
  }
  if (student.max > 1.5 || teacher.max > 1.5) {
    throw new Error('overflow ' + student.max + '/' + teacher.max);
  }
  [student, teacher].forEach((fit, index) => {
    const label = index ? 'teacher' : 'student';
    if (fit.pages.length % 2 !== 0) throw new Error(label + ' page count is odd: ' + fit.pages.length);
    fit.pages.forEach((page, index) => {
      const leaf = index === fit.pages.length - 1 && page.fill < 0.05;
      if (leaf) return;
      if (page.fill < 0.70) throw new Error(label + ' page ' + page.page + ' is only ' + page.fill);
    });
  });
  console.log(JSON.stringify({
    stages,
    problems: counts,
    pages: { student: student.pages.length, teacher: teacher.pages.length, answer: built.editions.answer.fit.pages.length },
    overflow: student.max,
    warnings: drafted.warnings
  }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
