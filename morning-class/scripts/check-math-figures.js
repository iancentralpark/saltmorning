'use strict';

/**
 * Checks teaching figures: the spec matches the answer, the drawing
 * does not print that answer, and a generated chapter keeps the picture.
 */

const assert = require('assert');
const { getChapter } = require('../src/services/mathCurriculum');
const { normalizeFigure } = require('../src/services/mathFigures');
const visuals = require('../src/services/mathVisuals');
const figureReview = require('../src/services/mathFigureReview');
const { renderWorkbookHtml } = require('../src/services/mathWorkbookHtml');
const svc = require('../src/services/mathWorkbookService');

const chapters = {
  fractions: getChapter('pa-c02'),
  decimals: getChapter('pa-c03'),
  ratios: getChapter('pa-c04'),
  percent: getChapter('pa-c05'),
  integers: getChapter('pa-c06'),
  plane: getChapter('pa-c11'),
  review: getChapter('pa-c13'),
  algebraPercent: getChapter('a1-c06'),
  slope: getChapter('a1-c08'),
  line: getChapter('a1-c09'),
  operations: getChapter('pa-c01'),
  geometry: getChapter('gm-c01')
};

function texts(svg) {
  const out = [];
  const re = /<text\b[^>]*>([^<]*)<\/text>/g;
  let m;
  while ((m = re.exec(svg))) out.push(m[1]);
  return out;
}

function textNodes(svg) {
  const out = [];
  const re = /<text\b([^>]*)>([^<]*)<\/text>/g;
  let m;
  while ((m = re.exec(svg))) {
    out.push({
      x: Number((/x="([0-9.]+)"/.exec(m[1]) || [])[1]),
      anchor: ((/text-anchor="([^"]+)"/.exec(m[1]) || [])[1]) || 'middle',
      text: m[2]
    });
  }
  return out;
}

function accept(chapter, raw, role, answer) {
  const figure = visuals.normalize(raw, chapter, role || 'question');
  assert.ok(figure, 'normalize failed for ' + chapter.id + ' ' + JSON.stringify(raw));
  if (role === 'concept') {
    assert.strictEqual(figure.ask, 'show');
    assert.ok(visuals.renderVisualSvg(figure).includes('<svg'));
    return figure;
  }
  const checked = visuals.check({ answer: answer, figure: figure });
  assert.strictEqual(checked.ok, true, chapter.id + ' ' + figure.kind + ' ' + answer + ' ' + checked.reason);
  const wrong = visuals.check({ answer: answer === '0' ? '1' : '0', figure: figure });
  assert.strictEqual(wrong.ok, false, 'wrong answer was accepted');
  const svg = visuals.renderVisualSvg(figure);
  assert.ok(svg.includes('<svg'));
  assert.ok(!/<script|foreignObject/i.test(svg));
  return { figure: figure, svg: svg };
}

function hides(svg, answer) {
  assert.ok(!texts(svg).includes(String(answer)), 'answer ' + answer + ' was printed: ' + texts(svg).join(' | '));
}

const cases = [
  ['integers', { kind: 'numberline', min: -6, max: 6, points: [-4], ask: 'absolute' }, '4'],
  ['integers', { kind: 'numberline', min: -6, max: 6, points: [-4, 2], ask: 'distance' }, '6'],
  ['integers', { kind: 'numberline', min: -6, max: 6, points: [-4, 2], ask: 'greater' }, '2'],
  ['integers', { kind: 'numberline', min: -8, max: 8, jump: { from: -2, by: 5, times: 1 }, ask: 'land' }, '3'],
  ['integers', { kind: 'numberline', min: -8, max: 4, jump: { from: 0, to: -6, times: 3 }, ask: 'step' }, '-2'],
  ['decimals', { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.4], ask: 'read' }, '0.4'],
  ['decimals', { kind: 'numberline', min: 0, max: 1, points: [0.4], ask: 'read' }, '0.4'],
  ['decimals', { kind: 'numberline', min: 0, max: 1, step: '0.10', points: [0.2, 0.9], ask: 'distance' }, '0.7'],
  ['decimals', { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.4, 0.7], ask: 'greater' }, '0.7'],
  ['decimals', { kind: 'numberline', min: 0, max: 1, step: 0.1, jump: { from: 0.2, by: 0.3, times: 2 }, ask: 'land' }, '0.8'],
  ['percent', { kind: 'pie', percent: 25, whole: 80, ask: 'part' }, '20'],
  ['percent', { kind: 'pie', part: 20, whole: 80, ask: 'percent' }, '25'],
  ['percent', { kind: 'pie', percent: 25, part: 20, ask: 'whole' }, '80'],
  ['ratios', { kind: 'ratio', left: 2, right: 3, copies: 4, ask: 'right' }, '12'],
  ['fractions', { kind: 'fraction', parts: 8, shaded: 3, ask: 'value' }, '3/8'],
  ['fractions', { kind: 'fraction', parts: 8, shaded: 3, extra: 2, ask: 'sum' }, '5/8'],
  ['plane', { kind: 'plane', x: 2, y: -3, ask: 'point' }, '2, -3'],
  ['plane', { kind: 'plane', x: 2, y: 1, x2: 2, y2: 5, ask: 'distance' }, '4'],
  ['slope', { kind: 'slope', x1: 1, y1: 1, x2: 4, y2: 3, ask: 'slope' }, '2/3'],
  ['slope', { kind: 'slope', x1: 0, y1: 1, x2: 2, rise: 3, run: 1, ask: 'y' }, '7'],
  ['line', { kind: 'line', m: 2, b: -1, ask: 'slope' }, '2'],
  ['line', { kind: 'line', m: 2, b: -1, ask: 'intercept' }, '-1']
];

