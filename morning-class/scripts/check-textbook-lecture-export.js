'use strict';

// Offline: node scripts/check-textbook-lecture-export.js
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { launchChromium } = require('../src/services/chromiumLaunch');
const { validateDeck, exportDeck } = require('../src/services/grammarTextbook/lectureExport');
const board = require('../public/tools/textbook-board');

const deck = {
  title: 'Grammar <Unit 1>', unitNumber: 1,
  slides: [
    { heading: '도입', kind: 'title', lines: ['A < B & C', 'Look at (it).'], highlights: ['(it)'],
      reveals: ['First hint', 'Answer'], script: 'Private script </script><b>plain</b>', notes: 'Teacher only' },
    { heading: 'Hidden', hidden: true, lines: Array(100).fill('Too much') },
    { heading: '연습', blockType: 'WORKED', step: 'STEP 02', page: 8, questionNumber: 6,
      examples: [{ en: 'I am.', ko: '나는.' }], wrongRight: [{ wrong: 'I is', right: 'I am' }],
      quiz: { prompt: 'Which?', choices: ['A', 'B'] }, reveals: ['Correct'],
      table: { headers: ['Subject', 'Verb'], rows: [['He', 'is'], ['They', 'are']] },
      script: 'Second script' },
    { heading: 'Review', kind: 'section', lines: Array.from({ length: 17 }, (_, i) => `Sentence ${i + 1}`) }
  ]
};

async function checkPlayer(html) {
  const browser = await launchChromium({ defaultViewport: { width: 900, height: 400 } });
  try {
    const page = await browser.newPage();
    await page.setOfflineMode(true);
    await page.setContent(html);
    const state = () => page.evaluate(() => [
      document.querySelector('.active .pagenum').textContent,
      document.querySelectorAll('.active .shown').length
    ]);
    assert.deepEqual(await state(), ['1 / 3', 0]);
    await page.keyboard.press('h');
    assert.equal(await page.$eval('.hud', el => getComputedStyle(el).display), 'none');
    await page.keyboard.press('h');
    assert.equal(await page.$eval('.hud', el => getComputedStyle(el).display), 'flex');
    assert.equal(await page.$eval('mark', n => n.textContent), '(it)');
    assert.equal(await page.$eval('.active', n => n.getBoundingClientRect().height), 400);
    assert.equal(await page.$eval('.slide:last-child .content', n => parseFloat(n.style.fontSize) < 16), true);
    assert.doesNotMatch(await page.$eval('body', n => n.innerText), /Private|Teacher only|Hidden/);
    await page.keyboard.press('Space');
    assert.deepEqual(await state(), ['1 / 3', 1]);
    await page.mouse.click(200, 100);
    assert.deepEqual(await state(), ['1 / 3', 2]);
    const [popup] = await Promise.all([new Promise(resolve => page.once('popup', resolve)), page.keyboard.press('p')]);
    await popup.waitForSelector('main .slide');
    assert.equal((await popup.$$('main .slide')).length, 2);
    assert.match(await popup.$eval('pre', n => n.textContent), /Private script <\/script><b>plain<\/b>\n\nTeacher only/);
    await popup.keyboard.press('ArrowRight');
    assert.deepEqual(await state(), ['2 / 3', 0]);
    assert.equal(await popup.$eval('pre', n => n.textContent), 'Second script');
    await popup.keyboard.press('ArrowLeft');
    assert.deepEqual(await state(), ['1 / 3', 2]);
    await popup.keyboard.press('ArrowLeft');
    assert.deepEqual(await state(), ['1 / 3', 1]);
    await popup.keyboard.press('b');
    assert.ok(await page.$('body.blackout'));
    await popup.keyboard.press('r');
    assert.deepEqual(await state(), ['1 / 3', 0]);
    await popup.close();
    await page.setContent(board.html(deck, { preview: true, showAll: true }));
    assert.equal(await page.$('.hud'), null);
    assert.deepEqual(await state(), ['1 / 4', 2]);
    assert.ok(await page.$('.slide:nth-child(2).overflow'));
  } finally {
    await browser.close();
  }
}

