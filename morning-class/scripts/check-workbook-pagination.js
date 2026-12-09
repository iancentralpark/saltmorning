'use strict';

// node scripts/check-workbook-pagination.js [output-directory]
// No server, credentials, network, or dependencies beyond morning-class.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launchChromium } = require('../src/services/chromiumLaunch');
const { renderWorkbookHtml, renderPdf, extraProblemsForPage } = require('../src/services/mathWorkbookService');
const pdfjs = require('pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js');
const { workbook, labels } = require('./fixtures/workbookPagination');

const output = process.argv[2];
const keywords = new RegExp('\\b(' + labels.flat().join('|') + ')\\.', 'g');
const tags = text => Array.from(text.matchAll(keywords), m => m[1]);
const close = (a, b, delta = 0.1) => assert.ok(Math.abs(a - b) <= delta, `${a} vs ${b}`);
const mm = 96 / 25.4;

async function preview(browser, html, media) {
  const page = await browser.newPage();
  try {
    await page.emulateMediaType(media);
    await page.setOfflineMode(true);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setContent(html, { waitUntil: 'load' });
    const snapshot = await page.evaluate(async () => {
      await window.packWorkbookPages();
      const snap = () => [...document.querySelectorAll('.sheet')].map(sheet => {
        const content = sheet.querySelector('.page-content');
        const style = getComputedStyle(sheet);
        const box = sheet.getBoundingClientRect();
        return {
          group: sheet.dataset.group,
          page: Number(sheet.dataset.page),
          height: box.height, width: box.width,
          padding: [parseFloat(style.paddingLeft), parseFloat(style.paddingTop)],
          used: content.getBoundingClientRect().height,
          excessWidth: content.scrollWidth - content.clientWidth,
          tags: [...sheet.querySelectorAll('.problem .pbody > p:first-child, .solution > p:first-of-type')].map(p => p.textContent.split('.')[0]),
          numbers: [...sheet.querySelectorAll('.pnum')].map(n => Number(n.textContent)),
          questionIds: [...sheet.querySelectorAll('.problem')].map(e => e.dataset.questionId),
          key: [...sheet.querySelectorAll('.akey > div')].map(row => [...row.children].map(c => c.textContent)),
          titles: [...sheet.querySelectorAll('h2, .exhead, .kicker, .toc-row, .term, .concept h3, .rulebox h3')].map(e => e.innerText.trim()).filter(Boolean),
          headings: [...sheet.querySelectorAll('h2')].map(h => {
            const content = sheet.querySelector('.page-content') || sheet;
            return h.getBoundingClientRect().top - content.getBoundingClientRect().top;
          }),
          bandAlone: [...sheet.querySelectorAll('.band')].some(h => !h.closest('.page-unit').querySelector('.problem')),
          ids: [...sheet.querySelectorAll('[id]')].map(e => e.id)
        };
      });
      const raw = document.body.innerHTML;
      const pages = snap();
      const report = await window.workbookPageReport();
      await window.packWorkbookPages();
      return {
        pages, report, stable: raw === document.body.innerHTML,
        fonts: document.fonts.status, loadedFonts: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family),
        missingTargets: [...document.querySelectorAll('a.toc-row')].filter(a => !document.getElementById(a.hash.slice(1))).map(a => a.hash),
        text: [...document.querySelectorAll('.cover,.sheet')].map(el => el.textContent).join('').replace(/\s/g, ''),
      };
    });
    assert.deepEqual(errors, []);
    if (media === 'screen') {
      // Print from an already opened offline HTML document, including a narrow
      // window. A media switch must not silently change the fitted content.
      await page.setViewport({ width: 390, height: 844 });
      await page.emulateMediaType('print');
      const switched = await page.evaluate(() => Array.from(document.querySelectorAll('.page-content'), e => e.getBoundingClientRect().height));
      assert.equal(switched.length, snapshot.pages.length);
      switched.forEach((h, i) => close(h, snapshot.pages[i].used));
    }
    assert.equal(snapshot.stable, true);
    assert.equal(snapshot.fonts, 'loaded');
    assert.deepEqual(snapshot.missingTargets, []);
    // Compare every text node with the original content, not just fixture tags.
    const original = await page.evaluate(source => {
      const doc = new DOMParser().parseFromString(source, 'text/html');
      return [...doc.querySelectorAll('.cover,.sheet')].map(el => el.textContent).join('').replace(/\s/g, '');
    }, html);
    assert.equal(snapshot.text, original, 'one or more source nodes were lost, duplicated or reordered');
    for (const [i, p] of snapshot.pages.entries()) {
      const r = snapshot.report[i];
      assert.equal(r.page, p.page);
      assert.deepEqual(r.numbers, p.numbers);
      assert.deepEqual(r.questionIds, p.questionIds);
      close(p.used, r.used);
      assert.ok(p.used <= r.capacity + 0.1, `sheet ${p.page} overflows A4`);
      assert.ok(p.excessWidth <= 1, `sheet ${p.page} extends outside paper margins by ${p.excessWidth}px`);
      close(r.room, Math.max(0, r.capacity - p.used));
      assert.equal(p.bandAlone, false);
      for (const top of p.headings) assert.ok(top < 72, `sheet ${p.page} starts a section ${top}px down`);
      if (media === 'screen') {
        close(p.width, 210 * mm); close(p.height, 297 * mm);
        close(p.padding[0], 15 * mm); close(p.padding[1], 16 * mm);
      }
    }
    return snapshot;
  } finally { await page.close(); }
}

