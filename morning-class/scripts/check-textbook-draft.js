'use strict';

const path = require('path');
const draft = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'draft'));
const service = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'service'));
const curriculum = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'curriculum.json'));

function items(n, label) {
  const out = [];
  for (let i = 0; i < n; i++) {
    if (i % 2 === 0) {
      out.push({
        type: '단답형',
        question: '빈칸에 알맞은 말을 쓰시오.\n현재완료 경험은 have + _______.',
        answer: 'p.p.',
        explanation: '경험은 have/has + 과거분사다.',
        wrong_note_guide: '경험: ever, never'
      });
    } else {
      out.push({
        type: '객관식',
        question: '다음 중 경험 용법에 알맞은 것은?\nShe _______ Jeju once.\n① has visited\n② visited',
        answer: '①',
        explanation: 'once는 경험이라 has visited를 쓴다.',
        wrong_note_guide: 'once는 경험'
      });
    }
  }
  out[0].explanation += ' ' + label;
  return out;
}

function teach() {
  const concept = (n) => ({
    subtitle: n + '. 현재완료 경험',
    explanation: '현재완료는 {{blank:have / has + p.p.}}이고, {{blank:경험}}은 {{blank:ever}}, {{blank:never}}와 함께 쓴다. 계속은 {{blank:for}}와 {{blank:since}}를 구분한다. {{symbol:trap}}',
    teacher_cue: '경험에 별표를 치라고 안내한다.',
    examples: [
      { type: 'printed', en: 'I {{target:have visited}} Jeju.', ko: '나는 제주에 가 본 적이 있다.' },
      { type: 'lecture_only', en: 'She {{blank:has lived}} here since 2015.', ko: '그녀는 2015년부터 여기 살고 있다.' }
    ]
  });
  return {
    note_example: {
      title: '현재완료 경험과 계속',
      lines: [
        '1. 공식 {{blank:have / has + p.p.}} {{symbol:star}}',
        '2. 경험 {{blank:ever}}, never',
        '3. 계속 {{blank:for}}, since',
        '4. 과거 부사 {{blank:yesterday}}'
      ]
    },
    worked_examples: ['쉬움', '보통', '어려움'].map((level) => ({
      level,
      question: '빈칸에 알맞은 말을 쓰시오.\nShe _______ Jeju once.',
      solution: level + '은 {{blank:경험}}이다. once는 {{blank:횟수}}다. 형태는 {{blank:has visited}}이다.'
    })),
    concepts: [concept(1), concept(2), concept(3)],
    self_sentence_prompt: {
      instruction: '경험과 계속으로 문장 3개를 쓰시오.',
      prompts: ['1) 경험', '2) 계속', '3) 과거'],
      grading_criteria: 'have/has와 for, since를 확인한다.'
    }
  };
}