async function main() {
  const html = await exportDeck(deck, 'html');
  assert.ok(Buffer.isBuffer(html));
  assert.doesNotMatch(board.html(deck), /Teacher only/);
  await checkPlayer(html.toString());
  const script = (await exportDeck(deck, 'script')).toString();
  assert.match(script, /Private script &lt;\/script&gt;/);
  assert.doesNotMatch(script, /Hidden/);
  await assert.rejects(validateDeck({ slides: [{ ...deck.slides[1], hidden: false }] }), /1번 슬라이드.*초과/);
  await assert.rejects(validateDeck({ slides: [deck.slides[1]] }), /표시할/);
  const blankDeck = {
    title: 'Inline Blanks', unitNumber: 1,
    slides: [
      { heading: '규칙', blockType: 'FORMULA', step: 'STEP 02', page: 4,
        lines: ['주어의 ____과 ____에 따라 고른다.'], reveals: ['인칭', '수'], script: '규칙 설명' },
      { heading: '정리표', blockType: 'TABLE', step: 'STEP 01', page: 4,
        table: { headers: ['종류', '공식'], rows: [['긍정문', '주어 + ____'], ['부정문', '주어 + ____']] },
        reveals: ['be동사', 'not'], script: '표 설명' },
      { heading: '함정', blockType: 'TRAP', step: 'STEP 02', page: 5,
        wrongRight: [{ wrong: 'She run.', right: '____' }], reveals: ['She runs.', '3인칭 단수'], script: '함정 설명' },
      { heading: '퀴즈', blockType: 'QUIZ', step: 'STEP 03', page: 6,
        quiz: { prompt: 'He ____ tall.', choices: ['① is', '② are'] }, reveals: ['①', '단수 주어'], script: '퀴즈 설명' }
    ]
  };
  await validateDeck(blankDeck);
  const blankHtml = (await exportDeck(blankDeck, 'html')).toString();
  const browser = await launchChromium({ defaultViewport: { width: 900, height: 400 } });
  try {
    const page = await browser.newPage();
    await page.setContent(blankHtml);
    assert.equal(await page.$$eval('.slide:nth-child(1) .formula .blank.reveal', els => els.length), 2);
    assert.equal(await page.$$eval('.slide:nth-child(1) div.reveal', els => els.length), 0);
    assert.equal(await page.$eval('.slide:nth-child(1) .blank.reveal:nth-of-type(1) .blank-ans', el => getComputedStyle(el).opacity), '0');
    await page.keyboard.press('Space');
    assert.equal(await page.$eval('.slide:nth-child(1) .blank.reveal:nth-of-type(1) .blank-ans', el => getComputedStyle(el).opacity), '1');
    assert.equal(await page.$eval('.slide:nth-child(1) .blank.reveal:nth-of-type(2) .blank-ans', el => getComputedStyle(el).opacity), '0');
    await page.keyboard.press('Space');
    assert.equal(await page.$eval('.slide:nth-child(1) .blank.reveal:nth-of-type(2) .blank-ans', el => getComputedStyle(el).opacity), '1');
    assert.equal(await page.$$eval('.slide:nth-child(2) td .blank.reveal', els => els.length), 2);
    assert.equal(await page.$$eval('.slide:nth-child(2) div.reveal', els => els.length), 0);
    assert.equal(await page.$$eval('.slide:nth-child(3) .r .blank.reveal', els => els.length), 1);
    assert.equal(await page.$$eval('.slide:nth-child(3) div.reveal', els => els.length), 1);
    assert.equal(await page.$$eval('.slide:nth-child(4) .quiz .blank.reveal', els => els.length), 0);
    assert.equal(await page.$$eval('.slide:nth-child(4) div.reveal', els => els.length), 2);
  } finally {
    await browser.close();
  }
  const blankEditable = await JSZip.loadAsync(await exportDeck(blankDeck, 'editable'));
  const blankSlide1Xml = await blankEditable.file('ppt/slides/slide1.xml').async('string');
  assert.ok(blankSlide1Xml.includes('인칭') && blankSlide1Xml.includes('수'));
  const pdf = await require('pdf-parse')(await exportDeck(deck, 'pdf'));
  assert.equal(pdf.numpages, 3);
  assert.match(pdf.text, /Answer[\s\S]*Correct[\s\S]*Sentence 17/);
  assert.doesNotMatch(pdf.text, /Teacher only|Private script|Hidden/);
  for (const format of ['pptx', 'editable']) {
    const data = await exportDeck(deck, format);
    const zip = await JSZip.loadAsync(data);
    assert.equal(zip.file(/^ppt\/slides\/slide\d+\.xml$/).length, 3);
    const last = await zip.file('ppt/slides/slide3.xml').async('string');
    assert.match(last, /<p:pic>/);
    assert.equal(last.includes('Sentence 17'), format === 'editable');
    assert.match(await zip.file('ppt/notesSlides/notesSlide1.xml').async('string'), /Teacher only/);
    if (format === 'editable') {
      const second = await zip.file('ppt/slides/slide2.xml').async('string');
      for (const text of ['STEP 02', 'They', 'Which?', 'Correct']) assert.ok(second.includes(text));
    }
  }
  console.log('Textbook lecture player, overflow checks and all five export formats passed.');
}

main().catch(err => { console.error(err); process.exitCode = 1; });
