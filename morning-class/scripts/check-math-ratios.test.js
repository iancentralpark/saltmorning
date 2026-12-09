'use strict';

// node --test scripts/check-math-ratios.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const visuals = require('../src/services/mathVisuals');
const ratio = require('../src/services/mathRatio');
const { verifyQuestion } = require('../src/services/mathVerify');
const { getChapter } = require('../src/services/mathCurriculum');
require('../src/db/pool').isOpsDbEnabled = () => false;
const svc = require('../src/services/mathWorkbookService');
const chapter = getChapter('pa-c04');
const legacy = Object.freeze({ kind: 'ratio', left: 2, right: 3, copies: 4, ask: 'left' });
const symbols = { circle: '<circle', square: '<rect', star: '<path d="m0 -9', moon: '<path d="M4.6', tally: '<path d="M0-7V7"' };

function assertGroup(svg, side, expectedShape, expectedCount) {
  const start = svg.indexOf('data-ratio-side="' + side + '"');
  assert.notEqual(start, -1, side);
  const group = svg.slice(start).split(/<g data-ratio-side|<text/)[0];
  assert.ok(group.startsWith(`data-ratio-side="${side}" data-shape="${expectedShape}"`));
  assert.equal((group.match(/<g transform=/g) || []).length, expectedCount);
  if (symbols[expectedShape]) assert.equal(group.split(symbols[expectedShape]).length - 1, expectedCount);
}

test('ordered shape metadata drives EN/KO prompts, actual silhouettes, verified arithmetic and the missing term', () => {
  for (const [left, right] of [[1, 3], [2, 1], [9, 12], [12, 12]]) {
    for (const [leftShape, rightShape] of [['square', 'circle'], ['star', 'moon'], ['moon', 'star']]) {
      for (const ask of ['left', 'right']) for (const lang of ['en', 'ko']) {
        const figure = visuals.normalize({ ...legacy, left, right, copies: 6, leftShape, rightShape, ask }, chapter, 'guided');
        const q = visuals.questionFromFigure(figure, lang);
        assert.ok(visuals.audit({ ...q, figure }).ok);
        assert.equal(verifyQuestion(q).status, 'verified');
        assert.equal(q.answer, String(6 * (ask === 'left' ? left : right)));
        assert.equal(visuals.audit({ ...q, prompt: q.prompt + ' 301', figure }).ok, false);
        assert.equal(visuals.audit({ ...q, answer: '999', figure }).ok, false);
        for (const given of [left, right, 6, 6 * (ask === 'left' ? right : left)]) assert.ok(q.prompt.includes(`$${given}$`));
        if (lang === 'ko') assert.match(q.prompt, /몇 개인가\?/);
        else assert.match(q.prompt, /How many \w+ are there\?/);
        const svg = visuals.renderVisualSvg(figure);
        assertGroup(svg, 'left', leftShape, left);
        assertGroup(svg, 'right', rightShape, right);
        assert.ok(svg.includes(ask === 'left' ? `→   ? : ${6 * right}` : `→   ${6 * left} : ?`));
      }
    }
  }
  const simple = { ...legacy, left: 1, leftShape: 'star', rightShape: 'moon' };
  assert.match(visuals.questionFromFigure(simple, 'en').prompt, /\$1\$ star and \$3\$ moons.*How many stars/);
  assert.match(visuals.questionFromFigure(simple, 'ko').prompt, /별 \$1\$개와 달 \$3\$개.*별 개수/);
  assert.deepEqual(visuals.normalize(simple, chapter, 'guided'), visuals.normalize(visuals.normalize(simple, chapter, 'guided'), chapter, 'guided'));
  const mismatched = { ...visuals.questionFromFigure(simple, 'en'), figure: simple, prompt: 'A group has 1 square for every 3 circles. How many squares are in 4 groups?' };
  assert.equal(visuals.audit(mismatched).ok, false);
  const lesson = { ...simple, ask: 'show', caption: 'An unrelated caption.' };
  assert.match(visuals.conceptFigure(lesson, chapter, 'One star for every three moons.', 'ko').caption, /별 1개와 달 3개.*4:12/);
  assert.equal(visuals.conceptFigure(lesson, chapter, 'One square for every three circles.', 'en'), null);
  for (const bad of [{ left: true }, { right: '2%' }, { copies: 7 }, { leftShape: 'pie' }, { leftShape: 'star', rightShape: 'star' }]) {
    assert.equal(visuals.normalize({ ...legacy, ...bad }, chapter, 'guided'), null);
  }
});

