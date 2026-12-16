#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-proj-test-'));
process.env.NOVEL_PROJECT_STORE = path.join(TMP_DIR, 'projects.json');
process.env.DISABLE_POSTGRES = '1';

const photoSearch = require('../src/services/novelProject/photoSearchService');
const novelProject = require('../src/services/novelProject/novelProjectService');
const debriefBooks = require('../src/services/debriefBookService');
const { launchChromium } = require('../src/services/chromiumLaunch');

function makeSvgDataUrl(label, bg) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="750"><rect width="1200" height="750" fill="${bg || '#1E3A5F'}"/><text x="60" y="390" fill="#ffffff" font-family="Georgia,serif" font-size="48">${label}</text></svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

function buildMockArticle(num, title) {
  const vocab = [
    { word: `term${num}a`, partOfSpeech: 'noun', definition: 'A core scientific or historical principle examined in this unit.', example: 'Researchers documented the principle carefully.' },
    { word: `term${num}b`, partOfSpeech: 'verb', definition: 'To observe, measure, and record changes across repeated trials.', example: 'Students record each measurement in the lab table.' },
    { word: `term${num}c`, partOfSpeech: 'adjective', definition: 'Capable of enduring harsh or shifting environmental pressures.', example: 'Resilient systems adapt without losing structure.' },
    { word: `term${num}d`, partOfSpeech: 'noun', definition: 'An interconnected web of causes and outcomes in a habitat.', example: 'Every species plays a role within the ecosystem.' },
    { word: `term${num}e`, partOfSpeech: 'noun', definition: 'Verified evidence gathered from direct observation or archive.', example: 'Strong claims depend on verifiable evidence.' }
  ];
  return {
    articleNumber: num,
    title: `${title} — Unit ${num}`,
    subtitle: `Investigating real-world systems connected to the novel`,
    sectionTag: 'NONFICTION READING',
    photoQuery: `landscape study ${num}`,
    photoCaption: `Field observation archive for Unit ${num}.`,
    novelBridge: `In the novel, the protagonist must weigh observation against instinct; this unit traces the real-world science behind that decision.`,
    paragraphs: [
      `Paragraph one introduces the real-world backdrop behind Unit ${num}. Scientists and historians rely on **${vocab[0].word}** to explain why complex environments shift over time rather than remaining static. Even small changes in temperature, light, or shelter can reshape how a community survives across seasons.`,
      `During field surveys, teams **${vocab[1].word}** patterns across weeks and compare their notes against historical baselines. This disciplined habit mirrors how careful readers track clues inside a novel: one isolated moment rarely tells the entire story until it is placed beside earlier evidence.`,
      `Over generations, **${vocab[2].word}** structures emerge wherever resources are scarce. Engineers and biologists study these natural solutions to design stronger shelters, cleaner water systems, and safer food storage for human communities.`,
      `Within any **${vocab[3].word}**, a single disruption ripples outward. When one link weakens, neighboring species or institutions adjust their routines, revealing how deeply interdependent every member truly is.`,
      `Finally, researchers test their explanations against primary **${vocab[4].word}**. By checking every claim against measurable facts, learners separate vivid storytelling from verified knowledge while appreciating how both illuminate the human experience.`
    ],
    vocab,
    mcqs: [
      { id: 1, question: `What is the central focus of Unit ${num}?`, choices: ['How real-world systems adapt to change', 'How fictional dialogue is punctuated', 'Why maps omit elevation lines', 'Why weather never varies'], answerIndex: 0, rationale: 'The article centers on real-world adaptation and evidence.' },
      { id: 2, question: `Why do field teams compare new notes with historical baselines?`, choices: ['To shorten their notebooks', 'To verify whether a shift is part of a broader pattern', 'To avoid collecting measurements', 'To replace primary sources'], answerIndex: 1, rationale: 'Paragraph 2 explains that isolated moments require baseline comparison.' },
      { id: 3, question: `In paragraph 3, what does "${vocab[2].word}" most closely mean?`, choices: ['Fragile', 'Able to withstand pressure', 'Temporary', 'Unobserved'], answerIndex: 1, rationale: 'Context clues link it to enduring scarce conditions.' },
      { id: 4, question: `According to paragraph 4, what happens when one link in a system weakens?`, choices: ['Nothing else changes', 'Neighboring parts adjust in response', 'The habitat disappears immediately', 'Measurements become impossible'], answerIndex: 1, rationale: 'Paragraph 4 highlights interdependence.' },
      { id: 5, question: `Which habit connects careful readers and field researchers?`, choices: ['Ignoring earlier details', 'Testing claims against concrete evidence', 'Relying on rumors', 'Skipping observation'], answerIndex: 1, rationale: 'Paragraphs 2 and 5 connect evidence checking across reading and research.' }
    ],
    thinkAndConnect: {
      prompt: `Compare one challenge faced by the novel's main character with the real-world dynamic explained in Unit ${num}. Cite one detail from each.`,
      lines: 4,
      modelAnswer: `Both the protagonist and the real-world community in Unit ${num} must adapt to limited resources by observing patterns carefully before acting.`
    },
    shortAnswers: [
      { id: 1, question: `Explain why field teams gather repeated observations instead of relying on a single day's data.`, lines: 3, modelAnswer: `Repeated observations reveal whether a change is a true trend or a brief anomaly.` },
      { id: 2, question: `Give one example from the article showing how interdependent parts affect a wider system.`, lines: 3, modelAnswer: `When one link weakens in a habitat, neighboring species shift their routines to compensate.` }
    ],
    criticalThinking: {
      question: `Should communities prioritize immediate comfort or long-term resilience when designing solutions to environmental change? Defend your position using one piece of evidence from Unit ${num} and one from the novel.`,
      lines: 6,
      modelAnswer: {
        claim: `Communities should prioritize long-term resilience because durable systems protect people across repeated disruptions.`,
        evidence: `Unit ${num} shows that resilient structures endure resource scarcity, while the novel demonstrates that short-sighted shortcuts fail under pressure.`,
        reasoning: `Therefore, investing in adaptable systems yields greater safety and stability than temporary comfort.`
      }
    }
  };
}

