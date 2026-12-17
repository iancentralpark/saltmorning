'use strict';

const assert = require('assert');
const curriculum = require('../src/services/mathCurriculum');
const mathVerify = require('../src/services/mathVerify');
const service = require('../src/services/mathWorkbookService');
const html = require('../src/services/mathWorkbookHtml');

function checkCurriculum() {
  const chapters = curriculum.listChapters();
  const trig = chapters.filter((c) => c.curriculumId === 'algebra-2' && c.unitTitle === 'Trigonometry');
  assert.strictEqual(trig.length, 4, 'Expected 4 Trigonometry chapters in Algebra 2');
  assert.deepStrictEqual(
    trig.map((c) => c.id),
    ['a2-c09', 'a2-c10', 'a2-c11', 'a2-c12'],
    'Unexpected Trigonometry chapter IDs'
  );
  console.log('OK: Algebra 2 Unit 4 Trigonometry (4 chapters) registered');
}

function checkVerifiers() {
  const cases = [
    { expression: 'rad:150', answer: '5*pi/6', expect: 'verified' },
    { expression: 'deg:5*pi/6', answer: '150', expect: 'verified' },
    { expression: 'coterm:-60', answer: '300', expect: 'verified' },
    { expression: 'ref:210', answer: '30', expect: 'verified' },
    { expression: 'midline:3*sin(2*x)+4', answer: '4', expect: 'verified' },
    { expression: 'amp:-2*cos(3*x)-1', answer: '2', expect: 'verified' },
    { expression: 'period:sin(2*x)', answer: 'pi', expect: 'verified' },
    { expression: 'sin(5*pi/6)', answer: '1/2', expect: 'verified' },
    { expression: 'cos(pi/6)', answer: 'sqrt(3)/2', expect: 'verified' },
    { expression: '3/5', answer: '3/5', expect: 'verified' },
    { expression: 'rad:150', answer: '2*pi/3', expect: 'failed' }
  ];
  cases.forEach((tc) => {
    const res = mathVerify.verifyQuestion({ expression: tc.expression, answer: tc.answer, prompt: 'test' });
    assert.strictEqual(
      res.status,
      tc.expect,
      `Verifier mismatch for ${tc.expression} -> ${tc.answer}: got ${res.status} (${res.reason || ''})`
    );
  });
  console.log('OK: All 11 Trigonometry deterministic verifier checks passed');
}

async function checkProblemSetPipeline() {
  let seq = 0;
  service.setAskForTests(async (prompt) => {
    const m = prompt.match(/exactly\s+(\d+)\s+questions/i) || prompt.match(/Return\s+(\d+)\s+/i);
    const n = m ? Number(m[1]) : 4;
    const questions = [];
    for (let i = 0; i < n; i += 1) {
      seq += 1;
      const deg = [30, 45, 60, 120, 150, 210, 225, 300][seq % 8];
      const radMap = {
        30: 'pi/6', 45: 'pi/4', 60: 'pi/3', 120: '2*pi/3',
        150: '5*pi/6', 210: '7*pi/6', 225: '5*pi/4', 300: '5*pi/3'
      };
      questions.push({
        prompt: `Convert $${deg}^\\circ$ to radians (item ${seq}).`,
        expression: `rad:${deg}`,
        answer: radMap[deg],
        steps: [`Multiply ${deg} by pi/180`, `Simplify to ${radMap[deg]}`],
        mistakes: ['Forgetting to simplify the fraction']
      });
    }
    return { questions };
  });

  const started = await service.startGenerateJob({
    mode: 'problem_set',
    headerStyle: 'worksheet',
    chapterIds: ['a2-c09', 'a2-c10', 'a2-c11'],
    level: 'mixed',
    problemTypes: ['drill', 'multistep', 'word'],
    totalCount: 18,
    language: 'en',
    theme: 'salt'
  }, 'test-teacher');

  let rawJob = await service.getJob(started.jobId, 'test-teacher');
  const deadline = Date.now() + 10000;
  while (rawJob && rawJob.status === 'running' && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 30));
    rawJob = await service.getJob(started.jobId, 'test-teacher');
  }
  const job = service.publicJob(rawJob);
  assert.strictEqual(job.status, 'done', `Expected done, got ${job.status} (${job.error || ''})`);
  assert.strictEqual(job.mode, 'problem_set');
  assert.strictEqual(job.headerStyle, 'worksheet');
  assert.strictEqual(job.questions.length, 18, `Expected 18 questions, got ${job.questions.length}`);
  assert.strictEqual(job.stats.verified, 18, `Expected all 18 verified, got ${job.stats.verified}`);
  assert.ok(!job.stagesDone.some((s) => s.includes('outline') || s.includes('teach')), 'Outline/teach must be skipped in problem_set mode');

  const studentHtml = html.renderWorkbookHtml(rawJob.document, { part: 'student' });
  const answersHtml = html.renderWorkbookHtml(rawJob.document, { part: 'answers' });
  const solutionsHtml = html.renderWorkbookHtml(rawJob.document, { part: 'solutions' });

  assert.ok(studentHtml.includes('class="ws-head"'), 'Worksheet mode should render .ws-head');
  assert.ok(!studentHtml.includes('class="cover"'), 'Worksheet mode must not render full cover');
  assert.ok(!studentHtml.includes('class="teach'), 'Problem set mode must not render teach block');
  assert.ok(studentHtml.includes('>18<') || studentHtml.includes('Score'), 'Worksheet header should show score/total');
  assert.ok(answersHtml.includes('class="ws-head"') && answersHtml.includes('<span class="n">18</span>'), 'Answers should use continuous numbering 1..18');
  assert.ok(solutionsHtml.includes('class="ws-head"') && solutionsHtml.includes('<div class="exhead">18</div>'), 'Solutions should use continuous numbering 1..18');

  const bookHtml = html.renderWorkbookHtml({
    mode: 'problem_set',
    headerStyle: 'book',
    title: 'Trig Problem Set',
    language: 'en',
    theme: 'salt',
    parts: [{ chapter: curriculum.getChapter('a2-c10'), questions: job.questions.slice(0, 4) }]
  }, { part: 'student' });
  assert.ok(bookHtml.includes('<section class="cover') && bookHtml.includes('Problem Set'), 'Book headerStyle should render cover with Problem Set ribbon');

  service.setAskForTests(null);
  console.log('OK: Problem set pipeline + worksheet/book HTML rendering passed (18/18 verified, continuous 1..18)');
}

function checkRoutesLoad() {
  const routes = require('../src/routes');
  assert.ok(routes, 'routes.js should load cleanly');
  console.log('OK: src/routes.js loaded cleanly');
}

(async () => {
  checkCurriculum();
  checkVerifiers();
  await checkProblemSetPipeline();
  checkRoutesLoad();
  console.log('ALL CHECKS PASSED');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