async function main() {
  if (!curriculum.meta || curriculum.meta.version !== 4) throw new Error('curriculum version');
  if (curriculum.units.length !== 100) throw new Error('expected 100 units');
  if (curriculum.volumes.length !== 12) throw new Error('expected 12 volumes');
  const reviews = curriculum.units.filter((u) => u.kind === 'review').map((u) => u.number);
  if (reviews.join(',') !== '8,16,24,32,40,48,57,66,74,82,91,100') throw new Error('review units ' + reviews);
  if (curriculum.units.filter((u) => u.kind === 'concept').length !== 88) throw new Error('concept count');
  if (curriculum.units[0].title.indexOf('be동사') !== 0) throw new Error('unit 1 title');
  if (!curriculum.units[29].preview) throw new Error('unit 30 should be a preview');
  if (!draft.csatCitationOk('2024학년도 대학수학능력시험 영어 29번')) throw new Error('real csat citation rejected');
  if (!draft.csatCitationOk('2023년 9월 고3 모의평가 29번')) throw new Error('mock citation rejected');
  if (draft.csatCitationOk('2024학년도 수능 변형')) throw new Error('rewritten csat was accepted');
  if (draft.csatCitationOk('고1 어법 기출 변형')) throw new Error('vague csat was accepted');
  if (draft.canonicalType('Unscramble') !== '배열') throw new Error('unscramble type');
  if (draft.canonicalType('직역하기') !== '직역') throw new Error('translation type');
  const record = curriculum.units.find((u) => u.number === 21);
  if (record.title.indexOf('빈도부사') < 0) throw new Error('unit 21 title ' + record.title);
  const volume = curriculum.volumes.find((v) => v.volume === record.volume);
  const ctx = draft.attachNeighbors(draft.buildContext(record, volume), curriculum.units);
  if (!ctx.later.some((u) => u.code === '022')) throw new Error('later units missing 022');
  const counts = draft.targetCounts(record);
  if (counts.total < 40 || counts.total > 60) throw new Error('unexpected total ' + counts.total);

  const stages = [];
  const drafted = await draft.runDraft(ctx, async (stage, payload) => {
    stages.push(stage);
    if (stage === 'outline') {
      return { subpoints: [{ id: 's1', text: '경험', keywords: ['경험', 'have'] }], excluded: ['022강 완료'] };
    }
    if (stage === 'teach') return teach();
    if (stage === 'problems') {
      const made = items(payload.count, payload.bucket);
      if (payload.bucket === 'advanced') {
        return {
          items: made,
          reserve: items(6, 'reserve'),
          csat_preview: {
            source_note: '고1 어법 기출 변형',
            passage: 'It has grown since that spring.',
            question: '괄호에 알맞은 것은?\n① grew\n② has grown',
            answer: '②',
            explanation: 'since는 계속이므로 has grown이다.',
            high_school_bridge: 'since와 현재완료 호응은 고등 어법으로 이어진다.'
          }
        };
      }
      return { items: made };
    }
    if (stage === 'fact') throw new Error('full-draft fact pass should not run');
    if (stage === 'lintfix') return { fixes: [] };
    if (stage === 'blind') {
      return {
        answers: payload.items.map((item, index) => ({
          id: item.id,
          answer: index === 0 ? 'completely-wrong' : (item.id === 'csat_1' ? '②' : (index % 2 === 0 ? 'p.p.' : '①'))
        }))
      };
    }
    if (stage === 'rewrite') {
      return {
        items: payload.items.map((item) => ({
          id: item.id,
          type: '단답형',
          question: '빈칸에 알맞은 말을 쓰시오.\n경험의 현재완료는 have + _______.',
          answer: 'p.p.',
          explanation: '경험은 have/has + 과거분사다.',
          wrong_note_guide: '경험: ever, never'
        }))
      };
    }
    if (stage === 'teach-fix') return teach();
    if (stage === 'types') return { replacements: [] };
    throw new Error('unexpected stage ' + stage);
  }, () => {});

  if (stages.indexOf('fact') >= 0) throw new Error('full-draft fact pass ran');
  if (stages.indexOf('blind') < 0) throw new Error('blind solve did not run');
  if (stages.indexOf('rewrite') < 0) throw new Error('blind mismatch did not rewrite');
  const sourceNote = drafted.doc.problems.csat_preview && drafted.doc.problems.csat_preview.source_note;
  if (!sourceNote || /유형 연계/.test(sourceNote)) throw new Error('csat source missing');
  if (!/변형|원문|수능|모의고사|학력평가/.test(sourceNote)) throw new Error('csat source is not specific');
  const lint = draft.lintUnit(drafted.doc, counts);
  if (lint.hard.length) throw new Error('lint hard: ' + lint.hard.join(' | '));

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
  const student = built.editions.student.fit;
  const teacher = built.editions.teacher.fit;
  if (student.pages.length !== teacher.pages.length || student.pages.length % 2 !== 0) {
    throw new Error('page parity ' + student.pages.length + '/' + teacher.pages.length);
  }
  if (student.max > 1.5 || teacher.max > 1.5) {
    throw new Error('overflow ' + student.max + '/' + teacher.max);
  }
  const teacherHtml = built.editions.teacher.html;
  if (teacherHtml.includes('⚡')) throw new Error('lightning mark remains');
  if (!teacherHtml.includes('△') || !teacherHtml.includes('함께 풀어 보기')) throw new Error('triangle or worked examples missing');
  if (/관문[^<]{0,24}문항/.test(teacherHtml)) throw new Error('gate title still shows an item count');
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