async function testPhotoSearch() {
  let calledUrl = '';
  photoSearch.setFetcherForTests(async (url) => {
    calledUrl = String(url);
    return {
      query: {
        pages: {
          '101': {
            title: 'File:Mock_Editorial_Landscape.jpg',
            imageinfo: [{
              url: 'https://upload.wikimedia.org/mock-full.jpg',
              thumburl: 'https://upload.wikimedia.org/mock-thumb.jpg',
              mime: 'image/jpeg',
              width: 1600,
              height: 1000,
              extmetadata: {
                Artist: { value: '<span>Jane Doe</span>' },
                LicenseShortName: { value: 'CC BY-SA 4.0' }
              }
            }]
          }
        }
      }
    };
  });

  const savedKey = process.env.UNSPLASH_ACCESS_KEY;
  delete process.env.UNSPLASH_ACCESS_KEY;
  const photos = await photoSearch.searchPhotos('forest ecology', { count: 3 });
  assert(calledUrl.includes('commons.wikimedia.org'), 'Should fall back to Wikimedia Commons without Unsplash key');
  assert.strictEqual(photos.length, 1);
  assert.strictEqual(photos[0].source, 'wikimedia');
  assert(photos[0].credit.includes('Jane Doe'), 'Should strip HTML from artist credit');

  process.env.UNSPLASH_ACCESS_KEY = 'test-key';
  photoSearch.setFetcherForTests(async (url) => {
    calledUrl = String(url);
    return {
      results: [{
        id: 'u1',
        urls: { regular: 'https://images.unsplash.com/mock-full.jpg', small: 'https://images.unsplash.com/mock-small.jpg' },
        width: 1800,
        height: 1200,
        alt_description: 'Editorial landscape',
        user: { name: 'Alex Photographer' }
      }]
    };
  });
  const uPhotos = await photoSearch.searchPhotos('harbor history', { count: 3 });
  assert(calledUrl.includes('api.unsplash.com'), 'Should use Unsplash when UNSPLASH_ACCESS_KEY is set');
  assert.strictEqual(uPhotos[0].source, 'unsplash');
  assert(uPhotos[0].credit.includes('Alex Photographer'));

  if (savedKey) process.env.UNSPLASH_ACCESS_KEY = savedKey;
  else delete process.env.UNSPLASH_ACCESS_KEY;
  console.log('[OK] photoSearchService tests passed');
}

