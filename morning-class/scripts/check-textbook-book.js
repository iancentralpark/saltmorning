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
if (!sheets[0].includes('목차') || !sheets[0].includes('PAGE 1 / 5')) throw new Error('cover page');
if (!sheets[0].includes('002')) throw new Error('missing unit not listed');
if (!sheets[1].includes('PAGE 2 / 5')) throw new Error('first unit should open on page 2');
if (!sheets[4].includes('PAGE 5 / 5')) throw new Error('last page number');
if (book.toc[0].page !== 2 || book.toc[1].page !== 4) throw new Error('toc pages ' + JSON.stringify(book.toc));
const withClinic = service.stitchBook(volume, 'student', parts, [], 2);
const clinicSheets = service.extractSheets(withClinic.html);
if (clinicSheets.length !== 7) throw new Error('clinic pages ' + clinicSheets.length);
if (!clinicSheets[0].includes('PAGE 1 / 7')) throw new Error('cover total');
if (!clinicSheets[5].includes('오답노트') || !clinicSheets[6].includes('PAGE 7 / 7')) throw new Error('clinic tail');
console.log(JSON.stringify({ pages: book.pageCount, toc: book.toc, clinic: withClinic.pageCount }));
