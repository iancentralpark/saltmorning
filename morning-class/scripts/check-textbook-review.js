'use strict';

const path = require('path');
const draft = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'draft'));
const service = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'service'));
const curriculum = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'curriculum.json'));

function items(n, label) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const tag = (label || 'r') + '-' + (i + 1);
    out.push({
      type: i % 2 ? '객관식' : '단답형',
      question: i % 2
        ? label + ' 선택 ' + (i + 1) + '. 다음 중 문장 성분으로 알맞은 것은?\nThe ' + tag + ' dogs bark beside the ' + label + ' gate.\n1) 주어+동사\n2) 주어만\n3) 목적어만\n4) 보어만'
        : label + ' 단답 ' + (i + 1) + '. 빈칸에 품사를 쓰시오.\nThe ' + tag + ' runner moved across the ' + label + ' field. _______',
      answer: i % 2 ? '1' : '부사',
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
  if (counts.total !== 27) throw new Error('unit 8 should be a standard review');
  if (draft.reviewCounts({ number: 100 }).total !== 29) throw new Error('unit 100 should be heavier');
  if (draft.reviewCounts({ number: 32 }).total !== 29) throw new Error('cycle final should be heavier');
  if (draft.reviewCounts({ number: 50 }).total !== 27) throw new Error('unit 50 is no longer a heavy review');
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
        step1_tables: [{
          table_title: '품사와 문장 성분',
          headers: ['구분', '형태·공식', '의미 및 쓰임', '대표 예문'],
          rows: [
            ['품사', '{{blank:명사와 동사}}의 구분을 표에서 확인한다', '단어의 갈래를 문장 앞에서 나눈다', 'Dogs bark.'],
            ['성분', '{{blank:주어와 동사}}의 구분을 표에서 확인한다', '문장 속 역할을 문장 앞에서 나눈다', 'Cats sleep.']
          ]
        }],
        concepts: [1, 2, 3, 4].map((n) => ({
          subtitle: '00' + n + '강 복습',
          explanation: '갈래는 {{blank:품사와 문장}}이고 역할 이름은 따로 적는다.',
          teacher_cue: '정리표만 가리킨다.',
          examples: [
            { type: 'printed', en: 'Dogs bark loudly ' + n + '.', ko: '개들이 크게 짖는다.' },
            { type: 'lecture_only', en: 'Cats sleep quietly ' + n + '.', ko: '고양이들이 조용히 잔다.' }
          ]
        })),
        self_sentence_prompt: {
          instruction: '틀린 문장을 다시 쓰시오.',
          prompts: ['1) 품사', '2) 성분', '3) 어순'],
          grading_criteria: '배운 범위만 확인한다.'
        }
      };
    }
    if (stage === 'problems') {
      const made = items(payload.count, payload.bucket);
      if (payload.bucket !== 'advanced') return { items: made };
      return {
        items: made,
        csat_preview: {
          source_note: '수능 유형 연습 지문',
          passage: 'Dogs (A) [bark / barks] when they see a stranger.',
          question: '다음 글의 괄호 (A) 안에서 어법상 알맞은 것을 고르시오.\n1) bark\n2) barks\n3) barking\n4) barked\n5) to bark',
          answer: '1',
          explanation: '주어가 복수라 bark를 쓴다.',
          high_school_bridge: '수 일치는 이후 어법으로 이어진다.'
        }
      };
    }
    if (stage === 'fact') throw new Error('full-draft fact pass should not run');
    if (stage === 'lintfix') return { fixes: [] };
    if (stage === 'rewrite') {
      return {
        items: payload.items.map((item) => ({
          id: item.id,
          type: '단답형',
          question: '다시 쓴 ' + item.id + ' 복습 문항이다. ' + item.id + '만의 문장을 새로 쓴다.',
          answer: '부사',
          explanation: '이미 배운 품사와 문장 성분이다.',
          wrong_note_guide: '부사는 동사를 수식한다.'
        }))
      };
    }
    if (stage === 'blind') {
      return {
        answers: payload.items.map((item, index) => ({
          id: item.id,
          answer: index % 2 ? '1' : '부사'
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
  if (student.pages.length !== teacher.pages.length) {
    throw new Error('page parity ' + student.pages.length);
  }
  if (student.max > 1.5) throw new Error('overflow ' + student.max);
  [student, teacher].forEach((fit, index) => {
    const label = index ? 'teacher' : 'student';
    if (fit.pages.length % 2 !== 0) throw new Error(label + ' page count is odd: ' + fit.pages.length);
    fit.pages.forEach((page, pageIndex) => {
      const leaf = pageIndex === fit.pages.length - 1 && page.fill < 0.05;
      if (leaf) return;
      if (page.fill < 0.70) throw new Error(label + ' page ' + page.page + ' is only ' + page.fill);
    });
  });
  console.log(JSON.stringify({
    pages: student.pages.length,
    problems: counts.total,
    overflow: student.max
  }));
}()).catch((err) => {
  console.error(err);
  process.exit(1);
});