test('saved nouns bind by count or explicit ratio order; ambiguous text stays neutral without mutating content', () => {
  for (const [prompt, left, right] of [
    ['How many moons are there if the ratio of stars to moons is $2:3$?', 'star', 'moon'],
    ['For every three circles, there are two squares.', 'square', 'circle'],
    ['Moons and stars are in a 3:2 ratio.', 'star', 'moon'],
    ['The ratio of moons to stars is 3:2.', 'star', 'moon'],
    ['The ratio of moons to stars is 6:4.', 'star', 'moon'],
    ['The group has moons and stars. How many stars are there in all the copies?', 'star', 'moon'],
    ['Squares are on the right, and circles are on the left.', 'circle', 'square'],
    ['달은 모두 몇 개입니까? 별과 달의 비율은 $2:3$이다.', 'star', 'moon'],
    ['동그라미 세 개당 정사각형 두 개가 있다.', 'square', 'circle'],
    ['초승달 $3$개에 별 $2$개가 대응한다.', 'star', 'moon'],
    ['달과 별이 3:2의 비로 놓여 있다.', 'star', 'moon'],
    ['왼쪽에는 달, 오른쪽에는 별이 있다.', 'moon', 'star'],
    ['Two stars, three circles and four squares.', 'tally', 'tally'],
    ['Add stars to moons. There are four groups.', 'tally', 'tally'],
    ['Some moons and stars appear here. How many are on the right?', 'tally', 'tally'],
    ['달과 별이 있다. 몇 묶음인가?', 'tally', 'tally'],
    ['2 stars for every 3 moons, or 2 moons for every 3 stars.', 'tally', 'tally']
  ]) {
    const svg = visuals.renderVisualSvg(legacy, prompt);
    assertGroup(svg, 'left', left, 2);
    assertGroup(svg, 'right', right, 3);
    const doc = { examples: [], questions: [{ prompt, figure: legacy, section: 'guided' }] };
    const preview = svc.publicJob({ document: doc }).questions[0];
    assert.equal(preview.figureSvg, svg);
    assert.equal(preview.prompt, prompt);
    assert.deepEqual(Object.keys(legacy), ['kind', 'left', 'right', 'copies', 'ask']);
  }
});

test('compact double number lines align both amounts at every tick, including three-digit labels', () => {
  for (const scale of [2, 3, 4, 5, 6]) {
    const f = visuals.normalize({ kind: 'proportion', ask: 'show', a: 10, b: 30, c: 10 * scale, caption: 'Equivalent ratios on two lines.' }, chapter, 'concept');
    const svg = visuals.renderVisualSvg(f);
    const [w, h] = svg.match(/viewBox="0 0 (\d+) (\d+)"/).slice(1).map(Number);
    assert.ok(w / h > 2.8);
    const texts = Array.from(svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>(\d+)<\/text>/g), (m) => m.slice(1).map(Number));
    assert.equal(texts.length, 2 * (scale + 1));
    for (let i = 0; i <= scale; i++) {
      const [x1, y1, a] = texts[i * 2], [x2, y2, b] = texts[i * 2 + 1];
      assert.equal(x1, x2); assert.equal(a, 10 * i); assert.equal(b, 30 * i);
      assert.ok(y1 >= 8 && y2 <= h - 8 && y1 < y2 && x1 > 0 && x2 < w - 12);
    }
  }
});

