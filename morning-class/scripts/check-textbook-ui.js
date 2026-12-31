'use strict';

// Run the actual teacher page in Chromium. Intercept all requests, including
// fonts and PDF downloads: this test never starts a real generation job.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launchChromium } = require('../src/services/chromiumLaunch');
const { units, volumes } = require('../src/services/grammarTextbook/curriculum.json');
const html = fs.readFileSync(path.join(__dirname, '../public/tools/grammar-clinic.html'), 'utf8');

async function main() {
  const browser = await launchChromium({ defaultViewport: { width: 1360, height: 1100 } });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    const errors = [];
    const downloads = [];
    const posts = [];
    const studio = [];
    const summary = { printedQuestions: 28, totalQuestions: 32, reserveQuestions: 4, rechecked: 1, unresolved: 0 };
    const catalog = { units, volumes, savedUnits: [1, 2], staleUnits: [1], unboundVolumes: [1],
      draftUnits: [2, 4], recentJobs: { 1: { status: 'error', failed: [{ code: '003', error: '재검수 불일치' }] } } };
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.origin !== 'http://localhost') return request.abort();
      const endpoint = url.pathname;
      const json = (value) => request.respond({ contentType: 'application/json', body: JSON.stringify(value) });
      if (endpoint === '/') return request.respond({ contentType: 'text/html', body: html });
      if (endpoint === '/tools/textbook-board.js') return request.respond({ contentType: 'application/javascript', body: 'window.TextbookBoard = {}' });
      if (endpoint === '/tools/textbook-studio.js') return request.respond({
        contentType: 'application/javascript',
        body: `window.TextbookStudio = {open: async ({unitNumber, view, request}) => {
          const data = await request('');
          document.body.dataset.studio = unitNumber + '-' + view + '-' + data.revision;
        }};`
      });
      if (endpoint.endsWith('/lecture')) {
        studio.push(endpoint);
        return json({ revision: 5 });
      }
      if (endpoint.endsWith('/catalog')) return json({ units: [] });
      if (endpoint.endsWith('/textbook')) return json(catalog);
      if (endpoint.endsWith('/generate')) {
        posts.push(JSON.parse(request.postData()));
        return json({ jobId: 'new-book' });
      }
      if (endpoint.endsWith('/jobs/new-book')) {
        catalog.savedUnits = units.slice(0, 8).map((u) => u.number);
        catalog.staleUnits = catalog.draftUnits = catalog.unboundVolumes = [];
        catalog.recentJobs = {};
        return json({ status: 'done', volume: 1, made: units.slice(0, 8).map((u) => u.code), summary: [summary] });
      }
      if (endpoint.endsWith('/book')) {
        return json({ volume: 1, html: 'Book', revision: 'new-book', pageCount: 51, summary: [summary] });
      }
      if (endpoint.endsWith('/preview')) {
        if (url.searchParams.get('source') === 'draft') {
          return json({
            stale: true, edition: url.searchParams.get('edition'), revision: 'draft-unit', summary,
            html: 'Draft', pageCount: 6, pages: { student: 6, teacher: 6, answer: 4 }
          });
        }
        const stale = endpoint.includes('/units/1/');
        return json({ stale, edition: url.searchParams.get('edition'), revision: 'new-unit', summary,
          html: stale ? 'Old' : 'New', pageCount: 6, pages: { student: 6, teacher: 6, answer: 4 } });
      }
      if (endpoint.endsWith('/pdf')) {
        downloads.push([endpoint, Object.fromEntries(url.searchParams)]);
        return request.respond({ contentType: 'application/pdf', body: '%PDF' });
      }
      return request.abort();
    });
    await page.goto('http://localhost/');
    await page.evaluate(() => { window.open = () => ({ location: { replace(url) { window.pdfUrl = url; } } }); });
    const status = (text) => page.waitForFunction((s) => document.getElementById('status').textContent.includes(s), {}, text)
      .catch(async (e) => {
        console.error({ expected: text, status: await page.$eval('#status', (el) => el.textContent), errors, posts });
        throw e;
      });
    const canPrint = () => page.$eval('#btnTbPrint', (button) => !button.disabled);
    await page.click('[data-mode="textbook"]');
    await status('이전 검수 기준 저장본');
    assert.equal(await canPrint(), true);
    assert.ok(await page.$eval('#btnOpenTab', (button) => !button.disabled));
    await page.click('#btnTbPrint');
    await status('검수된 PDF');
    assert.deepEqual(downloads[0], ['/api/grammar-clinic/textbook/units/1/pdf', { edition: 'student', revision: 'new-unit' }]);
    await page.click('#tbWork summary');
    assert.match(await page.$eval('#tbWork details', (e) => e.innerText), /재검수 불일치/);
    await page.evaluate(() => [...document.querySelectorAll('#tbWork button')].find((b) => b.textContent === '작업본').click());
    await status('작업본 (단원 검수 완료');
    assert.equal(await canPrint(), true);
    assert.equal(await page.$eval('#previewFrame', (e) => e.srcdoc), 'Draft');
    await page.click('#btnTbPrint');
    await status('검수된 PDF');
    assert.deepEqual(downloads[1], [
      '/api/grammar-clinic/textbook/units/2/pdf',
      { edition: 'student', revision: 'draft-unit', source: 'draft' }
    ]);
    if (process.env.TEXTBOOK_SCREENSHOT) {
      const panel = await page.$('#textbookBox .tb-lecture');
      await panel.screenshot({ path: process.env.TEXTBOOK_SCREENSHOT });
    }
    await page.evaluate(() => [...document.querySelectorAll('#tbWork button')].find((b) => b.parentElement.textContent.includes('002강') && b.textContent === '저장본').click());
    await status('인쇄 28문항');
    assert.equal(await canPrint(), true);
    await page.select('#tbUnit', '2');
    await status('인쇄 28문항');
    assert.equal(await canPrint(), true);
    await page.click('#tbSlides');
    await page.waitForSelector('body[data-studio="2-slides-5"]');
    await page.click('#tbScript');
    await page.waitForSelector('body[data-studio="2-script-5"]');
    assert.deepEqual(studio, Array(2).fill('/api/grammar-clinic/textbook/units/2/lecture'));
    await page.click('#btnTbPrint');
    await status('검수된 PDF');
    assert.deepEqual(downloads[2], ['/api/grammar-clinic/textbook/units/2/pdf', { edition: 'student', revision: 'new-unit' }]);
    await page.select('#tbUnit', '3');
    assert.equal(await canPrint(), false);
    assert.ok(await page.$eval('#tbSlides', (button) => button.disabled));
    assert.deepEqual(posts, []);
    await page.click('#tbResume');
    await status('표지·목차 포함');
    assert.deepEqual(posts, [{ resume: true }]);
    await page.click('#btnTbForceMonth');
    await status('표지·목차 포함');
    await page.click('[data-edition="teacher"]');
    await status('교사용 51쪽');
    await page.select('#tbCover', 'navy');
    assert.deepEqual(await page.$$eval('#tbClinic option', (opts) => opts.map((o) => o.value)),
      ['0', '2', '4', '6', '8', '10', '12']);
    assert.deepEqual(await page.$$eval('#tbCornell option', (opts) => opts.map((o) => o.value)),
      ['0', '2', '4', '6', '8', '10', '12']);
    await page.select('#tbClinic', '2');
    await status('오답노트 2쪽');
    await page.select('#tbCornell', '8');
    await status('코넬노트 8쪽');
    await page.click('#btnOpenTab');
    await status('검수된 PDF');
    assert.deepEqual(downloads[3], ['/api/grammar-clinic/textbook/volumes/1/pdf',
      { edition: 'teacher', clinic: '2', cornellNotePages: '8', theme: 'navy', revision: 'new-book' }]);
    assert.deepEqual(posts, [{ resume: true }, { force: true }]);
    assert.deepEqual(errors, []);
    console.log('Textbook UI: saved and draft manuscripts download; missing units stay print-blocked.');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