async function physical(bytes) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  try {
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i);
      close(p.view[2] * 25.4 / 72, 210, 0.5); close(p.view[3] * 25.4 / 72, 297, 0.5);
      const items = (await p.getTextContent()).items;
      const body = items.filter(t => t.transform[5] > 44 && t.transform[5] < 800);
      pages.push({ tags: tags(body.map(t => t.str).join(' ')), text: body.map(t => t.str.trim()).filter(Boolean) });
    }
    return pages;
  } finally { await doc.destroy(); }
}

async function check(browser, name, doc, part = 'student') {
  const html = renderWorkbookHtml(doc, { part });
  const screen = await preview(browser, html, 'screen');
  const print = await preview(browser, html, 'print');
  const membership = s => s.pages.map(p => ({ group: p.group, ids: p.ids, numbers: p.numbers, questionIds: p.questionIds, tags: p.tags, key: p.key }));
  assert.deepEqual(membership(screen), membership(print), 'screen/print membership');
  const pdfHtml = renderWorkbookHtml(doc, { part, forPdf: true });
  const bytes = await renderPdf(pdfHtml);
  const pages = await physical(bytes);
  assert.equal(pages.length, screen.pages.length + 1, `${name}: physical pages vs sheets + cover`);
  assert.deepEqual(pages.slice(1).map(p => p.tags), screen.pages.map(p => p.tags.filter(t => labels.flat().includes(t))), `${name}: PDF/preview membership`);
  const normalize = s => s.replace(/\s+/g, '').toLowerCase();
  for (const [i, p] of screen.pages.entries()) {
    const text = normalize(pages[i+1].text.join(' '));
    for (const title of p.titles) assert.ok(text.includes(normalize(title)), `${name}: "${title}" not physically on p${i+2}`);
  }
  if (output) {
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, name + '.html'), html);
    fs.writeFileSync(path.join(output, name + '.pdf'), bytes);
    fs.writeFileSync(path.join(output, name + '-report.json'), JSON.stringify(print.report, null, 2));
  }
  console.log(`${name}: ${pages.length} physical A4 pages; ${screen.pages.length} exact preview/report matches`);
  return { screen, pages };
}

