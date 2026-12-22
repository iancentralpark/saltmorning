'use strict';

const assert = require('node:assert/strict');
const service = require('../src/services/grammarTextbook/service');
const { launchChromium } = require('../src/services/chromiumLaunch');
const { inspectPrint, assertFits, verifyPdf } = require('../src/services/grammarTextbook/printCheck');

function sheet(page, total, label) {
  return '<section class="a4-sheet"><div class="sheet-foot"><span>' + label
    + '</span><span class="page-pill">PAGE ' + page + ' / ' + total + '</span></div></section>';
}

const volume = {
  volume: 1,
  title: '문장의 기초',
  goal: '품사와 문장 성분을 구별한다.'
};
const parts = [
  { code: '001', title: '8품사', sheets: [sheet(1, 2, '001'), sheet(2, 2, '001')] },
  { code: '008', title: '누적복습', sheets: [sheet(1, 2, '008'), sheet(2, 2, '008')] }
];
const book = service.stitchBook(volume, 'student', parts, [{ code: '002', title: '문장 성분' }]);
const sheets = service.extractSheets(book.html);
if (sheets.length !== 7) throw new Error('expected 7 sheets, got ' + sheets.length);
if (!sheets[0].includes('cover-sheet') || !sheets[0].includes('theme-light') || !sheets[0].includes('CONTENTS')) {
  throw new Error('cover page');
}
if (sheets[0].includes('unit-hero') || sheets[0].includes('hero-title')) throw new Error('cover used a chapter banner');
if (/PAGE\s+\d+/.test(sheets[0])) throw new Error('cover still prints a page number');
if (!sheets[0].includes('001') || !sheets[0].includes('002') || !sheets[0].includes('008')) {
  throw new Error('cover index missing a chapter');
}
if (!sheets[1].includes('blank-sheet') || /PAGE\s+\d+/.test(sheets[1])) throw new Error('page 2 should be blank without a page number');
if (!sheets[2].includes('blank-sheet') || /PAGE\s+\d+/.test(sheets[2])) throw new Error('page 3 should be blank without a page number');
if (sheets[1].includes('UNIT') || sheets[2].includes('UNIT')) throw new Error('blank leaf has chapter content');
if (!sheets[3].includes('PAGE 4 / 7')) throw new Error('first unit should open on page 4');
if (!sheets[6].includes('PAGE 7 / 7')) throw new Error('last page number');
if (book.toc[0].page !== 4 || book.toc[1].page !== 6) throw new Error('toc pages ' + JSON.stringify(book.toc));
if (!sheets[0].includes('cover-page">4<') || !sheets[0].includes('cover-page">6<')) {
  throw new Error('cover page numbers missing');
}
if (!book.html.includes('background: #FFFFFF') || !book.html.includes('border-radius: 6px') || !book.html.includes('color: #1B365D')) {
  throw new Error('name box is not a white writing field');
}
const longBook = service.stitchBook(volume, 'student', [
  { code: '002', title: '일반동사 현재시제와 do/does', sheets: [sheet(1, 1, '002')] },
  { code: '006', title: '형용사와 부사 기초: 역할·위치·형태', sheets: [sheet(1, 1, '006')] },
  { code: '007', title: '1·2형식과 보어', sheets: [sheet(1, 1, '007')] }
], []);
['002', '006', '007'].forEach((code, index) => {
  const page = 4 + index;
  const row = new RegExp('cover-code">' + code + '<[\\s\\S]*?cover-page">' + page + '<');
  if (!row.test(longBook.html)) throw new Error('long title ' + code + ' lost page ' + page);
});
if (!longBook.html.includes('<span class="cover-name">일반동사 현재시제와 <span class="nowrap">do/does</span></span>')) {
  throw new Error('cover title may break inside do/does');
}
const leaked = service.stitchBook(Object.assign({}, volume, { title: '테스트 {{target: comes}} {{target' }), 'student', parts, []);
if (leaked.html.includes('{{target')) throw new Error('target token survived the book');
if (!leaked.html.includes('<u>comes</u>')) throw new Error('target was not underlined on the cover');
const navy = service.stitchBook(volume, 'teacher', parts, [], 0, 'navy');
if (!navy.html.includes('theme-navy') || !navy.html.includes('TEACHER EDITION')) throw new Error('navy teacher cover');
const withClinic = service.stitchBook(volume, 'student', parts, [], 2);
const clinicSheets = service.extractSheets(withClinic.html);
if (clinicSheets.length !== 9) throw new Error('clinic pages ' + clinicSheets.length);
if (/PAGE\s+\d+/.test(clinicSheets[0])) throw new Error('cover still prints a page number');
const clinic = clinicSheets[7];
if (!clinic.includes('오답노트') || !clinic.includes('clinic-table') || !clinic.includes('1차 오답 완료')) {
  throw new Error('clinic tail');
}
if (!clinicSheets[8].includes('PAGE 9 / 9')) throw new Error('last clinic page');
if (/>\s*1\s*<\/td>/.test(clinic) || />\s*23\s*<\/td>/.test(clinic)) throw new Error('clinic printed answer numbers');
const body = clinic.match(/<tbody>[\s\S]*<\/tbody>/);
const blanks = body ? (body[0].match(/<tr/g) || []) : [];
if (blanks.length < 9 || blanks.length > 10) throw new Error('clinic rows ' + blanks.length);
if (!withClinic.html.includes('min-height: 66px') || !withClinic.html.includes('border-bottom: 1px dashed #E2E8F0')) {
  throw new Error('clinic rows are not ruled for handwriting');
}
if (!withClinic.html.includes('background: #1B365D') || !withClinic.html.includes('UNIT</span>') || !withClinic.html.includes('NO.</span>')) {
  throw new Error('clinic header or UNIT/NO fields missing');
}
if (!withClinic.html.includes('width: 14%') || !withClinic.html.includes('width: 48%') || !withClinic.html.includes('width: 38%')) {
  throw new Error('clinic column widths');
}
if (withClinic.html.includes('&;')) throw new Error('broken &; entity in book HTML');
if (/<td[^>]*>\s*;\s*<\/td>/i.test(withClinic.html)) throw new Error('semicolon leaked into empty table cell');
const withCornell = service.stitchBook(volume, 'student', parts, [], 6, 'light', 8);
const cornellSheets = service.extractSheets(withCornell.html);
if (cornellSheets.length !== 21) throw new Error('cornell pages ' + cornellSheets.length);
if (!cornellSheets[12].includes('clinic-sheet') || !cornellSheets[12].includes('오답노트 6 / 6')) {
  throw new Error('clinic should stay ahead of cornell notes');
}
const cornell1 = cornellSheets[13];
const cornell2 = cornellSheets[14];
if (!cornell1.includes('cornell-sheet') || !cornell1.includes('cornell-guide')) {
  throw new Error('first cornell page');
}
if (cornell2.includes('cornell-guide')) {
  throw new Error('later cornell pages should omit the guide');
}
if (/cornell-title|cornell-checks|cornell-box|복습:|선생님 확인/.test(cornell1 + cornell2)
  || cornell1.includes('>코넬노트 1<') || cornell2.includes('>코넬노트 2<')) {
  throw new Error('cornell title and review checks should be omitted');
}
if (!cornellSheets[20].includes('PAGE 21 / 21') || !cornellSheets[20].includes('코넬노트 8 / 8')) {
  throw new Error('last cornell page number');
}
if ((cornell1.match(/class="cornell-line(?: is-last)?"/g) || []).length !== 42) throw new Error('cornell writing lines');
if (!cornell1.includes('①') || !cornell1.includes('CUE</span><span class="cornell-col-ko">· 질문')) {
  throw new Error('cornell guide or column labels');
}
if ((cornell1.match(/class="summary-line"/g) || []).length !== 4) throw new Error('cornell summary lines');
if (cornell1.includes('☐') || cornell1.includes('☑')) {
  throw new Error('cornell page used checkbox characters');
}
const cornellMarkup = cornellSheets.slice(13).join('');
if (cornellMarkup.includes('&nbsp;') || cornellMarkup.includes('&;') || /[☐☑]/.test(cornellMarkup)) {
  throw new Error('cornell markup has a forbidden character');
}
if (/>[^<]*;[^<]*</.test(cornellMarkup)) throw new Error('semicolon leaked into cornell text');
const noCornell = service.stitchBook(volume, 'student', parts, [], 2, 'light', 0);
if (service.extractSheets(noCornell.html).some((sheet) => sheet.includes('cornell-sheet')) || noCornell.pageCount !== 9) {
  throw new Error('zero cornell pages should omit the section');
}
if (withCornell.even !== false || noCornell.even !== false) throw new Error('bound sample parity');
const evenTail = service.stitchBook(volume, 'student', parts, [], 2, 'light', 2);
if (evenTail.pageCount !== 11 || evenTail.even) throw new Error('clinic and cornell counts');
const boundCheck = service.bindPhrases('<h2>핵심 개념 &amp; 대표 예문</h2><h2>UNIT REVIEW &amp; 미니 오답 정리</h2><span class="mc-text">(a), (b)</span><span class="mc-text">She plays, and he reads.</span>');
if (boundCheck.includes('&;') || !boundCheck.includes('&amp;')) throw new Error('bindPhrases corrupted HTML entity');
if (!boundCheck.includes('<span class="nowrap">(a), (b)</span>')) throw new Error('bindPhrases did not keep (a), (b) together');
if (!boundCheck.includes('plays,') || !boundCheck.includes('reads.')) throw new Error('bindPhrases dropped punctuation');
console.log(JSON.stringify({
  pages: book.pageCount, toc: book.toc, clinic: withClinic.pageCount, cornell: withCornell.pageCount, rows: blanks.length
}));

