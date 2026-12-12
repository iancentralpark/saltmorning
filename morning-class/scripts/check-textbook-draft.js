'use strict';

const path = require('path');
const draft = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'draft'));
const service = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'service'));
const curriculum = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'curriculum.json'));

function items(n, label) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const tag = label + '-' + (i + 1);
    const scenes = [
      'harbor lights over the quiet pier',
      'mountain fog above the cedar trail',
      'market bells beside the river stall',
      'library stairs under the glass roof',
      'garden hose near the tomato vines',
      'station clock above the west platform',
      'kitchen radio during the rainy lunch',
      'bridge lamps along the night ferry',
      'classroom map behind the wooden desk',
      'beach shells after the morning tide'
    ];
    const scene = scenes[i % scenes.length] + ' in the ' + label + ' set number ' + (i + 1);
    if (i % 2 === 0) {
      out.push({
        type: '단답형',
        question: label + ' 단답 ' + (i + 1) + '. 빈칸에 알맞은 말을 쓰시오.\nThey have seen ' + scene + '.',
        answer: 'p.p.',
        explanation: '경험은 have/has + 과거분사다.',
        wrong_note_guide: '경험: ever, never'
      });
    } else {
      out.push({
        type: '객관식',
        question: label + ' 선택 ' + (i + 1) + '. 다음 중 경험 용법에 알맞은 것은?\nShe _______ ' + scene + '.\n1) has visited\n2) visited\n3) visit\n4) visiting',
        answer: '1',
        explanation: 'once는 경험이라 has visited를 쓴다.',
        wrong_note_guide: 'once는 경험'
      });
    }
  }
  return out;
}

function teach() {
  const concept = (n) => ({
    subtitle: n + '. 현재완료 경험',
    explanation: '현재완료는 과거에 시작한 일이 지금과 이어질 때 쓴다. 형태는 {{blank:have / has + p.p.}}이고, 경험을 말할 때는 ever나 never와 함께 쓴다.',
    teacher_cue: '경험에 별표를 치라고 안내한다.',
    examples: [
      { type: 'printed', en: 'I {{target:have visited}} Jeju.', ko: '나는 제주에 가 본 적이 있다.' },
      { type: 'lecture_only', en: 'She {{blank:has lived}} here since 2015.', ko: '그녀는 2015년부터 여기 살고 있다.' },
      { type: 'lecture_only', en: 'He {{blank:has never seen}} snow.', ko: '그는 눈을 본 적이 없다.' }
    ]
  });
  return {
    step1_tables: [{
      table_title: '현재완료 경험',
      headers: ['구분', '형태·공식', '의미 및 쓰임', '대표 예문'],
      rows: [
        ['경험', 'have / has + {{blank:과거분사}}', '한 일이 경험으로 남는다', 'I have visited Jeju.'],
        ['계속', 'have / has + {{blank:과거분사}}', '상태가 계속 이어진다', 'She has lived here since 2015.']
      ]
    }],
    note_example: {
      title: '현재완료 경험과 계속',
      lines: ['1. 공식 {{hl:have / has + p.p.}}', '2. 경험 ever, never', '3. 계속 for, since']
    },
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
  if (!teachPrompt.includes('3개 이상 5개 이하') || !teachPrompt.includes('형태·공식')) throw new Error('teach prompt blanks');
  const csatPrompt = draft.problemsPrompt(draft.buildContext(be, curriculum.volumes[0]), 'advanced', 8, [], { csat: true });
  if (!csatPrompt.includes('지문 1개') || !csatPrompt.includes('선지 5개') || !csatPrompt.includes('두 번째 지문을 붙이지 마라')) {
    throw new Error('csat prompt still allows a second passage');
  }
  if (!csatPrompt.includes('1) 2) 3) 4) 5)')) throw new Error('csat prompt still asks for circled digits');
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
  const record = curriculum.units.find((u) => u.number === 21);
  if (record.title.indexOf('빈도부사') < 0) throw new Error('unit 21 title ' + record.title);
  const volume = curriculum.volumes.find((v) => v.volume === record.volume);
  const ctx = draft.attachNeighbors(draft.buildContext(record, volume), curriculum.units);
  if (!ctx.later.some((u) => u.code === '022')) throw new Error('later units missing 022');
  const counts = draft.targetCounts(record);
  if (counts.total < 26 || counts.total > 29) throw new Error('unexpected total ' + counts.total);
  if (counts.concept_check !== 8 || counts.basic !== 10) throw new Error('concept split ' + JSON.stringify(counts));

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
            passage: 'The oak (A) [grew / has grown] since that spring.',
            question: '다음 글의 괄호 (A) 안에서 어법상 알맞은 것을 고르시오.\n1) grew\n2) has grown\n3) grows\n4) growing\n5) grown',
            answer: '2',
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
          answer: index === 0 ? 'completely-wrong' : (item.id === 'csat_1' ? '2' : (index % 2 === 0 ? 'p.p.' : '1'))
        }))
      };
    }
    if (stage === 'rewrite') {
      return {
        items: payload.items.map((item) => ({
          id: item.id,
          type: '단답형',
          question: '다시 쓴 ' + item.id + ' 문항이다. ' + item.id + '만의 항구 문장을 새로 쓴다.',
          answer: 'p.p.',
          explanation: '경험은 have/has + 과거분사다.',
          wrong_note_guide: '경험: ever, never'
        }))
      };
    }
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