async function main() {
  const browser = await launchChromium({ defaultViewport: { width: 794, height: 1123 } });
  try {
    const fixtures = [
      ['student', {}, 9], ['split', { note: 'every section', flow: [] }, 9],
      ['flow', { flow: ['guided'] }, 9]
    ];
    for (const [name, layout, groups] of fixtures) {
      const { screen, pages } = await check(browser, name, workbook(layout));
      assert.equal(new Set(screen.pages.map(p => p.group)).size, groups);
      assert.deepEqual(pages.flatMap(p => p.tags), labels.flat());
      assert.ok(screen.loadedFonts.includes('KaTeX_Main'));
      const group = id => screen.pages.find(p => p.ids.includes(id)).group;
      assert.notEqual(group('ch-pa-c04'), group('ch-pa-c05'));
      assert.notEqual(group('ch-pa-c04-ex'), group('ch-pa-c04-guided'));
      assert.notEqual(group('ch-pa-c04-guided'), group('ch-pa-c04-basic'));
      const byGroup = new Map();
      for (const row of screen.pages) {
        const list = byGroup.get(row.group) || [];
        list.push(row);
        byGroup.set(row.group, list);
      }
      for (const rows of byGroup.values()) {
        const counted = rows.filter(row => row.numbers.length);
        if (counted.length < 2) continue;
        for (const row of counted) assert.notEqual(row.numbers.length, 1, `lone question on sheet ${row.page}`);
      }
      const eight = pages.findIndex(p => p.tags.includes('Pennants'));
      const pie = pages.findIndex(p => p.tags.includes('Mosaic'));
      assert.ok(pages[eight].tags.includes('Banners'), 'avoid terminal orphan #8');
      assert.ok(!pages[pie].tags.includes('Tickets') && !pages[pie].tags.includes('Stickers'), 'percent section starts on its own page');
      if (name === 'split') {
        const tail = screen.report.at(-1);
        assert.ok(tail.topUp.room > tail.room, 'extra writing space remains available to generation');
        assert.equal(extraProblemsForPage(tail, { sectionRoom: 1 }), 1);
        assert.equal(extraProblemsForPage(tail, { totalRoom: 0 }), 0);
      }
      if (name === 'student') {
        assert.deepEqual(await physical(await renderPdf(renderWorkbookHtml(workbook(layout), { forPdf: true }))), pages, 'independent export is repeatable');
      }
      console.log(`  ratio #8 p${eight+1} [${pages[eight].tags.join(', ')}]; pie #1 p${pie+1} [${pages[pie].tags.join(', ')}] ${(100 * screen.report[pie-1].fill).toFixed(1)}% full`);
    }
    const broken = renderWorkbookHtml({
      title: 'Wording', language: 'en', theme: 'classic',
      parts: [{
        chapter: { id: 'pa-c05', number: 5, title: 'Percent', curriculumTitle: 'Pre-Algebra', gradeBand: '6-8', checkMode: 'numeric' },
        questions: [
          { id: 'pack', section: 'advanced', verification: { status: 'verified' }, answer: '140',
            prompt: 'Notebooks are sold in two packs. A pack of 8 costs $12.00. A pack of $20$ costs $26.00. How many cents less per notebook does the pack of $20$ cost?',
            figure: { kind: 'pie', percent: 75, whole: 120, ask: 'part' } },
          { id: 'rate', section: 'word', verification: { status: 'verified' }, answer: '14',
            prompt: 'A cyclist rides 84 miles in 6 hours. What is the rate?' }
        ]
      }]
    });
    const wording = await browser.newPage();
    await wording.setContent(broken, { waitUntil: 'load' });
    const laid = await wording.evaluate(async () => {
      await window.packWorkbookPages();
      return [...document.querySelectorAll('.sheet')].map(sheet => ({
        text: sheet.innerText,
        bands: [...sheet.querySelectorAll('h2.band')].map(h => h.textContent.trim())
      }));
    });
    await wording.close();
    const joined = laid.map(page => page.text).join('\n');
    assert.ok(joined.includes('How many cents less per notebook'), joined);
    assert.ok(!joined.includes('Howmany'));
    assert.ok(laid.every(page => page.bands.length <= 1));
    assert.ok(laid.some(page => page.bands[0] === 'Advanced Practice'));
    assert.ok(laid.some(page => page.bands[0] === 'Real-World Problems'));
    const teach = renderWorkbookHtml({
      title: 'Teach', language: 'en', theme: 'salt',
      parts: [{
        chapter: { id: 'pa-c05', number: 5, title: 'Proportions and Percentages', unitTitle: 'Ratios and Proportional Reasoning', curriculumTitle: 'Pre-Algebra', gradeBand: '6-8', checkMode: 'numeric' },
        introduction: 'Recipes, sale prices, tips, and tax all rely on the same idea: two quantities stay in the same relationship even when the numbers get bigger or smaller. This chapter shows how to find a missing number in a proportion, how to find a percent of a number, and how to raise or lower a number by a percent.',
        objectives: [{ id: 'o1', text: 'Read a percent from equal parts of a circle.' }, { id: 'o2', text: 'Find a percent of a number.' }, { id: 'o3', text: 'Find the whole from a percent.' }],
        lessonFigures: [
          { kind: 'pie', percent: 25, whole: 100, ask: 'show', caption: '25% is one quarter of the circle.' },
          { kind: 'proportion', a: 2, b: 3, c: 4, ask: 'show', caption: '2 lines up with 3, and 4 lines up with 6.' },
          { kind: 'change', whole: 80, percent: 25, direction: 'up', ask: 'show', caption: 'Increasing 80 by 25% lands on 100.' }
        ],
        concepts: [{ title: 'A percent is a ratio out of 100', body: '25% means 25 for every 100, which is one quarter.' }],
        rules: [{ name: 'Unit rate', formula: '$\\text{unit rate}=\\dfrac{\\text{first quantity}}{\\text{second quantity}}$', note: 'The quantity after per goes on the bottom.' }],
        examples: [1, 2, 3, 4].map((n) => ({
          prompt: 'What is $' + (n * 25) + '\\%$ of $' + (40 + n) + '$?',
          steps: ['Write the percent as a fraction.', 'Multiply.'],
          answer: String(n)
        })),
        questions: [1, 2, 3, 4].map((n) => ({
          id: 'g' + n, section: 'guided', verification: { status: 'verified' }, answer: String(n),
          prompt: 'Guided item ' + n + '. What is $25\\%$ of $' + (20 * n) + '$?',
          hint: 'Write the percent as a fraction.',
          steps: ['Divide by 100.', 'Multiply.']
        }))
      }]
    });
    const teachPage = await browser.newPage();
    await teachPage.emulateMediaType('print');
    await teachPage.setContent(teach, { waitUntil: 'load' });
    const teachSheets = await teachPage.evaluate(async () => {
      await window.packWorkbookPages();
      return [...document.querySelectorAll('.sheet')].map(sheet => sheet.innerText.replace(/\s+/g, ' ').trim());
    });
    await teachPage.close();
    const introSheet = teachSheets.find(text => text.includes('Recipes, sale prices'));
    assert.ok(introSheet.includes('A percent is a ratio') || introSheet.includes('Unit rate') || introSheet.includes('one quarter'), introSheet.slice(0, 400));
    const exampleSheet = teachSheets.find(text => text.includes('Example 1'));
    assert.ok(exampleSheet && exampleSheet.includes('Example 2'), (exampleSheet || '').slice(0, 240));
    const guidedSheet = teachSheets.find(text => text.includes('Guided item 1'));
    assert.ok(guidedSheet && guidedSheet.includes('Guided item 2'), (guidedSheet || '').slice(0, 240));
    const formulaSheet = teachSheets.find(text => text.includes('Unit rate'));
    assert.ok(formulaSheet && !formulaSheet.includes('\\dfrac') && !formulaSheet.includes('\\text'), formulaSheet);
    const book = workbook();
    const answers = await check(browser, 'answers', book, 'answers');
    for (let i = 0; i < book.parts.length; i++) {
      const expected = book.parts[i].questions.map((q, j) => [String(j+1), q.answer]);
      assert.deepEqual(answers.screen.pages[i].key, expected);
      assert.deepEqual(answers.pages[i+1].text.filter(t => /^\d+$/.test(t)), expected.flat());
    }
    await check(browser, 'solutions', book, 'solutions');
    const longKey = { ...book.parts[0], questions: Array.from({ length: 80 }, (_, i) => ({
      ...book.parts[0].questions[0], id: `row-${i}`, answer: String(200+i)
    })) };
    const long = await check(browser, 'long-key', longKey, 'answers');
    assert.ok(long.pages.length > 2);
    for (const [i, row] of long.screen.pages.entries()) {
      assert.deepEqual(long.pages[i+1].text.filter(t => /^\d+$/.test(t)), row.key.flat());
    }
    const contents = { ...book, parts: Array.from({ length: 19 }, (_, i) => ({
      chapter: { id: `intro-${i}`, title: `Lesson ${i+1}` }
    })) };
    const toc = await check(browser, 'long-contents', contents);
    assert.ok(toc.screen.pages.filter(p => p.group === '1').length > 1, 'long contents span multiple physical sheets');
    // Legacy single-part shape, oversized indivisible content and filtered items.
    const legacy = { ...book.parts[0], language: 'en', theme: 'classic' };
    legacy.questions = [legacy.questions[0], { ...legacy.questions[1], verification: { status: 'failed' } }];
    legacy.questions[0] = { ...legacy.questions[0], section: 'mastery', prompt: 'Tiles. ' + 'Explain your reasoning in this step.\n'.repeat(65) };
    const edge = await check(browser, 'oversize', legacy);
    assert.deepEqual(edge.pages.flatMap(p => p.tags), ['Tiles']);
    assert.ok(edge.screen.report.some(p => p.minScale < 1));
    assert.ok(edge.pages.some(p => p.text.join(' ').toLowerCase().includes('score')));
    const wide = { ...legacy, questions: [{ ...legacy.questions[0],
      prompt: 'Bracelets. Read the full label $\\text{' + 'A'.repeat(160) + 'Z}$.'
    }] };
    const wideRun = await check(browser, 'wide', wide);
    assert.ok(wideRun.screen.report.some(p => p.minScale < 1));
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
