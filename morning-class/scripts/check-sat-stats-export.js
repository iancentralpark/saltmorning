'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const JSZip = require('jszip');
const { launchChromium } = require('../src/services/chromiumLaunch');
const satStatsExport = require('../src/services/sat/satStatsExport');

const fixture = {
  counts: { sessions: 2, completed: 1, inProgress: 1, students: 2 },
  scores: {
    avg: 1180, median: 1180, min: 1180, max: 1180, avgRw: 590, avgMath: 590,
    distribution: [
      { from: 400, to: 499, n: 0 }, { from: 1100, to: 1199, n: 1 }, { from: 1500, to: 1600, n: 0 }
    ]
  },
  routes: { rwHardPct: 100, mathHardPct: 0 },
  time: { avgRwMin: 32, avgMathMin: 35 },
  review: { total: 4, done: 1, pct: 25 },
  skills: [
    { section: 'rw', domain: 'Craft and Structure', skill: 'Words in Context', attempts: 8, wrong: 5, correctRate: 38, avgSec: 72 }
  ],
  hardest: [
    {
      id: 'q1', sourceId: 'RW-014', section: 'rw', skill: 'Words in Context', difficulty: 'hard',
      attempts: 4, wrong: 3, blank: 1, wrongRate: 75, avgSec: 80,
      topWrong: { answer: 'B', n: 2 }, snippet: 'Which choice completes the text?'
    }
  ],
  students: [
    {
      name: '김하늘', className: 'M3-A', setName: 'SAT Practice 4', scope: 'full', status: 'completed',
      total: 1180, correct: 62, wrong: 36, rw: 590, math: 590,
      startedAt: '2026-12-20T01:00:00.000Z', completedAt: '2026-12-20T03:10:00.000Z',
      reviewDone: 1, reviewTotal: 4
    },
    {
      name: '이준서', className: 'M3-A', setName: 'SAT Practice 4', scope: 'full', status: 'in_progress',
      total: null, correct: null, wrong: null, rw: null, math: null,
      startedAt: '2026-12-21T01:00:00.000Z', completedAt: null,
      reviewDone: 0, reviewTotal: 0
    }
  ],
  filters: {
    classes: [{ classId: 'c1', className: 'M3-A' }],
    sets: [{ id: 's1', name: 'SAT Practice 4' }]
  }
};

async function checkXlsx() {
  const file = await satStatsExport.buildXlsx(fixture, { setId: 's1', classId: 'c1' });
  assert.equal(file.mime, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.match(file.filename, /\.xlsx$/);
  assert.match(file.filename, /M3-A/);
  const zip = await JSZip.loadAsync(file.buffer);
  const workbook = await zip.file('xl/workbook.xml').async('string');
  ['요약', '점수분포', '취약유형', '많이틀린문항', '학생별현황'].forEach((name) => {
    assert.ok(workbook.includes('name="' + name + '"'), 'missing sheet ' + name);
  });
  const students = await zip.file('xl/worksheets/sheet5.xml').async('string');
  assert.ok(students.includes('김하늘'));
  assert.ok(students.includes('이준서'));
  assert.ok(students.includes('1180'));
  const summary = await zip.file('xl/worksheets/sheet1.xml').async('string');
  assert.ok(summary.includes('평균 총점'));
  assert.ok(summary.includes('SAT Practice 4'));
  const out = '/tmp/sat-stats-export.xlsx';
  fs.writeFileSync(out, file.buffer);
  return out;
}

async function checkPdf() {
  const file = await satStatsExport.buildPdf(fixture, { classId: 'c1' });
  assert.equal(file.mime, 'application/pdf');
  assert.equal(file.buffer.subarray(0, 4).toString(), '%PDF');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({ data: new Uint8Array(file.buffer), useSystemFonts: true }).promise;
  assert.ok(doc.numPages >= 1);
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    text += content.items.map((item) => item.str).join('');
  }
  ['SAT 모의고사 응시 통계', '김하늘', 'Words in Context', 'RW-014', '학생별 현황'].forEach((needle) => {
    assert.ok(text.includes(needle), 'PDF missing ' + needle + ' in ' + text.slice(0, 400));
  });
  const out = '/tmp/sat-stats-export.pdf';
  fs.writeFileSync(out, file.buffer);
  await doc.destroy();
  return out;
}

async function checkUi() {
  const html = fs.readFileSync(path.join(__dirname, '../public/tools/sat-tests.html'), 'utf8');
  const script = fs.readFileSync(path.join(__dirname, '../public/js/sat-tests.js'), 'utf8');
  const browser = await launchChromium({ defaultViewport: { width: 1360, height: 1000 } });
  const downloads = [];
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/tools/sat-tests' || url.pathname === '/') {
        return request.respond({ contentType: 'text/html', body: html });
      }
      if (url.pathname === '/js/sat-tests.js') {
        return request.respond({ contentType: 'application/javascript', body: script });
      }
      if (url.pathname === '/api/sat/stats/overview') {
        return request.respond({ contentType: 'application/json', body: JSON.stringify(fixture) });
      }
      if (url.pathname === '/api/sat/stats/export') {
        downloads.push(Object.fromEntries(url.searchParams));
        const format = url.searchParams.get('format');
        return request.respond({
          contentType: format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          headers: { 'Content-Disposition': 'attachment; filename="SAT_stats.' + (format === 'pdf' ? 'pdf' : 'xlsx') + '"' },
          body: format === 'pdf' ? '%PDF' : 'PK'
        });
      }
      if (url.pathname.startsWith('/api/sat/')) {
        return request.respond({ contentType: 'application/json', body: JSON.stringify({ sets: [], assignments: [], classes: [] }) });
      }
      return request.respond({ status: 204, body: '' });
    });
    await page.goto('http://localhost/tools/sat-tests?view=stats');
    await page.waitForSelector('#stXlsx');
    await page.waitForFunction(() => document.body.innerText.includes('김하늘'));
    assert.equal(await page.$eval('#stXlsx', (el) => el.textContent), '엑셀 받기');
    assert.equal(await page.$eval('#stPdf', (el) => el.textContent), 'PDF 받기');
    await page.select('#stClass', 'c1');
    await page.waitForSelector('#stXlsx');
    await page.click('#stXlsx');
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('엑셀'));
    await page.click('#stPdf');
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('PDF'));
    assert.deepEqual(downloads, [
      { format: 'xlsx', classId: 'c1' },
      { format: 'pdf', classId: 'c1' }
    ]);
    await page.screenshot({ path: '/opt/cursor/artifacts/sat-stats-export-buttons.png' });
  } finally {
    await browser.close();
  }
}

(async function main() {
  const xlsx = await checkXlsx();
  const pdf = await checkPdf();
  await checkUi();
  console.log(JSON.stringify({ xlsx, pdf, ok: true }));
}()).catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
