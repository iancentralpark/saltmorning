'use strict';

const path = require('path');
const draft = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'draft'));
const service = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'service'));
const curriculum = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'curriculum.json'));

function items(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      type: i % 2 ? '객관식' : '단답형',
      question: i % 2
        ? '다음 중 문장 성분으로 알맞은 것은?\nDogs bark.\n① 주어+동사\n② 주어만'
        : '빈칸에 품사를 쓰시오.\nquickly → _______',
      answer: i % 2 ? '①' : '부사',
      explanation: '이미 배운 품사와 문장 성분이다.',
      wrong_note_guide: '부사는 동사를 수식한다.'
    });
  }
  return out;
}

(async function main() {
  const record = curriculum.units.find((u) => u.number === 8);
  const volume = curriculum.volumes.find((v) => v.volume === record.volume);
  const ctx = draft.attachNeighbors(draft.buildContext(record, volume), curriculum.units);
  ctx.monthUnits = curriculum.units
    .filter((u) => u.part === 1 && u.kind === 'concept')
    .map((u) => ({ code: u.code, title: u.title, points: u.points }));
  const counts = draft.reviewCounts(record);
  if (counts.total !== 36) throw new Error('unit 8 should be a standard review');
  if (draft.reviewCounts({ number: 100 }).total !== 56) throw new Error('unit 100 should be heavier');
  if (draft.reviewCounts({ number: 32 }).total !== 56) throw new Error('cycle final should be heavier');
  if (draft.reviewCounts({ number: 50 }).total !== 36) throw new Error('unit 50 is no longer a heavy review');
  if (curriculum.units.find((u) => u.number === 50).kind !== 'concept') throw new Error('unit 50 should be a concept');

  const stages = [];
  const drafted = await draft.runReviewDraft(ctx, async (stage, payload) => {
    stages.push(stage);
    if (stage === 'review-summary') {
      return {
        note_example: {
          title: 'Part 1 정리',
          lines: ['001 품사', '002 문장 성분', '003 구와 절', '004 be동사']
        },
        concepts: [1, 2, 3, 4].map((n) => ({
          subtitle: '00' + n + '강 복습',
          explanation: '이미 배운 품사와 문장 성분을 다시 적는다.',
          teacher_cue: '정리표만 가리킨다.',
          examples: [{ type: 'printed', en: 'Dogs bark loudly.', ko: '개들이 크게 짖는다.' }]
        })),
        self_sentence_prompt: {
          instruction: '틀린 문장을 다시 쓰시오.',
          prompts: ['1) 품사', '2) 성분', '3) 어순'],
          grading_criteria: '배운 범위만 확인한다.'
        }
      };
    }
    if (stage === 'problems') return { items: items(payload.count) };
    if (stage === 'teach-fix') {
      return {
        note_example: {
          title: 'Part 1 정리',
          lines: ['001 {{blank:품사}}', '002 {{blank:문장 성분}}', '003 {{blank:구와 절}}', '004 {{blank:be동사}}']
        },
        concepts: [1, 2, 3, 4].map((n) => ({
          subtitle: '00' + n + '강 복습',
          explanation: '이미 배운 {{blank:품사}}와 {{blank:문장 성분}}을 다시 적는다. 수식은 {{blank:부사}}가 맡고, 서술의 핵은 {{blank:동사}}다.',
          teacher_cue: '정리표만 가리킨다.',
          examples: [{ type: 'printed', en: 'Dogs bark loudly.', ko: '개들이 크게 짖는다.' }]
        })),
        worked_examples: ['쉬움', '보통', '어려움'].map((level) => ({
          level,
          question: '품사를 쓰시오.\nquickly',
          solution: level + '의 품사는 {{blank:부사}}다. 동사를 {{blank:수식}}한다. 형용사와 {{blank:구별}}한다.'
        })),
        self_sentence_prompt: {
          instruction: '틀린 문장을 다시 쓰시오.',
          prompts: ['1) 품사', '2) 성분', '3) 어순'],
          grading_criteria: '배운 범위만 확인한다.'
        }
      };
    }
    if (stage === 'types') return { replacements: [] };
    if (stage === 'fact') throw new Error('full-draft fact pass should not run');
    if (stage === 'lintfix') return { fixes: [] };
    if (stage === 'blind') {
      return {
        answers: payload.items.map((item, index) => ({
          id: item.id,
          answer: index % 2 ? '①' : '부사'
        }))
      };
    }
    throw new Error('unexpected ' + stage);
  }, () => {});

  if (stages.indexOf('fact') >= 0) throw new Error('full-draft fact pass ran');
  if (stages.indexOf('blind') < 0) throw new Error('blind solve did not run');
  if (drafted.doc.unit_kind !== 'review') throw new Error('kind not set');
  const built = await service.buildUnit(drafted.doc);
  const html = built.editions.student.html;
  if (!html.includes('이달의 핵심 정리')) throw new Error('summary heading missing');
  if (!html.includes('이번 달 확인')) throw new Error('test heading missing');
  if (html.includes('나만의 예문 만들기')) throw new Error('concept writing heading leaked into review');
  const student = built.editions.student.fit;
  const teacher = built.editions.teacher.fit;
  if (student.pages.length !== teacher.pages.length || student.pages.length % 2 !== 0) {
    throw new Error('page parity ' + student.pages.length);
  }
  if (student.max > 1.5) throw new Error('overflow ' + student.max);
  console.log(JSON.stringify({
    pages: student.pages.length,
    problems: counts.total,
    overflow: student.max
  }));
}()).catch((err) => {
  console.error(err);
  process.exit(1);
});
