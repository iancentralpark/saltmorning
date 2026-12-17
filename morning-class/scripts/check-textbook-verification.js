'use strict';

// Offline regressions: no service, API keys or live providers.
const assert = require('node:assert/strict');
const test = require('node:test');
const {
  sameAnswer, choiceCount, csatReady, csatFault, normalizeCsat, ruleQa, listProblems, verifyQuestions,
  isWriting, fixChoiceBrackets, restoreBracketWord, referenceBoxFault, doubleAskFault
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
  draft.self_sentence_prompt = { model_answers: ['The bus is early.'] };
  const original = structuredClone(draft);
  const qa = await verifyQuestions(draft, ctx, async (stage, payload) => {
    assert.equal(stage, 'blind');
    assert.equal(payload.items.length, 2);
    for (const q of payload.items) {
      for (const field of ['answer', 'accepted_answers', 'explanation', 'grading_criteria']) assert.ok(!(field in q));
    }
    for (const value of ['수동태 제외', '과거형', '시제 개념 설명', 'The train is late.', 'The bus is early.']) assert.ok(payload.prompt.includes(value));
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

test('ruleQa blocks >=75% token-similar English stems and answer sentences within a unit', () => {
  const twinAnswer = ruleQa(doc(
    { id: 'bs_1', type: '영작', question: "'그는 학교에서 영어를 공부한다.'를 영작하시오.", answer: 'He studies English at school.', explanation: '3인칭 단수' },
    { id: 'bs_2', type: '단어 배열', question: "다음 단어를 배열하시오.\n[ school / studies / at / He / English ]", answer: 'He studies English at school.', explanation: '어순' }
  ));
  assert.ok(twinAnswer.some((i) => i.id === 'bs_2' && /중복/.test(i.reason)), JSON.stringify(twinAnswer));

  const twinStem = ruleQa(doc(
    { id: 'bs_1', type: '단답', question: '동사를 찾으시오.\nThe boy runs very fast.', answer: 'runs', explanation: '동사' },
    { id: 'bs_2', type: '빈칸', question: '빈칸을 채우시오.\nThe boy _____ very fast.', answer: 'runs', explanation: '3인칭 단수' }
  ));
  assert.ok(twinStem.some((i) => i.id === 'bs_2' && /중복/.test(i.reason)), JSON.stringify(twinStem));

  const shortYesNo = ruleQa(doc(
    { id: 'cc_1', type: '단답', question: '긍정으로 대답하시오.\nAre you a student?', answer: 'Yes, I am.', explanation: 'be동사' },
    { id: 'cc_2', type: '단답', question: '긍정으로 대답하시오.\nAre you ready now?', answer: 'Yes, I am.', explanation: 'be동사' }
  ));
  assert.equal(shortYesNo.length, 0, JSON.stringify(shortYesNo));
});

test('blind solve prompt includes prompt-option mismatch, CSAT topic fit, and ambiguity checks', async () => {
  let seenPrompt = '';
  await verifyQuestions(doc(choice), ctx, async (stage, payload) => {
    seenPrompt = payload.prompt;
    return solution([choice]);
  });
  assert.match(seenPrompt, /발문-보기 불일치 적발/);
  assert.match(seenPrompt, /수능 맛보기 단원 핵심 적중 검사/);
  assert.match(seenPrompt, /답안 모호성 적발/);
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

test('malformed rewrite responses abort immediately; persistent no-ops and rule faults exhaust their budget', async () => {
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
    const repairable = replacement.length === 1 && replacement[0].id === choice.id && !!replacement[0].question;
    assert.deepEqual(stages, ['blind', ...Array(repairable ? 3 : 1).fill('rewrite')]);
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
  assert.deepEqual(stages, ['blind', 'rewrite', 'rewrite', 'rewrite']);
  assert.deepEqual(draft, doc({ ...choice, accepted_answers: ['2'] }, untouched));
});

test('every mismatch and editorial issue is batched and rechecked, including reserve', async () => {
  const subjects = ['My dog', 'Our rabbit', 'His turtle', 'Her parrot', 'That pony', 'This kitten', 'A small fox', 'The young deer', 'Your hamster', 'Their puppy'];
  const actions = ['fast.', 'quietly.', 'outside.', 'at dawn.', 'by noon.', 'in class.', 'near home.', 'at night.', 'with joy.', 'on time.'];
  const questions = subjects.map((subj, i) => ({
    ...choice, id: 'q' + i, question: choice.question.replace('My dog', subj).replace('fast.', actions[i])
  }));
  const draft = doc(...questions);
  draft.problems.reserve = [structuredClone(writing)];
  const calls = [];
  let rewritten = false;
  const qa = await verifyQuestions(draft, ctx, (stage, { items, prompt }) => {
    calls.push([stage, items.map((q) => q.id)]);
    assert.match(prompt, /수동태 제외/);
    if (stage === 'rewrite') {
      rewritten = true;
      return {
        items: items.map((item) => ({
          ...item, type: '다른 유형', review_unit: 100, question: item.question.replace('빈칸에', '문장의 빈칸에')
        })).reverse()
      };
    }
    if (!rewritten) {
      const first = solution(items, '2');
      const issues = [];
      for (const row of first.answers) {
        if (row.id === 'q9') row.answer = '1';
        if (row.id === writing.id) row.answer = writing.answer;
      }
      if (items.some((q) => q.id === 'q0')) issues.push({ id: 'q0', reason: '중복 지적' });
      if (items.some((q) => q.id === 'q9')) issues.push({ id: 'q9', reason: '발문 오류' });
      first.issues = issues;
      return first;
    }
    assert.ok(!prompt.includes('발문 오류'));
    assert.ok(items.every((q) => q.question.includes('문장의 빈칸에') && !('answer' in q)));
    return solution(items);
  });
  assert.deepEqual(calls.map(([stage, ids]) => [stage, ids.length]), [
    ['blind', 8], ['blind', 3], ['rewrite', 8], ['rewrite', 2], ['blind', 8], ['blind', 2]
  ]);
  assert.equal(qa.gemini_answered, 11);
  assert.equal(qa.gemini_mismatches, 9);
  assert.equal(qa.gemini_issues, 2);
  assert.equal(qa.rule_qa_passed, true);
  assert.deepEqual(qa.replaced_ids, questions.map((q) => q.id));
  assert.deepEqual(qa.rechecked_ids, qa.replaced_ids);
  assert.deepEqual(qa.unresolved_ids, []);
  for (const q of draft.problems.basic) {
    assert.match(q.question, /문장의 빈칸에/);
    assert.equal(q.review_unit, 1);
    assert.equal(q.type, choice.type);
  }
});

test('a blind solve batch retries once when Gemini omits an answer id', async () => {
  const questions = Array.from({ length: 3 }, (_, i) => ({
    ...choice,
    id: 'rsv_' + (i + 1),
    question: choice.question.replace('My dog', 'Dog ' + (i + 1))
  }));
  const draft = doc(...questions);
  const calls = [];
  const qa = await verifyQuestions(draft, ctx, (stage, { items, prompt }) => {
    assert.equal(stage, 'blind');
    calls.push(prompt);
    if (calls.length === 1) {
      return { answers: items.slice(0, -1).map(({ id }) => ({ id, answer: '1)' })), issues: [] };
    }
    assert.match(prompt, /빠진 id: rsv_3/);
    return solution(items);
  });
  assert.equal(calls.length, 2);
  assert.equal(qa.gemini_answered, 3);
  assert.equal(qa.gemini_mismatches, 0);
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

test('recheck accepts only listed writing alternatives; invalid blind envelopes abort without retries', async () => {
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
    } else await rejects(doc(writing), ask, /Gemini|재작성/);
    const clean = last.answers[0]?.answer === revised.accepted_answers[0];
    // Empty answer arrays now get one blind retry before failing closed.
    assert.equal(calls, clean ? 3 : (!last.answers.length ? 4 : 5));
  }
});

test('re-repair only unresolved IDs, carry feedback to the writer, and blind-check every final version', async () => {
  const ids = ['untouched', 'passes', 'underline', 'noop', 'mismatch'];
  const draft = doc(...ids.map(id => ({
    ...choice, id, question: choice.question.replace('My dog', `My ${id} dog`)
  })));
  const original = structuredClone(draft);
  const attempts = new Map();
  const calls = [];
  const qa = await verifyQuestions(draft, ctx, (stage, { items, prompt }) => {
    calls.push([stage, items.map(q => q.id)]);
    if (stage === 'blind') {
      for (const q of items) {
        assert.ok(!('answer' in q) && !('reason' in q) && !('issues' in q));
        assert.ok(!q.question.includes('밑줄') || q.question.includes('<u>'));
      }
      assert.ok(!prompt.includes('WRITER_ONLY'));
      const needsSecondSolve = attempts.get('mismatch') === 1;
      const answers = items.map(({ id }) => {
        const mismatch = (id !== 'untouched' && !attempts.has(id)) || (id === 'mismatch' && needsSecondSolve);
        return { id, answer: mismatch ? '2' : '1' };
      });
      return { answers, issues: needsSecondSolve ? [{ id: 'mismatch', reason: 'WRITER_ONLY: ambiguous subject' }] : [] };
    }
    return { items: items.map(q => {
      const n = (attempts.get(q.id) || 0) + 1;
      attempts.set(q.id, n);
      if (n === 1 && q.id === 'noop') return q;
      if (q.id === 'underline') {
        if (n === 2) assert.match(q.reason, /밑줄/);
        const stimulus = n === 1 ? 'The hungry dog' : '<u>The hungry dog</u>';
        return { ...q, question: `밑줄 친 주어에 알맞은 동사를 고르시오.\n${stimulus} _____ friendly.\n1) is\n2) am\n3) are` };
      }
      if (n === 2 && q.id === 'noop') assert.match(q.reason, /바뀌지|변경|동일/);
      if (n === 2 && q.id === 'mismatch') assert.match(q.reason, /WRITER_ONLY/);
      return { ...q, question: q.question.replace('dog', 'little dog'), explanation: 'WRITER_ONLY: 단수형을 쓴다.' };
    }).reverse() };
  });
  assert.deepEqual(calls, [
    ['blind', ids], ['rewrite', ids.slice(1)], ['rewrite', ['underline', 'noop']],
    ['blind', ids.slice(1)], ['rewrite', ['mismatch']], ['blind', ['mismatch']]
  ]);
  assert.deepEqual(ruleQa(draft), []);
  assert.deepEqual(draft.problems.basic[0], original.problems.basic[0]);
  assert.deepEqual(qa.rechecked_ids, ids.slice(1));
  assert.deepEqual(new Set(qa.replaced_ids), new Set(ids.slice(1)));
  assert.deepEqual(qa.unresolved_ids, []);
});

test('one per-item budget covers initial rule repairs, first blind solve and subsequent rechecks', async () => {
  const draft = doc({ ...choice, question: choice.question.replace('빈칸에', '밑줄에') });
  const original = structuredClone(draft);
  const calls = [];
  await assert.rejects(verifyQuestions(draft, ctx, (stage, { items }) => {
    calls.push(stage);
    if (stage === 'blind') return solution(items, '2');
    return { items: items.map(q => ({ ...q, question: q.question.replace('밑줄에', '빈칸에').replace('dog', 'small dog') })) };
  }), err => err.statusCode === 502 && err.unresolved_ids.join() === choice.id && /정답 불일치/.test(err.message));
  assert.deepEqual(calls, ['rewrite', 'blind', 'rewrite', 'blind', 'rewrite', 'blind']);
  assert.deepEqual(draft, original, 'never expose unpublished partial repairs');
});

test('reject a malformed CSAT replacement and blind-solve only the corrected passage', async () => {
  const draft = doc(choice);
  draft.problems.csat_preview = structuredClone(abc);
  const calls = [];
  const qa = await verifyQuestions(draft, ctx, (stage, { items }) => {
    calls.push([stage, ...items.map(q => q.id)]);
    if (calls.length === 1) return solution(items, '1', [{ id: abc.id, reason: '지문을 명확히 하시오.' }]);
    if (calls.length === 2) return { items: [{ ...underline, passage: underline.passage.replace('<u>walks</u>', 'walks') }] };
    if (stage === 'rewrite') {
      assert.match(items[0].reason, /밑줄/);
      return { items: [underline] };
    }
    assert.equal(items[0].passage, normalizeCsat(underline).passage);
    return solution(items, '3');
  });
  assert.deepEqual(calls, [['blind', choice.id, abc.id], ['rewrite', abc.id], ['rewrite', abc.id], ['blind', abc.id]]);
  assert.equal(qa.gemini_mismatches, 0);
  assert.equal(qa.gemini_issues, 1);
  assert.deepEqual(qa.rechecked_ids, [abc.id]);
  assert.equal(csatReady(draft.problems.csat_preview), true);
});

test('a later editorial issue alone requires another material rewrite and an error-free blind solve', async () => {
  const draft = doc(choice);
  const calls = [];
  const qa = await verifyQuestions(draft, ctx, (stage, { items }) => {
    calls.push(stage);
    if (stage === 'rewrite') {
      if (calls.length === 4) assert.match(items[0].reason, /두 가지 해석/);
      const subject = calls.length === 2 ? 'The brown dog' : 'This puppy';
      return { items: [{ ...choice, question: choice.question.replace('My dog', subject) }] };
    }
    if (calls.length === 1) return solution(items, '2');
    return solution(items, '1', calls.length === 3 ? [{ id: choice.id, reason: '두 가지 해석이 가능합니다.' }] : []);
  });
  assert.deepEqual(calls, ['blind', 'rewrite', 'blind', 'rewrite', 'blind']);
  assert.deepEqual(qa.rechecked_ids, [choice.id]);
  assert.match(draft.problems.basic[0].question, /This puppy/);
});

const reviewDoc = (...questions) => ({
  unit_number: 8, unit_kind: 'review',
  problems: { basic: questions.map((q) => structuredClone(q)) }
});

test('a <보기> mention needs a real box, and a question never asks twice', () => {
  assert.match(referenceBoxFault('다음 <보기>를 읽고 알맞은 것을 고르시오.\nShe ___ happy.\n1) is\n2) are\n3) am'), /<보기> 박스가 없습니다/);
  assert.match(referenceBoxFault('다음 <보기>를 보고 답하시오.\n<보기>\n'), /내용이 없습니다/);
  assert.equal(referenceBoxFault('<보기>의 문장을 고치시오.\n<보기>\nShe go to school.\nShe ___ to school.'), '');
  assert.equal(referenceBoxFault('<보기> She goes to school.\n위 문장을 부정문으로 바꾸시오.'), '');
  assert.equal(referenceBoxFault('다음 중 알맞은 것은?\n1) is\n2) are\n3) am'), '');
  assert.ok(doubleAskFault('다음 중 어법상 알맞은 것은? 고르시오.'));
  assert.ok(doubleAskFault('빈칸에 알맞은 말은?\n고르시오.'));
  assert.ok(doubleAskFault('다음 문장은 무엇을 뜻할까? 알맞은 것을 쓰시오.'));
  assert.equal(doubleAskFault('다음 중 알맞은 것은?\n1) is\n2) are\n3) am'), '');
  assert.equal(doubleAskFault("'Are you a student?'를 영어로 쓰시오."), '');
  assert.equal(doubleAskFault('빈칸에 알맞은 말을 고르시오.\nShe ___ kind.'), '');
  const flagged = ruleQa(doc({ ...choice, id: 'bad_1', question: '다음 <보기>를 참고하여 고르시오.\nMy dog _____ friendly.\n1) is\n2) am\n3) are' }));
  assert.ok(flagged.some((i) => /<보기> 박스가 없습니다/.test(i.reason)));
  const twice = ruleQa(doc({ ...choice, id: 'bad_2', question: '다음 중 알맞은 것은? 고르시오.\nMy dog _____ friendly.\n1) is\n2) am\n3) are' }));
  assert.ok(twice.some((i) => /이중 발문/.test(i.reason)));
});

test('mismatched choice brackets are repaired and underline labels become circled digits', () => {
  assert.equal(fixChoiceBrackets('She (is / are] kind. He [go / goes) home.'), 'She [is / are] kind. He [go / goes] home.');
  assert.equal(fixChoiceBrackets('Plain (aside) and [list] stay.'), 'Plain (aside) and [list] stay.');
  const box = normalizeCsat(underline);
  assert.match(box.passage, /Mr\. Yun ①<u>lives<\/u> near the sea\./);
  assert.match(box.passage, /It ⑤<u>runs<\/u> into/);
  assert.equal(csatReady(box), true);
  const broken = normalizeCsat({ ...abc, passage: abc.passage.replace('[is / are] quiet', '(is / are] quiet') });
  assert.match(broken.passage, /\(A\) \[is \/ are\] quiet/);
  assert.equal(csatReady(broken), true);
  assert.ok(ruleQa(doc({ ...choice, id: 'br', question: 'She (is / are] kind. 알맞은 것을 고르시오.\n1) is\n2) am\n3) are' }))
    .some((i) => /짝이 맞지 않습니다/.test(i.reason)));
});

test('unit 5 accepts a sentence-component CSAT question', () => {
  const component = {
    id: 'csat_1', source_note: abc.source_note,
    passage: 'Mina ①<u>likes</u> apples. Her brother ②<u>is</u> ③<u>tall</u>. They ④<u>eat</u> lunch ⑤<u>at noon</u>. We walk home after school. It is a sunny day. The sky is blue.',
    question: '다음 글의 밑줄 친 부분 중 문장 성분이 나머지와 다른 것은?\n1) likes\n2) is\n3) tall\n4) eat\n5) at noon',
    answer: '5', explanation: 'at noon은 수식어(M)이고 나머지는 동사(V) 또는 보어(C)다.'
  };
  assert.equal(csatFault(normalizeCsat(component)), '');
  const complement = { ...component, question: component.question.replace('문장 성분이 나머지와 다른 것은', '보어(C)인 것은'), answer: '3' };
  assert.equal(csatFault(normalizeCsat(complement)), '');
  const reading = { ...component, question: component.question.replace('문장 성분이 나머지와 다른 것은', '글의 주제로 알맞은 것은') };
  assert.match(csatFault(normalizeCsat(reading)), /어법/);
});

test('writing items are detected by type and stay on one printed line', () => {
  assert.equal(isWriting({ type: '영작', question: '영작하시오.' }, 0), true);
  assert.equal(isWriting({ type: '단어 배열', question: '배열하시오.' }, 0), true);
  assert.equal(isWriting({ type: '오류 수정', question: '고치시오.' }, 0), true);
  assert.equal(isWriting({ type: '서술형', question: '쓰시오.' }, 0), true);
  assert.equal(isWriting({ type: '객관식', question: '고르시오.' }, 3), false);
  assert.equal(isWriting({ type: '단답', question: '서술어를 쓰시오.' }, 0), false);
  const long = { ...writing, id: 'adv_9', answer: 'I am at home now and I am doing my English homework with my younger brother in our room before dinner every day.' };
  assert.ok(ruleQa(doc(long)).some((i) => /한 줄 필기선/.test(i.reason)));
  assert.deepEqual(ruleQa(doc(writing)), []);
  assert.equal(restoreBracketWord('다음 문장의 ( ) 안에서 알맞은 것을 고르시오.'), '다음 문장의 괄호 안에서 알맞은 것을 고르시오.');
  assert.equal(restoreBracketWord('다음 문장의 [ ] 속에서 고르시오.'), '다음 문장의 괄호 속에서 고르시오.');
  assert.equal(restoreBracketWord('빈칸 ( )에 알맞은 말을 쓰시오.'), '빈칸 ( )에 알맞은 말을 쓰시오.');
});

test('volume 1 scope guards reject past tense, 4형식 and form names', () => {
  const unit = (n, q) => ({ unit_number: n, problems: { basic: [{ ...writing, id: 'adv_1', ...q }] } });
  assert.ok(ruleQa(unit(8, { question: '다음 문장을 영작하시오.\nShe gave me a book.', answer: 'She gave me a book.' })).length);
  assert.ok(ruleQa(unit(8, { question: '‘나는 어제 학교에 갔다.’를 영작하시오.', answer: 'I went to school yesterday.' })).length);
  assert.ok(ruleQa(unit(5, { question: '다음 문장의 형식을 쓰시오. (3형식)', answer: '3형식' })).length);
  assert.deepEqual(ruleQa(unit(5, { question: '밑줄 친 부분의 문장 성분을 쓰시오.\nMina likes <u>apples</u>.', answer: 'O' })), []);
  assert.deepEqual(ruleQa(unit(21, { question: '‘나는 어제 학교에 갔다.’를 영작하시오.', answer: 'I went to school yesterday.' })), []);
});

test('review items declare source_unit and the solver classifies independently', async () => {
  const item = (id, extra) => ({ ...choice, id, ...extra });
  assert.ok(ruleQa(reviewDoc(item('cc_1', {}))).some((i) => /source_unit/.test(i.reason)));
  assert.ok(ruleQa(reviewDoc(item('cc_1', { source_unit: 9 }))).some((i) => /source_unit/.test(i.reason)));
  assert.ok(ruleQa(reviewDoc(item('cc_1', { source_unit: 2, review_unit: 1 }))).some((i) => /계획 1강/.test(i.reason)));
  assert.deepEqual(ruleQa(reviewDoc(item('cc_1', { source_unit: 1, review_unit: 1 }))), []);

  const draft = reviewDoc(item('cc_1', { source_unit: 1, review_unit: 1 }));
  const calls = [];
  const qa = await verifyQuestions(draft, ctx, (stage, payload) => {
    calls.push(stage);
    if (stage === 'blind') {
      for (const q of payload.items) {
        assert.ok(!('source_unit' in q) && !('review_unit' in q), 'solver must not see the declared unit');
      }
      assert.match(payload.prompt, /source_unit/);
      const answer = { id: 'cc_1', answer: '1)' };
      return { issues: [], answers: [calls.length === 1 ? { ...answer, source_unit: 4 } : { ...answer, source_unit: 1 }] };
    }
    return { items: [{ ...draft.problems.basic[0], question: choice.question.replace('My dog', 'Our dog') }] };
  });
  assert.deepEqual(calls, ['blind', 'rewrite', 'blind']);
  assert.equal(draft.problems.basic[0].source_unit, 1, 'a rewrite never changes the declared unit');
  assert.equal(qa.source_unit_reclassified, 1);
  assert.equal(qa.source_unit_checked, 1);
});

test('a replacement is not held to the solver reclassifying its source_unit', async () => {
  const draft = reviewDoc({ ...choice, id: 'cc_1', source_unit: 1, review_unit: 1 });
  const calls = [];
  const qa = await verifyQuestions(draft, ctx, (stage, payload) => {
    calls.push(stage);
    if (stage === 'blind') return { issues: [], answers: [{ id: 'cc_1', answer: '1)', source_unit: 4 }] };
    return { items: [{ ...draft.problems.basic[0], question: choice.question.replace('My dog', 'Our dog') }] };
  });
  assert.deepEqual(calls, ['blind', 'rewrite', 'blind']);
  assert.equal(draft.problems.basic[0].source_unit, 1);
  assert.equal(qa.source_unit_reclassified, 1);
});

test('choice-bracket and answer-line checks ignore parentheses and blanks inside the stem', () => {
  const component = {
    ...choice, id: 'cc_6', type: '괄호 선택', review_unit: 1,
    question: '밑줄 친 부분의 문장성분으로 알맞은 것을 고르시오.\nThe girl is <u>my cousin</u>.\n밑줄 친 부분은 [ 목적어(O) / 보어(C) / 수식어(M) ]이다.',
    answer: '보어(C)'
  };
  assert.equal(ruleQa(doc(component)).some((i) => /짝이 맞지 않습니다/.test(i.reason)), false);
  const parts = {
    ...choice, id: 'bs_10', type: '서술형', review_unit: 1,
    question: '다음 문장에서 밑줄 친 두 단어의 품사를 각각 쓰시오.\nThe <u>tall</u> boy <u>runs</u> fast.\n1) tall: __________\n2) runs: __________',
    answer: '형용사, 동사', explanation: 'tall은 명사 boy를 꾸민다.'
  };
  assert.equal(ruleQa(doc(parts)).some((i) => /객관식 보기/.test(i.reason)), false);
});

test('an underlined paragraph printed inside the CSAT question moves to the passage', () => {
  const stem = '다음 글의 밑줄 친 부분 중 문장 성분이 나머지와 다른 것은?';
  const paragraph = 'My uncle is ①<u>a farmer</u> there. We see ②<u>many animals</u>. I feed ③<u>a goat</u>. My sister picks ④<u>apples</u>. We eat ⑤<u>lunch</u> here.';
  const box = normalizeCsat({
    ...underline,
    passage: paragraph.replace(/[①-⑤]|<\/?u>/g, ''),
    question: stem + '\n\n' + paragraph + '\n\n1) ① a farmer\n2) ② many animals\n3) ③ a goat\n4) ④ apples\n5) ⑤ lunch',
    answer: '1'
  });
  assert.equal(box.passage, paragraph);
  assert.equal(box.question, stem + '\n1) a farmer\n2) many animals\n3) a goat\n4) apples\n5) lunch');
  assert.equal(csatReady(box), true);
});

test('equivalent spellings of one short answer match, different answers do not', () => {
  assert.equal(sameAnswer('No, it isn\'t.', 'No, it is not'), true);
  assert.equal(sameAnswer('V: reads, O: a comic book', 'reads, a comic book'), true);
  assert.equal(sameAnswer('1) 수식, 2) 보어', '수식, 보어'), true);
  assert.equal(sameAnswer('C: hungry, M: before lunch', 'hungry, before lunch'), true);
  assert.equal(sameAnswer('reads, a comic book', 'a comic book, reads'), false);
  assert.equal(sameAnswer('is', 'are'), false);
  assert.equal(sameAnswer('2', '3'), false);
});