test('opening a saved chapter resolves its shapes in the teaching pages, practice and printed solutions', () => {
  const prompt = 'The picture shows 6 groups. Each group has 7 stars and 2 circles. How many stars are there in all?';
  const figure = { kind: 'ratio', left: 7, right: 2, copies: 6, ask: 'left' };
  const q = { section: 'guided', prompt, figure, answer: '42', steps: ['Multiply 7 by 6.'], verification: { status: 'verified' } };
  const part = { chapter, concepts: [{ title: 'One group', body: 'Each group has 7 stars and 2 circles.', figure: { ...figure, ask: 'show' } }], examples: [q], questions: [q] };
  const doc = { title: 'Pre-Algebra', theme: 'salt', language: 'en', parts: [part] };
  for (const [kind, n] of [['student', 3], ['solutions', 1], ['answers', 0]]) {
    const html = svc.renderWorkbookHtml(doc, { part: kind, forPdf: true });
    assert.equal(html.split('data-ratio-side="left" data-shape="star"').length - 1, n);
    assert.equal(html.split('data-ratio-side="right" data-shape="circle"').length - 1, n);
    const cover = html.match(/<section class="cover salt-cover">([\s\S]*?)<\/section>/)[1];
    assert.ok(cover.includes(chapter.title));
    assert.ok(cover.includes({ student: 'Student Workbook', solutions: 'Solution Guide', answers: 'Answer Key' }[kind]));
    assert.doesNotMatch(cover, /<svg|salt-card/);
  }
  assert.equal(figure.leftShape, undefined);
});

test('named tiles render the stated counts, printed color labels and distinct vector patterns in both languages', () => {
  const f = { ...legacy, left: 7 };
  const colors = {
    redtile: ['red', '빨간색', '#f3a5a9', 'M-6 2 2-6M-2 6 6-2'],
    bluetile: ['blue', '파란색', '#9cc9f1', 'M-5-3H5M-5 1H5M-5 5H5'],
    greentile: ['green', '초록색', '#a8d7ac', 'M-4-5V5M0-5V5M4-5V5'],
    yellowtile: ['yellow', '노란색', '#f6df82', 'M-4-4 4 4M4-4-4 4']
  };
  for (const [prompt, left, right, ko] of [
    ['Each group has 7 red tiles and 3 blue tiles. How many red tiles are in 4 groups?', 'redtile', 'bluetile', false],
    ['For every 3 blue tiles, there are seven red tiles.', 'redtile', 'bluetile', false],
    ['The ratio of green to yellow tiles is 7:3.', 'greentile', 'yellowtile', false],
    ['한 묶음에는 빨간 타일 $7$개와 파란색 타일 $3$개가 있다.', 'redtile', 'bluetile', true],
    ['세 개의 녹색 타일마다 일곱 개의 노란 타일이 있다.', 'yellowtile', 'greentile', true],
    ['파랑 타일과 빨강 타일의 비는 3:7이다.', 'redtile', 'bluetile', true]
  ]) {
    const svg = visuals.renderVisualSvg(f, prompt);
    for (const [side, key, n] of [['left', left, 7], ['right', right, 3]]) {
      assertGroup(svg, side, key, n);
      const def = colors[key];
      assert.equal(svg.split(`fill="${def[2]}"`).length - 1, n);
      assert.equal(svg.split(`d="${def[3]}"`).length - 1, n);
      assert.ok(svg.includes(`>${def[ko ? 1 : 0]}</text>`));
    }
    const figure = visuals.normalize({ ...f, leftShape: left, rightShape: right }, chapter, 'guided');
    const q = visuals.questionFromFigure(figure, ko ? 'ko' : 'en');
    assert.ok(visuals.audit({ ...q, figure }).ok && verifyQuestion(q).status === 'verified');
    assert.deepEqual(ratio.inferred(figure, q.prompt), { leftShape: left, rightShape: right });
  }
  for (const text of ['7 red balls and 3 blue balls.', '빨간 공 7개와 파란 공 3개', '7 black tiles and 3 white tiles.', 'Some red and blue tiles are missing.']) {
    assertGroup(visuals.renderVisualSvg(f, text), 'left', 'tally', 7);
    assertGroup(visuals.renderVisualSvg(f, text), 'right', 'tally', 3);
  }
});