(async function checkCoverSlash() {
  // A line break inside "do/does" extracted as "dodoes/" in a printed book.
  const toc = service.stitchBook(volume, 'student', [
    { code: '002', title: '일반동사 현재시제와 do/does', sheets: [sheet(1, 1, '002')] }
  ], []);
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    await page.emulateMediaType('print');
    await page.setContent(toc.html);
    await page.addStyleTag({ content: '.cover-name { max-width: 38mm; }' });
    await page.evaluate(() => document.fonts.ready);
    const pdf = await page.pdf({ printBackground: true, preferCSSPageSize: true });
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const first = await (await getDocument({ data: new Uint8Array(pdf) }).promise).getPage(1);
    const words = (await first.getTextContent()).items.map((item) => item.str).join('');
    assert.ok(words.includes('do/does'), 'cover text: ' + words);
    assert.ok(!/dodoes/.test(words));
  } finally {
    await browser.close();
  }
}()).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

(async function checkCornellFill() {
  const bound = service.stitchBook(volume, 'student', parts, [], 0, 'light', 2);
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    await page.emulateMediaType('print');
    await page.setViewport({ width: 900, height: 1200 });
    await page.setContent(bound.html);
    await page.evaluate(() => document.fonts.ready);
    const report = await page.evaluate(() => {
      const sheets = [...document.querySelectorAll('.cornell-sheet')];
      return sheets.map((sheet, index) => {
        const frame = sheet.querySelector('.cornell-frame');
        const summary = sheet.querySelector('.cornell-summary');
        const foot = sheet.querySelector('.sheet-foot');
        const cue = sheet.querySelectorAll('.cornell-cue .cornell-line');
        const notes = sheet.querySelectorAll('.cornell-notes .cornell-line');
        const gap = foot.getBoundingClientRect().top - summary.getBoundingClientRect().bottom;
        const frameGap = foot.getBoundingClientRect().top - frame.getBoundingClientRect().bottom;
        const cueH = [...cue].map((el) => el.getBoundingClientRect().height);
        const notesH = [...notes].map((el) => el.getBoundingClientRect().height);
        const aligned = cueH.every((h, i) => Math.abs(h - notesH[i]) < 0.6);
        return {
          page: index + 1,
          guide: !!sheet.querySelector('.cornell-guide'),
          lines: cue.length,
          summary: sheet.querySelectorAll('.summary-line').length,
          gapMm: Math.round(gap / 96 * 25.4 * 10) / 10,
          frameGapMm: Math.round(frameGap / 96 * 25.4 * 10) / 10,
          lineMm: Math.round((cueH[0] || 0) / 96 * 25.4 * 10) / 10,
          aligned,
          overflow: sheet.scrollHeight - sheet.clientHeight,
          text: sheet.innerText
        };
      });
    });
    assert.equal(report.length, 2);
    assert.equal(report[0].guide, true);
    assert.equal(report[1].guide, false);
    for (const row of report) {
      assert.equal(row.lines, 21);
      assert.equal(row.summary, 4);
      assert.equal(row.aligned, true);
      assert.ok(row.overflow <= 1, 'cornell overflow ' + row.overflow);
      assert.ok(row.frameGapMm >= 2.5 && row.frameGapMm <= 5.5, 'cornell fill gap ' + row.frameGapMm + 'mm');
      assert.ok(!/&nbsp;|&;|☐|☑/.test(row.text));
      assert.equal(row.text.includes(';'), false);
    }
    console.log(JSON.stringify({ cornellFill: report.map(({ text, ...rest }) => rest) }));
    const sheets = await page.$$('.cornell-sheet');
    await sheets[0].screenshot({ path: '/tmp/cornell-page-1.png' });
    await sheets[1].screenshot({ path: '/tmp/cornell-page-2.png' });
  } finally {
    await browser.close();
  }
}()).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

