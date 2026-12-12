'use strict';

/**
 * Unit 021 student and teacher share an even page count, no sheet overflows,
 * and no content page is more than 30% empty. A final blank leaf is allowed.
 */
const path = require('path');
const service = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'service'));

(async function main() {
  const sample = JSON.parse(JSON.stringify(require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'sample-unit-021.json'))));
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
  if (html.includes('{{target') || html.includes('Volcanoes and chemistry')) throw new Error('target token or extra csat passage survived');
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
  const qCount = (html.match(/class="q-item/g) || []).length;
  if (qCount < 26) throw new Error('printed only ' + qCount + ' questions');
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
  if ((csatChunk.split('old oak tree').length - 1) !== 1) throw new Error('csat passage is not a single copy');
  if ((csatChunk.match(/class="choice-num"/g) || []).length < 5) throw new Error('csat is missing five choices');
  const writeAt = html.indexOf('나만의 예문');
  const writeEnd = html.indexOf('STEP 03', writeAt);
  const writeChunk = writeAt >= 0 && writeEnd > writeAt ? html.slice(writeAt, writeEnd) : '';
  const promptCount = (writeChunk.match(/class="write-prompt"/g) || []).length;
  const lineCount = (writeChunk.match(/class="write-line"/g) || []).length;
  if (!promptCount || lineCount !== promptCount) throw new Error('write lines ' + lineCount + ' for ' + promptCount + ' prompts');
  const bad = student.pages.length !== teacher.pages.length
    || student.max > 1.5
    || teacher.max > 1.5
    || answer.max > 1.5;
  process.exit(bad ? 1 : 0);
}()).catch((err) => {
  console.error(err);
  process.exit(1);
});