test('example, guided and optional basic generation share canonical EN/KO questions through review and serialization', async () => {
  svc.setAskForTests(async (prompt) => {
    if (prompt.startsWith('Design the teaching sequence')) return { lessons: [{ title: 'Ratios' }] };
    if (prompt.startsWith('Write the instructional pages')) return { concepts: [{ title: 'Groups', body: 'Keep the same ratio.' }] };
    if (prompt.startsWith('Choose ')) {
      assert.match(prompt, /leftShape/);
      return { figures: Array.from({ length: 4 }, (_, i) => ({ ...legacy, left: i + 1, leftShape: 'star', rightShape: 'moon' })) };
    }
    if (prompt.startsWith('Write 3 basic')) return { questions: [{
      figure: { ...legacy, ask: 'right', leftShape: 'circle', rightShape: 'square' },
      prompt: 'The model shows $2$ stars and $3$ moons in each of $4$ groups. How many moons?',
      answer: '12', expression: '3*4', steps: ['Count the moons.']
    }, {
      figure: { ...legacy, left: 7, ask: 'right' },
      prompt: 'Each group has 7 red tiles and 3 blue tiles. How many blue tiles are in 4 groups?',
      answer: '12', expression: '3*4'
    }, {
      figure: { ...legacy, ask: 'right' },
      prompt: /in Korean/.test(prompt) ? '한 묶음에 빨간 공 2개와 파란 공 3개가 있다. 4묶음의 파란 공은 몇 개인가?' : 'A group has 2 red balls and 3 blue balls. How many blue balls are in 4 groups?',
      answer: '12', expression: '3*4'
    }] };
    if (prompt.startsWith('You are the figure editor')) return { items: [] };
    throw new Error('unexpected fixture stage: ' + prompt.slice(0, 100));
  });
  try {
    for (const language of ['en', 'ko']) {
      const options = { chapterId: chapter.id, language, counts: { guided: 1, basic: 3, intermediate: 0, advanced: 0, word: 0, mastery: 0 } };
      const { jobId } = svc.startGenerateJob(options, 'ratio-test');
      let job;
      for (let i = 0; i < 80; i++) {
        job = await svc.getJob(jobId, 'ratio-test');
        if (job.status !== 'running') break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(job.status, 'done', job.error);
      const part = job.document.parts[0];
      assert.equal(part.examples.length, 4); assert.equal(part.questions.length, 4);
      const [conflict, tiles, unsupported] = part.questions.filter((q) => q.section === 'basic');
      assert.equal(conflict.figure.leftShape, 'circle'); assert.equal(conflict.figure.rightShape, 'square');
      assert.doesNotMatch(JSON.stringify(conflict), /stars|moons/);
      assert.equal(tiles.figure.leftShape, 'redtile'); assert.equal(tiles.figure.rightShape, 'bluetile');
      assert.doesNotMatch(unsupported.prompt, /red balls|빨간 공/);
      assertGroup(visuals.renderVisualSvg(unsupported.figure, unsupported.prompt), 'left', 'square', 2);
      assert.equal(unsupported.verification.status, 'verified');
      const studentHtml = svc.renderWorkbookHtml(job.document);
      const solutionPrint = svc.renderWorkbookHtml(job.document, { part: 'solutions', forPdf: true });
      for (const item of [...part.examples, ...part.questions]) {
        const built = visuals.questionFromFigure(item.figure, language);
        assert.equal(item.prompt, built.prompt);
        assert.deepEqual(item.steps, built.steps);
        assert.equal(item.answer, built.answer);
        assert.equal(item.verification.status, 'verified');
        const svg = visuals.renderVisualSvg(item.figure, item.prompt);
        assert.ok(studentHtml.includes(svg));
        if (part.questions.includes(item)) assert.ok(solutionPrint.includes(svg));
        assert.ok(visuals.audit({ ...built, figure: item.figure }).ok);
        if (item.figure.left !== item.figure.right) {
          assert.deepEqual(ratio.inferred(item.figure, item.prompt), { leftShape: item.figure.leftShape, rightShape: item.figure.rightShape });
        }
        assert.doesNotMatch(JSON.stringify(item), /apples|oranges/);
      }
    }
  } finally { svc.setAskForTests(null); }
});
