'use strict';

// Offline regressions: no service, API keys or live providers.
const assert = require('node:assert/strict');
const test = require('node:test');
const {
  sameAnswer, choiceCount, csatReady, normalizeCsat, ruleQa, listProblems, verifyQuestions
} = require('../src/services/grammarTextbook/verification');

const ctx = {
  unit: { kind: 'review', boundary: '수동태 제외', prerequisite: '001~007' },
  monthUnits: [{ code: '001', title: 'be동사' }],
  later: [{ code: '009', title: '과거형' }]
};
const choice = {
  id: 'cc_1', type: '객관식', review_unit: 1,
  question: '빈칸에 알맞은 말을 고르시오.\nMy dog _____ friendly.\n1) is\n2) am\n3) are',
  answer: '1)', explanation: '주어 my dog는 단수다.'
};
const writing = {
  id: 'adv_1', type: '영작', review_unit: 1,
  question: '‘나는 지금 집에 있다.’를 영작하시오.',
  answer: 'I am at home now.', accepted_answers: ["I'm at home now."],
  grading_criteria: '현재형과 시간 표현을 확인한다.', explanation: 'I에는 am을 쓴다.'
};
const abc = {
  id: 'csat_1', source_note: '수능 유형 연습 지문',
  passage: 'My family lives near a park. The park (A) [is / are] quiet. A small pond (B) [has / have] clear water. Many ducks (C) [is / are] on the pond. I watch them every day.',
  question: '다음 글의 (A), (B), (C)에 들어갈 말로 어법상 옳은 것을 고르시오.\n1) is – has – are\n2) is – have – are\n3) are – have – is\n4) are – has – are\n5) is – has – is',
  answer: '1', explanation: 'park와 pond는 단수이고 ducks는 복수다.'
};
const underline = {
  id: 'csat_1', source_note: abc.source_note,
  passage: 'Mr. Yun 1) <u>lives</u> near the sea. He 2) <u>has</u> a small dog. They 3) <u>walks</u> on the beach. The dog 4) <u>likes</u> the waves. It 5) <u>runs</u> into the water.',
  question: '다음 글의 밑줄 친 부분 중 어법상 틀린 것을 고르시오.\n1) lives\n2) has\n3) walks\n4) likes\n5) runs',
  answer: '③', explanation: 'They에는 walk가 필요하다.'
};
function doc(...questions) {
  return { problems: { basic: questions.map((q) => structuredClone(q)) } };
}
function solution(items, answer = '①', issues = []) {
  return { answers: items.map(({ id }) => ({ id, answer })), issues };
}
function rejects(draft, ask, pattern) {
  return assert.rejects(verifyQuestions(draft, ctx, ask), (error) => {
    assert.equal(error.statusCode, 502);
    assert.match(error.message, /검수 실패/);
    assert.match(error.message, pattern);
    return true;
  });
}

test('compare complete answers; normalize only whole choice markers', () => {
  for (const [left, right] of [
    ['1', '1)'], [' ③ ', 3], ['have   studied', 'have studied'], ['I’m here.', "I'm here."]
  ]) assert.ok(sameAnswer(left, right));
  for (const [left, right] of [
    ['', ''], ['1', '1) E'], ['1', '11'], ['1', '1.'], ['①', '① 또는 ②'], ['1. has', '① has'],
    ['I have studied English.', 'have studied'], ['I have studied.', 'I have studied. Extra'],
    ['now here', 'nowhere'], ['a part', 'apart'], ['he’ll', 'hell'], ['re-sign', 'resign'], ['p.p.', 'pp']
  ]) assert.equal(sameAnswer(left, right), false, left + ' ≠ ' + right);
});

test('reject malformed MC lists, allow inline bracket choices and shared Korean directions', () => {
  assert.equal(choiceCount(choice.question), 3);
  assert.equal(choiceCount('무엇인가?\n① red\n② blue\n③ yellow'), 3);
  for (const patch of [
    { question: '알맞은 것을 고르시오.' }, { question: '고르시오.\n1) a\n2) b' },
    { question: choice.question.replace('2) am', '2)') },
    { question: choice.question.replace('2) am', '2) IS') },
    { question: choice.question.replace('2) am', '3) am') },
    { explanation: '정답은 2번이다.' }, { question: choice.question + '\n정답: 1' },
    { answer: '4' }, { answer: '① is' }, { answer: '' }
  ]) assert.ok(ruleQa(doc({ ...choice, ...patch })).length, JSON.stringify(patch));
  const lead = '괄호 안의 표현 중 주어의 인칭과 수에 맞는 올바른 동사를 고르시오.\n';
  const one = { id: 'a', type: '괄호 고르기', question: lead + 'She [is / are] hungry.', answer: 'is' };
  const two = { id: 'b', type: '선택형', question: lead + 'They (is / are) young.', answer: 'are' };
  const three = { id: 'c', type: '단어 배열', question: '단어를 배열하시오.\n[ are / we / here ]', answer: 'We are here.' };
  assert.deepEqual(ruleQa(doc(one, two, three)), []);
  assert.ok(ruleQa(doc({ ...two, answer: 'am' })).length);
  assert.ok(ruleQa(doc({ ...one, question: lead + 'I [am / am] happy.' })).length);
});

