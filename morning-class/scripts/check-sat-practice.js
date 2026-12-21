'use strict';

const assert = require('assert');
const logic = require('../src/services/sat/satExamLogic');
const { heuristicReport, resolvePeriod, movementBetween } = require('../src/services/sat/satLearningService');

const exam = logic.normalizeStructure({ scope: 'full' });
assert.strictEqual(exam.kind, 'exam');
assert.strictEqual(exam.modules.rw2.count, 27);
assert.deepStrictEqual(logic.keysOf(exam), logic.MODULE_KEYS);
assert.deepStrictEqual(logic.stepsOf(exam), logic.STEPS_FULL);
assert.strictEqual(logic.firstOf(exam), 'rw1');
assert.strictEqual(logic.nextOf(exam, 'rw1'), 'rw2');
assert.strictEqual(logic.nextOf(exam, 'rw2'), 'break');
assert.strictEqual(logic.nextOf(exam, 'm2'), 'done');

const mini = logic.normalizeStructure(Object.assign({}, logic.MINI_STRUCTURE, { scope: 'full' }));
assert.strictEqual(mini.kind, 'exam');
assert.strictEqual(mini.modules.m2.count, 8);

const practice = logic.normalizeStructure({
  kind: 'practice',
  band: 'easy',
  scope: 'full',
  untimed: true,
  modules: { rw1: { count: 10 }, m1: { count: 10 } }
});
assert.strictEqual(practice.kind, 'practice');
assert.strictEqual(practice.untimed, true);
assert.strictEqual(practice.modules.rw1.count, 10);
assert.strictEqual(practice.modules.rw1.minutes, 0);
assert.strictEqual(practice.modules.rw2.count, 0);
assert.strictEqual(practice.modules.m2.count, 0);
assert.deepStrictEqual(logic.keysOf(practice), ['rw1', 'm1']);
assert.deepStrictEqual(logic.stepsOf(practice), ['rw1', 'm1']);
assert.strictEqual(logic.nextOf(practice, 'rw1'), 'm1');
assert.strictEqual(logic.nextOf(practice, 'm1'), 'done');
assert.strictEqual(logic.firstOf(practice), 'rw1');

const mathOnly = logic.normalizeStructure({ kind: 'practice', scope: 'math', modules: { m1: { count: 8 } } });
assert.deepStrictEqual(logic.keysOf(mathOnly), ['m1']);
assert.strictEqual(logic.firstOf(mathOnly), 'm1');
assert.ok(mathOnly.modules.m1.minutes >= 8);

const drill = logic.normalizeStructure({ kind: 'drill', scope: 'rw', untimed: true, modules: { rw1: { count: 6 } } });
assert.deepStrictEqual(logic.stepsOf(drill), ['rw1']);
assert.strictEqual(logic.nextOf(drill, 'rw1'), 'done');
assert.strictEqual(logic.studentPracticeTitle('practice', 'easy', 'full', 'assign'), 'Daily practice · Easy · R&W + Math');
assert.strictEqual(logic.studentPracticeTitle('practice', 'hard', 'rw', 'report'), 'Skill practice · Hard · Reading & Writing');
assert.strictEqual(logic.studentPracticeTitle('drill', 'mixed', 'math', 'drill'), 'Wrong-answer drill');
assert.strictEqual(logic.studentPracticeTitle('exam', 'mixed', 'full', 'manual', 'SAT Practice Test 4'), 'SAT Practice Test 4');

const mixEasy = logic.mixForKey('rw1', 'easy', 'practice');
assert.strictEqual(mixEasy.easy, 0.5);
assert.strictEqual(mixEasy.hard, 0.1);
const mixExamM2h = logic.mixForKey('m2h', 'easy', 'exam');
assert.strictEqual(mixExamM2h.hard, 0.5);

const pool = [];
logic.DOMAIN_WEIGHTS.rw.forEach((d, di) => {
  ['easy', 'medium', 'hard'].forEach((diff, fi) => {
    for (let n = 0; n < 8; n++) {
      pool.push({
        id: 'rw-' + di + '-' + diff + '-' + n,
        section: 'rw',
        domain: d[0],
        skill: 'Skill ' + di,
        difficulty: diff
      });
    }
  });
});
logic.DOMAIN_WEIGHTS.math.forEach((d, di) => {
  ['easy', 'medium', 'hard'].forEach((diff) => {
    for (let n = 0; n < 6; n++) {
      pool.push({
        id: 'm-' + di + '-' + diff + '-' + n,
        section: 'math',
        domain: d[0],
        skill: 'Math skill ' + di,
        difficulty: diff
      });
    }
  });
});

