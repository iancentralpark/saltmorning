'use strict';

// Offline browser integration test. No service, AI or export requests.
const assert = require('node:assert/strict');
const path = require('node:path');
const { launchChromium } = require('../src/services/chromiumLaunch');

async function main() {
  const browser = await launchChromium({ defaultViewport: { width: 1360, height: 860 } });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    page.setDefaultTimeout(5000);
    await page.setRequestInterception(true);
    page.on('request', r => r.url() === 'http://localhost/' ?
      r.respond({ contentType: 'text/html', body: '<!doctype html><body>' }) : r.abort());
    await page.goto('http://localhost/');
    const file = name => path.join(__dirname, '../public/tools', name);
    await page.addStyleTag({ path: file('textbook-studio.css') });
    await page.addScriptTag({ path: file('textbook-board.js') });
    await page.addScriptTag({ path: file('textbook-studio.js') });
    await page.evaluate(async () => {
      const slide = { kind: 'content', blockType: 'HOOK', heading: '첫 장', lines: ['Hello'], id: 'a', sourceKey: 'a',
        examples: [], wrongRight: [], highlights: [], reveals: [], notes: '', script: '대본', fontSize: 100 };
      window.server = { revision: 0, deck: null, questions: [{ ...slide, heading: '문항', questionNumber: 1 }] };
      window.calls = [];
      window.options = {
        unitNumber: 1,
        async request(suffix, { body, method } = {}) {
          calls.push({ suffix, body, method });
          if (!method) return structuredClone(server);
          if (typeof body !== 'object') throw Error('Expected object body');
          if (body.mode !== 'missing' && body.revision !== server.revision) throw Error('HTTP 409');
          if (suffix === '/generate') {
            server.deck = { title: '강의', unitNumber: 1, slides: [slide] };
            server.stale = body.mode === 'missing';
          } else {
            if (suffix === '/patch') return { operation: 'replace', slides: [{ ...slide, heading: '수정안' }] };
            if (method === 'PUT') {
              if (window.pause) await new Promise(resolve => { window.resume = resolve; });
              server.deck = body.deck;
            }
            if (suffix === '/version') server.confirmed = body.action === 'confirm';
          }
          server.revision++;
          return structuredClone(server);
        },
        download(format, revision) { window.output = [format, revision]; },
        onChange() { window.changed = true; }
      };
      await TextbookStudio.open(options);
    });
    const click = async action => {
      const selector = `dialog[open] [data-action="${action}"]`;
      await page.waitForSelector(selector, { visible: true });
      await page.click(selector);
    };
    const text = key => page.$eval(`[data-field="${key}"]`, el => el.value);
    await click('missing');
    await page.type('[data-field="heading"]', 'A');
    await click('sync');
    assert.equal(await page.evaluate(() => server.stale), false);
    await click('duplicate');
    await click('up');
    await click('hide');
    await click('undo');
    await click('delete');
    await click('questions');
    await page.click('.ts-choice');
    await click('pick');
    assert.equal(await text('heading'), '문항');
    await click('patch');
    await page.type('.ts-sheet textarea', '변경');
    await click('propose');
    await click('cancel');
    assert.equal(await text('heading'), '문항');
    await click('patch');
    await page.type('.ts-sheet textarea', '변경');
    await click('propose');
    await click('apply');
    assert.equal(await text('heading'), '수정안');
    await click('script');
    await page.evaluate(() => { window.pause = true; });
    await page.type('[data-field="script"]', '1');
    await page.waitForFunction(() => !!window.resume);
    await page.type('[data-field="script"]', '2');
    await page.evaluate(() => { window.pause = false; resume(); });
    await page.waitForFunction(() => server.deck.slides[1].script.includes('12'));
    assert.ok(await page.evaluate(() => server.deck.slides[1].locked && changed));
    await click('versions');
    await click('version:confirm');
    await click('export');
    await click('download:pdf');
    assert.ok(await page.evaluate(() => server.confirmed && output[0] === 'pdf' && output[1] === server.revision));
    await click('versions');
    await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([JSON.stringify({ ...server.deck, title: '복원본' })], 'lecture.json'));
      document.querySelector('.ts-json').files = transfer.files;
    });
    await click('import');
    await page.waitForFunction(() => server.deck.title === '복원본');
    await click('undo');
    assert.equal(await text('title'), '강의');
    await page.setViewport({ width: 375, height: 740 });
    await click('slides');
    assert.ok(await page.evaluate(() => document.querySelector('.ts-work').scrollWidth <= 375));
    await page.evaluate(() => { server.revision++; });
    await page.type('[data-field="heading"]', 'X');
    await page.waitForSelector('[data-action="backup"]');
    assert.ok((await text('heading')).includes('X'));
    await click('reload');
    assert.equal(await text('heading'), '수정안');
    await click('close');
    assert.equal(await page.$('.tb-studio'), null);
    assert.deepEqual(errors, []);
    console.log('Textbook Studio: offline browser checks passed');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