test('compare English stems across buckets including reserve, not repeated instructions', () => {
  const { problems } = doc({ id: 'b', question: '주어를 쓰시오.\nMy sister reads a book.', answer: 'My sister' });
  problems.reserve = [{ id: 'r', question: '밑줄 친 단어의 품사를 쓰시오.\nMy sister <u>reads</u> a book.', answer: '동사' }];
  problems.csat_preview = abc;
  assert.deepEqual(listProblems({ problems }).map((q) => q.id), ['b', 'r', 'csat_1']);
  assert.deepEqual(ruleQa({ problems }).map((issue) => issue.id), ['r']);
  const lead = '다음 중 주어 + 동사(S + V)인 문장을 고르시오.\n';
  assert.deepEqual(ruleQa(doc(
    { ...choice, question: lead + '1) Dogs run.\n2) He is tired.\n3) We are ready.' },
    { ...choice, id: 'cc_2', question: lead + '1) Cats jump.\n2) I am happy.\n3) They look sad.' }
  )), []);
});

test('CSAT requires a single English paragraph and five real, matching grammar choices', () => {
  for (const box of [abc, underline, { ...abc, question: abc.question.replace('어법상', '목적격과 목적어의 어법상') }]) {
    assert.ok(csatReady(box));
    assert.ok(csatReady({ csat_preview: box }));
    assert.ok(csatReady({ csatPreview: box }));
  }
  for (const patch of [
    { passage: abc.passage.split('. ').slice(1).join('. ') },
    { passage: abc.passage + ' I like it.'.repeat(4) },
    { passage: abc.passage.replace(' The park', '\n\nThe park') },
    { passage: abc.passage.replace('The park', '공원은') },
    { passage: abc.passage.replace('(B)', '(A)') },
    { passage: abc.passage.replace('[has / have]', 'has') },
    { passage: abc.passage.replace('[is / are]', '[is / is]') },
    { question: abc.question.replace('어법상', '글의 목적에 비추어 어법상') },
    { question: abc.question.replace('어법상', '문맥상') },
    { question: abc.question.replace('어법상', '밑줄 친 부분의 어법상') },
    { question: abc.passage + '\n' + abc.question },
    { question: abc.question.replace('5) is – has – is', '5) is, has, are') },
    { question: abc.question.replace('2) is', '2) was') },
    { question: abc.question.replace('2) is', '3) is') },
    { question: abc.question.split('\n').slice(0, 5).join('\n') },
    { question: abc.question + '\n6) are – has – is' },
    { answer: '' }, { answer: '6' }, { source_note: '2025 수능 기출 변형' }
  ]) assert.equal(csatReady({ ...abc, ...patch }), false, JSON.stringify(patch));
  for (const patch of [
    { question: underline.question.replace('3) walks', '3) walk') },
    { passage: underline.passage.replace('4) ', '') },
    { passage: underline.passage.replace('4) ', '3) ') },
    { passage: underline.passage.replace('<u>lives</u>', 'lives') }
  ]) assert.equal(csatReady({ ...underline, ...patch }), false);
  const circled = {
    ...abc,
    question: abc.question
      .replace('1) ', '① ').replace('2) ', '② ').replace('3) ', '③ ')
      .replace('4) ', '④ ').replace('5) ', '⑤ ').replace(/–/g, '—'),
    answer: '①'
  };
  assert.ok(csatReady(circled));
  assert.match(normalizeCsat(circled).question, /^다음[\s\S]*\n1\) /);
  assert.equal(normalizeCsat(circled).answer, '1');
});

