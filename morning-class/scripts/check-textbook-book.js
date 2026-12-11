'use strict';

const service = require('../src/services/grammarTextbook/service');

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
if (sheets.length !== 5) throw new Error('expected 5 sheets, got ' + sheets.length);
if (!sheets[0].includes('cover-sheet') || !sheets[0].includes('theme-light') || !sheets[0].includes('CONTENTS')) {
  throw new Error('cover page');
}
if (sheets[0].includes('unit-hero') || sheets[0].includes('hero-title')) throw new Error('cover used a chapter banner');
if (!sheets[0].includes('PAGE 1 / 5')) throw new Error('cover page number');
if (!sheets[0].includes('001') || !sheets[0].includes('002') || !sheets[0].includes('008')) {
  throw new Error('cover index missing a chapter');
}
if (!sheets[1].includes('PAGE 2 / 5')) throw new Error('first unit should open on page 2');
if (!sheets[4].includes('PAGE 5 / 5')) throw new Error('last page number');
if (book.toc[0].page !== 2 || book.toc[1].page !== 4) throw new Error('toc pages ' + JSON.stringify(book.toc));
const navy = service.stitchBook(volume, 'teacher', parts, [], 0, 'navy');
if (!navy.html.includes('theme-navy') || !navy.html.includes('TEACHER EDITION')) throw new Error('navy teacher cover');
const withClinic = service.stitchBook(volume, 'student', parts, [], 2);
const clinicSheets = service.extractSheets(withClinic.html);
if (clinicSheets.length !== 7) throw new Error('clinic pages ' + clinicSheets.length);
if (!clinicSheets[0].includes('PAGE 1 / 7')) throw new Error('cover total');
const clinic = clinicSheets[5];
if (!clinic.includes('오답노트') || !clinic.includes('clinic-grid') || !clinic.includes('1차 오답 완료')) {
  throw new Error('clinic tail');
}
if (!clinicSheets[6].includes('PAGE 7 / 7')) throw new Error('last clinic page');
if (/>\s*1\s*<\/td>/.test(clinic) || />\s*23\s*<\/td>/.test(clinic)) throw new Error('clinic printed answer numbers');
const blanks = clinic.match(/class="clinic-cell num/g) || [];
if (blanks.length < 12 || blanks.length > 14) throw new Error('clinic rows ' + blanks.length);
console.log(JSON.stringify({ pages: book.pageCount, toc: book.toc, clinic: withClinic.pageCount, rows: blanks.length }));