cases.forEach(function (row) {
  const got = accept(chapters[row[0]], row[1], 'question', row[2]);
  if (['20', '25', '100', '60', '12', '3', '-4', '-2', '7', '5', '-1'].includes(row[2]) && row[1].ask !== 'greater' && row[1].ask !== 'slope' && row[1].ask !== 'distance') {
    hides(got.svg, row[2]);
  }
});

assert.strictEqual(visuals.normalize({ kind: 'pie', percent: 25, whole: 80, ask: 'part' }, chapters.operations, 'question'), null);
assert.strictEqual(visuals.normalize({ kind: 'proportion', a: 3, b: 8, c: 9, ask: 'd' }, chapters.percent, 'question'), null);
assert.strictEqual(visuals.normalize({ kind: 'pie', part: 90, whole: 250, ask: 'percent' }, chapters.percent, 'question'), null);
const quarter = visuals.normalize({ kind: 'pie', part: 20, whole: 80, ask: 'percent' }, chapters.percent, 'question');
assert.ok(quarter && quarter.percent === 25);
assert.ok(!texts(visuals.renderVisualSvg(quarter)).includes('?'));
assert.ok(!visuals.renderVisualSvg(quarter).includes('20 / 80'));
const proportionLesson = visuals.lessonFigures(chapters.percent, 'en').find(function (figure) { return figure.kind === 'proportion'; });
const proportionSvg = visuals.renderVisualSvg(proportionLesson);
assert.deepStrictEqual(texts(proportionSvg).slice().sort(), ['0', '0', '2', '3', '4', '6']);
assert.ok(!proportionSvg.includes('×'));
assert.ok(!texts(proportionSvg).some(function (label) { return label.indexOf('/') >= 0; }));
const ratioShown = visuals.normalize(
  { kind: 'ratio', left: 2, right: 3, copies: 3, ask: 'show', caption: 'Three copies of 2 for every 3.' },
  chapters.ratios,
  'concept'
);
const ratioSvg = visuals.renderVisualSvg(ratioShown);
const ratioNodes = textNodes(ratioSvg);
const colon = ratioNodes.find(function (node) { return node.text === ':'; });
const ratioLabel = ratioNodes.find(function (node) { return node.text === '2 : 3'; });
const leftEq = ratioNodes.find(function (node) { return node.text === '2 × 3 = 6'; });
const rightEq = ratioNodes.find(function (node) { return node.text === '3 × 3 = 9'; });
const centers = Array.from(ratioSvg.matchAll(/translate\(([\d.]+) /g), (m) => Number(m[1]));
assert.strictEqual(centers.length, 5);
assert.ok(Math.abs((centers[1] + centers[2]) / 2 - colon.x) < 0.1);
assert.strictEqual(colon.anchor, 'middle');
assert.ok(Math.abs(ratioLabel.x - colon.x) < 1);
assert.strictEqual(leftEq.x, (centers[0] + centers[1]) / 2);
assert.strictEqual(rightEq.x, (centers[2] + centers[4]) / 2);
assert.strictEqual(visuals.normalize({ kind: 'numberline', min: -5, max: 5, points: [-4], ask: 'absolute' }, chapters.integers, 'concept'), null);
assert.strictEqual(visuals.normalize({ kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.4], ask: 'read' }, chapters.integers, 'question'), null);
assert.strictEqual(visuals.normalize({ kind: 'numberline', min: -6, max: 6, points: [-4], ask: 'read' }, chapters.integers, 'question'), null);
assert.strictEqual(visuals.figureSlot(chapters.integers, 'guided'), 'teach');
assert.strictEqual(visuals.figureSlot(chapters.integers, 'basic'), 'teach');
assert.strictEqual(visuals.figureSlot(chapters.integers, 'example'), 'teach');
assert.strictEqual(visuals.figureSlot(chapters.integers, 'intermediate'), 'plain');
assert.strictEqual(visuals.figureSlot(chapters.integers, 'advanced'), 'plain');
assert.strictEqual(visuals.figureSlot(chapters.integers, 'word'), 'plain');
assert.strictEqual(visuals.figureSlot(chapters.integers, 'mastery'), 'plain');
assert.strictEqual(visuals.figureSlot(chapters.review, 'guided'), 'off');
assert.strictEqual(visuals.normalize({ kind: 'change', whole: 80, percent: 25, direction: 'up', ask: 'result' }, chapters.percent, 'question'), null);
assert.strictEqual(visuals.normalize({ kind: 'line', m: 2, b: -1, x: 3, ask: 'value' }, chapters.line, 'question'), null);
assert.match(visuals.guide(chapters.integers), /multiplication/i);
assert.ok(visuals.requirement(chapters.percent, 'guided').indexOf('proportion') >= 0);
assert.ok(visuals.requirement(chapters.integers, 'advanced').indexOf('no figures') >= 0);
assert.strictEqual(visuals.normalize({ kind: 'plane', x: 1, y: 2, x2: 4, y2: 5, ask: 'distance' }, chapters.plane, 'question'), null);
assert.ok(normalizeFigure({ kind: 'point', name: 'A', x: 2, y: -3 }, chapters.geometry));

Object.keys(chapters).forEach(function (name) {
  const chapter = chapters[name];
  const mode = visuals.need(chapter);
  const lessons = visuals.lessonFigures(chapter, 'en');
  const lessonsKo = visuals.lessonFigures(chapter, 'ko');
  if (mode === 'none') {
    assert.strictEqual(lessons.length, 0, name);
    assert.strictEqual(visuals.guide(chapter), '');
    return;
  }
  assert.ok(lessons.length >= 1, name + ' lesson');
  assert.strictEqual(lessonsKo.length, lessons.length);
  lessons.forEach(function (figure) {
    const svg = visuals.renderVisualSvg(figure);
    assert.ok(svg.includes('<svg'), name);
    assert.ok(figure.caption && figure.caption.length >= 8);
  });
  assert.ok(visuals.guide(chapter).includes('ask'));
  assert.ok(visuals.requirement(chapter));
});