const composed = logic.composeModules(pool, practice, logic.keysOf(practice), []);
assert.strictEqual(composed.items.rw1.length, 10);
assert.strictEqual(composed.items.m1.length, 10);
assert.strictEqual(composed.items.rw2e, undefined);

const easyIds = new Set(composed.items.rw1);
const easyQs = pool.filter((q) => easyIds.has(q.id));
const easyN = easyQs.filter((q) => q.difficulty === 'easy').length;
const hardN = easyQs.filter((q) => q.difficulty === 'hard').length;
assert.ok(easyN >= hardN, 'easy band should not prefer hard items');

const examComposed = logic.composeModules(pool, exam, ['rw1', 'rw2e', 'rw2h'], []);
assert.strictEqual(examComposed.items.rw1.length, 27);
assert.strictEqual(examComposed.items.rw2e.length, 27);
assert.strictEqual(examComposed.items.rw2h.length, 27);

const targeted = logic.composeModules(pool, mathOnly, logic.keysOf(mathOnly), [], {
  skills: [{ section: 'math', skill: 'Math skill 0' }]
});
assert.ok(targeted.items.m1.length >= 1);
targeted.items.m1.forEach((id) => {
  const q = pool.find((x) => x.id === id);
  assert.strictEqual(q.section, 'math');
});

const report = heuristicReport({
  asked: 20,
  correct: 10,
  percent: 50,
  skills: [
    { section: 'rw', domain: 'Craft and Structure', skill: 'Words in Context', asked: 8, correct: 2, percent: 25, missRate: 75, easyWrong: 2, hardWrong: 1 },
    { section: 'math', domain: 'Algebra', skill: 'Linear equations', asked: 6, correct: 5, percent: 83, missRate: 17, easyWrong: 0, hardWrong: 1 }
  ],
  domains: []
});
assert.ok(report.headline.indexOf('Words in Context') >= 0);
assert.strictEqual(report.recommendedSkills[0].skill, 'Words in Context');
assert.strictEqual(report.recommendedSkills[0].band, 'easy');
assert.ok(report.weaknesses[0].howToStudy);
assert.ok(report.reportCardComment.indexOf('Words in Context') >= 0);

const period = resolvePeriod({ preset: '14d' }, Date.parse('2026-12-21T03:00:00Z'));
assert.strictEqual(period.toMs - period.fromMs, 14 * 24 * 60 * 60 * 1000);
assert.strictEqual(period.from, '2026-12-08');
assert.strictEqual(period.to, '2026-12-21');
assert.strictEqual(period.compareFromMs, period.fromMs - 14 * 24 * 60 * 60 * 1000);
assert.throws(() => resolvePeriod({ preset: 'custom', from: '2026-12-21', to: '2026-12-01' }));

const moved = movementBetween(
  [{ section: 'math', domain: 'Algebra', skill: 'Linear equations', asked: 6, percent: 83 }],
  [{ section: 'math', domain: 'Algebra', skill: 'Linear equations', asked: 6, percent: 33 }]
);
assert.strictEqual(moved.overcome[0].skill, 'Linear equations');

const recovered = heuristicReport({
  asked: 6,
  correct: 5,
  percent: 83,
  period: { preset: '28d', label: '최근 4주', labelEn: 'the last 4 weeks' },
  skills: [
    { section: 'math', domain: 'Algebra', skill: 'Linear equations', asked: 6, correct: 5, percent: 83, missRate: 17, easyWrong: 0 }
  ],
  previousSkills: [
    { section: 'math', domain: 'Algebra', skill: 'Linear equations', asked: 6, correct: 2, percent: 33, missRate: 67, easyWrong: 2 }
  ],
  snapshot: { sessions: 2, medianSec: 40, rushedWrong: 0, slowItems: 0 }
});
assert.strictEqual(recovered.weaknesses.length, 0);
assert.ok(recovered.movement.overcome.some((s) => s.skill === 'Linear equations'));
assert.ok(recovered.reportCardComment.indexOf('should not be treated as a current weakness') >= 0);

const slow = heuristicReport({
  asked: 8,
  correct: 3,
  percent: 38,
  skills: [{
    section: 'rw', domain: 'Craft and Structure', skill: 'Words in Context',
    asked: 8, correct: 3, percent: 38, missRate: 62, easyWrong: 0,
    slowN: 3, medianSec: 140, rushWrongN: 0, elimHesitateN: 0, markedWrongN: 2, blankN: 0, repeatN: 1
  }]
});
assert.ok(slow.weaknesses[0].diagnosisKo.indexOf('2분') >= 0);
assert.ok(slow.weaknesses[0].howToPracticeKo.indexOf('70%') >= 0);
assert.ok(slow.practicePlan.length >= 2);

console.log('ok sat daily practice logic');