async function testServicePipeline() {
  const origGetBook = debriefBooks.getBook;
  debriefBooks.getBook = async (id) => ({
    id,
    title: 'Hatchet',
    author: 'Gary Paulsen',
    gradeBand: 'G6-G8',
    status: 'ready',
    debriefProfile: {
      summary: 'Thirteen-year-old Brian Robeson survives alone in the Canadian wilderness after a bush plane crash, relying on observation, patience, and a single hatchet.',
      themes: ['Wilderness survival', 'Resilience', 'Human-nature relationship'],
      characters: [{ name: 'Brian Robeson', role: 'Protagonist', traits: ['observant', 'resourceful'] }],
      plotBeats: [{ label: 'Plane crash', summary: 'Brian crash-lands in an L-shaped lake.' }]
    }
  });

  photoSearch.setFetcherForTests(async () => ({
    query: {
      pages: {
        '1': {
          title: 'File:Mock_Scene.jpg',
          imageinfo: [{
            url: 'https://upload.wikimedia.org/mock-scene.jpg',
            thumburl: 'https://upload.wikimedia.org/mock-scene.jpg',
            mime: 'image/jpeg',
            width: 1600,
            height: 1000,
            extmetadata: { Artist: { value: 'Archive Staff' }, LicenseShortName: { value: 'Public Domain' } }
          }]
        }
      }
    }
  }));

  novelProject.setAskForTests(async (label, prompt) => {
    if (label === 'proposals') {
      return {
        proposals: [
          { id: 'p1', title: 'Boreal Survival Science 🔥', subjectTag: 'Science', subtitle: 'Ecosystems & Fire Physics', summary: 'Investigate boreal forest ecology, friction fire physics, and shelter thermodynamics.', novelConnection: 'Connects directly to Brian learning to build fire and shelter.', handsOnProjectIdea: 'Design and test a miniature insulated shelter using natural materials.', sampleArticles: ['Boreal Forest Ecosystems', 'The Physics of Friction Fire', 'Thermodynamics of Wilderness Shelter'] },
          { id: 'p2', title: 'Bush Aviation & Navigation', subjectTag: 'STEM', subtitle: 'Flight & Wilderness Mapping', summary: 'Explore bush planes, dead reckoning, and emergency radio beacons.', novelConnection: 'Links to Brian flying the Cessna 406 and activating the transmitter.', handsOnProjectIdea: 'Build a compass-and-grid rescue flight plan.', sampleArticles: ['How Bush Planes Work', 'Navigating Without GPS', 'Emergency Beacons'] },
          { id: 'p3', title: 'Indigenous Stewardship of the North', subjectTag: 'Social Studies', subtitle: 'Boreal Cultures & Ecology', summary: 'Study how First Nations communities sustainably live in the Canadian Shield.', novelConnection: 'Contrasts Brian as a newcomer with deep traditional knowledge.', handsOnProjectIdea: 'Create a seasonal resource stewardship map.', sampleArticles: ['The Canadian Shield', 'Seasonal Knowledge', 'Waterways as Highways'] },
          { id: 'p4', title: 'Psychology of Solitude', subjectTag: 'Humanities', subtitle: 'Decision-Making Under Stress', summary: 'Examine cognitive resilience, panic response, and journaling in isolation.', novelConnection: 'Mirrors Brian shifting from panic to calm observation.', handsOnProjectIdea: 'Design an evidence-based resilience field manual.', sampleArticles: ['The Brain Under Stress', 'Habits of Calm Observers', 'Survival Narratives'] }
        ]
      };
    }
    if (label === 'outline') {
      return {
        coverTitle: 'Boreal Survival Science 🚀',
        coverSubtitle: 'Ecosystems, Friction Fire, and Shelter Thermodynamics',
        coverPhotoQuery: 'canadian boreal forest lake landscape',
        coverCaption: 'Northern boreal shoreline similar to the setting of Hatchet.',
        articles: [
          { index: 1, title: 'Boreal Forest Ecosystems', subtitle: 'Life in the Northern Taiga', photoQuery: 'boreal forest pine trees', vocab: ['taiga', 'forage', 'resilient', 'ecosystem', 'evidence'] },
          { index: 2, title: 'The Physics of Friction Fire', subtitle: 'Energy, Sparks, and Combustion', photoQuery: 'campfire embers close up', vocab: ['ignition', 'friction', 'tinder', 'combustion', 'oxidize'] },
          { index: 3, title: 'Thermodynamics of Shelter', subtitle: 'Conserving Heat in the Wild', photoQuery: 'wooden cabin forest winter', vocab: ['insulation', 'conduction', 'convection', 'radiation', 'thermal'] }
        ]
      };
    }
    if (label === 'article_1') return buildMockArticle(1, 'Boreal Forest Ecosystems');
    if (label === 'article_2') return buildMockArticle(2, 'The Physics of Friction Fire');
    if (label === 'article_3') return buildMockArticle(3, 'Thermodynamics of Shelter');
    if (label === 'companion') {
      return {
        vocabReview: {
          title: 'Project Vocabulary Review',
          instructions: 'Complete both parts using the 15 target words from Articles 1 to 3.',
          matching: Array.from({ length: 10 }, (_, i) => ({ word: `word${i + 1}`, definition: `Concise academic definition for word ${i + 1}.` })),
          fillInBlank: Array.from({ length: 5 }, (_, i) => ({ sentence: `During the investigation, the student used ________ to verify step ${i + 1}.`, answer: `word${i + 11}` })),
          wordBank: Array.from({ length: 5 }, (_, i) => `word${i + 11}`)
        },
        handsOnLab: {
          title: 'Hands-On Lab: Insulated Shelter Challenge',
          subtitle: 'Engineering & Thermodynamics Field Investigation',
          objective: 'Design, build, and test a miniature shelter that minimizes heat loss over 15 minutes.',
          novelConnection: 'In Hatchet, Brian improves his stone overhang to block wind and conserve body heat.',
          materials: ['Cardboard base (20cm x 20cm)', 'Twigs, leaves, or paper strips', 'Small cup of warm water', 'Digital thermometer', 'Timer and ruler'],
          safetyNotes: ['Use warm tap water only (no boiling water).', 'Keep thermometers away from table edges.'],
          steps: [
            'Sketch your shelter blueprint focusing on wind protection and roof insulation.',
            'Construct the shelter frame on the cardboard base using natural or recycled materials.',
            'Measure the starting temperature of the warm water cup and place it inside the shelter.',
            'Record the temperature at 5, 10, and 15 minutes alongside an uncovered control cup.',
            'Analyze the temperature drop and note one structural improvement.'
          ],
          hypothesisLines: 3,
          dataTableColumns: ['Time (min)', 'Shelter Temp (C)', 'Control Temp (C)', 'Observations'],
          dataTableRows: 4,
          reflectionPrompt: 'Which material or design feature slowed heat loss most effectively, and how does this compare to Brian\'s shelter in Hatchet?',
          reflectionLines: 4
        },
        presentation: {
          title: 'Presentation Planner & Rubric',
          prompt: 'Prepare a 3-minute briefing explaining your shelter design, test results, and connection to Hatchet.',
          outlinePrompts: [
            { label: '1. Opening Hook & Novel Link', lines: 2 },
            { label: '2. Scientific Principle & Design', lines: 3 },
            { label: '3. Evidence from Data Table', lines: 3 },
            { label: '4. Conclusion & Next Iteration', lines: 2 }
          ],
          rubric: [
            { criterion: 'Scientific Accuracy', exemplary: 'Uses unit vocabulary and thermodynamic concepts accurately.', proficient: 'Explains core concepts with minor omissions.', developing: 'Concepts are incomplete or unclear.' },
            { criterion: 'Novel Connection', exemplary: 'Links lab findings directly to specific scenes in Hatchet.', proficient: 'Makes a general connection to the novel.', developing: 'Novel link is missing or off-topic.' },
            { criterion: 'Evidence & Data', exemplary: 'Cites exact measurements from the shelter vs. control table.', proficient: 'Mentions general test outcomes.', developing: 'No experimental data referenced.' },
            { criterion: 'Delivery & Clarity', exemplary: 'Clear voice, steady pace, well-organized visual notes.', proficient: 'Understandable delivery with minor hesitation.', developing: 'Hard to follow or unprepared.' }
          ]
        },
        teacherGuide: {
          pacing: 'Recommended 4-5 class sessions: 1 session per article, 1 session for the shelter lab, and 1 session for presentations.',
          prepChecklist: ['Print student workbooks double-sided on A4.', 'Gather thermometers, warm water cups, and recycled insulation materials.', 'Prepare a sample CER response on the board before Article 1.'],
          differentiation: 'Provide sentence starters for emerging writers on CER prompts; challenge advanced students to calculate heat-loss rate per minute.'
        }
      };
    }
    throw new Error('Unexpected mock label: ' + label);
  });

  const propRes = await novelProject.proposeProjects('book-hatchet');
  assert.strictEqual(propRes.proposals.length, 4, 'Should return 4 proposals');
  assert(!/[\u{1F300}-\u{1FAFF}]/u.test(propRes.proposals[0].title), 'Should strip emojis from proposals');

  const job = await novelProject.startGenerateProject('book-hatchet', {
    proposal: propRes.proposals[0],
    config: { gradeBand: 'G6-G8', articleCount: 3, accentColor: '#1E3A5F', includeLab: true, includePresentation: true }
  }, 'teacher-test');

  let finalProject = null;
  for (let i = 0; i < 60; i++) {
    finalProject = await novelProject.getProject(job.id);
    if (finalProject.status === 'ready' || finalProject.status === 'error') break;
    await new Promise(r => setTimeout(r, 50));
  }
  assert.strictEqual(finalProject.status, 'ready', `Expected ready, got ${finalProject.status}: ${finalProject.error}`);
  assert.strictEqual(finalProject.workbook.articles.length, 3, 'Should have 3 articles');
  assert(!/[\u{1F300}-\u{1FAFF}]/u.test(JSON.stringify(finalProject.workbook)), 'Workbook must contain zero emojis');

  const list = await novelProject.listByBook('book-hatchet');
  assert.strictEqual(list.length, 1);

  const updated = await novelProject.updateProject(job.id, { title: 'Boreal Survival Science (Edited)' });
  assert.strictEqual(updated.title, 'Boreal Survival Science (Edited)');

  debriefBooks.getBook = origGetBook;
  console.log('[OK] novelProjectService Stage 1 + Stage 2 + CRUD tests passed');
  return finalProject;
}