test('blind solve uses scope, reviews teaching and hides every key, rubric and blank token', async () => {
  const draft = doc(writing, {
    id: 'x', question: '빈칸을 채우시오.\nShe {{blank:hidden}} a dog.', answer: 'hidden', explanation: 'hidden'
  });
  draft.concepts = [{ explanation: '시제 개념 설명', examples: [{ en: 'The train is late.', ko: '기차가 늦다.' }] }];
  draft.worked_examples = [{ question: 'Cats (run / runs).', steps: ['주어 확인', '복수형 확인'], answer: 'run' }];
  draft.self_sentence_prompt = { model_answers: ['The bus is early.'] };
  const original = structuredClone(draft);
  const qa = await verifyQuestions(draft, ctx, async (stage, payload) => {
    assert.equal(stage, 'blind');
    assert.equal(payload.items.length, 2);
    for (const q of payload.items) {
      for (const field of ['answer', 'accepted_answers', 'explanation', 'grading_criteria']) assert.ok(!(field in q));
    }
    for (const value of ['수동태 제외', '과거형', '시제 개념 설명', 'The train is late.', 'Cats (run / runs).', 'The bus is early.']) assert.ok(payload.prompt.includes(value));
    for (const value of [writing.answer, ...writing.accepted_answers, writing.explanation, writing.grading_criteria, 'hidden']) {
      assert.ok(!JSON.stringify(payload).includes(value));
    }
    return { answers: [{ id: 'x', answer: 'hidden' }, { id: 'adv_1', answer: 'I’m at home now.' }], issues: [] };
  });
  assert.deepEqual(draft, original);
  assert.equal(qa.gemini_answered, 2);
  assert.equal(qa.gemini_skipped, false);
  assert.equal(qa.gemini_mismatches, 0);
  assert.deepEqual(qa.replaced_ids, []);
});

test('missing, duplicate, skipped, and malformed provider results fail closed', async () => {
  const ok = solution([choice]);
  const issue = { id: choice.id, reason: '오류' };
  for (const reply of [
    null, { ...ok, skipped: true }, { answers: ok.answers }, { issues: [] }, solution([]),
    solution([choice, choice]), solution([{ id: 'unknown' }]), solution([choice], ' '), solution([choice], {}),
    { ...ok, issues: null }, { ...ok, issues: [issue, issue] }, { ...ok, issues: [{ id: choice.id, reason: '' }] },
    { ...ok, issues: [{ id: 'other', reason: 'unknown' }] }, { ...ok, issues: [{ id: 'teaching', reason: '예문 오류' }] }
  ]) await rejects(doc(choice), async () => reply, /Gemini|예문/);
  await rejects(doc(choice), async () => { throw Object.assign(new Error('no key'), { code: 'SKIP_BLIND' }); }, /건너뛸/);
  for (const draft of [doc(), doc(choice, choice), doc({ ...choice, id: '' })]) {
    await rejects(draft, () => assert.fail('must not solve invalid IDs'), /검수할 문항|문항 id/);
  }
});

test('incomplete, no-op and rule-breaking rewrites cannot reach recheck', async () => {
  for (const replacement of [
    [], [choice, choice], [{ ...choice, id: 'unknown' }], [{ id: choice.id }], [choice],
    [{ ...choice, type: '다른 유형', answer: '①', question: '   ' + choice.question, explanation: '해설만 변경' }],
    [{ ...choice, question: '다음 중 고르시오.' }]
  ]) {
    const stages = [];
    await rejects(doc(choice), (stage) => {
      stages.push(stage);
      return stage === 'blind' ? solution([choice], '2') : { items: replacement };
    }, /재작성/);
    assert.deepEqual(stages, ['blind', 'rewrite']);
  }
});

test('a valid-looking replacement cannot duplicate another item or waive a closed answer', async () => {
  const untouched = { ...choice, id: 'cc_2', question: choice.question.replace('dog', 'cat') };
  const draft = doc({ ...choice, accepted_answers: ['2'] }, untouched);
  const stages = [];
  await rejects(draft, (stage, { items }) => {
    stages.push(stage);
    if (stage === 'blind') return { answers: [{ id: choice.id, answer: '2' }, { id: untouched.id, answer: '1' }], issues: [] };
    assert.equal(items.length, 1);
    return { items: [{ ...untouched, id: choice.id }] };
  }, /같은 문장/);
  assert.deepEqual(stages, ['blind', 'rewrite']);
});

