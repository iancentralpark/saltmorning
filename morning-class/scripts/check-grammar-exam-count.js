'use strict';

const assert = require('assert');
const clinic = require('../src/services/grammarClinicService');

function item(unitId, type) {
  return {
    id: 'qi_test',
    unitId,
    questionType: type,
    difficulty: 'MEDIUM',
    instruction: '다음 중 어법상 <u>옳은</u> 문장은?',
    contextBox: {
      type: 'SENTENCE_LIST',
      content: [
        'ⓐ It is important to learn English.',
        'ⓑ This is easy to solve this problem.',
        'ⓒ It is fun to play soccer.',
        'ⓓ It is not safe to swim here.',
        'ⓔ It is kind of you to help me.'
      ]
    },
    choices: [1, 2, 3, 4, 5].map((n) => ({
      number: n,
      text: n === 4 ? 'ⓐ, ⓒ' : '보기 ' + n,
      isCorrect: n === 4
    })),
    answer: { correctChoiceNumbers: [4] },
    explanation: '가주어 it과 to부정사 자리를 확인한다.'
  };
}

assert.strictEqual(
  clinic.fillQuestionType('PASSAGE_UNDERLINE_ERROR', 0),
  'PASSAGE_UNDERLINE_ERROR'
);
assert.strictEqual(
  clinic.fillQuestionType('PASSAGE_UNDERLINE_ERROR', 1),
  'SENTENCE_AUTHENTICITY_SINGLE'
);
assert.strictEqual(
  clinic.fillQuestionType('PASSAGE_UNDERLINE_ERROR', 2),
  'BLANK_COMPLETION'
);

const multi = item('M2_TO_INF_DUMMY_IT', 'SENTENCE_AUTHENTICITY_MULTIPLE');
clinic.salvageItem(multi);
assert.strictEqual(multi.questionType, 'SENTENCE_AUTHENTICITY_COMBINED');
const units = clinic.getUnitsByIds(['M2_TO_INF_DUMMY_IT']);
const unitMap = {};
units.forEach((u) => { unitMap[u.unitId] = u; });
assert.strictEqual(clinic.validateItem(multi, unitMap).ok, true);

const singleKey = item('M2_TO_INF_DUMMY_IT', 'SENTENCE_AUTHENTICITY_MULTIPLE');
singleKey.choices[3].text = 'It is important to learn English.';
clinic.salvageItem(singleKey);
assert.strictEqual(singleKey.questionType, 'SENTENCE_AUTHENTICITY_MULTIPLE');
assert.strictEqual(clinic.validateItem(singleKey, unitMap).ok, false);

(async () => {
  const count = 30;
  const typePlan = [];
  const unitPlan = [];
  for (let i = 0; i < count; i++) {
    typePlan.push(i % 3 === 0 ? 'PASSAGE_UNDERLINE_ERROR' : 'SENTENCE_AUTHENTICITY_SINGLE');
    unitPlan.push('M2_TO_INF_DUMMY_IT');
  }
  const itemsByIndex = new Array(count);
  for (let i = 0; i < count; i++) {
    if (typePlan[i] === 'SENTENCE_AUTHENTICITY_SINGLE') {
      itemsByIndex[i] = item('M2_TO_INF_DUMMY_IT', 'SENTENCE_AUTHENTICITY_SINGLE');
    }
  }
  const calls = [];
  const notes = await clinic.fillMissingSlots({
    itemsByIndex,
    typePlan,
    unitPlan,
    count,
    parallel: 4,
    maxAttempts: 3,
    makeItem: async (slot) => {
      calls.push(slot.questionType + ':' + slot.attempt);
      if (slot.questionType === 'PASSAGE_UNDERLINE_ERROR') {
        return { ok: false, warnings: ['passage_too_short'] };
      }
      return { ok: true, item: item(slot.unitId, slot.questionType), warnings: [] };
    }
  });
  assert.strictEqual(itemsByIndex.filter(Boolean).length, 30);
  assert.ok(calls.some((c) => c === 'PASSAGE_UNDERLINE_ERROR:0'));
  assert.ok(calls.some((c) => c === 'SENTENCE_AUTHENTICITY_SINGLE:1'));
  assert.ok(notes.some((n) => n.soft && n.warnings.indexOf('type_fallback') !== -1));

  const asked = 25;
  const short = new Array(asked);
  for (let i = 0; i < 20; i++) short[i] = item('M2_TO_INF_DUMMY_IT', 'SENTENCE_AUTHENTICITY_SINGLE');
  await clinic.fillMissingSlots({
    itemsByIndex: short,
    typePlan: new Array(asked).fill('SENTENCE_AUTHENTICITY_SINGLE'),
    unitPlan: new Array(asked).fill('M2_TO_INF_DUMMY_IT'),
    count: asked,
    parallel: 3,
    maxAttempts: 2,
    makeItem: async (slot) => ({ ok: true, item: item(slot.unitId, slot.questionType), warnings: [] })
  });
  assert.strictEqual(short.filter(Boolean).length, 25);
  console.log('grammar exam count ok');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