async function testRoutesLoad() {
  const routes = require('../src/routes');
  assert.strictEqual(typeof routes, 'function', 'routes.js should export Express router');
  console.log('[OK] src/routes.js loads cleanly');
}

async function testBrowserRendering(projectRecord) {
  const pubDir = path.join(__dirname, '..', 'public');
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml'
  };

  let savedUpdates = 0;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/tools/novel-project') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(pubDir, 'tools', 'novel-project.html')));
    }
    if (u.pathname === '/tools/debrief-books') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(pubDir, 'tools', 'debrief-books.html')));
    }
    if (u.pathname.startsWith('/tools/')) {
      const fp = path.join(pubDir, u.pathname);
      if (fs.existsSync(fp)) {
        res.writeHead(200, { 'Content-Type': mime[path.extname(fp)] || 'application/octet-stream' });
        return res.end(fs.readFileSync(fp));
      }
    }
    if (u.pathname === '/api/debrief/books') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        ok: true,
        books: [{
          id: 'book-hatchet', title: 'Hatchet', author: 'Gary Paulsen', gradeBand: 'G6-G8',
          status: 'ready', isVerified: true, updatedAt: new Date().toISOString()
        }]
      }));
    }
    if (u.pathname === '/api/debrief/books/host-missing') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, count: 0, books: [] }));
    }
    if (u.pathname === '/api/debrief/books/book-hatchet') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        id: 'book-hatchet', title: 'Hatchet', author: 'Gary Paulsen', gradeBand: 'G6-G8',
        status: 'ready', isVerified: true,
        debriefProfile: {
          summary: 'Brian survives in the Canadian wilderness.',
          themes: ['Survival', 'Resilience'],
          characters: [{ name: 'Brian', role: 'Protagonist', traits: ['resourceful'] }],
          plotBeats: [{ label: 'Crash', summary: 'Plane goes down.' }],
          properNouns: ['Brian', 'Canada']
        }
      }));
    }
    if (u.pathname === '/api/debrief/books/book-hatchet/projects') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ projects: [projectRecord] }));
    }
    if (u.pathname === `/api/novel-projects/${projectRecord.id}` && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(projectRecord));
    }
    if (u.pathname === `/api/novel-projects/${projectRecord.id}` && req.method === 'PUT') {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        savedUpdates += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(projectRecord));
      });
      return;
    }
    if (u.pathname === '/api/novel-projects/photos/search') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        ok: true,
        photos: [{
          id: 'swap1',
          url: makeSvgDataUrl('Swapped Photo', '#2D5A4C'),
          thumbUrl: makeSvgDataUrl('Swapped Photo', '#2D5A4C'),
          width: 1400, height: 900,
          attribution: 'Swapped Archive', source: 'wikimedia'
        }]
      }));
    }
    console.error('[mock 404]', req.method, u.pathname);
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    const pageErrors = [];
    page.on('pageerror', e => { console.error('[pageerror]', e.message); pageErrors.push(e.message); });
    page.on('console', m => { if (m.type() === 'error') console.error('[console.error]', m.text()); });
    await page.setViewport({ width: 1280, height: 900 });

    await page.goto(`${baseUrl}/tools/novel-project?bookId=book-hatchet&projectId=${projectRecord.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.workbook-page', { timeout: 10000 });

    const metrics = await page.evaluate(() => {
      const sheets = Array.from(document.querySelectorAll('.workbook-page'));
      const teacherSheets = sheets.filter(s => s.classList.contains('teacher-only'));
      const wlines = Array.from(document.querySelectorAll('.writing-line'));
      const lineHeights = wlines.slice(0, 10).map(el => Math.round(el.getBoundingClientRect().height));
      const overflowBadges = document.querySelectorAll('.overflow-badge').length;
      const bodyText = document.body.innerText || '';
      const hasEmoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(bodyText);
      return {
        sheetCount: sheets.length,
        teacherSheetCount: teacherSheets.length,
        wlineCount: wlines.length,
        lineHeights,
        overflowBadges,
        hasEmoji
      };
    });

    assert.strictEqual(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    assert(metrics.sheetCount >= 14, `Expected >= 14 sheets for 3-article workbook, got ${metrics.sheetCount}`);
    assert(metrics.teacherSheetCount >= 2, `Expected >= 2 teacher-only sheets, got ${metrics.teacherSheetCount}`);
    assert(metrics.wlineCount > 20, `Expected writing lines, got ${metrics.wlineCount}`);
    assert(metrics.lineHeights.every(h => h >= 27 && h <= 31), `Expected ~29px writing lines, got ${metrics.lineHeights}`);
    assert.strictEqual(metrics.hasEmoji, false, 'Rendered workbook must contain zero emojis');
    assert.strictEqual(metrics.overflowBadges, 0, `Expected 0 overflow badges, got ${metrics.overflowBadges}`);

    // Test Quick Edit Mode + Save
    await page.click('#btnEditToggle');
    await page.waitForSelector('#workbookView.edit-mode');
    await page.evaluate(() => {
      const el = document.querySelector('[data-bind="projectTitle"]');
      el.textContent = 'Boreal Survival Science — Verified';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('#btnSaveWorkbook');
    await new Promise(r => setTimeout(r, 250));
    assert(savedUpdates >= 1, 'Expected Save button to PUT updated workbook');

    // Test Swap Photo modal
    await page.evaluate(() => {
      const btn = document.querySelector('.swap-photo-btn');
      if (btn) btn.click();
    });
    await page.waitForSelector('#photoDialog[open]');
    await page.evaluate(() => document.getElementById('btnPhotoSearch').click());
    await page.waitForSelector('#photoCandidates .photo-cand', { timeout: 5000 });
    await page.evaluate(() => document.querySelector('#photoCandidates .photo-cand').click());
    const dialogClosed = await page.evaluate(() => !document.getElementById('photoDialog').open);
    assert.strictEqual(dialogClosed, true, 'Photo dialog should close after selecting candidate');

    // Test Student Print mode hides teacher-only sheets under print media
    await page.emulateMediaType('print');
    await page.evaluate(() => { document.body.classList.add('print-student'); });
    const hiddenTeacherInStudentPrint = await page.evaluate(() => {
      const t = document.querySelector('.workbook-page.teacher-only');
      return t ? getComputedStyle(t).display === 'none' : false;
    });
    assert.strictEqual(hiddenTeacherInStudentPrint, true, 'print-student should hide .teacher-only sheets in print media');

    await page.evaluate(() => { document.body.classList.remove('print-student'); });
    const shownTeacherInFullPrint = await page.evaluate(() => {
      const t = document.querySelector('.workbook-page.teacher-only');
      return t ? getComputedStyle(t).display !== 'none' : false;
    });
    assert.strictEqual(shownTeacherInFullPrint, true, 'Full packet print should show .teacher-only sheets');

    // Verify debrief-books.html entry point
    await page.emulateMediaType('screen');
    await page.goto(`${baseUrl}/tools/debrief-books`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('button[data-project-book="book-hatchet"]', { timeout: 5000 });
    await page.click('tr[data-id="book-hatchet"]');
    await page.waitForSelector('#bookProjectsMount a', { timeout: 5000 });
    const btnEnabled = await page.evaluate(() => !document.getElementById('btnGenProject').disabled);
    assert.strictEqual(btnEnabled, true, 'Generate Project button in detail view should be enabled for ready books');

    console.log(`[OK] Chromium E2E verified (${metrics.sheetCount} A4 pages, 0 overflows, 0 emojis, Quick Edit + Swap Photo + Print modes + Debrief entry point)`);
  } finally {
    await browser.close();
    server.close();
  }
}

(async () => {
  try {
    await testPhotoSearch();
    const project = await testServicePipeline();
    await testRoutesLoad();
    await testBrowserRendering(project);
    console.log('\nALL NOVEL PROJECT WORKBOOK CHECKS PASSED');
    process.exit(0);
  } catch (err) {
    console.error('\nCHECK FAILED:', err);
    process.exit(1);
  } finally {
    try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch (_) {}
  }
})();
