'use strict';

/**
 * Unit 021 student and teacher share a page count, no sheet overflows,
 * and no page except the last is left mostly blank.
 */
const path = require('path');
const service = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'service'));

(async function main() {
  const sample = JSON.parse(JSON.stringify(require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'sample-unit-021.json'))));
  sample.problems.concept_check[0].question = '밑줄 친 {{target:She}}가 가리키는 말을 고르시오.\n{{blank:명사}}를 확인하시오.\nShe eats them every day.\n① Mina\n② apples';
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
  if (html.includes('오답노트')) throw new Error('clinic page was inserted into the unit');
  if (!html.includes('class="target"') || !html.includes('blank-line')) throw new Error('tokens were not rendered');
  if (!html.includes('수능 맛보기') || !html.includes('기출 원문')) throw new Error('csat source missing');
  if (/관문[^<]{0,24}문항/.test(html)) throw new Error('gate title still shows an item count');
  if (html.includes('⚡')) throw new Error('lightning mark remains');
  if (!html.includes('△') || !html.includes('함께 풀어 보기')) throw new Error('worked examples or triangle missing');
  function sparse(fit, label) {
    fit.pages.forEach((page, index) => {
      const last = index === fit.pages.length - 1;
      if (page.fill < 0.2) throw new Error(label + ' page ' + page.page + ' is blank');
      if (!last && page.fill < 0.62) throw new Error(label + ' page ' + page.page + ' is only ' + page.fill);
    });
  }
  sparse(student, 'student');
  sparse(teacher, 'teacher');
  const bad = student.pages.length !== teacher.pages.length
    || student.max > 1.5
    || teacher.max > 1.5
    || answer.max > 1.5;
  process.exit(bad ? 1 : 0);
}()).catch((err) => {
  console.error(err);
  process.exit(1);
});
