'use strict';

/**
 * Unit 021 student and teacher share an even page count, no sheet overflows,
 * and no content page is more than 30% empty. Check the actual print DOM
 * and Chromium PDF, including the answer notes that precede the key.
 */
const assert = require('node:assert/strict');
const path = require('path');
const service = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'service'));
const { launchChromium } = require('../src/services/chromiumLaunch');
const { inspectPrint, assertFits, verifyPdf } = require('../src/services/grammarTextbook/printCheck');

async function checkEditions(built) {
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    await page.emulateMediaType('print');
    let studentBreaks;
    for (const [edition, { html, fit }] of Object.entries(built.editions)) {
      await page.setContent(html);
      await page.evaluate(() => document.fonts.ready);
      const rendered = { edition, pageCount: fit.pages.length, printedIds: built.printedIds };
      const check = await inspectPrint(page, rendered);
      assertFits(check.fit, edition);
      await page.evaluate(() => {
        for (const fit of document.querySelectorAll('.sheet-fit')) {
          if (Number(getComputedStyle(fit).zoom) < 0.94) throw new Error('excessive type reduction');
          for (const row of [...fit.children].slice(1)) {
            const prev = row.previousElementSibling;
            const gap = row.getBoundingClientRect().top - prev.getBoundingClientRect().bottom;
            const questions = prev.querySelector('.q-item') && row.querySelector('.q-item');
            const floor = row.querySelector('.q-lead') ? 22 : questions ? 28 : 8;
            if (gap + 0.02 < floor) throw new Error('printed gap below floor: ' + gap + '/' + floor);
          }
        }
        for (const line of document.querySelectorAll('.write-line')) {
          if (line.getBoundingClientRect().height + 0.02 < 26) throw new Error('short writing line');
        }
      });
      const breaks = check.sheets.map((sheet) => sheet.items.map((item) => item.id));
      assert.deepEqual(breaks.flat(), built.printedIds);
      if (edition === 'student') studentBreaks = breaks;
      if (edition === 'teacher') assert.deepEqual(breaks, studentBreaks);
      if (edition !== 'answer') {
        const visible = await page.$eval('.csat', (el) => el.innerText.replace(/\s+/g, ' '));
        assert.equal(visible.split('old oak tree').length - 1, 1, 'visible CSAT passage must appear once');
        assert.doesNotMatch(visible, /Volcanoes/);
      }
      const pdf = await page.pdf({ printBackground: true, preferCSSPageSize: true });
      await verifyPdf(pdf, check.sheets, edition);
      if (edition === 'answer') {
        const expected = check.sheets.find((sheet) => sheet.items.length).items[0];
        expected.text += ' 누락된 정답';
        await assert.rejects(verifyPdf(pdf, check.sheets, edition), /정답 누락/);
        await page.$eval('.ans-row', (el) => el.remove());
        await assert.rejects(inspectPrint(page, rendered), /정답/);
      }
    }
  } finally {
    await browser.close();
  }
}