test('every mismatch and editorial issue is batched and rechecked, including reserve', async () => {
  const questions = Array.from({ length: 10 }, (_, i) => ({
    ...choice, id: 'q' + i, question: choice.question.replace('My dog', 'Dog number ' + (i + 1))
  }));
  const draft = doc(...questions);
  draft.problems.reserve = [structuredClone(writing)];
  const calls = [];
  const qa = await verifyQuestions(draft, ctx, (stage, { items, prompt }) => {
    calls.push([stage, items.map((q) => q.id)]);
    assert.match(prompt, /수동태 제외/);
    if (stage === 'rewrite') {
      return {
        items: items.map((item) => ({
          ...item, type: '다른 유형', review_unit: 100, question: item.question.replace('Dog', 'Cat')
        })).reverse()
      };
    }
    if (calls.length === 1) {
      const first = solution(items, '2', [{ id: 'q0', reason: '중복 지적' }, { id: 'q9', reason: '발문 오류' }]);
      first.answers[9].answer = '1';
      first.answers[10].answer = writing.answer;
      return first;
    }
    assert.ok(!prompt.includes('발문 오류'));
    assert.ok(items.every((q) => q.question.includes('Cat') && !('answer' in q)));
    return solution(items);
  });
  assert.deepEqual(calls.map(([stage, ids]) => [stage, ids.length]), [['blind', 11], ['rewrite', 8], ['rewrite', 2], ['blind', 10]]);
  assert.equal(qa.gemini_answered, 11);
  assert.equal(qa.gemini_mismatches, 9);
  assert.equal(qa.gemini_issues, 2);
  assert.equal(qa.rule_qa_passed, true);
  assert.deepEqual(qa.replaced_ids, questions.map((q) => q.id));
  assert.deepEqual(qa.rechecked_ids, qa.replaced_ids);
  assert.deepEqual(qa.unresolved_ids, []);
  for (const q of draft.problems.basic) {
    assert.match(q.question, /Cat/);
    assert.equal(q.review_unit, 1);
    assert.equal(q.type, choice.type);
  }
});

test('rule fixes precede solving, include the CSAT passage, and get independent rechecks', async () => {
  const draft = doc(choice);
  draft.problems.csat_preview = { ...abc, passage: abc.passage.replace('(B)', '(D)') };
  const calls = [];
  const qa = await verifyQuestions(draft, ctx, (stage, { items }) => {
    calls.push([stage, ...items.map((q) => q.id)]);
    if (stage === 'rewrite') {
      assert.match(items[0].passage, /\(D\)/);
      return { items: [{ ...abc, source_note: '가짜 기출' }] };
    }
    assert.equal(items.at(-1).passage, abc.passage);
    return solution(items);
  });
  assert.deepEqual(calls, [['rewrite', 'csat_1'], ['blind', 'cc_1', 'csat_1'], ['blind', 'csat_1']]);
  assert.deepEqual(draft.problems.csat_preview, abc);
  assert.equal(qa.rule_qa_initial, 1);
  assert.equal(qa.rule_qa_remaining, 0);
});

test('a replacement cannot carry over notes or a rubric from its old question', async () => {
  const draft = doc({ ...choice, wrong_note_guide: '옛 문항 단서', grading_criteria: '옛 기준' });
  let first = true;
  await verifyQuestions(draft, ctx, (stage, { items }) => {
    if (stage === 'rewrite') return { items: [{ ...choice, question: choice.question.replace('dog', 'cat') }] };
    const answer = first ? '2' : '1';
    first = false;
    return solution(items, answer);
  });
  assert.equal(draft.problems.basic[0].wrong_note_guide, '');
  assert.equal(draft.problems.basic[0].grading_criteria, '');
});

test('recheck accepts only listed writing alternatives; mismatches, gaps or new issues abort', async () => {
  const revised = {
    ...writing, question: '‘나는 지금 학교에 있다.’를 영작하시오.',
    answer: 'I am at school now.', accepted_answers: ["I'm at school now."]
  };
  for (const last of [
    solution([writing], revised.accepted_answers[0]), solution([writing], writing.accepted_answers[0]),
    solution([writing], 'I am at school'), solution([]), solution([writing], revised.answer, [{ id: writing.id, reason: '오류' }])
  ]) {
    let calls = 0;
    const ask = (stage) => {
      calls++;
      if (stage === 'rewrite') return { items: [revised] };
      return calls === 1 ? solution([writing], 'I am at home') : last;
    };
    if (last.answers[0]?.answer === revised.accepted_answers[0]) {
      const draft = doc(writing);
      const qa = await verifyQuestions(draft, ctx, ask);
      assert.equal(qa.gemini_mismatches, 1);
      assert.deepEqual(draft.problems.basic[0], revised);
    } else await rejects(doc(writing), ask, /Gemini/);
    assert.equal(calls, 3, 'no edits after final verification');
  }
});
