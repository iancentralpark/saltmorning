'use strict';

/**
 * Phase 1 check: unit 021 student and teacher share an even page count,
 * and no sheet body overflows the A4 frame.
 */
const path = require('path');
const service = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'service'));

(async function main() {
  const sample = require(path.join(__dirname, '..', 'src', 'services', 'grammarTextbook', 'sample-unit-021.json'));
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
  const bad = student.pages.length !== teacher.pages.length
    || student.pages.length % 2 !== 0
    || answer.pages.length % 2 !== 0
    || student.max > 1.5
    || teacher.max > 1.5
    || answer.max > 1.5;
  process.exit(bad ? 1 : 0);
}()).catch((err) => {
  console.error(err);
  process.exit(1);
});