(async function main() {
  const sample = JSON.parse(JSON.stringify(require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'sample-unit-021.json'))));
  // Old archives predate authored blanks. Exercise current explicit slots
  // without demanding automatic redaction of unrelated words or highlights.
  sample.step1_tables[0].rows.forEach((row) => { row[1] = '{{blank:' + row[1] + '}}'; });
  sample.concepts[3].explanation = sample.concepts[3].explanation.replaceAll('{{hl:', '{{blank:');
  sample.worked_examples = [{
    question: '빈칸에 알맞은 말을 고르시오. She (have / has) visited Jeju twice.',
    steps: ['주어 She를 찾는다.', '3인칭 단수가 주어이므로 has를 선택한다.'],
    answer: 'has'
  }];
  sample.common_mistakes = [{
    wrong: 'I have been there yesterday.', correct: 'I went there yesterday.',
    reason: 'yesterday는 과거 시점을 나타낸다.'
  }];
  sample.problems.advanced[7].accepted_answers = ['I have been best friends with her since 2021.', "I've been best friends with her since 2021."];
  sample.problems.advanced[7].grading_criteria = '현재완료의 형태와 since의 쓰임을 모두 확인한다.';
  sample.problems.concept_check[0].question = '밑줄 친 {{target:She}}가 가리키는 말을 고르시오. {{target\n{{blank:명사}}를 확인하시오. {{target：comes}}\nShe eats them every day.\n① Mina\n② apples';
  const oak = sample.problems.csat_preview.passage;
  sample.problems.csat_preview.passage = oak + '\n\nVolcanoes must not appear. ' + oak;
  sample.problems.csat_preview.question = oak + '\n위 글의 밑줄 친 be동사 쓰임에 대한 설명으로 가장 적절한 것을 고르시오.\n① I am often late에서 am은 be동사다.\n② Jisu is not late에서 is not은 줄임이다.\n③ Are they에서 be동사는 they 뒤에 온다.\n④ No, they aren\'t에서 aren\'t는 줄임이다.\n⑤ Her brothers에서 are 대신 is를 쓴다.\n' + oak;
  sample.problems.reserve = [1, 2, 3, 4].map((n) => ({
    id: 'rsv_' + n,
    type: '단답',
    question: '빈칸에 알맞은 말을 쓰시오.\nI have visited Jeju _______.',
    answer: 'twice',
    explanation: '경험의 횟수다.',
    wrong_note_guide: 'twice'
  }));
  const built = await service.buildUnit(sample);
  const student = built.editions.student.fit;
  const teacher = built.editions.teacher.fit;
  const answer = built.editions.answer.fit;
  const report = {
    student: student.pages.length,
    teacher: teacher.pages.length,
    answer: answer.pages.length,
    overflow: {
      student: student.max,
      teacher: teacher.max,
      answer: answer.max
    }
  };
  console.log(JSON.stringify(report));
  const html = built.editions.student.html;
  if (/gate-tracker|통과 기준|q-type|\{\{/.test(html)) throw new Error('student page still shows gates, types, or raw tokens');
  if (html.includes('{{target') || html.includes('Volcanoes')) throw new Error('target token or extra csat passage survived');
  if (!html.includes('<u>She</u>') || !html.includes('<u>comes</u>')) throw new Error('underlines were not rendered');
  if (/[①②③④⑤⑥⑦⑧⑨⑩❶❷❸❹❺☑]/.test(html)) throw new Error('circled or ballot marks remain');
  if (html.includes('오답노트')) throw new Error('clinic page was inserted into the unit');
  if (!html.includes('blank-line') || !html.includes('min-width: 75px') || !html.includes('min-width: 110px')) {
    throw new Error('blanks were not widened');
  }
  if (!html.includes('font-size: 10.5pt') || !html.includes('font-size: 11pt') || !html.includes('line-height: 1.65')) {
    throw new Error('type size was not raised');
  }
  if (!html.includes('--question-gap') || !html.includes('--writing-line-gap') || !html.includes('--section-gap')) {
    throw new Error('question gap floor missing');
  }
  if (!html.includes('margin-top: var(--lead-gap, 22px)')) {
    throw new Error('question gap floor missing');
  }
  const note = html.slice(html.indexOf('class="note-block'), html.indexOf('</section>'));
  if (!note.includes('class="step-table"') || (note.match(/<tr>/g) || []).length < 4) {
    throw new Error('step 1 is not a structured table');
  }
  if ((note.match(/class="blank-line/g) || []).length < 3) throw new Error('step 1 table has too few blanks');
  if (note.includes('class="note-line"')) throw new Error('step 1 fell back to prose');
  html.split('<article class="concept">').slice(1).forEach((chunk, index) => {
    const desc = chunk.slice(0, chunk.indexOf('</article>'));
    const blanks = (desc.match(/class="blank-line/g) || []).length;
    if (blanks < 3) throw new Error('concept ' + (index + 1) + ' has ' + blanks + ' blanks');
  });
  if (!built.editions.teacher.html.includes('class="hl"')) throw new Error('teacher page lost highlighted terms');
  if (!html.includes('수능 맛보기') || !html.includes('기출 변형')) throw new Error('csat source missing');
  if (html.includes('<조건>') || html.includes('조건> 1')) throw new Error('writing prompt still lists conditions');
  if (!html.includes('라는 문장을')) throw new Error('writing prompt was not shortened');
  const csatAt = html.lastIndexOf('class="csat"');
  const lastQ = html.lastIndexOf('class="q-item"');
  if (csatAt >= 0 && lastQ > csatAt) throw new Error('a question is numbered after the csat preview');
  function sparse(fit, label) {
    if (fit.pages.length % 2 !== 0) throw new Error(label + ' page count is odd: ' + fit.pages.length);
    fit.pages.forEach((page) => {
      if (page.fill < 0.70) throw new Error(label + ' page ' + page.page + ' is only ' + page.fill);
    });
  }
  sparse(student, 'student');
  sparse(teacher, 'teacher');
  if (answer.pages.length % 2 !== 0) throw new Error('answer page count is odd: ' + answer.pages.length);
  const { concept_check, basic, advanced, csat_preview } = sample.problems;
  assert.deepEqual(built.printedIds, [...concept_check, ...basic, ...advanced, csat_preview].map((q) => q.id));
  assert.match(built.editions.answer.html, /class="answer-notes"/);
  assert.match(built.editions.answer.html, /class="answer-card"/);
  assert.match(built.editions.answer.html, /인정 답안/);
  assert.match(built.editions.answer.html, /현재완료의 형태와 since의/);
  if (student.pages.length % 2 === 0 && html.includes('UNIT REVIEW')) {
    if (!html.includes('review-table') || !html.includes('선생님 확인') || (html.match(/class="review-check"[\s\S]*?<\/ul>/) || [''])[0].split('<li>').length - 1 !== 3) {
      throw new Error('unit review page is incomplete');
    }
    if ((html.match(/<tr/g) || []).length && (html.slice(html.indexOf('review-table')).match(/<tr/g) || []).length < 11) {
      throw new Error('unit review table is short');
    }
  }
  const csatChunk = html.slice(html.lastIndexOf('<article class="csat"'));
  if (!csatChunk.includes('class="mc-stack"') || !csatChunk.includes('class="choice-num"')) {
    throw new Error('csat choices are not stacked');
  }
  if (/[①②③④⑤]/.test(csatChunk)) throw new Error('csat still uses circled digits');
  if ((csatChunk.match(/class="choice-num"/g) || []).length < 5) throw new Error('csat is missing five choices');
  const writeAt = html.indexOf('나만의 예문');
  const writeEnd = html.indexOf('STEP 03', writeAt);
  const writeChunk = writeAt >= 0 && writeEnd > writeAt ? html.slice(writeAt, writeEnd) : '';
  const promptCount = (writeChunk.match(/class="write-prompt"/g) || []).length;
  const lineCount = (writeChunk.match(/class="write-line"/g) || []).length;
  if (!promptCount || lineCount !== promptCount) throw new Error('write lines ' + lineCount + ' for ' + promptCount + ' prompts');
  assert.equal(student.pages.length, teacher.pages.length);
  for (const fit of [student, teacher, answer]) assert.ok(fit.max <= 1.5);
  await checkEditions(built);
  const oversized = structuredClone(sample);
  oversized.problems.basic[0].question = '다음 예문을 읽으시오.\n' + 'This is a long sentence.\n'.repeat(80);
  await assert.rejects(service.buildUnit(oversized), /A4/);
  sample.problems.basic[0].answer = '';
  await assert.rejects(service.buildUnit(sample), /정답 누락/);
}()).catch((err) => {
  console.error(err);
  process.exit(1);
});