const gallery = {
  title: 'Figure preview',
  language: 'en',
  theme: 'classic',
  chapter: chapters.integers,
  parts: ['integers', 'percent', 'plane', 'fractions', 'slope', 'line'].map(function (name) {
    const chapter = chapters[name];
    return {
      chapter: chapter,
      introduction: 'A picture shows the idea before the calculation.',
      lessonFigures: visuals.lessonFigures(chapter, 'en'),
      concepts: [{
        title: 'Look at the model',
        body: 'Use the figure to see the relationship, then compute.',
        figure: visuals.lessonFigures(chapter, 'en')[0]
      }],
      examples: [],
      questions: []
    };
  })
};
const html = renderWorkbookHtml(gallery);
assert.ok(html.includes('See it'));
assert.ok(html.includes('그림으로 보기') === false);
assert.ok((html.match(/<svg/g) || []).length >= 8);
assert.ok(html.includes('Absolute value is the distance from 0') || html.includes('distance from 0'));

function canned(chapterId) {
  const bank = {
    'pa-c06': {
      objectiveId: 'pa-c06-o1',
      example: {
        prompt: 'The marked point is four units from zero. What is its absolute value?',
        steps: ['Count the units from the point to 0.'],
        answer: '4',
        expression: '4',
        figure: { kind: 'numberline', min: -6, max: 6, points: [-4], ask: 'absolute' }
      },
      questions: [
        {
          prompt: 'What is the absolute value of the marked point?',
          answer: '4',
          expression: '4',
          figure: { kind: 'numberline', min: -6, max: 6, points: [-4], ask: 'absolute' }
        },
        {
          prompt: 'Start at -2 and jump +5. Where do you land?',
          answer: '3',
          expression: '-2+5',
          figure: { kind: 'numberline', min: -8, max: 8, jump: { from: -2, by: 5, times: 1 }, ask: 'land' }
        }
      ]
    },
    'pa-c05': {
      objectiveId: 'pa-c05-o2',
      example: {
        prompt: 'The circle shows 25% of 80. How many is the shaded part?',
        steps: ['Find one quarter of 80.'],
        answer: '20',
        expression: '80*25/100',
        figure: { kind: 'pie', percent: 25, whole: 80, ask: 'part' }
      },
      questions: [
        {
          prompt: 'How many is 25% of 80?',
          answer: '20',
          expression: '80*25/100',
          figure: { kind: 'pie', percent: 25, whole: 80, ask: 'part' }
        },
        {
          prompt: 'The bars show an increase of 25%. What is the new amount?',
          answer: '100',
          expression: '80*125/100',
          figure: { kind: 'change', whole: 80, percent: 25, direction: 'up', ask: 'result' }
        }
      ]
    },
    'pa-c13': {
      objectiveId: 'pa-c13-o1',
      example: {
        prompt: 'Compute $2+2$.',
        steps: ['Add the ones.'],
        answer: '4',
        expression: '2+2',
        figure: { kind: 'pie', percent: 25, whole: 80, ask: 'part' }
      },
      questions: [
        {
          prompt: 'Compute $3+4$.',
          answer: '7',
          expression: '3+4',
          figure: { kind: 'numberline', min: -5, max: 5, points: [-4], ask: 'absolute' }
        },
        {
          prompt: 'Compute $5+1$.',
          answer: '6',
          expression: '5+1'
        }
      ]
    },
    'gm-c01': {
      objectiveId: 'gm-c01-o1',
      example: {
        prompt: 'Read the coordinates of A.',
        steps: ['Read across, then up or down.'],
        answer: '2, -3',
        expression: '2, -3',
        figure: { kind: 'point', name: 'A', x: 2, y: -3 }
      },
      questions: [
        {
          prompt: 'What are the coordinates of A?',
          answer: '2, -3',
          expression: '2, -3',
          figure: { kind: 'point', name: 'A', x: 2, y: -3 }
        },
        {
          prompt: 'What are the coordinates of B?',
          answer: '1, 4',
          expression: '1, 4',
          figure: { kind: 'point', name: 'B', x: 1, y: 4 }
        }
      ]
    }
  };
  return bank[chapterId];
}

function teachPack(item) {
  return {
    introduction: 'This chapter uses a picture so the relationship is visible before the arithmetic.',
    concepts: [
      { title: 'See the relationship', body: 'The figure shows the givens. The unknown is marked.', figure: Object.assign({}, item.example.figure, { ask: 'show', caption: 'The picture shows the givens for this idea.' }) }
    ],
    definitions: [{ term: 'Model', meaning: 'A figure that shows the givens.' }],
    rules: [{ name: 'Use the figure', formula: 'Read the givens, then compute the unknown.', note: 'The answer is not printed on the figure.' }],
    examples: [item.example, item.example]
  };
}

svc.setAskForTests(async function (prompt) {
  if (prompt.indexOf('You are the figure editor') === 0) return { items: [] };
  const id = (prompt.match(/"id":"([^"]+)"/) || [])[1];
  const item = canned(id);
  if (!item) throw new Error('unexpected chapter ' + id);
  if (prompt.indexOf('Design the teaching sequence') === 0) {
    return { introduction: 'Pictures first, then practice.', lessons: [{ title: 'Model', objectiveIds: [item.objectiveId], beats: ['Look', 'Compute'] }] };
  }
  if (prompt.indexOf('Write the instructional pages') === 0) return teachPack(item);
  if (prompt.startsWith('Choose ')) {
    const figures = item.questions.map((q) => q.figure);
    if (id === 'pa-c05') figures.push({ kind: 'pie', percent: 50, part: 30, whole: 60, ask: 'percent' });
    return { figures };
  }
  if (prompt.indexOf('Write ') === 0) {
    return {
      questions: item.questions.map(function (q) {
        return Object.assign({ objectiveId: item.objectiveId, type: 'computation', steps: ['Use the figure.', 'Compute.'], mistakes: ['Reading the given as the answer.'] }, q);
      })
    };
  }
  throw new Error('unexpected prompt ' + prompt.slice(0, 80));
});

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