(async function checkBoundPdf() {
  const sample = require('../src/services/grammarTextbook/sample-unit-021.json');
  const longer = structuredClone(sample);
  longer.unit_number = 22;
  longer.title = '현재완료와 과거 — 경험 & 계속';
  longer.problems.basic.push(...sample.problems.basic.map((q) => ({
    ...q, id: 'extra_' + q.id, explanation: q.explanation + ' ' + q.explanation
  })));
  longer.problems.basic[0].explanation += ' Time passes; the effect remains.';
  const chapters = [await service.buildUnit(sample), await service.buildUnit(longer)];
  assert.deepEqual(chapters.map((chapter) => chapter.printedIds.length), [31, 41]);

  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    await page.emulateMediaType('print');
    for (const edition of ['student', 'teacher', 'answer']) {
      const parts = chapters.map((chapter) => ({
        code: String(chapter.unitNumber).padStart(3, '0'),
        title: chapter.title, sheets: service.extractSheets(chapter.editions[edition].html)
      }));
      const bound = service.stitchBook(volume, edition, parts, [], 2, 'light', edition === 'student' ? 2 : 0);
      assert.equal(bound.toc[1].page, 4 + parts[0].sheets.length);
      const rendered = { ...bound, edition, summary: chapters.map((c) => ({ printedQuestions: c.printedIds.length })) };
      await page.setContent(bound.html);
      await page.evaluate(() => document.fonts.ready);
      const check = await inspectPrint(page, rendered);
      assertFits(check.fit, edition);
      const pdf = await page.pdf({ printBackground: true, preferCSSPageSize: true });
      await verifyPdf(pdf, check.sheets, edition);
      console.log(JSON.stringify({ edition, pages: check.sheets.length, overflow: check.fit.max, bytes: pdf.length }));

      if (edition === 'student') {
        // PDF text items glue across blocks. "&" at the end of one block and
        // ";" at the start of the next must not look like a broken "&;" entity.
        await page.evaluate(() => {
          const fit = document.querySelectorAll('.a4-sheet')[3]?.querySelector('.sheet-fit');
          if (!fit) throw new Error('volume page 4 missing');
          const head = document.createElement('h2');
          head.textContent = '핵심 개념 &';
          const line = document.createElement('p');
          line.textContent = '; 대표 예문';
          fit.insertBefore(line, fit.firstChild);
          fit.insertBefore(head, fit.firstChild);
        });
        const glued = await inspectPrint(page, rendered);
        assert.equal(glued.sheets[3].text.includes('&;'), false);
        const gluedPdf = await page.pdf({ printBackground: true, preferCSSPageSize: true });
        await verifyPdf(gluedPdf, glued.sheets, edition);
        await page.$eval('.sheet-fit', (fit) => { fit.style.minHeight = '1300px'; });
        const clipped = await inspectPrint(page, rendered);
        assert.throws(() => assertFits(clipped.fit, edition), /인쇄 영역/);
      } else if (edition === 'teacher') {
        await page.$eval('.clinic-table td', (cell) => { cell.textContent = ';'; });
        await assert.rejects(inspectPrint(page, rendered), /세미콜론/);
        await page.$eval('.clinic-table td', (cell) => { cell.textContent = '{{QNUM}} &;'; });
        await assert.rejects(inspectPrint(page, rendered), /미처리 표식/);
      } else {
        await assert.rejects(verifyPdf(pdf, check.sheets.slice(1), edition), /PDF 쪽수/);
        parts[0].sheets.pop();
        const odd = service.stitchBook(volume, edition, parts, [], 2);
        await page.setContent(odd.html);
        await assert.rejects(inspectPrint(page, { ...odd, edition }), /짝수 조판/);
      }
    }
  } finally {
    await browser.close();
  }
}()).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
