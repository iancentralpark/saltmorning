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
    // A term list that would otherwise spill two rows, and four number-line
    // examples that would otherwise fill two sparse pages, stay together by a
    // slight shrink. A long glossary still paginates at full size.
    const sentence = 'A 20% increase gives 100% + 20% = 120%, so multiply by $1.20$. Both methods always agree. When several changes happen in a row, such as a 20% discount on a $60$ item followed by 5% tax, the second percent applies to the new amount, not the original: $60 \\times 0.80 = 48$, then $48 \\times 1.05 = 50.40$. Finally, check direction: after a decrease the answer should be less than the start, and after an increase it should be more. ';
    const fitDoc = {
      title: 'Fit', language: 'en', theme: 'salt',
      parts: [{
        chapter: { id: 'pa-c05', number: 5, title: 'Proportions and Percentages', unitTitle: 'Ratios and Proportional Reasoning', curriculumTitle: 'Pre-Algebra', gradeBand: '6-8', checkMode: 'numeric' },
        concepts: [{ title: 'Percent change', body: sentence.repeat(4) }],
        definitions: [
          ['Ratio', 'A comparison of two quantities by division, written $a:b$ or $\\dfrac{a}{b}$.'],
          ['Proportion', 'An equation stating that two ratios are equal, such as $\\dfrac{3}{5}=\\dfrac{12}{20}$.'],
          ['Scale factor', 'The number you multiply both parts of a ratio by to get an equal ratio.'],
          ['Cross-multiplication', 'Turning $\\dfrac{a}{b}=\\dfrac{c}{d}$ into $ad=bc$ by multiplying across the equals sign.'],
          ['Unit rate', 'A ratio compared to $1$ of something, such as $60$ miles per $1$ hour.'],
          ['Percent', 'A ratio that compares a number to $100$; $p\\%$ means $\\dfrac{p}{100}$.'],
          ['Part, whole, and percent', 'The whole is the full amount, the part is the portion being compared, and the percent links them.'],
          ['Percent change', 'The amount a quantity increases or decreases, written as a percent of the original amount.'],
          ['Multiplier', 'The decimal you multiply by for a percent change, such as $0.75$ or $1.20$.']
        ].map(([term, meaning]) => ({ term, meaning })),
        rules: [
          { name: 'Equal ratios by scaling', formula: '$\\dfrac{a}{b}=\\dfrac{a\\cdot k}{b\\cdot k}$', note: 'Multiply the top and bottom by the same nonzero number.' },
          { name: 'Cross-multiplication', formula: '$\\dfrac{a}{b}=\\dfrac{c}{d}\\Rightarrow ad=bc$', note: 'Then divide to isolate the unknown.' }
        ],
        examples: [
          { prompt: 'What is the absolute value of the marked point $-4$?', figure: { kind: 'numberline', scale: 1, min: -4, max: 0, points: [-4], ask: 'absolute' }, steps: ['The point is at $-4$.', 'Absolute value is the distance from $0$.'], answer: '4' },
          { prompt: 'Which is greater, $-5$ or $2$?', figure: { kind: 'numberline', scale: 1, min: -5, max: 2, points: [-5, 2], ask: 'greater' }, steps: ['On a number line, the number farther to the right is greater.'], answer: '2' },
          { prompt: 'What is the distance between $-3$ and $5$?', figure: { kind: 'numberline', scale: 1, min: -3, max: 5, points: [-3, 5], ask: 'distance' }, steps: ['Subtract the two positions.', 'The distance is the absolute value of that difference.'], answer: '8' },
          { prompt: 'Start at $-2$ and make $2$ jumps of $3$. Where do you land?', figure: { kind: 'numberline', scale: 1, min: -2, max: 4, jump: { from: -2, by: 3, times: 2 }, ask: 'land' }, steps: ['The start is $-2$.', 'Each jump is $3$, and there are $2$ jumps.'], answer: '4' }
        ]
      }, {
        chapter: { id: 'pa-c99', number: 99, title: 'Glossary', curriculumTitle: 'Pre-Algebra', gradeBand: '6-8', checkMode: 'numeric' },
        definitions: Array.from({ length: 40 }, (_, i) => ({ term: 'Term ' + (i + 1), meaning: 'A glossary entry that stays at full size across pages.' }))
      }]
    };
    const fitPage = await browser.newPage();
    await fitPage.setViewport({ width: 794, height: 1123 });
    const fitHtml = renderWorkbookHtml(fitDoc);
    const readFit = async (media) => {
      await fitPage.emulateMediaType(media);
      await fitPage.setContent(fitHtml, { waitUntil: 'load' });
      return fitPage.evaluate(async () => {
        const report = await window.packWorkbookPages();
        return [...document.querySelectorAll('.sheet')].map((sheet, i) => {
          const content = sheet.querySelector('.page-content');
          const zoom = [...sheet.querySelectorAll('.page-unit')].map(el => Number(el.style.zoom || 1));
          return {
            text: sheet.innerText,
            terms: [...sheet.querySelectorAll('.term')].map(el => el.innerText.trim()),
            examples: [...sheet.querySelectorAll('.exhead')].map(el => el.innerText.trim()),
            rules: [...sheet.querySelectorAll('.rulebox h3')].map(el => el.innerText.trim()),
            used: content.getBoundingClientRect().height,
            excess: content.scrollWidth - content.clientWidth,
            zoom: Math.min(...zoom),
            headings: [...sheet.querySelectorAll('h2')].map(h => h.getBoundingClientRect().top - content.getBoundingClientRect().top),
            capacity: report[i].capacity
          };
        });
      });
    };
    for (const media of ['screen', 'print']) {
      const fitSheets = await readFit(media);
      for (const sheet of fitSheets) {
        assert.ok(sheet.used <= sheet.capacity + 0.1, `${media} sheet overflows`);
        assert.ok(sheet.excess <= 1, `${media} sheet is wider than the page`);
        assert.ok(sheet.zoom >= 0.8, `${media} sheet shrunk past a slight fit`);
        for (const top of sheet.headings) assert.ok(top < 72, `${media} heading is ${top}px down`);
      }
      const terms = fitSheets.find(sheet => sheet.terms.includes('Ratio'));
      assert.ok(terms.terms.includes('Multiplier'), 'key terms split across pages');
      assert.deepEqual(terms.rules, [], 'rules were pulled into the term list');
      assert.ok(terms.zoom < 1, 'term list fit without the slight shrink the case needs');
      const rules = fitSheets.find(sheet => sheet.rules.includes('Equal ratios by scaling'));
      assert.ok(rules && rules !== terms);
      const examples = fitSheets.filter(sheet => sheet.examples.includes('Example 1'));
      assert.equal(examples.length, 1);
      assert.deepEqual(examples[0].examples, ['Example 1', 'Example 2', 'Example 3', 'Example 4']);
      assert.ok(examples[0].zoom < 1 && examples[0].zoom >= 0.8, `examples zoom ${examples[0].zoom}`);
      const glossary = fitSheets.filter(sheet => sheet.terms.some(term => term.startsWith('Term ')));
      assert.ok(glossary.length > 1, 'a long glossary was crushed onto one page');
      assert.ok(glossary.every(sheet => sheet.zoom === 1), 'a long glossary was scaled');
      const seen = glossary.flatMap(sheet => sheet.terms);
      assert.equal(seen[0], 'Term 1');
      assert.equal(seen[seen.length - 1], 'Term 40');
    }
    await fitPage.close();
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