async function runJob(chapterId) {
  const started = svc.startGenerateJob({
    chapterId: chapterId,
    title: chapterId + ' figures',
    counts: { guided: 2, basic: 0, intermediate: 0, advanced: 0, word: 0, mastery: 0 },
    include: { guided: true, basic: false, intermediate: false, advanced: false, word: false, mastery: false }
  }, 'figure-check');
  for (let i = 0; i < 40; i++) {
    const job = await svc.getJob(started.jobId, 'figure-check');
    if (job && job.status !== 'running') return job;
    await sleep(30);
  }
  throw new Error('job timed out ' + chapterId);
}

function questionsOf(job) {
  const part = job.document.parts[0];
  return (part.questions || []).filter(function (q) { return q.verification && q.verification.status !== 'failed'; });
}

async function main() {
  const ratioChapter = chapters.ratios;
  const ratioPrompt = figureReview.editorPrompt(ratioChapter, [{
    id: 'concept-0', place: 'concept', text: 'A proportion keeps the same ratio.',
    figure: { kind: 'proportion', ask: 'show', a: 2, b: 3, c: 4, d: 6, caption: '2/3 = 4/6' }
  }], 'en');
  assert.ok(ratioPrompt.indexOf('Necessary:') >= 0);
  assert.ok(ratioPrompt.indexOf('double number line') >= 0);
  assert.ok(ratioPrompt.indexOf('replace') >= 0);
  assert.ok(ratioPrompt.indexOf('Times-boxes') >= 0);

  const part = {
    lessonFigures: visuals.lessonFigures(chapters.percent, 'en'),
    concepts: [
      { title: 'Percent of a number', body: 'Find 25% of 80.', figure: visuals.lessonFigures(chapters.percent, 'en')[0] },
      { title: 'Equivalent ratios', body: '2/3 equals 4/6.', figure: null }
    ],
    examples: [
      { prompt: 'What is 25% of 80?', answer: '20', expression: '80*25/100', figure: { kind: 'pie', percent: 25, whole: 80, ask: 'part' } }
    ],
    questions: [
      { prompt: 'Compute 8 + 5.', answer: '13', expression: '8+5', figure: { kind: 'pie', percent: 50, ask: 'part' }, section: 'basic' },
      { prompt: 'What percent of the circle is shaded?', answer: '25', expression: '25', figure: { kind: 'pie', percent: 25, part: 20, whole: 80, ask: 'percent' }, section: 'guided' }
    ]
  };
  const dropped = figureReview.applyDecisions(part, chapters.percent, 'en', figureReview.collect(part, chapters.percent), {
    'concept-0': { action: 'drop', kind: '', reason: 'The pie restates 25%.' },
    'concept-1': { action: 'replace', kind: 'proportion', reason: 'Use a double number line.' },
    'example-0': { action: 'drop', kind: '', reason: 'The sum does not need a pie.' },
    'question-0': { action: 'drop', kind: '', reason: 'The words already ask for the sum.' },
    'question-1': { action: 'drop', kind: '', reason: 'Attempt to drop a locked guided figure.' }
  });
  assert.strictEqual(part.concepts[0].figure, null);
  assert.strictEqual(part.concepts[1].figure.kind, 'proportion');
  assert.strictEqual(part.examples[0].figure, null);
  assert.strictEqual(part.questions.length, 2);
  assert.strictEqual(part.questions[0].figure, null);
  assert.ok(part.questions[1].figure);
  assert.ok(dropped.some(function (warning) { return warning.indexOf('바꿨습니다') >= 0; }));

  const pictureOnly = {
    questions: [{ prompt: 'What is the shaded part?', answer: '20', expression: '20', figure: { kind: 'pie', percent: 25 } }]
  };
  figureReview.applyDecisions(pictureOnly, chapters.percent, 'en', [
    { id: 'question-0', place: 'question', index: 0, figure: pictureOnly.questions[0].figure }
  ], { 'question-0': { action: 'drop', kind: '', reason: 'Decoration.' } });
  assert.strictEqual(pictureOnly.questions.length, 0);

  const kept = { concepts: [{ title: 'Quiet', body: 'Leave it.', figure: { kind: 'pie' } }] };
  const silent = figureReview.applyDecisions(kept, chapters.percent, 'en', [
    { id: 'concept-0', place: 'concept', index: 0, figure: kept.concepts[0].figure }
  ], {});
  assert.strictEqual(silent.length, 0);
  assert.ok(kept.concepts[0].figure);

  const plainPart = { concepts: [{ title: 'Add', body: '2+2', figure: null }], questions: [] };
  let asked = false;
  const plainNotes = await figureReview.reviewPart(plainPart, chapters.review, 'en', async function () {
    asked = true;
    return { items: [] };
  });
  assert.strictEqual(asked, false);
  assert.strictEqual(plainNotes.length, 0);

  const failed = {
    concepts: [{ title: 'Ratio', body: '2 for every 3.', figure: { kind: 'ratio', left: 2, right: 3 } }]
  };
  const failedNotes = await figureReview.reviewPart(failed, chapters.ratios, 'en', async function () {
    throw new Error('broken');
  });
  assert.ok(failed.concepts[0].figure);
  assert.ok(failedNotes[0].indexOf('산술 검산만') >= 0);

  const spokenCases = [
    { chapter: chapters.integers, figure: { kind: 'numberline', min: -6, max: 6, points: [-5], ask: 'absolute' }, answer: '5' },
    { chapter: chapters.integers, figure: { kind: 'numberline', min: -8, max: 8, points: [-2, -6], ask: 'distance' }, answer: '4' },
    { chapter: chapters.integers, figure: { kind: 'numberline', min: -8, max: 8, jump: { from: -2, by: 3, times: 2 }, ask: 'land' }, answer: '4' },
    { chapter: chapters.integers, figure: { kind: 'numberline', min: -8, max: 8, jump: { from: 0, to: -6, times: 3 }, ask: 'step' }, answer: '-2' },
    { chapter: chapters.percent, figure: { kind: 'pie', percent: 25, whole: 80, ask: 'part' }, answer: '20' },
    { chapter: chapters.slope, figure: { kind: 'slope', x1: 1, y1: 1, x2: 4, y2: 3, ask: 'slope' }, answer: '2/3' },
    { chapter: chapters.line, figure: { kind: 'line', m: 2, b: -1, ask: 'intercept' }, answer: '-1' }
  ];
  function viewWidth(svg) {
    return Number((/viewBox="0 0 ([0-9.]+)/.exec(svg) || [])[1]);
  }
  const shortLine = visuals.renderVisualSvg(visuals.normalize(
    { kind: 'numberline', min: -6, max: -2, points: [-4], ask: 'show', caption: 'Four units left of zero.' },
    chapters.integers,
    'concept'
  ));
  const longLine = visuals.renderVisualSvg(visuals.normalize(
    { kind: 'numberline', min: -4, max: 4, points: [-4, 4], ask: 'show', caption: 'Both are four units from zero.' },
    chapters.integers,
    'concept'
  ));
  assert.ok(shortLine.includes('width="136"'), shortLine.slice(0, 120));
  assert.strictEqual(viewWidth(longLine) - viewWidth(shortLine), 88);
  const wideAbs = visuals.normalize({ kind: 'numberline', min: -9, max: 9, points: [-7], ask: 'absolute' }, chapters.integers, 'question');
  assert.ok(wideAbs, 'wide absolute window');
  assert.strictEqual(visuals.check({ answer: '7', figure: wideAbs }).ok, true);
  assert.strictEqual(visuals.audit({
    prompt: 'What is the absolute value of the marked point $-7$?',
    answer: '7',
    expression: '7',
    figure: wideAbs
  }).ok, true);
  assert.strictEqual(visuals.audit({
    prompt: 'Find $|-7| + 100 - 12$.',
    answer: '7',
    expression: '7',
    figure: wideAbs
  }).ok, false);
  const wideDistance = visuals.normalize({ kind: 'numberline', min: -10, max: 10, points: [-5, 8], ask: 'distance' }, chapters.integers, 'question');
  assert.ok(wideDistance, 'wide distance window');
  assert.strictEqual(visuals.check({ answer: '13', figure: wideDistance }).ok, true);
  assert.strictEqual(visuals.normalize({ kind: 'numberline', min: -30, max: 10, jump: { from: -8, by: -6, times: 3 }, ask: 'land' }, chapters.integers, 'question'), null);
  spokenCases.forEach(function (row) {
    const figure = visuals.normalize(row.figure, row.chapter, 'question');
    const spoken = visuals.questionFromFigure(figure, 'en');
    assert.strictEqual(spoken.answer, row.answer, row.figure.ask);
    const checked = visuals.check({ answer: spoken.answer, figure: figure });
    assert.strictEqual(checked.ok, true, row.figure.ask);
    const audited = visuals.audit(Object.assign({ figure: figure }, spoken));
    if (figure.kind === 'pie' && visuals.pieRestates(figure, spoken.prompt)) {
      assert.strictEqual(audited.ok, false, row.figure.ask);
      assert.strictEqual(audited.reason, 'figure_restates');
    } else {
      assert.strictEqual(audited.ok, true, row.figure.ask + ' ' + (audited.reason || ''));
    }
    const verified = svc.verifyQuestion({ expression: spoken.expression, answer: spoken.answer });
    assert.strictEqual(verified.status, 'verified', row.figure.ask + ' ' + spoken.expression + ' ' + verified.status);
  });

  const integers = await runJob('pa-c06');
  assert.strictEqual(integers.status, 'done', integers.error);
  const integerPart = integers.document.parts[0];
  assert.ok(integerPart.lessonFigures.length >= 2);
  assert.ok(integerPart.examples.every(function (ex) { return ex.figure && ex.figure.kind === 'numberline'; }));
  const integerQuestions = questionsOf(integers);
  assert.strictEqual(integerQuestions.length, 2);
  assert.ok(integerQuestions.every(function (q) { return q.figure && q.figure.kind === 'numberline'; }));
  const integerHtml = renderWorkbookHtml(integers.document);
  assert.ok(integerHtml.includes('class="fig numberline"'));
  assert.ok(integerHtml.includes('.fig svg { display: block; width: auto;'));
  assert.ok(integerHtml.includes('See it'));
  assert.ok(integerHtml.includes('<svg'));
  assert.ok(integerHtml.includes('distance from 0'));
  const landing = integerQuestions.find(function (q) { return q.figure.ask === 'land'; });
  hides(visuals.renderVisualSvg(landing.figure), '3');

  const percent = await runJob('pa-c05');
  assert.strictEqual(percent.status, 'done', percent.error);
  const percentQuestions = questionsOf(percent);
  assert.ok(percentQuestions.some(function (q) { return q.figure && q.figure.kind === 'pie' && q.figure.ask === 'percent'; }));
  assert.ok(percentQuestions.some(function (q) { return !q.figure && q.prompt.indexOf('%') >= 0; }));
  const pie = percentQuestions.find(function (q) { return q.figure && q.figure.kind === 'pie'; });
  hides(visuals.renderVisualSvg(pie.figure), pie.answer);
  const restated = visuals.normalize({ kind: 'pie', percent: 75, whole: 120, ask: 'part' }, chapters.percent, 'question');
  assert.strictEqual(visuals.audit({
    prompt: 'What is $75\\%$ of $120$?',
    answer: '90',
    expression: '120*75/100',
    figure: restated
  }).reason, 'figure_restates');
  const shaded = visuals.normalize({ kind: 'pie', percent: 25, part: 20, whole: 80, ask: 'percent' }, chapters.percent, 'question');
  assert.strictEqual(visuals.audit({
    prompt: 'What percent of the circle is shaded?',
    answer: '25',
    expression: '25',
    figure: shaded
  }).ok, true);
  const quarter = visuals.questionFromFigure(shaded, 'en');
  const three = visuals.questionFromFigure(visuals.normalize({ kind: 'pie', percent: 75, part: 75, whole: 100, ask: 'percent' }, chapters.percent, 'question'), 'en');
  assert.notStrictEqual(quarter.prompt, three.prompt);
  assert.ok(quarter.prompt.indexOf('$4$') >= 0 && quarter.prompt.indexOf('$1$') >= 0);
  assert.strictEqual(visuals.audit(Object.assign({ figure: shaded }, quarter)).ok, true);
  const pieSvg = visuals.renderVisualSvg(shaded);
  assert.ok((pieSvg.match(/<line /g) || []).length >= 4, pieSvg);
  hides(pieSvg, '25');
  assert.strictEqual(visuals.audit({
    prompt: 'What percent of the circle is shaded?',
    answer: '30',
    expression: '30',
    figure: { kind: 'pie', percent: 30, ask: 'percent', part: 30, whole: 100 }
  }).reason, 'pie_inexact');
  const notebook = 'Notebooks are sold in two packs. A pack of 8 costs $12.00. A pack of $20$ costs $26.00. How many cents less per notebook does the pack of $20$ cost?';
  assert.strictEqual(svc.verifyQuestion({ prompt: notebook, expression: '140', answer: '140' }).reason, 'broken_math');
  assert.strictEqual(svc.verifyQuestion({ prompt: 'Howmanycentslesspernotebook is the difference?', expression: '140', answer: '140' }).reason, 'run_together');
  assert.strictEqual(svc.verifyQuestion({ prompt: 'What is $75\\%$ of $120$?', expression: '120*75/100', answer: '90' }).status, 'verified');
  const formula = 'Simplify $a:b=(a\\div g):(b\\div g)$, where $g$ is a common factor. The scale is $k=\\dfrac{\\text{new first part}}{\\text{old first part}}$. A unit rate is $\\text{unit rate}=\\dfrac{\\text{first quantity}}{\\text{second quantity}}$.';
  assert.strictEqual(svc.verifyQuestion({ prompt: formula, expression: '2', answer: '2' }).status, 'verified');
  const formulaHtml = renderWorkbookHtml({
    title: 'Formulas', language: 'en', theme: 'salt',
    parts: [{
      chapter: chapters.percent,
      introduction: 'Recipes, sale prices, tips, and tax all rely on the same idea.',
      rules: [
        { name: 'Simplifying a ratio', formula: '$a:b=(a\\div g):(b\\div g), whereg$', note: 'Divide both parts by the same number.' },
        { name: 'Equivalent ratios', formula: '$a:b=(a\\times k):(b\\times k)$', note: 'Multiply both parts by the same number.' },
        { name: 'Missing value', formula: '$k=\\dfrac{\\text{new first part}}{\\text{old first part}}$, then multiply the other part by $k$', note: 'Use the pair you are given.' },
        { name: 'Unit rate', formula: '$\\text{unit rate}=\\dfrac{\\text{first quantity}}{\\text{second quantity}}$', note: 'The quantity after per goes on the bottom.' }
      ]
    }]
  });
  const visible = formulaHtml.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<annotation[\s\S]*?<\/annotation>/g, '').replace(/<[^>]+>/g, ' ').replace(/\u00a0/g, ' ');
  assert.ok(!/\\(div|times|dfrac|text)\b/.test(visible), visible.slice(visible.indexOf('Simplifying'), visible.indexOf('Simplifying') + 500));
  assert.ok(/where\s+g/.test(visible), visible.slice(visible.indexOf('Simplifying'), visible.indexOf('Simplifying') + 400));
  assert.ok(visible.includes('first quantity'));
  assert.ok(formulaHtml.includes('katex'));
  const printed = renderWorkbookHtml({
    title: 'Check',
    language: 'en',
    theme: 'classic',
    layout: { flow: ['word', 'advanced'] },
    parts: [{
      chapter: chapters.percent,
      questions: [
        { prompt: notebook, answer: '140', section: 'advanced', verification: { status: 'verified' }, figure: restated },
        { prompt: 'A second pack costs $4$ dollars more.', answer: '4', section: 'advanced', verification: { status: 'verified' } },
        { prompt: 'A cyclist rides 84 miles in 6 hours.', answer: '14', section: 'word', verification: { status: 'verified' } }
      ]
    }]
  });
  assert.ok(printed.includes('How many cents less per notebook'));
  assert.ok(!printed.includes('Howmany'));
  assert.ok(printed.includes('$12.00'));
  const sheets = printed.split('<section class="sheet">').slice(1);
  const advancedSheet = sheets.find(function (sheet) { return sheet.includes('<h2 class="band">Advanced Practice</h2>'); });
  const wordSheet = sheets.find(function (sheet) { return sheet.includes('<h2 class="band">Real-World Problems</h2>'); });
  assert.ok(advancedSheet && wordSheet);
  assert.ok(!advancedSheet.includes('Real-World Problems'));
  assert.ok(!wordSheet.includes('Advanced Practice'));
  assert.ok(!advancedSheet.includes('<svg'));
  const percentHtml = renderWorkbookHtml(percent.document);
  assert.ok(percentHtml.includes('one quarter of the circle') || percentHtml.includes('25'));

  const plain = await runJob('pa-c13');
  assert.strictEqual(plain.status, 'done', plain.error);
  const plainQuestions = questionsOf(plain);
  assert.ok(plainQuestions.length >= 1);
  assert.ok(plainQuestions.every(function (q) { return !q.figure; }));
  assert.strictEqual((plain.document.parts[0].lessonFigures || []).length, 0);
  assert.ok(!renderWorkbookHtml(plain.document).includes('See it'));

  const geometry = await runJob('gm-c01');
  assert.strictEqual(geometry.status, 'done', geometry.error);
  const geometryQuestions = questionsOf(geometry);
  assert.strictEqual(geometryQuestions.length, 2);
  assert.ok(geometryQuestions.every(function (q) { return q.figure && q.figure.kind === 'point'; }));
  assert.ok(renderWorkbookHtml(geometry.document).includes('<svg'));

  const prompts = [];
  let exampleCalls = 0;
  svc.setAskForTests(async function (prompt) {
    prompts.push(prompt);
    if (prompt.indexOf('You are the figure editor') === 0) {
      return { items: [{ id: 'concept-0', action: 'drop', reason: 'The line is not the comparison in the paragraph.' }] };
    }
    if (prompt.indexOf('Design the teaching sequence') === 0) {
      return { introduction: 'Signed numbers.', lessons: [{ title: 'Model', objectiveIds: ['pa-c06-o1'], beats: ['Look'] }] };
    }
    if (prompt.startsWith('Choose ')) {
      const abs = (n) => ({ kind: 'numberline', points: [n], ask: 'absolute' });
      if (prompt.includes('for example items')) {
        exampleCalls++;
        if (exampleCalls % 2 === 1) return { figures: [abs(-4), abs(-4), abs(-56)] };
        assert.ok(prompt.includes('Do not repeat these figures:'));
        return { figures: [abs(-2), abs(-3), abs(-5)] };
      }
      assert.match(prompt, /for guided items/);
      return { figures: [{ kind: 'numberline', jump: { from: -2, by: 3, times: 2 }, ask: 'land' }] };
    }
    if (prompt.indexOf('Write the instructional pages') === 0) {
      return {
        introduction: 'Integers.',
        concepts: [{ title: 'Absolute value', body: 'Distance from zero.', figure: { kind: 'numberline', min: -6, max: 6, points: [-4], ask: 'show', caption: 'The point is four units from zero.' } }],
        definitions: [{ term: 'Absolute value', meaning: 'Distance from zero.' }],
        rules: [{ name: 'Distance', formula: '|-4| = 4', note: 'Count to zero.' }],
        examples: [
          {
            prompt: 'Find $|-5| + 100 - 12$.',
            steps: ['The absolute value is 5.', 'Then add 100 and subtract 12.'],
            answer: '93',
            expression: '5+100-12',
            figure: { kind: 'numberline', min: -6, max: 6, points: [-5], ask: 'absolute' }
          },
          {
            prompt: 'What is the absolute value of the marked point?',
            steps: ['Count the units to zero.'],
            answer: '4',
            expression: '4',
            figure: { kind: 'numberline', min: -6, max: 6, points: [-4], ask: 'absolute' }
          }
        ]
      };
    }
    return {
      questions: [
        {
          objectiveId: 'pa-c06-o1', type: 'computation',
          prompt: 'Compute $500 - 150$.',
          answer: '350', expression: '500-150',
          steps: ['Subtract.'], mistakes: ['Adding instead of subtracting.'],
          figure: { kind: 'numberline', min: -8, max: 8, points: [-2, -6], ask: 'distance' }
        },
        {
          objectiveId: 'pa-c06-o1', type: 'computation',
          prompt: 'What is the absolute value of the marked point?',
          answer: '4', expression: '4',
          steps: ['Count.'], mistakes: ['Keeping the negative sign.'],
          figure: { kind: 'numberline', min: -6, max: 6, points: [-4], ask: 'absolute' }
        },
        {
          objectiveId: 'pa-c06-o2', type: 'computation',
          prompt: 'Compute $-8 \\times 7$.',
          answer: '-56', expression: '-8*7',
          steps: ['Multiply.', 'The product is negative.'], mistakes: ['Dropping the sign.'],
          figure: { kind: 'numberline', min: -80, max: 10, points: [-56], ask: 'read' }
        }
      ]
    };
  });
  const started = svc.startGenerateJob({
    chapterId: 'pa-c06',
    title: 'keep arithmetic',
    counts: { guided: 1, basic: 3, intermediate: 0, advanced: 0, word: 0, mastery: 0 },
    include: { guided: true, basic: true, intermediate: false, advanced: false, word: false, mastery: false }
  }, 'figure-check');
  let mixed = null;
  for (let i = 0; i < 40; i++) {
    mixed = await svc.getJob(started.jobId, 'figure-check');
    if (mixed && mixed.status !== 'running') break;
    await sleep(30);
  }
  assert.strictEqual(mixed.status, 'done', mixed.error);
  const mixedPart = mixed.document.parts[0];
  assert.strictEqual(mixedPart.concepts[0].figure, null);
  assert.ok((mixedPart.warnings || []).some(function (warning) { return warning.indexOf('그림 검수') === 0; }));
  assert.ok(prompts.some(function (prompt) {
    return prompt.indexOf('You are the figure editor') === 0 &&
      prompt.indexOf('Necessary:') >= 0 &&
      prompt.indexOf('Textbook method:') >= 0 &&
      prompt.indexOf('Placement:') >= 0;
  }));
  assert.strictEqual(exampleCalls, 2); // First batch yielded only one valid, distinct figure.
  assert.deepStrictEqual(mixedPart.examples.map((e) => e.answer), ['4', '2', '3', '5']);
  assert.ok(mixedPart.examples.every((e) => e.figure && e.prompt === visuals.questionFromFigure(e.figure, 'en').prompt));
  const guided = questionsOf(mixed).filter((q) => q.section === 'guided');
  assert.strictEqual(guided.length, 1);
  assert.strictEqual(guided[0].figure.ask, 'land');
  assert.strictEqual(guided[0].answer, '4');
  const mixedQuestions = questionsOf(mixed).filter((q) => q.section === 'basic');
  assert.strictEqual(mixedQuestions.length, 3);
  assert.strictEqual(mixedQuestions[0].figure, null);
  assert.strictEqual(mixedQuestions[0].answer, '350');
  assert.ok(mixedQuestions[1].figure && mixedQuestions[1].figure.ask === 'absolute');
  assert.strictEqual(mixedQuestions[2].figure, null);
  assert.strictEqual(mixedQuestions[2].answer, '-56');

  const later = svc.startGenerateJob({
    chapterId: 'pa-c06',
    title: 'later practice',
    counts: { guided: 0, basic: 0, intermediate: 0, advanced: 3, word: 0, mastery: 0 },
    include: { guided: false, basic: false, intermediate: false, advanced: true, word: false, mastery: false }
  }, 'figure-check');
  let advanced = null;
  for (let j = 0; j < 40; j++) {
    advanced = await svc.getJob(later.jobId, 'figure-check');
    if (advanced && advanced.status !== 'running') break;
    await sleep(30);
  }
  assert.strictEqual(advanced.status, 'done', advanced.error);
  const advancedQuestions = questionsOf(advanced);
  assert.strictEqual(advancedQuestions.length, 2);
  assert.ok(advancedQuestions.every(function (q) { return q.figure == null; }));
  assert.strictEqual(advancedQuestions[0].answer, '350');
  assert.strictEqual(advancedQuestions[1].answer, '-56');
  const advancedPrompt = prompts.find(function (p) { return p.indexOf('Write ') === 0 && p.indexOf('advanced practice') >= 0; });
  assert.ok(advancedPrompt && advancedPrompt.indexOf('no figures') >= 0);
  assert.ok(advancedPrompt.indexOf('numberline') < 0);
  const guidedPrompt = prompts.find(function (p) { return p.startsWith('Choose ') && p.includes('for guided items'); });
  assert.ok(guidedPrompt && guidedPrompt.includes('Return figure specs only'));
  assert.ok(guidedPrompt.indexOf('no figures') < 0);

  svc.setAskForTests(async function (prompt) {
    if (prompt.indexOf('You are the figure editor') === 0) return { items: [] };
    if (prompt.indexOf('Design the teaching sequence') === 0) {
      return { introduction: 'Tenths.', lessons: [{ title: 'Order', objectiveIds: ['pa-c03-o1'], beats: ['Look'] }] };
    }
    if (prompt.indexOf('Write the instructional pages') === 0) {
      return {
        introduction: 'Tenths live between whole numbers.',
        concepts: [{ title: 'Tenths', body: 'Each mark is one tenth.', figure: { kind: 'numberline', min: 0, max: 1, step: 0.1, points: [0.4, 0.7], ask: 'show', caption: '0.4 is to the left of 0.7.' } }],
        definitions: [{ term: 'Tenth', meaning: 'One part out of ten.' }],
        rules: [{ name: 'Place', formula: '0.4', note: 'The first decimal place is tenths.' }]
      };
    }
    if (prompt.startsWith('Choose ')) {
      return { figures: [
        { kind: 'numberline', min: 0, max: 1, points: [0.25], ask: 'read' },
        { kind: 'numberline', min: 0, max: 10, jump: { from: 2, by: 3, times: 2 }, ask: 'land' },
        { kind: 'numberline', min: 0, max: 1, step: '0.10', points: [4, 7], ask: 'greater' }
      ] };
    }
    return { questions: [] };
  });
  const decimalJob = svc.startGenerateJob({
    chapterId: 'pa-c03',
    title: 'decimal examples',
    counts: { guided: 2, basic: 0, intermediate: 0, advanced: 0, word: 0, mastery: 0 },
    include: { guided: true, basic: false, intermediate: false, advanced: false, word: false, mastery: false }
  }, 'decimal-check');
  let decimals = null;
  for (let k = 0; k < 40; k++) {
    decimals = await svc.getJob(decimalJob.jobId, 'decimal-check');
    if (decimals && decimals.status !== 'running') break;
    await sleep(30);
  }
  assert.strictEqual(decimals.status, 'done', decimals.error);
  const decimalExamples = decimals.document.parts[0].examples;
  assert.strictEqual(decimalExamples.length, 4);
  assert.ok(decimalExamples.every(function (ex) {
    return ex.figure && ex.figure.kind === 'numberline' && ex.figure.scale === 10 && ex.verification.status === 'verified';
  }));
  const decimalGuided = questionsOf(decimals).filter(function (q) { return q.section === 'guided'; });
  assert.strictEqual(decimalGuided.length, 2);
  assert.ok(decimalGuided.every(function (q) { return q.figure && q.figure.scale === 10; }));
  assert.ok(decimalExamples.every(function (ex) { return !decimalGuided.some(function (q) { return q.prompt === ex.prompt; }); }));

  const fs = require('fs');
  fs.writeFileSync('/tmp/math-figures-preview.html', html);
  console.log('math figures ok');
}

main().catch(function (err) {
  console.error(err);
  process.exit(1);
});
